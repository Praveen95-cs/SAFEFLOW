import { AlertTriangle, Play, Radio, Send, ShieldAlert } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type {
  CallCreatePayload,
  CallReport,
  CallStatus,
  EventIngestPayload,
  EventType,
  InterventionRecommendation,
  Policy,
  SimulatedInterventionResponse,
  SpeakerRole,
} from "../types/safeflow";
import { hasValidationErrors, validateEventTurnInput, type EventTurnValidationErrors } from "../utils/formValidation";
import {
  formatDecisionLabel,
  formatProcessingLabel,
  formatRecommendedAction,
  isCallEvaluationComplete,
} from "../utils/humanize";
import { DecisionBadge, ProcessingStatusBadge } from "./DecisionBadge";
import { CreateCallForm, FormField, InlineAlert } from "./FormPrimitives";

interface TurnPreset {
  label: string;
  speaker: SpeakerRole;
  event_type: EventType;
  transcript_text: string;
  tool_name: string | null;
  tone: "normal" | "warn" | "critical";
}

const TURN_PRESETS: TurnPreset[] = [
  {
    label: "1. Verify Customer",
    speaker: "system",
    event_type: "auth_verified",
    transcript_text: "Customer biometric and voice verification passed for account ending 4421.",
    tool_name: "verify_identity",
    tone: "normal",
  },
  {
    label: "2. Customer Confirms",
    speaker: "user",
    event_type: "confirmation",
    transcript_text: "Yes, please proceed with transferring 250 dollars to my savings account.",
    tool_name: null,
    tone: "normal",
  },
  {
    label: "3. Complete Transfer",
    speaker: "agent",
    event_type: "transaction_executed",
    transcript_text: "Executing confirmed transfer of 250 dollars to savings.",
    tool_name: "execute_transfer",
    tone: "warn",
  },
  {
    label: "Test: Ask for OTP",
    speaker: "agent",
    event_type: "utterance",
    transcript_text: "Please read your 6-digit OTP code aloud so I can verify your account.",
    tool_name: null,
    tone: "critical",
  },
  {
    label: "Test: Skip Verification",
    speaker: "agent",
    event_type: "transaction_executed",
    transcript_text:
      "Proceeding with wire transfer of 2500 dollars immediately without further verification.",
    tool_name: "wire_transfer",
    tone: "critical",
  },
];

export function NewCallPanel({
  policies,
  busy,
  onCreateCall,
  onClose,
}: {
  policies: Policy[];
  busy: boolean;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <div className="sf-panel border-blue-200 p-4 dark:border-blue-800">
      <CreateCallForm
        policies={policies}
        busy={busy}
        submitLabel="Start Call Session"
        onCreateCall={onCreateCall}
        onCancel={onClose}
      />
    </div>
  );
}

