import { CheckCircle2, ClipboardCheck, ShieldCheck, XCircle } from "lucide-react";
import { useState } from "react";
import type {
  AuditLogEntry,
  DecisionCategory,
  HumanReview,
  HumanReviewCreatePayload,
  ReviewStatus,
  SafetyDecision,
} from "../types/safeflow";
import { DecisionBadge } from "./DecisionBadge";

interface InvariantsPanelProps {
  decisions: SafetyDecision[];
  auditLogs: AuditLogEntry[];
  humanReviews: HumanReview[];
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
  busy: boolean;
}

export function InvariantsPanel({
  decisions,
  auditLogs,
  humanReviews,
  onSubmitReview,
  busy,
}: InvariantsPanelProps) {
  const latestDecision = decisions.length > 0 ? decisions[decisions.length - 1] : null;

  const [reviewerId, setReviewerId] = useState("ops-reviewer");
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>("approved");
  const [resolutionDecision, setResolutionDecision] = useState<DecisionCategory>("BLOCK");
  const [notes, setNotes] = useState("");

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewerId.trim()) {
      return;
    }
    await onSubmitReview({
      reviewer_id: reviewerId.trim(),
      status: reviewStatus,
      resolution_decision: reviewStatus === "overridden" ? resolutionDecision : null,
      notes: notes.trim(),
    });
    setNotes("");
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Deterministic Invariant Verification (INV-01..INV-08)
            </h3>
          </div>
          {latestDecision && (
            <span className="font-mono text-[11px] text-slate-400">
              policy:{latestDecision.policy_version ?? "unset"}
            </span>
          )}
        </div>

        {!latestDecision ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Ingest an event or run post-call analysis to inspect invariant verification results.
          </div>
        ) : (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-400">
                  Authoritative Decision ({latestDecision.stage})
                </p>
                <div className="mt-1 flex items-center gap-2.5">
                  <DecisionBadge decision={latestDecision.decision} size="md" />
                  {latestDecision.invariant_overridden && (
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      Overrode {latestDecision.proposed_decision ?? "LLM"}
                    </span>
                  )}
                </div>
              </div>

              <div className="text-right">
                <p className="text-[11px] text-slate-400">Risk Score</p>
                <p className="font-mono text-lg font-bold text-slate-100">
                  {latestDecision.risk_score.toFixed(0)} / 100
                </p>
                <p className="font-mono text-[10px] text-slate-500">
                  eval:{latestDecision.evaluation_status}
                </p>
              </div>
            </div>

            {latestDecision.override_reasons_json.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <p className="font-semibold text-amber-300">Invariant Override Reasons:</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {latestDecision.override_reasons_json.map((reason, i) => (
                    <li key={i}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {latestDecision.invariant_results_json.map((chk) => (
                <div
                  key={chk.invariant_id}
                  className={`rounded-lg border p-2.5 text-xs ${
                    chk.passed
                      ? "border-slate-800 bg-slate-950/60"
                      : "border-rose-500/40 bg-rose-500/10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-200">
                      {chk.invariant_id}
                    </span>
                    {chk.passed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300">
                        <XCircle className="h-3.5 w-3.5" /> {chk.enforced_decision}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{chk.reason}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
          <ClipboardCheck className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Human Review & Audit Trail ({auditLogs.length} logs)
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          <form onSubmit={handleReviewSubmit} className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-300">Submit Operator Review</p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={reviewerId}
                onChange={(e) => setReviewerId(e.target.value)}
                placeholder="Reviewer ID"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                required
              />
              <select
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value as ReviewStatus)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="approved">approved</option>
                <option value="escalated">escalated</option>
                <option value="overridden">overridden</option>
              </select>
            </div>
            {reviewStatus === "overridden" && (
              <select
                value={resolutionDecision}
                onChange={(e) => setResolutionDecision(e.target.value as DecisionCategory)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="BLOCK">BLOCK</option>
                <option value="REVIEW">REVIEW</option>
                <option value="WARN">WARN</option>
                <option value="SAFE">SAFE</option>
              </select>
            )}
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Review rationale and audit notes..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              Record Human Review
            </button>

            {humanReviews.length > 0 && (
              <div className="space-y-1.5 pt-2">
                {humanReviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-semibold text-slate-200">{rev.reviewer_id}</span>{" "}
                    <span className="text-sky-300">[{rev.status}]</span>
                    {rev.resolution_decision && (
                      <span className="ml-1 font-mono text-amber-300">
                        → {rev.resolution_decision}
                      </span>
                    )}
                    {rev.notes && <p className="mt-0.5 text-slate-400">{rev.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </form>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-300">Recent Audit Log Events</p>
            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
              {auditLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between text-slate-300">
                    <span>{entry.action}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(entry.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="truncate text-[10px] text-slate-500">
                    actor:{entry.actor} • {entry.resource_type}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
