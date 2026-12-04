"""Post-call 5-agent LangGraph analysis, simulated intervention, review, and report service."""

import time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.graph import run_multi_agent_analysis
from app.audio.alignment import link_findings_with_audio_evidence
from app.core.config import Settings
from app.core.exceptions import ConflictError, NotFoundError
from app.db.base import new_uuid, utc_now
from app.db.models import (
    AgentFinding,
    AgentRun,
    AudioRecording,
    AuditLog,
    Call,
    ConversationEvent,
    HumanReview,
    Policy,
    SafetyDecision,
    TranscriptSegment,
)
from app.db.session import begin_sqlite_write_tx, end_sqlite_read_tx
from app.invariants.engine import InvariantEngine
from app.invariants.state_machine import CallWorkflowStateMachine, WorkflowStage
from app.llm.base import LLMProvider
from app.ml.registry import get_local_ml_model
from app.schemas.audio import AudioRecordingResponse, TranscriptSegmentResponse
from app.schemas.calls import AuditLogResponse, CallResponse, PolicyResponse
from app.schemas.common import (
    AgentRunStatus,
    CallStatus,
    DecisionCategory,
    EventType,
    ProcessingStatus,
    ReviewStatus,
    SeverityLevel,
)
from app.schemas.decisions import (
    AgentFindingResponse,
    AgentRunResponse,
    HumanReviewCreateRequest,
    HumanReviewResponse,
    SafetyDecisionResponse,
    SimulatedInterventionRequest,
    SimulatedInterventionResponse,
    normalize_agent_status,
)
from app.schemas.events import ConversationEventResponse
from app.schemas.invariants import EvidenceRef, FindingCandidate
from app.schemas.reports import (
    CallReportResponse,
    ProcessingStageItem,
    WorkflowStateSummary,
    WorkflowTransitionItem,
)
from app.services.audit_service import record_audit_log
from app.services.realtime import build_intervention_recommendation, resolve_policy_context

CANONICAL_AGENT_ORDER: tuple[str, ...] = (
    "safety_detection",
    "policy_compliance",
    "workflow_verification",
    "adversarial_detection",
    "evidence_risk_assessment",
)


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
    execution_id = new_uuid()

    # Scenario 7: No transcript events received -> refuse to mark successful and fail closed
    if not ordered_events:
        failure_msg = (
            "No transcript events were received for this call; automated safety analysis "
            "cannot verify an empty session."
        )
        invariant_output = InvariantEngine().evaluate(
            events=[],
            findings=[],
            proposed_decision=DecisionCategory.REVIEW,
            evaluation_status="failed",
            failure_reasons=[failure_msg],
            policy_id=policy_id,
            policy_name=policy_name,
            policy_version=policy_version,
            policy_rules=policy_rules,
            call_accepted=True,
            call_status=CallStatus(call.status),
            stage="post_call",
            proposed_risk_score=65.0,
        )
        decision_row = SafetyDecision(
            call_id=call.id,
            execution_id=execution_id,
            policy_id=invariant_output.policy_id,
            policy_name=invariant_output.policy_name,
            policy_version=invariant_output.policy_version,
            stage="post_call",
            decision=invariant_output.final_decision.value,
            proposed_decision=DecisionCategory.REVIEW.value,
            invariant_overridden=invariant_output.invariant_overridden,
            override_reasons_json=invariant_output.override_reasons,
            invariant_results_json=[c.model_dump(mode="json") for c in invariant_output.checks],
            risk_score=invariant_output.risk_score,
            latency_ms=0.0,
            disagreements_json=[],
            evaluation_status="failed",
            rationale=failure_msg,
        )
        end_sqlite_read_tx(db)
        begin_sqlite_write_tx(db)
        call = db.get(Call, str(call_id))
        if call is None:
            raise NotFoundError(f"Call '{call_id}' was not found.")
        db.add(decision_row)
        call.processing_status = ProcessingStatus.FAILED.value
        call.current_decision = invariant_output.final_decision.value
        if call.status == CallStatus.ACTIVE.value:
            call.status = CallStatus.COMPLETED.value
        if call.ended_at is None:
            call.ended_at = utc_now()
        db.flush()

        record_audit_log(
            db,
            call_id=call.id,
            actor="post_call_pipeline",
            action="call.post_call_no_transcript",
            resource_type="safety_decision",
            resource_id=decision_row.id,
            details={
                "execution_id": execution_id,
                "decision": decision_row.decision,
                "evaluation_status": "failed",
                "reason": failure_msg,
            },
        )
        db.commit()
        db.refresh(decision_row)
        db.refresh(call)
        return decision_row

    prior_findings = _load_prior_realtime_findings(db, call.id)
    prior_signatures = {_finding_signature(f) for f in prior_findings}
    local_ml_model = get_local_ml_model(settings, strict=False)

    # Run all ML + multi-agent inference before initiating DB write mutations.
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
        ml_model=local_ml_model,
        local_ml_enabled=settings.local_ml_enabled,
        local_ml_required=settings.local_ml_required,
    )
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)

    end_sqlite_read_tx(db)
    begin_sqlite_write_tx(db)
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")

    invariant_output = graph_state["invariant_output"]
    agent_runs_by_name: dict[str, AgentRun] = {}
    for trace in graph_state.get("agent_traces", []):
        run_row = AgentRun(
            call_id=call.id,
            execution_id=execution_id,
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

    eval_status = invariant_output.evaluation_status
    decision_row = SafetyDecision(
        call_id=call.id,
        execution_id=execution_id,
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
        evaluation_status=eval_status,
        rationale=rationale,
    )
    db.add(decision_row)

    # Honest processing status semantics (Part 5)
    if eval_status == "complete":
        call.processing_status = ProcessingStatus.COMPLETED.value
    elif eval_status == "partial_failure":
        call.processing_status = ProcessingStatus.COMPLETED_WITH_WARNINGS.value
    else:
        call.processing_status = ProcessingStatus.FAILED.value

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
            "execution_id": execution_id,
            "decision": decision_row.decision,
            "proposed_decision": decision_row.proposed_decision,
            "processing_status": call.processing_status,
            "invariant_overridden": decision_row.invariant_overridden,
            "evaluation_status": decision_row.evaluation_status,
            "policy_version": decision_row.policy_version,
            "finding_ids": finding_ids,
            "local_ml": graph_state.get("ml_model_status") or {},
            "ml_uncertainty_count": len(graph_state.get("ml_uncertainty_signals", [])),
        },
    )
    link_findings_with_audio_evidence(db, call.id)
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
    begin_sqlite_write_tx(db)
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
    begin_sqlite_write_tx(db)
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


