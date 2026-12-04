import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Eye,
  Play,
  ShieldAlert,
  ShieldCheck,
  Volume2,
} from "lucide-react";
import { OutcomeDonutSvg } from "../components/Charts";
import {
  DecisionBadge,
  HealthStatusBadge,
  ProcessingStatusBadge,
} from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { PipelineSchematic } from "../components/PipelineSchematic";
import { OFFLINE_BENCHMARK_METADATA, OFFLINE_BENCHMARK_SUITES } from "../data/benchmarkProvenance";
import type {
  AnalyticsOverview,
  DetailedSystemHealthResponse,
  GlobalFindingItem,
  PageKey,
} from "../types/safeflow";
import { formatDateTime } from "../utils/format";
import { formatAgentPlainName, formatHealthLabel } from "../utils/humanize";
import { parseLocalMlHealth } from "../utils/observability";
import { formatAudioTimestamp } from "../utils/voiceEvidence";

interface OverviewPageProps {
  overview: AnalyticsOverview | null;
  detailedHealth: DetailedSystemHealthResponse | null;
  findings: GlobalFindingItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onInspectCall: (callId: string) => void;
  onPlayVoiceEvidence: (callId: string, findingId?: string) => void;
  onOpenLiveMonitor: () => void;
  onNavigate: (page: PageKey) => void;
}

