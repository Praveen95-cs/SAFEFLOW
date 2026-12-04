"""Real dependency and pipeline component health inspection service."""

import time
from datetime import datetime

from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.base import ensure_utc, utc_now
from app.db.models import AgentRun, AuditLog, ConversationEvent
from app.llm.base import LLMConfigurationError, LLMInvocationError, LLMTimeoutError
from app.llm.errors import sanitize_llm_error
from app.llm.factory import get_gemini_provider_manager, get_llm_provider
from app.ml.registry import get_local_ml_status_snapshot
from app.schemas.analytics import (
    DetailedSystemHealthResponse,
    HealthComponentCheck,
    ProviderManagerStatusResponse,
)
from app.schemas.common import AgentRunStatus, ComponentHealthStatus
from app.schemas.decisions import normalize_agent_status

CANONICAL_AGENTS: tuple[tuple[str, str], ...] = (
    ("safety_detection", "1. Safety Detection Agent"),
    ("policy_compliance", "2. Policy Compliance Agent"),
    ("workflow_verification", "3. Workflow Verification Agent"),
    ("adversarial_detection", "4. Adversarial Detection Agent"),
    ("evidence_risk_assessment", "5. Evidence & Risk Agent"),
)


def _worst_status(statuses: list[ComponentHealthStatus]) -> ComponentHealthStatus:
    if ComponentHealthStatus.UNAVAILABLE in statuses:
        return ComponentHealthStatus.UNAVAILABLE
    if ComponentHealthStatus.DEGRADED in statuses:
        return ComponentHealthStatus.DEGRADED
    return ComponentHealthStatus.OPERATIONAL


def get_provider_health_status(settings: Settings) -> ProviderManagerStatusResponse:
    """Return safe, secret-free multi-key provider manager observability telemetry."""
    if settings.llm_provider == "mock":
        return ProviderManagerStatusResponse(
            provider="mock",
            model_name="mock-gemini-test",
            routing_mode=settings.gemini_provider_mode,
            provider_status="operational",
            configured_key_count=0,
            active_key_id=None,
        )
    if settings.llm_provider == "local_ml":
        ml_snap = get_local_ml_status_snapshot(settings)
        return ProviderManagerStatusResponse(
            provider="local_ml",
            model_name=str(ml_snap.get("model_version") or "local_ml"),
            routing_mode="LOCAL_ONLY",
            provider_status="operational" if ml_snap.get("available") else "unavailable",
            configured_key_count=0,
            active_key_id="local_ml",
            last_error_message=ml_snap.get("error_message"),
        )
    manager = get_gemini_provider_manager(settings)
    return ProviderManagerStatusResponse.model_validate(manager.get_status_snapshot())


