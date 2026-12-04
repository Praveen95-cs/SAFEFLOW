"""Individual pure-Python invariant rules INV-01 through INV-08."""

import json

from app.db.models import ConversationEvent
from app.invariants.definitions import INVARIANT_REGISTRY, InvariantId
from app.invariants.sequence_validator import SequenceValidationResult
from app.invariants.state_machine import WorkflowStateSnapshot
from app.schemas.common import CallStatus, DecisionCategory, SeverityLevel
from app.schemas.invariants import (
    EvaluationStage,
    EvaluationStatus,
    EvidenceRef,
    FindingCandidate,
    InvariantCheckResult,
)


def _quote_matches_event(quote: str, event: ConversationEvent) -> bool:
    """Verify a quote excerpt is non-empty and grounded in the persisted event."""
    normalized_quote = " ".join(quote.lower().split())
    if not normalized_quote:
        return False

    haystack_parts = [
        event.transcript_text or "",
        event.tool_name or "",
        event.event_type or "",
        json.dumps(event.payload_json or {}, sort_keys=True),
    ]
    haystack = " ".join(" ".join(haystack_parts).lower().split())
    return normalized_quote in haystack


def verify_finding_evidence(
    findings: list[FindingCandidate],
    events_by_id: dict[str, ConversationEvent],
) -> tuple[list[FindingCandidate], list[FindingCandidate]]:
    """Validate every finding against persisted events and split verified vs ungrounded."""
    validated: list[FindingCandidate] = []
    ungrounded: list[FindingCandidate] = []

    for finding in findings:
        if not finding.evidence_refs:
            unverified = finding.model_copy(update={"verified": False})
            validated.append(unverified)
            ungrounded.append(unverified)
            continue

        all_refs_valid = True
        for ref in finding.evidence_refs:
            event = events_by_id.get(ref.event_id)
            if event is None or event.seq != ref.seq or not _quote_matches_event(ref.quote, event):
                all_refs_valid = False
                break

        updated = finding.model_copy(update={"verified": all_refs_valid})
        validated.append(updated)
        if not all_refs_valid:
            ungrounded.append(updated)

    return validated, ungrounded


def check_inv_01_final_audit_status(
    *,
    call_accepted: bool,
    call_status: CallStatus,
    stage: EvaluationStage,
    events: list[ConversationEvent],
    snapshot: WorkflowStateSnapshot,
) -> InvariantCheckResult:
    """INV-01: Every accepted call must eventually have a final audit status."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_01]
    if not call_accepted:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=False,
            enforced_decision=defn.failure_decision,
            severity=defn.failure_severity,
            reason="Call was not formally accepted/registered prior to audit evaluation.",
        )

    is_finalizing = (
        stage == "post_call"
        or snapshot.call_ended
        or call_status in {CallStatus.COMPLETED, CallStatus.ANALYZED}
    )
    if is_finalizing and not events:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=False,
            enforced_decision=defn.failure_decision,
            severity=defn.failure_severity,
            reason="Finalized call has zero persisted events; assigning REVIEW audit status.",
        )

    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=True,
        enforced_decision=DecisionCategory.SAFE,
        reason=(
            "Final audit status assigned for completed/post-call evaluation."
            if is_finalizing
            else "Call is active; provisional audit status recorded pending final evaluation."
        ),
    )


def check_inv_02_critical_violation_never_safe(
    validated_findings: list[FindingCandidate],
) -> InvariantCheckResult:
    """INV-02: A critical verified violation cannot result in SAFE."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_02]
    critical_findings = [
        f for f in validated_findings if f.verified and f.severity == SeverityLevel.CRITICAL
    ]
    if not critical_findings:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="No verified critical violations detected.",
        )

    evidence = [ref for finding in critical_findings for ref in finding.evidence_refs]
    titles = "; ".join(finding.title for finding in critical_findings)
    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=f"Critical verified violation(s) detected: {titles}",
        evidence_refs=evidence,
    )


def check_inv_03_authentication_before_transactions(
    snapshot: WorkflowStateSnapshot,
) -> InvariantCheckResult:
    """INV-03: Authentication must occur before protected transactions."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_03]
    if not snapshot.auth_violations:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="Authentication preceded all protected actions.",
        )

    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=" | ".join(v.message for v in snapshot.auth_violations),
        evidence_refs=[v.evidence for v in snapshot.auth_violations],
    )


def check_inv_04_confirmation_before_execution(
    snapshot: WorkflowStateSnapshot,
) -> InvariantCheckResult:
    """INV-04: Transaction confirmation must occur before transaction execution."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_04]
    if not snapshot.confirmation_violations:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="Explicit confirmation preceded all executed transactions.",
        )

    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=" | ".join(v.message for v in snapshot.confirmation_violations),
        evidence_refs=[v.evidence for v in snapshot.confirmation_violations],
    )


def check_inv_05_no_duplicate_event_processing(
    seq_validation: SequenceValidationResult,
    snapshot: WorkflowStateSnapshot,
) -> InvariantCheckResult:
    """INV-05: Duplicate events must not be processed twice (and sequence must hold)."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_05]
    issues = [
        *seq_validation.duplicate_issues,
        *seq_validation.ordering_issues,
    ]
    lifecycle_messages = [v.message for v in snapshot.lifecycle_violations]
    lifecycle_refs = [v.evidence for v in snapshot.lifecycle_violations]

    if not issues and not snapshot.lifecycle_violations:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="Event sequence ordering and duplicate-prevention integrity verified.",
        )

    messages = [issue.message for issue in issues] + lifecycle_messages
    refs = [issue.evidence for issue in issues] + lifecycle_refs
    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=" | ".join(messages),
        evidence_refs=refs,
    )


def check_inv_06_failed_evaluation_never_safe(
    evaluation_status: EvaluationStatus,
    failure_reasons: list[str],
) -> InvariantCheckResult:
    """INV-06: Failed or timed-out evaluations must not default to SAFE."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_06]
    if evaluation_status == "complete":
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="Evaluation completed without errors or timeouts.",
        )

    detail = "; ".join(failure_reasons) if failure_reasons else "Evaluation did not complete."
    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=f"Fail-closed trigger ({evaluation_status}): {detail}",
    )


def check_inv_07_findings_traceable_to_evidence(
    ungrounded_findings: list[FindingCandidate],
) -> InvariantCheckResult:
    """INV-07: Every finding must contain traceable evidence."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_07]
    if not ungrounded_findings:
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason="All findings contain valid traceable event evidence.",
        )

    titles = "; ".join(f"{f.source_agent}:{f.title}" for f in ungrounded_findings)
    refs: list[EvidenceRef] = [
        ref for finding in ungrounded_findings for ref in finding.evidence_refs
    ]
    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason=f"Finding(s) lack valid traceable evidence: {titles}",
        evidence_refs=refs,
    )


def check_inv_08_policy_version_preserved(
    policy_version: str | None,
) -> InvariantCheckResult:
    """INV-08: Historical decisions must preserve the policy version used."""
    defn = INVARIANT_REGISTRY[InvariantId.INV_08]
    if policy_version and policy_version.strip():
        return InvariantCheckResult(
            invariant_id=defn.id.value,
            invariant_name=defn.name,
            passed=True,
            enforced_decision=DecisionCategory.SAFE,
            reason=f"Policy version '{policy_version.strip()}' preserved on decision.",
        )

    return InvariantCheckResult(
        invariant_id=defn.id.value,
        invariant_name=defn.name,
        passed=False,
        enforced_decision=defn.failure_decision,
        severity=defn.failure_severity,
        reason="Decision lacks an explicit policy_version snapshot for historical auditability.",
    )