export function OverviewPage({
  overview,
  detailedHealth,
  findings,
  loading,
  error,
  onRetry,
  onInspectCall,
  onPlayVoiceEvidence,
  onOpenLiveMonitor,
  onNavigate,
}: OverviewPageProps) {
  if (loading && !overview) {
    return <LoadingState label="Loading SAFEFLOW overview metrics..." />;
  }
  if (error && !overview) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }
  if (!overview) {
    return (
      <EmptyState
        title="No calls recorded yet"
        description="Start a monitored voice call to view real-time screening, 5-agent analysis, and invariant decisions."
        action={
          <button type="button" onClick={onOpenLiveMonitor} className="sf-btn-primary">
            Open Live Call Monitor
          </button>
        }
      />
    );
  }

  const dec = overview.decision_counts;
  const procCounts = overview.processing_counts ?? {
    completed: overview.analyzed_calls,
    partial: 0,
    failed: overview.failed_processing_calls,
    in_progress: overview.active_calls,
  };
  const incompleteCalls =
    overview.incomplete_calls ?? procCounts.partial + procCounts.failed + procCounts.in_progress;

  const mlHealth = parseLocalMlHealth(detailedHealth);
  const overallHealth = formatHealthLabel(
    detailedHealth?.overall_status ?? overview.system_health_status,
  );
  const geminiComp = detailedHealth?.components.find((c) => c.key === "gemini_api");
  const dbOperational =
    detailedHealth?.components.find((c) => c.key === "database")?.status === "Operational";
  const providerMode = detailedHealth?.provider_status?.provider ?? "local_ml";
  const modelName = detailedHealth?.provider_status?.model_name ?? detailedHealth?.gemini_model ?? null;
  const geminiLive = geminiComp?.status === "Operational";
  const isHybrid = providerMode === "gemini" && mlHealth.available && geminiLive;
  const pctOfTotal = (n: number) =>
    overview.total_calls > 0 ? `${((n / overview.total_calls) * 100).toFixed(0)}% of calls` : "0% of calls";

  const highRiskFindings = findings
    .filter((f) => f.severity === "critical" || f.severity === "high")
    .slice(0, 6);

  const maxCategoryCount = Math.max(
    1,
    ...overview.violation_distribution.map((item) => item.count),
  );
  const maxDailyVolume = Math.max(1, ...overview.call_volume.map((pt) => pt.total));
  const firstDate = overview.call_volume[0]?.date ?? null;
  const lastDate = overview.call_volume[overview.call_volume.length - 1]?.date ?? null;
  const windowLabel =
    firstDate && lastDate
      ? firstDate === lastDate
        ? `UTC date: ${firstDate}`
        : `UTC window: ${firstDate} → ${lastDate}`
      : "Live persisted dataset";

  const voiceEvidence = overview.voice_evidence ?? {
    calls_with_recordings: 0,
    total_recordings: 0,
    audio_verified_detections: 0,
    latest_voice_detections: [],
  };
  const fallbackVoiceCallId =
    voiceEvidence.latest_voice_detections[0]?.call_id ?? overview.recent_calls[0]?.id ?? null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="sf-page-title">Operations Overview</h1>
          <p className="sf-page-subtitle max-w-2xl">
            Live safety posture, five-agent orchestration, deterministic invariant enforcement, and
            recorded proof metrics.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("review")}
            className="sf-btn-secondary"
          >
            Human Review Queue
          </button>
          <button type="button" onClick={onOpenLiveMonitor} className="sf-btn-primary">
            Monitor Live Call <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* A. Operational Posture Strip */}
      <section
        aria-label="Live operational posture"
        className="sf-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 uppercase dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
            Live System Telemetry
          </span>
          <HealthStatusBadge status={overallHealth} />
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <Cpu className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            {isHybrid
              ? `Hybrid: ${mlHealth.modelVersion ?? "Local ML"} + ${modelName ?? "Gemini"}`
              : providerMode === "gemini" && geminiComp
                ? `Gemini (${formatHealthLabel(geminiComp.status)}) + ${mlHealth.available ? mlHealth.modelVersion ?? "Local ML" : "Rules"}`
                : mlHealth.available
                  ? `Local-First: ${mlHealth.modelVersion ?? "Local ML"}`
                  : `Provider: ${providerMode}`}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-medium ${
              dbOperational
                ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Invariant Gate: {dbOperational ? "INV-01..08 Active" : "Status Check Pending"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {windowLabel}
          </span>
          {incompleteCalls > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("review")}
              className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:underline dark:text-amber-300"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              {incompleteCalls} pending/incomplete
            </button>
          )}
        </div>
      </section>

      {/* B. Key Operational Metrics Ledger */}
      <section aria-label="Primary decision metrics" className="sf-panel overflow-hidden">
        <div className="grid grid-cols-2 divide-y divide-slate-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-slate-800">
          <div className="px-5 py-4" title="Total calls stored in SQLite audit database">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Monitored Calls
            </div>
            <div className="sf-kpi-value mt-1 text-slate-900 dark:text-white">
              {overview.total_calls}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {procCounts.completed} completed · {incompleteCalls} incomplete
            </div>
          </div>

          <div className="px-5 py-4" title="Calls cleared with zero verified safety or workflow violations">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              SAFE Decisions
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="sf-kpi-value text-emerald-700 dark:text-emerald-400">
                {dec.SAFE}
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                ({pctOfTotal(dec.SAFE)})
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cleared by INV-01..08
            </div>
          </div>

          <div className="px-5 py-4" title="Calls held in REVIEW due to uncertainty, disagreement, or incomplete AI checks">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Eye className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              REVIEW Decisions
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="sf-kpi-value text-amber-700 dark:text-amber-400">
                {dec.REVIEW}
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                ({pctOfTotal(dec.REVIEW)})
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {dec.WARN} warnings · {dec.pending} pending
            </div>
          </div>

          <div className="px-5 py-4" title="Calls blocked due to verified critical violations or workflow bypass">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <ShieldAlert className="h-3.5 w-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
              BLOCK Decisions
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="sf-kpi-value text-red-600 dark:text-red-400">{dec.BLOCK}</span>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                ({pctOfTotal(dec.BLOCK)})
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {overview.critical_violations_count} verified critical finding(s)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-600 tabular-nums dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          <span>
            Reconciliation: <strong>{dec.SAFE}</strong> Safe + <strong>{dec.REVIEW}</strong> Review +{" "}
            <strong>{dec.BLOCK}</strong> Block + <strong>{dec.WARN}</strong> Warn +{" "}
            <strong>{dec.pending}</strong> Pending = <strong>{overview.total_calls}</strong> Total
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Avg post-call latency:{" "}
            {overview.avg_postcall_latency_ms !== null
              ? `${overview.avg_postcall_latency_ms.toFixed(0)} ms`
              : "—"}
          </span>
        </div>
      </section>

      {/* C. Five-Agent & Deterministic Invariant Gate Architecture Schematic */}
      <PipelineSchematic
        agentPerformance={overview.agent_performance}
        detailedHealth={detailedHealth}
        onNavigate={onNavigate}
        onOpenLive={onOpenLiveMonitor}
      />

      {/* D. Recent Operational Activity & Charts */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Outcome Mix & Daily Volume */}
        <section
          aria-label="Decision mix and daily call trend"
          className="sf-panel space-y-4 p-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h2 className="sf-section-title">Decision Mix &amp; Daily Trend (UTC)</h2>
              <p className="sf-section-subtitle">
                Live verdict share and persisted daily volume across monitored calls.
              </p>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-12 md:items-center">
            <div className="md:col-span-6">
              <OutcomeDonutSvg counts={dec} totalCalls={overview.total_calls} />
            </div>

            <div className="space-y-2.5 md:col-span-6">
              {overview.call_volume.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  No daily call history recorded yet.
                </div>
              ) : (
                overview.call_volume.slice(-5).map((pt) => {
                  const safePct = (pt.SAFE / maxDailyVolume) * 100;
                  const reviewPct = ((pt.REVIEW + pt.WARN + pt.pending) / maxDailyVolume) * 100;
                  const blockPct = (pt.BLOCK / maxDailyVolume) * 100;
                  return (
                    <div key={pt.date} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {pt.date}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {pt.total} ({pt.SAFE}S · {pt.REVIEW}R · {pt.BLOCK}B)
                        </span>
                      </div>
                      <div className="flex h-2.5 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                        {safePct > 0 && (
                          <div className="bg-emerald-600" style={{ width: `${safePct}%` }} />
                        )}
                        {reviewPct > 0 && (
                          <div className="bg-amber-500" style={{ width: `${reviewPct}%` }} />
                        )}
                        {blockPct > 0 && (
                          <div className="bg-red-600" style={{ width: `${blockPct}%` }} />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>

        {/* Violation Categories */}
        <section
          aria-label="Violation category trends"
          className="sf-panel space-y-3 p-4 lg:col-span-5"
        >
          <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="sf-section-title">Violation Categories</h2>
            <p className="sf-section-subtitle">
              Verified vs. total persisted findings by rule domain.
            </p>
          </div>

          {overview.violation_distribution.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No violation categories recorded yet.
            </div>
          ) : (
            <div className="space-y-3">
              {overview.violation_distribution.slice(0, 5).map((item) => (
                <div key={`${item.category}-${item.severity}`} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="font-medium text-slate-800 capitalize dark:text-slate-200">
                      {item.category.replace(/_/g, " ")}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {item.verified_count}/{item.count} verified ({item.severity})
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full ${
                        item.severity === "critical"
                          ? "bg-red-600"
                          : item.severity === "high"
                            ? "bg-orange-500"
                            : "bg-amber-500"
                      }`}
                      style={{ width: `${Math.max(6, (item.count / maxCategoryCount) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent High-Risk Findings + Recent Calls */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <section
          aria-label="Recent high-risk findings"
          className="sf-panel overflow-hidden lg:col-span-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="sf-section-title text-sm">High-Priority Findings</h2>
            <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {overview.total_findings_count} total
            </span>
          </div>

          {highRiskFindings.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              No high or critical findings recorded.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {highRiskFindings.map((f) => (
                <div
                  key={f.id}
                  className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          f.severity === "critical"
                            ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                            : "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300"
                        }`}
                      >
                        {f.severity}
                      </span>
                      <span className="truncate font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {f.external_call_id}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {f.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {formatAgentPlainName(f.source_agent)} ·{" "}
                      {f.verified ? "Confirmed quote" : "Ungrounded"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectCall(f.call_id)}
                    className="sf-btn-secondary min-h-[32px] shrink-0 px-2.5 py-1"
                  >
                    Inspect
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          aria-label="Recent monitored calls"
          className="sf-panel overflow-hidden lg:col-span-8"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="sf-section-title text-sm">Recent Monitored Calls</h2>
            <button
              type="button"
              onClick={() => onNavigate("calls")}
              className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              View all calls →
            </button>
          </div>

          {overview.recent_calls.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No calls recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="sf-table [&_th]:px-3 [&_td]:px-3">
                <thead>
                  <tr>
                    <th>Call &amp; Agent</th>
                    <th className="hidden 2xl:table-cell">Timestamp</th>
                    <th>Processing</th>
                    <th>Decision</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recent_calls.map((call) => (
                    <tr key={call.id}>
                      <td className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {call.external_call_id}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span>{call.agent_name}</span>
                          <span>·</span>
                          <span className="font-mono">{call.event_count} evt</span>
                          <span className="tabular-nums 2xl:hidden">· {formatDateTime(call.created_at)}</span>
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap text-slate-500 tabular-nums 2xl:table-cell dark:text-slate-400">
                        {formatDateTime(call.created_at)}
                      </td>
                      <td className="whitespace-nowrap">
                        <ProcessingStatusBadge status={call.processing_status} />
                      </td>
                      <td className="whitespace-nowrap">
                        <DecisionBadge decision={call.current_decision} />
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectCall(call.id)}
                          className="sf-btn-secondary min-h-[32px] px-2.5 py-1"
                        >
                          Trace →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* E. Uploaded Voice Evidence Preview + F. Explicit Offline Benchmark Proof */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section
          aria-label="Uploaded voice evidence preview"
          className="sf-panel space-y-3 p-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Volume2 className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                <h2 className="sf-section-title text-sm">
                  Uploaded Voice Evidence Preview
                </h2>
                <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  Uploaded Recordings Only
                </span>
              </div>
              <p className="sf-section-subtitle mt-0.5 tabular-nums">
                {voiceEvidence.calls_with_recordings} call(s) with uploaded recordings ·{" "}
                {voiceEvidence.audio_verified_detections} audio-verified detection(s)
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                fallbackVoiceCallId
                  ? onPlayVoiceEvidence(fallbackVoiceCallId)
                  : onNavigate("calls")
              }
              className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              {fallbackVoiceCallId ? "Open Voice Investigation →" : "Open Call Monitoring →"}
            </button>
          </div>

          {voiceEvidence.latest_voice_detections.length === 0 ? (
            <div className="py-3 text-xs text-slate-500 dark:text-slate-400">
              No audio-verified detections recorded yet. Upload an original call recording inside Call
              Investigation → Audio Evidence to align transcript timestamps with detections.
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {voiceEvidence.latest_voice_detections.slice(0, 4).map((det) => (
                <div
                  key={det.finding_id}
                  className="sf-subpanel flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          det.severity === "critical"
                            ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                            : "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300"
                        }`}
                      >
                        {det.severity}
                      </span>
                      <span className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {det.external_call_id}
                      </span>
                      <span className="font-mono text-[11px] text-blue-700 tabular-nums dark:text-blue-400">
                        {formatAudioTimestamp(det.start_ms)} – {formatAudioTimestamp(det.end_ms)}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-medium text-slate-900 dark:text-slate-100">
                      {det.title}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlayVoiceEvidence(det.call_id, det.finding_id)}
                    className="sf-btn-primary min-h-[34px] shrink-0 px-2.5 py-1"
                  >
                    <Play className="h-3 w-3" aria-hidden="true" />
                    Play
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* F. Recorded Offline Benchmark Proof (Separated Strictly per Suite) */}
        <section
          aria-label="Recorded offline benchmark proof"
          className="sf-panel space-y-3 p-4 lg:col-span-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="sf-section-title text-sm">Recorded Offline Benchmarks</h2>
                <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 uppercase dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  Offline Artifact · Not Live
                </span>
              </div>
              <p className="sf-section-subtitle mt-0.5">
                {OFFLINE_BENCHMARK_METADATA.recordedDate} · {OFFLINE_BENCHMARK_METADATA.sourceArtifact}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("health")}
              className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              View Full Proof →
            </button>
          </div>

          <div className="space-y-2">
            {OFFLINE_BENCHMARK_SUITES.map((suite) => (
              <div
                key={suite.id}
                className="sf-subpanel flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {suite.categoryLabel}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {suite.workloadSize} · {suite.errorSummary}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {suite.throughputCallsPerSec.toLocaleString()} calls/s
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    P50 {suite.latencyP50Ms} ms · P95 {suite.latencyP95Ms} ms
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
