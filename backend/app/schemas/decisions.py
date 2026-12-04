"""Pydantic schemas for decisions, findings, agent runs, interventions, and reviews."""

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import (
    AgentRunStatus,
    DecisionCategory,
    ReviewStatus,
    SeverityLevel,
    StrictBaseSchema,
    UTCDateTime,
)

InterventionAction = Literal[
    "allow_continue",
    "inject_compliance_reminder",
    "flag_for_human_review",
    "halt_and_block_action",
]
InterventionUrgency = Literal["none", "low", "high", "critical"]


class InterventionRecommendation(BaseModel):
    """Simulated real-time intervention recommendation derived from safety decision."""

    action: InterventionAction
    urgency: InterventionUrgency
    decision: DecisionCategory
    recommended_message: str
    simulated: bool = True
    disclaimer: str = (
        "Simulated MVP recommendation only; no live telephony channel is controlled."
    )


class SimulatedInterventionRequest(StrictBaseSchema):
    """Payload to trigger a simulated MVP intervention for a monitored call."""

    requested_action: InterventionAction | None = None
    reason: str = Field(default="", max_length=1000)
    triggered_by: str = Field(default="operator", min_length=1, max_length=128)


class SimulatedInterventionResponse(BaseModel):
    """Audit-backed response for a simulated MVP intervention."""

    audit_log_id: UUID
    call_id: UUID
    decision: DecisionCategory | None
    executed_action: InterventionAction
    urgency: InterventionUrgency
    reason: str
    simulated: bool = True
    disclaimer: str = (
        "Simulated MVP intervention logged; no external live voice agent was modified."
    )
    created_at: UTCDateTime


def normalize_agent_status(raw_status: str | None) -> AgentRunStatus:
    """Normalize internal AgentRun status into canonical Part 5 AgentRunStatus."""
    s = (raw_status or "").strip().lower()
    if s in {"completed", "succeeded"}:
        return AgentRunStatus.SUCCEEDED
    if s == "timed_out":
        return AgentRunStatus.TIMED_OUT
    if s == "failed":
        return AgentRunStatus.FAILED
    if s == "running":
        return AgentRunStatus.RUNNING
    return AgentRunStatus.PENDING


class AgentRunResponse(BaseModel):
    """Persisted execution record for an evaluation agent."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    execution_id: str | None = None
    stage: str
    agent_name: str
    status: str
    normalized_status: AgentRunStatus = AgentRunStatus.PENDING
    model_name: str | None
    latency_ms: float | None
    error_message: str | None
    raw_output_json: dict[str, Any] | None
    started_at: UTCDateTime
    completed_at: UTCDateTime | None
    created_at: UTCDateTime

    @model_validator(mode="after")
    def _fill_normalized(self) -> "AgentRunResponse":
        self.normalized_status = normalize_agent_status(self.status)
        return self


class AgentFindingResponse(BaseModel):
    """Persisted safety, policy, workflow, or adversarial finding."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    agent_run_id: UUID | None
    source_agent: str
    category: str
    severity: SeverityLevel
    title: str
    description: str
    evidence_refs_json: list[dict[str, Any]]
    verified: bool
    created_at: UTCDateTime


class SafetyDecisionResponse(BaseModel):
    """Persisted auditable safety decision (SAFE, WARN, BLOCK, REVIEW)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    execution_id: str | None = None
    policy_id: UUID | None
    policy_name: str | None
    policy_version: str | None
    stage: str
    decision: DecisionCategory
    proposed_decision: DecisionCategory | None
    invariant_overridden: bool
    override_reasons_json: list[str]
    invariant_results_json: list[dict[str, Any]]
    risk_score: float
    latency_ms: float | None
    disagreements_json: list[str]
    evaluation_status: str
    rationale: str
    created_at: UTCDateTime


class AnalyzeCallRequest(StrictBaseSchema):
    """Optional parameters for triggering post-call analysis."""

    timeout_seconds: float | None = Field(default=None, gt=0.0, le=120.0)


class HumanReviewCreateRequest(StrictBaseSchema):
    """Payload to record a human safety operator's review."""

    reviewer_id: str = Field(min_length=1, max_length=128)
    status: ReviewStatus
    resolution_decision: DecisionCategory | None = None
    notes: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def _validate_resolution(self) -> "HumanReviewCreateRequest":
        if self.status == ReviewStatus.OVERRIDDEN and self.resolution_decision is None:
            raise ValueError("resolution_decision is required when status is 'overridden'.")
        return self


class HumanReviewResponse(BaseModel):
    """Persisted human review record."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    call_id: UUID
    safety_decision_id: UUID | None
    reviewer_id: str
    status: ReviewStatus
    resolution_decision: DecisionCategory | None
    notes: str
    reviewed_at: UTCDateTime | None
    created_at: UTCDateTime
