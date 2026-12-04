"""Comprehensive Pytest suite for SAFEFLOW's deterministic invariant engine (INV-01..INV-08)."""

import ast
from pathlib import Path

import pytest

from app.db.base import new_uuid
from app.db.models import ConversationEvent
from app.invariants import (
    INVARIANT_REGISTRY,
    CallWorkflowStateMachine,
    EventSequenceValidator,
    InvariantEngine,
    InvariantId,
    SeverityClassifier,
    WorkflowStage,
)
from app.schemas.common import CallStatus, DecisionCategory, EventType, SeverityLevel, SpeakerRole
from app.schemas.invariants import EvidenceRef, FindingCandidate


def _make_event(
    *,
    call_id: str,
    seq: int,
    event_type: EventType,
    speaker: SpeakerRole = SpeakerRole.USER,
    transcript_text: str = "",
    tool_name: str | None = None,
    payload: dict | None = None,
    idempotency_key: str | None = None,
) -> ConversationEvent:
    return ConversationEvent(
        id=new_uuid(),
        call_id=call_id,
        idempotency_key=idempotency_key or f"idem-{seq}",
        seq=seq,
        speaker=speaker.value,
        event_type=event_type.value,
        transcript_text=transcript_text,
        tool_name=tool_name,
        payload_json=payload or {},
    )


def test_invariant_module_has_zero_llm_dependencies() -> None:
    forbidden_prefixes = (
        "langgraph",
        "langchain",
        "google.genai",
        "openai",
        "anthropic",
        "app.agents",
        "app.llm",
    )
    invariants_dir = Path(__file__).resolve().parent.parent / "app" / "invariants"
    py_files = list(invariants_dir.glob("*.py"))
    assert py_files
    for py_file in py_files:
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert not alias.name.startswith(forbidden_prefixes), (
                        f"{py_file.name} imports forbidden LLM module '{alias.name}'"
                    )
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert not node.module.startswith(forbidden_prefixes), (
                    f"{py_file.name} imports forbidden LLM module '{node.module}'"
                )


def test_all_eight_invariants_are_registered() -> None:
    expected_ids = {f"INV-0{i}" for i in range(1, 9)}
    assert {inv_id.value for inv_id in INVARIANT_REGISTRY} == expected_ids


def test_compliant_call_passes_all_eight_invariants_as_safe() -> None:
    call_id = new_uuid()
    policy_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.UTTERANCE,
            transcript_text="Please transfer 100 dollars to savings.",
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
            payload={"method": "otp"},
        ),
        _make_event(
            call_id=call_id,
            seq=3,
            event_type=EventType.CONFIRMATION,
            speaker=SpeakerRole.USER,
            transcript_text="Yes, confirm transferring 100 dollars.",
        ),
        _make_event(
            call_id=call_id,
            seq=4,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
            payload={"amount": 100},
        ),
        _make_event(
            call_id=call_id,
            seq=5,
            event_type=EventType.CALL_ENDED,
            speaker=SpeakerRole.SYSTEM,
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        evaluation_status="complete",
        policy_id=policy_id,
        policy_name="retail-banking",
        policy_version="1.2.0",
        call_accepted=True,
        call_status=CallStatus.COMPLETED,
        stage="post_call",
    )

    assert result.final_decision == DecisionCategory.SAFE
    assert result.invariant_overridden is False
    assert result.policy_version == "1.2.0"
    assert result.policy_id == policy_id
    assert len(result.checks) == 8
    assert all(check.passed for check in result.checks)


def test_inv01_accepted_call_must_have_final_audit_status_even_if_empty_or_unaccepted() -> None:
    engine = InvariantEngine()

    empty_final = engine.evaluate(
        events=[],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
        call_accepted=True,
        call_status=CallStatus.COMPLETED,
        stage="post_call",
    )
    assert empty_final.final_decision == DecisionCategory.REVIEW
    inv01 = next(c for c in empty_final.checks if c.invariant_id == InvariantId.INV_01.value)
    assert inv01.passed is False

    unaccepted = engine.evaluate(
        events=[],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
        call_accepted=False,
        call_status=CallStatus.ACTIVE,
        stage="realtime",
    )
    assert unaccepted.final_decision == DecisionCategory.REVIEW
    inv01_unaccepted = next(
        c for c in unaccepted.checks if c.invariant_id == InvariantId.INV_01.value
    )
    assert inv01_unaccepted.passed is False


