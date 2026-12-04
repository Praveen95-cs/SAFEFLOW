import { AlertTriangle, Cpu, GitBranch, Info, Layers, ShieldAlert } from "lucide-react";
import { useMemo } from "react";
import { AgentLatencyBarsSvg } from "../components/Charts";
import { AgentStatusBadge, HealthStatusBadge } from "../components/DecisionBadge";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type {
  AnalyticsOverview,
  CallReport,
  DetailedSystemHealthResponse,
  GlobalFindingItem,
} from "../types/safeflow";
import { formatDateTime } from "../utils/format";
import { extractCallMlTelemetry, parseLocalMlHealth } from "../utils/observability";

interface AgentObservabilityPageProps {
  overview: AnalyticsOverview | null;
  detailedHealth: DetailedSystemHealthResponse | null;
  findings: GlobalFindingItem[];
  selectedReport: CallReport | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onInspectCall: (callId: string) => void;
}

const CANONICAL_AGENTS = [
  {
    key: "safety_detection",
    title: "1. Safety Detection Agent",
    tier: "Parallel Hybrid Screener",
    tierStyle:
      "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
    cardBorder: "border-t-2 border-t-blue-500",
    mode: "ML safety_risk + Lexical + Optional LLM",
    role: "Detects OTP/PIN/CVV/password solicitation, PII exposure, and unsafe guidance with verbatim spans.",
  },
  {
    key: "policy_compliance",
    title: "2. Policy Compliance Agent",
    tier: "Parallel Hybrid Screener",
    tierStyle:
      "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
    cardBorder: "border-t-2 border-t-blue-500",
    mode: "ML policy_violation + Policy.rules_json + Optional LLM",
    role: "Checks compliance against versioned prohibited phrases, disclosures, and operational policies.",
  },
  {
    key: "workflow_verification",
    title: "3. Workflow Verification Agent",
    tier: "Deterministic FSM · Zero LLM",
    tierStyle:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
    cardBorder: "border-t-2 border-t-emerald-600",
    mode: "Pure-Python Finite State Machine",
    role: "Verifies strict INIT → AUTHENTICATED → CONFIRMED → EXECUTED → ENDED sequence integrity.",
  },
  {
    key: "adversarial_detection",
    title: "4. Adversarial Detection Agent",
    tier: "Parallel Hybrid Screener",
    tierStyle:
      "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
    cardBorder: "border-t-2 border-t-blue-500",
    mode: "ML adversarial_intent + Pattern Guards + Optional LLM",
    role: "Detects prompt injection, jailbreak instructions, and social-engineering verification bypasses.",
  },
  {
    key: "evidence_risk_assessment",
    title: "5. Evidence & Risk Assessment Agent",
    tier: "Convergence Gatekeeper",
    tierStyle:
      "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300",
    cardBorder: "border-t-2 border-t-indigo-500",
    mode: "Deduplication, Grounding & Disagreement Audit",
    role: "Deduplicates findings, surfaces cross-agent/ML disagreements, enforces substring grounding, and proposes verdict.",
  },
] as const;

