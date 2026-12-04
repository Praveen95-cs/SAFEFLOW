import {
  AlertTriangle,
  CheckCircle2,
  FileAudio,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiClient, ApiError } from "../api/client";
import type {
  AgentFinding,
  AudioRecording,
  HumanReview,
  InvariantCheckResult,
  SeverityLevel,
  TranscriptSegment,
} from "../types/safeflow";
import { formatDateTime } from "../utils/format";
import { formatAgentPlainName } from "../utils/humanize";
import {
  classifyDetectionProvenance,
  computeSeekPreRollSeconds,
  computeWaveformPeaksFromSamples,
  findActiveSegmentAtTime,
  formatAudioTimestamp,
  formatByteSize,
} from "../utils/voiceEvidence";
import { AudioDropzoneForm } from "./AudioDropzoneField";

interface VoiceEvidencePlayerProps {
  callId: string;
  recordings: AudioRecording[];
  segments: TranscriptSegment[];
  findings: AgentFinding[];
  humanReviews: HumanReview[];
  operatorId?: string;
  focusFindingId?: string | null;
  selectedRecordingId?: string | null;
  onSelectRecording?: (recordingId: string) => void;
  hideUploadPanel?: boolean;
  policyLabel?: string | null;
  invariants?: InvariantCheckResult[];
  busy?: boolean;
  hasTranscriptEvents?: boolean;
  onJumpToTranscriptEvent?: (eventId: string) => void;
  onOpenAuditTrail?: () => void;
  onUploadAudio: (
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) => Promise<void>;
  onTranscribeAudio: (audioId: string) => Promise<void>;
  onDeleteAudio: (audioId: string) => Promise<void>;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;

const SEVERITY_INTERVAL_COLOR: Record<SeverityLevel, string> = {
  critical: "bg-red-500/25 border-red-500",
  high: "bg-orange-500/25 border-orange-500",
  medium: "bg-amber-500/25 border-amber-500",
  low: "bg-slate-400/25 border-slate-500",
};

const SEVERITY_PIN_COLOR: Record<SeverityLevel, string> = {
  critical: "bg-red-600",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-slate-500",
};

function transcriptionStatusText(rec: AudioRecording): {
  tone: "ok" | "warn" | "error";
  label: string;
  detail: string;
} {
  switch (rec.transcription_status) {
    case "completed":
      return {
        tone: "ok",
        label: "Timestamped Transcript Ready",
        detail: `${rec.transcription_engine ?? "ASR"} ${rec.transcription_engine_version ?? ""} · Language: ${(rec.language ?? "en").toUpperCase()}${rec.language_probability !== null ? ` (${Math.round(rec.language_probability * 100)}%)` : ""}`,
      };
    case "no_speech":
      return {
        tone: "warn",
        label: "No Speech Detected",
        detail:
          rec.transcription_error ||
          "Recording contained silence or no recognizable speech. Zero timestamps fabricated.",
      };
    case "unsupported_language":
      return {
        tone: "warn",
        label: "Unsupported Language",
        detail:
          rec.transcription_error ||
          "Detected language is outside supported policy languages.",
      };
    case "unavailable":
      return {
        tone: "warn",
        label: "ASR Engine Unavailable",
        detail:
          rec.transcription_error ||
          "Original audio is preserved safely, but local ASR model weights are unavailable offline.",
      };
    case "failed":
      return {
        tone: "error",
        label: "Transcription Failed",
        detail:
          rec.transcription_error ||
          "Speech recognition failed. Original audio remains unmodified.",
      };
    default:
      return {
        tone: "warn",
        label: "Transcription Pending",
        detail: "Click Transcribe Recording to generate timestamped speech segments.",
      };
  }
}

export function VoiceEvidencePlayer({
  callId,
  recordings,
  segments,
  findings,
  humanReviews,
  operatorId = "ops-analyst",
  focusFindingId = null,
  selectedRecordingId: controlledRecordingId,
  onSelectRecording,
  hideUploadPanel = false,
  policyLabel = null,
  invariants = [],
  busy = false,
  hasTranscriptEvents = true,
  onJumpToTranscriptEvent,
  onOpenAuditTrail,
  onUploadAudio,
  onTranscribeAudio,
  onDeleteAudio,
}: VoiceEvidencePlayerProps) {
  const activeRecordings = useMemo(
    () => recordings.filter((r) => r.deleted_at === null),
    [recordings],
  );
  const [internalRecordingId, setInternalRecordingId] = useState<string | null>(
    activeRecordings[0]?.id ?? null,
  );
  const selectedRecordingId =
    controlledRecordingId !== undefined ? controlledRecordingId : internalRecordingId;
  const setSelectedRecordingId = useCallback(
    (id: string) => {
      if (onSelectRecording) {
        onSelectRecording(id);
      } else {
        setInternalRecordingId(id);
      }
    },
    [onSelectRecording],
  );
  const activeRecording =
    activeRecordings.find((r) => r.id === selectedRecordingId) ?? activeRecordings[0] ?? null;

  const recordingSegments = useMemo(
    () =>
      activeRecording
        ? segments.filter((s) => s.audio_recording_id === activeRecording.id)
        : [],
    [segments, activeRecording],
  );

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [loadedDurationSec, setLoadedDurationSec] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(focusFindingId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [hoverTimeMs, setHoverTimeMs] = useState<number | null>(null);
  const [hoverLeftPct, setHoverLeftPct] = useState<number>(0);

  // Upload form state
  const [showUploadForm, setShowUploadForm] = useState(activeRecordings.length === 0);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  useEffect(() => {
    setShowUploadForm(!hideUploadPanel && activeRecordings.length === 0);
    if (activeRecordings.length > 0 && !activeRecordings.some((r) => r.id === selectedRecordingId)) {
      setSelectedRecordingId(activeRecordings[0].id);
    }
  }, [activeRecordings, selectedRecordingId, setSelectedRecordingId, hideUploadPanel]);

  useEffect(() => {
    if (focusFindingId) {
      setSelectedFindingId(focusFindingId);
    }
  }, [focusFindingId]);

  // Fetch authenticated audio binary & decode real PCM peaks when recording changes
  useEffect(() => {
    if (!activeRecording) {
      setAudioObjectUrl(null);
      setWaveformPeaks([]);
      setCurrentTimeSec(0);
      setLoadedDurationSec(0);
      setIsPlaying(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    async function loadAuthorizedStream(rec: AudioRecording) {
      setLoadingStream(true);
      setStreamError(null);
      setIsPlaying(false);
      setCurrentTimeSec(0);
      try {
        const { buffer, contentType } = await apiClient.fetchAuthorizedAudioArrayBuffer(
          callId,
          rec.id,
          operatorId,
        );
        if (cancelled) {
          return;
        }
        const blob = new Blob([buffer], { type: contentType });
        createdUrl = URL.createObjectURL(blob);
        setAudioObjectUrl(createdUrl);

        // Extract genuine PCM amplitude peaks via Web Audio API when browser supports codec
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          try {
            const ctx = new AudioCtx();
            const decoded = await ctx.decodeAudioData(buffer.slice(0));
            if (!cancelled) {
              setWaveformPeaks(computeWaveformPeaksFromSamples(decoded.getChannelData(0), 72));
              if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
                setLoadedDurationSec(decoded.duration);
              }
            }
            void ctx.close();
          } catch {
            if (!cancelled) {
              setWaveformPeaks([]);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setStreamError(
            err instanceof ApiError
              ? err.message
              : "Failed to authorize and stream original recording.",
          );
          setAudioObjectUrl(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingStream(false);
        }
      }
    }

    void loadAuthorizedStream(activeRecording);

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [callId, activeRecording?.id, operatorId]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioObjectUrl]);

  const effectiveDurationMs = useMemo(() => {
    if (loadedDurationSec > 0) {
      return Math.round(loadedDurationSec * 1000);
    }
    if (activeRecording?.duration_ms && activeRecording.duration_ms > 0) {
      return activeRecording.duration_ms;
    }
    const maxSegEnd = recordingSegments.reduce((acc, s) => Math.max(acc, s.end_ms), 0);
    return maxSegEnd;
  }, [loadedDurationSec, activeRecording, recordingSegments]);

  const currentTimeMs = Math.round(currentTimeSec * 1000);
  const activeSegment = useMemo(
    () => findActiveSegmentAtTime(recordingSegments, currentTimeMs),
    [recordingSegments, currentTimeMs],
  );

  const findingItems = useMemo(() => {
    return findings.map((f) => ({
      finding: f,
      provenance: classifyDetectionProvenance(f, humanReviews),
    }));
  }, [findings, humanReviews]);

  const audioVerifiedItems = useMemo(
    () =>
      findingItems.filter(
        (item) =>
          item.provenance.isAudioVerified &&
          (!activeRecording ||
            item.provenance.audioRef?.audio_recording_id === activeRecording.id),
      ),
    [findingItems, activeRecording],
  );

  const seekAndPlaySeconds = useCallback(async (seconds: number, autoPlay = true) => {
    const el = audioRef.current;
    if (!el) {
      return;
    }
    const clamped = Math.max(0, seconds);
    el.currentTime = clamped;
    setCurrentTimeSec(clamped);
    if (autoPlay) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        // Browser autoplay restriction: user can click Play with pre-positioned head.
        setIsPlaying(false);
      }
    }
  }, []);

  const handleSelectDetection = useCallback(
    (findingId: string, startMs: number) => {
      setSelectedFindingId(findingId);
      const seekSec = computeSeekPreRollSeconds(startMs, 1500);
      void seekAndPlaySeconds(seekSec, true);
    },
    [seekAndPlaySeconds],
  );

  // Auto-seek when navigated from Overview "Play Evidence" once audio buffer loads
  const autoFocusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusFindingId || !audioObjectUrl || autoFocusedRef.current === focusFindingId) {
      return;
    }
    const match = audioVerifiedItems.find((item) => item.finding.id === focusFindingId);
    if (match?.provenance.audioRef?.start_ms !== undefined && match.provenance.audioRef.start_ms !== null) {
      autoFocusedRef.current = focusFindingId;
      handleSelectDetection(focusFindingId, match.provenance.audioRef.start_ms);
    }
  }, [focusFindingId, audioObjectUrl, audioVerifiedItems, handleSelectDetection]);

