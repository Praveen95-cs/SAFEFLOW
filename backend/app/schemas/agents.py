"""Structured Pydantic output schemas for SAFEFLOW's 5 LangGraph agents."""

from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import DecisionCategory, SeverityLevel
from app.schemas.invariants import EvidenceRef

AgentExecutionStatus = Literal["completed", "failed", "timed_out"]


class AgentFindingItem(BaseModel):
    """Structured violation finding emitted by a specialist LangGraph agent."""

    category: str = Field(min_length=1, max_length=64)
    severity: SeverityLevel
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1)
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list)


class SpecialistAgentOutput(BaseModel):
    """Structured output contract shared by the 4 independent analyst agents."""

    findings: list[AgentFindingItem] = Field(default_factory=list)
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    summary: str = Field(min_length=1, max_length=2000)


class EvidenceRiskAgentOutput(BaseModel):
    """Structured synthesis output from the Evidence and Risk Assessment Agent."""

    proposed_decision: DecisionCategory
    risk_score: float = Field(ge=0.0, le=100.0)
    confidence: float = Field(ge=0.0, le=1.0)
    disagreements: list[str] = Field(default_factory=list)
    rationale: str = Field(min_length=1, max_length=3000)


class AgentExecutionTrace(BaseModel):
    """Per-agent execution telemetry stored for auditability and AgentRun persistence."""

    agent_name: str
    status: AgentExecutionStatus
    model_name: str | None = None
    latency_ms: float | None = Field(default=None, ge=0.0)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    findings_count: int = Field(default=0, ge=0)
    error_message: str | None = None
    summary: str = ""
    raw_output: dict[str, Any] | None = None
