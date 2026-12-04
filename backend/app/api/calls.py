"""Call management, hybrid real-time/post-call analysis, report, review, and SSE routes."""

import json
from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.llm.base import LLMProvider
from app.llm.factory import get_llm_provider
from app.schemas.calls import (
    AuditLogResponse,
    CallCreateRequest,
    CallResponse,
    CallStatusResponse,
)
from app.schemas.decisions import (
    AnalyzeCallRequest,
    HumanReviewCreateRequest,
    HumanReviewResponse,
    SafetyDecisionResponse,
    SimulatedInterventionRequest,
    SimulatedInterventionResponse,
)
from app.schemas.events import ConversationEventResponse, EventIngestRequest, EventIngestResponse
from app.schemas.reports import CallReportResponse
from app.services import audit_service, call_service, postcall

router = APIRouter(prefix="/calls", tags=["calls"])
DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]


def get_llm_provider_dep(settings: AppSettings) -> LLMProvider:
    """FastAPI dependency returning the configured LLMProvider."""
    return get_llm_provider(settings)


ConfiguredLLM = Annotated[LLMProvider, Depends(get_llm_provider_dep)]


@router.post("", response_model=CallResponse, status_code=status.HTTP_201_CREATED)
def create_call_endpoint(
    payload: CallCreateRequest,
    db: DbSession,
) -> CallResponse:
    """Register a new monitored call session."""
    call = call_service.create_call(db, payload)
    return CallResponse.model_validate(call)


@router.get("", response_model=list[CallResponse])
def list_calls_endpoint(
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[CallResponse]:
    """List monitored calls."""
    calls = call_service.list_calls(db, limit=limit, offset=offset)
    return [CallResponse.model_validate(item) for item in calls]


@router.get("/{call_id}", response_model=CallResponse)
def get_call_endpoint(
    call_id: UUID,
    db: DbSession,
) -> CallResponse:
    """Retrieve details for a single call by UUID."""
    call = call_service.get_call(db, call_id)
    return CallResponse.model_validate(call)


@router.get("/{call_id}/status", response_model=CallStatusResponse)
def get_call_status_endpoint(
    call_id: UUID,
    db: DbSession,
) -> CallStatusResponse:
    """Retrieve operational status, sequence progress, and audit counts for a call."""
    return call_service.get_call_status(db, call_id)


@router.post(
    "/{call_id}/events",
    response_model=EventIngestResponse,
    status_code=status.HTTP_201_CREATED,
)
def ingest_event_endpoint(
    call_id: UUID,
    payload: EventIngestRequest,
    db: DbSession,
    settings: AppSettings,
    llm_provider: ConfiguredLLM,
) -> JSONResponse:
    """Ingest a conversation event idempotently and run real-time guardrail evaluation."""
    result = call_service.ingest_event(
        db,
        call_id,
        payload,
        llm_provider=llm_provider,
        settings=settings,
    )
    http_status = status.HTTP_200_OK if result.duplicate_prevented else status.HTTP_201_CREATED
    return JSONResponse(content=result.model_dump(mode="json"), status_code=http_status)


@router.post(
    "/{call_id}/analyze",
    response_model=SafetyDecisionResponse,
    status_code=status.HTTP_200_OK,
)
def analyze_call_endpoint(
    call_id: UUID,
    db: DbSession,
    settings: AppSettings,
    llm_provider: ConfiguredLLM,
    payload: AnalyzeCallRequest | None = None,
) -> SafetyDecisionResponse:
    """Run comprehensive 5-agent LangGraph post-call analysis and deterministic invariant gate."""
    decision = postcall.run_post_call_analysis(
        db,
        call_id=call_id,
        llm_provider=llm_provider,
        settings=settings,
        timeout_seconds=payload.timeout_seconds if payload is not None else None,
    )
    return SafetyDecisionResponse.model_validate(decision)


@router.get("/{call_id}/report", response_model=CallReportResponse)
def get_call_report_endpoint(
    call_id: UUID,
    db: DbSession,
) -> CallReportResponse:
    """Retrieve complete auditable report including events, findings, decisions, and reviews."""
    return postcall.get_call_report(db, call_id)


@router.post(
    "/{call_id}/intervene",
    response_model=SimulatedInterventionResponse,
    status_code=status.HTTP_201_CREATED,
)
def simulate_intervention_endpoint(
    call_id: UUID,
    db: DbSession,
    payload: SimulatedInterventionRequest | None = None,
) -> SimulatedInterventionResponse:
    """Trigger a simulated MVP intervention (does not control a live telephony agent)."""
    return postcall.simulate_intervention(
        db,
        call_id=call_id,
        payload=payload or SimulatedInterventionRequest(),
    )


@router.post(
    "/{call_id}/reviews",
    response_model=HumanReviewResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_human_review_endpoint(
    call_id: UUID,
    payload: HumanReviewCreateRequest,
    db: DbSession,
) -> HumanReviewResponse:
    """Submit a human operator safety review for a call."""
    review = postcall.submit_human_review(db, call_id=call_id, payload=payload)
    return HumanReviewResponse.model_validate(review)


@router.get("/{call_id}/stream")
def stream_call_snapshot_endpoint(
    call_id: UUID,
    db: DbSession,
) -> StreamingResponse:
    """Emit current call report snapshot as a Server-Sent Events (SSE) stream."""
    report = postcall.get_call_report(db, call_id)

    def _event_stream() -> Iterator[str]:
        data = json.dumps(report.model_dump(mode="json"))
        yield f"event: call_snapshot\ndata: {data}\n\n"

    return StreamingResponse(_event_stream(), media_type="text/event-stream")


@router.get("/{call_id}/events", response_model=list[ConversationEventResponse])
def list_call_events_endpoint(
    call_id: UUID,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=1000)] = 500,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ConversationEventResponse]:
    """List conversation events for a call ordered by sequence number."""
    events = call_service.list_events_for_call(db, call_id, limit=limit, offset=offset)
    return [ConversationEventResponse.model_validate(item) for item in events]


@router.get("/{call_id}/audit-logs", response_model=list[AuditLogResponse])
def list_call_audit_logs_endpoint(
    call_id: UUID,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[AuditLogResponse]:
    """List audit log records associated with a call."""
    call_service.get_call(db, call_id)
    logs = audit_service.list_audit_logs_for_call(db, call_id, limit=limit, offset=offset)
    return [AuditLogResponse.model_validate(item) for item in logs]
