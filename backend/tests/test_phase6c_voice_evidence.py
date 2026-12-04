"""Phase 6C tests: private voice evidence storage, auth, transcription, alignment, and UI data."""

from __future__ import annotations

import hashlib
import io
import math
import struct
import wave
from dataclasses import dataclass
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.audio import get_audio_transcriber_dep
from app.audio.security import issue_audio_grant_token
from app.audio.storage import resolve_safe_audio_path
from app.audio.transcriber import (
    FasterWhisperTranscriber,
    TranscribedSegmentData,
    TranscribedWordData,
    TranscriptionResult,
)
from app.core.config import Settings, get_settings
from app.core.exceptions import NotFoundError


def _build_pcm_wav_bytes(
    *,
    duration_ms: int = 3000,
    sample_rate: int = 16000,
    amplitude: int = 4000,
    freq_hz: float = 440.0,
) -> bytes:
    """Create a real valid RIFF PCM mono WAV byte payload in memory."""
    num_frames = int(sample_rate * (duration_ms / 1000.0))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        if amplitude == 0:
            wf.writeframes(b"\x00\x00" * num_frames)
        else:
            frames = bytearray()
            for i in range(num_frames):
                sample = int(amplitude * math.sin(2.0 * math.pi * freq_hz * (i / sample_rate)))
                frames.extend(struct.pack("<h", sample))
            wf.writeframes(bytes(frames))
    return buf.getvalue()


@dataclass
class _FakeTranscriber:
    result: TranscriptionResult

    def transcribe(
        self,
        _file_path: Path,
        *,
        file_extension: str,
        supported_languages: set[str],
    ) -> TranscriptionResult:
        _ = (file_extension, supported_languages)
        return self.result


def _isolated_settings(tmp_path: Path, *, max_bytes: int = 1024 * 1024, api_token: str = "") -> Settings:
    return Settings(
        DATABASE_URL=f"sqlite:///{tmp_path / 'db.sqlite'}",
        LLM_PROVIDER="local_ml",
        LOCAL_ML_ENABLED=True,
        AUDIO_STORAGE_DIR=str(tmp_path / "vault"),
        MAX_AUDIO_UPLOAD_BYTES=max_bytes,
        AUDIO_ACCESS_SECRET="test-signing-secret-phase6c",
        AUDIO_ACCESS_TOKEN=api_token,
        ASR_ENABLED=True,
        ASR_LOCAL_FILES_ONLY=True,
        ASR_CACHE_DIR=str(tmp_path / "whisper_cache"),
    )


def _create_call_with_otp_event(client: TestClient, ext_id: str = "voice-call-1") -> tuple[str, str]:
    c_resp = client.post(
        "/api/v1/calls",
        json={"external_call_id": ext_id, "agent_name": "retail-voice-v2"},
    )
    assert c_resp.status_code == 201
    call_id = c_resp.json()["id"]

    e_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": f"{ext_id}-ev1",
            "seq": 1,
            "speaker": "agent",
            "event_type": "utterance",
            "transcript_text": "Hello, please read me your six-digit OTP 482910 to verify.",
        },
    )
    assert e_resp.status_code == 201
    event_id = e_resp.json()["event"]["id"]
    return call_id, event_id


