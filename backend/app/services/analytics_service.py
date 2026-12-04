"""Database-backed overview, analytics, and invariant registry service."""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.base import ensure_utc
from app.db.models import (
    AgentFinding,
    AgentRun,
    AudioRecording,
    AuditLog,
    Call,
    ConversationEvent,
    Policy,
    SafetyDecision,
)
from app.invariants.definitions import INVARIANT_REGISTRY
from app.schemas.analytics import (
    AgentPerformanceMetric,
    AnalyticsOverviewResponse,
    CallVolumePoint,
    DecisionCounts,
    GlobalFindingItem,
    InvariantDefinitionResponse,
    ProcessingCounts,
    RecentCallSummary,
    ViolationCategoryCount,
)
from app.schemas.audio import VoiceDetectionSummary, VoiceEvidenceOverviewSummary
from app.schemas.calls import AuditLogResponse
from app.schemas.common import (
    AgentRunStatus,
    CallStatus,
    DecisionCategory,
    ProcessingStatus,
    SeverityLevel,
)
from app.schemas.decisions import normalize_agent_status
from app.services.health_service import compute_detailed_health
from app.services.postcall import CANONICAL_AGENT_ORDER, compute_workflow_state


def list_invariant_definitions() -> list[InvariantDefinitionResponse]:
    """Return all deterministic invariant definitions from INVARIANT_REGISTRY."""
    return [
        InvariantDefinitionResponse(
            id=defn.id.value,
            name=defn.name,
            description=defn.description,
            failure_decision=defn.failure_decision,
            failure_severity=defn.failure_severity,
        )
        for defn in INVARIANT_REGISTRY.values()
    ]


def _summarize_latest_agents(runs_for_call: list[AgentRun]) -> tuple[str, int, int]:
    """Summarize only the latest execution batch's 5 canonical agents."""
    post_runs = [r for r in runs_for_call if r.stage == "post_call"]
    if not post_runs:
        return "Not Run", 0, len(CANONICAL_AGENT_ORDER)

    post_runs.sort(key=lambda r: r.created_at, reverse=True)
    latest_exec_id = next((r.execution_id for r in post_runs if r.execution_id), None)
    if latest_exec_id:
        batch = [r for r in post_runs if r.execution_id == latest_exec_id]
    else:
        seen: dict[str, AgentRun] = {}
        for r in post_runs:
            if r.agent_name not in seen:
                seen[r.agent_name] = r
        batch = list(seen.values())

    total = len(CANONICAL_AGENT_ORDER)
    succeeded = sum(
        1 for r in batch if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED
    )
    if succeeded == total:
        return f"{succeeded}/{total} Succeeded", succeeded, total
    if succeeded > 0:
        return f"{succeeded}/{total} Partial", succeeded, total
    return f"0/{total} Failed", 0, total


