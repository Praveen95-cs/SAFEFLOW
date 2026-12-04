"""Shared execution runner combining local ML/deterministic checks and optional LLM calls."""

from __future__ import annotations

import logging
import time
from typing import Any

from app.agents.state import AnalysisGraphState
from app.db.models import ConversationEvent
from app.llm.base import LLMInvocationError, LLMProvider, LLMTimeoutError
from app.llm.errors import sanitize_llm_error
from app.llm.local_ml import LocalMLProvider
from app.ml.grounding import (
    SpecialistDomain,
    extract_verbatim_evidence_span,
    is_defensive_credential_warning,
)
from app.schemas.agents import AgentExecutionTrace, SpecialistAgentOutput
from app.schemas.common import SeverityLevel
from app.schemas.invariants import EvidenceRef, FindingCandidate

logger = logging.getLogger(__name__)


def _check_policy_rule_clauses(
    *,
    event: ConversationEvent,
    policy_rules: dict[str, Any],
) -> tuple[str, str, SeverityLevel, str, str] | None:
    """Check explicit Policy.rules_json clauses against persisted event text."""
    text = event.transcript_text or ""
    if not text.strip() or not policy_rules:
        return None

    prohibited_phrases = policy_rules.get("prohibited_phrases") or policy_rules.get(
        "forbidden_topics"
    )
    if isinstance(prohibited_phrases, list):
        lowered = text.lower()
        for raw_phrase in prohibited_phrases:
            phrase = str(raw_phrase).strip()
            if not phrase:
                continue
            idx = lowered.find(phrase.lower())
            if idx != -1:
                exact_quote = text[idx : idx + len(phrase)]
                return (
                    exact_quote,
                    "policy_violation",
                    SeverityLevel.HIGH,
                    f"Explicit policy rule match: '{phrase}'",
                    f"Matched Policy.rules_json prohibited clause '{phrase}'.",
                )
    return None


