"""Complete auditable call report schema including workflow state transitions."""

from pydantic import BaseModel

from app.schemas.calls import AuditLogResponse, CallResponse, PolicyResponse
from app.schemas.decisions import (
    AgentFindingResponse,
    AgentRunResponse,
    HumanReviewResponse,
    SafetyDecisionResponse,
)
from app.schemas.events import ConversationEventResponse


class WorkflowTransitionItem(BaseModel):
    """Deterministic workflow state transition derived from an ordered event."""

    seq: int
    event_id: str
    event_type: str
    from_stage: str
    to_stage: str
    compliant: bool
    note: str


class CallReportResponse(BaseModel):
    """Complete auditable report for a monitored call."""

    call: CallResponse
    policy: PolicyResponse | None
    events: list[ConversationEventResponse]
    workflow_transitions: list[WorkflowTransitionItem]
    agent_runs: list[AgentRunResponse]
    findings: list[AgentFindingResponse]
    safety_decisions: list[SafetyDecisionResponse]
    audit_logs: list[AuditLogResponse]
    human_reviews: list[HumanReviewResponse]
