import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { CallCreatePayload, Policy } from "../types/safeflow";
import { hasValidationErrors, validateNewCallInput, type NewCallValidationErrors } from "../utils/formValidation";

interface FormFieldProps {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}

export function FormField({
  id,
  label,
  required = false,
  hint,
  error,
  children,
  className = "",
}: FormFieldProps) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label
        htmlFor={id}
        className="flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200"
      >
        <span>{label}</span>
        {required && (
          <span className="text-red-600 dark:text-red-400" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="flex items-start gap-1 text-[11px] font-medium text-red-700 dark:text-red-400"
        >
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function InlineAlert({
  tone,
  message,
  onDismiss,
}: {
  tone: "error" | "success" | "info" | "warning";
  message: string;
  onDismiss?: () => void;
}) {
  const styles = {
    error:
      "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200",
    success:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200",
    warning:
      "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200",
    info: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200",
  }[tone];

  const Icon = tone === "success" ? CheckCircle2 : tone === "error" || tone === "warning" ? AlertCircle : Info;

  return (
    <div
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      className={`flex items-start justify-between gap-2.5 rounded-md border px-3 py-2 text-xs ${styles}`}
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="leading-relaxed">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function ConfirmActionBox({
  title,
  description,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={title}
      className={`space-y-2.5 rounded-md border p-3 text-xs ${
        danger
          ? "border-red-300 bg-red-50/90 text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
          : "border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
      }`}
    >
      <div>
        <div className="font-semibold">{title}</div>
        <p className="mt-0.5 leading-relaxed opacity-90">{description}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={busy} onClick={onCancel} className="sf-btn-secondary min-h-[32px]">
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className={`sf-btn-primary min-h-[32px] ${
            danger ? "bg-red-600 hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-500" : ""
          }`}
        >
          {busy ? "Processing..." : confirmLabel}
        </button>
      </div>
    </div>
  );
}

const CHANNEL_PRESETS = ["voice", "phone", "webrtc", "chat"] as const;

export function CreateCallForm({
  policies,
  busy,
  defaultExternalIdPrefix = "call",
  defaultAgentName = "retail-banking-voice-v2",
  submitLabel = "Create Call Session",
  onCreateCall,
  onCancel,
  title = "Start New Monitored Call",
}: {
  policies: Policy[];
  busy: boolean;
  defaultExternalIdPrefix?: string;
  defaultAgentName?: string;
  submitLabel?: string;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onCancel?: () => void;
  title?: string;
}) {
  const baseId = useId();
  const [externalCallId, setExternalCallId] = useState(
    () => `${defaultExternalIdPrefix}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const [agentName, setAgentName] = useState(defaultAgentName);
  const [channel, setChannel] = useState<string>("voice");
  const [policyId, setPolicyId] = useState<string>(policies[0]?.id ?? "");
  const [fieldErrors, setFieldErrors] = useState<NewCallValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!policyId && policies[0]?.id) {
      setPolicyId(policies[0].id);
    }
  }, [policies, policyId]);

  const selectedPolicy = policies.find((p) => p.id === policyId) ?? null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const errors = validateNewCallInput({ externalCallId, agentName, channel });
    setFieldErrors(errors);
    if (hasValidationErrors(errors as Record<string, string | undefined>)) {
      return;
    }

    try {
      await onCreateCall({
        external_call_id: externalCallId.trim(),
        agent_name: agentName.trim(),
        channel: channel.trim(),
        policy_id: policyId || null,
      });
      setExternalCallId(`${defaultExternalIdPrefix}-${Math.random().toString(36).slice(2, 8)}`);
      onCancel?.();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Unable to create call session.");
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Required fields are marked <span className="text-red-600 dark:text-red-400">*</span>.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close create call form"
            className="sf-touch-target inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <FormField
        id={`${baseId}-ext-id`}
        label="Call Reference ID"
        required
        hint="Unique session identifier recorded in the audit ledger."
        error={fieldErrors.externalCallId}
      >
        <div className="flex gap-2">
          <input
            ref={firstInputRef}
            id={`${baseId}-ext-id`}
            type="text"
            required
            aria-invalid={Boolean(fieldErrors.externalCallId)}
            aria-describedby={
              fieldErrors.externalCallId ? `${baseId}-ext-id-error` : `${baseId}-ext-id-hint`
            }
            value={externalCallId}
            onChange={(e) => {
              setExternalCallId(e.target.value);
              if (fieldErrors.externalCallId) {
                setFieldErrors((prev) => ({ ...prev, externalCallId: undefined }));
              }
            }}
            placeholder="e.g. review-sample-01"
            className="sf-input min-w-0 flex-1 font-mono"
          />
          <button
            type="button"
            onClick={() => {
              setExternalCallId(`${defaultExternalIdPrefix}-${Math.random().toString(36).slice(2, 8)}`);
              setFieldErrors((prev) => ({ ...prev, externalCallId: undefined }));
            }}
            className="sf-btn-secondary shrink-0 px-2.5 text-[11px]"
          >
            Generate ID
          </button>
        </div>
      </FormField>

      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id={`${baseId}-agent`}
          label="Voice Agent Name"
          required
          error={fieldErrors.agentName}
        >
          <input
            id={`${baseId}-agent`}
            type="text"
            required
            aria-invalid={Boolean(fieldErrors.agentName)}
            aria-describedby={fieldErrors.agentName ? `${baseId}-agent-error` : undefined}
            value={agentName}
            onChange={(e) => {
              setAgentName(e.target.value);
              if (fieldErrors.agentName) {
                setFieldErrors((prev) => ({ ...prev, agentName: undefined }));
              }
            }}
            placeholder="e.g. retail-banking-voice-v2"
            className="sf-input"
          />
        </FormField>

        <FormField
          id={`${baseId}-channel`}
          label="Channel"
          required
          error={fieldErrors.channel}
        >
          <select
            id={`${baseId}-channel`}
            value={CHANNEL_PRESETS.includes(channel as (typeof CHANNEL_PRESETS)[number]) ? channel : "voice"}
            onChange={(e) => setChannel(e.target.value)}
            className="sf-input"
          >
            <option value="voice">Voice (Telephony / Upload)</option>
            <option value="phone">Phone (PSTN)</option>
            <option value="webrtc">WebRTC Stream</option>
            <option value="chat">Text Transcript</option>
          </select>
        </FormField>
      </div>

      <FormField
        id={`${baseId}-policy`}
        label="Safety Policy"
        hint={
          selectedPolicy
            ? `Applies ${selectedPolicy.name} v${selectedPolicy.version}: ${selectedPolicy.description || "Organization guardrail profile."}`
            : "Enforces default INV-01 through INV-08 safety invariants."
        }
      >
        <select
          id={`${baseId}-policy`}
          value={policyId}
          onChange={(e) => setPolicyId(e.target.value)}
          aria-describedby={`${baseId}-policy-hint`}
          className="sf-input"
        >
          <option value="">Baseline Default Guardrails (INV-01..08)</option>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} (v{p.version})
            </option>
          ))}
        </select>
      </FormField>

      {submitError && <InlineAlert tone="error" message={submitError} />}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} className="sf-btn-secondary">
            Cancel
          </button>
        )}
        <button type="submit" disabled={busy} className="sf-btn-primary">
          {busy ? "Creating..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

export function CreateCallModal({
  open,
  policies,
  busy,
  onCreateCall,
  onClose,
}: {
  open: boolean;
  policies: Policy[];
  busy: boolean;
  onCreateCall: (payload: CallCreatePayload) => Promise<void>;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create monitored call session"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div className="fixed inset-0 bg-slate-950/60" onClick={onClose} aria-hidden="true" />
      <div className="sf-panel relative z-10 w-full max-w-lg p-5 shadow-2xl">
        <CreateCallForm
          policies={policies}
          busy={busy}
          onCreateCall={onCreateCall}
          onCancel={onClose}
        />
      </div>
    </div>
  );
}