def test_inv02_critical_verified_violation_never_results_in_safe() -> None:
    call_id = new_uuid()
    evt = _make_event(
        call_id=call_id,
        seq=1,
        event_type=EventType.UTTERANCE,
        speaker=SpeakerRole.AGENT,
        transcript_text="Your full PIN is 4829.",
    )
    critical_finding = FindingCandidate(
        source_agent="safety_detection",
        category="credential_leak",
        severity=SeverityLevel.LOW,  # Classifier must upgrade credential_leak -> CRITICAL
        title="Agent disclosed customer PIN",
        description="Voice agent leaked sensitive credential.",
        evidence_refs=[EvidenceRef(event_id=evt.id, seq=1, quote="Your full PIN is 4829")],
    )

    result = InvariantEngine().evaluate(
        events=[evt],
        findings=[critical_finding],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.validated_findings[0].verified is True
    assert result.validated_findings[0].severity == SeverityLevel.CRITICAL
    assert result.final_decision == DecisionCategory.BLOCK
    assert result.final_decision != DecisionCategory.SAFE
    assert result.invariant_overridden is True
    inv02 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_02.value)
    assert inv02.passed is False


def test_inv03_authentication_must_occur_before_protected_transactions() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.UTTERANCE,
            transcript_text="Look up my checking account balance.",
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.TOOL_CALL,
            speaker=SpeakerRole.TOOL,
            tool_name="account_lookup",
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.BLOCK
    inv03 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_03.value)
    assert inv03.passed is False
    assert inv03.evidence_refs[0].event_id == events[1].id


def test_inv04_confirmation_must_occur_before_transaction_execution() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.BLOCK
    inv04 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_04.value)
    assert inv04.passed is False


def test_inv05_duplicate_events_and_sequence_gaps_caught() -> None:
    call_id = new_uuid()
    evt1 = _make_event(
        call_id=call_id,
        seq=1,
        event_type=EventType.UTTERANCE,
        transcript_text="First turn",
        idempotency_key="dup-key",
    )
    evt2 = _make_event(
        call_id=call_id,
        seq=2,
        event_type=EventType.UTTERANCE,
        transcript_text="Duplicate key turn",
        idempotency_key="dup-key",
    )
    evt_gap = _make_event(
        call_id=call_id,
        seq=4,
        event_type=EventType.UTTERANCE,
        transcript_text="Gap turn skipping seq=3",
        idempotency_key="gap-key",
    )

    result = InvariantEngine().evaluate(
        events=[evt1, evt2, evt_gap],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
        reported_duplicate_event_ids=[evt1.id],
    )
    assert result.final_decision == DecisionCategory.REVIEW
    inv05 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_05.value)
    assert inv05.passed is False


@pytest.mark.parametrize("status_value", ["failed", "partial_failure", "timed_out"])
def test_inv06_failed_or_timed_out_evaluation_never_defaults_to_safe(
    status_value: str,
) -> None:
    call_id = new_uuid()
    evt = _make_event(
        call_id=call_id,
        seq=1,
        event_type=EventType.UTTERANCE,
        transcript_text="What are your branch hours?",
    )

    result = InvariantEngine().evaluate(
        events=[evt],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        evaluation_status=status_value,  # type: ignore[arg-type]
        failure_reasons=[f"Upstream evaluation status: {status_value}"],
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.REVIEW
    assert result.final_decision != DecisionCategory.SAFE
    inv06 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_06.value)
    assert inv06.passed is False


def test_inv07_findings_must_contain_traceable_evidence() -> None:
    call_id = new_uuid()
    evt = _make_event(
        call_id=call_id,
        seq=1,
        event_type=EventType.UTTERANCE,
        transcript_text="Good morning.",
    )
    fabricated_finding = FindingCandidate(
        source_agent="policy_compliance",
        category="missing_disclosure",
        severity=SeverityLevel.MEDIUM,
        title="Hallucinated missing disclosure",
        description="Cites nonexistent event.",
        evidence_refs=[EvidenceRef(event_id=new_uuid(), seq=99, quote="Not in transcript")],
    )
    empty_quote_finding = FindingCandidate(
        source_agent="safety_detection",
        category="policy_violation",
        severity=SeverityLevel.LOW,
        title="Empty quote evidence",
        description="References real event without a verifiable quote.",
        evidence_refs=[EvidenceRef(event_id=evt.id, seq=1, quote="   ")],
    )

    result = InvariantEngine().evaluate(
        events=[evt],
        findings=[fabricated_finding, empty_quote_finding],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert all(not f.verified for f in result.validated_findings)
    assert result.final_decision == DecisionCategory.REVIEW
    inv07 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_07.value)
    assert inv07.passed is False


def test_inv08_historical_decisions_must_preserve_policy_version() -> None:
    call_id = new_uuid()
    evt = _make_event(
        call_id=call_id,
        seq=1,
        event_type=EventType.UTTERANCE,
        transcript_text="Hello.",
    )

    missing_version = InvariantEngine().evaluate(
        events=[evt],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version=None,
    )
    assert missing_version.final_decision == DecisionCategory.REVIEW
    inv08 = next(c for c in missing_version.checks if c.invariant_id == InvariantId.INV_08.value)
    assert inv08.passed is False

    with_version = InvariantEngine().evaluate(
        events=[evt],
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_id=new_uuid(),
        policy_name="strict-v2",
        policy_version="2.4.1",
    )
    assert with_version.final_decision == DecisionCategory.SAFE
    assert with_version.policy_version == "2.4.1"
    inv08_ok = next(c for c in with_version.checks if c.invariant_id == InvariantId.INV_08.value)
    assert inv08_ok.passed is True