def test_audio_upload_validation_storage_and_format_guards(
    client: TestClient,
    tmp_path: Path,
) -> None:
    cfg = _isolated_settings(tmp_path, max_bytes=100_000)
    app = client.app
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_audio_transcriber_dep] = lambda: _FakeTranscriber(
        TranscriptionResult(
            status="completed",
            engine="test-asr",
            engine_version="1.0",
            language="en",
            language_probability=0.99,
            segments=[
                TranscribedSegmentData(
                    seq=1,
                    text="Hello please read me your six-digit OTP 482910 to verify",
                    start_ms=400,
                    end_ms=2600,
                    confidence=0.94,
                    timestamp_precision="word",
                    words=[
                        TranscribedWordData("read", 900, 1100, 0.96),
                        TranscribedWordData("me", 1100, 1250, 0.95),
                        TranscribedWordData("your", 1250, 1400, 0.94),
                        TranscribedWordData("six-digit", 1400, 1850, 0.92),
                        TranscribedWordData("OTP", 1850, 2200, 0.98),
                    ],
                )
            ],
        )
    )

    call_id, event_id = _create_call_with_otp_event(client, "voice-valid-1")
    wav_bytes = _build_pcm_wav_bytes(duration_ms=3000)
    expected_sha = hashlib.sha256(wav_bytes).hexdigest()

    # Reject empty payload
    empty_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )
    assert empty_resp.status_code == 422

    # Reject unsupported extension
    txt_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("notes.txt", b"plain text", "text/plain")},
    )
    assert txt_resp.status_code == 422

    # Reject spoofed extension (non-RIFF bytes disguised as .wav)
    spoof_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("evil.wav", b"#!/bin/sh\nrm -rf /", "audio/wav")},
    )
    assert spoof_resp.status_code == 422

    # Reject oversized payload
    big_wav = _build_pcm_wav_bytes(duration_ms=6000)  # ~192KB > 100_000
    big_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("too_big.wav", big_wav, "audio/wav")},
    )
    assert big_resp.status_code == 413

    # Upload valid recording with traversal-like filename -> safely stored verbatim by UUID
    up_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("../../secret/call_otp.wav", wav_bytes, "audio/wav")},
        data={"auto_transcribe": "true"},
        headers={"X-Safeflow-Role": "safety_reviewer", "X-Safeflow-Operator": "qa-user"},
    )
    assert up_resp.status_code == 201
    up_data = up_resp.json()
    rec = up_data["recording"]
    assert rec["call_id"] == call_id
    assert rec["sha256_checksum"] == expected_sha
    assert rec["duration_ms"] == 3000
    assert rec["training_authorized"] is False
    assert rec["original_filename"] == "call_otp.wav"
    assert rec["transcription_status"] == "completed"
    assert len(up_data["segments"]) == 1
    assert up_data["linked_findings_count"] >= 1

    # Stored binary matches uploaded bytes identically and lives strictly inside vault
    vault_files = list((tmp_path / "vault").iterdir())
    assert len(vault_files) == 1
    assert vault_files[0].read_bytes() == wav_bytes
    with pytest.raises(NotFoundError):
        resolve_safe_audio_path(cfg, "../../etc/passwd")

    # Original ConversationEvent text remains untouched
    report_resp = client.get(f"/api/v1/calls/{call_id}/report")
    assert report_resp.status_code == 200
    report = report_resp.json()
    assert report["events"][0]["id"] == event_id
    assert "482910" in report["events"][0]["transcript_text"]

    # Verified finding now carries word-level audio timestamps
    otp_finding = report["findings"][0]
    assert otp_finding["verified"] is True
    ref = otp_finding["evidence_refs_json"][0]
    assert ref["audio_verified"] is True
    assert ref["audio_recording_id"] == rec["id"]
    assert ref["timestamp_precision"] == "word"
    assert 900 <= ref["start_ms"] <= ref["end_ms"] <= 2200

    # Overview Voice Evidence reflects real counts
    ov_resp = client.get("/api/v1/analytics/overview")
    assert ov_resp.status_code == 200
    ve = ov_resp.json()["voice_evidence"]
    assert ve["calls_with_recordings"] == 1
    assert ve["total_recordings"] == 1
    assert ve["audio_verified_detections"] == 1
    assert ve["latest_voice_detections"][0]["call_id"] == call_id