def compute_workflow_state(
    events: list[ConversationEvent],
    policy: Policy | None,
) -> WorkflowStateSummary:
    """Compute authoritative current and expected next workflow stage for a call."""
    machine = CallWorkflowStateMachine()
    rules = policy.rules_json if policy is not None else {}
    snap = machine.evaluate(events, policy_rules=rules)
    is_valid = not (snap.auth_violations or snap.confirmation_violations or snap.lifecycle_violations)

    if snap.call_ended:
        expected_next = "None (Call Ended)"
    elif not events:
        expected_next = "Receive Transcript / AUTHENTICATED"
    elif not snap.authenticated:
        expected_next = "AUTHENTICATED"
    elif not snap.confirmed_for_pending_tx:
        expected_next = "CONFIRMED"
    elif snap.executed_tx_count == 0:
        expected_next = "EXECUTED"
    else:
        expected_next = "ENDED"

    return WorkflowStateSummary(
        current_stage=snap.stage.value,
        expected_next_stage=expected_next,
        is_valid=is_valid,
        authenticated=snap.authenticated,
        confirmed=snap.confirmed_for_pending_tx,
        executed_tx_count=snap.executed_tx_count,
        call_ended=snap.call_ended,
    )


def _select_latest_agent_runs(agent_runs_desc: list[AgentRun]) -> list[AgentRun]:
    """Select the canonical latest 5 post-call AgentRun rows without mixing historical attempts."""
    post_call_runs = [r for r in agent_runs_desc if r.stage == "post_call"]
    if not post_call_runs:
        return []

    latest_exec_id = next((r.execution_id for r in post_call_runs if r.execution_id), None)
    if latest_exec_id:
        batch = [r for r in post_call_runs if r.execution_id == latest_exec_id]
    else:
        by_name: dict[str, AgentRun] = {}
        for r in post_call_runs:
            if r.agent_name not in by_name:
                by_name[r.agent_name] = r
        batch = list(by_name.values())

    order_index = {name: i for i, name in enumerate(CANONICAL_AGENT_ORDER)}
    return sorted(batch, key=lambda r: order_index.get(r.agent_name, 99))


