import { CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useMemo } from "react";
import {
  DecisionBadge,
  ProcessingStatusBadge,
} from "../components/DecisionBadge";
import { FindingsPanel } from "../components/FindingsPanel";
import { InvariantsPanel } from "../components/InvariantsPanel";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { TranscriptTimeline } from "../components/TranscriptTimeline";
import type {
  Call,
  CallReport,
  GlobalFindingItem,
  HumanReviewCreatePayload,
} from "../types/safeflow";
import { formatDateTime, formatRiskScore } from "../utils/format";
import { buildFinalResultExplanation } from "../utils/humanize";
import { buildReviewQueue } from "../utils/observability";

interface HumanReviewPageProps {
  calls: Call[];
  globalFindings: GlobalFindingItem[];
  selectedCallId: string | null;
  report: CallReport | null;
  loadingCalls: boolean;
  loadingReport: boolean;
  error: string | null;
  busy: boolean;
  operatorId: string;
  highlightedEventId: string | null;
  onSelectCall: (callId: string) => void;
  onSelectEvidenceEvent: (eventId: string) => void;
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
  onOpenInvestigation: (callId: string) => void;
  onRetry: () => void;
}

export function HumanReviewPage({
  calls,
  globalFindings,
  selectedCallId,
  report,
  loadingCalls,
  loadingReport,
  error,
  busy,
  operatorId,
  highlightedEventId,
  onSelectCall,
  onSelectEvidenceEvent,
  onSubmitReview,
  onOpenInvestigation,
  onRetry,
}: HumanReviewPageProps) {
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  const { pendingQueue, completedHistory } = useMemo(
    () => buildReviewQueue(calls, globalFindings),
    [calls, globalFindings],
  );

  if (loadingCalls && calls.length === 0) {
    return <LoadingState label="Loading human review queue..." />;
  }
  if (error && calls.length === 0) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  const latestDecision = report?.latest_decision ?? report?.safety_decisions[0] ?? null;
  const explanation = report ? buildFinalResultExplanation(report) : null;
  const failedInvariants = (latestDecision?.invariant_results_json ?? []).filter(
    (inv) => !inv.passed,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="sf-page-title">Human Review Queue</h1>
          <p className="sf-page-subtitle">
            Triage escalated, blocked, or incomplete evaluations. Manual reviews persist alongside
            the immutable automated verdict (<code>AuditLog</code> + <code>HumanReview</code>).
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs tabular-nums">
          <span className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1 font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            {pendingQueue.length} Queue Case{pendingQueue.length === 1 ? "" : "s"}
          </span>
          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
            {completedHistory.length} Cleared Calls
          </span>
        </div>
      </div>

      {calls.length === 0 ? (
        <EmptyState
          title="No calls in queue"
          description="Monitor a call or run evaluation workflows to populate cases requiring operator review."
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Column: Prioritized Attention Queue */}
          <section
            aria-label="Cases awaiting human review"
            className="sf-panel overflow-hidden lg:col-span-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <h2 className="sf-section-title text-sm">
                  Attention Queue ({pendingQueue.length})
                </h2>
              </div>
            </div>

            {pendingQueue.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-[13px] text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                All calls have completed cleanly as SAFE.
              </div>
            ) : (
              <div className="max-h-[680px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {pendingQueue.map((item) => {
                  const selected = item.call.id === selectedCallId;
                  return (
                    <button
                      key={item.call.id}
                      type="button"
                      onClick={() => onSelectCall(item.call.id)}
                      className={`sf-touch-target w-full border-l-2 px-4 py-3 text-left transition-colors ${
                        selected
                          ? "border-blue-600 bg-blue-50/80 dark:bg-blue-950/50"
                          : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {item.call.external_call_id}
                        </span>
                        <DecisionBadge decision={item.call.current_decision} />
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                        {item.topReason}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        <span>
                          {item.findingsCount} findings ({item.criticalCount} critical)
                        </span>
                        <ProcessingStatusBadge status={item.call.processing_status} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right Column: Decision-First Case Workspace */}
          <div className="space-y-4 lg:col-span-8">
            {loadingReport && !report ? (
              <LoadingState label="Loading case evidence and audit trail..." />
            ) : !report ? (
              <EmptyState
                title="Select a case from the queue"
                description="Choose any call from the Attention Queue to inspect its automated decision, triggering findings, and submit an operator sign-off."
              />
            ) : (
              <>
                <section aria-label="Automated verdict summary" className="sf-panel space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                          {report.call.external_call_id}
                        </span>
                        <DecisionBadge decision={report.call.current_decision} size="md" />
                        <ProcessingStatusBadge status={report.call.processing_status} />
                        {latestDecision && (
                          <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            Risk: {formatRiskScore(latestDecision.risk_score)}
                          </span>
                        )}
                        {failedInvariants.length > 0 && (
                          <span className="rounded-md border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300">
                            Failed: {failedInvariants.map((i) => i.invariant_id).join(", ")}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                        Voice Agent: <strong>{report.call.agent_name}</strong> · Policy:{" "}
                        <span className="font-mono">
                          {latestDecision?.policy_name ?? report.policy?.name ?? "Default"} (v
                          {latestDecision?.policy_version ?? report.policy?.version ?? "—"})
                        </span>{" "}
                        · Recorded {formatDateTime(report.call.created_at)}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenInvestigation(report.call.id)}
                      className="sf-btn-secondary"
                    >
                      Open Full Call Trace
                    </button>
                  </div>

                  {explanation && (
                    <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/40">
                      <div className="font-semibold text-amber-900 dark:text-amber-200">
                        Automated Pipeline Output ({explanation.headline})
                      </div>
                      <p className="mt-1 leading-relaxed text-amber-800 dark:text-amber-300">
                        {explanation.explanation}
                      </p>
                    </div>
                  )}

                  <div className="sf-subpanel flex items-start gap-2.5 p-3 text-xs text-slate-700 dark:text-slate-300">
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400"
                      aria-hidden="true"
                    />
                    <span>
                      <strong>INV-02 Authoritative Override Guardrail:</strong> Attempting to
                      downgrade a verified <code>CRITICAL</code> finding to <code>SAFE</code> is
                      blocked automatically by the backend deterministic gate.
                    </span>
                  </div>
                </section>

                {/* Triggering Findings & Supporting Quotes (Directly Visible Before Sign-Off) */}
                <section aria-label="Case findings and transcript evidence" className="space-y-2.5">
                  <h3 className="sf-section-title text-sm">
                    Detected Findings &amp; Supporting Transcript Quotes ({report.findings.length})
                  </h3>
                  <FindingsPanel
                    findings={report.findings}
                    onJumpToEvent={(eventId) => {
                      setTranscriptOpen(true);
                      onSelectEvidenceEvent(eventId);
                    }}
                    hasFailedChecks={report.latest_agent_runs.some(
                      (r) => r.normalized_status === "FAILED" || r.normalized_status === "TIMED_OUT",
                    )}
                    emptyRunYet={report.latest_agent_runs.length === 0}
                  />
                </section>

                {/* Operator Action Form & Review History */}
                <section aria-label="Submit human review" className="sf-panel p-4">
                  <h3 className="sf-section-title mb-3 text-sm">
                    Human Operator Action &amp; Sign-Off History
                  </h3>
                  <InvariantsPanel
                    latestDecision={latestDecision}
                    findings={report.findings}
                    humanReviews={report.human_reviews}
                    auditLogs={report.audit_logs}
                    operatorId={operatorId}
                    busy={busy}
                    showInvariantsTable={false}
                    showReviewForm={true}
                    showAuditLogs={false}
                    onSubmitReview={onSubmitReview}
                  />
                </section>

                {/* Collapsible Transcript Context */}
                <section aria-label="Transcript context" className="sf-panel overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={transcriptOpen}
                    onClick={() => setTranscriptOpen((v) => !v)}
                    className="sf-touch-target flex min-h-[44px] w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Conversation Transcript Context ({report.events.length} turn
                        {report.events.length === 1 ? "" : "s"})
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Expand or click any finding quote above to inspect surrounding turns.
                      </div>
                    </div>
                    {transcriptOpen ? (
                      <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    )}
                  </button>

                  {transcriptOpen && (
                    <div className="border-t border-slate-200 p-3 dark:border-slate-800">
                      <TranscriptTimeline
                        events={report.events}
                        highlightedEventId={highlightedEventId}
                        compact
                      />
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