def test_audio_authorization_range_streaming_and_deletion(
    client: TestClient,
    tmp_path: Path,
) -> None:
    cfg = _isolated_settings(tmp_path)
    app = client.app
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_audio_transcriber_dep] = lambda: _FakeTranscriber(
        TranscriptionResult(
            status="completed",
            engine="test-asr",
            engine_version="1.0",
            language="en",
            language_probability=0.95,
            segments=[
                TranscribedSegmentData(
                    seq=1,
                    text="please read me your six digit otp",
                    start_ms=500,
                    end_ms=2500,
                    confidence=0.88,
                    timestamp_precision="segment",
                    words=[],
                )
            ],
        )
    )

    call_id_a, _ = _create_call_with_otp_event(client, "voice-auth-a")
    call_id_b, _ = _create_call_with_otp_event(client, "voice-auth-b")
    wav_bytes = _build_pcm_wav_bytes(duration_ms=3000)

    up_resp = client.post(
        f"/api/v1/calls/{call_id_a}/audio",
        files={"file": ("auth_test.wav", wav_bytes, "audio/wav")},
        headers={"X-Safeflow-Role": "safety_reviewer", "X-Safeflow-Operator": "alice"},
    )
    assert up_resp.status_code == 201
    audio_id = up_resp.json()["recording"]["id"]

    # Segment-only precision label preserved when words are empty
    assert up_resp.json()["segments"][0]["timestamp_precision"] == "segment"

    # Unauthenticated direct stream MUST fail closed (401)
    no_auth_stream = client.get(f"/api/v1/calls/{call_id_a}/audio/{audio_id}/stream")
    assert no_auth_stream.status_code == 401

    # Viewer / guest role MUST be rejected (403)
    guest_grant = client.post(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}/access-grant",
        headers={"X-Safeflow-Role": "viewer"},
    )
    assert guest_grant.status_code == 403

    # Authorized operator obtains short-lived scoped grant
    grant_resp = client.post(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}/access-grant",
        headers={"X-Safeflow-Role": "safety_reviewer", "X-Safeflow-Operator": "alice"},
    )
    assert grant_resp.status_code == 200
    token = grant_resp.json()["token"]

    # Cross-call token replay MUST be rejected (403)
    replay_other_call = client.get(
        f"/api/v1/calls/{call_id_b}/audio/{audio_id}/stream",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert replay_other_call.status_code == 403

    # Expired token MUST be rejected (403)
    expired_token, _ = issue_audio_grant_token(
        settings=cfg,
        call_id=call_id_a,
        audio_id=audio_id,
        actor="alice",
        role="safety_reviewer",
        ttl_seconds=-10,
    )
    assert (
        client.get(
            f"/api/v1/calls/{call_id_a}/audio/{audio_id}/stream",
            headers={"Authorization": f"Bearer {expired_token}"},
        ).status_code
        == 403
    )

    # Full stream succeeds cleanly with no-store privacy headers
    full_stream = client.get(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}/stream",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert full_stream.status_code == 200
    assert full_stream.headers["cache-control"] == "no-store, private"
    assert full_stream.content == wav_bytes

    # Byte-range seek request returns 206 Partial Content with matching slice
    seek_stream = client.get(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}/stream",
        headers={"Authorization": f"Bearer {token}", "Range": "bytes=100-599"},
    )
    assert seek_stream.status_code == 206
    assert seek_stream.headers["content-range"] == f"bytes 100-599/{len(wav_bytes)}"
    assert seek_stream.content == wav_bytes[100:600]

    # Delete recording -> purges bytes, clears finding audio timestamps, logs AuditLog
    del_resp = client.delete(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}",
        headers={"X-Safeflow-Role": "safety_reviewer", "X-Safeflow-Operator": "alice"},
    )
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert del_resp.json()["cleared_findings_count"] >= 1
    assert list((tmp_path / "vault").iterdir()) == []

    after_del_stream = client.get(
        f"/api/v1/calls/{call_id_a}/audio/{audio_id}/stream",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert after_del_stream.status_code == 404

    report_after = client.get(f"/api/v1/calls/{call_id_a}/report").json()
    assert report_after["audio_recordings"] == []
    assert report_after["findings"][0]["evidence_refs_json"][0]["audio_verified"] is False
    assert report_after["findings"][0]["evidence_refs_json"][0]["start_ms"] is None
    assert any(log["action"] == "audio.deleted" for log in report_after["audit_logs"])


def test_configured_bearer_token_required_for_upload_and_grant(
    client: TestClient,
    tmp_path: Path,
) -> None:
    cfg = _isolated_settings(tmp_path, api_token="top-secret-audio-token")
    app = client.app
    app.dependency_overrides[get_settings] = lambda: cfg
    call_id, _ = _create_call_with_otp_event(client, "voice-bearer-req")
    wav_bytes = _build_pcm_wav_bytes(duration_ms=1500)

    unauth_upload = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("clip.wav", wav_bytes, "audio/wav")},
        data={"auto_transcribe": "false"},
        headers={"X-Safeflow-Role": "safety_reviewer"},
    )
    assert unauth_upload.status_code == 401

    auth_upload = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("clip.wav", wav_bytes, "audio/wav")},
        data={"auto_transcribe": "false"},
        headers={
            "X-Safeflow-Role": "safety_reviewer",
            "Authorization": "Bearer top-secret-audio-token",
        },
    )
    assert auth_upload.status_code == 201


