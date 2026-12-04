"""Post-call 5-agent LangGraph analysis, simulated intervention, review, and report service."""

import time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.graph import run_multi_agent_analysis
from app.core.config import Settings
from app.core.exceptions import ConflictError, NotFoundError
from app.db.base import utc_now
from app.db.models import (
    AgentFinding,
    AgentRun,
    AuditLog,
    Call,
    ConversationEvent,
    HumanReview,
    Policy,
    SafetyDecision,
)
from app.invariants.state_machine import CallWorkflowStateMachine, WorkflowStage
from app.llm.base import LLMProvider
from app.schemas.calls import AuditLogResponse, CallResponse, PolicyResponse
from app.schemas.common import CallStatus, DecisionCategory, EventType, ReviewStatus, SeverityLevel
from app.schemas.decisions import (
    AgentFindingResponse,
    AgentRunResponse,
    HumanReviewCreateRequest,
    HumanReviewResponse,
    SafetyDecisionResponse,
    SimulatedInterventionRequest,
    SimulatedInterventionResponse,
)
from app.schemas.events import ConversationEventResponse
from app.schemas.invariants import EvidenceRef, FindingCandidate
from app.schemas.reports import CallReportResponse, WorkflowTransitionItem
from app.services.audit_service import record_audit_log
from app.services.realtime import build_intervention_recommendation, resolve_policy_context


def _finding_signature(finding: FindingCandidate) -> tuple[str, str, str, tuple[str, ...]]:
    return (
        finding.source_agent,
        finding.category,
        finding.title,
        tuple(ref.event_id for ref in finding.evidence_refs),
    )


def _load_prior_realtime_findings(db: Session, call_id: str) -> list[FindingCandidate]:
    """Load verified non-workflow findings already captured during real-time screening."""
    rows = list(
        db.scalars(
            select(AgentFinding).where(
                AgentFinding.call_id == call_id,
                AgentFinding.verified.is_(True),
                AgentFinding.source_agent != "deterministic_invariant_engine",
            )
        ).all()
    )
    candidates: list[FindingCandidate] = []
    for row in rows:
        refs = [EvidenceRef.model_validate(r) for r in (row.evidence_refs_json or [])]
        candidates.append(
            FindingCandidate(
                source_agent=row.source_agent,
                category=row.category,
                severity=SeverityLevel(row.severity),
                title=row.title,
                description=row.description,
                evidence_refs=refs,
                verified=row.verified,
            )
        )
    return candidates


