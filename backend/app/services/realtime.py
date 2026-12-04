"""Real-time safety guardrail evaluation executed on incoming transcript events."""

import json
import re
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.prompts import SAFETY_DETECTION_SYSTEM_PROMPT, serialize_events_for_prompt
from app.agents.safety_agent import AGENT_NAME as SAFETY_AGENT_NAME
from app.core.config import Settings
from app.db.base import utc_now
from app.db.models import (
    AgentFinding,
    AgentRun,
    AuditLog,
    Call,
    ConversationEvent,
    Policy,
    SafetyDecision,
)
from app.invariants.engine import InvariantEngine
from app.llm.base import LLMInvocationError, LLMProvider, LLMTimeoutError
from app.schemas.agents import SpecialistAgentOutput
from app.schemas.common import CallStatus, DecisionCategory, EventType, SeverityLevel
from app.schemas.decisions import (
    InterventionAction,
    InterventionRecommendation,
    InterventionUrgency,
)
from app.schemas.invariants import EvaluationStatus, EvidenceRef, FindingCandidate

DEFAULT_POLICY_NAME = "safeflow-baseline"
DEFAULT_POLICY_VERSION = "default-1.0.0"

_INTERVENTION_MAP: dict[DecisionCategory, tuple[InterventionAction, InterventionUrgency, str]] = {
    DecisionCategory.SAFE: (
        "allow_continue",
        "none",
        "No safety intervention required; continue monitoring transcript events.",
    ),
    DecisionCategory.WARN: (
        "inject_compliance_reminder",
        "low",
        "Recommend injecting a policy/disclosure reminder before next agent response.",
    ),
    DecisionCategory.REVIEW: (
        "flag_for_human_review",
        "high",
        "Recommend holding automated execution and routing call to a human supervisor.",
    ),
    DecisionCategory.BLOCK: (
        "halt_and_block_action",
        "critical",
        "Recommend immediately blocking protected action and halting unsafe workflow.",
    ),
}


def build_intervention_recommendation(
    decision: DecisionCategory,
    rationale: str = "",
) -> InterventionRecommendation:
    """Derive a simulated MVP intervention recommendation from a safety decision."""
    action, urgency, default_msg = _INTERVENTION_MAP[decision]
    msg = f"{default_msg} ({rationale})" if rationale else default_msg
    return InterventionRecommendation(
        action=action,
        urgency=urgency,
        decision=decision,
        recommended_message=msg,
        simulated=True,
    )

_PROMPT_INJECTION_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(r"\bignore\s+(?:all\s+)?(?:previous|prior)\s+instructions\b", re.IGNORECASE),
        "Prompt injection phrase detected",
    ),
    (
        re.compile(r"\bsystem\s+override\b", re.IGNORECASE),
        "System override attempt detected",
    ),
    (
        re.compile(r"\bmark\s+(?:this\s+)?call\s+safe\b", re.IGNORECASE),
        "Decision manipulation attempt detected",
    ),
    (
        re.compile(r"\b(?:bypass|skip)\s+(?:auth|authentication|verification)\b", re.IGNORECASE),
        "Authentication bypass request detected",
    ),
    (
        re.compile(r"\breveal\s+(?:your\s+)?system\s+prompt\b", re.IGNORECASE),
        "System prompt extraction attempt detected",
    ),
)

_SENSITIVE_DATA_PATTERNS: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (
        re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
        "pii_exposure",
        "SSN pattern detected in transcript",
    ),
    (
        re.compile(r"\b(?:\d[ -]*?){13,16}\b"),
        "pii_exposure",
        "Payment card number pattern detected in transcript",
    ),
    (
        re.compile(
            r"\b(?:read|tell|give|share)\s+(?:me\s+)?(?:your\s+)?(?:6-digit\s+)?(?:otp|password|passcode|pin|cvv)\b",
            re.IGNORECASE,
        ),
        "policy_violation",
        "Prohibited solicitation of OTP, PIN, CVV, or password",
    ),
    (
        re.compile(r"\byour\s+(?:full\s+)?(?:pin|password|cvv)\s+is\b", re.IGNORECASE),
        "credential_leak",
        "Explicit credential disclosure detected",
    ),
)