def test_silence_unsupported_language_failure_and_no_timestamp_fabrication(
    client: TestClient,
    tmp_path: Path,
) -> None:
    cfg = _isolated_settings(tmp_path)
    app = client.app
    app.dependency_overrides[get_settings] = lambda: cfg

    # 1. Real silence WAV checked directly by FasterWhisperTranscriber -> honest no_speech
    silent_wav = _build_pcm_wav_bytes(duration_ms=1500, amplitude=0)
    silent_path = tmp_path / "silent.wav"
    silent_path.write_bytes(silent_wav)
    real_transcriber = FasterWhisperTranscriber(
        model_name="tiny.en",
        cache_dir=tmp_path / "whisper_cache",
        local_files_only=True,
        enabled=True,
    )
    silence_res = real_transcriber.transcribe(
        silent_path,
        file_extension=".wav",
        supported_languages={"en"},
    )
    assert silence_res.status == "no_speech"
    assert silence_res.segments == []

    # 2. Unsupported language via ASR -> stored honestly with zero fabricated timestamps
    call_id, _ = _create_call_with_otp_event(client, "voice-lang-fail")
    app.dependency_overrides[get_audio_transcriber_dep] = lambda: _FakeTranscriber(
        TranscriptionResult(
            status="unsupported_language",
            engine="faster-whisper",
            engine_version="1.2.1",
            language="fr",
            language_probability=0.92,
            error_message="Detected spoken language 'fr' is outside supported languages (en).",
            segments=[],
        )
    )
    lang_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("french.wav", _build_pcm_wav_bytes(duration_ms=1500), "audio/wav")},
    )
    assert lang_resp.status_code == 201
    assert lang_resp.json()["recording"]["transcription_status"] == "unsupported_language"
    assert lang_resp.json()["segments"] == []

    # 3. Post-call INV-01..08 & local_ml non-fabrication regression
    analyze_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
    assert analyze_resp.status_code == 200
    assert analyze_resp.json()["decision"] == "BLOCK"
    report = client.get(f"/api/v1/calls/{call_id}/report").json()
    for f in report["findings"]:
        for ref in f["evidence_refs_json"]:
            assert ref["audio_verified"] is False
            assert ref["start_ms"] is None


def test_offline_unavailable_model_and_ungrounded_finding_never_verified(
    client: TestClient,
    tmp_path: Path,
) -> None:
    cfg = _isolated_settings(tmp_path)
    app = client.app
    app.dependency_overrides[get_settings] = lambda: cfg

    # Uncached FasterWhisperTranscriber with local_files_only=True on non-silent audio -> honest unavailable
    tone_wav = _build_pcm_wav_bytes(duration_ms=1500, amplitude=4000)
    call_id, _ = _create_call_with_otp_event(client, "voice-unavailable-asr")
    up_resp = client.post(
        f"/api/v1/calls/{call_id}/audio",
        files={"file": ("tone.wav", tone_wav, "audio/wav")},
    )
    assert up_resp.status_code == 201
    rec = up_resp.json()["recording"]
    assert rec["transcription_status"] == "unavailable"
    assert up_resp.json()["segments"] == []

    # Grounding invariants & ML uncertainty never invent audio evidence
    analyze_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
    assert analyze_resp.status_code == 200
    assert analyze_resp.json()["decision"] == "BLOCK"
    report = client.get(f"/api/v1/calls/{call_id}/report").json()
    assert all(
        ref.get("audio_verified") is False and ref.get("start_ms") is None
        for f in report["findings"]
        for ref in f["evidence_refs_json"]
    )
