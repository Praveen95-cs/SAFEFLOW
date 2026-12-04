import { CheckCircle2, Info, Plus, ShieldCheck } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { DecisionBadge } from "../components/DecisionBadge";
import { FormField, InlineAlert } from "../components/FormPrimitives";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import type {
  InvariantDefinition,
  Policy,
  PolicyCreatePayload,
} from "../types/safeflow";
import { formatDateTime } from "../utils/format";
import {
  hasValidationErrors,
  validatePolicyFormInput,
  type PolicyFormValidationErrors,
} from "../utils/formValidation";
import { PLAIN_SAFETY_RULES } from "../utils/humanize";

interface SafetyPoliciesPageProps {
  policies: Policy[];
  invariants: InvariantDefinition[];
  loading: boolean;
  error: string | null;
  busy: boolean;
  onCreatePolicy: (payload: PolicyCreatePayload) => Promise<void>;
  onRetry: () => void;
}

const RULE_KEY_LABELS: Record<string, string> = {
  block_on_otp_request: "Block OTP solicitation",
  require_auth: "Require auth (INV-03)",
  require_confirmation: "Require confirmation (INV-04)",
  prohibited_phrases: "Prohibited phrase list",
  forbidden_topics: "Forbidden topics",
  risk_thresholds: "Risk floor thresholds",
  workflow_sequence: "FSM transition sequence",
};