def get_analytics_overview(
    db: Session,
    *,
    settings: Settings | None = None,
) -> AnalyticsOverviewResponse:
    """Compute real overview and analytics metrics directly from SQLite tables."""
    cfg = settings or get_settings()
    calls = list(db.scalars(select(Call).order_by(Call.created_at.desc())).all())
    findings = list(db.scalars(select(AgentFinding)).all())
    decisions = list(db.scalars(select(SafetyDecision)).all())
    agent_runs = list(db.scalars(select(AgentRun).order_by(AgentRun.created_at.desc())).all())
    policies_by_id = {p.id: p for p in db.scalars(select(Policy)).all()}
    recent_logs = list(
        db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(15)).all()
    )

    events_by_call: dict[str, list[ConversationEvent]] = defaultdict(list)
    if calls:
        recent_ids = [c.id for c in calls[:15]]
        recent_evts = list(
            db.scalars(
                select(ConversationEvent)
                .where(ConversationEvent.call_id.in_(recent_ids))
                .order_by(ConversationEvent.seq.asc())
            ).all()
        )
        for evt in recent_evts:
            events_by_call[evt.call_id].append(evt)

    runs_by_call: dict[str, list[AgentRun]] = defaultdict(list)
    for run in agent_runs:
        runs_by_call[run.call_id].append(run)

    decision_counts_map: dict[str, int] = defaultdict(int)
    status_counts_map: dict[str, int] = defaultdict(int)
    proc_counts_map: dict[str, int] = defaultdict(int)
    volume_by_date: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    for call in calls:
        status_counts_map[call.status] += 1
        proc_counts_map[call.processing_status or ProcessingStatus.ACTIVE.value] += 1
        bucket = call.current_decision if call.current_decision else "pending"
        decision_counts_map[bucket] += 1
        day_str = call.created_at.date().isoformat()
        volume_by_date[day_str]["total"] += 1
        volume_by_date[day_str][bucket] += 1

    critical_verified = sum(
        1
        for f in findings
        if f.severity == SeverityLevel.CRITICAL.value and f.verified
    )

    rt_latencies = [
        d.latency_ms for d in decisions if d.stage == "realtime" and d.latency_ms is not None
    ]
    pc_latencies = [
        d.latency_ms for d in decisions if d.stage == "post_call" and d.latency_ms is not None
    ]

    avg_rt_ms = round(sum(rt_latencies) / len(rt_latencies), 2) if rt_latencies else None
    avg_pc_ms = round(sum(pc_latencies) / len(pc_latencies), 2) if pc_latencies else None

    dist_map: dict[tuple[str, str], dict[str, int]] = defaultdict(
        lambda: {"count": 0, "verified": 0}
    )
    for finding in findings:
        key = (finding.category, finding.severity)
        dist_map[key]["count"] += 1
        if finding.verified:
            dist_map[key]["verified"] += 1

    violation_distribution = [
        ViolationCategoryCount(
            category=cat,
            severity=SeverityLevel(sev),
            count=vals["count"],
            verified_count=vals["verified"],
        )
        for (cat, sev), vals in sorted(
            dist_map.items(),
            key=lambda item: item[1]["count"],
            reverse=True,
        )
    ]

    call_volume = [
        CallVolumePoint(
            date=day,
            total=counts["total"],
            SAFE=counts["SAFE"],
            WARN=counts["WARN"],
            BLOCK=counts["BLOCK"],
            REVIEW=counts["REVIEW"],
            pending=counts["pending"],
        )
        for day, counts in sorted(volume_by_date.items())
    ]

    agent_map: dict[str, list[AgentRun]] = defaultdict(list)
    for run in agent_runs:
        agent_map[run.agent_name].append(run)

    agent_performance: list[AgentPerformanceMetric] = []
    for agent_name, runs in sorted(agent_map.items()):
        lats = [r.latency_ms for r in runs if r.latency_ms is not None]
        latest = runs[0] if runs else None
        last_ok = next(
            (r for r in runs if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED),
            None,
        )
        agent_performance.append(
            AgentPerformanceMetric(
                agent_name=agent_name,
                total_runs=len(runs),
                completed_runs=sum(
                    1 for r in runs if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED
                ),
                failed_runs=sum(
                    1 for r in runs if normalize_agent_status(r.status) == AgentRunStatus.FAILED
                ),
                timed_out_runs=sum(
                    1 for r in runs if normalize_agent_status(r.status) == AgentRunStatus.TIMED_OUT
                ),
                avg_latency_ms=round(sum(lats) / len(lats), 2) if lats else None,
                last_status=(
                    normalize_agent_status(latest.status).value if latest is not None else None
                ),
                last_error_message=latest.error_message if latest is not None else None,
                last_success_at=(
                    ensure_utc(last_ok.completed_at or last_ok.created_at)
                    if last_ok is not None
                    else None
                ),
            )
        )

    recent_summaries: list[RecentCallSummary] = []
    for c in calls[:15]:
        evts = events_by_call.get(c.id, [])
        policy = policies_by_id.get(c.policy_id) if c.policy_id else None
        wf_state = compute_workflow_state(evts, policy)
        exec_label, succ_cnt, total_cnt = _summarize_latest_agents(runs_by_call.get(c.id, []))
        recent_summaries.append(
            RecentCallSummary(
                id=UUID(c.id),
                external_call_id=c.external_call_id,
                agent_name=c.agent_name,
                status=c.status,
                processing_status=ProcessingStatus(
                    c.processing_status or ProcessingStatus.ACTIVE.value
                ),
                current_stage=wf_state.current_stage,
                current_decision=(
                    DecisionCategory(c.current_decision) if c.current_decision else None
                ),
                agent_execution_status=exec_label,
                agents_succeeded=succ_cnt,
                agents_total=total_cnt,
                event_count=len(evts),
                created_at=c.created_at,
            )
        )

    health_summary = compute_detailed_health(db, cfg, probe_llm=False)

    completed_cnt = proc_counts_map[ProcessingStatus.COMPLETED.value]
    partial_cnt = proc_counts_map[ProcessingStatus.COMPLETED_WITH_WARNINGS.value]
    failed_cnt = proc_counts_map[ProcessingStatus.FAILED.value]
    in_progress_cnt = (
        proc_counts_map[ProcessingStatus.CREATED.value]
        + proc_counts_map[ProcessingStatus.ACTIVE.value]
        + proc_counts_map[ProcessingStatus.QUEUED.value]
        + proc_counts_map[ProcessingStatus.ANALYZING.value]
    )

    active_recordings = list(
        db.scalars(
            select(AudioRecording).where(AudioRecording.deleted_at.is_(None))
        ).all()
    )
    calls_by_id = {c.id: c for c in calls}
    active_recording_ids = {r.id for r in active_recordings}
    calls_with_recordings = len({r.call_id for r in active_recordings})

    audio_verified_findings: list[tuple[AgentFinding, dict]] = []
    for f in sorted(findings, key=lambda item: item.created_at, reverse=True):
        verified_ref = next(
            (
                ref
                for ref in (f.evidence_refs_json or [])
                if ref.get("audio_verified")
                and ref.get("audio_recording_id") in active_recording_ids
                and isinstance(ref.get("start_ms"), int)
                and isinstance(ref.get("end_ms"), int)
            ),
            None,
        )
        if verified_ref is not None:
            audio_verified_findings.append((f, verified_ref))

    sev_rank = {"critical": 4, "high": 3, "medium": 2, "low": 1}
    top_voice_detections = sorted(
        audio_verified_findings,
        key=lambda pair: (-sev_rank.get(pair[0].severity, 0), -pair[0].created_at.timestamp()),
    )[:5]

    voice_evidence = VoiceEvidenceOverviewSummary(
        calls_with_recordings=calls_with_recordings,
        total_recordings=len(active_recordings),
        audio_verified_detections=len(audio_verified_findings),
        latest_voice_detections=[
            VoiceDetectionSummary(
                finding_id=UUID(f.id),
                call_id=UUID(f.call_id),
                external_call_id=calls_by_id[f.call_id].external_call_id
                if f.call_id in calls_by_id
                else f.call_id,
                audio_recording_id=UUID(str(ref["audio_recording_id"])),
                segment_id=UUID(str(ref["segment_id"])) if ref.get("segment_id") else None,
                category=f.category,
                severity=SeverityLevel(f.severity),
                title=f.title,
                quote=str(ref.get("quote", "")),
                start_ms=int(ref["start_ms"]),
                end_ms=int(ref["end_ms"]),
                timestamp_precision=(
                    "word" if ref.get("timestamp_precision") == "word" else "segment"
                ),
                timestamp_confidence=ref.get("timestamp_confidence"),
                created_at=f.created_at,
            )
            for f, ref in top_voice_detections
        ],
    )

    return AnalyticsOverviewResponse(
        total_calls=len(calls),
        active_calls=status_counts_map[CallStatus.ACTIVE.value],
        completed_calls=status_counts_map[CallStatus.COMPLETED.value],
        analyzed_calls=completed_cnt + partial_cnt,
        calls_requiring_review=decision_counts_map[DecisionCategory.REVIEW.value],
        failed_processing_calls=failed_cnt,
        incomplete_calls=partial_cnt + failed_cnt + in_progress_cnt,
        decision_counts=DecisionCounts(
            SAFE=decision_counts_map[DecisionCategory.SAFE.value],
            WARN=decision_counts_map[DecisionCategory.WARN.value],
            BLOCK=decision_counts_map[DecisionCategory.BLOCK.value],
            REVIEW=decision_counts_map[DecisionCategory.REVIEW.value],
            pending=decision_counts_map["pending"],
        ),
        processing_counts=ProcessingCounts(
            completed=completed_cnt,
            partial=partial_cnt,
            failed=failed_cnt,
            in_progress=in_progress_cnt,
        ),
        critical_violations_count=critical_verified,
        total_findings_count=len(findings),
        avg_realtime_latency_ms=avg_rt_ms,
        avg_postcall_latency_ms=avg_pc_ms,
        system_health_status=health_summary.overall_status,
        recent_calls=recent_summaries,
        recent_activity=[AuditLogResponse.model_validate(entry) for entry in recent_logs],
        violation_distribution=violation_distribution,
        call_volume=call_volume,
        agent_performance=agent_performance,
        voice_evidence=voice_evidence,
    )


def list_global_findings(
    db: Session,
    *,
    severity: SeverityLevel | None = None,
    verified: bool | None = None,
    limit: int = 200,
) -> list[GlobalFindingItem]:
    """Return findings joined with call metadata for cross-call incident triage."""
    stmt = (
        select(AgentFinding, Call.external_call_id, Call.current_decision)
        .join(Call, AgentFinding.call_id == Call.id)
        .order_by(AgentFinding.created_at.desc())
        .limit(limit)
    )
    if severity is not None:
        stmt = stmt.where(AgentFinding.severity == severity.value)
    if verified is not None:
        stmt = stmt.where(AgentFinding.verified.is_(verified))

    rows = db.execute(stmt).all()
    return [
        GlobalFindingItem(
            id=UUID(finding.id),
            call_id=UUID(finding.call_id),
            external_call_id=ext_id,
            call_decision=DecisionCategory(call_dec) if call_dec else None,
            source_agent=finding.source_agent,
            category=finding.category,
            severity=SeverityLevel(finding.severity),
            title=finding.title,
            description=finding.description,
            evidence_refs_json=finding.evidence_refs_json or [],
            verified=finding.verified,
            created_at=finding.created_at,
        )
        for finding, ext_id, call_dec in rows
    ]
