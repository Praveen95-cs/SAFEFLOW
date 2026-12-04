"""Pydantic schemas for original audio recordings, timestamped segments, and voice evidence."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import SeverityLevel, StrictBaseSchema, UTCDateTime


class TranscriptWordItem(BaseModel):
    """Word-level timing emitted during timestamped speech recognition."""

    word: str
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)


class AudioRecordingResponse(BaseModel):
    """Metadata for an uploaded call recording (never exposes raw filesystem paths)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    original_filename: str
    content_type: str
    file_extension: str
    byte_size: int
    sha256_checksum: str
    duration_ms: int | None = None
    sample_rate_hz: int | None = None
    channels: int | None = None
    upload_source: str
    uploaded_by: str
    training_authorized: bool = False
    retention_until: UTCDateTime
    deleted_at: UTCDateTime | None = None
    transcription_status: str
    transcription_engine: str | None = None
    transcription_engine_version: str | None = None
    language: str | None = None
    language_probability: float | None = None
    transcription_error: str | None = None
    created_at: UTCDateTime
    updated_at: UTCDateTime


class TranscriptSegmentResponse(BaseModel):
    """Recognized ASR segment with start/end millisecond timestamps and optional word timings."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    audio_recording_id: UUID
    event_id: UUID | None = None
    seq: int
    speaker: str | None = None
    text: str
    start_ms: int
    end_ms: int
    confidence: float | None = None
    timestamp_precision: Literal["word", "segment"]
    words_json: list[TranscriptWordItem] = Field(default_factory=list)
    alignment_score: float | None = None
    created_at: UTCDateTime


class AudioUploadResponse(BaseModel):
    """Response returned after validating, saving, and optionally transcribing call audio."""

    recording: AudioRecordingResponse
    segments: list[TranscriptSegmentResponse] = Field(default_factory=list)
    linked_findings_count: int = 0


class AudioTranscribeRequest(StrictBaseSchema):
    """Options for running or re-running speech recognition on an uploaded recording."""

    ingest_events: bool = False


class AudioAccessGrantResponse(BaseModel):
    """Short-lived scoped authorization token for streaming a private recording."""

    call_id: UUID
    audio_id: UUID
    token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in_seconds: int
    expires_at: UTCDateTime
    stream_url: str


class AudioDeleteResponse(BaseModel):
    """Audit confirmation for deleting a stored voice recording per retention policy."""

    call_id: UUID
    audio_id: UUID
    deleted: bool
    cleared_findings_count: int = 0
    audit_log_id: UUID


class VoiceDetectionSummary(BaseModel):
    """Compact audio-verified finding item for Overview and triage widgets."""

    finding_id: UUID
    call_id: UUID
    external_call_id: str
    audio_recording_id: UUID
    segment_id: UUID | None = None
    category: str
    severity: SeverityLevel
    title: str
    quote: str
    start_ms: int
    end_ms: int
    timestamp_precision: Literal["word", "segment"] = "segment"
    timestamp_confidence: float | None = None
    created_at: UTCDateTime


class VoiceEvidenceOverviewSummary(BaseModel):
    """Compact Overview metrics summarizing audio-backed safety monitoring."""

    calls_with_recordings: int = 0
    total_recordings: int = 0
    audio_verified_detections: int = 0
    latest_voice_detections: list[VoiceDetectionSummary] = Field(default_factory=list)
