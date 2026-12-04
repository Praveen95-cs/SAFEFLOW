import { AlertTriangle, CheckCircle2, Cpu, Play, XCircle } from "lucide-react";
import { FindingsPanel } from "../components/FindingsPanel";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type { CallReport } from "../types/safeflow";

const SPECIALIST_NAMES = [
  { key: "safety_detection", label: "1. Safety Detection Agent" },
  { key: "policy_compliance", label: "2. Policy Compliance Agent" },
  { key: "workflow_verification", label: "3. Workflow Verification Agent" },
  { key: "adversarial_detection", label: "4. Adversarial Detection Agent" },
  { key: "evidence_risk_assessment", label: "5. Evidence & Risk Assessment Agent" },
];

interface AgentAnalysisPageProps {
  report: CallReport | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  onRetry: () => void;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onJumpToEvent: (eventId: string) => void;
}

export function AgentAnalysisPage({
  report,
  loading,
  error,
  busy,
  onRetry,
  onAnalyzeCall,
  onJumpToEvent,
}: AgentAnalysisPageProps) {
  if (loading && !report) {
    return <LoadingState label="Loading multi-agent analysis..." />;
  }

  if (error && !report) {
    return <ErrorState title="Failed to load agent analysis" message={error} onRetry={onRetry} />;
  }

  if (!report) {
    return (
      <EmptyState
        title="No call selected"
        description="Select or create a call in Live Monitoring to inspect the 5 LangGraph agents."
      />
    );
  }

  const postCallRuns = report.agent_runs.filter((r) => r.stage === "post_call");
  const latestPostCallDecision = [...report.safety_decisions]
    .reverse()
    .find((d) => d.stage === "post_call");
  const disagreements = latestPostCallDecision?.disagreements_json ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div>
          <h2 className="font-mono text-sm font-bold text-slate-100">
            {report.call.external_call_id}
          </h2>
          <p className="text-xs text-slate-400">
            Five specialized LangGraph agents + deterministic invariant cross-check
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onAnalyzeCall(report.call.id)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          {postCallRuns.length > 0 ? "Re-run 5-Agent Analysis" : "Run 5-Agent Analysis"}
        </button>
      </div>

      {/* Disagreement Indicators */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2">
          <AlertTriangle
            className={`h-4 w-4 ${disagreements.length > 0 ? "text-amber-400" : "text-emerald-400"}`}
            aria-hidden="true"
          />
          <h3 className="text-sm font-semibold text-slate-100">Agent Disagreement Indicators</h3>
        </div>
        {!latestPostCallDecision ? (
          <p className="mt-2 text-xs text-slate-500">
            Run post-call analysis to evaluate cross-agent agreement and divergence.
          </p>
        ) : disagreements.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-300">
            No cross-agent disagreements detected on the latest post-call evaluation.
          </p>
        ) : (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-200">
            {disagreements.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        )}
      </section>

      {/* 5 Specialized Agent Cards */}
      <section aria-label="Five specialized agent results" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SPECIALIST_NAMES.map(({ key, label }) => {
          const matchingRuns = postCallRuns.filter((r) => r.agent_name === key);
          const latestRun = matchingRuns.length > 0 ? matchingRuns[matchingRuns.length - 1] : null;
          const agentFindings = report.findings.filter((f) => f.source_agent === key);

          return (
            <div
              key={key}
              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-slate-100">{label}</h3>
                  </div>
                  {latestRun ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        latestRun.status === "completed"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {latestRun.status === "completed" ? (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                      )}
                      {latestRun.status}
                    </span>
                  ) : (
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      NOT RUN
                    </span>
                  )}
                </div>

                {latestRun?.error_message && (
                  <p className="mt-2 rounded bg-rose-950/50 p-2 font-mono text-[11px] text-rose-300">
                    {latestRun.error_message}
                  </p>
                )}

                {latestRun?.raw_output_json && typeof latestRun.raw_output_json.summary === "string" && (
                  <p className="mt-2 text-xs text-slate-300">
                    {latestRun.raw_output_json.summary}
                  </p>
                )}

                {latestRun?.raw_output_json &&
                  typeof latestRun.raw_output_json.rationale === "string" && (
                    <p className="mt-2 text-xs text-slate-300">
                      {latestRun.raw_output_json.rationale}
                    </p>
                  )}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2.5 font-mono text-[11px] tabular-nums text-slate-400">
                <span>findings: {agentFindings.length}</span>
                <span>
                  latency:{" "}
                  {latestRun?.latency_ms !== null && latestRun?.latency_ms !== undefined
                    ? `${latestRun.latency_ms.toFixed(1)} ms`
                    : "—"}
                </span>
              </div>
            </div>
          );
        })}
      </section>

      <FindingsPanel
        findings={report.findings}
        agentRuns={report.agent_runs}
        onSelectEvidenceEvent={onJumpToEvent}
      />
    </div>
  );
}