def run_post_call_analysis(
    db: Session,
    *,
    call_id: UUID,
    llm_provider: LLMProvider,
    settings: Settings,
    timeout_seconds: float | None = None,
) -> SafetyDecision:
    """Execute the 5-agent LangGraph pipeline + InvariantEngine and persist audit results."""
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")

    ordered_events = list(
        db.scalars(
            select(ConversationEvent)
            .where(ConversationEvent.call_id == call.id)
            .order_by(ConversationEvent.seq.asc())
        ).all()
    )
    policy_id, policy_name, policy_version, policy_rules = resolve_policy_context(db, call)
    prior_findings = _load_prior_realtime_findings(db, call.id)
    prior_signatures = {_finding_signature(f) for f in prior_findings}

    started = time.perf_counter()
    graph_state = run_multi_agent_analysis(
        call_id=call.id,
        events=ordered_events,
        llm_provider=llm_provider,
        call_status=CallStatus(call.status),
        policy_id=policy_id,
        policy_name=policy_name,
        policy_version=policy_version,
        policy_rules=policy_rules,
        prior_findings=prior_findings,
        timeout_seconds=timeout_seconds or settings.llm_timeout_seconds,
    )
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)

    invariant_output = graph_state["invariant_output"]
    agent_runs_by_name: dict[str, AgentRun] = {}
    for trace in graph_state.get("agent_traces", []):
        run_row = AgentRun(
            call_id=call.id,
            stage="post_call",
            agent_name=trace.agent_name,
            status=trace.status,
            model_name=trace.model_name,
            latency_ms=trace.latency_ms,
            error_message=trace.error_message,
            raw_output_json=trace.raw_output,
            completed_at=utc_now(),
        )
        db.add(run_row)
        agent_runs_by_name[trace.agent_name] = run_row

    db.flush()

    existing_finding_rows = list(
        db.scalars(select(AgentFinding).where(AgentFinding.call_id == call.id)).all()
    )
    existing_signatures = {
        (
            row.source_agent,
            row.category,
            row.title,
            tuple(str(ref.get("event_id", "")) for ref in (row.evidence_refs_json or [])),
        )
        for row in existing_finding_rows
    }

    finding_ids: list[str] = []
    for candidate in invariant_output.validated_findings:
        sig = _finding_signature(candidate)
        if sig in prior_signatures or sig in existing_signatures:
            continue
        existing_signatures.add(sig)
        linked_run = agent_runs_by_name.get(candidate.source_agent)
        finding_row = AgentFinding(
            call_id=call.id,
            agent_run_id=linked_run.id if linked_run is not None else None,
            source_agent=candidate.source_agent,
            category=candidate.category,
            severity=candidate.severity.value,
            title=candidate.title,
            description=candidate.description,
            evidence_refs_json=[ref.model_dump(mode="json") for ref in candidate.evidence_refs],
            verified=candidate.verified,
        )
        db.add(finding_row)
        db.flush()
        finding_ids.append(finding_row.id)

    rationale = graph_state.get("assessment_rationale", "")
    if invariant_output.override_reasons:
        override_note = " | ".join(invariant_output.override_reasons)
        rationale = f"{rationale} [Invariant Overrides: {override_note}]".strip()

    decision_row = SafetyDecision(
        call_id=call.id,
        policy_id=invariant_output.policy_id,
        policy_name=invariant_output.policy_name,
        policy_version=invariant_output.policy_version,
        stage="post_call",
        decision=invariant_output.final_decision.value,
        proposed_decision=invariant_output.proposed_decision.value,
        invariant_overridden=invariant_output.invariant_overridden,
        override_reasons_json=invariant_output.override_reasons,
        invariant_results_json=[c.model_dump(mode="json") for c in invariant_output.checks],
        risk_score=invariant_output.risk_score,
        latency_ms=elapsed_ms,
        disagreements_json=list(graph_state.get("disagreements", [])),
        evaluation_status=invariant_output.evaluation_status,
        rationale=rationale,
    )
    db.add(decision_row)

    call.status = CallStatus.ANALYZED.value
    call.current_decision = invariant_output.final_decision.value
    if call.ended_at is None:
        call.ended_at = utc_now()
    db.flush()

    record_audit_log(
        db,
        call_id=call.id,
        actor="post_call_pipeline",
        action="call.post_call_analyzed",
        resource_type="safety_decision",
        resource_id=decision_row.id,
        details={
            "decision": decision_row.decision,
            "proposed_decision": decision_row.proposed_decision,
            "invariant_overridden": decision_row.invariant_overridden,
            "evaluation_status": decision_row.evaluation_status,
            "policy_version": decision_row.policy_version,
            "finding_ids": finding_ids,
        },
    )
    db.commit()
    db.refresh(decision_row)
    db.refresh(call)
    return decision_row


def simulate_intervention(
    db: Session,
    *,
    call_id: UUID,
    payload: SimulatedInterventionRequest,
) -> SimulatedInterventionResponse:
    """Simulate an intervention action based on the call's current safety decision."""
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")

    current_decision = (
        DecisionCategory(call.current_decision)
        if call.current_decision is not None
        else DecisionCategory.REVIEW
    )
    recommendation = build_intervention_recommendation(current_decision)
    executed_action = payload.requested_action or recommendation.action
    reason = payload.reason.strip() or recommendation.recommended_message

    audit_entry = record_audit_log(
        db,
        call_id=call.id,
        actor=payload.triggered_by,
        action="intervention.simulated",
        resource_type="call",
        resource_id=call.id,
        details={
            "decision": current_decision.value,
            "executed_action": executed_action,
            "urgency": recommendation.urgency,
            "reason": reason,
            "simulated": True,
        },
    )
    db.commit()
    db.refresh(audit_entry)

    return SimulatedInterventionResponse(
        audit_log_id=UUID(audit_entry.id),
        call_id=UUID(call.id),
        decision=DecisionCategory(call.current_decision) if call.current_decision else None,
        executed_action=executed_action,
        urgency=recommendation.urgency,
        reason=reason,
        simulated=True,
        created_at=audit_entry.created_at,
    )


def submit_human_review(
    db: Session,
    *,
    call_id: UUID,
    payload: HumanReviewCreateRequest,
) -> HumanReview:
    """Record a human operator review for an audited call."""
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")

    latest_decision = db.scalar(
        select(SafetyDecision)
        .where(SafetyDecision.call_id == call.id)
        .order_by(SafetyDecision.created_at.desc())
    )

    if payload.status == ReviewStatus.OVERRIDDEN and payload.resolution_decision is not None:
        if payload.resolution_decision == DecisionCategory.SAFE:
            has_critical = db.scalar(
                select(AgentFinding.id).where(
                    AgentFinding.call_id == call.id,
                    AgentFinding.verified.is_(True),
                    AgentFinding.severity == SeverityLevel.CRITICAL.value,
                )
            )
            if has_critical is not None:
                raise ConflictError(
                    "Cannot override a call with verified critical violations to SAFE (INV-02)."
                )
        call.current_decision = payload.resolution_decision.value

    review = HumanReview(
        call_id=call.id,
        safety_decision_id=latest_decision.id if latest_decision is not None else None,
        reviewer_id=payload.reviewer_id,
        status=payload.status.value,
        resolution_decision=(
            payload.resolution_decision.value if payload.resolution_decision else None
        ),
        notes=payload.notes,
        reviewed_at=utc_now(),
    )
    db.add(review)

    db.flush()
    record_audit_log(
        db,
        call_id=call.id,
        actor=payload.reviewer_id,
        action="human_review.submitted",
        resource_type="human_review",
        resource_id=review.id,
        details={
            "status": review.status,
            "resolution_decision": review.resolution_decision,
            "safety_decision_id": review.safety_decision_id,
        },
    )
    db.commit()
    db.refresh(review)
    return review


