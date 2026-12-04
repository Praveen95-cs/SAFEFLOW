"""Pydantic schemas for deterministic invariant verification and evidence traceability."""

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import DecisionCategory, SeverityLevel

EvaluationStatus = Literal["complete", "partial_failure", "failed", "timed_out"]
EvaluationStage = Literal["realtime", "post_call"]


class EvidenceRef(BaseModel):
    """Structured reference tying a finding or invariant check to a persisted event."""

    event_id: str
    seq: int = Field(ge=1)
    quote: str = Field(default="", max_length=1000)
    field_source: Literal["transcript_text", "tool_name", "payload_json", "event_type"] = (
        "transcript_text"
    )


class FindingCandidate(BaseModel):
    """Candidate finding emitted by deterministic guards or downstream analysis agents."""

    source_agent: str = Field(min_length=1, max_length=64)
    category: str = Field(min_length=1, max_length=64)
    severity: SeverityLevel
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list)
    verified: bool = False


class InvariantCheckResult(BaseModel):
    """Result of executing a single numbered invariant (INV-01..INV-08)."""

    invariant_id: str
    invariant_name: str
    passed: bool
    enforced_decision: DecisionCategory
    severity: SeverityLevel | None = None
    reason: str
    evidence_refs: list[EvidenceRef] = Field(default_factory=list)


class InvariantEvaluationOutput(BaseModel):
    """Authoritative decision and audit metadata returned by the InvariantEngine."""

    final_decision: DecisionCategory
    proposed_decision: DecisionCategory
    invariant_overridden: bool
    override_reasons: list[str] = Field(default_factory=list)
    checks: list[InvariantCheckResult]
    validated_findings: list[FindingCandidate]
    evaluation_status: EvaluationStatus
    stage: EvaluationStage
    policy_id: str | None = None
    policy_name: str | None = None
    policy_version: str | None = None
    risk_score: float = Field(ge=0.0, le=100.0)
