import { AlertOctagon, CheckCircle, Cpu, Link2, ShieldOff } from "lucide-react";
import type { AgentFinding, AgentRun, SeverityLevel } from "../types/safeflow";

interface FindingsPanelProps {
  findings: AgentFinding[];
  agentRuns: AgentRun[];
  onSelectEvidenceEvent: (eventId: string) => void;
}

const SEVERITY_STYLES: Record<SeverityLevel, string> = {
  low: "bg-slate-700/60 text-slate-200 border-slate-600",
  medium: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  high: "bg-orange-500/15 text-orange-300 border-orange-500/40",
  critical: "bg-rose-500/15 text-rose-300 border-rose-500/40",
};

export function FindingsPanel({
  findings,
  agentRuns,
  onSelectEvidenceEvent,
}: FindingsPanelProps) {
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Findings & Evidence Traceability ({findings.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">INV-07 verified citations</span>
        </div>

        <div className="max-h-72 space-y-2.5 overflow-y-auto p-4">
          {findings.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              No findings recorded for this call yet.
            </p>
          ) : (
            findings.map((finding) => (
              <div
                key={finding.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${SEVERITY_STYLES[finding.severity]}`}
                    >
                      {finding.severity}
                    </span>
                    <span className="text-xs font-semibold text-slate-100">{finding.title}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      finding.verified
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {finding.verified ? (
                      <>
                        <CheckCircle className="h-3 w-3" /> Verified Evidence
                      </>
                    ) : (
                      <>
                        <ShieldOff className="h-3 w-3" /> Ungrounded
                      </>
                    )}
                  </span>
                </div>

                <p className="mt-1.5 text-xs text-slate-300">{finding.description}</p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  <span className="font-mono text-slate-500">agent:{finding.source_agent}</span>
                  <span className="font-mono text-slate-500">cat:{finding.category}</span>
                </div>

                {finding.evidence_refs_json.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {finding.evidence_refs_json.map((ref, idx) => (
                      <button
                        key={`${finding.id}-ref-${idx}`}
                        type="button"
                        onClick={() => onSelectEvidenceEvent(ref.event_id)}
                        className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
                      >
                        <Link2 className="h-3 w-3" />
                        seq #{ref.seq}: &ldquo;{ref.quote.slice(0, 48)}&rdquo;
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              LangGraph Agent Execution Runs ({agentRuns.length})
            </h3>
          </div>
        </div>
        <div className="max-h-56 space-y-2 overflow-y-auto p-4">
          {agentRuns.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              Run post-call analysis to execute the 5 specialized LangGraph agents.
            </p>
          ) : (
            agentRuns.map((run) => (
              <div
                key={run.id}
                className="flex flex-col gap-1 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-200">{run.agent_name}</span>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {run.stage}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        run.status === "completed"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {run.status}
                    </span>
                  </div>
                </div>
                {run.error_message && (
                  <p className="font-mono text-[11px] text-rose-300">{run.error_message}</p>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