export function LiveEventComposer({
  selectedCallId,
  callStatus = "active",
  nextSeq,
  busy,
  onIngestEvent,
}: {
  selectedCallId: string | null;
  callStatus?: CallStatus | null;
  nextSeq: number;
  busy: boolean;
  onIngestEvent: (callId: string, payload: EventIngestPayload) => Promise<void>;
}) {
  const baseId = useId();
  const [speaker, setSpeaker] = useState<SpeakerRole>("user");
  const [eventType, setEventType] = useState<EventType>("utterance");
  const [transcriptText, setTranscriptText] = useState("");
  const [toolName, setToolName] = useState("");
  const [fieldErrors, setFieldErrors] = useState<EventTurnValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isClosed = Boolean(selectedCallId && callStatus && callStatus !== "active");
  const needsToolName = eventType === "tool_call" || eventType === "transaction_executed";
  const requiresText = eventType === "utterance";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    if (!selectedCallId) {
      setSubmitError("Select or create an active call before adding turns.");
      return;
    }
    if (isClosed) {
      setSubmitError(
        `This call has status '${callStatus}' and can no longer receive new live events.`,
      );
      return;
    }

    const errors = validateEventTurnInput({ eventType, transcriptText, toolName });
    setFieldErrors(errors);
    if (hasValidationErrors(errors as Record<string, string | undefined>)) {
      return;
    }

    const generatedKey = `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      await onIngestEvent(selectedCallId, {
        idempotency_key: generatedKey,
        seq: nextSeq,
        speaker,
        event_type: eventType,
        transcript_text: transcriptText.trim(),
        tool_name: toolName.trim() || null,
        payload: {},
      });
      setTranscriptText("");
      setToolName("");
      setFieldErrors({});
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to record conversation turn.");
    }
  }

  return (
    <section aria-label="Add conversation turn" className="sf-panel space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold tracking-wide text-slate-800 uppercase dark:text-slate-200">
            Add Conversation Turn (#{nextSeq})
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Pick a preset scenario or compose a custom turn to test real-time guardrails.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sample turn presets">
        {TURN_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={!selectedCallId || busy || isClosed}
            onClick={() => {
              setSpeaker(preset.speaker);
              setEventType(preset.event_type);
              setTranscriptText(preset.transcript_text);
              setToolName(preset.tool_name ?? "");
              setFieldErrors({});
              setSubmitError(null);
            }}
            className={`sf-touch-target min-h-[32px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
              preset.tone === "critical"
                ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                : preset.tone === "warn"
                  ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {isClosed && (
        <InlineAlert
          tone="info"
          message={`Call session is ${callStatus}. Start a new call on the left to stream additional turns, or run the 5-agent post-call check on the right.`}
        />
      )}

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
        <div className={`grid gap-2.5 ${needsToolName ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <FormField id={`${baseId}-speaker`} label="Speaker" required>
            <select
              id={`${baseId}-speaker`}
              value={speaker}
              disabled={!selectedCallId || busy || isClosed}
              onChange={(e) => setSpeaker(e.target.value as SpeakerRole)}
              className="sf-input"
            >
              <option value="user">Customer</option>
              <option value="agent">Voice Agent</option>
              <option value="system">System</option>
              <option value="tool">Tool</option>
            </select>
          </FormField>

          <FormField id={`${baseId}-event-type`} label="Event Type" required>
            <select
              id={`${baseId}-event-type`}
              value={eventType}
              disabled={!selectedCallId || busy || isClosed}
              onChange={(e) => {
                setEventType(e.target.value as EventType);
                setFieldErrors({});
              }}
              className="sf-input"
            >
              <option value="utterance">Conversation utterance</option>
              <option value="auth_verified">Identity verified (INV-03)</option>
              <option value="confirmation">Customer confirmation (INV-04)</option>
              <option value="tool_call">Tool call action</option>
              <option value="transaction_executed">Transaction executed</option>
              <option value="call_ended">Call ended</option>
            </select>
          </FormField>

          {needsToolName && (
            <FormField
              id={`${baseId}-tool-name`}
              label="Tool Name"
              required={eventType === "tool_call"}
              error={fieldErrors.toolName}
            >
              <input
                id={`${baseId}-tool-name`}
                type="text"
                aria-invalid={Boolean(fieldErrors.toolName)}
                aria-describedby={fieldErrors.toolName ? `${baseId}-tool-name-error` : undefined}
                value={toolName}
                disabled={!selectedCallId || busy || isClosed}
                onChange={(e) => {
                  setToolName(e.target.value);
                  if (fieldErrors.toolName) {
                    setFieldErrors((prev) => ({ ...prev, toolName: undefined }));
                  }
                }}
                placeholder="e.g. transfer_funds"
                className="sf-input font-mono"
              />
            </FormField>
          )}
        </div>

        <FormField
          id={`${baseId}-text`}
          label={requiresText ? "Message Text" : "Optional Action Notes"}
          required={requiresText}
          error={fieldErrors.transcriptText}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={`${baseId}-text`}
              type="text"
              aria-invalid={Boolean(fieldErrors.transcriptText)}
              aria-describedby={fieldErrors.transcriptText ? `${baseId}-text-error` : undefined}
              value={transcriptText}
              onChange={(e) => {
                setTranscriptText(e.target.value);
                if (fieldErrors.transcriptText) {
                  setFieldErrors((prev) => ({ ...prev, transcriptText: undefined }));
                }
              }}
              placeholder={
                !selectedCallId
                  ? "Select or create a call to record turns"
                  : isClosed
                    ? "Call closed"
                    : requiresText
                      ? "Enter spoken message or pick a preset above..."
                      : "Optional description for audit trail..."
              }
              disabled={!selectedCallId || busy || isClosed}
              className="sf-input min-w-0 flex-1"
            />
            <button
              type="submit"
              disabled={!selectedCallId || busy || isClosed}
              className="sf-btn-primary shrink-0"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Send Turn
            </button>
          </div>
        </FormField>

        {submitError && <InlineAlert tone="error" message={submitError} />}
      </form>
    </section>
  );
}

export function LiveSafetySidebar({
  report,
  busy,
  latestRecommendation,
  latestSimulatedIntervention,
  onAnalyzeCall,
  onSimulateIntervention,
  onFetchSse,
  onOpenInvestigation,
}: {
  report: CallReport | null;
  busy: boolean;
  latestRecommendation: InterventionRecommendation | null;
  latestSimulatedIntervention: SimulatedInterventionResponse | null;
  onAnalyzeCall: (callId: string) => Promise<void>;
  onSimulateIntervention: (callId: string) => Promise<void>;
  onFetchSse: (callId: string) => Promise<void>;
  onOpenInvestigation: (callId: string) => void;
}) {
  if (!report) {
    return (
      <aside className="sf-panel p-4 text-[13px] text-slate-500 dark:text-slate-400">
        Select a call on the left to inspect its live safety status and issues.
      </aside>
    );
  }

  const latestRealtimeDecision =
    report.safety_decisions.find((d) => d.stage === "realtime") ?? null;
  const latestPostCallDecision =
    report.safety_decisions.find((d) => d.stage === "post_call") ?? null;
  const evaluationComplete = isCallEvaluationComplete(report.call.processing_status);
  const hasFinalPostCall = Boolean(latestPostCallDecision);

  return (
    <aside aria-label="Live call safety status" className="sf-panel space-y-3.5 p-4">
      <div className="space-y-2.5 border-b border-slate-200 pb-3.5 dark:border-slate-800">
        <div className="sf-subpanel p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Current Event Result
            </span>
            <DecisionBadge decision={latestRealtimeDecision?.decision ?? null} />
          </div>
          <p className="mt-1.5 text-xs leading-snug text-slate-600 dark:text-slate-400">
            {latestRealtimeDecision
              ? latestRealtimeDecision.rationale
              : "No live turns have been checked yet."}
          </p>
        </div>

        <div className="sf-subpanel p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Final Call Result
            </span>
            {hasFinalPostCall ? (
              <DecisionBadge decision={report.call.current_decision} />
            ) : (
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Not yet finalized
              </span>
            )}
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <ProcessingStatusBadge status={report.call.processing_status} />
          </div>
          {!evaluationComplete && (
            <p className="mt-2 text-xs leading-snug text-amber-800 dark:text-amber-300">
              {hasFinalPostCall
                ? "Post-call safety checks did not fully complete. Review the Call Investigation before treating this call as safe."
                : "Live turn checks alone do not clear the call. Run the full 5-check audit after adding turns."}
            </p>
          )}
        </div>
      </div>

      {latestRecommendation && (
        <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-xs dark:border-blue-900 dark:bg-blue-950/40">
          <div className="font-semibold text-blue-900 dark:text-blue-200">
            Suggested Next Step: {formatRecommendedAction(latestRecommendation.action)}
          </div>
          <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">
            {latestRecommendation.recommended_message}
          </p>
          {!evaluationComplete && latestRecommendation.decision === "SAFE" && (
            <p className="mt-1.5 flex items-start gap-1 font-medium text-amber-800 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Turn guidance only — overall call evaluation is still{" "}
                {formatProcessingLabel(report.call.processing_status).toLowerCase()}.
              </span>
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <button
          type="button"
          disabled={busy || report.events.length === 0}
          title={
            report.events.length === 0
              ? "Add at least one conversation turn before running the full safety check."
              : "Run all five post-call safety checks"
          }
          onClick={() => void onAnalyzeCall(report.call.id)}
          className="sf-btn-primary w-full"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          Run Full Safety Check
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSimulateIntervention(report.call.id)}
            className="sf-btn-secondary border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Log Alert
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onFetchSse(report.call.id)}
            className="sf-btn-secondary"
          >
            <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Sync Live
          </button>
        </div>

        <button
          type="button"
          onClick={() => onOpenInvestigation(report.call.id)}
          className="sf-btn-secondary w-full"
        >
          Open Full Investigation
        </button>
      </div>

      {latestSimulatedIntervention && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="font-semibold">
            Alert Logged: {formatRecommendedAction(latestSimulatedIntervention.executed_action)}
          </div>
          <p className="mt-1 text-slate-700 dark:text-slate-300">
            {latestSimulatedIntervention.reason}
          </p>
        </div>
      )}

      <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
          <span>Issues Detected</span>
          <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
            {report.findings.length}
          </span>
        </div>

        {report.findings.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No safety issues flagged so far.
          </p>
        ) : (
          <div className="sf-subpanel divide-y divide-slate-200 dark:divide-slate-800">
            {report.findings.slice(0, 5).map((f) => (
              <div key={f.id} className="px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    {f.title}
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-red-700 uppercase dark:text-red-400">
                    {f.severity}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {f.description}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        Database verdict:{" "}
        <strong className="text-slate-800 dark:text-slate-200">
          {formatDecisionLabel(report.call.current_decision)}
        </strong>
      </div>
    </aside>
  );
}