export function AgentObservabilityPage({
  overview,
  detailedHealth,
  findings,
  selectedReport,
  loading,
  error,
  onRetry,
  onInspectCall,
}: AgentObservabilityPageProps) {
  const mlHealth = useMemo(() => parseLocalMlHealth(detailedHealth), [detailedHealth]);
  const callMl = useMemo(() => extractCallMlTelemetry(selectedReport), [selectedReport]);

  const findingsByAgent = useMemo(() => {
    const counts = new Map<string, { total: number; verified: number }>();
    for (const f of findings) {
      const cur = counts.get(f.source_agent) ?? { total: 0, verified: 0 };
      cur.total += 1;
      if (f.verified) {
        cur.verified += 1;
      }
      counts.set(f.source_agent, cur);
    }
    return counts;
  }, [findings]);

  if (loading && !overview && !detailedHealth) {
    return <LoadingState label="Loading agent and ML observability..." />;
  }
  if (error && !overview && !detailedHealth) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  const metricsByAgent = new Map(
    (overview?.agent_performance ?? []).map((m) => [m.agent_name, m]),
  );
  const healthByKey = new Map(
    (detailedHealth?.components ?? []).map((c) => [c.key, c]),
  );
  const providerStatus = detailedHealth?.provider_status ?? null;
  const geminiComp = healthByKey.get("gemini_api");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="sf-page-title">AI &amp; Agent Observability</h1>
        <p className="sf-page-subtitle">
          Parallel five-agent LangGraph execution telemetry, latency comparison, local ML artifact
          verification, and optional Gemini provider status.
        </p>
      </div>

      {/* 5-Agent Parallel Topology + Latency Chart */}
      <section aria-label="Five-agent LangGraph architecture" className="sf-panel space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2 className="sf-section-title">LangGraph Five-Agent Execution Telemetry</h2>
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Agents 1–4 run in parallel → Agent 5 aggregates → Deterministic InvariantEngine decides
          </span>
        </div>

        {/* Comparative Five-Agent Latency Visualization */}
        <AgentLatencyBarsSvg metrics={overview?.agent_performance ?? []} />

        {/* Individual Cards for All 5 Agents (Clean Responsive 1 / 2 / 5 Grid) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {CANONICAL_AGENTS.map((agent) => {
            const perf = metricsByAgent.get(agent.key);
            const comp = healthByKey.get(`agent_${agent.key}`);
            const fCounts = findingsByAgent.get(agent.key) ?? { total: 0, verified: 0 };
            const okRatePct =
              perf && perf.total_runs > 0
                ? Math.round((perf.completed_runs / perf.total_runs) * 100)
                : null;

            return (
              <div
                key={agent.key}
                className={`sf-subpanel flex flex-col justify-between p-3.5 ${agent.cardBorder}`}
              >
                <div>
                  <span
                    className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${agent.tierStyle}`}
                  >
                    {agent.tier}
                  </span>
                  <h3 className="mt-2 text-[13px] font-bold text-slate-900 dark:text-white">
                    {agent.title}
                  </h3>
                  <div className="mt-2">
                    {comp ? (
                      <HealthStatusBadge status={comp.status} />
                    ) : (
                      <AgentStatusBadge status={perf?.last_status ?? "PENDING"} />
                    )}
                  </div>
                  <div className="mt-2.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                    {agent.mode}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {agent.role}
                  </p>
                </div>

                <dl className="mt-3 space-y-1.5 border-t border-slate-200 pt-2.5 text-xs tabular-nums dark:border-slate-800">
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Runs (OK/Total)</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {perf ? `${perf.completed_runs}/${perf.total_runs}` : "0/0"}
                      {okRatePct !== null ? ` (${okRatePct}%)` : ""}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Avg Latency</dt>
                    <dd className="font-mono text-slate-700 dark:text-slate-300">
                      {perf && perf.avg_latency_ms !== null
                        ? `${perf.avg_latency_ms.toFixed(1)} ms`
                        : comp?.latency_ms !== null && comp?.latency_ms !== undefined
                          ? `${comp.latency_ms.toFixed(1)} ms`
                          : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Findings</dt>
                    <dd className="font-mono text-slate-700 dark:text-slate-300">
                      {fCounts.verified}/{fCounts.total} verified
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Errors / T.O.</dt>
                    <dd
                      className={`font-mono ${
                        perf && perf.failed_runs + perf.timed_out_runs > 0
                          ? "font-semibold text-red-600 dark:text-red-400"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      {perf ? `${perf.failed_runs} / ${perf.timed_out_runs}` : "0 / 0"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="shrink-0 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      Last Success
                    </dt>
                    <dd
                      className="truncate text-right font-mono text-[11px] text-slate-600 dark:text-slate-400"
                      title={
                        perf?.last_success_at
                          ? formatDateTime(perf.last_success_at)
                          : comp?.last_success_at
                            ? formatDateTime(comp.last_success_at)
                            : undefined
                      }
                    >
                      {perf?.last_success_at
                        ? formatDateTime(perf.last_success_at)
                        : comp?.last_success_at
                          ? formatDateTime(comp.last_success_at)
                          : "Never"}
                    </dd>
                  </div>
                  {perf?.last_error_message && (
                    <div className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                      {perf.last_error_message}
                    </div>
                  )}
                </dl>
              </div>
            );
          })}
        </div>
      </section>

      {/* Local ML Verification + Optional Gemini Status */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section
          aria-label="Local ML model status and head telemetry"
          className="sf-panel space-y-4 p-5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="sf-section-title">
                Local Offline ML Screener (<code className="font-mono text-xs">safeflow-local-ml</code>)
              </h2>
            </div>
            <HealthStatusBadge status={mlHealth.status} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            <div className="sf-subpanel min-w-0 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Model Version</div>
              <div className="mt-1 break-words font-mono text-xs font-bold text-slate-900 dark:text-white">
                {mlHealth.modelVersion ?? "Unavailable"}
              </div>
            </div>
            <div className="sf-subpanel min-w-0 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Availability</div>
              <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white">
                {mlHealth.available ? "Loaded & Verified" : mlHealth.enabled ? "Unavailable" : "Disabled"}
              </div>
            </div>
            <div className="sf-subpanel min-w-0 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Artifact Integrity</div>
              <div
                className="mt-1 break-all font-mono text-xs text-slate-800 dark:text-slate-200"
                title={mlHealth.sha256Prefix ? `sha256:${mlHealth.sha256Prefix}` : undefined}
              >
                {mlHealth.sha256Prefix ? `sha256:${mlHealth.sha256Prefix}` : "Not verified"}
              </div>
            </div>
            <div className="sf-subpanel min-w-0 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Load / Init Latency</div>
              <div className="mt-1 font-mono text-xs text-slate-800 tabular-nums dark:text-slate-200">
                {mlHealth.loadLatencyMs !== null ? `${mlHealth.loadLatencyMs.toFixed(2)} ms` : "—"}
              </div>
            </div>
          </div>

          <div className="sf-subpanel px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
            {mlHealth.message}
          </div>

          {/* Head Probabilities & Uncertainty Signals */}
          <div className="border-t border-slate-200 pt-3.5 dark:border-slate-800">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Call-Level ML Head Probabilities &amp; Uncertainty Signals
              </h3>
              {selectedReport && (
                <button
                  type="button"
                  onClick={() => onInspectCall(selectedReport.call.id)}
                  className="font-mono text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                >
                  Source: {selectedReport.call.external_call_id} →
                </button>
              )}
            </div>

            {!selectedReport ? (
              <EmptyState
                title="No inspected call selected"
                description="Inspect or analyze a call in Call Monitoring to view persisted head probabilities and ML uncertainty escalations."
              />
            ) : callMl.signals.length === 0 ? (
              <div className="sf-subpanel flex items-start gap-2 border-dashed p-3 text-xs text-slate-500 dark:text-slate-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span>
                  Selected call <strong>{selectedReport.call.external_call_id}</strong> does not yet
                  contain persisted post-call <code>ml_signal</code> outputs in{" "}
                  <code>AgentRun.raw_output_json</code>.
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  {callMl.signals.map((sig) => {
                    const pct =
                      sig.maxProbability !== null ? Math.round(sig.maxProbability * 100) : 0;
                    const barTone =
                      sig.maxRegion === "HIGH_CONFIDENCE_VIOLATION"
                        ? "bg-red-600"
                        : sig.maxRegion === "UNCERTAIN_REVIEW"
                          ? "bg-amber-500"
                          : "bg-emerald-600";
                    return (
                      <div key={`${sig.agentKey}-${sig.domain}`} className="sf-subpanel min-w-0 p-3 text-xs">
                        <div className="font-mono text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
                          {sig.domain ?? sig.agentKey}
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between gap-2">
                          <span className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                            {sig.maxProbability !== null
                              ? `${(sig.maxProbability * 100).toFixed(1)}%`
                              : "—"}
                          </span>
                          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {sig.maxRegion ?? "UNKNOWN"}
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-sm bg-slate-200 dark:bg-slate-800">
                          <div
                            className={`h-full ${barTone}`}
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {callMl.uncertainties.length > 0 ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1 dark:border-amber-800 dark:bg-amber-950/40">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      Recorded ML Uncertainty Escalations ({callMl.uncertainties.length})
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-amber-800 dark:text-amber-300">
                      {callMl.uncertainties.map((u, idx) => (
                        <li key={idx}>{u}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    No ungrounded ML uncertainty warnings recorded on this call.
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Optional Gemini AI Provider Card */}
        <section
          aria-label="Optional Gemini provider telemetry"
          className="sf-panel flex flex-col justify-between space-y-4 p-5 lg:col-span-5"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <h2 className="sf-section-title">Gemini LLM Provider (Optional)</h2>
              </div>
              {geminiComp ? (
                <HealthStatusBadge status={geminiComp.status} />
              ) : (
                <HealthStatusBadge status="Unavailable" />
              )}
            </div>

            <div className="sf-subpanel p-3 text-xs text-slate-700 dark:text-slate-300">
              <strong>Zero-Key Guarantee:</strong> Gemini is strictly optional. When{" "}
              <code>LLM_PROVIDER=local_ml</code> is active, all 5 LangGraph agents and{" "}
              <code>INV-01..08</code> run locally without external keys. When enabled, quota
              exhaustion or timeouts fail closed to <code>REVIEW</code>.
            </div>

            <dl className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              <div className="flex justify-between py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">Active Provider Mode</dt>
                <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                  {providerStatus?.provider ?? "unknown"} ({providerStatus?.routing_mode ?? "—"})
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">Configured Model</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200">
                  {providerStatus?.model_name ?? detailedHealth?.gemini_model ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">Gemini Keys Configured</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200">
                  {detailedHealth?.gemini_configured
                    ? `${providerStatus?.configured_key_count ?? 1} key(s)`
                    : "None (Offline Mode)"}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-slate-500 dark:text-slate-400">Provider Requests / Fallbacks</dt>
                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {providerStatus
                    ? `${providerStatus.request_count} req / ${providerStatus.fallback_count} fallback`
                    : "0 / 0"}
                </dd>
              </div>
            </dl>

            {geminiComp && (
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {geminiComp.message}
              </p>
            )}
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <ShieldAlert className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              Fail-Closed Architecture Note
            </div>
            <p className="mt-1 leading-relaxed">
              <code>INV-06</code> overrides any provisional <code>SAFE</code> output to{" "}
              <code>REVIEW</code> whenever any agent reports <code>FAILED</code> or{" "}
              <code>TIMED_OUT</code>.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
