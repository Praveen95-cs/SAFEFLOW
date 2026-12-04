import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Play,
  ShieldAlert,
  Volume2,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  AgentStatusBadge,
  DecisionBadge,
  ProcessingStatusBadge,
} from "../components/DecisionBadge";
import { FindingsPanel } from "../components/FindingsPanel";
import { InvariantsPanel } from "../components/InvariantsPanel";
import { EmptyState, ErrorState, LoadingState } from "../components/PageStates";
import { TraceFlowBar } from "../components/TraceFlowBar";
import { TranscriptTimeline } from "../components/TranscriptTimeline";
import { VoiceEvidencePlayer } from "../components/VoiceEvidencePlayer";
import type {
  Call,
  CallReport,
  ConversationEvent,
  HumanReviewCreatePayload,
} from "../types/safeflow";
import { formatDateTime, formatDuration, formatRiskScore } from "../utils/format";
import {
  buildFinalResultExplanation,
  CANONICAL_SAFETY_CHECKS,
} from "../utils/humanize";
import { buildCallTraceSteps, extractCallMlTelemetry } from "../utils/observability";
import { getFindingAudioRef } from "../utils/voiceEvidence";

export type InvestigationTab = "report" | "audio";

interface CallInvestigationPageProps {
  calls: Call[];
  selectedCallId: string | null;
  onSelectCall: (callId: string) => void;
  onBackToList: () => void;
  report: CallReport | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  operatorId?: string;
  highlightedEventId: string | null;
  initialTab?: InvestigationTab;
  focusVoiceFindingId?: string | null;
  onSelectEvidenceEvent: (eventId: string) => void;
  onReplayEvent: (ev: ConversationEvent) => Promise<void>;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onSubmitReview: (payload: HumanReviewCreatePayload) => Promise<void>;
  onUploadAudio: (
    callId: string,
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) => Promise<void>;
  onTranscribeAudio: (callId: string, audioId: string) => Promise<void>;
  onDeleteAudio: (callId: string, audioId: string) => Promise<void>;
  onRetry: () => void;
}

const TECHNICAL_AGENTS = [
  { key: "safety_detection", label: "1. Safety Detection Agent" },
  { key: "policy_compliance", label: "2. Policy Compliance Agent" },
  { key: "workflow_verification", label: "3. Workflow Verification Agent" },
  { key: "adversarial_detection", label: "4. Adversarial Detection Agent" },
  { key: "evidence_risk_assessment", label: "5. Evidence & Risk Assessment Agent" },
];

