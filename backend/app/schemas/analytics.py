"""Schemas for real-time overview metrics, analytics, system health, and invariants."""

from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.audio import VoiceEvidenceOverviewSummary
from app.schemas.calls import AuditLogResponse
from app.schemas.common import (
    ComponentHealthStatus,
    DecisionCategory,
    ProcessingStatus,
    SeverityLevel,
    UTCDateTime,
)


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


class ProcessingCounts(BaseModel):
    """Counts of calls by mutually exclusive processing completion category."""

    completed: int = 0
    partial: int = 0
    failed: int = 0
    in_progress: int = 0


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
    last_status: str | None = None
    last_error_message: str | None = None
    last_success_at: UTCDateTime | None = None


class RecentCallSummary(BaseModel):
    """Compact summary of a monitored call for overview tables."""

    id: UUID
    external_call_id: str
    agent_name: str
    status: str
    processing_status: ProcessingStatus
    current_stage: str
    current_decision: DecisionCategory | None
    agent_execution_status: str
    agents_succeeded: int = 0
    agents_total: int = 5
    event_count: int = 0
    created_at: UTCDateTime


class GlobalFindingItem(BaseModel):
    """Finding enriched with parent call context for incident management tables."""

    id: UUID
    call_id: UUID
    external_call_id: str
    call_decision: DecisionCategory | None
    source_agent: str
    category: str
    severity: SeverityLevel
    title: str
    description: str
    evidence_refs_json: list[dict]
    verified: bool
    created_at: UTCDateTime


class HealthComponentCheck(BaseModel):
    """Individual operational component check for System Health."""

    key: str
    name: str
    category: str
    status: ComponentHealthStatus
    message: str
    last_success_at: UTCDateTime | None = None
    last_checked_at: UTCDateTime
    latency_ms: float | None = None


class CredentialStatusItem(BaseModel):
    """Safe observability snapshot for one Gemini credential slot (never contains secrets)."""

    key_id: str
    label: str
    status: str
    request_count: int = 0
    success_count: int = 0
    failure_count: int = 0
    fallback_used_count: int = 0
    average_latency_ms: float | None = None
    last_success_at: UTCDateTime | None = None
    last_error_at: UTCDateTime | None = None
    last_error_category: str | None = None
    last_error_message: str | None = None
    cooldown_until: UTCDateTime | None = None


class ProviderManagerStatusResponse(BaseModel):
    """Centralized multi-key Gemini provider telemetry (zero secret exposure)."""

    provider: str = "gemini"
    model_name: str
    routing_mode: str
    provider_status: str
    configured_key_count: int
    active_key_id: str | None = None
    request_count: int = 0
    success_count: int = 0
    failure_count: int = 0
    fallback_count: int = 0
    average_latency_ms: float | None = None
    last_successful_request_at: UTCDateTime | None = None
    last_error_at: UTCDateTime | None = None
    last_error_category: str | None = None
    last_error_message: str | None = None
    credentials: list[CredentialStatusItem] = Field(default_factory=list)


class DetailedSystemHealthResponse(BaseModel):
    """Complete live health matrix across API, DB, Gemini, 5 agents, LangGraph, events, audit."""

    overall_status: ComponentHealthStatus
    checked_at: UTCDateTime
    gemini_model: str
    gemini_configured: bool
    provider_status: ProviderManagerStatusResponse | None = None
    components: list[HealthComponentCheck] = Field(default_factory=list)


class AnalyticsOverviewResponse(BaseModel):
    """Real database-backed overview and analytics metrics (zero fabricated values)."""

    total_calls: int
    active_calls: int
    completed_calls: int
    analyzed_calls: int
    calls_requiring_review: int = 0
    failed_processing_calls: int = 0
    incomplete_calls: int = 0
    decision_counts: DecisionCounts
    processing_counts: ProcessingCounts = Field(default_factory=ProcessingCounts)
    critical_violations_count: int
    total_findings_count: int
    avg_realtime_latency_ms: float | None
    avg_postcall_latency_ms: float | None
    system_health_status: ComponentHealthStatus = ComponentHealthStatus.OPERATIONAL
    recent_calls: list[RecentCallSummary]
    recent_activity: list[AuditLogResponse]
    violation_distribution: list[ViolationCategoryCount]
    call_volume: list[CallVolumePoint]
    agent_performance: list[AgentPerformanceMetric]
    voice_evidence: VoiceEvidenceOverviewSummary = Field(
        default_factory=VoiceEvidenceOverviewSummary
    )
