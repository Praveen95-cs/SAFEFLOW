"""Shared enumerations and strict base schema definitions."""

from enum import StrEnum

from pydantic import BaseModel, ConfigDict


class StrictBaseSchema(BaseModel):
    """Base schema rejecting unknown input fields."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CallStatus(StrEnum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ANALYZED = "analyzed"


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
