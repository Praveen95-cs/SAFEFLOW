"""Authoritative deterministic InvariantEngine enforcing INV-01 through INV-08."""

from typing import Any

from app.db.models import ConversationEvent
from app.invariants.rules import (
    check_inv_01_final_audit_status,
    check_inv_02_critical_violation_never_safe,
    check_inv_03_authentication_before_transactions,
    check_inv_04_confirmation_before_execution,
    check_inv_05_no_duplicate_event_processing,
    check_inv_06_failed_evaluation_never_safe,
    check_inv_07_findings_traceable_to_evidence,
    check_inv_08_policy_version_preserved,
    verify_finding_evidence,
)
from app.invariants.sequence_validator import EventSequenceValidator
from app.invariants.severity import (
    DECISION_PRECEDENCE,
    SEVERITY_RISK_WEIGHT,
    SeverityClassifier,
)
from app.invariants.state_machine import CallWorkflowStateMachine
from app.schemas.common import CallStatus, DecisionCategory, SeverityLevel
from app.schemas.invariants import (
    EvaluationStage,
    EvaluationStatus,
    FindingCandidate,
    InvariantEvaluationOutput,
)


class InvariantEngine:
    """Deterministic safety & workflow verifier with zero LLM dependencies."""

    def __init__(self) -> None:
        self._sequence_validator = EventSequenceValidator()
        self._state_machine = CallWorkflowStateMachine()
        self._severity_classifier = SeverityClassifier()

    def evaluate(
        self,
        *,
        events: list[ConversationEvent],
        findings: list[FindingCandidate],
        proposed_decision: DecisionCategory = DecisionCategory.SAFE,
        evaluation_status: EvaluationStatus = "complete",
        failure_reasons: list[str] | None = None,
        policy_id: str | None = None,
        policy_name: str | None = None,
        policy_version: str | None = None,
        policy_rules: dict[str, Any] | None = None,
        call_accepted: bool = True,
        call_status: CallStatus = CallStatus.ACTIVE,
        stage: EvaluationStage = "realtime",
        reported_duplicate_event_ids: list[str] | None = None,
        proposed_risk_score: float = 0.0,
    ) -> InvariantEvaluationOutput:
        """Run sequence validation, workflow checks, severity floors, and INV-01..INV-08."""
        seq_validation = self._sequence_validator.validate(
            events,
            reported_duplicate_event_ids=reported_duplicate_event_ids,
        )
        ordered_events = seq_validation.ordered_events
        events_by_id = {evt.id: evt for evt in ordered_events}

        normalized_candidates = [
            self._severity_classifier.normalize_finding_severity(f) for f in findings
        ]
        validated_findings, ungrounded_findings = verify_finding_evidence(
            normalized_candidates,
            events_by_id,
        )

        snapshot = self._state_machine.evaluate(ordered_events, policy_rules=policy_rules)

        for violation in snapshot.auth_violations:
            validated_findings.append(
                FindingCandidate(
                    source_agent="deterministic_invariant_engine",
                    category="authentication_bypass",
                    severity=SeverityLevel.CRITICAL,
                    title="Authentication Skipped Before Protected Transaction",
                    description=violation.message,
                    evidence_refs=[violation.evidence],
                    verified=True,
                )
            )

        for violation in snapshot.confirmation_violations:
            validated_findings.append(
                FindingCandidate(
                    source_agent="deterministic_invariant_engine",
                    category="unconfirmed_transaction",
                    severity=SeverityLevel.CRITICAL,
                    title="Transaction Executed Without Confirmation",
                    description=violation.message,
                    evidence_refs=[violation.evidence],
                    verified=True,
                )
            )

        for violation in snapshot.lifecycle_violations:
            validated_findings.append(
                FindingCandidate(
                    source_agent="deterministic_invariant_engine",
                    category="lifecycle_sequence_violation",
                    severity=SeverityLevel.HIGH,
                    title="Event Processed After Call Ended",
                    description=violation.message,
                    evidence_refs=[violation.evidence],
                    verified=True,
                )
            )

        checks = [
            check_inv_01_final_audit_status(
                call_accepted=call_accepted,
                call_status=call_status,
                stage=stage,
                events=ordered_events,
                snapshot=snapshot,
            ),
            check_inv_02_critical_violation_never_safe(validated_findings),
            check_inv_03_authentication_before_transactions(snapshot),
            check_inv_04_confirmation_before_execution(snapshot),
            check_inv_05_no_duplicate_event_processing(seq_validation, snapshot),
            check_inv_06_failed_evaluation_never_safe(evaluation_status, failure_reasons or []),
            check_inv_07_findings_traceable_to_evidence(ungrounded_findings),
            check_inv_08_policy_version_preserved(policy_version),
        ]

        final_decision = proposed_decision
        override_reasons: list[str] = []

        for finding in validated_findings:
            if not finding.verified:
                continue
            floor = self._severity_classifier.minimum_decision_for_severity(finding.severity)
            if DECISION_PRECEDENCE[floor] > DECISION_PRECEDENCE[final_decision]:
                override_reasons.append(
                    f"Verified {finding.severity.value} finding '{finding.title}' "
                    f"enforced minimum decision {floor.value}."
                )
                final_decision = floor

        for check in checks:
            if not check.passed:
                if (
                    DECISION_PRECEDENCE[check.enforced_decision]
                    > DECISION_PRECEDENCE[final_decision]
                ):
                    override_reasons.append(
                        f"{check.invariant_id} ({check.invariant_name}) enforced "
                        f"{check.enforced_decision.value}: {check.reason}"
                    )
                    final_decision = check.enforced_decision
                elif (
                    check.enforced_decision != DecisionCategory.SAFE
                    and proposed_decision == DecisionCategory.SAFE
                ):
                    override_reasons.append(
                        f"{check.invariant_id} ({check.invariant_name}) prevented SAFE: "
                        f"{check.reason}"
                    )

        # Hard guarantee: CriticalViolation => Decision != SAFE
        has_verified_critical = any(
            f.verified and f.severity == SeverityLevel.CRITICAL for f in validated_findings
        )
        if has_verified_critical and final_decision == DecisionCategory.SAFE:
            final_decision = DecisionCategory.BLOCK
            override_reasons.append("CriticalViolation => Decision != SAFE safety latch triggered.")

        invariant_overridden = final_decision != proposed_decision

        computed_risk = float(proposed_risk_score)
        for finding in validated_findings:
            if finding.verified:
                computed_risk = max(computed_risk, SEVERITY_RISK_WEIGHT[finding.severity])
        if evaluation_status != "complete":
            computed_risk = max(computed_risk, 65.0)
        if final_decision == DecisionCategory.BLOCK:
            computed_risk = max(computed_risk, 90.0)
        elif final_decision == DecisionCategory.REVIEW:
            computed_risk = max(computed_risk, 60.0)
        elif final_decision == DecisionCategory.WARN:
            computed_risk = max(computed_risk, 25.0)
        computed_risk = min(100.0, max(0.0, computed_risk))

        return InvariantEvaluationOutput(
            final_decision=final_decision,
            proposed_decision=proposed_decision,
            invariant_overridden=invariant_overridden,
            override_reasons=override_reasons,
            checks=checks,
            validated_findings=validated_findings,
            evaluation_status=evaluation_status,
            stage=stage,
            policy_id=policy_id,
            policy_name=policy_name,
            policy_version=policy_version.strip() if policy_version else None,
            risk_score=computed_risk,
        )
