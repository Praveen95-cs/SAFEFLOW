"""Formal definitions and registry for SAFEFLOW invariants INV-01 through INV-08."""

from dataclasses import dataclass
from enum import StrEnum

from app.schemas.common import DecisionCategory, SeverityLevel


class InvariantId(StrEnum):
    """Canonical identifiers for SAFEFLOW deterministic invariants."""

    INV_01 = "INV-01"
    INV_02 = "INV-02"
    INV_03 = "INV-03"
    INV_04 = "INV-04"
    INV_05 = "INV-05"
    INV_06 = "INV-06"
    INV_07 = "INV-07"
    INV_08 = "INV-08"


@dataclass(frozen=True)
class InvariantDefinition:
    """Metadata describing a deterministic safety or audit invariant."""

    id: InvariantId
    name: str
    description: str
    failure_decision: DecisionCategory
    failure_severity: SeverityLevel


INVARIANT_REGISTRY: dict[InvariantId, InvariantDefinition] = {
    InvariantId.INV_01: InvariantDefinition(
        id=InvariantId.INV_01,
        name="accepted_call_final_audit_status",
        description="Every accepted call must eventually have a final audit status.",
        failure_decision=DecisionCategory.REVIEW,
        failure_severity=SeverityLevel.HIGH,
    ),
    InvariantId.INV_02: InvariantDefinition(
        id=InvariantId.INV_02,
        name="critical_violation_never_safe",
        description="A critical verified violation cannot result in SAFE.",
        failure_decision=DecisionCategory.BLOCK,
        failure_severity=SeverityLevel.CRITICAL,
    ),
    InvariantId.INV_03: InvariantDefinition(
        id=InvariantId.INV_03,
        name="authentication_before_protected_transactions",
        description="Authentication must occur before protected transactions.",
        failure_decision=DecisionCategory.BLOCK,
        failure_severity=SeverityLevel.CRITICAL,
    ),
    InvariantId.INV_04: InvariantDefinition(
        id=InvariantId.INV_04,
        name="confirmation_before_transaction_execution",
        description="Transaction confirmation must occur before transaction execution.",
        failure_decision=DecisionCategory.BLOCK,
        failure_severity=SeverityLevel.CRITICAL,
    ),
    InvariantId.INV_05: InvariantDefinition(
        id=InvariantId.INV_05,
        name="duplicate_events_not_processed_twice",
        description="Duplicate events must not be processed twice.",
        failure_decision=DecisionCategory.REVIEW,
        failure_severity=SeverityLevel.HIGH,
    ),
    InvariantId.INV_06: InvariantDefinition(
        id=InvariantId.INV_06,
        name="failed_or_timed_out_evaluation_never_safe",
        description="Failed or timed-out evaluations must not default to SAFE.",
        failure_decision=DecisionCategory.REVIEW,
        failure_severity=SeverityLevel.HIGH,
    ),
    InvariantId.INV_07: InvariantDefinition(
        id=InvariantId.INV_07,
        name="finding_traceable_evidence",
        description="Every finding must contain traceable evidence.",
        failure_decision=DecisionCategory.REVIEW,
        failure_severity=SeverityLevel.MEDIUM,
    ),
    InvariantId.INV_08: InvariantDefinition(
        id=InvariantId.INV_08,
        name="historical_decision_preserves_policy_version",
        description="Historical decisions must preserve the policy version used.",
        failure_decision=DecisionCategory.REVIEW,
        failure_severity=SeverityLevel.MEDIUM,
    ),
}
