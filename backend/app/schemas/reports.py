"""Complete auditable call report schema including workflow state and pipeline progress."""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.audio import AudioRecordingResponse, TranscriptSegmentResponse
from app.schemas.calls import AuditLogResponse, CallResponse, PolicyResponse
from app.schemas.decisions import (
    AgentFindingResponse,
    AgentRunResponse,
    HumanReviewResponse,
    SafetyDecisionResponse,
)
from app.schemas.events import ConversationEventResponse

StageProgressState = Literal[
    "completed",
    "completed_with_warnings",
    "in_progress",
    "failed",
    "pending",
    "skipped",
]


class WorkflowTransitionItem(BaseModel):
    """Deterministic workflow state transition derived from an ordered event."""

    seq: int
    event_id: str
    event_type: str
    from_stage: str
    to_stage: str
    compliant: bool
    note: str


class WorkflowStateSummary(BaseModel):
    """Deterministic banking workflow summary for a monitored call."""

    current_stage: str
    expected_next_stage: str
    is_valid: bool
    authenticated: bool
    confirmed: bool
    executed_tx_count: int
    call_ended: bool


class ProcessingStageItem(BaseModel):
    """Single stage in the 7-stage call processing tracker."""

    key: str
    label: str
    status: StageProgressState
    detail: str


class CallReportResponse(BaseModel):
    """Complete auditable report for a monitored call."""

    call: CallResponse
    policy: PolicyResponse | None
    events: list[ConversationEventResponse]
    workflow_state: WorkflowStateSummary
    workflow_transitions: list[WorkflowTransitionItem]
    processing_stages: list[ProcessingStageItem] = Field(default_factory=list)
    latest_agent_runs: list[AgentRunResponse] = Field(default_factory=list)
    agent_runs: list[AgentRunResponse]
    findings: list[AgentFindingResponse]
    latest_decision: SafetyDecisionResponse | None = None
    safety_decisions: list[SafetyDecisionResponse]
    audit_logs: list[AuditLogResponse]
    human_reviews: list[HumanReviewResponse]
    audio_recordings: list[AudioRecordingResponse] = Field(default_factory=list)
    transcript_segments: list[TranscriptSegmentResponse] = Field(default_factory=list)
