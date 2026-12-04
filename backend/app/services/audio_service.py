"""Service layer for private call audio ingestion, transcription, linking, and deletion."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.audio.alignment import (
    align_segments_to_events,
    clear_recording_links_on_findings,
    link_findings_with_audio_evidence,
)
from app.audio.security import (
    issue_audio_grant_token,
    validate_operator_headers,
    verify_audio_stream_authorization,
)
from app.audio.storage import (
    build_storage_key,
    delete_stored_audio_bytes,
    persist_original_audio_bytes,
    resolve_safe_audio_path,
    validate_uploaded_audio,
)
from app.audio.transcriber import AudioTranscriptionProvider, TranscriptionResult
from app.core.config import Settings
from app.core.exceptions import NotFoundError
from app.db.base import new_uuid, utc_now
from app.db.models import AudioRecording, Call, ConversationEvent, TranscriptSegment
from app.db.session import begin_sqlite_write_tx, end_sqlite_read_tx
from app.llm.base import LLMProvider
from app.schemas.audio import (
    AudioAccessGrantResponse,
    AudioDeleteResponse,
    AudioRecordingResponse,
    AudioUploadResponse,
    TranscriptSegmentResponse,
)
from app.schemas.common import EventType, SpeakerRole
from app.schemas.events import EventIngestRequest
from app.services import call_service
from app.services.audit_service import record_audit_log


def _get_call_or_404(db: Session, call_id: UUID) -> Call:
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")
    return call


def _get_active_recording_or_404(
    db: Session,
    call_id: UUID,
    audio_id: UUID,
) -> AudioRecording:
    rec = db.get(AudioRecording, str(audio_id))
    if rec is None or rec.call_id != str(call_id) or rec.deleted_at is not None:
        raise NotFoundError(f"Audio recording '{audio_id}' for call '{call_id}' was not found.")
    return rec


def list_call_audio_recordings(db: Session, call_id: UUID) -> list[AudioRecording]:
    """List non-deleted uploaded recordings for a call ordered newest first."""
    _get_call_or_404(db, call_id)
    return list(
        db.scalars(
            select(AudioRecording)
            .where(
                AudioRecording.call_id == str(call_id),
                AudioRecording.deleted_at.is_(None),
            )
            .order_by(AudioRecording.created_at.desc())
        ).all()
    )


def list_call_transcript_segments(db: Session, call_id: UUID) -> list[TranscriptSegment]:
    """List ordered ASR transcript segments linked to active recordings for a call."""
    _get_call_or_404(db, call_id)
    active_ids = list(
        db.scalars(
            select(AudioRecording.id).where(
                AudioRecording.call_id == str(call_id),
                AudioRecording.deleted_at.is_(None),
            )
        ).all()
    )
    if not active_ids:
        return []
    return list(
        db.scalars(
            select(TranscriptSegment)
            .where(
                TranscriptSegment.call_id == str(call_id),
                TranscriptSegment.audio_recording_id.in_(active_ids),
            )
            .order_by(TranscriptSegment.start_ms.asc(), TranscriptSegment.seq.asc())
        ).all()
    )


def upload_call_audio(
    db: Session,
    *,
    call_id: UUID,
    raw_bytes: bytes,
    filename: str | None,
    content_type: str | None,
    upload_source: str,
    training_authorized: bool,
    auto_transcribe: bool,
    ingest_events: bool,
    role_header: str | None,
    operator_header: str | None,
    authorization_header: str | None,
    settings: Settings,
    transcriber: AudioTranscriptionProvider,
    llm_provider: LLMProvider | None = None,
) -> AudioUploadResponse:
    """Validate, securely store unmodified call audio, log audit entry, and optionally transcribe."""
    actor, _role = validate_operator_headers(
        settings=settings,
        role_header=role_header,
        operator_header=operator_header,
        authorization_header=authorization_header,
        require_explicit_role=False,
    )
    call = _get_call_or_404(db, call_id)
    meta = validate_uploaded_audio(
        raw_bytes=raw_bytes,
        filename=filename,
        content_type=content_type,
        settings=settings,
    )

    recording_id = new_uuid()
    storage_key = build_storage_key(call.id, recording_id, meta.file_extension)
    persist_original_audio_bytes(
        settings=settings,
        storage_key=storage_key,
        raw_bytes=raw_bytes,
    )

    now = utc_now()
    retention_until = now + timedelta(days=settings.audio_retention_days)

    end_sqlite_read_tx(db)
    begin_sqlite_write_tx(db)
    rec = AudioRecording(
        id=recording_id,
        call_id=call.id,
        storage_key=storage_key,
        original_filename=meta.original_filename,
        content_type=meta.content_type,
        file_extension=meta.file_extension,
        byte_size=meta.byte_size,
        sha256_checksum=meta.sha256_checksum,
        duration_ms=meta.duration_ms,
        sample_rate_hz=meta.sample_rate_hz,
        channels=meta.channels,
        upload_source=upload_source,
        uploaded_by=actor,
        training_authorized=bool(training_authorized),
        retention_until=retention_until,
        transcription_status="pending",
    )
    db.add(rec)
    db.flush()
    record_audit_log(
        db,
        call_id=call.id,
        actor=actor,
        action="audio.uploaded",
        resource_type="audio_recording",
        resource_id=rec.id,
        details={
            "file_extension": rec.file_extension,
            "byte_size": rec.byte_size,
            "sha256_checksum": rec.sha256_checksum,
            "duration_ms": rec.duration_ms,
            "training_authorized": rec.training_authorized,
            "retention_until": retention_until.isoformat(),
        },
    )
    db.commit()
    db.refresh(rec)

    if not auto_transcribe:
        return AudioUploadResponse(
            recording=AudioRecordingResponse.model_validate(rec),
            segments=[],
            linked_findings_count=0,
        )

    return transcribe_call_audio(
        db,
        call_id=call_id,
        audio_id=UUID(rec.id),
        ingest_events=ingest_events,
        role_header=role_header,
        operator_header=operator_header,
        authorization_header=authorization_header,
        settings=settings,
        transcriber=transcriber,
        llm_provider=llm_provider,
    )


def transcribe_call_audio(
    db: Session,
    *,
    call_id: UUID,
    audio_id: UUID,
    ingest_events: bool,
    role_header: str | None,
    operator_header: str | None,
    authorization_header: str | None,
    settings: Settings,
    transcriber: AudioTranscriptionProvider,
    llm_provider: LLMProvider | None = None,
) -> AudioUploadResponse:
    """Run local ASR on a stored recording, save timestamped segments, and link findings."""
    actor, _role = validate_operator_headers(
        settings=settings,
        role_header=role_header,
        operator_header=operator_header,
        authorization_header=authorization_header,
        require_explicit_role=False,
    )
    call = _get_call_or_404(db, call_id)
    rec = _get_active_recording_or_404(db, call_id, audio_id)
    audio_path = resolve_safe_audio_path(settings, rec.storage_key)
    if not audio_path.exists():
        raise NotFoundError("Stored audio file is missing from vault storage.")

    end_sqlite_read_tx(db)
    asr_result: TranscriptionResult = transcriber.transcribe(
        audio_path,
        file_extension=rec.file_extension,
        supported_languages=settings.asr_supported_language_set,
    )

    existing_events = list(
        db.scalars(
            select(ConversationEvent)
            .where(ConversationEvent.call_id == call.id)
            .order_by(ConversationEvent.seq.asc())
        ).all()
    )

    # Optionally derive ConversationEvents ONLY when explicit opt-in and call has no transcript events yet
    if (
        ingest_events
        and not existing_events
        and asr_result.status == "completed"
        and asr_result.segments
        and llm_provider is not None
    ):
        for seg_data in asr_result.segments:
            call_service.ingest_event(
                db,
                UUID(call.id),
                EventIngestRequest(
                    idempotency_key=f"asr-{rec.id}-{seg_data.seq}",
                    seq=seg_data.seq,
                    speaker=SpeakerRole.AGENT,
                    event_type=EventType.UTTERANCE,
                    transcript_text=seg_data.text,
                    payload={"source": "asr_segment", "audio_recording_id": rec.id},
                ),
                llm_provider=llm_provider,
                settings=settings,
            )
        existing_events = list(
            db.scalars(
                select(ConversationEvent)
                .where(ConversationEvent.call_id == call.id)
                .order_by(ConversationEvent.seq.asc())
            ).all()
        )

    end_sqlite_read_tx(db)
    begin_sqlite_write_tx(db)

    rec = _get_active_recording_or_404(db, call_id, audio_id)
    db.execute(
        delete(TranscriptSegment).where(TranscriptSegment.audio_recording_id == rec.id)
    )

    rec.transcription_status = asr_result.status
    rec.transcription_engine = asr_result.engine
    rec.transcription_engine_version = asr_result.engine_version
    rec.language = asr_result.language
    rec.language_probability = asr_result.language_probability
    rec.transcription_error = asr_result.error_message

    segment_models: list[TranscriptSegment] = []
    if asr_result.status == "completed":
        for seg_data in asr_result.segments:
            seg_model = TranscriptSegment(
                call_id=call.id,
                audio_recording_id=rec.id,
                seq=seg_data.seq,
                text=seg_data.text,
                start_ms=seg_data.start_ms,
                end_ms=seg_data.end_ms,
                confidence=seg_data.confidence,
                timestamp_precision=seg_data.timestamp_precision,
                words_json=[w.to_dict() for w in seg_data.words],
            )
            segment_models.append(seg_model)
            db.add(seg_model)
        db.flush()
        align_segments_to_events(segment_models, existing_events)
        db.flush()

    linked_count = link_findings_with_audio_evidence(db, call.id)
    record_audit_log(
        db,
        call_id=call.id,
        actor=actor,
        action="audio.transcribed",
        resource_type="audio_recording",
        resource_id=rec.id,
        details={
            "transcription_status": rec.transcription_status,
            "engine": rec.transcription_engine,
            "engine_version": rec.transcription_engine_version,
            "language": rec.language,
            "segment_count": len(segment_models),
            "linked_findings_count": linked_count,
        },
    )
    db.commit()
    db.refresh(rec)
    for seg_model in segment_models:
        db.refresh(seg_model)

    return AudioUploadResponse(
        recording=AudioRecordingResponse.model_validate(rec),
        segments=[TranscriptSegmentResponse.model_validate(s) for s in segment_models],
        linked_findings_count=linked_count,
    )


def issue_access_grant_for_recording(
    db: Session,
    *,
    call_id: UUID,
    audio_id: UUID,
    role_header: str | None,
    operator_header: str | None,
    authorization_header: str | None,
    settings: Settings,
) -> AudioAccessGrantResponse:
    """Validate operator authorization and issue a short-lived scoped playback token."""
    actor, role = validate_operator_headers(
        settings=settings,
        role_header=role_header,
        operator_header=operator_header,
        authorization_header=authorization_header,
        require_explicit_role=True,
    )
    _get_call_or_404(db, call_id)
    rec = _get_active_recording_or_404(db, call_id, audio_id)

    token, exp_ts = issue_audio_grant_token(
        settings=settings,
        call_id=str(call_id),
        audio_id=str(rec.id),
        actor=actor,
        role=role,
        scope="stream",
    )
    return AudioAccessGrantResponse(
        call_id=call_id,
        audio_id=UUID(rec.id),
        token=token,
        token_type="bearer",
        expires_in_seconds=settings.audio_grant_ttl_seconds,
        expires_at=datetime.fromtimestamp(exp_ts, tz=UTC),
        stream_url=f"{settings.api_prefix}/calls/{call_id}/audio/{rec.id}/stream",
    )


def open_authorized_audio_stream(
    db: Session,
    *,
    call_id: UUID,
    audio_id: UUID,
    authorization_header: str | None,
    grant_query: str | None,
    role_header: str | None,
    settings: Settings,
) -> tuple[Path, AudioRecording]:
    """Verify scoped audio authorization and resolve the private recording file path."""
    verify_audio_stream_authorization(
        settings=settings,
        call_id=str(call_id),
        audio_id=str(audio_id),
        authorization_header=authorization_header,
        grant_query=grant_query,
        role_header=role_header,
    )
    _get_call_or_404(db, call_id)
    rec = _get_active_recording_or_404(db, call_id, audio_id)
    audio_path = resolve_safe_audio_path(settings, rec.storage_key)
    if not audio_path.exists() or not audio_path.is_file():
        raise NotFoundError("Audio binary is not present in storage.")
    return audio_path, rec


def delete_call_audio(
    db: Session,
    *,
    call_id: UUID,
    audio_id: UUID,
    role_header: str | None,
    operator_header: str | None,
    authorization_header: str | None,
    settings: Settings,
) -> AudioDeleteResponse:
    """Delete original recording bytes, purge ASR segments, and clear stale finding timestamps."""
    actor, _role = validate_operator_headers(
        settings=settings,
        role_header=role_header,
        operator_header=operator_header,
        authorization_header=authorization_header,
        require_explicit_role=False,
    )
    call = _get_call_or_404(db, call_id)
    rec = _get_active_recording_or_404(db, call_id, audio_id)

    delete_stored_audio_bytes(settings=settings, storage_key=rec.storage_key)

    end_sqlite_read_tx(db)
    begin_sqlite_write_tx(db)
    rec = _get_active_recording_or_404(db, call_id, audio_id)
    db.execute(
        delete(TranscriptSegment).where(TranscriptSegment.audio_recording_id == rec.id)
    )
    cleared_count = clear_recording_links_on_findings(db, call.id, rec.id)
    rec.deleted_at = utc_now()
    audit_entry = record_audit_log(
        db,
        call_id=call.id,
        actor=actor,
        action="audio.deleted",
        resource_type="audio_recording",
        resource_id=rec.id,
        details={
            "sha256_checksum": rec.sha256_checksum,
            "cleared_findings_count": cleared_count,
        },
    )
    db.commit()
    return AudioDeleteResponse(
        call_id=call_id,
        audio_id=audio_id,
        deleted=True,
        cleared_findings_count=cleared_count,
        audit_log_id=UUID(audit_entry.id),
    )
