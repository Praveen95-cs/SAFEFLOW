import {
  ArrowRight,
  AudioLines,
  CheckCircle2,
  Clock,
  FileAudio,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiClient, ApiError } from "../api/client";
import { AudioDropzoneForm } from "../components/AudioDropzoneField";
import { DecisionBadge } from "../components/DecisionBadge";
import { ConfirmActionBox, CreateCallForm, FormField } from "../components/FormPrimitives";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { VoiceEvidencePlayer } from "../components/VoiceEvidencePlayer";
import type {
  AnalyticsOverview,
  AudioRecording,
  Call,
  CallCreatePayload,
  CallReport,
  GlobalFindingItem,
  HumanReview,
  Policy,
} from "../types/safeflow";
import {
  type AudioLibraryItem,
  deriveRecordingEvidenceState,
  filterAudioLibraryItems,
} from "../utils/audioLibrary";
import { formatDateTime } from "../utils/format";
import { formatAudioTimestamp } from "../utils/voiceEvidence";

interface AudioRecognitionPageProps {
  calls: Call[];
  policies: Policy[];
  overview: AnalyticsOverview | null;
  globalFindings: GlobalFindingItem[];
  selectedCallId: string | null;
  selectedReport: CallReport | null;
  loadingCalls: boolean;
  loadingReport: boolean;
  error: string | null;
  busy: boolean;
  operatorId: string;
  onSelectCall: (callId: string) => void;
  onInspectCall: (callId: string) => void;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onUploadAudioWithProgress: (
    callId: string,
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
    onProgress: (pct: number) => void,
  ) => Promise<void>;
  onTranscribeAudio: (callId: string, audioId: string) => Promise<void>;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onDeleteAudio: (callId: string, audioId: string) => Promise<void>;
  onRefreshCalls: () => void;
}

const TRANSCRIPTION_FILTER_OPTIONS = [
  { key: "ALL", label: "All Statuses" },
  { key: "completed", label: "Transcribed" },
  { key: "pending", label: "Pending" },
  { key: "no_speech", label: "No Speech" },
  { key: "failed", label: "Failed" },
  { key: "unavailable", label: "ASR Unavailable" },
] as const;

function transcriptionBadgeStyle(status: string): string {
  switch (status) {
    case "completed":
      return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "failed":
      return "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300";
    default:
      return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300";
  }
}

function evidenceBadgeMeta(state: AudioLibraryItem["evidenceState"]): {
  label: string;
  style: string;
} {
  switch (state) {
    case "human_reviewed":
      return {
        label: "Human-Reviewed",
        style:
          "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
      };
    case "audio_aligned":
      return {
        label: "Evidence Aligned",
        style:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
      };
    case "transcribed":
      return {
        label: "Transcript Ready",
        style:
          "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
      };
    default:
      return {
        label: "Uploaded",
        style:
          "border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400",
      };
  }
}

