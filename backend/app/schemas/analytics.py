"""Schemas for real-time overview metrics, analytics, and invariant definitions."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from app.schemas.calls import AuditLogResponse
from app.schemas.common import DecisionCategory, SeverityLevel


class InvariantDefinitionResponse(BaseModel):
    """Public representation of a deterministic invariant rule."""

    id: str
    name: str
    description: str
    failure_decision: DecisionCategory
    failure_severity: SeverityLevel


class DecisionCounts(BaseModel):
    """Counts of calls by current safety decision."""

    SAFE: int = 0
    WARN: int = 0
    BLOCK: int = 0
    REVIEW: int = 0
    pending: int = 0


class ViolationCategoryCount(BaseModel):
    """Counts of persisted findings grouped by category and severity."""

    category: str
    severity: SeverityLevel
    count: int
    verified_count: int


class CallVolumePoint(BaseModel):
    """Daily call volume grouped by UTC date and decision."""

    date: str
    total: int
    SAFE: int = 0
    WARN: int = 0
    BLOCK: int = 0
    REVIEW: int = 0
    pending: int = 0


class AgentPerformanceMetric(BaseModel):
    """Aggregated execution telemetry for one specialized agent."""

    agent_name: str
    total_runs: int
    completed_runs: int
    failed_runs: int
    timed_out_runs: int
    avg_latency_ms: float | None


class RecentCallSummary(BaseModel):
    """Compact summary of a monitored call for overview tables."""

    id: UUID
    external_call_id: str
    agent_name: str
    status: str
    current_decision: DecisionCategory | None
    created_at: datetime


class AnalyticsOverviewResponse(BaseModel):
    """Real database-backed overview and analytics metrics (zero fabricated values)."""

    total_calls: int
    active_calls: int
    completed_calls: int
    analyzed_calls: int
    decision_counts: DecisionCounts
    critical_violations_count: int
    total_findings_count: int
    avg_realtime_latency_ms: float | None
    avg_postcall_latency_ms: float | None
    recent_calls: list[RecentCallSummary]
    recent_activity: list[AuditLogResponse]
    violation_distribution: list[ViolationCategoryCount]
    call_volume: list[CallVolumePoint]
    agent_performance: list[AgentPerformanceMetric]
