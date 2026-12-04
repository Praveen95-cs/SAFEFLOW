"""Call lifecycle and idempotent transcript event ingestion service."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.exceptions import ConflictError, NotFoundError, SequenceOrderError
from app.db.base import utc_now
from app.db.models import Call, ConversationEvent, Policy
from app.db.session import begin_sqlite_write_tx, end_sqlite_read_tx
from app.llm.base import LLMProvider
from app.schemas.calls import CallCreateRequest, CallStatusResponse
from app.schemas.common import CallStatus, DecisionCategory, EventType, ProcessingStatus
from app.schemas.decisions import AgentFindingResponse, SafetyDecisionResponse
from app.schemas.events import ConversationEventResponse, EventIngestRequest, EventIngestResponse
from app.services.audit_service import count_audit_logs_for_call, record_audit_log
from app.services.postcall import run_post_call_analysis
from app.services.realtime import (
    build_intervention_recommendation,
    evaluate_event_realtime,
    load_cached_realtime_evaluation,
    precompute_realtime_ml_assessment,
)


def create_call(db: Session, payload: CallCreateRequest) -> Call:
    """Create a new monitored call and log its creation in the audit trail."""
    begin_sqlite_write_tx(db)
    if payload.policy_id is not None:
        policy = db.get(Policy, str(payload.policy_id))
        if policy is None:
            raise NotFoundError(f"Policy '{payload.policy_id}' was not found.")

    existing = db.scalar(select(Call).where(Call.external_call_id == payload.external_call_id))
    if existing is not None:
        raise ConflictError(
            f"Call with external_call_id '{payload.external_call_id}' already exists."
        )

    call = Call(
        external_call_id=payload.external_call_id,
        agent_name=payload.agent_name,
        channel=payload.channel,
        policy_id=str(payload.policy_id) if payload.policy_id is not None else None,
        status=CallStatus.ACTIVE.value,
        processing_status=ProcessingStatus.CREATED.value,
        metadata_json=payload.metadata,
    )
    db.add(call)
    try:
        db.flush()
        record_audit_log(
            db,
            call_id=call.id,
            actor="api",
            action="call.created",
            resource_type="call",
            resource_id=call.id,
            details={
                "external_call_id": call.external_call_id,
                "agent_name": call.agent_name,
                "channel": call.channel,
                "policy_id": call.policy_id,
            },
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(
            f"Call with external_call_id '{payload.external_call_id}' already exists."
        ) from exc

    db.refresh(call)
    return call


def get_call(db: Session, call_id: UUID) -> Call:
    """Fetch a call by UUID or raise NotFoundError."""
    call = db.get(Call, str(call_id))
    if call is None:
        raise NotFoundError(f"Call '{call_id}' was not found.")
    return call


def list_calls(db: Session, *, limit: int = 100, offset: int = 0) -> list[Call]:
    """List calls ordered by most recently created first."""
    stmt = select(Call).order_by(Call.created_at.desc()).limit(limit).offset(offset)
    return list(db.scalars(stmt).all())


def get_call_status(db: Session, call_id: UUID) -> CallStatusResponse:
    """Compute live operational status metrics for a call."""
    call = get_call(db, call_id)
    event_count = int(
        db.scalar(
            select(func.count(ConversationEvent.id)).where(ConversationEvent.call_id == call.id)
        )
        or 0
    )
    last_seq = db.scalar(
        select(func.max(ConversationEvent.seq)).where(ConversationEvent.call_id == call.id)
    )
    audit_count = count_audit_logs_for_call(db, call.id)

    return CallStatusResponse(
        call_id=UUID(call.id),
        external_call_id=call.external_call_id,
        status=CallStatus(call.status),
        processing_status=ProcessingStatus(call.processing_status or ProcessingStatus.ACTIVE.value),
        current_decision=(
            DecisionCategory(call.current_decision) if call.current_decision else None
        ),
        event_count=event_count,
        last_seq=int(last_seq) if last_seq is not None else None,
        audit_log_count=audit_count,
        started_at=call.started_at,
        ended_at=call.ended_at,
        updated_at=call.updated_at,
    )


def list_events_for_call(
    db: Session,
    call_id: UUID,
    *,
    limit: int = 500,
    offset: int = 0,
) -> list[ConversationEvent]:
    """Return ordered conversation events for a call."""
    call = get_call(db, call_id)
    stmt = (
        select(ConversationEvent)
        .where(ConversationEvent.call_id == call.id)
        .order_by(ConversationEvent.seq.asc())
        .limit(limit)
        .offset(offset)
    )
    return list(db.scalars(stmt).all())


def _build_replay_response(
    db: Session,
    *,
    call: Call,
    existing_event: ConversationEvent,
) -> EventIngestResponse:
    cached_decision, cached_findings = load_cached_realtime_evaluation(
        db,
        call_id=call.id,
        event_id=existing_event.id,
    )
    return EventIngestResponse(
        event=ConversationEventResponse.model_validate(existing_event),
        duplicate_prevented=True,
        call_status=call.status,
        realtime_decision=(
            SafetyDecisionResponse.model_validate(cached_decision)
            if cached_decision is not None
            else None
        ),
        realtime_findings=[AgentFindingResponse.model_validate(f) for f in cached_findings],
        intervention_recommendation=(
            build_intervention_recommendation(
                DecisionCategory(cached_decision.decision),
                cached_decision.rationale,
            )
            if cached_decision is not None
            else None
        ),
    )


def ingest_event(
    db: Session,
    call_id: UUID,
    payload: EventIngestRequest,
    *,
    llm_provider: LLMProvider | None = None,
    settings: Settings | None = None,
) -> EventIngestResponse:
    """Ingest an event idempotently, enforce sequence order, and run hybrid evaluation."""
    cfg = settings or get_settings()
    call = get_call(db, call_id)

    existing_by_key = db.scalar(
        select(ConversationEvent).where(
            ConversationEvent.call_id == call.id,
            ConversationEvent.idempotency_key == payload.idempotency_key,
        )
    )
    if existing_by_key is not None:
        if existing_by_key.seq != payload.seq:
            raise ConflictError(
                f"Idempotency key '{payload.idempotency_key}' was already used "
                f"with seq={existing_by_key.seq}."
            )
        return _build_replay_response(db, call=call, existing_event=existing_by_key)

    if call.status != CallStatus.ACTIVE.value:
        raise ConflictError(
            f"Call '{call.id}' has status '{call.status}' and cannot accept new events."
        )

    current_max_seq = db.scalar(
        select(func.max(ConversationEvent.seq)).where(ConversationEvent.call_id == call.id)
    )
    expected_seq = (int(current_max_seq) if current_max_seq is not None else 0) + 1
    if payload.seq != expected_seq:
        raise SequenceOrderError(
            f"Expected sequence number {expected_seq} for call '{call.id}', got {payload.seq}."
        )

    # Execute local ML screening BEFORE opening any DB write transaction / flush.
    precomputed_ml = precompute_realtime_ml_assessment(
        db,
        call_id=call.id,
        speaker=payload.speaker.value,
        event_type=payload.event_type.value,
        transcript_text=payload.transcript_text,
        settings=cfg,
    )

    # Release the read snapshot and acquire BEGIN IMMEDIATE upfront for SQLite writes,
    # then re-verify idempotency, call status, and sequence under the write lock.
    end_sqlite_read_tx(db)
    begin_sqlite_write_tx(db)
    if hasattr(db, "get_bind"):
        call = get_call(db, call_id)
        existing_by_key = db.scalar(
            select(ConversationEvent).where(
                ConversationEvent.call_id == call.id,
                ConversationEvent.idempotency_key == payload.idempotency_key,
            )
        )
        if existing_by_key is not None:
            if existing_by_key.seq != payload.seq:
                raise ConflictError(
                    f"Idempotency key '{payload.idempotency_key}' was already used "
                    f"with seq={existing_by_key.seq}."
                )
            return _build_replay_response(db, call=call, existing_event=existing_by_key)

        if call.status != CallStatus.ACTIVE.value:
            raise ConflictError(
                f"Call '{call.id}' has status '{call.status}' and cannot accept new events."
            )

        current_max_seq = db.scalar(
            select(func.max(ConversationEvent.seq)).where(ConversationEvent.call_id == call.id)
        )
        expected_seq = (int(current_max_seq) if current_max_seq is not None else 0) + 1
        if payload.seq != expected_seq:
            raise SequenceOrderError(
                f"Expected sequence number {expected_seq} for call '{call.id}', got {payload.seq}."
            )

    occurred_at = payload.occurred_at or utc_now()
    event = ConversationEvent(
        call_id=call.id,
        idempotency_key=payload.idempotency_key,
        seq=payload.seq,
        speaker=payload.speaker.value,
        event_type=payload.event_type.value,
        transcript_text=payload.transcript_text,
        tool_name=payload.tool_name,
        payload_json=payload.payload,
        occurred_at=occurred_at,
    )
    db.add(event)

    if payload.event_type == EventType.CALL_ENDED:
        call.status = CallStatus.COMPLETED.value
        call.processing_status = ProcessingStatus.QUEUED.value
        call.ended_at = occurred_at
    else:
        call.processing_status = ProcessingStatus.ACTIVE.value

    try:
        db.flush()
        event_audit = record_audit_log(
            db,
            call_id=call.id,
            actor="api",
            action="event.ingested",
            resource_type="conversation_event",
            resource_id=event.id,
            details={
                "seq": event.seq,
                "idempotency_key": event.idempotency_key,
                "speaker": event.speaker,
                "event_type": event.event_type,
                "tool_name": event.tool_name,
            },
        )
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        replay = db.scalar(
            select(ConversationEvent).where(
                ConversationEvent.call_id == call.id,
                ConversationEvent.idempotency_key == payload.idempotency_key,
            )
        )
        if replay is not None and replay.seq == payload.seq:
            return _build_replay_response(db, call=call, existing_event=replay)
        raise SequenceOrderError(
            f"Sequence or idempotency conflict while ingesting seq={payload.seq}."
        ) from exc

    realtime_decision, realtime_findings = evaluate_event_realtime(
        db,
        call=call,
        latest_event=event,
        event_audit_log=event_audit,
        settings=cfg,
        llm_provider=llm_provider,
        precomputed_ml=precomputed_ml,
    )

    post_call_decision = None
    if (
        payload.event_type == EventType.CALL_ENDED
        and cfg.auto_analyze_on_call_end
        and llm_provider is not None
    ):
        post_call_decision = run_post_call_analysis(
            db,
            call_id=call_id,
            llm_provider=llm_provider,
            settings=cfg,
        )

    db.refresh(event)
    db.refresh(call)
    return EventIngestResponse(
        event=ConversationEventResponse.model_validate(event),
        duplicate_prevented=False,
        call_status=call.status,
        realtime_decision=SafetyDecisionResponse.model_validate(realtime_decision),
        realtime_findings=[AgentFindingResponse.model_validate(f) for f in realtime_findings],
        intervention_recommendation=build_intervention_recommendation(
            DecisionCategory(realtime_decision.decision),
            realtime_decision.rationale,
        ),
        post_call_decision=(
            SafetyDecisionResponse.model_validate(post_call_decision)
            if post_call_decision is not None
            else None
        ),
    )