  async function handleTogglePlay() {
    const el = audioRef.current;
    if (!el || !audioObjectUrl) {
      return;
    }
    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }

  function handleTimelineClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!timelineRef.current || effectiveDurationMs <= 0) {
      return;
    }
    const rect = timelineRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(rect.width, 1)));
    const targetSec = (ratio * effectiveDurationMs) / 1000;
    void seekAndPlaySeconds(targetSec, false);
  }

  async function handleDropzoneUpload(
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) {
    setUploadErr(null);
    setUploadSuccess(null);
    try {
      await onUploadAudio(file, options);
      setUploadSuccess(`Uploaded "${file.name}" securely into private storage.`);
      setShowUploadForm(false);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "Audio upload failed.");
      throw err;
    }
  }

  const selectedFocusItem =
    audioVerifiedItems.find((item) => item.finding.id === selectedFindingId) ?? null;

  const statusMeta = activeRecording ? transcriptionStatusText(activeRecording) : null;

  return (
    <div className="space-y-4">
      {/* Header + Recording Switcher / Actions */}
      <div className="sf-panel space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Volume2 className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="sf-section-title">
                Uploaded Voice Evidence &amp; Synchronized Detections
              </h2>
              {activeRecording && (
                <span className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Original Recording (Unmodified)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Synchronized playback from private authenticated storage for uploaded recordings (no
              live telephony capture). Recordings are never exposed publicly and are excluded from model
              training.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRecordings.length > 1 && (
              <select
                aria-label="Select call recording"
                value={activeRecording?.id ?? ""}
                onChange={(e) => setSelectedRecordingId(e.target.value)}
                className="sf-input w-auto font-mono text-xs"
              >
                {activeRecordings.map((r, idx) => (
                  <option key={r.id} value={r.id}>
                    #{idx + 1} · {r.original_filename} ({formatAudioTimestamp(r.duration_ms)})
                  </option>
                ))}
              </select>
            )}

            {!hideUploadPanel && (
              <button
                type="button"
                onClick={() => setShowUploadForm((v) => !v)}
                className="sf-btn-secondary"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {showUploadForm ? "Hide Upload" : "Upload Audio"}
              </button>
            )}

            {activeRecording && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onTranscribeAudio(activeRecording.id)}
                className="sf-btn-primary"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
                {activeRecording.transcription_status === "completed"
                  ? "Re-Transcribe"
                  : "Transcribe Audio"}
              </button>
            )}
          </div>
        </div>

        {/* Upload Form */}
        {!hideUploadPanel && showUploadForm && (
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <AudioDropzoneForm
              compact
              busy={busy}
              hasTargetCall={Boolean(callId)}
              targetCallHasEvents={hasTranscriptEvents}
              uploadProgress={null}
              submitError={uploadErr}
              submitSuccess={uploadSuccess}
              onSubmitFile={handleDropzoneUpload}
              onClearStatus={() => {
                setUploadErr(null);
                setUploadSuccess(null);
              }}
            />
          </div>
        )}

        {/* Active Recording Metadata + Deletion */}
        {!activeRecording ? (
          <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/50 p-5 text-center text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
            <FileAudio className="mx-auto mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              No original audio recording uploaded for this call
            </div>
            <p className="mt-1">
              SAFEFLOW does not fabricate audio or timestamps from text transcripts. Upload an
              original call recording above to synchronize detections with audio evidence.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Integrity & Privacy Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300">
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {activeRecording.original_filename}
                </span>
                <span>{formatByteSize(activeRecording.byte_size)}</span>
                {activeRecording.sample_rate_hz && (
                  <span>{(activeRecording.sample_rate_hz / 1000).toFixed(1)} kHz</span>
                )}
                <span className="font-mono" title={`SHA-256: ${activeRecording.sha256_checksum}`}>
                  sha256:{activeRecording.sha256_checksum.slice(0, 12)}
                </span>
                <span>Retain until: {formatDateTime(activeRecording.retention_until)}</span>
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                  {activeRecording.training_authorized ? "Training Authorized" : "No Model Training"}
                </span>
              </div>

              <div>
                {confirmDelete ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                      Delete bytes &amp; clear timestamps?
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmDelete(false);
                        void onDeleteAudio(activeRecording.id);
                      }}
                      className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:text-red-700 dark:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Delete Recording
                  </button>
                )}
              </div>
            </div>

            {/* ASR Status Notice */}
            {statusMeta && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                  statusMeta.tone === "ok"
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                    : statusMeta.tone === "warn"
                      ? "border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                      : "border-red-200 bg-red-50/70 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
                }`}
              >
                <div className="flex items-center gap-2">
                  {statusMeta.tone === "ok" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span className="font-semibold">{statusMeta.label}:</span>
                  <span>{statusMeta.detail}</span>
                </div>
                <span className="font-mono text-[11px]">
                  {recordingSegments.length} timestamped segment(s)
                </span>
              </div>
            )}

            {/* Authenticated <audio> Element + Custom Interactive Player */}
            <audio
              ref={audioRef}
              src={audioObjectUrl ?? undefined}
              onTimeUpdate={() => {
                if (audioRef.current) {
                  setCurrentTimeSec(audioRef.current.currentTime);
                }
              }}
              onLoadedMetadata={() => {
                if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
                  setLoadedDurationSec(audioRef.current.duration);
                }
              }}
              onEnded={() => setIsPlaying(false)}
              onPause={() => setIsPlaying(false)}
              onPlay={() => setIsPlaying(true)}
            />

            {streamError ? (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                {streamError}
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
                {/* Transport Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loadingStream || !audioObjectUrl}
                      onClick={() => void handleTogglePlay()}
                      aria-label={isPlaying ? "Pause recording" : "Play recording"}
                      className="sf-btn-primary"
                    >
                      {isPlaying ? (
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {loadingStream ? "Authorizing..." : isPlaying ? "Pause" : "Play"}
                    </button>

                    <button
                      type="button"
                      disabled={!audioObjectUrl}
                      onClick={() => void seekAndPlaySeconds(Math.max(0, currentTimeSec - 5), false)}
                      title="Rewind 5 seconds"
                      className="sf-btn-secondary"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      -5s
                    </button>

                    <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-100">
                      {formatAudioTimestamp(currentTimeMs)} /{" "}
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatAudioTimestamp(effectiveDurationMs)}
                      </span>
                    </span>
                  </div>

                  {/* Playback Speed Controls */}
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Playback speed">
                    <span className="mr-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Speed
                    </span>
                    {SPEED_OPTIONS.map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackRate(spd)}
                        aria-pressed={playbackRate === spd}
                        className={`sf-touch-target min-h-[34px] rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                          playbackRate === spd
                            ? "bg-blue-600 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Waveform / Interactive Scrubbing Timeline + Detection Intervals */}
                <div
                  ref={timelineRef}
                  role="slider"
                  tabIndex={0}
                  aria-label="Audio playback timeline and detection markers"
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, effectiveDurationMs)}
                  aria-valuenow={currentTimeMs}
                  aria-valuetext={`${formatAudioTimestamp(currentTimeMs)} of ${formatAudioTimestamp(effectiveDurationMs)}`}
                  onClick={handleTimelineClick}
                  onMouseMove={(e) => {
                    if (!timelineRef.current || effectiveDurationMs <= 0) {
                      return;
                    }
                    const rect = timelineRef.current.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    setHoverLeftPct(pct * 100);
                    setHoverTimeMs(Math.round(pct * effectiveDurationMs));
                  }}
                  onMouseLeave={() => setHoverTimeMs(null)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight") {
                      e.preventDefault();
                      void seekAndPlaySeconds(currentTimeSec + 2, false);
                    } else if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      void seekAndPlaySeconds(Math.max(0, currentTimeSec - 2), false);
                    }
                  }}
                  className="relative h-20 cursor-pointer overflow-hidden rounded-md border border-slate-200 bg-white px-1 dark:border-slate-700 dark:bg-slate-900"
                >
                  {/* Highlighted Suspicious Speech Intervals */}
                  {effectiveDurationMs > 0 &&
                    audioVerifiedItems.map(({ finding, provenance }) => {
                      const ref = provenance.audioRef;
                      if (!ref || ref.start_ms == null || ref.end_ms == null) {
                        return null;
                      }
                      const leftPct = Math.min(100, (ref.start_ms / effectiveDurationMs) * 100);
                      const widthPct = Math.max(
                        1.5,
                        Math.min(100 - leftPct, ((ref.end_ms - ref.start_ms) / effectiveDurationMs) * 100),
                      );
                      return (
                        <div
                          key={`interval-${finding.id}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute inset-y-0 border-x ${SEVERITY_INTERVAL_COLOR[finding.severity]}`}
                          title={`${finding.category}: ${formatAudioTimestamp(ref.start_ms)} – ${formatAudioTimestamp(ref.end_ms)}`}
                        />
                      );
                    })}

                  {/* Subtle Waveform Horizontal Reference Baseline */}
                  <div
                    className="pointer-events-none absolute inset-x-1 top-1/2 z-0 h-px -translate-y-1/2 bg-slate-200 dark:bg-slate-800"
                    aria-hidden="true"
                  />

                  {/* Real Decoded PCM Waveform Bars (or uniform timeline baseline if unavailable) */}
                  <div className="relative z-10 flex h-full items-center gap-[2px]">
                    {(waveformPeaks.length > 0 ? waveformPeaks : Array.from({ length: 72 }, () => 0.25)).map(
                      (peak, idx, arr) => {
                        const pct = ((idx + 0.5) / arr.length) * 100;
                        const played =
                          effectiveDurationMs > 0 &&
                          pct <= (currentTimeMs / effectiveDurationMs) * 100;
                        return (
                          <div
                            key={idx}
                            style={{ height: `${Math.round(peak * 78)}%` }}
                            className={`flex-1 rounded-full transition-colors ${
                              played
                                ? "bg-blue-600 dark:bg-blue-400"
                                : "bg-slate-300 dark:bg-slate-700"
                            }`}
                          />
                        );
                      },
                    )}
                  </div>

                  {/* Clickable Detection Marker Pins (Expanded Accessible Hit Area) */}
                  {effectiveDurationMs > 0 &&
                    audioVerifiedItems.map(({ finding, provenance }) => {
                      const ref = provenance.audioRef;
                      if (!ref || ref.start_ms == null) {
                        return null;
                      }
                      const leftPct = Math.min(97, Math.max(3, (ref.start_ms / effectiveDurationMs) * 100));
                      return (
                        <button
                          key={`pin-${finding.id}`}
                          type="button"
                          style={{ left: `${leftPct}%` }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectDetection(finding.id, ref.start_ms!);
                          }}
                          title={`Jump to detection: ${finding.title} (${formatAudioTimestamp(ref.start_ms)})`}
                          className="group absolute top-0 z-20 flex h-8 w-7 -translate-x-1/2 items-start justify-center focus:outline-none"
                          aria-label={`Play detection at ${formatAudioTimestamp(ref.start_ms)}`}
                        >
                          <span
                            className={`h-3.5 w-3 rounded-b-sm shadow transition-transform group-hover:scale-110 ${SEVERITY_PIN_COLOR[finding.severity]}`}
                          />
                        </button>
                      );
                    })}

                  {/* Hover Scrub Readout */}
                  {hoverTimeMs !== null && (
                    <div
                      style={{ left: `${Math.min(92, Math.max(8, hoverLeftPct))}%` }}
                      className="pointer-events-none absolute bottom-1 z-30 -translate-x-1/2 rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white tabular-nums dark:bg-slate-100 dark:text-slate-900"
                    >
                      {formatAudioTimestamp(hoverTimeMs)}
                    </div>
                  )}

                  {/* Playhead Cursor */}
                  {effectiveDurationMs > 0 && (
                    <div
                      style={{
                        left: `${Math.min(100, (currentTimeMs / effectiveDurationMs) * 100)}%`,
                      }}
                      className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-blue-700 dark:bg-blue-300"
                    />
                  )}
                </div>

                {/* Focused Detection Readout */}
                {selectedFocusItem && selectedFocusItem.provenance.audioRef && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-200 bg-red-50/70 px-3 py-2 text-xs dark:border-red-900 dark:bg-red-950/40">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-red-700 uppercase dark:text-red-300">
                          {selectedFocusItem.finding.severity}
                        </span>
                        <span className="font-semibold text-slate-900 capitalize dark:text-white">
                          {selectedFocusItem.finding.category.replace(/_/g, " ")}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {formatAudioTimestamp(selectedFocusItem.provenance.audioRef.start_ms)} –{" "}
                          {formatAudioTimestamp(selectedFocusItem.provenance.audioRef.end_ms)} (
                          {selectedFocusItem.provenance.audioRef.timestamp_precision ?? "segment"}{" "}
                          precision)
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-700 dark:text-slate-300">
                        Quote: &ldquo;{selectedFocusItem.provenance.audioRef.quote}&rdquo;
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Split: Provenance-Tagged Detections + Synchronized Transcript */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Timestamped Findings & Provenance */}
        <section
          aria-label="Audio-grounded safety detections"
          className="rounded-lg border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Detections &amp; Evidence Provenance ({findingItems.length})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Distinguishes audio-backed timestamps from text-only and human-reviewed findings.
              </p>
            </div>
            {onOpenAuditTrail && (
              <button
                type="button"
                onClick={onOpenAuditTrail}
                className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                View Audit Trail
              </button>
            )}
          </div>

          {findingItems.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No safety detections recorded on this call yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {findingItems.map(({ finding, provenance }) => {
                const audioRef = provenance.audioRef;
                const isSelected = selectedFindingId === finding.id;
                return (
                  <div
                    key={finding.id}
                    className={`space-y-2 p-3.5 text-xs ${
                      isSelected ? "bg-blue-50/50 dark:bg-blue-950/30" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 uppercase dark:border-red-800 dark:bg-red-950/60 dark:text-red-300">
                          {finding.severity}
                        </span>
                        <span className="font-semibold text-slate-900 capitalize dark:text-white">
                          {finding.category.replace(/_/g, " ")}
                        </span>
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {formatAgentPlainName(finding.source_agent)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {provenance.isAudioVerified ? (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Audio-Verified
                          </span>
                        ) : provenance.isTranscriptOnly ? (
                          <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            Transcript-Only
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Unverified Evidence
                          </span>
                        )}
                        {provenance.isHumanReviewed && (
                          <span className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                            Human-Reviewed
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-start gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                      <span>{finding.title}</span>
                    </div>

                    {finding.evidence_refs_json[0]?.quote && (
                      <div className="sf-subpanel px-2.5 py-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                        Quote: &ldquo;{finding.evidence_refs_json[0].quote}&rdquo;
                      </div>
                    )}

                    {(policyLabel || invariants.some((inv) => !inv.passed)) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {policyLabel && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            Policy: {policyLabel}
                          </span>
                        )}
                        {invariants
                          .filter((inv) => !inv.passed)
                          .map((inv) => (
                            <span
                              key={inv.invariant_id}
                              className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                            >
                              {inv.invariant_id}
                            </span>
                          ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {audioRef && audioRef.start_ms !== null && audioRef.start_ms !== undefined ? (
                        <button
                          type="button"
                          disabled={!audioObjectUrl}
                          onClick={() => handleSelectDetection(finding.id, audioRef.start_ms!)}
                          className="sf-btn-primary min-h-[34px] px-2.5 py-1"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Play Detection ({formatAudioTimestamp(audioRef.start_ms)} –{" "}
                          {formatAudioTimestamp(audioRef.end_ms)}) ·{" "}
                          {audioRef.timestamp_precision ?? "segment"}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          No validated playback timestamp available for this detection.
                        </span>
                      )}

                      {finding.evidence_refs_json[0]?.event_id && onJumpToTranscriptEvent && (
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToTranscriptEvent(finding.evidence_refs_json[0].event_id)
                          }
                          className="sf-btn-secondary min-h-[34px] px-2.5 py-1"
                        >
                          Turn #{finding.evidence_refs_json[0].seq}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Synchronized Timestamped Transcript */}
        <section
          aria-label="Synchronized audio transcript"
          className="rounded-lg border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Synchronized Audio Transcript ({recordingSegments.length})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any timestamped segment to seek playback cleanly.
              </p>
            </div>
          </div>

          {recordingSegments.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No timestamped speech segments available for the selected recording.
            </div>
          ) : (
            <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {recordingSegments.map((seg) => {
                const isActiveNow = activeSegment?.id === seg.id;
                const isDetectionHighlighted =
                  selectedFocusItem?.provenance.audioRef?.segment_id === seg.id;
                return (
                  <div
                    key={seg.id}
                    className={`w-full px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      isActiveNow
                        ? "border-l-2 border-blue-600 bg-blue-50/70 dark:bg-blue-950/40"
                        : isDetectionHighlighted
                          ? "border-l-2 border-red-500 bg-red-50/40 dark:bg-red-950/30"
                          : "border-l-2 border-transparent"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void seekAndPlaySeconds(seg.start_ms / 1000, true)}
                          className="font-mono font-semibold text-blue-700 tabular-nums hover:underline dark:text-blue-400"
                        >
                          {formatAudioTimestamp(seg.start_ms)} → {formatAudioTimestamp(seg.end_ms)}
                        </button>
                        {seg.speaker && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 capitalize dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {seg.speaker}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {seg.timestamp_precision} precision
                        {seg.confidence !== null ? ` · ${Math.round(seg.confidence * 100)}%` : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                      {seg.text}
                    </p>
                    {seg.words_json && seg.words_json.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1" aria-label="Word-level timestamps">
                        {seg.words_json.slice(0, 40).map((w, wIdx) => (
                          <button
                            key={`${seg.id}-w-${wIdx}`}
                            type="button"
                            onClick={() => void seekAndPlaySeconds(w.start_ms / 1000, true)}
                            title={`${w.word} (${formatAudioTimestamp(w.start_ms)} – ${formatAudioTimestamp(w.end_ms)})${w.confidence !== null ? ` · ${Math.round(w.confidence * 100)}%` : ""}`}
                            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/50"
                          >
                            {w.word}{" "}
                            <span className="text-slate-400 tabular-nums">
                              {formatAudioTimestamp(w.start_ms)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

