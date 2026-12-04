"""API routes for overview analytics and deterministic invariant definitions."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.schemas.analytics import AnalyticsOverviewResponse, InvariantDefinitionResponse
from app.services import analytics_service

router = APIRouter(tags=["analytics"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/invariants", response_model=list[InvariantDefinitionResponse])
def list_invariants_endpoint() -> list[InvariantDefinitionResponse]:
    """Return all deterministic safety invariant definitions (INV-01..INV-08)."""
    return analytics_service.list_invariant_definitions()


@router.get("/analytics/overview", response_model=AnalyticsOverviewResponse)
def get_analytics_overview_endpoint(db: DbSession) -> AnalyticsOverviewResponse:
    """Return real database-computed overview, violation, latency, and agent metrics."""
    return analytics_service.get_analytics_overview(db)
