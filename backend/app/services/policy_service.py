"""Policy management service."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ConflictError, NotFoundError
from app.db.models import Policy
from app.db.session import begin_sqlite_write_tx
from app.schemas.calls import PolicyCreateRequest
from app.services.audit_service import record_audit_log


def create_policy(db: Session, payload: PolicyCreateRequest) -> Policy:
    """Persist a new safety/compliance policy and record an audit entry."""
    begin_sqlite_write_tx(db)
    existing = db.scalar(select(Policy).where(Policy.name == payload.name))
    if existing is not None:
        raise ConflictError(f"Policy with name '{payload.name}' already exists.")

    policy = Policy(
        name=payload.name,
        version=payload.version,
        description=payload.description,
        rules_json=payload.rules,
        is_active=payload.is_active,
    )
    db.add(policy)
    try:
        db.flush()
        record_audit_log(
            db,
            actor="api",
            action="policy.created",
            resource_type="policy",
            resource_id=policy.id,
            details={"name": policy.name, "version": policy.version},
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(f"Policy with name '{payload.name}' already exists.") from exc

    db.refresh(policy)
    return policy


def get_policy(db: Session, policy_id: UUID) -> Policy:
    """Retrieve a policy by UUID or raise NotFoundError."""
    policy = db.get(Policy, str(policy_id))
    if policy is None:
        raise NotFoundError(f"Policy '{policy_id}' was not found.")
    return policy


def list_policies(db: Session, *, limit: int = 100, offset: int = 0) -> list[Policy]:
    """List persisted policies ordered by creation time descending."""
    stmt = select(Policy).order_by(Policy.created_at.desc()).limit(limit).offset(offset)
    return list(db.scalars(stmt).all())
