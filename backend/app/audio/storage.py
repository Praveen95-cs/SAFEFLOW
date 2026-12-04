"""Validated, path-traversal-safe private storage for original call audio recordings."""

from __future__ import annotations

import hashlib
import io
import os
import re
import wave
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID

from app.core.config import Settings
from app.core.exceptions import NotFoundError, PayloadTooLargeError, ValidationError

SUPPORTED_AUDIO_MIME_BY_EXT: dict[str, str] = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
    ".m4a": "audio/mp4",
    ".flac": "audio/flac",
}

_ALLOWED_MIME_PREFIXES: dict[str, set[str]] = {
    ".wav": {"audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave", "application/octet-stream"},
    ".mp3": {"audio/mpeg", "audio/mp3", "application/octet-stream"},
    ".ogg": {"audio/ogg", "application/ogg", "application/octet-stream"},
    ".webm": {"audio/webm", "video/webm", "application/octet-stream"},
    ".m4a": {"audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac", "application/octet-stream"},
    ".flac": {"audio/flac", "audio/x-flac", "application/octet-stream"},
}


@dataclass(frozen=True)
class ValidatedAudioMetadata:
    """Integrity and format metadata extracted from a verified audio byte payload."""

    original_filename: str
    file_extension: str
    content_type: str
    byte_size: int
    sha256_checksum: str
    duration_ms: int | None
    sample_rate_hz: int | None
    channels: int | None


def sanitize_display_filename(raw_name: str | None, fallback_ext: str) -> str:
    """Strip directory paths and unsafe characters while keeping display legibility."""
    base = Path(raw_name or f"recording{fallback_ext}").name
    cleaned = re.sub(r"[^A-Za-z0-9._ -]+", "_", base).strip(" ._")
    if not cleaned:
        return f"recording{fallback_ext}"
    if not cleaned.lower().endswith(fallback_ext):
        cleaned = f"{Path(cleaned).stem}{fallback_ext}"
    return cleaned[:200]


def _matches_magic_bytes(ext: str, header: bytes) -> bool:
    if len(header) < 4:
        return False
    if ext == ".wav":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WAVE"
    if ext == ".mp3":
        if header[:3] == b"ID3":
            return True
        return header[0] == 0xFF and (header[1] & 0xE0) == 0xE0
    if ext == ".ogg":
        return header[:4] == b"OggS"
    if ext == ".webm":
        return header[:4] == b"\x1a\x45\xdf\xa3"
    if ext == ".m4a":
        return len(header) >= 12 and header[4:8] == b"ftyp"
    if ext == ".flac":
        return header[:4] == b"fLaC"
    return False


def _probe_wav_metadata(raw_bytes: bytes) -> tuple[int, int, int]:
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            channels = wf.getnchannels()
            sample_rate = wf.getframerate()
            frames = wf.getnframes()
    except (wave.Error, EOFError) as exc:
        raise ValidationError(f"Invalid WAV audio container: {exc}") from exc

    if channels <= 0 or sample_rate <= 0 or frames <= 0:
        raise ValidationError("WAV recording contains zero playable audio frames.")
    duration_ms = max(1, round((frames / float(sample_rate)) * 1000.0))
    return duration_ms, sample_rate, channels


def _probe_container_with_av(raw_bytes: bytes) -> tuple[int | None, int | None, int | None]:
    try:
        import av  # type: ignore[import-untyped]
    except ImportError:
        return None, None, None

    try:
        with av.open(io.BytesIO(raw_bytes)) as container:
            if not container.streams.audio:
                raise ValidationError("Uploaded media container has no audio stream.")
            stream = container.streams.audio[0]
            sample_rate = int(stream.rate) if stream.rate else None
            channels = int(stream.channels) if stream.channels else None
            duration_ms: int | None = None
            if container.duration is not None and container.duration > 0:
                # PyAV container.duration is in AV_TIME_BASE (microseconds)
                duration_ms = max(1, round(container.duration / 1000.0))
            elif stream.duration is not None and stream.time_base is not None:
                seconds = float(stream.duration * stream.time_base)
                if seconds > 0:
                    duration_ms = max(1, round(seconds * 1000.0))
            return duration_ms, sample_rate, channels
    except ValidationError:
        raise
    except (OSError, RuntimeError, ValueError, TypeError) as exc:
        raise ValidationError(f"Corrupt or undecodable audio stream: {type(exc).__name__}") from exc


