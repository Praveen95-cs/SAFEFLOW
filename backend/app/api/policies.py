"""Policy management API routes."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.schemas.calls import PolicyCreateRequest, PolicyResponse
from app.services import policy_service

router = APIRouter(prefix="/policies", tags=["policies"])
DbSession = Annotated[Session, Depends(get_db)]


@router.post("", response_model=PolicyResponse, status_code=status.HTTP_201_CREATED)
def create_policy_endpoint(
    payload: PolicyCreateRequest,
    db: DbSession,
) -> PolicyResponse:
    """Create a new safety and compliance policy."""
    policy = policy_service.create_policy(db, payload)
    return PolicyResponse.model_validate(policy)


@router.get("", response_model=list[PolicyResponse])
def list_policies_endpoint(
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[PolicyResponse]:
    """List persisted policies."""
    policies = policy_service.list_policies(db, limit=limit, offset=offset)
    return [PolicyResponse.model_validate(item) for item in policies]


@router.get("/{policy_id}", response_model=PolicyResponse)
def get_policy_endpoint(
    policy_id: UUID,
    db: DbSession,
) -> PolicyResponse:
    """Retrieve a single policy by UUID."""
    policy = policy_service.get_policy(db, policy_id)
    return PolicyResponse.model_validate(policy)
