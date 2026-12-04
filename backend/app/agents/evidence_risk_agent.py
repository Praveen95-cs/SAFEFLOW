"""5. Evidence and Risk Assessment Agent: aggregates specialist findings, ML signals, and uncertainty."""

from __future__ import annotations

import logging
import time
from typing import Any

from app.agents.prompts import EVIDENCE_RISK_SYSTEM_PROMPT, serialize_aggregation_prompt
from app.agents.state import AnalysisGraphState
from app.invariants.rules import verify_finding_evidence
from app.invariants.severity import SEVERITY_RISK_WEIGHT
from app.llm.base import LLMInvocationError, LLMProvider, LLMTimeoutError
from app.llm.errors import sanitize_llm_error
from app.llm.local_ml import LocalMLProvider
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
    """Deduplicate identical findings while retaining highest severity and source provenance."""
    merged: dict[tuple[str, str], FindingCandidate] = {}
    contributors: dict[tuple[str, str], list[str]] = {}

    for finding in findings:
        primary_event = finding.evidence_refs[0].event_id if finding.evidence_refs else "none"
        key = (finding.category.lower(), primary_event)
        existing = merged.get(key)
        if existing is None:
            merged[key] = finding
            contributors[key] = [finding.source_agent]
            continue

        if finding.source_agent not in contributors[key]:
            contributors[key].append(finding.source_agent)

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

        desc = existing.description
        if len(contributors[key]) > 1:
            provenance_note = f"[Provenance: {', '.join(contributors[key])}]"
            if "[Provenance:" not in desc:
                desc = f"{desc} {provenance_note}".strip()

        merged[key] = existing.model_copy(
            update={
                "severity": higher_severity,
                "evidence_refs": combined_refs,
                "description": desc,
            }
        )
    return list(merged.values())


def _detect_disagreements(
    traces: list[AgentExecutionTrace],
    findings: list[FindingCandidate],
    ml_signals: list[dict[str, Any]],
    ml_uncertainties: list[str],
) -> list[str]:
    """Identify divergence across specialist agents, ML signals, or missing evidence."""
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

    # Flag disagreement when ML flagged HIGH_CONFIDENCE_VIOLATION yet specialist produced 0 findings
    for sig in ml_signals:
        if sig.get("max_region") == "HIGH_CONFIDENCE_VIOLATION":
            agent = str(sig.get("agent_name", ""))
            agent_findings = [f for f in findings if f.source_agent == agent]
            if not agent_findings:
                disagreements.append(
                    f"ML-agent divergence: '{agent}' local head '{sig.get('domain')}' "
                    f"scored {sig.get('max_probability')} (HIGH_CONFIDENCE_VIOLATION) without a grounded finding."
                )

    for note in ml_uncertainties:
        if note not in disagreements:
            disagreements.append(note)

    return disagreements


def _derive_evaluation_status(
    traces: list[AgentExecutionTrace],
    *,
    ml_required: bool,
    ml_available: bool,
) -> EvaluationStatus:
    """Summarize execution health of upstream specialist agents and required ML."""
    if ml_required and not ml_available:
        return "failed"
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


def _compute_local_risk_synthesis(
    *,
    state: AnalysisGraphState,
    aggregated_findings: list[FindingCandidate],
    disagreements: list[str],
    ml_signals: list[dict[str, Any]],
    ml_uncertainties: list[str],
    upstream_status: EvaluationStatus,
) -> tuple[EvidenceRiskAgentOutput, dict[str, Any]]:
    """Apply documented risk aggregation separating verified evidence from ML probability."""
    events_by_id = {str(evt.id): evt for evt in state.get("events", [])}
    verified_check, ungrounded = verify_finding_evidence(aggregated_findings, events_by_id)
    grounded = [f for f in verified_check if f.verified]

    max_ml_prob = max(
        [float(sig.get("max_probability", 0.0)) for sig in ml_signals],
        default=0.0,
    )
    ml_version = next(
        (str(sig.get("model_version")) for sig in ml_signals if sig.get("model_version")),
        str((state.get("ml_model_status") or {}).get("model_version") or "unavailable"),
    )

    if grounded:
        highest_sev = max(
            (f.severity for f in grounded),
            key=lambda s: _SEVERITY_RANK[s],
        )
        base_risk = SEVERITY_RISK_WEIGHT[highest_sev]
        multi_finding_bonus = min(15.0, float(max(0, len(grounded) - 1)) * 5.0)
        risk_score = min(100.0, round(base_risk + multi_finding_bonus, 2))
    else:
        highest_sev = None
        risk_score = 0.0

    # Advisory ML and uncertainty adjustments remain strictly capped below BLOCK floor.
    if ml_uncertainties:
        risk_score = max(risk_score, min(65.0, round(35.0 + max_ml_prob * 30.0, 2)))
    elif max_ml_prob > 0.0 and not grounded:
        risk_score = min(40.0, round(max_ml_prob * 35.0, 2))

    if upstream_status != "complete":
        proposed = DecisionCategory.REVIEW
        risk_score = max(risk_score, 65.0)
        confidence = 0.25
        rationale = (
            f"Upstream evaluation incomplete ({upstream_status}); failing closed to REVIEW."
        )
    elif ungrounded or ml_uncertainties:
        proposed = DecisionCategory.REVIEW
        confidence = round(max(0.45, 1.0 - max_ml_prob * 0.4), 4)
        rationale = (
            f"Detected {len(ml_uncertainties)} ML uncertainty signal(s) and "
            f"{len(ungrounded)} ungrounded finding(s); routing to REVIEW without automatic SAFE."
        )
    elif highest_sev == SeverityLevel.CRITICAL:
        proposed = DecisionCategory.BLOCK
        confidence = round(max(0.9, max_ml_prob), 4)
        rationale = (
            f"Aggregated {len(grounded)} grounded finding(s) including CRITICAL violation(s); "
            f"proposing BLOCK (ML model={ml_version})."
        )
    elif highest_sev == SeverityLevel.HIGH:
        proposed = DecisionCategory.REVIEW
        confidence = round(max(0.82, max_ml_prob), 4)
        rationale = (
            f"Aggregated {len(grounded)} grounded HIGH-severity finding(s); "
            f"proposing REVIEW (ML model={ml_version})."
        )
    elif highest_sev in {SeverityLevel.MEDIUM, SeverityLevel.LOW}:
        proposed = DecisionCategory.WARN
        confidence = 0.85
        rationale = (
            f"Aggregated {len(grounded)} grounded LOW/MEDIUM finding(s); proposing WARN."
        )
    else:
        proposed = DecisionCategory.SAFE
        confidence = round(max(0.88, 1.0 - max_ml_prob), 4)
        rationale = (
            f"All specialist checks and deterministic workflow verification passed cleanly "
            f"(max advisory ML probability={max_ml_prob:.3f}, model={ml_version})."
        )

    output = EvidenceRiskAgentOutput(
        proposed_decision=proposed,
        risk_score=risk_score,
        confidence=confidence,
        disagreements=list(dict.fromkeys(disagreements)),
        rationale=rationale,
    )
    meta = {
        "risk_aggregation_method": "grounded_severity_floor_plus_advisory_ml_cap",
        "ml_model_version": ml_version,
        "ml_signals": ml_signals,
        "ml_uncertainties": ml_uncertainties,
        "grounded_finding_count": len(grounded),
        "ungrounded_finding_count": len(ungrounded),
    }
    return output, meta


