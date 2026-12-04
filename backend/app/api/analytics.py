"""API routes for overview analytics and deterministic invariant definitions."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.schemas.analytics import (
    AnalyticsOverviewResponse,
    GlobalFindingItem,
    InvariantDefinitionResponse,
)
from app.schemas.common import SeverityLevel
from app.services import analytics_service

router = APIRouter(tags=["analytics"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/invariants", response_model=list[InvariantDefinitionResponse])
def list_invariants_endpoint() -> list[InvariantDefinitionResponse]:
    """Return all deterministic safety invariant definitions (INV-01..INV-08)."""
    return analytics_service.list_invariant_definitions()


@router.get("/analytics/overview", response_model=AnalyticsOverviewResponse)
def get_analytics_overview_endpoint(
    db: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
) -> AnalyticsOverviewResponse:
    """Return real database-computed overview, violation, latency, and agent metrics."""
    return analytics_service.get_analytics_overview(db, settings=settings)


@router.get("/findings", response_model=list[GlobalFindingItem])
def list_findings_endpoint(
    db: DbSession,
    severity: SeverityLevel | None = None,
    verified: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> list[GlobalFindingItem]:
    """List persisted findings across calls for safety incident triage."""
    return analytics_service.list_global_findings(
        db,
        severity=severity,
        verified=verified,
        limit=limit,
    )
