import type {
  AgentFinding,
  EvidenceRef,
  HumanReview,
  TranscriptSegment,
} from "../types/safeflow";

export interface DetectionAudioProvenance {
  isAudioVerified: boolean;
  isTranscriptOnly: boolean;
  isHumanReviewed: boolean;
  audioRef: EvidenceRef | null;
}

export function formatAudioTimestamp(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) {
    return "—";
  }
  const totalTenths = Math.round(ms / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return `${mm}:${ss}.${tenths}`;
}

export function formatByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFindingAudioRef(finding: AgentFinding): EvidenceRef | null {
  for (const ref of finding.evidence_refs_json ?? []) {
    if (
      ref.audio_verified === true &&
      typeof ref.audio_recording_id === "string" &&
      ref.audio_recording_id.length > 0 &&
      typeof ref.start_ms === "number" &&
      typeof ref.end_ms === "number" &&
      ref.end_ms > ref.start_ms
    ) {
      return ref;
    }
  }
  return null;
}

export function classifyDetectionProvenance(
  finding: AgentFinding,
  humanReviews: HumanReview[],
): DetectionAudioProvenance {
  const audioRef = finding.verified ? getFindingAudioRef(finding) : null;
  const isAudioVerified = audioRef !== null;
  const isTranscriptOnly = Boolean(finding.verified) && !isAudioVerified;
  const isHumanReviewed = humanReviews.length > 0;
  return {
    isAudioVerified,
    isTranscriptOnly,
    isHumanReviewed,
    audioRef,
  };
}

export function computeSeekPreRollSeconds(startMs: number, preRollMs = 1500): number {
  if (!Number.isFinite(startMs) || startMs <= 0) {
    return 0;
  }
  return Math.max(0, (startMs - preRollMs) / 1000);
}

export function findActiveSegmentAtTime(
  segments: TranscriptSegment[],
  currentTimeMs: number,
): TranscriptSegment | null {
  for (const seg of segments) {
    if (currentTimeMs >= seg.start_ms && currentTimeMs <= seg.end_ms) {
      return seg;
    }
  }
  return null;
}

export function computeWaveformPeaksFromSamples(
  samples: Float32Array,
  bucketCount = 72,
): number[] {
  if (samples.length === 0 || bucketCount <= 0) {
    return [];
  }
  const count = Math.min(bucketCount, samples.length);
  const blockSize = Math.max(1, Math.floor(samples.length / count));
  const peaks: number[] = [];
  let maxPeak = 0;
  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = i === count - 1 ? samples.length : Math.min(samples.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(samples[j]);
      if (abs > peak) {
        peak = abs;
      }
    }
    peaks.push(peak);
    if (peak > maxPeak) {
      maxPeak = peak;
    }
  }
  if (maxPeak <= 0) {
    return peaks.map(() => 0.08);
  }
  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

