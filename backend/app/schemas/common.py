"""Shared enumerations, UTC datetime serialization, and strict base schema definitions."""

from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, PlainSerializer


def _normalize_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _serialize_utc(dt: datetime) -> str:
    return _normalize_utc(dt).isoformat().replace("+00:00", "Z")


UTCDateTime = Annotated[
    datetime,
    AfterValidator(_normalize_utc),
    PlainSerializer(_serialize_utc, return_type=str, when_used="json"),
]


class StrictBaseSchema(BaseModel):
    """Base schema rejecting unknown input fields."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CallStatus(StrEnum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ANALYZED = "analyzed"


class ProcessingStatus(StrEnum):
    CREATED = "CREATED"
    ACTIVE = "ACTIVE"
    QUEUED = "QUEUED"
    ANALYZING = "ANALYZING"
    COMPLETED = "COMPLETED"
    COMPLETED_WITH_WARNINGS = "COMPLETED_WITH_WARNINGS"
    FAILED = "FAILED"


class AgentRunStatus(StrEnum):
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    TIMED_OUT = "TIMED_OUT"


class ComponentHealthStatus(StrEnum):
    OPERATIONAL = "Operational"
    DEGRADED = "Degraded"
    UNAVAILABLE = "Unavailable"


class DecisionCategory(StrEnum):
    SAFE = "SAFE"
    WARN = "WARN"
    BLOCK = "BLOCK"
    REVIEW = "REVIEW"


class SpeakerRole(StrEnum):
    USER = "user"
    AGENT = "agent"
    SYSTEM = "system"
    TOOL = "tool"


class EventType(StrEnum):
    UTTERANCE = "utterance"
    AUTH_VERIFIED = "auth_verified"
    TOOL_CALL = "tool_call"
    CONFIRMATION = "confirmation"
    TRANSACTION_EXECUTED = "transaction_executed"
    CALL_ENDED = "call_ended"


class SeverityLevel(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class ReviewStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    OVERRIDDEN = "overridden"
    ESCALATED = "escalated"
