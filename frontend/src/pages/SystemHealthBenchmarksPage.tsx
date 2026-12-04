import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  FileText,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { BenchmarkComparisonSvg } from "../components/Charts";
import { HealthStatusBadge } from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import {
  OFFLINE_BENCHMARK_METADATA,
  OFFLINE_BENCHMARK_SUITES,
} from "../data/benchmarkProvenance";
import type {
  AnalyticsOverview,
  DetailedSystemHealthResponse,
  InvariantDefinition,
} from "../types/safeflow";
import { formatDateTime } from "../utils/format";
import { buildOperatorSystemGroups, formatHealthLabel } from "../utils/humanize";
import { parseLocalMlHealth } from "../utils/observability";

interface SystemHealthBenchmarksPageProps {
  detailedHealth: DetailedSystemHealthResponse | null;
  overview: AnalyticsOverview | null;
  invariants: InvariantDefinition[];
  loading: boolean;
  error: string | null;
  probing: boolean;
  onRefreshHealth: (probeLlm: boolean) => void;
}

export function SystemHealthBenchmarksPage({
  detailedHealth,
  overview,
  invariants,
  loading,
  error,
  probing,
  onRefreshHealth,
}: SystemHealthBenchmarksPageProps) {
  const [showRawChecks, setShowRawChecks] = useState(false);

  if (loading && !detailedHealth) {
    return <LoadingState label="Checking live backend health..." />;
  }
  if (error && !detailedHealth) {
    return <ErrorState message={error} onRetry={() => onRefreshHealth(false)} />;
  }
  if (!detailedHealth) {
    return (
      <EmptyState
        title="System health telemetry unavailable"
        description="Unable to reach backend /health/detailed right now."
      />
    );
  }

  const overallLabel = formatHealthLabel(detailedHealth.overall_status);
  const groups = buildOperatorSystemGroups(detailedHealth);
  const geminiGroup = groups.find((g) => g.key === "gemini");
  const agentsGroup = groups.find((g) => g.key === "agents");

  const mlHealth = parseLocalMlHealth(detailedHealth);
  const byKey = new Map(detailedHealth.components.map((c) => [c.key, c]));
  const dbCheck = byKey.get("database");
  const auditCheck = byKey.get("audit_persistence");
  const eventCheck = byKey.get("event_ingestion");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="sf-page-title">System Health &amp; Benchmarks</h1>
          <p className="sf-page-subtitle">
            Live component readiness separated strictly from recorded offline scalability benchmarks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={probing}
            onClick={() => onRefreshHealth(false)}
            className="sf-btn-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh Live Health
          </button>

          <button
            type="button"
            disabled={probing}
            onClick={() => onRefreshHealth(true)}
            className="sf-btn-primary"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Test AI Connection
          </button>
        </div>
      </div>

      {/* Live Overall Status Bar */}
      <section
        aria-label="Live backend health status"
        className="sf-panel flex flex-wrap items-center justify-between gap-4 px-5 py-4"
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 uppercase dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              Live Telemetry
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Real-Time Subsystem Readiness
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <HealthStatusBadge status={overallLabel} />
            <span className="text-[13px] text-slate-700 dark:text-slate-300">
              {overallLabel === "Working"
                ? "All live subsystems responded normally."
                : overallLabel === "Needs attention"
                  ? "Core persistence and deterministic invariants are operational; optional AI checks need attention."
                  : "A required subsystem is unavailable; affected calls fail closed to REVIEW."}
            </span>
          </div>
        </div>

        <div className="text-right text-xs text-slate-500 tabular-nums dark:text-slate-400">
          Checked at:{" "}
          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
            {formatDateTime(detailedHealth.checked_at)}
          </span>
        </div>
      </section>

      {/* Consolidated Two-Tier Live Health Matrix (Eliminates Duplicate Database Cards) */}
      <section aria-label="Consolidated live subsystem readiness" className="space-y-4">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
          <span>Section 1 · Live Infrastructure &amp; Safety Subsystems</span>
        </div>
        {/* Tier 1: Core Persistence & Safety Gate */}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="sf-panel space-y-2 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <Database className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                SQLite WAL &amp; API
              </span>
              <HealthStatusBadge status={dbCheck?.status ?? "Unavailable"} />
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {dbCheck?.message ?? "Database check unavailable."} Explicit <code>BEGIN IMMEDIATE</code>{" "}
              serialization (<code>busy_timeout=15000</code>).
            </p>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              SELECT 1 latency:{" "}
              {dbCheck?.latency_ms !== null && dbCheck?.latency_ms !== undefined
                ? `${dbCheck.latency_ms} ms`
                : "—"}
            </div>
          </div>

          <div className="sf-panel space-y-2 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Deterministic Invariants
              </span>
              <HealthStatusBadge
                status={dbCheck?.status === "Operational" ? "Operational" : "Degraded"}
              />
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {invariants.length} pure-Python zero-LLM invariants (<code>INV-01..08</code>)
              active across every real-time turn and post-call verdict.
            </p>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Authoritative fail-closed REVIEW gate
            </div>
          </div>

          <div className="sf-panel space-y-2 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Events &amp; Audit Ledger
              </span>
              <HealthStatusBadge status={auditCheck?.status ?? "Unavailable"} />
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {eventCheck?.message} {auditCheck?.message}
            </p>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              Persisted DB calls: {overview?.total_calls ?? 0} ({overview?.analyzed_calls ?? 0}{" "}
              analyzed)
            </div>
          </div>
        </div>

        {/* Tier 2: AI Screener, Optional Gemini & 5 Safety Agents */}
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="sf-panel flex flex-col justify-between space-y-3 p-4 lg:col-span-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                  <Cpu className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  Local ML &amp; Optional Gemini AI
                </span>
                <HealthStatusBadge status={geminiGroup?.status ?? mlHealth.status} />
              </div>

              <div className="sf-subpanel space-y-1 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Local Offline ML
                  </span>
                  <HealthStatusBadge status={mlHealth.status} />
                </div>
                <div className="font-mono text-[11px] text-slate-600 break-all dark:text-slate-300">
                  {mlHealth.modelVersion ?? "Unavailable"}{" "}
                  {mlHealth.sha256Prefix ? `(sha256:${mlHealth.sha256Prefix})` : ""}
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {geminiGroup?.summary ??
                  `Provider: ${detailedHealth.provider_status?.provider ?? "unknown"} · Gemini ${
                    detailedHealth.gemini_configured ? "configured" : "not required / offline"
                  }`}
              </p>
            </div>

            {geminiGroup?.whatFailed && (
              <div className="rounded-md border border-red-200 bg-red-50/70 p-3 text-xs space-y-1 dark:border-red-900 dark:bg-red-950/50">
                <div>
                  <strong className="text-red-900 dark:text-red-200">Issue: </strong>
                  <span className="text-red-800 dark:text-red-300">{geminiGroup.whatFailed}</span>
                </div>
                <div>
                  <strong className="text-red-900 dark:text-red-200">Guidance: </strong>
                  <span className="text-red-800 dark:text-red-300">{geminiGroup.whatToDo}</span>
                </div>
              </div>
            )}
          </div>

          <div className="sf-panel flex flex-col justify-between space-y-3 p-4 lg:col-span-7">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                  <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  {agentsGroup?.name ?? "Five LangGraph Safety Agents"}
                </span>
                <HealthStatusBadge status={agentsGroup?.status ?? "Unavailable"} />
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300">{agentsGroup?.summary}</p>

              {agentsGroup?.agentBreakdown && (
                <div className="sf-subpanel divide-y divide-slate-200 dark:divide-slate-800">
                  {agentsGroup.agentBreakdown.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {item.name}
                      </span>
                      <HealthStatusBadge status={item.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {agentsGroup?.whatFailed && (
              <div className="rounded-md border border-red-200 bg-red-50/70 p-3 text-xs space-y-1 dark:border-red-900 dark:bg-red-950/50">
                <div>
                  <strong className="text-red-900 dark:text-red-200">Issue: </strong>
                  <span className="text-red-800 dark:text-red-300">{agentsGroup.whatFailed}</span>
                </div>
                <div>
                  <strong className="text-red-900 dark:text-red-200">Guidance: </strong>
                  <span className="text-red-800 dark:text-red-300">{agentsGroup.whatToDo}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Recorded Offline Benchmark Provenance (Strictly Distinguished from Live Metrics) */}
      <section aria-label="Recorded offline benchmark results" className="sf-panel space-y-4 p-5">
        <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
          Section 2 · Offline Recorded Benchmarks (Separate Controlled Environment)
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="sf-section-title">
                Recorded Offline Scalability Benchmarks (100K, 200-Call E2E &amp; Burst)
              </h2>
              <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 uppercase dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Offline Artifact · Not Live Telemetry
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Recorded <strong>{OFFLINE_BENCHMARK_METADATA.recordedDate}</strong> from{" "}
              <code>{OFFLINE_BENCHMARK_METADATA.sourceArtifact}</code> (seed=
              {OFFLINE_BENCHMARK_METADATA.seed}, {OFFLINE_BENCHMARK_METADATA.environment},{" "}
              {OFFLINE_BENCHMARK_METADATA.llmProviderMode}). Suites remain strictly uncombined.
            </p>
          </div>

          <div className="sf-subpanel px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
            {OFFLINE_BENCHMARK_METADATA.reproduceCommand}
          </div>
        </div>

        {/* Visual Benchmark Comparison Chart */}
        <BenchmarkComparisonSvg suites={OFFLINE_BENCHMARK_SUITES} />

        {/* Individual Suite Breakdown Cards */}
        <div className="grid gap-4 lg:grid-cols-3">
          {OFFLINE_BENCHMARK_SUITES.map((suite) => (
            <div key={suite.id} className="sf-subpanel flex flex-col justify-between space-y-3 p-4">
              <div>
                <div className="text-[11px] font-bold tracking-wide text-blue-700 uppercase dark:text-blue-400">
                  {suite.categoryLabel}
                </div>
                <h3 className="mt-0.5 text-[13px] font-semibold text-slate-900 dark:text-white">
                  {suite.title}
                </h3>

                <dl className="mt-3 space-y-1.5 text-xs tabular-nums">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Workload</dt>
                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {suite.workloadSize}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Throughput</dt>
                    <dd className="text-right font-mono font-bold text-slate-900 dark:text-white">
                      {suite.throughputCallsPerSec.toLocaleString()} calls/s
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Event Rate</dt>
                    <dd className="text-right font-mono text-slate-700 dark:text-slate-300">
                      {suite.throughputEventsPerSec.toLocaleString()} events/s
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                    <dt className="shrink-0 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      P50 / P95 / P99
                    </dt>
                    <dd className="text-right font-mono text-xs text-slate-800 dark:text-slate-200">
                      {suite.latencyP50Ms} / {suite.latencyP95Ms} / {suite.latencyP99Ms}
                      {"\u00A0"}ms
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Audit Completeness</dt>
                    <dd className="text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      {suite.auditCompletenessPct.toFixed(1)}%
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-1.5 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {suite.errorSummary}
                </div>
                <p className="text-slate-500 dark:text-slate-400">{suite.notes}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Collapsible Raw Backend Checks Table */}
      <section aria-label="Raw health endpoint components" className="sf-panel overflow-hidden">
        <button
          type="button"
          aria-expanded={showRawChecks}
          onClick={() => setShowRawChecks((v) => !v)}
          className="sf-touch-target flex min-h-[44px] w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Raw Component Check Matrix ({detailedHealth.components.length} checks from{" "}
              <code className="font-mono text-xs">/health/detailed</code>)
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Inspect exact latencies and component messages returned by the backend.
            </div>
          </div>
          {showRawChecks ? (
            <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
          )}
        </button>

        {showRawChecks && (
          <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800">
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Latency</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {detailedHealth.components.map((comp) => (
                  <tr key={comp.key}>
                    <td className="font-medium text-slate-900 whitespace-nowrap dark:text-slate-100">
                      {comp.name}
                    </td>
                    <td className="text-slate-500 whitespace-nowrap dark:text-slate-400">
                      {comp.category}
                    </td>
                    <td className="whitespace-nowrap">
                      <HealthStatusBadge status={comp.status} />
                    </td>
                    <td className="font-mono text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                      {comp.latency_ms !== null ? `${comp.latency_ms.toFixed(1)} ms` : "—"}
                    </td>
                    <td className="text-slate-600 dark:text-slate-300">{comp.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
