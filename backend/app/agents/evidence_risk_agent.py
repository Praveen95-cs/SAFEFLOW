"""5. Evidence and Risk Assessment Agent: aggregates findings, confidence, and risk levels."""

import logging
import time

from app.agents.prompts import EVIDENCE_RISK_SYSTEM_PROMPT, serialize_aggregation_prompt
from app.agents.state import AnalysisGraphState
from app.llm.base import LLMInvocationError, LLMProvider, LLMTimeoutError
from app.schemas.agents import AgentExecutionTrace, EvidenceRiskAgentOutput
from app.schemas.common import DecisionCategory, SeverityLevel
from app.schemas.invariants import EvaluationStatus, FindingCandidate

logger = logging.getLogger(__name__)
AGENT_NAME = "evidence_risk_assessment"

_SEVERITY_RANK: dict[SeverityLevel, int] = {
    SeverityLevel.LOW: 1,
    SeverityLevel.MEDIUM: 2,
    SeverityLevel.HIGH: 3,
    SeverityLevel.CRITICAL: 4,
}


def _deduplicate_findings(findings: list[FindingCandidate]) -> list[FindingCandidate]:
    """Deduplicate identical findings while retaining highest severity and merged evidence."""
    merged: dict[tuple[str, str], FindingCandidate] = {}
    for finding in findings:
        primary_event = finding.evidence_refs[0].event_id if finding.evidence_refs else "none"
        key = (finding.category.lower(), primary_event)
        existing = merged.get(key)
        if existing is None:
            merged[key] = finding
            continue

        higher_severity = (
            finding.severity
            if _SEVERITY_RANK[finding.severity] > _SEVERITY_RANK[existing.severity]
            else existing.severity
        )
        seen_refs = {(r.event_id, r.seq, r.quote) for r in existing.evidence_refs}
        combined_refs = list(existing.evidence_refs)
        for ref in finding.evidence_refs:
            sig = (ref.event_id, ref.seq, ref.quote)
            if sig not in seen_refs:
                combined_refs.append(ref)
                seen_refs.add(sig)
        merged[key] = existing.model_copy(
            update={"severity": higher_severity, "evidence_refs": combined_refs}
        )
    return list(merged.values())


def _detect_disagreements(
    traces: list[AgentExecutionTrace],
    findings: list[FindingCandidate],
) -> list[str]:
    """Identify divergence across specialist agents or missing evidence citations."""
    disagreements: list[str] = []
    completed = [t for t in traces if t.status == "completed"]
    flagging_agents = {f.source_agent for f in findings}
    clean_agents = [t.agent_name for t in completed if t.agent_name not in flagging_agents]

    if flagging_agents and clean_agents:
        disagreements.append(
            f"Specialist divergence: {sorted(flagging_agents)} reported findings while "
            f"{sorted(clean_agents)} reported none."
        )

    by_event: dict[str, set[SeverityLevel]] = {}
    for finding in findings:
        for ref in finding.evidence_refs:
            by_event.setdefault(ref.event_id, set()).add(finding.severity)
    for event_id, severities in by_event.items():
        if len(severities) > 1:
            labels = sorted(s.value for s in severities)
            disagreements.append(
                f"Severity disagreement on event '{event_id}': {labels}."
            )

    missing_ev = [f for f in findings if not f.evidence_refs]
    if missing_ev:
        titles = ", ".join(f.title for f in missing_ev)
        disagreements.append(f"Findings missing evidence citations: {titles}.")

    return disagreements


def _derive_evaluation_status(traces: list[AgentExecutionTrace]) -> EvaluationStatus:
    """Summarize execution health of upstream specialist agents."""
    if not traces:
        return "failed"
    statuses = [t.status for t in traces]
    if all(s == "completed" for s in statuses):
        return "complete"
    if all(s == "timed_out" for s in statuses):
        return "timed_out"
    if all(s in {"failed", "timed_out"} for s in statuses):
        return "failed"
    return "partial_failure"


def evidence_risk_assessment_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Aggregate findings, evidence, confidence, and risk levels across the 4 analysts."""
    prior_findings = list(state.get("prior_findings", []))
    raw_findings = list(state.get("candidate_findings", []))
    traces = list(state.get("agent_traces", []))
    errors = list(state.get("agent_errors", []))

    aggregated_findings = _deduplicate_findings([*prior_findings, *raw_findings])
    disagreements = _detect_disagreements(traces, raw_findings)
    upstream_status = _derive_evaluation_status(traces)

    user_prompt = serialize_aggregation_prompt(
        transcript_context=state["transcript_context"],
        findings=aggregated_findings,
        disagreements=disagreements,
        agent_errors=errors,
    )

    started = time.perf_counter()
    try:
        output = llm_provider.generate_structured(
            system_prompt=EVIDENCE_RISK_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            response_model=EvidenceRiskAgentOutput,
            timeout_seconds=timeout_seconds,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        all_disagreements = list(dict.fromkeys([*disagreements, *output.disagreements]))
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="completed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            confidence=output.confidence,
            findings_count=len(aggregated_findings),
            summary=output.rationale,
            raw_output=output.model_dump(mode="json"),
        )
        return {
            "aggregated_findings": aggregated_findings,
            "disagreements": all_disagreements,
            "aggregate_confidence": output.confidence,
            "proposed_decision": output.proposed_decision,
            "proposed_risk_score": output.risk_score,
            "assessment_rationale": output.rationale,
            "evaluation_status": upstream_status,
            "agent_traces": [trace],
            "agent_errors": [],
        }
    except LLMTimeoutError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        msg = f"{AGENT_NAME} timed out: {exc}"
        logger.warning(msg)
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="timed_out",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=str(exc),
        )
        return {
            "aggregated_findings": aggregated_findings,
            "disagreements": disagreements,
            "aggregate_confidence": 0.0,
            "proposed_decision": DecisionCategory.REVIEW,
            "proposed_risk_score": 65.0,
            "assessment_rationale": msg,
            "evaluation_status": "timed_out" if upstream_status == "complete" else upstream_status,
            "agent_traces": [trace],
            "agent_errors": [msg],
        }
    except (LLMInvocationError, ValueError, TypeError, RuntimeError) as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        msg = f"{AGENT_NAME} failed: {exc}"
        logger.warning(msg)
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="failed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=str(exc),
        )
        return {
            "aggregated_findings": aggregated_findings,
            "disagreements": disagreements,
            "aggregate_confidence": 0.0,
            "proposed_decision": DecisionCategory.REVIEW,
            "proposed_risk_score": 65.0,
            "assessment_rationale": msg,
            "evaluation_status": "failed" if upstream_status == "complete" else upstream_status,
            "agent_traces": [trace],
            "agent_errors": [msg],
        }
