import { BarChart3, Clock, Cpu, ShieldAlert } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type { AnalyticsOverview } from "../types/safeflow";

interface AnalyticsPageProps {
  overview: AnalyticsOverview | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function AnalyticsPage({ overview, loading, error, onRetry }: AnalyticsPageProps) {
  if (loading && !overview) {
    return <LoadingState label="Computing live analytics from SQLite..." />;
  }

  if (error && !overview) {
    return <ErrorState title="Failed to load analytics" message={error} onRetry={onRetry} />;
  }

  if (!overview || overview.total_calls === 0) {
    return (
      <EmptyState
        title="No analytics data recorded yet"
        description="Analytics charts and agent performance metrics are calculated strictly from real monitored calls, findings, and agent runs. Stream a call in Live Monitoring to begin."
      />
    );
  }

  const maxVolume = Math.max(1, ...overview.call_volume.map((v) => v.total));
  const maxViolations = Math.max(1, ...overview.violation_distribution.map((v) => v.count));
  const maxAgentLatency = Math.max(
    1,
    ...overview.agent_performance.map((a) => a.avg_latency_ms ?? 0),
  );

  return (
    <div className="space-y-6">
      {error && <ErrorState title="Analytics refresh notice" message={error} onRetry={onRetry} />}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Call Volume */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">Call Volume by Date</h2>
          </div>

          <div className="mt-4 space-y-3">
            {overview.call_volume.map((pt) => {
              const pct = Math.round((pt.total / maxVolume) * 100);
              return (
                <div key={pt.date} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="text-slate-300">{pt.date}</span>
                    <span className="text-slate-400">
                      {pt.total} calls (S:{pt.SAFE} W:{pt.WARN} R:{pt.REVIEW} B:{pt.BLOCK})
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-sky-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Violation Distribution */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-rose-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">Violation Distribution</h2>
          </div>

          {overview.violation_distribution.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">No violations recorded across calls yet.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {overview.violation_distribution.map((item) => {
                const pct = Math.round((item.count / maxViolations) * 100);
                const barColor =
                  item.severity === "critical"
                    ? "bg-rose-500"
                    : item.severity === "high"
                      ? "bg-orange-500"
                      : "bg-amber-500";
                return (
                  <div key={`${item.category}-${item.severity}`} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-200">
                        {item.category}{" "}
                        <span className="text-[10px] uppercase text-slate-400">
                          [{item.severity}]
                        </span>
                      </span>
                      <span className="text-slate-400">
                        {item.count} ({item.verified_count} verified)
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Processing Latency */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-100">
            Measured Processing Latency Breakdown
          </h2>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
            <p className="text-xs text-slate-400">Real-Time Guardrail Mean</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-sky-300">
              {overview.avg_realtime_latency_ms !== null
                ? `${overview.avg_realtime_latency_ms.toFixed(2)} ms`
                : "—"}
            </p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
            <p className="text-xs text-slate-400">Post-Call 5-Agent Graph Mean</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-indigo-300">
              {overview.avg_postcall_latency_ms !== null
                ? `${overview.avg_postcall_latency_ms.toFixed(2)} ms`
                : "—"}
            </p>
          </div>
        </div>

        {overview.agent_performance.length > 0 && (
          <div className="mt-4 space-y-2.5">
            {overview.agent_performance.map((agent) => {
              const lat = agent.avg_latency_ms ?? 0;
              const pct = lat > 0 ? Math.max(4, Math.round((lat / maxAgentLatency) * 100)) : 0;
              return (
                <div key={agent.agent_name} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="text-slate-300">{agent.agent_name}</span>
                    <span className="text-slate-400">
                      {agent.avg_latency_ms !== null ? `${agent.avg_latency_ms.toFixed(2)} ms` : "—"}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-indigo-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Agent Performance Table */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
          <Cpu className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-100">Agent Execution Performance</h2>
        </div>

        {overview.agent_performance.length === 0 ? (
          <p className="p-4 text-xs text-slate-500">
            No LangGraph agent runs recorded yet. Trigger post-call analysis on a call.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/50 text-[11px] uppercase text-slate-400">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Agent
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Total Runs
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Completed
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Failed
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Timed Out
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Completion Rate
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Avg Latency
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
                {overview.agent_performance.map((row) => {
                  const rate =
                    row.total_runs > 0
                      ? `${Math.round((row.completed_runs / row.total_runs) * 100)}%`
                      : "—";
                  return (
                    <tr key={row.agent_name} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-slate-200">
                        {row.agent_name}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-300">{row.total_runs}</td>
                      <td className="px-4 py-2.5 text-right text-emerald-300">
                        {row.completed_runs}
                      </td>
                      <td className="px-4 py-2.5 text-right text-rose-300">{row.failed_runs}</td>
                      <td className="px-4 py-2.5 text-right text-amber-300">
                        {row.timed_out_runs}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-200">{rate}</td>
                      <td className="px-4 py-2.5 text-right text-slate-300">
                        {row.avg_latency_ms !== null ? `${row.avg_latency_ms.toFixed(2)} ms` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
