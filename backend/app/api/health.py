"""Health-check, provider status, and detailed system dependency diagnostics endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.schemas.analytics import (
    DetailedSystemHealthResponse,
    ProviderManagerStatusResponse,
)
from app.services.health_service import compute_detailed_health, get_provider_health_status

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check(
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, str]:
    """Verify service, database connectivity, and real pipeline readiness."""
    db.execute(text("SELECT 1"))
    detailed = compute_detailed_health(db, settings, probe_llm=False)
    return {
        "status": "ok",
        "overall_health": detailed.overall_status.value,
        "app": settings.app_name,
        "environment": settings.app_env,
        "database": "connected",
        "gemini_model": settings.gemini_model,
        "gemini_configured": str(detailed.gemini_configured).lower(),
    }


@router.get("/health/detailed", response_model=DetailedSystemHealthResponse)
def detailed_health_check(
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    probe_llm: Annotated[bool, Query()] = False,
) -> DetailedSystemHealthResponse:
    """Return real component-level health across API, DB, Gemini, 5 agents, LangGraph, events, audit."""
    return compute_detailed_health(db, settings, probe_llm=probe_llm)


@router.get("/health/provider", response_model=ProviderManagerStatusResponse)
def provider_health_check(
    settings: Annotated[Settings, Depends(get_settings)],
) -> ProviderManagerStatusResponse:
    """Return safe multi-key Gemini provider manager observability metrics (never exposes secrets)."""
    return get_provider_health_status(settings)
