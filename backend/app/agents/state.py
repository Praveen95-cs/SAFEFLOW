"""LangGraph state definition supporting parallel fan-out across analyst agents."""

import operator
from typing import Annotated, Any, TypedDict

from app.db.models import ConversationEvent
from app.schemas.agents import AgentExecutionTrace
from app.schemas.common import CallStatus, DecisionCategory
from app.schemas.invariants import (
    EvaluationStatus,
    FindingCandidate,
    InvariantEvaluationOutput,
)


class AnalysisGraphState(TypedDict, total=False):
    """Shared state passed across the 5 LangGraph agents and invariant gate."""

    call_id: str
    call_status: CallStatus
    policy_id: str | None
    policy_name: str | None
    policy_version: str | None
    policy_rules: dict[str, Any]
    events: list[ConversationEvent]
    transcript_context: str

    # Offline local ML batch telemetry prepared once per call analysis
    local_ml_enabled: bool
    local_ml_required: bool
    ml_model_status: dict[str, Any]
    ml_assessments: dict[str, dict[str, Any]]

    # Prior verified real-time findings carried into post-call invariant verification
    prior_findings: list[FindingCandidate]

    # Fan-out reducers for the 4 parallel specialist agents
    candidate_findings: Annotated[list[FindingCandidate], operator.add]
    agent_traces: Annotated[list[AgentExecutionTrace], operator.add]
    agent_errors: Annotated[list[str], operator.add]
    agent_ml_signals: Annotated[list[dict[str, Any]], operator.add]
    ml_uncertainty_signals: Annotated[list[str], operator.add]

    # Aggregation outputs from Evidence & Risk Assessment Agent
    aggregated_findings: list[FindingCandidate]
    disagreements: list[str]
    aggregate_confidence: float
    proposed_decision: DecisionCategory
    proposed_risk_score: float
    assessment_rationale: str
    evaluation_status: EvaluationStatus

    # Authoritative deterministic invariant output
    invariant_output: InvariantEvaluationOutput