def _build_processing_stages(
    *,
    call: Call,
    events: list[ConversationEvent],
    latest_runs: list[AgentRun],
    decisions_desc: list[SafetyDecision],
    audit_logs: list[AuditLog],
) -> list[ProcessingStageItem]:
    """Construct exact 7-stage progress tracker from persisted database records."""
    latest_decision = decisions_desc[0] if decisions_desc else None
    rt_decisions = [d for d in decisions_desc if d.stage == "realtime"]
    pc_decisions = [d for d in decisions_desc if d.stage == "post_call"]
    latest_pc = pc_decisions[0] if pc_decisions else None

    # 1. Call Created
    stages: list[ProcessingStageItem] = [
        ProcessingStageItem(
            key="call_created",
            label="Call Created",
            status="completed",
            detail=f"Session {call.external_call_id} registered.",
        )
    ]

    # 2. Events Received
    if events:
        stages.append(
            ProcessingStageItem(
                key="events_received",
                label="Events Received",
                status="completed",
                detail=f"{len(events)} ordered event(s) persisted.",
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="events_received",
                label="Events Received",
                status="pending",
                detail="No transcript events received yet.",
            )
        )

    # 3. Real-Time Checks
    if rt_decisions:
        rt_latest = rt_decisions[0]
        has_rt_issue = rt_latest.decision in {"BLOCK", "REVIEW"}
        stages.append(
            ProcessingStageItem(
                key="realtime_checks",
                label="Real-Time Checks",
                status="completed_with_warnings" if has_rt_issue else "completed",
                detail=f"{len(rt_decisions)} turn check(s); latest verdict {rt_latest.decision}.",
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="realtime_checks",
                label="Real-Time Checks",
                status="pending",
                detail="Waiting for first transcript event.",
            )
        )

    # 4. Five-Agent Analysis
    if not events and latest_pc is not None and latest_pc.evaluation_status == "failed":
        stages.append(
            ProcessingStageItem(
                key="five_agent_analysis",
                label="Five-Agent Analysis",
                status="failed",
                detail="Blocked: no transcript events received to evaluate.",
            )
        )
    elif call.processing_status == ProcessingStatus.ANALYZING.value:
        stages.append(
            ProcessingStageItem(
                key="five_agent_analysis",
                label="Five-Agent Analysis",
                status="in_progress",
                detail="Executing LangGraph pipeline...",
            )
        )
    elif latest_runs:
        succeeded = sum(
            1 for r in latest_runs if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED
        )
        total = len(CANONICAL_AGENT_ORDER)
        if succeeded == total:
            st = "completed"
            det = f"{succeeded}/{total} specialized agents succeeded."
        elif succeeded > 0:
            st = "completed_with_warnings"
            det = f"Partial analysis: {succeeded}/{total} agents succeeded."
        else:
            st = "failed"
            det = f"0/{total} agents succeeded; pipeline failed closed."
        stages.append(
            ProcessingStageItem(
                key="five_agent_analysis",
                label="Five-Agent Analysis",
                status=st,  # type: ignore[arg-type]
                detail=det,
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="five_agent_analysis",
                label="Five-Agent Analysis",
                status="pending",
                detail="Post-call 5-agent analysis has not executed yet.",
            )
        )

    # 5. Invariant Verification
    if latest_decision and latest_decision.invariant_results_json:
        inv_list = latest_decision.invariant_results_json
        passed = sum(1 for c in inv_list if c.get("passed") is True)
        failed = len(inv_list) - passed
        stages.append(
            ProcessingStageItem(
                key="invariant_verification",
                label="Invariant Verification",
                status="completed_with_warnings" if failed > 0 else "completed",
                detail=f"{passed}/{len(inv_list)} deterministic invariants passed.",
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="invariant_verification",
                label="Invariant Verification",
                status="pending",
                detail="INV-01..INV-08 checks awaiting evaluation.",
            )
        )

    # 6. Final Decision
    if latest_pc is not None:
        if latest_pc.evaluation_status == "complete":
            fd_status = "completed"
        elif latest_pc.evaluation_status == "partial_failure":
            fd_status = "completed_with_warnings"
        else:
            fd_status = "failed"
        stages.append(
            ProcessingStageItem(
                key="final_decision",
                label="Final Decision",
                status=fd_status,  # type: ignore[arg-type]
                detail=f"Enforced {call.current_decision or latest_pc.decision} ({latest_pc.evaluation_status}).",
            )
        )
    elif call.current_decision is not None:
        stages.append(
            ProcessingStageItem(
                key="final_decision",
                label="Final Decision",
                status="in_progress",
                detail=f"Provisional real-time decision: {call.current_decision}.",
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="final_decision",
                label="Final Decision",
                status="pending",
                detail="Awaiting post-call decision.",
            )
        )

    # 7. Audit Saved
    if audit_logs:
        stages.append(
            ProcessingStageItem(
                key="audit_saved",
                label="Audit Saved",
                status="completed",
                detail=f"{len(audit_logs)} immutable audit log entry(ies) recorded.",
            )
        )
    else:
        stages.append(
            ProcessingStageItem(
                key="audit_saved",
                label="Audit Saved",
                status="pending",
                detail="No audit logs recorded yet.",
            )
        )

    return stages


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
    agent_runs_desc = list(
        db.scalars(
            select(AgentRun)
            .where(AgentRun.call_id == call.id)
            .order_by(AgentRun.created_at.desc())
        ).all()
    )
    findings = list(
        db.scalars(
            select(AgentFinding)
            .where(AgentFinding.call_id == call.id)
            .order_by(AgentFinding.created_at.asc())
        ).all()
    )
    decisions_desc = list(
        db.scalars(
            select(SafetyDecision)
            .where(SafetyDecision.call_id == call.id)
            .order_by(SafetyDecision.created_at.desc())
        ).all()
    )
    audit_logs = list(
        db.scalars(
            select(AuditLog)
            .where(AuditLog.call_id == call.id)
            .order_by(AuditLog.created_at.desc())
        ).all()
    )
    reviews = list(
        db.scalars(
            select(HumanReview)
            .where(HumanReview.call_id == call.id)
            .order_by(HumanReview.created_at.desc())
        ).all()
    )
    audio_recordings = list(
        db.scalars(
            select(AudioRecording)
            .where(
                AudioRecording.call_id == call.id,
                AudioRecording.deleted_at.is_(None),
            )
            .order_by(AudioRecording.created_at.desc())
        ).all()
    )
    active_recording_ids = [r.id for r in audio_recordings]
    transcript_segments = (
        list(
            db.scalars(
                select(TranscriptSegment)
                .where(
                    TranscriptSegment.call_id == call.id,
                    TranscriptSegment.audio_recording_id.in_(active_recording_ids),
                )
                .order_by(TranscriptSegment.start_ms.asc(), TranscriptSegment.seq.asc())
            ).all()
        )
        if active_recording_ids
        else []
    )

    workflow_state = compute_workflow_state(events, policy)
    latest_runs = _select_latest_agent_runs(agent_runs_desc)
    stages = _build_processing_stages(
        call=call,
        events=events,
        latest_runs=latest_runs,
        decisions_desc=decisions_desc,
        audit_logs=audit_logs,
    )

    latest_decision = decisions_desc[0] if decisions_desc else None

    return CallReportResponse(
        call=CallResponse.model_validate(call),
        policy=PolicyResponse.model_validate(policy) if policy is not None else None,
        events=[ConversationEventResponse.model_validate(e) for e in events],
        workflow_state=workflow_state,
        workflow_transitions=_build_workflow_transitions(events, policy),
        processing_stages=stages,
        latest_agent_runs=[AgentRunResponse.model_validate(r) for r in latest_runs],
        agent_runs=[AgentRunResponse.model_validate(r) for r in latest_runs],
        findings=[AgentFindingResponse.model_validate(f) for f in findings],
        latest_decision=(
            SafetyDecisionResponse.model_validate(latest_decision)
            if latest_decision is not None
            else None
        ),
        safety_decisions=[SafetyDecisionResponse.model_validate(d) for d in decisions_desc],
        audit_logs=[AuditLogResponse.model_validate(a) for a in audit_logs],
        human_reviews=[HumanReviewResponse.model_validate(rev) for rev in reviews],
        audio_recordings=[AudioRecordingResponse.model_validate(r) for r in audio_recordings],
        transcript_segments=[
            TranscriptSegmentResponse.model_validate(seg) for seg in transcript_segments
        ],
    )