export function AudioRecognitionPage({
  calls,
  policies,
  overview,
  globalFindings,
  selectedCallId,
  selectedReport,
  loadingCalls,
  loadingReport,
  error,
  busy,
  operatorId,
  onSelectCall,
  onInspectCall,
  onCreateCall,
  onUploadAudioWithProgress,
  onTranscribeAudio,
  onAnalyzeCall,
  onDeleteAudio,
  onRefreshCalls,
}: AudioRecognitionPageProps) {
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const [libraryItems, setLibraryItems] = useState<AudioLibraryItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [activeRecordingId, setActiveRecordingId] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Upload workflow state
  const [uploadCallId, setUploadCallId] = useState<string>(selectedCallId ?? calls[0]?.id ?? "");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [creatingCall, setCreatingCall] = useState(false);

  useEffect(() => {
    if (selectedCallId) {
      setUploadCallId(selectedCallId);
    } else if (calls[0]?.id && !uploadCallId) {
      setUploadCallId(calls[0].id);
    }
  }, [selectedCallId, calls, uploadCallId]);

  const loadAudioLibrary = useCallback(async () => {
    if (calls.length === 0) {
      setLibraryItems([]);
      return;
    }
    setLoadingLibrary(true);
    setLibraryError(null);
    try {
      const results = await Promise.all(
        calls.map(async (c) => {
          const recs: AudioRecording[] = await apiClient.listCallAudio(c.id);
          return { call: c, recs };
        }),
      );

      const findingsByCall = new Map<string, GlobalFindingItem[]>();
      for (const f of globalFindings) {
        const list = findingsByCall.get(f.call_id) ?? [];
        list.push(f);
        findingsByCall.set(f.call_id, list);
      }

      const items: AudioLibraryItem[] = [];
      for (const { call, recs } of results) {
        const cFindings = findingsByCall.get(call.id) ?? [];
        const cReviews: HumanReview[] =
          selectedReport?.call.id === call.id ? selectedReport.human_reviews : [];
        for (const recording of recs) {
          if (recording.deleted_at !== null) {
            continue;
          }
          const derived = deriveRecordingEvidenceState(recording, cFindings, cReviews);
          items.push({ recording, call, ...derived });
        }
      }

      items.sort((a, b) => b.recording.created_at.localeCompare(a.recording.created_at));
      setLibraryItems(items);
    } catch (err) {
      setLibraryError(
        err instanceof ApiError
          ? err.message
          : "Unable to scan call audio recordings from backend.",
      );
    } finally {
      setLoadingLibrary(false);
    }
  }, [calls, globalFindings, selectedReport?.call.id, selectedReport?.human_reviews]);

  useEffect(() => {
    void loadAudioLibrary();
  }, [loadAudioLibrary]);

  const filteredLibrary = useMemo(
    () => filterAudioLibraryItems(libraryItems, searchQuery, statusFilter),
    [libraryItems, searchQuery, statusFilter],
  );

  const asrProviderStatus = useMemo(() => {
    const activeRec =
      selectedReport?.audio_recordings?.find(
        (r) => r.id === activeRecordingId && r.deleted_at === null,
      ) ??
      libraryItems[0]?.recording ??
      null;
    if (!activeRec) {
      return {
        label: "On-Demand Local ASR",
        detail: "Speech recognition runs locally when audio is uploaded.",
        tone: "neutral" as const,
      };
    }
    if (activeRec.transcription_status === "completed") {
      return {
        label: `${activeRec.transcription_engine ?? "Local ASR"} ${activeRec.transcription_engine_version ?? ""}`.trim(),
        detail: "Offline speech recognition active",
        tone: "ok" as const,
      };
    }
    if (activeRec.transcription_status === "unavailable") {
      return {
        label: "ASR Engine Unavailable",
        detail: activeRec.transcription_error || "Audio saved; timestamps unavailable",
        tone: "warn" as const,
      };
    }
    if (activeRec.transcription_status === "failed") {
      return {
        label: "Last ASR Run Failed",
        detail: activeRec.transcription_error || "Retry transcription in the workspace below",
        tone: "error" as const,
      };
    }
    return {
      label: `ASR Status: ${activeRec.transcription_status}`,
      detail: activeRec.transcription_engine || "Local speech recognition configured",
      tone: "neutral" as const,
    };
  }, [selectedReport, activeRecordingId, libraryItems]);

  async function handleUploadFile(
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) {
    setUploadError(null);
    setUploadSuccess(null);
    setUploadProgress(0);
    try {
      await onUploadAudioWithProgress(
        uploadCallId,
        file,
        options,
        (pct) => setUploadProgress(pct),
      );
      setUploadSuccess(
        `Saved "${file.name}" privately. Review transcript and run 5-agent safety checks below.`,
      );
      onSelectCall(uploadCallId);
      await loadAudioLibrary();
      workspaceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Audio upload failed.");
      throw err;
    } finally {
      setUploadProgress(null);
    }
  }

  if (loadingCalls && calls.length === 0) {
    return <LoadingState label="Loading SAFEFLOW audio workspace..." />;
  }
  if (error && calls.length === 0) {
    return <ErrorState message={error} onRetry={onRefreshCalls} />;
  }

  const activeCallRecordings = (selectedReport?.audio_recordings ?? []).filter(
    (r) => r.deleted_at === null,
  );
  const currentRec =
    activeCallRecordings.find((r) => r.id === activeRecordingId) ?? activeCallRecordings[0] ?? null;

  const hasAudioUploaded = activeCallRecordings.length > 0;
  const hasTranscriptionCompleted = Boolean(
    currentRec && currentRec.transcription_status === "completed",
  );
  const alignedFindingsCount = (selectedReport?.findings ?? []).filter((f) =>
    f.evidence_refs_json.some((ev) => ev.audio_verified && ev.start_ms != null),
  ).length;
  const latestDecision =
    selectedReport?.latest_decision ?? selectedReport?.safety_decisions[0] ?? null;
  const hasPostCallAnalysis = Boolean(
    selectedReport?.safety_decisions.some((d) => d.stage === "post_call"),
  );
  const targetCallHasEvents =
    selectedReport?.call.id === uploadCallId && selectedReport.events.length > 0;

  const policyLabel =
    latestDecision?.policy_name && latestDecision.policy_version
      ? `${latestDecision.policy_name} v${latestDecision.policy_version}`
      : selectedReport?.policy
        ? `${selectedReport.policy.name} v${selectedReport.policy.version}`
        : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <AudioLines className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h1 className="sf-page-title">Audio Recognition</h1>
          </div>
          <p className="sf-page-subtitle">
            Upload a call recording, transcribe speech with timestamps, and run 5-agent safety checks.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loadingLibrary}
            onClick={() => void loadAudioLibrary()}
            className="sf-btn-secondary"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingLibrary ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh Library
          </button>
          {selectedReport && (
            <button
              type="button"
              onClick={() => onInspectCall(selectedReport.call.id)}
              className="sf-btn-secondary"
            >
              Open Full Call Report
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Telemetry Summary Strip */}
      <section
        aria-label="Audio recognition readiness and storage status"
        className="sf-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <FileAudio className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            Recordings:{" "}
            <strong className="font-mono tabular-nums">
              {loadingLibrary ? "Scanning..." : libraryItems.length}
            </strong>
            {overview?.voice_evidence && (
              <span className="text-slate-500 dark:text-slate-400">
                ({overview.voice_evidence.audio_verified_detections} audio-verified findings)
              </span>
            )}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-medium ${
              asrProviderStatus.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                : asrProviderStatus.tone === "warn"
                  ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : asrProviderStatus.tone === "error"
                    ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                    : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            {asrProviderStatus.label}
          </span>
        </div>

        <span className="text-slate-500 dark:text-slate-400">{asrProviderStatus.detail}</span>
      </section>

      {/* Distinct Upload / Transcription / Analysis Stage Bar */}
      <section aria-label="Audio verification pipeline status" className="sf-panel p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="sf-section-title text-sm">
            Audio Workflow Status{selectedReport ? ` — ${selectedReport.call.external_call_id}` : ""}
          </h2>
          {selectedReport && (
            <DecisionBadge decision={selectedReport.call.current_decision} />
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              step: "1. Audio Uploaded",
              done: hasAudioUploaded,
              detail: hasAudioUploaded
                ? `${activeCallRecordings.length} unmodified file(s) stored`
                : "Select a call and upload a recording",
            },
            {
              step: "2. Speech Transcribed",
              done: hasTranscriptionCompleted,
              detail: currentRec
                ? `Status: ${currentRec.transcription_status}`
                : "Awaiting audio upload",
            },
            {
              step: "3. Five-Agent Analysis",
              done: hasPostCallAnalysis,
              detail: hasPostCallAnalysis
                ? `Verdict: ${selectedReport?.call.current_decision ?? "Complete"}`
                : "Ready to evaluate transcript",
            },
            {
              step: "4. Audio Evidence Aligned",
              done: alignedFindingsCount > 0,
              detail:
                alignedFindingsCount > 0
                  ? `${alignedFindingsCount} finding(s) linked to timestamps`
                  : "Timestamps link when findings match",
            },
          ].map((stage) => (
            <div
              key={stage.step}
              className={`rounded-md border p-2.5 text-xs ${
                stage.done
                  ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/30"
                  : "border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/40"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 font-semibold text-slate-900 dark:text-white">
                <span>{stage.step}</span>
                {stage.done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                )}
              </div>
              <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                {stage.detail}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Workspace: Upload Form (Left) + Recording Library (Right) */}
      <div className="grid gap-5 lg:grid-cols-12">
        <section
          aria-label="Audio upload workspace"
          className="sf-panel space-y-4 p-4 lg:col-span-5"
        >
          <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="sf-section-title">Upload Recording</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Uploaded recordings are stored privately by SHA-256 and never sent for external training.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Step 1: Choose Target Call Session
              </span>
              <button
                type="button"
                onClick={() => setCreatingCall((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {creatingCall ? "Select Existing Call" : "New Call Session"}
              </button>
            </div>

            {creatingCall ? (
              <div className="sf-subpanel p-3.5">
                <CreateCallForm
                  title="Create Audio Call Session"
                  policies={policies}
                  busy={busy}
                  defaultExternalIdPrefix="audio"
                  defaultAgentName="voice-evidence-session"
                  submitLabel="Create & Select Call"
                  onCreateCall={onCreateCall}
                  onCancel={() => setCreatingCall(false)}
                />
              </div>
            ) : (
              <FormField
                id="audio-target-call"
                label="Monitored Call"
                required
                hint="Select which call record receives this uploaded voice file."
              >
                <select
                  id="audio-target-call"
                  value={uploadCallId}
                  onChange={(e) => {
                    setUploadCallId(e.target.value);
                    if (e.target.value) {
                      onSelectCall(e.target.value);
                    }
                  }}
                  aria-describedby="audio-target-call-hint"
                  className="sf-input font-mono text-xs"
                >
                  {calls.length === 0 ? (
                    <option value="">No calls yet — click &ldquo;New Call Session&rdquo; above</option>
                  ) : (
                    calls.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.external_call_id} ({c.agent_name})
                      </option>
                    ))
                  )}
                </select>
              </FormField>
            )}
          </div>

          <div className="border-t border-slate-200 pt-3.5 dark:border-slate-800">
            <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Step 2: Select &amp; Upload Audio File
            </div>
            <AudioDropzoneForm
              busy={busy}
              hasTargetCall={Boolean(uploadCallId)}
              targetCallHasEvents={targetCallHasEvents}
              uploadProgress={uploadProgress}
              submitError={uploadError}
              submitSuccess={uploadSuccess}
              onSubmitFile={handleUploadFile}
              onClearStatus={() => {
                setUploadError(null);
                setUploadSuccess(null);
              }}
            />
          </div>
        </section>

        <section
          aria-label="Uploaded recording library"
          className="sf-panel flex flex-col overflow-hidden lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <h2 className="sf-section-title">Recording Library ({libraryItems.length})</h2>
              <p className="sf-section-subtitle">
                Private HMAC-protected recordings persisted per monitored call.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
            <div className="relative min-w-[200px] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search filename, recording ID, or call ID..."
                aria-label="Search uploaded recordings"
                className="sf-input pl-8"
              />
            </div>

            <select
              aria-label="Filter by transcription status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="sf-input w-auto text-xs"
            >
              {TRANSCRIPTION_FILTER_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            {(searchQuery || statusFilter !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("ALL");
                }}
                className="sf-btn-secondary px-2.5 text-xs"
              >
                Reset
              </button>
            )}
          </div>

          {libraryError && (
            <div className="p-4">
              <ErrorState message={libraryError} onRetry={() => void loadAudioLibrary()} />
            </div>
          )}

          {filteredLibrary.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title={
                  libraryItems.length === 0
                    ? "No recordings uploaded yet"
                    : "No recordings match your filter"
                }
                description={
                  libraryItems.length === 0
                    ? "Upload a .wav, .mp3, .ogg, .webm, .m4a, or .flac recording on the left to generate timestamps and inspect voice evidence."
                    : "Adjust or reset your search query or status filter above."
                }
              />
            </div>
          ) : (
            <div className="max-h-[470px] flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {filteredLibrary.map((item) => {
                const { recording, call } = item;
                const isActive =
                  selectedReport?.call.id === call.id &&
                  (currentRec?.id === recording.id || activeRecordingId === recording.id);
                const evBadge = evidenceBadgeMeta(item.evidenceState);
                const confirmKey = `${call.id}:${recording.id}`;

                return (
                  <div
                    key={recording.id}
                    className={`space-y-2.5 px-4 py-3 text-xs transition-colors ${
                      isActive
                        ? "border-l-2 border-blue-600 bg-blue-50/60 dark:bg-blue-950/35"
                        : "border-l-2 border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-mono font-semibold text-slate-900 dark:text-white">
                            {recording.original_filename}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            #{recording.id.slice(0, 8)}
                          </span>
                          <DecisionBadge decision={call.current_decision} />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          <span>
                            Call:{" "}
                            <strong className="font-mono text-slate-700 dark:text-slate-300">
                              {call.external_call_id}
                            </strong>
                          </span>
                          <span>Duration: {formatAudioTimestamp(recording.duration_ms)}</span>
                          <span>Uploaded: {formatDateTime(recording.created_at)}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${transcriptionBadgeStyle(
                              recording.transcription_status,
                            )}`}
                          >
                            ASR: {recording.transcription_status}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${evBadge.style}`}
                          >
                            {evBadge.label}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectCall(call.id);
                            setActiveRecordingId(recording.id);
                            workspaceRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                          }}
                          className="sf-btn-secondary min-h-[34px] px-3 py-1"
                        >
                          Open
                        </button>

                        {confirmDeleteKey !== confirmKey && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteKey(confirmKey)}
                            aria-label={`Delete recording ${recording.original_filename}`}
                            className="sf-btn-secondary min-h-[34px] border-red-200 px-2.5 py-1 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {confirmDeleteKey === confirmKey && (
                      <ConfirmActionBox
                        danger
                        title={`Delete "${recording.original_filename}"?`}
                        description="Removes private audio bytes and ASR segments from storage and clears audio timestamps on linked findings."
                        confirmLabel="Confirm Delete"
                        busy={busy}
                        onCancel={() => setConfirmDeleteKey(null)}
                        onConfirm={() => {
                          setConfirmDeleteKey(null);
                          void onDeleteAudio(call.id, recording.id).then(() => loadAudioLibrary());
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Workspace + Direct 5-Agent Safety Analysis CTA */}
      <div ref={workspaceRef} id="audio-evidence-workspace" className="space-y-4">
        {selectedReport && (
          <div className="sf-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">
                Step 3: Evaluate Call Safety &amp; Align Audio Evidence —{" "}
                <span className="font-mono">{selectedReport.call.external_call_id}</span>
              </div>
              <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                {selectedReport.events.length > 0
                  ? `${selectedReport.events.length} transcript turn(s) ready. ${hasPostCallAnalysis ? `Latest verdict: ${selectedReport.call.current_decision ?? "Pending"}.` : "Run the 5-agent LangGraph pipeline to detect risks and link findings to timestamps."}`
                  : "No transcript turns on this call yet — upload audio with “Populate call transcript turns” checked or add turns in Live Monitoring."}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || selectedReport.events.length === 0}
                onClick={() =>
                  void onAnalyzeCall(selectedReport.call.id).then(() => loadAudioLibrary())
                }
                className="sf-btn-primary"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {hasPostCallAnalysis ? "Re-Run 5-Agent Analysis" : "Run 5-Agent Safety Analysis"}
              </button>
            </div>
          </div>
        )}

        {loadingReport && !selectedReport ? (
          <LoadingState label="Loading recording player and evidence..." />
        ) : !selectedReport ? (
          <EmptyState
            title="Select a recording or monitored call"
            description="Open any uploaded recording from the Recording Library above or select a monitored call to stream HMAC-authorized audio, inspect transcript timestamps, and run safety analysis."
          />
        ) : (
          <VoiceEvidencePlayer
            callId={selectedReport.call.id}
            recordings={selectedReport.audio_recordings ?? []}
            segments={selectedReport.transcript_segments ?? []}
            findings={selectedReport.findings}
            humanReviews={selectedReport.human_reviews}
            operatorId={operatorId}
            selectedRecordingId={activeRecordingId}
            onSelectRecording={setActiveRecordingId}
            hideUploadPanel={true}
            policyLabel={policyLabel}
            invariants={latestDecision?.invariant_results_json ?? []}
            busy={busy}
            hasTranscriptEvents={selectedReport.events.length > 0}
            onJumpToTranscriptEvent={() => onInspectCall(selectedReport.call.id)}
            onOpenAuditTrail={() => onInspectCall(selectedReport.call.id)}
            onUploadAudio={(file, opts) =>
              onUploadAudioWithProgress(selectedReport.call.id, file, opts, () => {})
            }
            onTranscribeAudio={(audioId) =>
              onTranscribeAudio(selectedReport.call.id, audioId).then(() => loadAudioLibrary())
            }
            onDeleteAudio={(audioId) =>
              onDeleteAudio(selectedReport.call.id, audioId).then(() => loadAudioLibrary())
            }
          />
        )}
      </div>
    </div>
  );
}
