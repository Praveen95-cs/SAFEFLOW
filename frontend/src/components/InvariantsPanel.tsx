import { CheckCircle2, Lock, ShieldCheck, XCircle } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import type {
  AgentFinding,
  AuditLogEntry,
  DecisionCategory,
  HumanReview,
  HumanReviewCreatePayload,
  ReviewStatus,
  SafetyDecision,
} from "../types/safeflow";
import { formatDateTime, formatRiskScore } from "../utils/format";
import { hasValidationErrors, validateHumanReviewInput } from "../utils/formValidation";
import { formatDecisionLabel } from "../utils/humanize";
import { DecisionBadge } from "./DecisionBadge";
import { ConfirmActionBox, FormField, InlineAlert } from "./FormPrimitives";

interface InvariantsPanelProps {
  latestDecision: SafetyDecision | null;
  findings?: AgentFinding[];
  humanReviews: HumanReview[];
  auditLogs: AuditLogEntry[];
  operatorId?: string;
  busy: boolean;
  showInvariantsTable?: boolean;
  showReviewForm?: boolean;
  showAuditLogs?: boolean;
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
}

const OVERRIDE_OPTIONS: DecisionCategory[] = ["SAFE", "WARN", "BLOCK", "REVIEW"];

const REVIEW_ACTIONS: Array<{
  value: ReviewStatus;
  title: string;
  description: string;
}> = [
  {
    value: "approved",
    title: "Approve Automated Decision",
    description: "Confirm the safety verdict above and record operator sign-off.",
  },
  {
    value: "escalated",
    title: "Escalate to Compliance",
    description: "Flag this session for senior security or compliance review.",
  },
  {
    value: "overridden",
    title: "Override Automated Verdict",
    description: "Record a different decision (protected by INV-02 critical lock).",
  },
  {
    value: "pending",
    title: "Keep Open (Notes Only)",
    description: "Attach inspection notes while keeping this call in the queue.",
  },
];

