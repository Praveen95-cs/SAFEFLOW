"""LangGraph StateGraph orchestrating the 5 SAFEFLOW agents + deterministic invariant gate."""

from functools import partial
from typing import Any

from langgraph.graph import END, START, StateGraph

from app.agents.adversarial_agent import adversarial_detection_node
from app.agents.evidence_risk_agent import evidence_risk_assessment_node
from app.agents.policy_agent import policy_compliance_node
from app.agents.prompts import serialize_events_for_prompt
from app.agents.safety_agent import safety_detection_node
from app.agents.state import AnalysisGraphState
from app.agents.workflow_agent import workflow_verification_node
from app.db.models import ConversationEvent
from app.invariants.engine import InvariantEngine
from app.llm.base import LLMProvider
from app.ml.inference import LocalSafetyMLModel
from app.ml.registry import get_local_ml_model
from app.schemas.common import CallStatus, DecisionCategory
from app.schemas.invariants import FindingCandidate


def deterministic_invariant_gate_node(
    state: AnalysisGraphState,
    *,
    invariant_engine: InvariantEngine,
) -> dict[str, object]:
    """Final authoritative node enforcing INV-01..INV-08 over aggregated agent outputs."""
    output = invariant_engine.evaluate(
        events=state["events"],
        findings=state.get("aggregated_findings", []),
        proposed_decision=state.get("proposed_decision", DecisionCategory.REVIEW),
        evaluation_status=state.get("evaluation_status", "failed"),
        failure_reasons=state.get("agent_errors", []),
        policy_id=state.get("policy_id"),
        policy_name=state.get("policy_name"),
        policy_version=state.get("policy_version"),
        policy_rules=state.get("policy_rules"),
        call_accepted=True,
        call_status=state.get("call_status", CallStatus.COMPLETED),
        stage="post_call",
        proposed_risk_score=state.get("proposed_risk_score", 0.0),
    )
    return {"invariant_output": output}


def build_analysis_graph(
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float = 20.0,
    invariant_engine: InvariantEngine | None = None,
) -> Any:
    """Compile the parallel 5-agent LangGraph workflow ending at the deterministic gate."""
    engine = invariant_engine or InvariantEngine()
    graph = StateGraph(AnalysisGraphState)

    graph.add_node(
        "safety_detection",
        partial(safety_detection_node, llm_provider=llm_provider, timeout_seconds=timeout_seconds),
    )
    graph.add_node(
        "policy_compliance",
        partial(policy_compliance_node, llm_provider=llm_provider, timeout_seconds=timeout_seconds),
    )
    graph.add_node(
        "workflow_verification",
        partial(
            workflow_verification_node,
            llm_provider=llm_provider,
            timeout_seconds=timeout_seconds,
        ),
    )
    graph.add_node(
        "adversarial_detection",
        partial(
            adversarial_detection_node,
            llm_provider=llm_provider,
            timeout_seconds=timeout_seconds,
        ),
    )
    graph.add_node(
        "evidence_risk_assessment",
        partial(
            evidence_risk_assessment_node,
            llm_provider=llm_provider,
            timeout_seconds=timeout_seconds,
        ),
    )
    graph.add_node(
        "deterministic_invariant_gate",
        partial(deterministic_invariant_gate_node, invariant_engine=engine),
    )

    # Fan-out 4 independent analyst agents in parallel from START
    specialist_nodes = (
        "safety_detection",
        "policy_compliance",
        "workflow_verification",
        "adversarial_detection",
    )
    for node_name in specialist_nodes:
        graph.add_edge(START, node_name)
        graph.add_edge(node_name, "evidence_risk_assessment")

    graph.add_edge("evidence_risk_assessment", "deterministic_invariant_gate")
    graph.add_edge("deterministic_invariant_gate", END)

    return graph.compile()


def run_multi_agent_analysis(
    *,
    call_id: str,
    events: list[ConversationEvent],
    llm_provider: LLMProvider,
    call_status: CallStatus = CallStatus.COMPLETED,
    policy_id: str | None = None,
    policy_name: str | None = None,
    policy_version: str | None = None,
    policy_rules: dict[str, Any] | None = None,
    prior_findings: list[FindingCandidate] | None = None,
    timeout_seconds: float = 20.0,
    ml_model: LocalSafetyMLModel | None = None,
    local_ml_enabled: bool = True,
    local_ml_required: bool = False,
) -> AnalysisGraphState:
    """Execute the full 5-agent LangGraph pipeline and deterministic invariant gate."""
    compiled = build_analysis_graph(
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
    )

    if not local_ml_enabled:
        active_ml_model = LocalSafetyMLModel.disabled()
    elif ml_model is not None:
        active_ml_model = ml_model
    else:
        active_ml_model = get_local_ml_model(strict=False)

    batch_preds, batch_latency_ms = (
        active_ml_model.predict_event_batch(events)
        if active_ml_model.available
        else ({}, 0.0)
    )
    ml_assessments = {
        evt_id: pred.model_dump(mode="json")
        for evt_id, pred in batch_preds.items()
    }
    ml_model_status = {
        "enabled": local_ml_enabled,
        "required": local_ml_required,
        "available": active_ml_model.available,
        "model_version": active_ml_model.model_version,
        "bundle_sha256": active_ml_model.model_sha256,
        "batch_latency_ms": batch_latency_ms,
        "error_message": active_ml_model.load_error,
    }

    transcript_context = serialize_events_for_prompt(
        events,
        policy_rules=policy_rules,
        ml_assessments=ml_assessments if ml_assessments else None,
    )
    initial_state: AnalysisGraphState = {
        "call_id": call_id,
        "call_status": call_status,
        "policy_id": policy_id,
        "policy_name": policy_name,
        "policy_version": policy_version,
        "policy_rules": policy_rules or {},
        "events": events,
        "transcript_context": transcript_context,
        "local_ml_enabled": local_ml_enabled,
        "local_ml_required": local_ml_required,
        "ml_model_status": ml_model_status,
        "ml_assessments": ml_assessments,
        "prior_findings": prior_findings or [],
        "candidate_findings": [],
        "agent_traces": [],
        "agent_errors": [],
        "agent_ml_signals": [],
        "ml_uncertainty_signals": [],
    }
    return compiled.invoke(initial_state)
