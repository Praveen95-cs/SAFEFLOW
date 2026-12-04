"""Audit log persistence and query service."""

from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import AuditLog


def record_audit_log(
    db: Session,
    *,
    actor: str,
    action: str,
    resource_type: str,
    resource_id: str,
    call_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    """Create and stage an immutable AuditLog record in the active session."""
    entry = AuditLog(
        call_id=call_id,
        actor=actor,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details_json=details or {},
    )
    db.add(entry)
    return entry


def list_audit_logs_for_call(
    db: Session,
    call_id: UUID,
    *,
    limit: int = 100,
    offset: int = 0,
) -> list[AuditLog]:
    """Return audit logs associated with a specific call ordered chronologically."""
    stmt = (
        select(AuditLog)
        .where(AuditLog.call_id == str(call_id))
        .order_by(AuditLog.created_at.asc())
        .limit(limit)
        .offset(offset)
    )
    return list(db.scalars(stmt).all())


def count_audit_logs_for_call(db: Session, call_id: str) -> int:
    """Return total audit log count for a call."""
    stmt = select(func.count(AuditLog.id)).where(AuditLog.call_id == call_id)
    return int(db.scalar(stmt) or 0)
