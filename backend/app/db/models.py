"""SQLAlchemy ORM models for SAFEFLOW."""

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UTCDateTime, UUIDPrimaryKeyMixin, utc_now


class Policy(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Safety and compliance policy profile applied to monitored calls."""

    __tablename__ = "policies"

    name: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    version: Mapped[str] = mapped_column(String(32), nullable=False, default="1.0.0")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    rules_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    calls: Mapped[list["Call"]] = relationship(back_populates="policy")


class Call(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Monitored AI voice-agent conversation session."""

    __tablename__ = "calls"

    external_call_id: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    agent_name: Mapped[str] = mapped_column(String(128), nullable=False)
    channel: Mapped[str] = mapped_column(String(64), nullable=False, default="voice")
    policy_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("policies.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    processing_status: Mapped[str] = mapped_column(String(32), nullable=False, default="CREATED")
    current_decision: Mapped[str | None] = mapped_column(String(16), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    started_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utc_now,
        nullable=False,
    )
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    policy: Mapped[Policy | None] = relationship(back_populates="calls")
    events: Mapped[list["ConversationEvent"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
        order_by="ConversationEvent.seq",
    )
    agent_runs: Mapped[list["AgentRun"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    findings: Mapped[list["AgentFinding"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    safety_decisions: Mapped[list["SafetyDecision"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    audit_logs: Mapped[list["AuditLog"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    human_reviews: Mapped[list["HumanReview"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    audio_recordings: Mapped[list["AudioRecording"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
    )
    transcript_segments: Mapped[list["TranscriptSegment"]] = relationship(
        back_populates="call",
        cascade="all, delete-orphan",
        order_by="TranscriptSegment.seq",
    )


class ConversationEvent(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Ordered, idempotent transcript or workflow event within a call."""

    __tablename__ = "conversation_events"
    __table_args__ = (
        UniqueConstraint("call_id", "seq", name="uq_conversation_events_call_seq"),
        UniqueConstraint("call_id", "idempotency_key", name="uq_conversation_events_call_idem"),
        Index("ix_conversation_events_call_seq", "call_id", "seq"),
    )

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    speaker: Mapped[str] = mapped_column(String(32), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    transcript_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tool_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    occurred_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utc_now,
        nullable=False,
    )

    call: Mapped[Call] = relationship(back_populates="events")


class AgentRun(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Execution record for a specialized evaluation agent on a call."""

    __tablename__ = "agent_runs"

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    execution_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    stage: Mapped[str] = mapped_column(String(32), nullable=False)
    agent_name: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    model_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    latency_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_output_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    started_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utc_now,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    call: Mapped[Call] = relationship(back_populates="agent_runs")
    findings: Mapped[list["AgentFinding"]] = relationship(
        back_populates="agent_run",
        cascade="all, delete-orphan",
    )


class AgentFinding(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Individual safety, policy, workflow, or adversarial finding tied to evidence."""

    __tablename__ = "agent_findings"

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    agent_run_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("agent_runs.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_agent: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_refs_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    call: Mapped[Call] = relationship(back_populates="findings")
    agent_run: Mapped[AgentRun | None] = relationship(back_populates="findings")


class SafetyDecision(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Auditable safety decision (SAFE, WARN, BLOCK, REVIEW) for a call stage."""

    __tablename__ = "safety_decisions"

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    execution_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    policy_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("policies.id", ondelete="SET NULL"),
        nullable=True,
    )
    policy_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    policy_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    stage: Mapped[str] = mapped_column(String(32), nullable=False)
    decision: Mapped[str] = mapped_column(String(16), nullable=False)
    proposed_decision: Mapped[str | None] = mapped_column(String(16), nullable=True)
    invariant_overridden: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    override_reasons_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    invariant_results_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )
    risk_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    latency_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    disagreements_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    evaluation_status: Mapped[str] = mapped_column(String(32), nullable=False, default="complete")
    rationale: Mapped[str] = mapped_column(Text, nullable=False, default="")

    call: Mapped[Call] = relationship(back_populates="safety_decisions")
    human_reviews: Mapped[list["HumanReview"]] = relationship(
        back_populates="safety_decision",
        cascade="all, delete-orphan",
    )


class AuditLog(UUIDPrimaryKeyMixin, Base):
    """Immutable audit trail recording system actions, decisions, and state transitions."""

    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_call_created", "call_id", "created_at"),)

    call_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=True,
    )
    actor: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(128), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str] = mapped_column(String(36), nullable=False)
    details_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utc_now,
        nullable=False,
    )

    call: Mapped[Call | None] = relationship(back_populates="audit_logs")


class HumanReview(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Human-in-the-loop review record for REVIEW or BLOCK decisions."""

    __tablename__ = "human_reviews"

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    safety_decision_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("safety_decisions.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewer_id: Mapped[str] = mapped_column(String(128), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    resolution_decision: Mapped[str | None] = mapped_column(String(16), nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    call: Mapped[Call] = relationship(back_populates="human_reviews")
    safety_decision: Mapped[SafetyDecision | None] = relationship(back_populates="human_reviews")


class AudioRecording(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Original uploaded call audio recording stored privately outside public static roots."""

    __tablename__ = "audio_recordings"
    __table_args__ = (Index("ix_audio_recordings_call_created", "call_id", "created_at"),)

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    storage_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(64), nullable=False)
    file_extension: Mapped[str] = mapped_column(String(16), nullable=False)
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_checksum: Mapped[str] = mapped_column(String(64), nullable=False)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sample_rate_hz: Mapped[int | None] = mapped_column(Integer, nullable=True)
    channels: Mapped[int | None] = mapped_column(Integer, nullable=True)
    upload_source: Mapped[str] = mapped_column(String(32), nullable=False, default="manual_upload")
    uploaded_by: Mapped[str] = mapped_column(String(128), nullable=False, default="operator")
    training_authorized: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    retention_until: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    transcription_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    transcription_engine: Mapped[str | None] = mapped_column(String(64), nullable=True)
    transcription_engine_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    language_probability: Mapped[float | None] = mapped_column(Float, nullable=True)
    transcription_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    call: Mapped[Call] = relationship(back_populates="audio_recordings")
    segments: Mapped[list["TranscriptSegment"]] = relationship(
        back_populates="audio_recording",
        cascade="all, delete-orphan",
        order_by="TranscriptSegment.seq",
    )


class TranscriptSegment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Timestamped ASR segment derived from an original call audio recording."""

    __tablename__ = "transcript_segments"
    __table_args__ = (
        UniqueConstraint("audio_recording_id", "seq", name="uq_transcript_segments_audio_seq"),
        Index("ix_transcript_segments_call_start", "call_id", "start_ms"),
    )

    call_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("calls.id", ondelete="CASCADE"),
        nullable=False,
    )
    audio_recording_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("audio_recordings.id", ondelete="CASCADE"),
        nullable=False,
    )
    event_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("conversation_events.id", ondelete="SET NULL"),
        nullable=True,
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    speaker: Mapped[str | None] = mapped_column(String(32), nullable=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    start_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    end_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    timestamp_precision: Mapped[str] = mapped_column(String(16), nullable=False, default="segment")
    words_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    alignment_score: Mapped[float | None] = mapped_column(Float, nullable=True)

    call: Mapped[Call] = relationship(back_populates="transcript_segments")
    audio_recording: Mapped[AudioRecording] = relationship(back_populates="segments")
