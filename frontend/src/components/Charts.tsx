import type { OfflineBenchmarkSuiteRecord } from "../data/benchmarkProvenance";
import type { AgentPerformanceMetric, DecisionCounts } from "../types/safeflow";
import { formatAgentPlainName } from "../utils/humanize";

/**
 * Clean inline SVG ring chart visualizing real SAFE / REVIEW / BLOCK / WARN / Pending outcomes.
 * Zero third-party charting packages; strictly renders backend DecisionCounts.
 */
export function OutcomeDonutSvg({
  counts,
  totalCalls,
}: {
  counts: DecisionCounts;
  totalCalls: number;
}) {
  const segments = [
    { key: "SAFE", label: "Safe", value: counts.SAFE, color: "#059669" },
    { key: "REVIEW", label: "Review", value: counts.REVIEW, color: "#d97706" },
    { key: "WARN", label: "Warning", value: counts.WARN, color: "#ea580c" },
    { key: "BLOCK", label: "Blocked", value: counts.BLOCK, color: "#dc2626" },
    { key: "pending", label: "Pending", value: counts.pending, color: "#64748b" },
  ].filter((s) => s.value > 0);

  const denominator = Math.max(
    1,
    segments.reduce((acc, s) => acc + s.value, 0),
  );
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  let cumulativeFraction = 0;

  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative h-28 w-28 shrink-0">
        <svg
          viewBox="0 0 120 120"
          className="h-28 w-28 -rotate-90"
          role="img"
          aria-label={`Decision distribution ring across ${totalCalls} total calls`}
        >
          <title>
            Decision distribution: {counts.SAFE} Safe, {counts.REVIEW} Review, {counts.BLOCK} Block,{" "}
            {counts.WARN} Warning, {counts.pending} Pending
          </title>
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke="var(--sf-border)"
            strokeWidth="14"
          />
          {totalCalls > 0 &&
            segments.map((seg) => {
              const frac = seg.value / denominator;
              const dashLength = frac * circumference;
              const dashOffset = -cumulativeFraction * circumference;
              cumulativeFraction += frac;
              return (
                <circle
                  key={seg.key}
                  cx="60"
                  cy="60"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="14"
                  strokeDasharray={`${dashLength} ${circumference}`}
                  strokeDashoffset={dashOffset}
                />
              );
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-lg font-bold text-slate-900 tabular-nums dark:text-white">
            {totalCalls}
          </span>
          <span className="text-[10px] font-medium text-slate-500 uppercase dark:text-slate-400">
            Calls
          </span>
        </div>
      </div>

      <dl className="min-w-[160px] flex-1 space-y-1.5 text-xs tabular-nums">
        {[
          { label: "SAFE", value: counts.SAFE, dot: "bg-emerald-600 dark:bg-emerald-400" },
          { label: "REVIEW", value: counts.REVIEW, dot: "bg-amber-600 dark:bg-amber-400" },
          { label: "BLOCK", value: counts.BLOCK, dot: "bg-red-600 dark:bg-red-400" },
          { label: "WARN / Pending", value: counts.WARN + counts.pending, dot: "bg-slate-500" },
        ].map((row) => {
          const pct = totalCalls > 0 ? Math.round((row.value / totalCalls) * 100) : 0;
          return (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span className={`h-2.5 w-2.5 rounded-xs ${row.dot}`} aria-hidden="true" />
                <span>{row.label}</span>
              </dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {row.value}{" "}
                <span className="font-normal text-slate-500 dark:text-slate-400">({pct}%)</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

const CANONICAL_AGENT_ORDER = [
  "safety_detection",
  "policy_compliance",
  "workflow_verification",
  "adversarial_detection",
  "evidence_risk_assessment",
];

/**
 * Inline SVG + HTML comparative chart comparing all 5 LangGraph agents individually
 * on recorded latency (ms) and run failures/timeouts without distorting metrics.
 */
export function AgentLatencyBarsSvg({
  metrics,
}: {
  metrics: AgentPerformanceMetric[];
}) {
  const byKey = new Map(metrics.map((m) => [m.agent_name, m]));
  const rows = CANONICAL_AGENT_ORDER.map((key) => ({
    key,
    label: formatAgentPlainName(key),
    metric: byKey.get(key) ?? null,
  }));

  const maxLatency = Math.max(
    1,
    ...rows.map((r) => (r.metric?.avg_latency_ms && r.metric.avg_latency_ms > 0 ? r.metric.avg_latency_ms : 0)),
  );
  const hasAnyLatency = rows.some((r) => r.metric?.avg_latency_ms !== null && r.metric?.avg_latency_ms !== undefined);

  return (
    <div className="space-y-3" role="region" aria-label="Five-agent latency and completion comparison">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
            Mean Latency (healthy agent)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
            Includes errors / timeouts
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
          {hasAnyLatency ? `Scale max: ${maxLatency.toFixed(1)} ms` : "No recorded agent latencies yet"}
        </span>
      </div>

      <div className="space-y-2.5">
        {rows.map((row, idx) => {
          const m = row.metric;
          const latency = m?.avg_latency_ms ?? null;
          const issues = (m?.failed_runs ?? 0) + (m?.timed_out_runs ?? 0);
          const pct = latency !== null && latency > 0 ? Math.max(3, (latency / maxLatency) * 100) : 0;
          return (
            <div key={row.key} className="grid items-center gap-2 sm:grid-cols-12">
              <div className="flex items-center gap-2 sm:col-span-4">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-100 font-mono text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {idx + 1}
                </span>
                <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                  {row.label}
                </span>
              </div>

              <div className="sm:col-span-5">
                <svg
                  viewBox="0 0 240 12"
                  className="h-3 w-full overflow-visible"
                  role="img"
                  aria-label={`${row.label}: ${latency !== null ? `${latency.toFixed(1)} ms` : "no latency"}`}
                >
                  <title>
                    {row.label}:{" "}
                    {latency !== null ? `${latency.toFixed(1)} ms average latency` : "No runs recorded"}
                  </title>
                  <rect
                    x="0"
                    y="1"
                    width="240"
                    height="10"
                    rx="3"
                    fill="var(--sf-subtle)"
                    stroke="var(--sf-border)"
                    strokeWidth="0.75"
                  />
                  {pct > 0 && (
                    <rect
                      x="0"
                      y="1"
                      width={(pct / 100) * 240}
                      height="10"
                      rx="3"
                      fill={issues > 0 ? "#d97706" : "var(--sf-accent)"}
                    />
                  )}
                </svg>
              </div>

              <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums sm:col-span-3 sm:justify-end">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {latency !== null ? `${latency.toFixed(1)} ms` : "—"}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {m ? `${m.completed_runs}/${m.total_runs} ok` : "0/0"}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Compares the three recorded offline benchmark suites strictly side-by-side without
 * combining 100K deterministic numbers with 200-call E2E or concurrent workloads.
 */
export function BenchmarkComparisonSvg({
  suites,
}: {
  suites: OfflineBenchmarkSuiteRecord[];
}) {
  const maxLogThroughput = Math.max(
    1,
    ...suites.map((s) => Math.log10(Math.max(1, s.throughputCallsPerSec))),
  );
  const maxLogP95 = Math.max(
    1,
    ...suites.map((s) => Math.log10(Math.max(1, s.latencyP95Ms + 1))),
  );

  return (
    <div
      className="grid gap-4 md:grid-cols-2"
      role="region"
      aria-label="Offline benchmark throughput and latency visual comparison"
    >
      {/* Throughput Comparison (Log-10 Visual Scale for Wide Range) */}
      <div className="sf-subpanel p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Throughput by Suite (calls/sec)
          </h3>
          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            Log₁₀ scaled bar
          </span>
        </div>

        <div className="space-y-2">
          {suites.map((suite) => {
            const w =
              (Math.log10(Math.max(1, suite.throughputCallsPerSec)) / maxLogThroughput) * 100;
            return (
              <div key={suite.id} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {suite.categoryLabel}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {suite.throughputCallsPerSec.toLocaleString()} calls/s
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 10"
                  className="h-2.5 w-full"
                  role="img"
                  aria-label={`${suite.categoryLabel}: ${suite.throughputCallsPerSec.toLocaleString()} calls/s`}
                >
                  <title>{suite.categoryLabel} throughput: {suite.throughputCallsPerSec.toLocaleString()} calls/s</title>
                  <rect x="0" y="0" width="240" height="10" rx="3" fill="var(--sf-surface)" />
                  <rect
                    x="0"
                    y="0"
                    width={Math.max(10, (w / 100) * 240)}
                    height="10"
                    rx="3"
                    fill={suite.id === "deterministic_100k" ? "#059669" : "var(--sf-accent)"}
                  />
                </svg>
              </div>
            );
          })}
        </div>
      </div>

      {/* P95 Latency Comparison */}
      <div className="sf-subpanel p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            P95 Latency Profile (lower is faster)
          </h3>
          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            P50 / P95 / P99 ms
          </span>
        </div>

        <div className="space-y-2">
          {suites.map((suite) => {
            const w = (Math.log10(Math.max(1, suite.latencyP95Ms + 1)) / maxLogP95) * 100;
            return (
              <div key={suite.id} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {suite.categoryLabel}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {suite.latencyP50Ms} / {suite.latencyP95Ms} / {suite.latencyP99Ms} ms
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 10"
                  className="h-2.5 w-full"
                  role="img"
                  aria-label={`${suite.categoryLabel} P95 latency: ${suite.latencyP95Ms} ms`}
                >
                  <title>{suite.categoryLabel} P50/P95/P99: {suite.latencyP50Ms}/{suite.latencyP95Ms}/{suite.latencyP99Ms} ms</title>
                  <rect x="0" y="0" width="240" height="10" rx="3" fill="var(--sf-surface)" />
                  <rect
                    x="0"
                    y="0"
                    width={Math.max(8, (w / 100) * 240)}
                    height="10"
                    rx="3"
                    fill={
                      suite.id === "deterministic_100k"
                        ? "#059669"
                        : suite.id === "concurrent_peak_200"
                          ? "#d97706"
                          : "var(--sf-accent)"
                    }
                  />
                </svg>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
