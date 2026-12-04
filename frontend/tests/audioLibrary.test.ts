import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentFinding, AudioRecording, Call, HumanReview } from "../src/types/safeflow.ts";
import {
  deriveRecordingEvidenceState,
  filterAudioLibraryItems,
  MAX_AUDIO_UPLOAD_BYTES,
  validateAudioUploadFile,
} from "../src/utils/audioLibrary.ts";

function makeCall(): Call {
  return {
    id: "call-1",
    external_call_id: "ext-audio-1",
    agent_name: "retail-voice-v2",
    channel: "voice",
    policy_id: null,
    status: "analyzed",
    processing_status: "COMPLETED",
    current_decision: "BLOCK",
    metadata_json: {},
    started_at: "2026-12-04T10:00:00Z",
    ended_at: "2026-12-04T10:01:00Z",
    created_at: "2026-12-04T10:00:00Z",
    updated_at: "2026-12-04T10:01:00Z",
  };
}

function makeRecording(overrides: Partial<AudioRecording> = {}): AudioRecording {
  return {
    id: "rec-12345678",
    call_id: "call-1",
    original_filename: "sample_call.wav",
    content_type: "audio/wav",
    file_extension: ".wav",
    byte_size: 4096,
    sha256_checksum: "abc123",
    duration_ms: 5000,
    sample_rate_hz: 16000,
    channels: 1,
    upload_source: "manual_upload",
    uploaded_by: "ops-analyst",
    training_authorized: false,
    retention_until: "2027-01-04T10:00:00Z",
    deleted_at: null,
    transcription_status: "completed",
    transcription_engine: "faster-whisper",
    transcription_engine_version: "1.2.1",
    language: "en",
    language_probability: 0.96,
    transcription_error: null,
    created_at: "2026-12-04T10:00:00Z",
    updated_at: "2026-12-04T10:00:05Z",
    ...overrides,
  };
}

describe("Phase 1A Audio Recognition workspace utilities", () => {
  it("validates supported extensions and size boundaries without accepting empty or unsupported files", () => {
    assert.equal(validateAudioUploadFile({ name: "call.wav", size: 2048 }), null);
    assert.equal(validateAudioUploadFile({ name: "call.FLAC", size: 1024 }), null);
    assert.match(validateAudioUploadFile({ name: "notes.txt", size: 100 }) ?? "", /Unsupported/);
    assert.match(validateAudioUploadFile({ name: "empty.wav", size: 0 }) ?? "", /empty/i);
    assert.match(
      validateAudioUploadFile({ name: "huge.wav", size: MAX_AUDIO_UPLOAD_BYTES + 1 }) ?? "",
      /25 MB/,
    );
  });

  it("distinguishes uploaded, transcribed, audio-aligned, and human-reviewed states accurately", () => {
    const recUploaded = makeRecording({ transcription_status: "pending" });
    assert.equal(deriveRecordingEvidenceState(recUploaded, [], []).evidenceState, "uploaded_only");

    const recTranscribed = makeRecording({ transcription_status: "completed" });
    assert.equal(deriveRecordingEvidenceState(recTranscribed, [], []).evidenceState, "transcribed");

    const alignedFinding: AgentFinding = {
      id: "f-1",
      call_id: "call-1",
      agent_run_id: "run-1",
      source_agent: "safety_detection",
      category: "otp_solicitation",
      severity: "critical",
      title: "OTP requested",
      description: "Solicited OTP",
      verified: true,
      evidence_refs_json: [
        {
          event_id: "ev-1",
          seq: 1,
          quote: "Read your OTP",
          audio_recording_id: "rec-12345678",
          start_ms: 1200,
          end_ms: 2800,
          audio_verified: true,
        },
      ],
      created_at: "2026-12-04T10:00:10Z",
    };

    const alignedState = deriveRecordingEvidenceState(recTranscribed, [alignedFinding], []);
    assert.equal(alignedState.evidenceState, "audio_aligned");
    assert.equal(alignedState.alignedFindingsCount, 1);

    const review: HumanReview = {
      id: "hr-1",
      call_id: "call-1",
      safety_decision_id: null,
      reviewer_id: "ops-analyst",
      status: "approved",
      resolution_decision: null,
      notes: "Confirmed audio evidence",
      reviewed_at: "2026-12-04T10:02:00Z",
      created_at: "2026-12-04T10:02:00Z",
    };
    assert.equal(
      deriveRecordingEvidenceState(recTranscribed, [alignedFinding], [review]).evidenceState,
      "human_reviewed",
    );
  });

  it("filters recording library by filename, call ID, and transcription status", () => {
    const call = makeCall();
    const items = [
      {
        recording: makeRecording({ id: "rec-1", original_filename: "fraud_otp.wav", transcription_status: "completed" }),
        call,
        alignedFindingsCount: 1,
        humanReviewed: false,
        evidenceState: "audio_aligned" as const,
      },
      {
        recording: makeRecording({ id: "rec-2", original_filename: "silent.mp3", transcription_status: "unavailable" }),
        call,
        alignedFindingsCount: 0,
        humanReviewed: false,
        evidenceState: "uploaded_only" as const,
      },
    ];

    assert.equal(filterAudioLibraryItems(items, "otp", "ALL").length, 1);
    assert.equal(filterAudioLibraryItems(items, "", "unavailable").length, 1);
    assert.equal(filterAudioLibraryItems(items, "ext-audio-1", "ALL").length, 2);
  });
});