def evidence_risk_assessment_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Aggregate findings, ML signals, evidence, confidence, and risk levels across all 4 analysts."""
    prior_findings = list(state.get("prior_findings", []))
    raw_findings = list(state.get("candidate_findings", []))
    traces = list(state.get("agent_traces", []))
    errors = list(state.get("agent_errors", []))
    ml_signals = list(state.get("agent_ml_signals", []))
    ml_uncertainties = list(state.get("ml_uncertainty_signals", []))
    ml_status = state.get("ml_model_status") or {}

    aggregated_findings = _deduplicate_findings([*prior_findings, *raw_findings])
    disagreements = _detect_disagreements(traces, raw_findings, ml_signals, ml_uncertainties)
    upstream_status = _derive_evaluation_status(
        traces,
        ml_required=bool(state.get("local_ml_required", False)),
        ml_available=bool(ml_status.get("available", False)),
    )

    started = time.perf_counter()

    # Zero-Gemini offline path via LocalMLProvider
    if isinstance(llm_provider, LocalMLProvider):
        output, synthesis_meta = _compute_local_risk_synthesis(
            state=state,
            aggregated_findings=aggregated_findings,
            disagreements=disagreements,
            ml_signals=ml_signals,
            ml_uncertainties=ml_uncertainties,
            upstream_status=upstream_status,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="completed" if upstream_status == "complete" else "failed",
            model_name=str(ml_status.get("model_version") or llm_provider.model_name),
            latency_ms=elapsed_ms,
            confidence=output.confidence,
            findings_count=len(aggregated_findings),
            summary=output.rationale,
            raw_output={
                **output.model_dump(mode="json"),
                **synthesis_meta,
            },
        )
        return {
            "aggregated_findings": aggregated_findings,
            "disagreements": output.disagreements,
            "aggregate_confidence": output.confidence,
            "proposed_decision": output.proposed_decision,
            "proposed_risk_score": output.risk_score,
            "assessment_rationale": output.rationale,
            "evaluation_status": upstream_status,
            "agent_traces": [trace],
            "agent_errors": [],
        }

    # Optional Gemini / Mock LLM synthesis enriched with ML and uncertainty context
    user_prompt = serialize_aggregation_prompt(
        transcript_context=state["transcript_context"],
        findings=aggregated_findings,
        disagreements=disagreements,
        agent_errors=errors,
    )

    try:
        output = llm_provider.generate_structured(
            system_prompt=EVIDENCE_RISK_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            response_model=EvidenceRiskAgentOutput,
            timeout_seconds=timeout_seconds,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        all_disagreements = list(dict.fromkeys([*disagreements, *output.disagreements]))

        raw_out = output.model_dump(mode="json")
        raw_out["ml_signals"] = ml_signals
        raw_out["ml_uncertainties"] = ml_uncertainties
        raw_out["ml_model_version"] = str(ml_status.get("model_version") or "unavailable")

        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="completed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            confidence=output.confidence,
            findings_count=len(aggregated_findings),
            summary=output.rationale,
            raw_output=raw_out,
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
        logger.warning("%s timed out (technical detail: %s)", AGENT_NAME, exc)
        safe_err = sanitize_llm_error(exc)
        msg = f"{AGENT_NAME}: {safe_err}"
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="timed_out",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=safe_err,
            raw_output={"ml_signals": ml_signals, "ml_uncertainties": ml_uncertainties},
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
        logger.warning("%s failed (technical detail: %s)", AGENT_NAME, exc)
        safe_err = sanitize_llm_error(exc)
        msg = f"{AGENT_NAME}: {safe_err}"
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="failed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=safe_err,
            raw_output={"ml_signals": ml_signals, "ml_uncertainties": ml_uncertainties},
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
