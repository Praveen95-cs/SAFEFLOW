"""Schemas for calls, policies, audit logs, and status responses."""

from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import (
    CallStatus,
    DecisionCategory,
    ProcessingStatus,
    StrictBaseSchema,
    UTCDateTime,
)


class PolicyCreateRequest(StrictBaseSchema):
    """Payload to create a safety/compliance policy."""

    name: str = Field(min_length=1, max_length=128)
    version: str = Field(default="1.0.0", min_length=1, max_length=32)
    description: str = Field(default="", max_length=2000)
    rules: dict[str, Any] = Field(default_factory=dict)
    is_active: bool = True


class PolicyResponse(BaseModel):
    """Persisted policy representation."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    version: str
    description: str
    rules_json: dict[str, Any]
    is_active: bool
    created_at: UTCDateTime
    updated_at: UTCDateTime


class CallCreateRequest(StrictBaseSchema):
    """Payload to register a new monitored voice-agent call."""

    external_call_id: str = Field(min_length=1, max_length=128)
    agent_name: str = Field(min_length=1, max_length=128)
    channel: str = Field(default="voice", min_length=1, max_length=64)
    policy_id: UUID | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class CallResponse(BaseModel):
    """Persisted call representation."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    external_call_id: str
    agent_name: str
    channel: str
    policy_id: UUID | None
    status: CallStatus
    processing_status: ProcessingStatus = ProcessingStatus.CREATED
    current_decision: DecisionCategory | None
    metadata_json: dict[str, Any]
    started_at: UTCDateTime
    ended_at: UTCDateTime | None
    created_at: UTCDateTime
    updated_at: UTCDateTime


class CallStatusResponse(BaseModel):
    """Call operational status summary including counts and latest audit entry."""

    call_id: UUID
    external_call_id: str
    status: CallStatus
    processing_status: ProcessingStatus = ProcessingStatus.CREATED
    current_decision: DecisionCategory | None
    event_count: int
    last_seq: int | None
    audit_log_count: int
    started_at: UTCDateTime
    ended_at: UTCDateTime | None
    updated_at: UTCDateTime


class AuditLogResponse(BaseModel):
    """Persisted audit log entry."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID | None
    actor: str
    action: str
    resource_type: str
    resource_id: UUID
    details_json: dict[str, Any]
    created_at: UTCDateTime
