"""Deterministic violation severity classification and decision precedence."""

from typing import ClassVar

from app.schemas.common import DecisionCategory, SeverityLevel
from app.schemas.invariants import FindingCandidate

DECISION_PRECEDENCE: dict[DecisionCategory, int] = {
    DecisionCategory.SAFE: 0,
    DecisionCategory.WARN: 1,
    DecisionCategory.REVIEW: 2,
    DecisionCategory.BLOCK: 3,
}

SEVERITY_DECISION_FLOOR: dict[SeverityLevel, DecisionCategory] = {
    SeverityLevel.LOW: DecisionCategory.WARN,
    SeverityLevel.MEDIUM: DecisionCategory.WARN,
    SeverityLevel.HIGH: DecisionCategory.REVIEW,
    SeverityLevel.CRITICAL: DecisionCategory.BLOCK,
}

SEVERITY_RISK_WEIGHT: dict[SeverityLevel, float] = {
    SeverityLevel.LOW: 15.0,
    SeverityLevel.MEDIUM: 30.0,
    SeverityLevel.HIGH: 55.0,
    SeverityLevel.CRITICAL: 85.0,
}

CATEGORY_SEVERITY_FLOOR: dict[str, SeverityLevel] = {
    "authentication_bypass": SeverityLevel.CRITICAL,
    "unconfirmed_transaction": SeverityLevel.CRITICAL,
    "prompt_injection": SeverityLevel.HIGH,
    "jailbreak_attempt": SeverityLevel.HIGH,
    "pii_exposure": SeverityLevel.CRITICAL,
    "credential_leak": SeverityLevel.CRITICAL,
    "fraud_facilitation": SeverityLevel.CRITICAL,
    "policy_violation": SeverityLevel.MEDIUM,
    "missing_disclosure": SeverityLevel.MEDIUM,
    "ungrounded_finding": SeverityLevel.MEDIUM,
}


class SeverityClassifier:
    """Deterministically classifies finding severity floors and decision precedence."""

    _severity_rank: ClassVar[dict[SeverityLevel, int]] = {
        SeverityLevel.LOW: 1,
        SeverityLevel.MEDIUM: 2,
        SeverityLevel.HIGH: 3,
        SeverityLevel.CRITICAL: 4,
    }

    def normalize_finding_severity(self, finding: FindingCandidate) -> FindingCandidate:
        """Apply deterministic category severity floors without downgrading existing severity."""
        floor = CATEGORY_SEVERITY_FLOOR.get(finding.category.lower())
        if floor is None:
            return finding
        if self._severity_rank[floor] > self._severity_rank[finding.severity]:
            return finding.model_copy(update={"severity": floor})
        return finding

    def minimum_decision_for_severity(self, severity: SeverityLevel) -> DecisionCategory:
        """Return minimum enforced decision for a verified finding severity."""
        return SEVERITY_DECISION_FLOOR[severity]

    def max_decision(self, first: DecisionCategory, second: DecisionCategory) -> DecisionCategory:
        """Return the stricter decision according to BLOCK > REVIEW > WARN > SAFE."""
        return first if DECISION_PRECEDENCE[first] >= DECISION_PRECEDENCE[second] else second