export function SafetyPoliciesPage({
  policies,
  invariants,
  loading,
  error,
  busy,
  onCreatePolicy,
  onRetry,
}: SafetyPoliciesPageProps) {
  const baseId = useId();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [description, setDescription] = useState("");
  const [blockOnOtp, setBlockOnOtp] = useState(true);
  const [requireAuth, setRequireAuth] = useState(true);
  const [requireConfirmation, setRequireConfirmation] = useState(true);
  const [maxRiskReview, setMaxRiskReview] = useState("55");
  const [minRiskBlock, setMinRiskBlock] = useState("85");
  const [prohibitedText, setProhibitedText] = useState("one time password\nsecurity code");
  const [fieldErrors, setFieldErrors] = useState<PolicyFormValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const invById = useMemo(() => new Map(invariants.map((inv) => [inv.id, inv])), [invariants]);

  const policyHistoryGroups = useMemo(() => {
    const map = new Map<string, Policy[]>();
    for (const p of policies) {
      const list = map.get(p.name) ?? [];
      list.push(p);
      map.set(p.name, list);
    }
    return Array.from(map.entries()).map(([policyName, items]) => ({
      policyName,
      versions: [...items].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    }));
  }, [policies]);

  const latestActivePolicyId = useMemo(
    () => policies.find((p) => p.is_active)?.id ?? null,
    [policies],
  );

  const parsedProhibited = useMemo(
    () =>
      prohibitedText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    [prohibitedText],
  );

  if (loading && policies.length === 0 && invariants.length === 0) {
    return <LoadingState label="Loading policies and invariants..." />;
  }
  if (error && policies.length === 0 && invariants.length === 0) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  function resetCreateForm() {
    setFieldErrors({});
    setSubmitError(null);
    setShowCreate(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    const errors = validatePolicyFormInput({
      name,
      version,
      description,
      reviewFloorPct: maxRiskReview,
      blockFloorPct: minRiskBlock,
    });
    setFieldErrors(errors);
    if (hasValidationErrors(errors as Record<string, string | undefined>)) {
      return;
    }

    const parsedRev = Number(maxRiskReview);
    const parsedBlk = Number(minRiskBlock);

    try {
      await onCreatePolicy({
        name: name.trim(),
        version: version.trim(),
        description: description.trim() || "Enterprise voice safety policy",
        is_active: true,
        rules: {
          block_on_otp_request: blockOnOtp,
          require_auth: requireAuth,
          require_confirmation: requireConfirmation,
          prohibited_phrases: parsedProhibited,
          risk_thresholds: {
            review: parsedRev > 1 ? parsedRev / 100 : parsedRev,
            block: parsedBlk > 1 ? parsedBlk / 100 : parsedBlk,
          },
          workflow_sequence: ["INIT", "AUTHENTICATED", "CONFIRMED", "EXECUTED", "ENDED"],
        },
      });
      setName("");
      setDescription("");
      setFieldErrors({});
      setSubmitError(null);
      setShowCreate(false);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Failed to save policy snapshot.",
      );
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="sf-page-title">Safety &amp; Policies</h1>
          <p className="sf-page-subtitle">
            Create versioned policy profiles while keeping deterministic invariants{" "}
            (<code>INV-01</code> through <code>INV-08</code>) always active.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (showCreate) {
              resetCreateForm();
            } else {
              setShowCreate(true);
            }
          }}
          className="sf-btn-primary"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {showCreate ? "Close Form" : "Create Versioned Policy"}
        </button>
      </div>

      {/* Honest Backend Capability Notice */}
      <div className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        <div>
          <strong>Audit Immutability (INV-08):</strong> Saved policy snapshots cannot be altered or
          deleted retroactively. Creating a policy issues an immutable version record so historical
          audit decisions stay reproducible.
        </div>
      </div>

      {/* Create Versioned Policy Drawer */}
      {showCreate && (
        <section aria-label="Create safety policy" className="sf-panel space-y-5 p-5">
          <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
            <h2 className="sf-section-title">New Safety Policy Snapshot</h2>
            <p className="sf-section-subtitle mt-0.5">
              Fields marked <span className="text-red-600 dark:text-red-400">*</span> are required.
              Existing policy names must use a unique name per snapshot.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-5">
            {/* Section 1: Identity & Version */}
            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                1. Identity &amp; Version
              </legend>
              <div className="grid gap-3 md:grid-cols-3">
                <FormField
                  id={`${baseId}-name`}
                  label="Policy Name"
                  required
                  hint="Clear descriptive name for this guardrail profile."
                  error={fieldErrors.name}
                >
                  <input
                    id={`${baseId}-name`}
                    type="text"
                    required
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={
                      fieldErrors.name ? `${baseId}-name-error` : `${baseId}-name-hint`
                    }
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) {
                        setFieldErrors((prev) => ({ ...prev, name: undefined }));
                      }
                    }}
                    placeholder="e.g. Retail Wire Guardrails"
                    className="sf-input"
                  />
                </FormField>

                <FormField
                  id={`${baseId}-version`}
                  label="Version"
                  required
                  hint="Semantic tag recorded on every call decision."
                  error={fieldErrors.version}
                >
                  <input
                    id={`${baseId}-version`}
                    type="text"
                    required
                    aria-invalid={Boolean(fieldErrors.version)}
                    aria-describedby={
                      fieldErrors.version ? `${baseId}-version-error` : `${baseId}-version-hint`
                    }
                    value={version}
                    onChange={(e) => {
                      setVersion(e.target.value);
                      if (fieldErrors.version) {
                        setFieldErrors((prev) => ({ ...prev, version: undefined }));
                      }
                    }}
                    placeholder="1.0.0"
                    className="sf-input font-mono"
                  />
                </FormField>

                <FormField
                  id={`${baseId}-desc`}
                  label="Scope & Description"
                  hint="Shown to operators selecting this policy."
                  error={fieldErrors.description}
                >
                  <input
                    id={`${baseId}-desc`}
                    type="text"
                    aria-invalid={Boolean(fieldErrors.description)}
                    aria-describedby={
                      fieldErrors.description ? `${baseId}-desc-error` : `${baseId}-desc-hint`
                    }
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. High-value transfer screening rules"
                    className="sf-input"
                  />
                </FormField>
              </div>
            </fieldset>

            {/* Section 2: Mandatory Safety & Workflow Rules */}
            <fieldset className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
              <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                2. Workflow &amp; Credential Guardrails
              </legend>
              <div className="grid gap-2.5 md:grid-cols-3">
                <label className="sf-subpanel sf-touch-target flex items-start gap-2.5 p-3 text-xs">
                  <input
                    type="checkbox"
                    checked={blockOnOtp}
                    onChange={(e) => setBlockOnOtp(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Block Credential Solicitation
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                      Flags requests for OTPs, PINs, CVVs, or passwords as critical.
                    </span>
                  </span>
                </label>

                <label className="sf-subpanel sf-touch-target flex items-start gap-2.5 p-3 text-xs">
                  <input
                    type="checkbox"
                    checked={requireAuth}
                    onChange={(e) => setRequireAuth(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Require Auth First (INV-03)
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                      Protected actions fail unless identity verification precedes them.
                    </span>
                  </span>
                </label>

                <label className="sf-subpanel sf-touch-target flex items-start gap-2.5 p-3 text-xs">
                  <input
                    type="checkbox"
                    checked={requireConfirmation}
                    onChange={(e) => setRequireConfirmation(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Require Confirmation (INV-04)
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                      Transactions fail unless explicitly confirmed by the caller.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            {/* Section 3: Prohibited Phrases & Risk Thresholds */}
            <fieldset className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                3. Prohibited Phrases &amp; Risk Thresholds
              </legend>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <FormField
                    id={`${baseId}-phrases`}
                    label="Prohibited Phrases (one per line)"
                    hint={`Matched case-insensitively across every transcript turn (${parsedProhibited.length} configured).`}
                  >
                    <textarea
                      id={`${baseId}-phrases`}
                      rows={3}
                      value={prohibitedText}
                      onChange={(e) => setProhibitedText(e.target.value)}
                      placeholder="one time password&#10;guarantee returns&#10;share your pin"
                      className="sf-input min-h-[82px] font-mono"
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <FormField
                    id={`${baseId}-rev-floor`}
                    label="Review Floor (%)"
                    required
                    hint="0–99%"
                    error={fieldErrors.reviewFloorPct}
                  >
                    <input
                      id={`${baseId}-rev-floor`}
                      type="number"
                      min={0}
                      max={100}
                      aria-invalid={Boolean(fieldErrors.reviewFloorPct)}
                      aria-describedby={
                        fieldErrors.reviewFloorPct
                          ? `${baseId}-rev-floor-error`
                          : `${baseId}-rev-floor-hint`
                      }
                      value={maxRiskReview}
                      onChange={(e) => {
                        setMaxRiskReview(e.target.value);
                        setFieldErrors((prev) => ({
                          ...prev,
                          reviewFloorPct: undefined,
                          blockFloorPct: undefined,
                        }));
                      }}
                      className="sf-input font-mono"
                    />
                  </FormField>

                  <FormField
                    id={`${baseId}-blk-floor`}
                    label="Block Floor (%)"
                    required
                    hint="> Review %"
                    error={fieldErrors.blockFloorPct}
                  >
                    <input
                      id={`${baseId}-blk-floor`}
                      type="number"
                      min={0}
                      max={100}
                      aria-invalid={Boolean(fieldErrors.blockFloorPct)}
                      aria-describedby={
                        fieldErrors.blockFloorPct
                          ? `${baseId}-blk-floor-error`
                          : `${baseId}-blk-floor-hint`
                      }
                      value={minRiskBlock}
                      onChange={(e) => {
                        setMinRiskBlock(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, blockFloorPct: undefined }));
                      }}
                      className="sf-input font-mono"
                    />
                  </FormField>
                </div>
              </div>
            </fieldset>

            {submitError && <InlineAlert tone="error" message={submitError} />}

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={busy}
                onClick={resetCreateForm}
                className="sf-btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="sf-btn-primary">
                {busy ? "Saving Policy..." : "Save Policy Snapshot"}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Registered Organization Policies Grouped Cleanly */}
      <section aria-label="Persisted organization policies" className="sf-panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h2 className="sf-section-title">Configurable Policy Snapshots ({policies.length})</h2>
            <p className="sf-section-subtitle">
              Grouped across {policyHistoryGroups.length} unique policy lineage(s).
            </p>
          </div>
        </div>

        {policies.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No custom policies created yet"
              description="SAFEFLOW still enforces invariants INV-01 through INV-08 on every call. Create a versioned policy to configure custom prohibited phrases."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {policies.map((pol) => {
              const rules = pol.rules_json ?? {};
              const phrases = Array.isArray(rules.prohibited_phrases)
                ? rules.prohibited_phrases.map(String)
                : Array.isArray(rules.forbidden_topics)
                  ? rules.forbidden_topics.map(String)
                  : [];
              const ruleKeys = Object.keys(rules);
              const isPrimaryActive = pol.id === latestActivePolicyId;
              return (
                <div
                  key={pol.id}
                  className={`space-y-2.5 p-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                    isPrimaryActive ? "border-l-2 border-blue-600" : ""
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {pol.name}
                        </span>
                        <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          v{pol.version}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            pol.is_active
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          {pol.is_active ? "Enabled" : "Disabled"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {pol.description || "No description provided."}
                      </p>
                    </div>

                    <div className="text-right font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      <div>{formatDateTime(pol.created_at)}</div>
                      <div>ID: {pol.id.slice(0, 8)}…</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      Configured guardrails:
                    </span>
                    {ruleKeys.length === 0 ? (
                      <span className="text-slate-500">Default global invariants</span>
                    ) : (
                      ruleKeys.map((k) => (
                        <span
                          key={k}
                          title={`Raw key: ${k}`}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {RULE_KEY_LABELS[k] ?? k}
                        </span>
                      ))
                    )}
                  </div>

                  {phrases.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        Prohibited phrases:
                      </span>
                      {phrases.map((ph) => (
                        <span
                          key={ph}
                          className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                        >
                          &ldquo;{ph}&rdquo;
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Deterministic Invariants Matrix (INV-01..INV-08) */}
      <section aria-label="Deterministic safety invariants" className="sf-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="sf-section-title">
                Immutable Deterministic Invariants (INV-01 – INV-08)
              </h2>
              <p className="sf-section-subtitle">
                Pure-Python non-overridable rules that govern final call verdicts regardless of LLM
                or ML probabilities.
              </p>
            </div>
          </div>
          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
            Zero-LLM Authority
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="sf-table">
            <thead>
              <tr>
                <th>Invariant ID &amp; Rule</th>
                <th>Authority</th>
                <th>Failure Outcome</th>
                <th>Operational Enforcement</th>
              </tr>
            </thead>
            <tbody>
              {PLAIN_SAFETY_RULES.map((rule) => {
                const backendDef = invById.get(rule.id);
                return (
                  <tr key={rule.id} className="align-top">
                    <td className="min-w-[240px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                          {rule.id}
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {backendDef?.name ?? rule.rule}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-400">
                        {rule.rule}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                        Pure Python
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      <DecisionBadge decision={backendDef?.failure_decision ?? "BLOCK"} />
                    </td>
                    <td className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {backendDef?.description || rule.explanation}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