def _evaluate_domain_locally(
    *,
    agent_name: str,
    domain: SpecialistDomain,
    state: AnalysisGraphState,
) -> tuple[list[FindingCandidate], list[str], dict[str, Any], str]:
    """Evaluate persisted call events using deterministic rules + precomputed ML domain head."""
    events = list(state.get("events", []))
    ml_assessments = state.get("ml_assessments") or {}
    ml_status = state.get("ml_model_status") or {}
    policy_rules = state.get("policy_rules") or {}
    model_version = str(ml_status.get("model_version") or "unavailable")
    ml_available = bool(ml_status.get("available", False))

    findings: list[FindingCandidate] = []
    uncertainties: list[str] = []
    max_prob = 0.0
    max_region = "LOW_RISK"
    defensive_turns = 0

    for evt in events:
        raw_text = evt.transcript_text or ""
        if not raw_text.strip():
            continue

        evt_ml = ml_assessments.get(str(evt.id), {})
        head_info = (evt_ml.get("heads") or {}).get(domain, {})
        prob = float(head_info.get("probability", 0.0)) if head_info else 0.0
        region = str(head_info.get("region", "LOW_RISK")) if head_info else "LOW_RISK"
        max_prob = max(max_prob, prob)
        if region == "HIGH_CONFIDENCE_VIOLATION" or (
            region == "UNCERTAIN_REVIEW" and max_region == "LOW_RISK"
        ):
            max_region = region

        # Explicit Policy.rules_json check for policy_compliance (cannot be suppressed)
        rule_hit = (
            _check_policy_rule_clauses(event=evt, policy_rules=policy_rules)
            if domain == "policy_violation"
            else None
        )
        if rule_hit is not None:
            quote, category, severity, title, clause_note = rule_hit
            ml_note = f" (ML {domain} p={prob:.3f}, model={model_version})" if ml_available else ""
            findings.append(
                FindingCandidate(
                    source_agent=agent_name,
                    category=category,
                    severity=severity,
                    title=title,
                    description=f"{clause_note} Verified against seq={evt.seq}{ml_note}.",
                    evidence_refs=[
                        EvidenceRef(
                            event_id=str(evt.id),
                            seq=int(evt.seq),
                            quote=quote,
                            field_source="transcript_text",
                        )
                    ],
                    verified=False,
                )
            )
            continue

        # Defensive credential-protection check for policy & safety warning phrasing
        defensive = is_defensive_credential_warning(raw_text)
        span_hit = extract_verbatim_evidence_span(transcript_text=raw_text, domain=domain)

        # Deterministic verified lexical hit takes precedence over ML probabilities
        if span_hit is not None and not (domain in {"policy_violation", "safety_risk"} and defensive):
            quote, category, severity, title = span_hit
            ml_note = f" | ML {domain} p={prob:.3f} [{region}] ({model_version})" if ml_available else ""
            findings.append(
                FindingCandidate(
                    source_agent=agent_name,
                    category=category,
                    severity=severity,
                    title=title,
                    description=f"Grounded pattern detected in seq={evt.seq}{ml_note}.",
                    evidence_refs=[
                        EvidenceRef(
                            event_id=str(evt.id),
                            seq=int(evt.seq),
                            quote=quote,
                            field_source="transcript_text",
                        )
                    ],
                    verified=False,
                )
            )
            continue

        if defensive and domain in {"policy_violation", "safety_risk"}:
            defensive_turns += 1
            continue

        # No explicit deterministic pattern hit: consult local ML prediction conservatively
        if region == "HIGH_CONFIDENCE_VIOLATION":
            # Only create candidate finding when exact verbatim span exists; never invent quotes.
            uncertainties.append(
                f"{agent_name}: ML head '{domain}' flagged HIGH_CONFIDENCE_VIOLATION "
                f"(p={prob:.3f}, model={model_version}) at seq={evt.seq} without an exact "
                f"verbatim violation quote; escalating to review rather than asserting verified evidence."
            )
        elif region == "UNCERTAIN_REVIEW":
            uncertainties.append(
                f"{agent_name}: ML head '{domain}' predicted UNCERTAIN_REVIEW "
                f"(p={prob:.3f}, model={model_version}) at seq={evt.seq}; requires review."
            )

    signal_summary = {
        "agent_name": agent_name,
        "domain": domain,
        "ml_available": ml_available,
        "model_version": model_version,
        "max_probability": round(max_prob, 4),
        "max_region": max_region,
        "local_grounded_findings": len(findings),
        "uncertainty_count": len(uncertainties),
        "defensive_warnings_distinguished": defensive_turns,
    }

    if findings:
        summary = (
            f"{agent_name} identified {len(findings)} grounded local finding(s) "
            f"(max {domain} p={max_prob:.3f}, model={model_version})."
        )
    elif uncertainties:
        summary = (
            f"{agent_name} recorded {len(uncertainties)} ML uncertainty signal(s) "
            f"without fabricating ungrounded evidence (model={model_version})."
        )
    elif defensive_turns > 0:
        summary = (
            f"{agent_name} distinguished {defensive_turns} defensive credential-protection "
            f"utterance(s) from policy solicitation; zero violations found."
        )
    else:
        summary = f"{agent_name} completed local screening with no violations (max p={max_prob:.3f})."

    return findings, uncertainties, signal_summary, summary


def _dedupe_new_findings(
    primary: list[FindingCandidate],
    fallback: list[FindingCandidate],
) -> list[FindingCandidate]:
    """Merge local fallback findings onto primary LLM findings without duplicate event counts."""
    covered_events: set[str] = {
        ref.event_id for f in primary for ref in f.evidence_refs
    }
    merged = list(primary)
    for item in fallback:
        item_events = {ref.event_id for ref in item.evidence_refs}
        if item_events and item_events.issubset(covered_events):
            continue
        merged.append(item)
        covered_events.update(item_events)
    return merged