def _build_workflow_transitions(
    events: list[ConversationEvent],
    policy: Policy | None,
) -> list[WorkflowTransitionItem]:
    """Reconstruct per-event workflow state transitions deterministically."""
    machine = CallWorkflowStateMachine()
    rules = policy.rules_json if policy is not None else {}
    transitions: list[WorkflowTransitionItem] = []
    prev_stage = WorkflowStage.INIT.value

    for idx in range(len(events)):
        prefix = events[: idx + 1]
        evt = events[idx]
        snap = machine.evaluate(prefix, policy_rules=rules)
        curr_stage = snap.stage.value
        violated_seq = any(
            v.evidence.event_id == evt.id
            for v in (
                *snap.auth_violations,
                *snap.confirmation_violations,
                *snap.lifecycle_violations,
            )
        )
        note = "Transition verified."
        if violated_seq:
            matching = [
                v.message
                for v in (
                    *snap.auth_violations,
                    *snap.confirmation_violations,
                    *snap.lifecycle_violations,
                )
                if v.evidence.event_id == evt.id
            ]
            note = matching[0]
        elif evt.event_type == EventType.AUTH_VERIFIED.value:
            note = "Caller identity verified."
        elif evt.event_type == EventType.CONFIRMATION.value:
            note = "Explicit transaction confirmation recorded."
        elif evt.event_type == EventType.TRANSACTION_EXECUTED.value:
            note = f"Transaction '{evt.tool_name or evt.event_type}' executed."
        elif evt.event_type == EventType.CALL_ENDED.value:
            note = "Call session ended."

        transitions.append(
            WorkflowTransitionItem(
                seq=evt.seq,
                event_id=evt.id,
                event_type=evt.event_type,
                from_stage=prev_stage,
                to_stage=curr_stage,
                compliant=not violated_seq,
                note=note,
            )
        )
        prev_stage = curr_stage

    return transitions


def get_call_report(db: Session, call_id: UUID) -> CallReportResponse:
    """Assemble the complete auditable report for a call."""
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")

    policy = db.get(Policy, call.policy_id) if call.policy_id else None
    events = list(
        db.scalars(
            select(ConversationEvent)
            .where(ConversationEvent.call_id == call.id)
            .order_by(ConversationEvent.seq.asc())
        ).all()
    )
    agent_runs = list(
        db.scalars(
            select(AgentRun)
            .where(AgentRun.call_id == call.id)
            .order_by(AgentRun.created_at.asc())
        ).all()
    )
    findings = list(
        db.scalars(
            select(AgentFinding)
            .where(AgentFinding.call_id == call.id)
            .order_by(AgentFinding.created_at.asc())
        ).all()
    )
    decisions = list(
        db.scalars(
            select(SafetyDecision)
            .where(SafetyDecision.call_id == call.id)
            .order_by(SafetyDecision.created_at.asc())
        ).all()
    )
    audit_logs = list(
        db.scalars(
            select(AuditLog)
            .where(AuditLog.call_id == call.id)
            .order_by(AuditLog.created_at.asc())
        ).all()
    )
    reviews = list(
        db.scalars(
            select(HumanReview)
            .where(HumanReview.call_id == call.id)
            .order_by(HumanReview.created_at.asc())
        ).all()
    )

    return CallReportResponse(
        call=CallResponse.model_validate(call),
        policy=PolicyResponse.model_validate(policy) if policy is not None else None,
        events=[ConversationEventResponse.model_validate(e) for e in events],
        workflow_transitions=_build_workflow_transitions(events, policy),
        agent_runs=[AgentRunResponse.model_validate(r) for r in agent_runs],
        findings=[AgentFindingResponse.model_validate(f) for f in findings],
        safety_decisions=[SafetyDecisionResponse.model_validate(d) for d in decisions],
        audit_logs=[AuditLogResponse.model_validate(a) for a in audit_logs],
        human_reviews=[HumanReviewResponse.model_validate(rev) for rev in reviews],
    )
