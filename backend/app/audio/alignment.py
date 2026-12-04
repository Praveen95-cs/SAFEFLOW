"""Deterministic alignment between transcript events, ASR segments, and finding quotes."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AgentFinding, AudioRecording, ConversationEvent, TranscriptSegment

_WORD_RE = re.compile(r"[a-z0-9']+", re.IGNORECASE)


def _normalize_tokens(text: str) -> list[str]:
    return [m.group(0).lower() for m in _WORD_RE.finditer(text or "")]


def _normalize_plain(text: str) -> str:
    return " ".join(_normalize_tokens(text))


def _token_overlap_score(a: list[str], b: list[str]) -> float:
    if not a or not b:
        return 0.0
    set_a = set(a)
    set_b = set(b)
    inter = len(set_a & set_b)
    return inter / max(len(set_a), 1)


@dataclass(frozen=True)
class AlignedAudioEvidence:
    """Verified audio timing match for an EvidenceRef quote (never fabricated)."""

    audio_recording_id: str
    segment_id: str
    start_ms: int
    end_ms: int
    timestamp_precision: str  # "word" | "segment"
    timestamp_confidence: float | None
    audio_verified: bool = True


def align_segments_to_events(
    segments: list[TranscriptSegment],
    events: list[ConversationEvent],
) -> None:
    """Associate TranscriptSegments with best-matching ConversationEvents without altering event text."""
    utterance_events = [e for e in events if (e.transcript_text or "").strip()]
    if not utterance_events or not segments:
        return

    event_tokens = {e.id: _normalize_tokens(e.transcript_text) for e in utterance_events}
    event_plain = {e.id: _normalize_plain(e.transcript_text) for e in utterance_events}

    for seg in segments:
        seg_toks = _normalize_tokens(seg.text)
        seg_plain = _normalize_plain(seg.text)
        if not seg_toks:
            continue

        best_evt: ConversationEvent | None = None
        best_score = 0.0
        for evt in utterance_events:
            e_plain = event_plain[evt.id]
            e_toks = event_tokens[evt.id]
            if seg_plain and e_plain and (seg_plain in e_plain or e_plain in seg_plain):
                overlap = _token_overlap_score(seg_toks, e_toks)
                score = 0.85 + (0.15 * overlap)
            else:
                jaccard = len(set(seg_toks) & set(e_toks)) / max(len(set(seg_toks) | set(e_toks)), 1)
                recall = _token_overlap_score(seg_toks, e_toks)
                score = 0.6 * jaccard + 0.4 * recall
            if score > best_score:
                best_score = score
                best_evt = evt

        if best_evt is not None and best_score >= 0.35:
            seg.event_id = best_evt.id
            seg.speaker = best_evt.speaker
            seg.alignment_score = round(min(1.0, best_score), 4)
        else:
            seg.event_id = None
            seg.alignment_score = None


def _find_quote_in_words(
    quote_tokens: list[str],
    words_json: list[dict[str, Any]],
) -> tuple[int, int, float | None] | None:
    """Locate exact ordered quote tokens inside segment word timings."""
    if not quote_tokens or not words_json:
        return None

    normalized_words: list[tuple[list[str], dict[str, Any]]] = []
    flattened: list[tuple[str, dict[str, Any]]] = []
    for entry in words_json:
        toks = _normalize_tokens(str(entry.get("word", "")))
        if not toks:
            continue
        normalized_words.append((toks, entry))
        for t in toks:
            flattened.append((t, entry))

    n = len(quote_tokens)
    if len(flattened) < n:
        return None

    for idx in range(len(flattened) - n + 1):
        window = [flattened[idx + j][0] for j in range(n)]
        if window == quote_tokens:
            matched_entries = [flattened[idx + j][1] for j in range(n)]
            starts = [
                int(e["start_ms"])
                for e in matched_entries
                if isinstance(e.get("start_ms"), (int, float))
            ]
            ends = [
                int(e["end_ms"])
                for e in matched_entries
                if isinstance(e.get("end_ms"), (int, float))
            ]
            if not starts or not ends:
                return None
            start_ms = min(starts)
            end_ms = max(ends)
            if end_ms <= start_ms:
                return None
            confs = [
                float(e["confidence"])
                for e in matched_entries
                if isinstance(e.get("confidence"), (int, float))
            ]
            mean_conf = round(sum(confs) / len(confs), 4) if confs else None
            return start_ms, end_ms, mean_conf

    return None


def match_quote_to_audio(
    *,
    quote: str,
    preferred_event_id: str | None,
    segments: list[TranscriptSegment],
    recordings_by_id: dict[str, AudioRecording],
) -> AlignedAudioEvidence | None:
    """Match an evidence quote cleanly against active recordings and timestamped ASR segments."""
    quote_tokens = _normalize_tokens(quote)
    quote_plain = _normalize_plain(quote)
    if not quote_tokens or not segments:
        return None

    active_segments: list[TranscriptSegment] = []
    for seg in segments:
        rec = recordings_by_id.get(seg.audio_recording_id)
        if rec is None or rec.deleted_at is not None or rec.transcription_status != "completed":
            continue
        if seg.start_ms < 0 or seg.end_ms <= seg.start_ms:
            continue
        if rec.duration_ms is not None and seg.start_ms >= rec.duration_ms:
            continue
        active_segments.append(seg)

    if not active_segments:
        return None

    prioritized = sorted(
        active_segments,
        key=lambda s: (0 if preferred_event_id and s.event_id == preferred_event_id else 1, s.seq),
    )

    # First pass: exact word-level match inside candidate segments
    for seg in prioritized:
        word_match = _find_quote_in_words(quote_tokens, seg.words_json or [])
        if word_match is not None:
            w_start, w_end, w_conf = word_match
            rec = recordings_by_id[seg.audio_recording_id]
            clamped_end = min(w_end, rec.duration_ms) if rec.duration_ms else w_end
            if clamped_end > w_start:
                return AlignedAudioEvidence(
                    audio_recording_id=rec.id,
                    segment_id=seg.id,
                    start_ms=w_start,
                    end_ms=clamped_end,
                    timestamp_precision="word",
                    timestamp_confidence=w_conf if w_conf is not None else seg.confidence,
                    audio_verified=True,
                )

    # Second pass: verified segment-level match when word-level span could not be isolated
    for seg in prioritized:
        seg_plain = _normalize_plain(seg.text)
        seg_toks = _normalize_tokens(seg.text)
        exact_substring = bool(quote_plain and seg_plain and quote_plain in seg_plain)
        high_overlap = _token_overlap_score(quote_tokens, seg_toks) >= 0.75
        if exact_substring or high_overlap:
            rec = recordings_by_id[seg.audio_recording_id]
            clamped_end = min(seg.end_ms, rec.duration_ms) if rec.duration_ms else seg.end_ms
            if clamped_end > seg.start_ms:
                return AlignedAudioEvidence(
                    audio_recording_id=rec.id,
                    segment_id=seg.id,
                    start_ms=seg.start_ms,
                    end_ms=clamped_end,
                    timestamp_precision="segment",
                    timestamp_confidence=seg.confidence,
                    audio_verified=True,
                )

    return None


def link_findings_with_audio_evidence(db: Session, call_id: str) -> int:
    """Enrich existing AgentFinding evidence_refs_json with validated audio timestamps (never fabricating)."""
    recordings = list(
        db.scalars(
            select(AudioRecording).where(
                AudioRecording.call_id == call_id,
                AudioRecording.deleted_at.is_(None),
            )
        ).all()
    )
    recordings_by_id = {r.id: r for r in recordings}
    segments = list(
        db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.call_id == call_id)
            .order_by(TranscriptSegment.seq.asc())
        ).all()
    )
    findings = list(db.scalars(select(AgentFinding).where(AgentFinding.call_id == call_id)).all())

    updated_refs = 0
    for finding in findings:
        refs = [dict(r) for r in (finding.evidence_refs_json or [])]
        if not refs:
            continue
        changed = False
        new_refs: list[dict[str, Any]] = []
        for ref in refs:
            match = (
                match_quote_to_audio(
                    quote=str(ref.get("quote", "")),
                    preferred_event_id=str(ref.get("event_id") or "") or None,
                    segments=segments,
                    recordings_by_id=recordings_by_id,
                )
                if finding.verified
                else None
            )
            if match is not None:
                ref_copy = {
                    **ref,
                    "audio_recording_id": match.audio_recording_id,
                    "segment_id": match.segment_id,
                    "start_ms": match.start_ms,
                    "end_ms": match.end_ms,
                    "timestamp_precision": match.timestamp_precision,
                    "timestamp_confidence": match.timestamp_confidence,
                    "audio_verified": True,
                }
            else:
                ref_copy = {
                    **ref,
                    "audio_recording_id": None,
                    "segment_id": None,
                    "start_ms": None,
                    "end_ms": None,
                    "timestamp_precision": "unavailable" if recordings_by_id else None,
                    "timestamp_confidence": None,
                    "audio_verified": False,
                }
            if ref_copy != ref:
                changed = True
                updated_refs += 1
            new_refs.append(ref_copy)

        if changed:
            finding.evidence_refs_json = new_refs

    return updated_refs


def clear_recording_links_on_findings(db: Session, call_id: str, recording_id: str) -> int:
    """Clear audio playback metadata referencing a deleted recording on findings."""
    findings = list(db.scalars(select(AgentFinding).where(AgentFinding.call_id == call_id)).all())
    cleared = 0
    for finding in findings:
        refs = [dict(r) for r in (finding.evidence_refs_json or [])]
        changed = False
        for ref in refs:
            if ref.get("audio_recording_id") == recording_id:
                ref["audio_recording_id"] = None
                ref["segment_id"] = None
                ref["start_ms"] = None
                ref["end_ms"] = None
                ref["timestamp_precision"] = None
                ref["timestamp_confidence"] = None
                ref["audio_verified"] = False
                changed = True
                cleared += 1
        if changed:
            finding.evidence_refs_json = refs
    return cleared