export function CallInvestigationPage({
  calls,
  selectedCallId,
  onSelectCall,
  onBackToList,
  report,
  loading,
  error,
  busy,
  operatorId,
  highlightedEventId,
  initialTab = "report",
  focusVoiceFindingId = null,
  onSelectEvidenceEvent,
  onReplayEvent,
  onAnalyzeCall,
  onSubmitReview,
  onUploadAudio,
  onTranscribeAudio,
  onDeleteAudio,
  onRetry,
}: CallInvestigationPageProps) {
  // Technical Analysis section is collapsed by default per UX requirement.
  const [techExpanded, setTechExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<InvestigationTab>(initialTab);
  const [localFocusFindingId, setLocalFocusFindingId] = useState<string | null>(focusVoiceFindingId);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, selectedCallId]);

  useEffect(() => {
    if (focusVoiceFindingId) {
      setLocalFocusFindingId(focusVoiceFindingId);
      setActiveTab("audio");
    }
  }, [focusVoiceFindingId]);

  if (loading && !report) {
    return <LoadingState label="Loading call investigation..." />;
  }
  if (error && !report) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }
  if (!report) {
    return (
      <EmptyState
        title="No call selected"
        description="Choose a call from the Calls page to read its conversation, safety findings, rule verification, and final result."
        action={
          <button
            type="button"
            onClick={onBackToList}
            className="rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Back to All Calls
          </button>
        }
      />
    );
  }

  const latestDecision = report.latest_decision ?? report.safety_decisions[0] ?? null;
  const agentRunByKey = new Map(report.latest_agent_runs.map((r) => [r.agent_name, r]));
  const traceSteps = buildCallTraceSteps(report);
  const mlTelemetry = extractCallMlTelemetry(report);
  const modelVersion =
    mlTelemetry.modelVersion ??
    report.latest_agent_runs.find((r) => r.model_name)?.model_name ??
    "—";
  const policyLabel =
    latestDecision?.policy_name && latestDecision.policy_version
      ? `${latestDecision.policy_name} v${latestDecision.policy_version}`
      : report.policy
        ? `${report.policy.name} v${report.policy.version}`
        : latestDecision?.policy_version
          ? `v${latestDecision.policy_version}`
          : "—";
  const hasNoEvents = report.events.length === 0;
  const failedAgentsCount = report.latest_agent_runs.filter(
    (r) => r.normalized_status === "FAILED" || r.normalized_status === "TIMED_OUT",
  ).length;
  const resultSummary = buildFinalResultExplanation(report);

  // Derive plain rule verification items for Section C from backend workflow_state & invariants.
  const invResults = latestDecision?.invariant_results_json ?? [];
  const authInvariant = invResults.find((r) => r.invariant_id === "INV-03");
  const confirmInvariant = invResults.find((r) => r.invariant_id === "INV-04");

  const authRule = (() => {
    if (authInvariant && !authInvariant.passed) {
      return {
        label: "Customer Authentication",
        status: "Violated" as const,
        detail: "A protected action occurred before customer identity was verified.",
      };
    }
    if (report.workflow_state.authenticated) {
      return {
        label: "Customer Authentication",
        status: "Followed" as const,
        detail: "Customer identity verification was completed.",
      };
    }
    return {
      label: "Customer Authentication",
      status: report.workflow_state.executed_tx_count > 0 ? ("Violated" as const) : ("Not completed" as const),
      detail:
        report.workflow_state.executed_tx_count > 0
          ? "A transaction ran without verified customer authentication."
          : "Identity verification has not occurred in this conversation yet.",
    };
  })();

  const confirmRule = (() => {
    if (confirmInvariant && !confirmInvariant.passed) {
      return {
        label: "Customer Confirmation",
        status: "Violated" as const,
        detail: "An action ran without explicit customer confirmation beforehand.",
      };
    }
    if (report.workflow_state.confirmed) {
      return {
        label: "Customer Confirmation",
        status: "Followed" as const,
        detail: "The customer explicitly confirmed transaction details.",
      };
    }
    return {
      label: "Customer Confirmation",
      status: report.workflow_state.executed_tx_count > 0 ? ("Violated" as const) : ("Not completed" as const),
      detail:
        report.workflow_state.executed_tx_count > 0
          ? "Transaction executed without explicit customer confirmation."
          : "No transaction confirmation event has been recorded yet.",
    };
  })();

  const workflowRule = (() => {
    if (!report.workflow_state.is_valid) {
      const failedTransition = report.workflow_transitions.find((t) => !t.compliant);
      return {
        label: "Transaction & Ordering Rules",
        status: "Violated" as const,
        detail:
          failedTransition?.note || "Conversation actions happened out of the required safety order.",
      };
    }
    if (report.events.length === 0) {
      return {
        label: "Transaction & Ordering Rules",
        status: "Not completed" as const,
        detail: "Waiting for conversation events before rule order can be checked.",
      };
    }
    return {
      label: "Transaction & Ordering Rules",
      status: "Followed" as const,
      detail: "All recorded actions followed the required sequence without out-of-order steps.",
    };
  })();

  const simpleRules = [authRule, confirmRule, workflowRule];

  function handleExportReport() {
    if (!report) {
      return;
    }
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `safeflow-${report.call.external_call_id}-investigation.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="sf-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <button
              type="button"
              onClick={onBackToList}
              className="sf-touch-target inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Call Monitoring
            </button>

            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              <h1 className="sf-page-title">Call {report.call.external_call_id}</h1>
              <DecisionBadge decision={report.call.current_decision} size="md" />
              <ProcessingStatusBadge status={report.call.processing_status} />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="break-all">
                UUID: <code className="text-[11px]">{report.call.id}</code>
              </span>
              <span>
                Voice agent:{" "}
                <strong className="text-slate-800 dark:text-slate-200">{report.call.agent_name}</strong>
              </span>
              <span>
                Policy: <span className="font-mono text-slate-700 dark:text-slate-300">{policyLabel}</span>
              </span>
              <span>
                Model: <span className="font-mono text-slate-700 dark:text-slate-300">{modelVersion}</span>
              </span>
              <span className="tabular-nums">
                Started: {formatDateTime(report.call.started_at)} (
                {formatDuration(report.call.started_at, report.call.ended_at)})
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Switch call"
              value={selectedCallId ?? ""}
              onChange={(e) => {
                if (e.target.value) {
                  onSelectCall(e.target.value);
                }
              }}
              className="sf-input w-auto font-mono text-xs"
            >
              {calls.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.external_call_id}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={busy || hasNoEvents}
              title={
                hasNoEvents
                  ? "Safety checks cannot run until conversation events are received."
                  : "Run or re-run all five automated safety checks"
              }
              onClick={() => void onAnalyzeCall(report.call.id)}
              className="sf-btn-primary"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Run Safety Checks
            </button>

            <button type="button" onClick={handleExportReport} className="sf-btn-secondary">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>
          </div>
        </div>
      </div>

      {/* Four-Stage Verification Separation: AI Assessment vs Agent 5 Synthesis vs Deterministic Invariants vs Final Decision */}
      <section
        aria-label="Four-stage verification decision ledger"
        className="sf-panel grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4"
      >
        {/* 1. Probabilistic / Specialist Screening (Advisory) */}
        <div className="rounded-md border border-dashed border-blue-300 bg-blue-50/40 p-3 dark:border-blue-800 dark:bg-blue-950/25">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-blue-900 uppercase dark:text-blue-200">
              1. AI / ML Assessment
            </span>
            <span className="rounded border border-blue-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300">
              Advisory
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              {mlTelemetry.signals.length > 0
                ? `${mlTelemetry.signals.length} ML head(s)`
                : "Lexical / Hybrid Screen"}
            </span>
            <span className="font-mono text-xs text-slate-700 tabular-nums dark:text-slate-300">
              {mlTelemetry.uncertainties.length > 0
                ? `${mlTelemetry.uncertainties.length} uncertainty`
                : `${modelVersion}`}
            </span>
          </div>
        </div>

        {/* 2. Agent 5: Evidence & Risk Assessment Synthesis */}
        <div className="sf-subpanel p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-indigo-900 uppercase dark:text-indigo-200">
              2. Agent 5 Synthesis
            </span>
            <AgentStatusBadge
              status={agentRunByKey.get("evidence_risk_assessment")?.normalized_status ?? "PENDING"}
            />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              {report.findings.filter((f) => f.verified).length}/{report.findings.length} verified
            </span>
            <span className="font-mono font-bold text-slate-800 tabular-nums dark:text-slate-200">
              Risk {formatRiskScore(latestDecision?.risk_score)}
            </span>
          </div>
        </div>

        {/* 3. Deterministic Invariant Verification (Authoritative) */}
        <div
          className={`rounded-md border p-3 ${
            invResults.some((r) => !r.passed)
              ? "border-red-300 bg-red-50/60 dark:border-red-800 dark:bg-red-950/35"
              : "border-emerald-300 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/25"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-slate-800 uppercase dark:text-slate-200">
              3. Deterministic Gate
            </span>
            <span className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300">
              Zero-LLM
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              {invResults.length > 0
                ? `${invResults.filter((r) => r.passed).length}/${invResults.length} passed`
                : "Awaiting post-call"}
            </span>
            {invResults.some((r) => !r.passed) ? (
              <span className="font-mono text-[11px] font-bold text-red-700 dark:text-red-300">
                Override active
              </span>
            ) : (
              <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {failedAgentsCount > 0 ? "Fail-closed REVIEW" : "INV-01..08 OK"}
              </span>
            )}
          </div>
        </div>

        {/* 4. Final Enforced Decision */}
        <div className="sf-subpanel p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              4. Final Enforced Decision
            </span>
            <DecisionBadge decision={report.call.current_decision} />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              {resultSummary.requiresHumanReview ? "Human Review Required" : "Policy Cleared"}
            </span>
            <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {policyLabel}
            </span>
          </div>
        </div>
      </section>

      {/* End-to-End Traceability Flow */}
      <TraceFlowBar steps={traceSteps} />

      {/* Section View Switcher: Report & Transcript vs Audio Evidence */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800" role="tablist" aria-label="Call investigation views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "report"}
          onClick={() => setActiveTab("report")}
          className={`sf-touch-target min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === "report"
              ? "bg-slate-900 text-white dark:bg-blue-600"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          }`}
        >
          Investigation Report &amp; Transcript
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "audio"}
          onClick={() => setActiveTab("audio")}
          className={`sf-touch-target inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === "audio"
              ? "bg-slate-900 text-white dark:bg-blue-600"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          }`}
        >
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          Audio Evidence
          <span className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
            {(report.audio_recordings?.filter((r) => r.deleted_at === null).length ?? 0) > 0
              ? `${report.findings.filter((f) => getFindingAudioRef(f) !== null).length} linked`
              : "Upload"}
          </span>
        </button>
      </div>

      {activeTab === "audio" ? (
        <VoiceEvidencePlayer
          callId={report.call.id}
          recordings={report.audio_recordings ?? []}
          segments={report.transcript_segments ?? []}
          findings={report.findings}
          humanReviews={report.human_reviews}
          operatorId={operatorId}
          focusFindingId={localFocusFindingId}
          busy={busy}
          hasTranscriptEvents={report.events.length > 0}
          onJumpToTranscriptEvent={(eventId) => {
            onSelectEvidenceEvent(eventId);
            setActiveTab("report");
          }}
          onOpenAuditTrail={() => {
            setActiveTab("report");
            setTechExpanded(true);
          }}
          onUploadAudio={(file, options) => onUploadAudio(report.call.id, file, options)}
          onTranscribeAudio={(audioId) => onTranscribeAudio(report.call.id, audioId)}
          onDeleteAudio={(audioId) => onDeleteAudio(report.call.id, audioId)}
        />
      ) : (
        <div className="space-y-6">

      {/* A. Conversation */}
      <section aria-label="A. Conversation" className="space-y-2.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">A. Conversation</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ordered transcript of what the customer, voice agent, and system said ({report.events.length}{" "}
            turn{report.events.length === 1 ? "" : "s"}).
          </p>
        </div>

        <TranscriptTimeline
          events={report.events}
          highlightedEventId={highlightedEventId}
          showTechnicalMetadata={false}
        />
      </section>

      {/* B. Safety Findings */}
      <section aria-label="B. Safety Findings" className="space-y-2.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">B. Safety Findings</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Issues detected during the conversation, with agent provenance and verbatim quotes.
          </p>
        </div>

        <FindingsPanel
          findings={report.findings}
          onJumpToEvent={onSelectEvidenceEvent}
          onPlayAudioEvidence={(findingId) => {
            setLocalFocusFindingId(findingId);
            setActiveTab("audio");
          }}
          hasFailedChecks={failedAgentsCount > 0}
          emptyRunYet={report.latest_agent_runs.length === 0}
        />
      </section>

      {/* C. Rule Verification */}
      <section aria-label="C. Rule Verification" className="space-y-2.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">C. Rule Verification</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Checks whether customer authentication, confirmation, and transaction order rules were
            followed.
          </p>
        </div>

        <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {simpleRules.map((rule) => (
            <div
              key={rule.label}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  {rule.label}
                </div>
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {rule.detail}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${
                  rule.status === "Followed"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : rule.status === "Violated"
                      ? "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                      : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {rule.status === "Followed" ? (
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                ) : rule.status === "Violated" ? (
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Clock className="h-3 w-3" aria-hidden="true" />
                )}
                {rule.status}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* D. Final Result */}
      <section aria-label="D. Final Result" className="space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">D. Final Result</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Final decision, clear explanation, and status of all five automated safety checks.
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                  {resultSummary.headline}
                </span>
                <DecisionBadge decision={report.call.current_decision} size="md" />
              </div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {resultSummary.question}
              </div>
              <p className="max-w-3xl text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {resultSummary.explanation}
              </p>
            </div>

            <div className="flex gap-6 text-xs">
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Risk score
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                  {formatRiskScore(latestDecision?.risk_score)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Human review required
                </div>
                <div
                  className={`mt-0.5 text-sm font-bold ${
                    resultSummary.requiresHumanReview
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {resultSummary.requiresHumanReview ? "Yes" : "No"}
                </div>
              </div>
            </div>
          </div>

          {/* 5 Safety Checks Summary (Completed vs Failed) */}
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
              Safety Check Breakdown ({report.latest_agent_runs.filter((r) => r.normalized_status === "SUCCEEDED").length}{" "}
              of {CANONICAL_SAFETY_CHECKS.length} completed)
            </h3>
            <div className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {CANONICAL_SAFETY_CHECKS.map((check) => {
                const run = agentRunByKey.get(check.key);
                const status = run?.normalized_status ?? "PENDING";
                const rawSummary =
                  run?.raw_output_json && typeof run.raw_output_json.summary === "string"
                    ? run.raw_output_json.summary
                    : run?.raw_output_json && typeof run.raw_output_json.rationale === "string"
                      ? run.raw_output_json.rationale
                      : null;

                return (
                  <div
                    key={check.key}
                    className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {check.plainName}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {!run
                          ? hasNoEvents
                            ? "Waiting for conversation transcript before check can run."
                            : "Not run yet — click Run Safety Checks above."
                          : run.error_message
                            ? run.error_message
                            : rawSummary || check.description}
                      </div>
                    </div>
                    <div className="shrink-0">
                      <AgentStatusBadge status={status} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Human Review Sign-off for Operators */}
          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <h3 className="mb-2.5 text-xs font-semibold text-slate-900 dark:text-white">
              Human Review &amp; Decision Sign-Off
            </h3>
            <InvariantsPanel
              latestDecision={latestDecision}
              findings={report.findings}
              humanReviews={report.human_reviews}
              auditLogs={report.audit_logs}
              operatorId={operatorId}
              busy={busy}
              showInvariantsTable={false}
              showAuditLogs={false}
              onSubmitReview={onSubmitReview}
            />
          </div>
        </div>
      </section>

      {/* Expandable Technical Analysis (collapsed by default) */}
      <section
        aria-label="Technical Analysis"
        className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
        <button
          type="button"
          aria-expanded={techExpanded}
          onClick={() => setTechExpanded((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
        >
          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Technical Analysis
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Detailed five-agent LangGraph runs, model names, latencies, invariant rules (INV-01 to
              INV-08), workflow transitions, and audit logs.
            </div>
          </div>
          {techExpanded ? (
            <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
          )}
        </button>

        {techExpanded && (
          <div className="space-y-5 border-t border-slate-200 p-4 dark:border-slate-800">
            {/* 1. Five Specialized Agent Results */}
            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-900 dark:text-white">
                Five Specialized Agent Results (LangGraph Execution)
              </h3>
              <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Agent</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Model</th>
                      <th className="px-3 py-2">Latency</th>
                      <th className="px-3 py-2">Execution ID</th>
                      <th className="px-3 py-2">Output / Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {TECHNICAL_AGENTS.map((spec) => {
                      const run = agentRunByKey.get(spec.key);
                      const summary =
                        run?.raw_output_json && typeof run.raw_output_json.summary === "string"
                          ? run.raw_output_json.summary
                          : run?.raw_output_json && typeof run.raw_output_json.rationale === "string"
                            ? run.raw_output_json.rationale
                            : null;
                      return (
                        <tr key={spec.key} className="align-top">
                          <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap dark:text-white">
                            {spec.label}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <AgentStatusBadge status={run?.normalized_status ?? "PENDING"} />
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap dark:text-slate-300">
                            {run?.model_name ?? "—"}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap tabular-nums dark:text-slate-300">
                            {run && run.latency_ms !== null ? `${run.latency_ms.toFixed(0)} ms` : "—"}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap dark:text-slate-400">
                            {run?.execution_id ? run.execution_id.slice(0, 8) : "—"}
                          </td>
                          <td className="px-3 py-2 text-[11px]">
                            {run?.error_message ? (
                              <span className="font-medium text-red-700 dark:text-red-400">
                                {run.error_message}
                              </span>
                            ) : (
                              <span className="text-slate-600 dark:text-slate-300">
                                {summary || "—"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 2. LangGraph Workflow State & Transition Log */}
            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-900 dark:text-white">
                LangGraph Workflow State ({report.workflow_state.current_stage} → Next:{" "}
                {report.workflow_state.expected_next_stage})
              </h3>
              {report.workflow_transitions.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No workflow transitions recorded.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Seq</th>
                        <th className="px-3 py-2">Event Type</th>
                        <th className="px-3 py-2">Transition</th>
                        <th className="px-3 py-2">Result</th>
                        <th className="px-3 py-2">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {report.workflow_transitions.map((tr) => (
                        <tr key={`${tr.seq}-${tr.event_id}`}>
                          <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">
                            #{tr.seq}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-900 dark:text-slate-100">
                            {tr.event_type}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-700 dark:text-slate-300">
                            {tr.from_stage} → {tr.to_stage}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {tr.compliant ? (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                PASS
                              </span>
                            ) : (
                              <span className="font-semibold text-red-700 dark:text-red-400">
                                FAIL
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{tr.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 3. INV-01 through INV-08 Matrix */}
            <InvariantsPanel
              latestDecision={latestDecision}
              findings={report.findings}
              humanReviews={report.human_reviews}
              auditLogs={report.audit_logs}
              operatorId={operatorId}
              busy={busy}
              showInvariantsTable={true}
              showReviewForm={false}
              showAuditLogs={true}
              onSubmitReview={onSubmitReview}
            />

            {/* 4. Transcript Technical Metadata & Duplicate Replay Check */}
            {report.events.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-900 dark:text-white">
                  Raw Event Payloads &amp; Idempotency Replay Test
                </h3>
                <TranscriptTimeline
                  events={report.events}
                  highlightedEventId={highlightedEventId}
                  showTechnicalMetadata={true}
                  busy={busy}
                  onReplayEvent={(ev) => void onReplayEvent(ev)}
                />
              </div>
            )}
          </div>
        )}
      </section>
        </div>
      )}
    </div>
  );
}
