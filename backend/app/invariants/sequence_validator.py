"""Deterministic event sequence and duplicate-processing validator."""

from dataclasses import dataclass, field

from app.db.models import ConversationEvent
from app.schemas.invariants import EvidenceRef


@dataclass(frozen=True)
class SequenceIssue:
    """Represents a duplicate event or sequence-order anomaly."""

    issue_type: str
    message: str
    evidence: EvidenceRef


@dataclass
class SequenceValidationResult:
    """Summary of deterministic event sequence and idempotency checks."""

    is_valid: bool
    ordered_events: list[ConversationEvent]
    duplicate_issues: list[SequenceIssue] = field(default_factory=list)
    ordering_issues: list[SequenceIssue] = field(default_factory=list)


def build_event_evidence(event: ConversationEvent) -> EvidenceRef:
    """Create a structured EvidenceRef pointing to a concrete persisted event."""
    if event.transcript_text:
        return EvidenceRef(
            event_id=event.id,
            seq=event.seq,
            quote=event.transcript_text[:240],
            field_source="transcript_text",
        )
    if event.tool_name:
        return EvidenceRef(
            event_id=event.id,
            seq=event.seq,
            quote=event.tool_name[:240],
            field_source="tool_name",
        )
    return EvidenceRef(
        event_id=event.id,
        seq=event.seq,
        quote=event.event_type[:240],
        field_source="event_type",
    )


class EventSequenceValidator:
    """Validates event ordering, contiguous sequence numbers, and duplicate prevention."""

    def validate(
        self,
        events: list[ConversationEvent],
        *,
        reported_duplicate_event_ids: list[str] | None = None,
    ) -> SequenceValidationResult:
        """Inspect events in input/sequence order and detect duplicates or gaps."""
        duplicate_issues: list[SequenceIssue] = []
        ordering_issues: list[SequenceIssue] = []

        seen_keys: dict[str, ConversationEvent] = {}
        seen_ids: set[str] = set()
        seen_seqs: set[int] = set()

        # Preserve sequence order for downstream workflow evaluation, while checking input anomalies.
        for evt in events:
            ref = build_event_evidence(evt)
            if evt.id in seen_ids:
                duplicate_issues.append(
                    SequenceIssue(
                        issue_type="duplicate_event_id",
                        message=f"Duplicate event UUID '{evt.id}' at seq={evt.seq}.",
                        evidence=ref,
                    )
                )
            seen_ids.add(evt.id)

            if evt.idempotency_key in seen_keys:
                duplicate_issues.append(
                    SequenceIssue(
                        issue_type="duplicate_idempotency_key",
                        message=(
                            f"Duplicate idempotency_key '{evt.idempotency_key}' "
                            f"at seq={evt.seq}."
                        ),
                        evidence=ref,
                    )
                )
            else:
                seen_keys[evt.idempotency_key] = evt

            if evt.seq < 1:
                ordering_issues.append(
                    SequenceIssue(
                        issue_type="invalid_seq",
                        message=f"Invalid sequence number seq={evt.seq}; must be >= 1.",
                        evidence=ref,
                    )
                )

            if evt.seq in seen_seqs:
                duplicate_issues.append(
                    SequenceIssue(
                        issue_type="duplicate_seq",
                        message=f"Duplicate sequence number seq={evt.seq}.",
                        evidence=ref,
                    )
                )
            seen_seqs.add(evt.seq)

        ordered = sorted(events, key=lambda item: item.seq)
        expected_seq = 1
        for evt in ordered:
            if evt.seq != expected_seq:
                ordering_issues.append(
                    SequenceIssue(
                        issue_type="sequence_gap_or_mismatch",
                        message=(
                            f"Sequence continuity mismatch: expected seq={expected_seq}, "
                            f"found seq={evt.seq}."
                        ),
                        evidence=build_event_evidence(evt),
                    )
                )
                expected_seq = evt.seq + 1
            else:
                expected_seq += 1

        if reported_duplicate_event_ids:
            events_by_id = {evt.id: evt for evt in events}
            for dup_id in reported_duplicate_event_ids:
                evt = events_by_id.get(dup_id)
                ref = (
                    build_event_evidence(evt)
                    if evt is not None
                    else EvidenceRef(event_id=dup_id, seq=1, quote="", field_source="event_type")
                )
                duplicate_issues.append(
                    SequenceIssue(
                        issue_type="duplicate_processing_attempt",
                        message=f"Duplicate processing recorded for event_id='{dup_id}'.",
                        evidence=ref,
                    )
                )

        is_valid = not duplicate_issues and not ordering_issues
        return SequenceValidationResult(
            is_valid=is_valid,
            ordered_events=ordered,
            duplicate_issues=duplicate_issues,
            ordering_issues=ordering_issues,
        )
