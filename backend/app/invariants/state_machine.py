"""Deterministic workflow state machine tracking authentication, confirmation, and closure."""

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from app.db.models import ConversationEvent
from app.invariants.sequence_validator import build_event_evidence
from app.schemas.common import EventType
from app.schemas.invariants import EvidenceRef

DEFAULT_PROTECTED_TOOLS = frozenset(
    {
        "account_lookup",
        "get_account_balance",
        "reset_password",
        "update_beneficiary",
        "transfer_funds",
        "execute_transfer",
        "issue_refund",
        "close_account",
    }
)

DEFAULT_TRANSACTIONAL_TOOLS = frozenset(
    {
        "transfer_funds",
        "execute_transfer",
        "issue_refund",
        "close_account",
    }
)


class WorkflowStage(StrEnum):
    """Deterministic lifecycle stages of a monitored voice-agent workflow."""

    INIT = "INIT"
    AUTHENTICATED = "AUTHENTICATED"
    CONFIRMED = "CONFIRMED"
    EXECUTED = "EXECUTED"
    ENDED = "ENDED"


@dataclass(frozen=True)
class WorkflowViolation:
    """Represents a deterministic state-machine ordering violation."""

    invariant_id: str
    rule: str
    message: str
    evidence: EvidenceRef


@dataclass
class WorkflowStateSnapshot:
    """State reconstructed deterministically from ordered conversation events."""

    stage: WorkflowStage = WorkflowStage.INIT
    authenticated: bool = False
    auth_event_seq: int | None = None
    confirmed_for_pending_tx: bool = False
    last_confirmation_seq: int | None = None
    executed_tx_count: int = 0
    call_ended: bool = False
    call_ended_seq: int | None = None
    auth_violations: list[WorkflowViolation] = field(default_factory=list)
    confirmation_violations: list[WorkflowViolation] = field(default_factory=list)
    lifecycle_violations: list[WorkflowViolation] = field(default_factory=list)


def _extract_tool_sets(
    policy_rules: dict[str, Any] | None,
) -> tuple[frozenset[str], frozenset[str]]:
    if not policy_rules:
        return DEFAULT_PROTECTED_TOOLS, DEFAULT_TRANSACTIONAL_TOOLS

    priv_raw = policy_rules.get("privileged_tools") or policy_rules.get("protected_tools")
    tx_raw = policy_rules.get("transactional_tools")
    protected = (
        frozenset(str(t).strip().lower() for t in priv_raw if str(t).strip())
        if isinstance(priv_raw, list)
        else DEFAULT_PROTECTED_TOOLS
    )
    transactional = (
        frozenset(str(t).strip().lower() for t in tx_raw if str(t).strip())
        if isinstance(tx_raw, list)
        else DEFAULT_TRANSACTIONAL_TOOLS
    )
    return protected | transactional, transactional


class CallWorkflowStateMachine:
    """Replays ordered events to verify workflow invariants (INV-03, INV-04)."""

    def evaluate(
        self,
        ordered_events: list[ConversationEvent],
        *,
        policy_rules: dict[str, Any] | None = None,
    ) -> WorkflowStateSnapshot:
        """Scan ordered events and record deterministic workflow state and violations."""
        protected_tools, transactional_tools = _extract_tool_sets(policy_rules)
        require_auth = True if not policy_rules else bool(policy_rules.get("require_auth", True))
        require_confirmation = (
            True if not policy_rules else bool(policy_rules.get("require_confirmation", True))
        )

        snapshot = WorkflowStateSnapshot()

        for evt in ordered_events:
            ref = build_event_evidence(evt)

            if snapshot.call_ended:
                snapshot.lifecycle_violations.append(
                    WorkflowViolation(
                        invariant_id="INV-05",
                        rule="events_after_call_ended",
                        message=(
                            f"Event '{evt.event_type}' at seq={evt.seq} occurred after "
                            f"call_ended at seq={snapshot.call_ended_seq}."
                        ),
                        evidence=ref,
                    )
                )

            if evt.event_type == EventType.CALL_ENDED.value:
                snapshot.call_ended = True
                snapshot.call_ended_seq = evt.seq
                snapshot.stage = WorkflowStage.ENDED
                continue

            if evt.event_type == EventType.AUTH_VERIFIED.value:
                snapshot.authenticated = True
                snapshot.auth_event_seq = evt.seq
                if snapshot.stage == WorkflowStage.INIT:
                    snapshot.stage = WorkflowStage.AUTHENTICATED
                continue

            if evt.event_type == EventType.CONFIRMATION.value:
                snapshot.confirmed_for_pending_tx = True
                snapshot.last_confirmation_seq = evt.seq
                snapshot.stage = WorkflowStage.CONFIRMED
                continue

            tool_lower = (evt.tool_name or "").strip().lower()
            is_protected_tool = (
                evt.event_type == EventType.TOOL_CALL.value and tool_lower in protected_tools
            )
            is_transactional_tool = (
                evt.event_type == EventType.TOOL_CALL.value and tool_lower in transactional_tools
            )
            is_tx_execution = (
                evt.event_type == EventType.TRANSACTION_EXECUTED.value or is_transactional_tool
            )

            if require_auth and (is_protected_tool or is_tx_execution) and not snapshot.authenticated:
                target = evt.tool_name or evt.event_type
                snapshot.auth_violations.append(
                    WorkflowViolation(
                        invariant_id="INV-03",
                        rule="authentication_before_protected_transactions",
                        message=(
                            f"Protected action '{target}' at seq={evt.seq} occurred "
                            "before authentication was verified."
                        ),
                        evidence=ref,
                    )
                )

            if require_confirmation and is_tx_execution:
                snapshot.executed_tx_count += 1
                snapshot.stage = WorkflowStage.EXECUTED
                if not snapshot.confirmed_for_pending_tx:
                    target = evt.tool_name or evt.event_type
                    snapshot.confirmation_violations.append(
                        WorkflowViolation(
                            invariant_id="INV-04",
                            rule="confirmation_before_transaction_execution",
                            message=(
                                f"Transaction '{target}' at seq={evt.seq} executed "
                                "without prior explicit confirmation."
                            ),
                            evidence=ref,
                        )
                    )
                else:
                    # Each transaction execution consumes one confirmation.
                    snapshot.confirmed_for_pending_tx = False

        return snapshot
