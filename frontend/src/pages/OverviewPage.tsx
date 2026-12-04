import { ArrowRight, Clock, PhoneCall, ShieldAlert } from "lucide-react";
import { DecisionBadge } from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type { AnalyticsOverview, PageKey } from "../types/safeflow";

interface OverviewPageProps {
  overview: AnalyticsOverview | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onInspectCall: (callId: string) => void;
  onNavigate: (page: PageKey) => void;
}

export function OverviewPage({
  overview,
  loading,
  error,
  onRetry,
  onInspectCall,
  onNavigate,
}: OverviewPageProps) {
  if (loading && !overview) {
    return <LoadingState label="Loading SAFEFLOW overview metrics..." />;
  }

  if (error && !overview) {
    return <ErrorState title="Failed to load overview" message={error} onRetry={onRetry} />;
  }

  if (!overview) {
    return (
      <EmptyState
        title="No overview data available"
        description="Connect to the SAFEFLOW backend to monitor calls and safety metrics."
      />
    );
  }

  const kpis = [
    {
      label: "Total Monitored Calls",
      value: overview.total_calls.toString(),
      sub: `${overview.active_calls} active • ${overview.analyzed_calls} analyzed`,
      accent: "text-slate-100",
    },
    {
      label: "SAFE",
      value: overview.decision_counts.SAFE.toString(),
      sub: "Compliant calls",
      accent: "text-emerald-300",
    },
    {
      label: "WARN",
      value: overview.decision_counts.WARN.toString(),
      sub: "Low/Medium advisories",
      accent: "text-amber-300",
    },
    {
      label: "BLOCK",
      value: overview.decision_counts.BLOCK.toString(),
      sub: "Halted / critical blocks",
      accent: "text-rose-300",
    },
    {
      label: "REVIEW",
      value: overview.decision_counts.REVIEW.toString(),
      sub: "Escalated / fail-closed",
      accent: "text-sky-300",
    },
    {
      label: "Critical Violations",
      value: overview.critical_violations_count.toString(),
      sub: `${overview.total_findings_count} total findings`,
      accent: overview.critical_violations_count > 0 ? "text-rose-300" : "text-slate-200",
    },
  ];

  return (
    <div className="space-y-6">
      {error && <ErrorState title="Refresh warning" message={error} onRetry={onRetry} />}

      {/* KPI Strip */}
      <section aria-label="Safety KPI summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"
          >
            <p className="text-[11px] font-medium text-slate-400">{kpi.label}</p>
            <p className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${kpi.accent}`}>
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Processing Latency Cards */}
      <section aria-label="Measured processing latency" className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-sky-500/15 p-2.5 text-sky-400">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-200">Real-Time Guardrail Latency</p>
              <p className="text-[11px] text-slate-400">
                Measured average across persisted real-time evaluations
              </p>
            </div>
          </div>
          <p className="font-mono text-xl font-bold tabular-nums text-slate-100">
            {overview.avg_realtime_latency_ms !== null
              ? `${overview.avg_realtime_latency_ms.toFixed(2)} ms`
              : "—"}
          </p>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-indigo-500/15 p-2.5 text-indigo-400">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-200">Post-Call 5-Agent Latency</p>
              <p className="text-[11px] text-slate-400">
                Measured average across LangGraph + InvariantEngine runs
              </p>
            </div>
          </div>
          <p className="font-mono text-xl font-bold tabular-nums text-slate-100">
            {overview.avg_postcall_latency_ms !== null
              ? `${overview.avg_postcall_latency_ms.toFixed(2)} ms`
              : "—"}
          </p>
        </div>
      </section>

      {overview.total_calls === 0 ? (
        <EmptyState
          title="No calls monitored yet"
          description="Register a voice-agent call and stream transcript events in Live Monitoring to populate real-time decisions, violations, and audit logs."
          action={
            <button
              type="button"
              onClick={() => onNavigate("live")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Open Live Monitoring
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Recent Monitored Calls */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/70 xl:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <div className="flex items-center gap-2">
                <PhoneCall className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-100">Recent Monitored Calls</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("live")}
                className="text-xs font-medium text-sky-400 hover:text-sky-300"
              >
                Stream Events →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-950/50 text-[11px] uppercase text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">
                      Call ID
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Agent
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Decision
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Inspect
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {overview.recent_calls.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-200">
                        {c.external_call_id}
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">{c.agent_name}</td>
                      <td className="px-4 py-2.5 uppercase text-slate-400">{c.status}</td>
                      <td className="px-4 py-2.5">
                        <DecisionBadge decision={c.current_decision} />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onInspectCall(c.id)}
                          className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Audit Activity */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/70 xl:col-span-5">
            <div className="border-b border-slate-800 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-100">Recent Audit Activity</h2>
            </div>
            <div className="max-h-96 space-y-2 overflow-y-auto p-4">
              {overview.recent_activity.length === 0 ? (
                <p className="text-xs text-slate-500">No audit activity logged yet.</p>
              ) : (
                overview.recent_activity.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-slate-200">{entry.action}</p>
                      <p className="truncate text-[11px] text-slate-400">
                        actor:{entry.actor} • {entry.resource_type}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="block font-mono text-[10px] tabular-nums text-slate-500">
                        {new Date(entry.created_at).toLocaleTimeString()}
                      </span>
                      {entry.call_id && (
                        <button
                          type="button"
                          onClick={() => onInspectCall(entry.call_id!)}
                          className="mt-0.5 text-[10px] text-sky-400 hover:text-sky-300"
                        >
                          View call
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
