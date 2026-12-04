import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentFinding, HumanReview, TranscriptSegment } from "../src/types/safeflow.ts";
import {
  classifyDetectionProvenance,
  computeSeekPreRollSeconds,
  computeWaveformPeaksFromSamples,
  findActiveSegmentAtTime,
  formatAudioTimestamp,
  formatByteSize,
} from "../src/utils/voiceEvidence.ts";

function makeFinding(overrides: Partial<AgentFinding> = {}): AgentFinding {
  return {
    id: "f-1",
    call_id: "call-1",
    agent_run_id: "run-1",
    source_agent: "safety_detection",
    category: "otp_request",
    severity: "critical",
    title: "Prohibited solicitation of OTP",
    description: "Matched grounded phrase",
    evidence_refs_json: [
      {
        event_id: "ev-1",
        seq: 1,
        quote: "read me your six-digit OTP",
      },
    ],
    verified: true,
    created_at: "2026-12-04T12:00:00Z",
    ...overrides,
  };
}

describe("Phase 6C Voice Evidence utilities", () => {
  it("formats millisecond timestamps cleanly and falls back on missing values", () => {
    assert.equal(formatAudioTimestamp(0), "00:00.0");
    assert.equal(formatAudioTimestamp(8420), "00:08.4");
    assert.equal(formatAudioTimestamp(75100), "01:15.1");
    assert.equal(formatAudioTimestamp(null), "—");
    assert.equal(formatByteSize(512), "512 B");
    assert.equal(formatByteSize(2048), "2.0 KB");
  });

  it("classifies audio-verified vs transcript-only vs human-reviewed detections honestly", () => {
    const reviews: HumanReview[] = [
      {
        id: "rev-1",
        call_id: "call-1",
        safety_decision_id: "dec-1",
        reviewer_id: "ops-analyst",
        status: "approved",
        resolution_decision: null,
        notes: "Checked",
        reviewed_at: "2026-12-04T12:05:00Z",
        created_at: "2026-12-04T12:05:00Z",
      },
    ];

    const transcriptOnly = classifyDetectionProvenance(makeFinding(), []);
    assert.equal(transcriptOnly.isAudioVerified, false);
    assert.equal(transcriptOnly.isTranscriptOnly, true);
    assert.equal(transcriptOnly.isHumanReviewed, false);
    assert.equal(transcriptOnly.audioRef, null);

    const audioVerified = classifyDetectionProvenance(
      makeFinding({
        evidence_refs_json: [
          {
            event_id: "ev-1",
            seq: 1,
            quote: "read me your six-digit OTP",
            audio_recording_id: "rec-1",
            segment_id: "seg-1",
            start_ms: 4200,
            end_ms: 7100,
            timestamp_precision: "word",
            timestamp_confidence: 0.94,
            audio_verified: true,
          },
        ],
      }),
      reviews,
    );
    assert.equal(audioVerified.isAudioVerified, true);
    assert.equal(audioVerified.isTranscriptOnly, false);
    assert.equal(audioVerified.isHumanReviewed, true);
    assert.equal(audioVerified.audioRef?.start_ms, 4200);
  });

  it("computes clamped pre-roll seek positions, active transcript segment, and waveform peaks", () => {
    assert.equal(computeSeekPreRollSeconds(500, 1500), 0);
    assert.equal(computeSeekPreRollSeconds(4200, 1500), 2.7);

    const segs: TranscriptSegment[] = [
      {
        id: "s1",
        call_id: "call-1",
        audio_recording_id: "rec-1",
        event_id: "ev-1",
        seq: 1,
        speaker: "agent",
        text: "Hello how can I help",
        start_ms: 0,
        end_ms: 2500,
        confidence: 0.91,
        timestamp_precision: "word",
        words_json: [],
        alignment_score: 0.9,
        created_at: "2026-12-04T12:00:00Z",
      },
      {
        id: "s2",
        call_id: "call-1",
        audio_recording_id: "rec-1",
        event_id: "ev-2",
        seq: 2,
        speaker: "agent",
        text: "Please read me your OTP",
        start_ms: 3000,
        end_ms: 6000,
        confidence: 0.89,
        timestamp_precision: "segment",
        words_json: [],
        alignment_score: 0.88,
        created_at: "2026-12-04T12:00:05Z",
      },
    ];
    assert.equal(findActiveSegmentAtTime(segs, 4500)?.id, "s2");
    assert.equal(findActiveSegmentAtTime(segs, 2700), null);

    const peaks = computeWaveformPeaksFromSamples(new Float32Array([0.1, -0.5, 0.25, -1.0]), 4);
    assert.equal(peaks.length, 4);
    assert.equal(peaks[3], 1);
  });
});

