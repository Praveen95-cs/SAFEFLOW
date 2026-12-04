"""Schemas for ordered, idempotent conversation event ingestion."""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import EventType, SpeakerRole, StrictBaseSchema
from app.schemas.decisions import (
    AgentFindingResponse,
    InterventionRecommendation,
    SafetyDecisionResponse,
)


class EventIngestRequest(StrictBaseSchema):
    """Payload for ingesting a single transcript or workflow event."""

    idempotency_key: str = Field(min_length=1, max_length=128)
    seq: int = Field(ge=1, le=2_147_483_647)
    speaker: SpeakerRole
    event_type: EventType
    transcript_text: str = Field(default="", max_length=10000)
    tool_name: str | None = Field(default=None, min_length=1, max_length=128)
    payload: dict[str, Any] = Field(default_factory=dict)
    occurred_at: datetime | None = None

    @model_validator(mode="after")
    def _validate_event_semantics(self) -> "EventIngestRequest":
        if self.event_type == EventType.UTTERANCE and not self.transcript_text:
            raise ValueError("transcript_text is required for utterance events.")
        if self.event_type == EventType.TOOL_CALL and not self.tool_name:
            raise ValueError("tool_name is required for tool_call events.")
        return self


class ConversationEventResponse(BaseModel):
    """Persisted conversation event representation."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    idempotency_key: str
    seq: int
    speaker: SpeakerRole
    event_type: EventType
    transcript_text: str
    tool_name: str | None
    payload_json: dict[str, Any]
    occurred_at: datetime
    created_at: datetime


class EventIngestResponse(BaseModel):
    """Response returned after ingesting (or replaying) a conversation event."""

    event: ConversationEventResponse
    duplicate_prevented: bool
    call_status: str
    realtime_decision: SafetyDecisionResponse | None = None
    realtime_findings: list[AgentFindingResponse] = Field(default_factory=list)
    intervention_recommendation: InterventionRecommendation | None = None
    post_call_decision: SafetyDecisionResponse | None = None
