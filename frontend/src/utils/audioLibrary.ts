import type { AgentFinding, AudioRecording, Call, HumanReview } from "../types/safeflow";

export const SUPPORTED_AUDIO_EXTENSIONS = [
  ".wav",
  ".mp3",
  ".ogg",
  ".webm",
  ".m4a",
  ".flac",
] as const;

export const MAX_AUDIO_UPLOAD_BYTES = 25 * 1024 * 1024;

export interface AudioLibraryItem {
  recording: AudioRecording;
  call: Call;
  alignedFindingsCount: number;
  humanReviewed: boolean;
  evidenceState: "human_reviewed" | "audio_aligned" | "transcribed" | "uploaded_only";
}

export function validateAudioUploadFile(file: { name: string; size: number }): string | null {
  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
  if (!SUPPORTED_AUDIO_EXTENSIONS.includes(ext as (typeof SUPPORTED_AUDIO_EXTENSIONS)[number])) {
    return `Unsupported audio format (${ext || "unknown"}). Accepted formats: ${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}.`;
  }
  if (file.size <= 0) {
    return "Selected audio file is empty (0 bytes).";
  }
  if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
    return "Audio file exceeds the 25 MB upload limit.";
  }
  return null;
}

export function deriveRecordingEvidenceState(
  recording: AudioRecording,
  findings: Pick<AgentFinding, "evidence_refs_json">[],
  humanReviews: HumanReview[],
): {
  alignedFindingsCount: number;
  humanReviewed: boolean;
  evidenceState: AudioLibraryItem["evidenceState"];
} {
  const alignedFindingsCount = findings.filter((f) =>
    f.evidence_refs_json.some(
      (ev) =>
        ev.audio_verified === true &&
        ev.start_ms != null &&
        (!ev.audio_recording_id || ev.audio_recording_id === recording.id),
    ),
  ).length;
  const humanReviewed = humanReviews.length > 0;

  if (humanReviewed && alignedFindingsCount > 0) {
    return { alignedFindingsCount, humanReviewed, evidenceState: "human_reviewed" };
  }
  if (alignedFindingsCount > 0) {
    return { alignedFindingsCount, humanReviewed, evidenceState: "audio_aligned" };
  }
  if (recording.transcription_status === "completed") {
    return { alignedFindingsCount: 0, humanReviewed, evidenceState: "transcribed" };
  }
  return { alignedFindingsCount: 0, humanReviewed, evidenceState: "uploaded_only" };
}

export function filterAudioLibraryItems(
  items: AudioLibraryItem[],
  query: string,
  statusFilter: string,
): AudioLibraryItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (statusFilter !== "ALL" && item.recording.transcription_status !== statusFilter) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      item.recording.id.toLowerCase().includes(q) ||
      item.recording.original_filename.toLowerCase().includes(q) ||
      item.call.external_call_id.toLowerCase().includes(q) ||
      item.call.agent_name.toLowerCase().includes(q)
    );
  });
}