export function InvariantsPanel({
  latestDecision,
  findings = [],
  humanReviews,
  auditLogs,
  operatorId = "ops-analyst",
  busy,
  showInvariantsTable = true,
  showReviewForm = true,
  showAuditLogs = true,
  onSubmitReview,
}: InvariantsPanelProps) {
  const baseId = useId();
  const [reviewerId, setReviewerId] = useState(operatorId);
  const [status, setStatus] = useState<ReviewStatus>("approved");
  const [resolutionDecision, setResolutionDecision] = useState<DecisionCategory | "">("");
  const [notes, setNotes] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    reviewerId?: string;
    resolutionDecision?: string;
    notes?: string;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setReviewerId(operatorId);
  }, [operatorId]);

  useEffect(() => {
    setConfirmPending(false);
    setSubmitError(null);
  }, [status, resolutionDecision]);

  const invariantResults = latestDecision?.invariant_results_json ?? [];
  const passedCount = invariantResults.filter((r) => r.passed).length;
  const hasVerifiedCritical = findings.some((f) => f.verified && f.severity === "critical");
  const isBusy = busy || submitting;

  async function executeSubmit() {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      await onSubmitReview({
        reviewer_id: reviewerId.trim(),
        status,
        resolution_decision:
          status === "overridden" && resolutionDecision ? resolutionDecision : null,
        notes: notes.trim(),
      });
      setNotes("");
      setResolutionDecision("");
      setFieldErrors({});
      setConfirmPending(false);
      setSubmitSuccess("Review saved to immutable audit log.");
    } catch (err) {
      setConfirmPending(false);
      setSubmitError(err instanceof Error ? err.message : "Failed to submit human review.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(null);

    const validation = validateHumanReviewInput({
      reviewerId,
      status,
      resolutionDecision,
      notes,
      findings,
    });
    setFieldErrors(validation.errors);
    if (hasValidationErrors(validation.errors)) {
      return;
    }

    if (validation.requiresConfirmation && !confirmPending) {
      setConfirmPending(true);
      return;
    }

    await executeSubmit();
  }

  return (
    <div className="space-y-4">
      {showInvariantsTable && (
        <section
          aria-label="Deterministic invariant verification results"
          className="sf-panel overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h4 className="sf-section-title text-sm">Invariant Checks (INV-01 to INV-08)</h4>
            </div>
            {latestDecision && (
              <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">
                  Pass:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {passedCount}/{invariantResults.length}
                  </strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Risk:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {formatRiskScore(latestDecision.risk_score)}
                  </strong>
                </span>
                <DecisionBadge decision={latestDecision.decision} />
              </div>
            )}
          </div>

          {invariantResults.length === 0 ? (
            <div className="px-4 py-6 text-center text-[13px] text-slate-500 dark:text-slate-400">
              No invariant checks recorded yet for this call.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>Invariant</th>
                    <th>Result</th>
                    <th>Enforcement</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {invariantResults.map((inv) => (
                    <tr key={inv.invariant_id}>
                      <td className="whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {inv.invariant_id}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {inv.invariant_name}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            inv.passed
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                          }`}
                        >
                          {inv.passed ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {inv.passed ? "PASS" : "FAIL"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        <DecisionBadge decision={inv.enforced_decision} />
                      </td>
                      <td className="text-xs text-slate-700 dark:text-slate-300">
                        {inv.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {showReviewForm && (
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="sf-subpanel space-y-3.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-200">
                <Lock className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Record Review Decision
              </div>
              {latestDecision && (
                <DecisionBadge decision={latestDecision.decision} />
              )}
            </div>

            <FormField
              id={`${baseId}-reviewer`}
              label="Reviewer ID / Name"
              required
              hint="Defaults from your header reviewer profile."
              error={fieldErrors.reviewerId}
            >
              <input
                id={`${baseId}-reviewer`}
                type="text"
                required
                aria-invalid={Boolean(fieldErrors.reviewerId)}
                aria-describedby={
                  fieldErrors.reviewerId ? `${baseId}-reviewer-error` : `${baseId}-reviewer-hint`
                }
                value={reviewerId}
                onChange={(e) => {
                  setReviewerId(e.target.value);
                  if (fieldErrors.reviewerId) {
                    setFieldErrors((prev) => ({ ...prev, reviewerId: undefined }));
                  }
                }}
                placeholder="e.g. ops-analyst"
                className="sf-input"
              />
            </FormField>

            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-slate-700 dark:text-slate-200">
                Review Decision Action <span className="text-red-600 dark:text-red-400">*</span>
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {REVIEW_ACTIONS.map((opt) => {
                  const selected = status === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`sf-touch-target flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-xs transition-colors ${
                        selected
                          ? "border-blue-500 bg-blue-50/70 dark:border-blue-600 dark:bg-blue-950/45"
                          : "border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${baseId}-action`}
                        value={opt.value}
                        checked={selected}
                        onChange={() => setStatus(opt.value)}
                        className="mt-0.5 shrink-0"
                      />
                      <span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {opt.title}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                          {opt.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {status === "overridden" && (
              <FormField
                id={`${baseId}-override-decision`}
                label="Manual Verdict"
                required
                hint={
                  hasVerifiedCritical
                    ? "Verified critical violation present — SAFE override is blocked by INV-02."
                    : "Overrides the call's current safety decision in the audit trail."
                }
                error={fieldErrors.resolutionDecision}
              >
                <select
                  id={`${baseId}-override-decision`}
                  aria-invalid={Boolean(fieldErrors.resolutionDecision)}
                  aria-describedby={
                    fieldErrors.resolutionDecision
                      ? `${baseId}-override-decision-error`
                      : `${baseId}-override-decision-hint`
                  }
                  value={resolutionDecision}
                  onChange={(e) => {
                    setResolutionDecision(e.target.value as DecisionCategory | "");
                    setFieldErrors((prev) => ({ ...prev, resolutionDecision: undefined }));
                  }}
                  className="sf-input"
                >
                  <option value="">Choose manual verdict...</option>
                  {OVERRIDE_OPTIONS.map((opt) => {
                    const inv02Blocked = opt === "SAFE" && hasVerifiedCritical;
                    return (
                      <option key={opt} value={opt} disabled={inv02Blocked}>
                        {formatDecisionLabel(opt)}
                        {inv02Blocked ? " (Blocked by INV-02)" : ""}
                      </option>
                    );
                  })}
                </select>
              </FormField>
            )}

            <FormField
              id={`${baseId}-notes`}
              label="Inspection Evidence & Rationale"
              required
              hint="Summarize the findings or transcript lines you verified."
              error={fieldErrors.notes}
            >
              <textarea
                id={`${baseId}-notes`}
                rows={3}
                required
                aria-invalid={Boolean(fieldErrors.notes)}
                aria-describedby={
                  fieldErrors.notes ? `${baseId}-notes-error` : `${baseId}-notes-hint`
                }
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  if (fieldErrors.notes) {
                    setFieldErrors((prev) => ({ ...prev, notes: undefined }));
                  }
                }}
                placeholder="e.g. Verified critical OTP request on Turn #1; confirmed Blocked verdict."
                className="sf-input min-h-[78px]"
              />
            </FormField>

            {submitError && <InlineAlert tone="error" message={submitError} />}
            {submitSuccess && <InlineAlert tone="success" message={submitSuccess} />}

            {confirmPending ? (
              <ConfirmActionBox
                danger={status === "overridden"}
                title={
                  status === "overridden"
                    ? `Confirm Manual Override to ${formatDecisionLabel(resolutionDecision || null)}?`
                    : "Confirm Compliance Escalation?"
                }
                description={
                  status === "overridden"
                    ? "This updates the call's active safety verdict and writes a permanent AuditLog entry attributed to you."
                    : "This records an escalated HumanReview entry in the immutable compliance audit trail."
                }
                confirmLabel={
                  status === "overridden" ? "Confirm Override" : "Confirm Escalation"
                }
                busy={isBusy}
                onCancel={() => setConfirmPending(false)}
                onConfirm={() => void executeSubmit()}
              />
            ) : (
              <button
                type="submit"
                disabled={isBusy}
                aria-busy={submitting}
                className="sf-btn-primary w-full sm:w-auto"
              >
                {submitting
                  ? "Recording Review..."
                  : status === "overridden" || status === "escalated"
                    ? "Review & Confirm Submission"
                    : "Save Review Sign-Off"}
              </button>
            )}
          </form>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              Review History ({humanReviews.length})
            </div>
            {humanReviews.length === 0 ? (
              <div className="sf-subpanel border-dashed p-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
                No human reviews recorded yet.
              </div>
            ) : (
              <div className="sf-subpanel max-h-[420px] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
                {humanReviews.map((rev) => (
                  <div key={rev.id} className="px-3.5 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {rev.reviewer_id} ·{" "}
                        <span className="capitalize">{rev.status}</span>
                        {rev.resolution_decision
                          ? ` → ${formatDecisionLabel(rev.resolution_decision)}`
                          : ""}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {formatDateTime(rev.created_at)}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">{rev.notes}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showAuditLogs && (
        <section aria-label="Immutable audit trail" className="sf-panel overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h4 className="sf-section-title text-sm">Audit History ({auditLogs.length})</h4>
          </div>
          {auditLogs.length === 0 ? (
            <div className="px-4 py-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
              No audit records recorded yet.
            </div>
          ) : (
            <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {log.action}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">by {log.actor}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatDateTime(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
