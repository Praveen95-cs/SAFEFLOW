import { ArrowRight, CheckCircle2, GitBranch, XCircle } from "lucide-react";
import { DecisionBadge } from "../components/DecisionBadge";
import { FindingsPanel } from "../components/FindingsPanel";
import { InvariantsPanel } from "../components/InvariantsPanel";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { TranscriptTimeline } from "../components/TranscriptTimeline";
import type {
  CallReport,
  ConversationEvent,
  HumanReviewCreatePayload,
} from "../types/safeflow";

interface CallDetailsPageProps {
  report: CallReport | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  highlightedEventId: string | null;
  onSelectEvidenceEvent: (eventId: string) => void;
  onReplayEvent: (event: ConversationEvent) => Promise<void>;
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
  onRetry: () => void;
}

export function CallDetailsPage({
  report,
  loading,
  error,
  busy,
  highlightedEventId,
  onSelectEvidenceEvent,
  onReplayEvent,
  onSubmitReview,
  onRetry,
}: CallDetailsPageProps) {
  if (loading && !report) {
    return <LoadingState label="Loading call details and audit report..." />;
  }

  if (error && !report) {
    return <ErrorState title="Failed to load call details" message={error} onRetry={onRetry} />;
  }

  if (!report) {
    return (
      <EmptyState
        title="No call selected"
        description="Select a monitored call from the top switcher or Overview table to inspect its full transcript, workflow transitions, and audit report."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Call Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-base font-bold text-slate-100">
              {report.call.external_call_id}
            </h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-300">
              {report.call.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            UUID: <span className="font-mono text-slate-300">{report.call.id}</span> • Agent:{" "}
            {report.call.agent_name} • Policy:{" "}
            {report.policy
              ? `${report.policy.name} v${report.policy.version}`
              : "safeflow-baseline (default-1.0.0)"}
          </p>
        </div>
        <DecisionBadge decision={report.call.current_decision} size="md" />
      </section>

      {/* Workflow State Transitions */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-100">
              Deterministic Workflow State Transitions ({report.workflow_transitions.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">INV-03 & INV-04 state machine</span>
        </div>

        <div className="p-4">
          {report.workflow_transitions.length === 0 ? (
            <p className="text-xs text-slate-500">No events recorded to trace workflow states.</p>
          ) : (
            <ol className="space-y-2">
              {report.workflow_transitions.map((t) => (
                <li
                  key={`${t.event_id}-${t.seq}`}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    t.compliant
                      ? "border-slate-800 bg-slate-950/60"
                      : "border-rose-500/40 bg-rose-950/30"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
                      #{t.seq}
                    </span>
                    <span className="font-mono text-slate-300">{t.event_type}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
                      {t.from_stage}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      <strong className="text-slate-200">{t.to_stage}</strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-300">{t.note}</span>
                    {t.compliant ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-label="Compliant" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-400" aria-label="Violation" />
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      {/* Full Transcript */}
      <TranscriptTimeline
        events={report.events}
        highlightedEventId={highlightedEventId}
        onReplayEvent={(evt) => void onReplayEvent(evt)}
        busy={busy}
      />

      {/* Violations, Risk Assessment & Final Audit Report */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <FindingsPanel
          findings={report.findings}
          agentRuns={report.agent_runs}
          onSelectEvidenceEvent={onSelectEvidenceEvent}
        />
        <InvariantsPanel
          decisions={report.safety_decisions}
          auditLogs={report.audit_logs}
          humanReviews={report.human_reviews}
          onSubmitReview={onSubmitReview}
          busy={busy}
        />
      </div>
    </div>
  );
}