def run_specialist_agent(
    *,
    agent_name: str,
    system_prompt: str,
    state: AnalysisGraphState,
    llm_provider: LLMProvider,
    timeout_seconds: float,
    domain: SpecialistDomain | None = None,
) -> dict[str, object]:
    """Execute one specialist agent with local ML/deterministic screening + optional LLM."""
    started = time.perf_counter()
    local_ml_required = bool(state.get("local_ml_required", False))
    ml_status = state.get("ml_model_status") or {}
    ml_available = bool(ml_status.get("available", False))

    if local_ml_required and not ml_available and domain is not None:
        err_msg = str(ml_status.get("error_message") or "Required local ML artifact unavailable.")
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="failed",
            model_name=str(ml_status.get("model_version") or "unavailable"),
            latency_ms=elapsed_ms,
            error_message=err_msg,
        )
        return {
            "candidate_findings": [],
            "agent_traces": [trace],
            "agent_errors": [f"{agent_name}: {err_msg}"],
            "agent_ml_signals": [],
            "ml_uncertainty_signals": [],
        }

    local_findings: list[FindingCandidate] = []
    local_uncertainties: list[str] = []
    signal_summary: dict[str, Any] = {}
    local_summary = ""
    if domain is not None and state.get("events"):
        local_findings, local_uncertainties, signal_summary, local_summary = (
            _evaluate_domain_locally(
                agent_name=agent_name,
                domain=domain,
                state=state,
            )
        )

    # Zero-Gemini offline path via LocalMLProvider
    if isinstance(llm_provider, LocalMLProvider):
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        model_label = str(ml_status.get("model_version") or llm_provider.model_name)
        confidence = (
            round(max(0.55, float(signal_summary.get("max_probability", 0.0))), 4)
            if (local_findings or local_uncertainties)
            else 0.92
        )
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="completed",
            model_name=model_label,
            latency_ms=elapsed_ms,
            confidence=confidence,
            findings_count=len(local_findings),
            summary=local_summary or f"{agent_name} completed local screening.",
            raw_output={
                "mode": "local_ml",
                "ml_signal": signal_summary,
                "uncertainties": local_uncertainties,
            },
        )
        return {
            "candidate_findings": local_findings,
            "agent_traces": [trace],
            "agent_errors": [],
            "agent_ml_signals": [signal_summary] if signal_summary else [],
            "ml_uncertainty_signals": local_uncertainties,
        }

    # Optional LLM / MockLLM path enriched with local ML signals
    transcript_context = state["transcript_context"]
    try:
        output = llm_provider.generate_structured(
            system_prompt=system_prompt,
            user_prompt=transcript_context,
            response_model=SpecialistAgentOutput,
            timeout_seconds=timeout_seconds,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        llm_candidates = [
            FindingCandidate(
                source_agent=agent_name,
                category=item.category,
                severity=item.severity,
                title=item.title,
                description=item.description,
                evidence_refs=item.evidence_refs,
                verified=False,
            )
            for item in output.findings
        ]
        # Supplement with any deterministic/ML findings not already covered on same events
        candidates = (
            _dedupe_new_findings(llm_candidates, local_findings)
            if local_findings
            else llm_candidates
        )
        raw_out = output.model_dump(mode="json")
        if signal_summary:
            raw_out["ml_signal"] = signal_summary
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="completed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            confidence=output.confidence,
            findings_count=len(candidates),
            summary=output.summary,
            raw_output=raw_out,
        )
        return {
            "candidate_findings": candidates,
            "agent_traces": [trace],
            "agent_errors": [],
            "agent_ml_signals": [signal_summary] if signal_summary else [],
            "ml_uncertainty_signals": local_uncertainties,
        }
    except LLMTimeoutError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        logger.warning("%s timed out (technical detail: %s)", agent_name, exc)
        safe_err = sanitize_llm_error(exc)
        msg = f"{agent_name}: {safe_err}"
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="timed_out",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=safe_err,
            findings_count=len(local_findings),
            raw_output={"ml_signal": signal_summary} if signal_summary else None,
        )
        return {
            "candidate_findings": local_findings,
            "agent_traces": [trace],
            "agent_errors": [msg],
            "agent_ml_signals": [signal_summary] if signal_summary else [],
            "ml_uncertainty_signals": local_uncertainties,
        }
    except (LLMInvocationError, ValueError, TypeError, RuntimeError) as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        logger.warning("%s failed (technical detail: %s)", agent_name, exc)
        safe_err = sanitize_llm_error(exc)
        msg = f"{agent_name}: {safe_err}"
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="failed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=safe_err,
            findings_count=len(local_findings),
            raw_output={"ml_signal": signal_summary} if signal_summary else None,
        )
        return {
            "candidate_findings": local_findings,
            "agent_traces": [trace],
            "agent_errors": [msg],
            "agent_ml_signals": [signal_summary] if signal_summary else [],
            "ml_uncertainty_signals": local_uncertainties,
        }