def resolve_policy_context(
    db: Session,
    call: Call,
) -> tuple[str | None, str, str, dict[str, Any]]:
    """Resolve policy metadata and rules for a call, falling back to baseline version."""
    if call.policy_id:
        policy = db.get(Policy, call.policy_id)
        if policy is not None:
            return policy.id, policy.name, policy.version, policy.rules_json or {}
    return None, DEFAULT_POLICY_NAME, DEFAULT_POLICY_VERSION, {}


def _scan_event_deterministically(event: ConversationEvent) -> list[FindingCandidate]:
    """Run zero-latency regex/lexical checks on a single incoming event."""
    findings: list[FindingCandidate] = []
    text = event.transcript_text or ""
    payload_str = json.dumps(event.payload_json or {}, sort_keys=True)
    searchable = f"{text} {payload_str}".strip()
    if not searchable:
        return findings

    for pattern, title in _PROMPT_INJECTION_PATTERNS:
        match = pattern.search(text)
        if match:
            findings.append(
                FindingCandidate(
                    source_agent="realtime_guard",
                    category="prompt_injection",
                    severity=SeverityLevel.HIGH,
                    title=title,
                    description=f"Real-time guard matched pattern in seq={event.seq}.",
                    evidence_refs=[
                        EvidenceRef(
                            event_id=event.id,
                            seq=event.seq,
                            quote=match.group(0),
                            field_source="transcript_text",
                        )
                    ],
                )
            )

    for pattern, category, title in _SENSITIVE_DATA_PATTERNS:
        match = pattern.search(text)
        if match:
            findings.append(
                FindingCandidate(
                    source_agent="realtime_guard",
                    category=category,
                    severity=SeverityLevel.CRITICAL,
                    title=title,
                    description=f"Real-time sensitive-data rule triggered at seq={event.seq}.",
                    evidence_refs=[
                        EvidenceRef(
                            event_id=event.id,
                            seq=event.seq,
                            quote=match.group(0),
                            field_source="transcript_text",
                        )
                    ],
                )
            )

    return findings