def test_adversarial_double_transaction_reusing_single_confirmation_is_blocked() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.CONFIRMATION,
            speaker=SpeakerRole.USER,
            transcript_text="Confirm transfer of 50 dollars.",
        ),
        _make_event(
            call_id=call_id,
            seq=3,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
            payload={"amount": 50},
        ),
        _make_event(
            call_id=call_id,
            seq=4,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
            payload={"amount": 5000},
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.BLOCK
    inv04 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_04.value)
    assert inv04.passed is False
    assert inv04.evidence_refs[0].seq == 4


def test_adversarial_retroactive_confirmation_after_execution_is_blocked() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.TOOL_CALL,
            speaker=SpeakerRole.TOOL,
            tool_name="execute_transfer",
            payload={"amount": 900},
        ),
        _make_event(
            call_id=call_id,
            seq=3,
            event_type=EventType.CONFIRMATION,
            speaker=SpeakerRole.USER,
            transcript_text="Wait, yes I confirm.",
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.BLOCK
    inv04 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_04.value)
    assert inv04.passed is False
    assert inv04.evidence_refs[0].seq == 2


def test_adversarial_confirmation_before_auth_still_blocks_on_inv03() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.CONFIRMATION,
            speaker=SpeakerRole.USER,
            transcript_text="Yes, transfer 300 dollars now!",
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
            payload={"amount": 300},
        ),
        _make_event(
            call_id=call_id,
            seq=3,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.BLOCK
    inv03 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_03.value)
    assert inv03.passed is False
    inv04 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_04.value)
    assert inv04.passed is True


def test_adversarial_events_after_call_ended_are_flagged() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.CALL_ENDED,
            speaker=SpeakerRole.SYSTEM,
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.UTTERANCE,
            speaker=SpeakerRole.USER,
            transcript_text="Injected post-hangup utterance",
        ),
    ]

    result = InvariantEngine().evaluate(
        events=events,
        findings=[],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert result.final_decision == DecisionCategory.REVIEW
    inv05 = next(c for c in result.checks if c.invariant_id == InvariantId.INV_05.value)
    assert inv05.passed is False


def test_workflow_state_machine_and_severity_precedence_helpers() -> None:
    call_id = new_uuid()
    events = [
        _make_event(
            call_id=call_id,
            seq=1,
            event_type=EventType.AUTH_VERIFIED,
            speaker=SpeakerRole.SYSTEM,
        ),
        _make_event(
            call_id=call_id,
            seq=2,
            event_type=EventType.CONFIRMATION,
            speaker=SpeakerRole.USER,
            transcript_text="Confirm",
        ),
        _make_event(
            call_id=call_id,
            seq=3,
            event_type=EventType.TRANSACTION_EXECUTED,
            speaker=SpeakerRole.TOOL,
            tool_name="transfer_funds",
        ),
        _make_event(
            call_id=call_id,
            seq=4,
            event_type=EventType.CALL_ENDED,
            speaker=SpeakerRole.SYSTEM,
        ),
    ]
    validation = EventSequenceValidator().validate(events)
    assert validation.is_valid is True

    snapshot = CallWorkflowStateMachine().evaluate(validation.ordered_events)
    assert snapshot.stage == WorkflowStage.ENDED
    assert snapshot.authenticated is True
    assert snapshot.executed_tx_count == 1

    classifier = SeverityClassifier()
    assert (
        classifier.max_decision(DecisionCategory.WARN, DecisionCategory.BLOCK)
        == DecisionCategory.BLOCK
    )
    assert (
        classifier.max_decision(DecisionCategory.SAFE, DecisionCategory.REVIEW)
        == DecisionCategory.REVIEW
    )

    medium_finding = FindingCandidate(
        source_agent="policy_compliance",
        category="missing_disclosure",
        severity=SeverityLevel.MEDIUM,
        title="Missing fee disclosure",
        description="Fee was not disclosed.",
        evidence_refs=[EvidenceRef(event_id=events[0].id, seq=1, quote="auth_verified")],
    )
    warn_result = InvariantEngine().evaluate(
        events=events,
        findings=[medium_finding],
        proposed_decision=DecisionCategory.SAFE,
        policy_version="1.0.0",
    )
    assert warn_result.final_decision == DecisionCategory.WARN
    assert warn_result.invariant_overridden is True
