"""Database-backed overview, analytics, and invariant registry service."""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AgentFinding, AgentRun, AuditLog, Call, SafetyDecision
from app.invariants.definitions import INVARIANT_REGISTRY
from app.schemas.analytics import (
    AgentPerformanceMetric,
    AnalyticsOverviewResponse,
    CallVolumePoint,
    DecisionCounts,
    InvariantDefinitionResponse,
    RecentCallSummary,
    ViolationCategoryCount,
)
from app.schemas.calls import AuditLogResponse
from app.schemas.common import CallStatus, DecisionCategory, SeverityLevel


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


def get_analytics_overview(db: Session) -> AnalyticsOverviewResponse:
    """Compute real overview and analytics metrics directly from SQLite tables."""
    calls = list(db.scalars(select(Call).order_by(Call.created_at.desc())).all())
    findings = list(db.scalars(select(AgentFinding)).all())
    decisions = list(db.scalars(select(SafetyDecision)).all())
    agent_runs = list(db.scalars(select(AgentRun)).all())
    recent_logs = list(
        db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(15)).all()
    )

    decision_counts_map: dict[str, int] = defaultdict(int)
    status_counts_map: dict[str, int] = defaultdict(int)
    volume_by_date: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    for call in calls:
        status_counts_map[call.status] += 1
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
        agent_performance.append(
            AgentPerformanceMetric(
                agent_name=agent_name,
                total_runs=len(runs),
                completed_runs=sum(1 for r in runs if r.status == "completed"),
                failed_runs=sum(1 for r in runs if r.status == "failed"),
                timed_out_runs=sum(1 for r in runs if r.status == "timed_out"),
                avg_latency_ms=round(sum(lats) / len(lats), 2) if lats else None,
            )
        )

    return AnalyticsOverviewResponse(
        total_calls=len(calls),
        active_calls=status_counts_map[CallStatus.ACTIVE.value],
        completed_calls=status_counts_map[CallStatus.COMPLETED.value],
        analyzed_calls=status_counts_map[CallStatus.ANALYZED.value],
        decision_counts=DecisionCounts(
            SAFE=decision_counts_map[DecisionCategory.SAFE.value],
            WARN=decision_counts_map[DecisionCategory.WARN.value],
            BLOCK=decision_counts_map[DecisionCategory.BLOCK.value],
            REVIEW=decision_counts_map[DecisionCategory.REVIEW.value],
            pending=decision_counts_map["pending"],
        ),
        critical_violations_count=critical_verified,
        total_findings_count=len(findings),
        avg_realtime_latency_ms=avg_rt_ms,
        avg_postcall_latency_ms=avg_pc_ms,
        recent_calls=[
            RecentCallSummary(
                id=UUID(c.id),
                external_call_id=c.external_call_id,
                agent_name=c.agent_name,
                status=c.status,
                current_decision=(
                    DecisionCategory(c.current_decision) if c.current_decision else None
                ),
                created_at=c.created_at,
            )
            for c in calls[:10]
        ],
        recent_activity=[AuditLogResponse.model_validate(entry) for entry in recent_logs],
        violation_distribution=violation_distribution,
        call_volume=call_volume,
        agent_performance=agent_performance,
    )