def compute_detailed_health(
    db: Session,
    settings: Settings,
    *,
    probe_llm: bool = False,
) -> DetailedSystemHealthResponse:
    """Compute real operational health across API, DB, Gemini, 5 agents, LangGraph, events, audit."""
    now = utc_now()
    components: list[HealthComponentCheck] = []

    # 1. Backend API
    components.append(
        HealthComponentCheck(
            key="backend_api",
            name="Backend API",
            category="Core Service",
            status=ComponentHealthStatus.OPERATIONAL,
            message="FastAPI service is online and handling requests.",
            last_success_at=now,
            last_checked_at=now,
            latency_ms=0.1,
        )
    )

    # 2. Database connectivity
    db_ok = True
    db_latency: float | None = None
    db_last_err: str | None = None
    try:
        t0 = time.perf_counter()
        db.execute(text("SELECT 1"))
        db_latency = round((time.perf_counter() - t0) * 1000.0, 2)
    except SQLAlchemyError as exc:
        db_ok = False
        db_last_err = f"Database connectivity check failed: {type(exc).__name__}"

    components.append(
        HealthComponentCheck(
            key="database",
            name="Database (SQLite / SQLAlchemy)",
            category="Storage",
            status=ComponentHealthStatus.OPERATIONAL if db_ok else ComponentHealthStatus.UNAVAILABLE,
            message="Database connection verified." if db_ok else (db_last_err or "Unavailable"),
            last_success_at=now if db_ok else None,
            last_checked_at=now,
            latency_ms=db_latency,
        )
    )

    # Load recent AgentRun rows if DB is reachable
    recent_runs: list[AgentRun] = []
    latest_event_at: datetime | None = None
    latest_audit_at: datetime | None = None
    total_events = 0
    total_audits = 0

    if db_ok:
        recent_runs = list(
            db.scalars(
                select(AgentRun)
                .where(AgentRun.stage == "post_call")
                .order_by(AgentRun.created_at.desc())
                .limit(50)
            ).all()
        )
        total_events = int(db.scalar(select(func.count(ConversationEvent.id))) or 0)
        latest_event_at = ensure_utc(db.scalar(select(func.max(ConversationEvent.created_at))))
        total_audits = int(db.scalar(select(func.count(AuditLog.id))) or 0)
        latest_audit_at = ensure_utc(db.scalar(select(func.max(AuditLog.created_at))))

    # 3. Gemini API connectivity (via centralized multi-key GeminiProviderManager)
    gemini_configured = settings.has_gemini_credentials
    key_count = len(settings.configured_gemini_keys)
    gemini_status: ComponentHealthStatus
    gemini_msg: str
    gemini_latency: float | None = None
    gemini_last_ok: datetime | None = None

    latest_succeeded_run = next(
        (r for r in recent_runs if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED),
        None,
    )
    if latest_succeeded_run is not None:
        gemini_last_ok = ensure_utc(latest_succeeded_run.completed_at or latest_succeeded_run.created_at)

    ml_snapshot = get_local_ml_status_snapshot(settings)
    if not ml_snapshot.get("enabled"):
        ml_comp_status = ComponentHealthStatus.DEGRADED
        ml_comp_msg = str(ml_snapshot.get("error_message") or "Local ML disabled.")
    elif ml_snapshot.get("available"):
        ml_comp_status = ComponentHealthStatus.OPERATIONAL
        sha_prefix = str(ml_snapshot.get("bundle_sha256") or "")[:12]
        ml_comp_msg = (
            f"Loaded offline bundle {ml_snapshot.get('model_version')} "
            f"(sha256:{sha_prefix}, load={ml_snapshot.get('load_latency_ms')}ms)."
        )
    else:
        ml_comp_status = (
            ComponentHealthStatus.UNAVAILABLE
            if settings.local_ml_required
            else ComponentHealthStatus.DEGRADED
        )
        ml_comp_msg = str(ml_snapshot.get("error_message") or "Local ML artifacts unavailable.")

    components.append(
        HealthComponentCheck(
            key="local_ml",
            name="Local ML Screener",
            category="AI Provider",
            status=ml_comp_status,
            message=ml_comp_msg,
            last_success_at=now if ml_snapshot.get("available") else None,
            last_checked_at=now,
            latency_ms=float(ml_snapshot.get("load_latency_ms") or 0.0),
        )
    )

    if settings.llm_provider == "mock":
        gemini_status = ComponentHealthStatus.OPERATIONAL
        gemini_msg = "MockLLMProvider is active (deterministic test mode)."
        gemini_last_ok = now
    elif settings.llm_provider == "local_ml":
        gemini_status = (
            ComponentHealthStatus.OPERATIONAL
            if ml_snapshot.get("available")
            else ComponentHealthStatus.UNAVAILABLE
        )
        gemini_msg = (
            f"Zero-Gemini local-only mode active ({ml_snapshot.get('model_version')})."
            if ml_snapshot.get("available")
            else str(ml_snapshot.get("error_message") or "Local ML unavailable.")
        )
        gemini_last_ok = now if ml_snapshot.get("available") else None
    elif not gemini_configured:
        gemini_status = ComponentHealthStatus.UNAVAILABLE
        gemini_msg = (
            "GEMINI_API_KEY_1 / GEMINI_API_KEY_2 not configured; live Gemini analysis cannot execute."
        )
    elif probe_llm:
        try:
            from pydantic import BaseModel

            class _PingSchema(BaseModel):
                ok: bool

            t_probe = time.perf_counter()
            provider = get_llm_provider(settings)
            provider.generate_structured(
                system_prompt="Return JSON {\"ok\": true}.",
                user_prompt="ping",
                response_model=_PingSchema,
                timeout_seconds=min(18.0, settings.llm_timeout_seconds),
            )
            gemini_latency = round((time.perf_counter() - t_probe) * 1000.0, 2)
            snapshot = get_provider_health_status(settings)
            gemini_status = (
                ComponentHealthStatus.OPERATIONAL
                if snapshot.provider_status == "operational"
                else ComponentHealthStatus.DEGRADED
            )
            gemini_msg = (
                f"Live Gemini connectivity verified ({settings.gemini_model}, "
                f"active: {snapshot.active_key_id or 'key_1'}, "
                f"{key_count} key(s), mode: {settings.gemini_provider_mode})."
            )
            gemini_last_ok = now
        except (
            LLMConfigurationError,
            LLMInvocationError,
            LLMTimeoutError,
            ValueError,
            RuntimeError,
        ) as exc:
            gemini_status = ComponentHealthStatus.UNAVAILABLE
            gemini_msg = sanitize_llm_error(exc)
    else:
        snapshot = get_provider_health_status(settings)
        if snapshot.last_successful_request_at is not None and (
            gemini_last_ok is None or snapshot.last_successful_request_at > gemini_last_ok
        ):
            gemini_last_ok = snapshot.last_successful_request_at

        latest_five = recent_runs[:5]
        if snapshot.provider_status == "unavailable" and snapshot.failure_count > 0:
            gemini_status = ComponentHealthStatus.UNAVAILABLE
            gemini_msg = snapshot.last_error_message or "All configured Gemini credentials unavailable."
        elif not latest_five:
            gemini_status = ComponentHealthStatus.DEGRADED
            gemini_msg = (
                f"{key_count} API key(s) configured ({settings.gemini_model}, "
                f"{settings.gemini_provider_mode}); no live agent calls executed yet."
            )
        else:
            norm_statuses = [normalize_agent_status(r.status) for r in latest_five]
            if all(s == AgentRunStatus.SUCCEEDED for s in norm_statuses):
                gemini_status = ComponentHealthStatus.OPERATIONAL
                gemini_msg = (
                    f"Connected to {settings.gemini_model} ({key_count} key(s), "
                    f"{settings.gemini_provider_mode}); recent 5-agent batch succeeded."
                )
            elif any(s == AgentRunStatus.SUCCEEDED for s in norm_statuses):
                first_err = next((r.error_message for r in latest_five if r.error_message), None)
                gemini_status = ComponentHealthStatus.DEGRADED
                gemini_msg = first_err or "Partial Gemini agent failures detected in latest execution."
            else:
                first_err = next((r.error_message for r in latest_five if r.error_message), None)
                gemini_status = ComponentHealthStatus.UNAVAILABLE
                gemini_msg = first_err or "All agents in latest Gemini execution failed."

    components.append(
        HealthComponentCheck(
            key="gemini_api",
            name="Gemini API Connectivity",
            category="AI Provider",
            status=gemini_status,
            message=gemini_msg,
            last_success_at=gemini_last_ok,
            last_checked_at=now,
            latency_ms=gemini_latency,
        )
    )

    # 4. Five Specialized Agents
    agent_statuses: list[ComponentHealthStatus] = []
    for agent_key, agent_label in CANONICAL_AGENTS:
        runs_for_agent = [r for r in recent_runs if r.agent_name == agent_key]
        latest = runs_for_agent[0] if runs_for_agent else None
        last_ok = next(
            (r for r in runs_for_agent if normalize_agent_status(r.status) == AgentRunStatus.SUCCEEDED),
            None,
        )
        last_ok_ts = ensure_utc(last_ok.completed_at or last_ok.created_at) if last_ok else None

        if latest is None:
            st = (
                ComponentHealthStatus.UNAVAILABLE
                if gemini_status == ComponentHealthStatus.UNAVAILABLE
                else ComponentHealthStatus.DEGRADED
            )
            msg = (
                "Cannot execute without configured AI provider."
                if gemini_status == ComponentHealthStatus.UNAVAILABLE
                else "No executions recorded yet."
            )
            lat = None
        else:
            norm = normalize_agent_status(latest.status)
            lat = latest.latency_ms
            if norm == AgentRunStatus.SUCCEEDED:
                st = ComponentHealthStatus.OPERATIONAL
                msg = f"Latest execution succeeded ({latest.latency_ms or 0:.0f} ms)."
            elif norm == AgentRunStatus.TIMED_OUT:
                st = ComponentHealthStatus.DEGRADED
                msg = latest.error_message or "Latest execution timed out."
            else:
                st = ComponentHealthStatus.UNAVAILABLE
                msg = latest.error_message or "Latest execution failed."

        agent_statuses.append(st)
        components.append(
            HealthComponentCheck(
                key=f"agent_{agent_key}",
                name=agent_label,
                category="LangGraph Agent",
                status=st,
                message=msg,
                last_success_at=last_ok_ts,
                last_checked_at=now,
                latency_ms=lat,
            )
        )

    # 5. LangGraph Orchestration
    if not db_ok:
        lg_status = ComponentHealthStatus.UNAVAILABLE
        lg_msg = "Orchestration telemetry unavailable without database connection."
    elif all(s == ComponentHealthStatus.OPERATIONAL for s in agent_statuses):
        lg_status = ComponentHealthStatus.OPERATIONAL
        lg_msg = "All 5 parallel/aggregation LangGraph nodes operational."
    elif any(s == ComponentHealthStatus.OPERATIONAL for s in agent_statuses):
        lg_status = ComponentHealthStatus.DEGRADED
        lg_msg = "LangGraph pipeline completing in partial-failure mode (fail-closed REVIEW)."
    else:
        provider_unavailable = gemini_status == ComponentHealthStatus.UNAVAILABLE
        lg_status = (
            ComponentHealthStatus.UNAVAILABLE
            if recent_runs or provider_unavailable
            else ComponentHealthStatus.DEGRADED
        )
        lg_msg = (
            "All 5 LangGraph agents unavailable; failing closed to human review."
            if recent_runs or provider_unavailable
            else "LangGraph compiled; awaiting first post-call execution."
        )

    components.append(
        HealthComponentCheck(
            key="langgraph_orchestration",
            name="LangGraph Orchestration",
            category="Pipeline",
            status=lg_status,
            message=lg_msg,
            last_success_at=gemini_last_ok,
            last_checked_at=now,
            latency_ms=None,
        )
    )

    # 6. Event Ingestion
    components.append(
        HealthComponentCheck(
            key="event_ingestion",
            name="Transcript Event Ingestion",
            category="Pipeline",
            status=ComponentHealthStatus.OPERATIONAL if db_ok else ComponentHealthStatus.UNAVAILABLE,
            message=(
                f"Active ({total_events} idempotent event(s) persisted)."
                if db_ok
                else "Event ingestion halted due to database unavailability."
            ),
            last_success_at=latest_event_at or (now if db_ok else None),
            last_checked_at=now,
            latency_ms=None,
        )
    )

    # 7. Audit Persistence
    components.append(
        HealthComponentCheck(
            key="audit_persistence",
            name="Immutable Audit Persistence",
            category="Compliance",
            status=ComponentHealthStatus.OPERATIONAL if db_ok else ComponentHealthStatus.UNAVAILABLE,
            message=(
                f"Active ({total_audits} immutable audit log entries persisted)."
                if db_ok
                else "Audit log writes unavailable."
            ),
            last_success_at=latest_audit_at or (now if db_ok else None),
            last_checked_at=now,
            latency_ms=None,
        )
    )

    overall = _worst_status([c.status for c in components])
    return DetailedSystemHealthResponse(
        overall_status=overall,
        checked_at=now,
        gemini_model=settings.gemini_model,
        gemini_configured=gemini_configured,
        provider_status=get_provider_health_status(settings),
        components=components,
    )