def validate_uploaded_audio(
    *,
    raw_bytes: bytes,
    filename: str | None,
    content_type: str | None,
    settings: Settings,
) -> ValidatedAudioMetadata:
    """Validate audio size, extension, declared MIME type, magic signature, and stream headers."""
    byte_size = len(raw_bytes)
    if byte_size == 0:
        raise ValidationError("Uploaded audio file is empty.")
    if byte_size > settings.max_audio_upload_bytes:
        raise PayloadTooLargeError(
            f"Audio upload exceeds maximum allowed size of {settings.max_audio_upload_bytes} bytes."
        )

    ext = Path(filename or "").suffix.lower()
    if ext not in SUPPORTED_AUDIO_MIME_BY_EXT:
        supported = ", ".join(sorted(SUPPORTED_AUDIO_MIME_BY_EXT.keys()))
        raise ValidationError(
            f"Unsupported audio format '{ext or 'unknown'}'. Supported formats: {supported}."
        )

    declared_mime = (content_type or "").split(";", 1)[0].strip().lower()
    if declared_mime and declared_mime not in _ALLOWED_MIME_PREFIXES[ext]:
        raise ValidationError(
            f"Content-Type '{declared_mime}' does not match uploaded '{ext}' extension."
        )

    if not _matches_magic_bytes(ext, raw_bytes[:32]):
        raise ValidationError(
            f"File signature does not match a valid '{ext}' audio container."
        )

    if ext == ".wav":
        duration_ms, sample_rate, channels = _probe_wav_metadata(raw_bytes)
    else:
        duration_ms, sample_rate, channels = _probe_container_with_av(raw_bytes)

    canonical_mime = SUPPORTED_AUDIO_MIME_BY_EXT[ext]
    checksum = hashlib.sha256(raw_bytes).hexdigest()
    safe_name = sanitize_display_filename(filename, ext)
    return ValidatedAudioMetadata(
        original_filename=safe_name,
        file_extension=ext,
        content_type=canonical_mime,
        byte_size=byte_size,
        sha256_checksum=checksum,
        duration_ms=duration_ms,
        sample_rate_hz=sample_rate,
        channels=channels,
    )


def build_storage_key(call_id: UUID | str, recording_id: UUID | str, file_extension: str) -> str:
    """Create a deterministic, UUID-only server storage key independent of client filenames."""
    call_uuid = UUID(str(call_id))
    rec_uuid = UUID(str(recording_id))
    if file_extension not in SUPPORTED_AUDIO_MIME_BY_EXT:
        raise ValidationError("Unsupported storage extension.")
    return f"{call_uuid}_{rec_uuid}{file_extension}"


def resolve_safe_audio_path(settings: Settings, storage_key: str) -> Path:
    """Resolve storage_key inside AUDIO_STORAGE_DIR while preventing directory traversal."""
    vault = settings.resolved_audio_storage_dir
    if not storage_key or "/" in storage_key or "\\" in storage_key or ".." in storage_key:
        raise NotFoundError("Invalid audio storage key.")
    if Path(storage_key).name != storage_key:
        raise NotFoundError("Invalid audio storage key.")
    candidate = (vault / storage_key).resolve()
    if not candidate.is_relative_to(vault):
        raise NotFoundError("Audio path escapes configured storage root.")
    return candidate


def persist_original_audio_bytes(
    *,
    settings: Settings,
    storage_key: str,
    raw_bytes: bytes,
) -> Path:
    """Persist original unmodified audio bytes atomically inside private vault."""
    vault = settings.resolved_audio_storage_dir
    vault.mkdir(parents=True, exist_ok=True)
    target = resolve_safe_audio_path(settings, storage_key)
    tmp_path = target.with_suffix(target.suffix + ".tmp")
    with open(tmp_path, "wb") as fh:
        fh.write(raw_bytes)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp_path, target)
    return target


def delete_stored_audio_bytes(*, settings: Settings, storage_key: str) -> bool:
    """Remove stored original recording bytes from private disk storage."""
    target = resolve_safe_audio_path(settings, storage_key)
    if target.exists() and target.is_file():
        target.unlink()
        return True
    return False