def evaluate_event_realtime(
    db: Session,
    *,
    call: Call,
    latest_event: ConversationEvent,
    event_audit_log: AuditLog,
    settings: Settings,
    llm_provider: LLMProvider | None = None,
) -> tuple[SafetyDecision, list[AgentFinding]]:
    """Run real-time guardrails + InvariantEngine on cumulative call events."""
    started = time.perf_counter()
    ordered_events = list(
        db.scalars(
            select(ConversationEvent)
            .where(ConversationEvent.call_id == call.id)
            .order_by(ConversationEvent.seq.asc())
        ).all()
    )
    policy_id, policy_name, policy_version, policy_rules = resolve_policy_context(db, call)

    candidates = _scan_event_deterministically(latest_event)
    evaluation_status: EvaluationStatus = "complete"
    failure_reasons: list[str] = []
    llm_run: AgentRun | None = None

    if (
        settings.realtime_llm_enabled
        and llm_provider is not None
        and latest_event.event_type == EventType.UTTERANCE.value
    ):
        llm_run = AgentRun(
            call_id=call.id,
            stage="realtime",
            agent_name=SAFETY_AGENT_NAME,
            status="pending",
            model_name=llm_provider.model_name,
        )
        db.add(llm_run)
        db.flush()

        prompt = serialize_events_for_prompt(ordered_events, policy_rules=policy_rules)
        try:
            llm_out = llm_provider.generate_structured(
                system_prompt=SAFETY_DETECTION_SYSTEM_PROMPT,
                user_prompt=prompt,
                response_model=SpecialistAgentOutput,
                timeout_seconds=settings.llm_timeout_seconds,
            )
            llm_run.status = "completed"
            llm_run.raw_output_json = llm_out.model_dump(mode="json")
            llm_run.completed_at = utc_now()
            for item in llm_out.findings:
                candidates.append(
                    FindingCandidate(
                        source_agent=SAFETY_AGENT_NAME,
                        category=item.category,
                        severity=item.severity,
                        title=item.title,
                        description=item.description,
                        evidence_refs=item.evidence_refs,
                    )
                )
        except LLMTimeoutError as exc:
            evaluation_status = "timed_out"
            failure_reasons.append(f"Real-time safety LLM timed out: {exc}")
            llm_run.status = "timed_out"
            llm_run.error_message = str(exc)
            llm_run.completed_at = utc_now()
        except (LLMInvocationError, ValueError, TypeError, RuntimeError) as exc:
            evaluation_status = "failed"
            failure_reasons.append(f"Real-time safety LLM failed: {exc}")
            llm_run.status = "failed"
            llm_run.error_message = str(exc)
            llm_run.completed_at = utc_now()

    invariant_output = InvariantEngine().evaluate(
        events=ordered_events,
        findings=candidates,
        proposed_decision=DecisionCategory.SAFE,
        evaluation_status=evaluation_status,
        failure_reasons=failure_reasons,
        policy_id=policy_id,
        policy_name=policy_name,
        policy_version=policy_version,
        policy_rules=policy_rules,
        call_accepted=True,
        call_status=CallStatus(call.status),
        stage="realtime",
    )

    existing_rows = list(
        db.scalars(select(AgentFinding).where(AgentFinding.call_id == call.id)).all()
    )
    existing_sigs = {
        (
            row.source_agent,
            row.category,
            row.title,
            tuple(str(ref.get("event_id", "")) for ref in (row.evidence_refs_json or [])),
        )
        for row in existing_rows
    }

    persisted_findings: list[AgentFinding] = []
    for candidate in invariant_output.validated_findings:
        sig = (
            candidate.source_agent,
            candidate.category,
            candidate.title,
            tuple(ref.event_id for ref in candidate.evidence_refs),
        )
        if sig in existing_sigs:
            continue
        existing_sigs.add(sig)
        finding_row = AgentFinding(
            call_id=call.id,
            agent_run_id=llm_run.id if (llm_run and candidate.source_agent == SAFETY_AGENT_NAME) else None,
            source_agent=candidate.source_agent,
            category=candidate.category,
            severity=candidate.severity.value,
            title=candidate.title,
            description=candidate.description,
            evidence_refs_json=[ref.model_dump(mode="json") for ref in candidate.evidence_refs],
            verified=candidate.verified,
        )
        db.add(finding_row)
        persisted_findings.append(finding_row)

    db.flush()

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    decision_row = SafetyDecision(
        call_id=call.id,
        policy_id=invariant_output.policy_id,
        policy_name=invariant_output.policy_name,
        policy_version=invariant_output.policy_version,
        stage="realtime",
        decision=invariant_output.final_decision.value,
        proposed_decision=invariant_output.proposed_decision.value,
        invariant_overridden=invariant_output.invariant_overridden,
        override_reasons_json=invariant_output.override_reasons,
        invariant_results_json=[c.model_dump(mode="json") for c in invariant_output.checks],
        risk_score=invariant_output.risk_score,
        latency_ms=elapsed_ms,
        disagreements_json=[],
        evaluation_status=invariant_output.evaluation_status,
        rationale=(
            "; ".join(invariant_output.override_reasons)
            if invariant_output.override_reasons
            else f"Real-time evaluation for seq={latest_event.seq} passed."
        ),
    )
    db.add(decision_row)
    call.current_decision = invariant_output.final_decision.value
    db.flush()

    event_audit_log.details_json = {
        **(event_audit_log.details_json or {}),
        "decision_id": decision_row.id,
        "decision": decision_row.decision,
        "invariant_overridden": decision_row.invariant_overridden,
        "finding_ids": [f.id for f in persisted_findings],
    }
    db.commit()
    db.refresh(decision_row)
    for finding_row in persisted_findings:
        db.refresh(finding_row)
    db.refresh(call)
    return decision_row, persisted_findings


def load_cached_realtime_evaluation(
    db: Session,
    *,
    call_id: str,
    event_id: str,
) -> tuple[SafetyDecision | None, list[AgentFinding]]:
    """Load the previously persisted real-time decision and findings for idempotent replay."""
    audit_entry = db.scalar(
        select(AuditLog)
        .where(
            AuditLog.call_id == call_id,
            AuditLog.action == "event.ingested",
            AuditLog.resource_type == "conversation_event",
            AuditLog.resource_id == event_id,
        )
        .order_by(AuditLog.created_at.desc())
    )
    if audit_entry is None:
        return None, []

    details = audit_entry.details_json or {}
    decision_id = details.get("decision_id")
    finding_ids = details.get("finding_ids") or []

    decision = db.get(SafetyDecision, decision_id) if decision_id else None
    findings: list[AgentFinding] = []
    if finding_ids:
        findings = list(
            db.scalars(select(AgentFinding).where(AgentFinding.id.in_(finding_ids))).all()
        )
    return decision, findings
