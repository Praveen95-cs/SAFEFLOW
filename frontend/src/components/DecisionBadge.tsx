import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type {
  AgentRunStatus,
  ComponentHealthStatus,
  DecisionCategory,
  ProcessingStatus,
} from "../types/safeflow";
import {
  formatDecisionLabel,
  formatHealthLabel,
  formatProcessingLabel,
  type OperatorHealthLabel,
} from "../utils/humanize";

const DECISION_STYLES: Record<DecisionCategory, string> = {
  SAFE: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  WARN: "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-300",
  REVIEW:
    "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  BLOCK: "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300",
};

export function DecisionBadge({
  decision,
  size = "sm",
}: {
  decision: DecisionCategory | null | undefined;
  size?: "sm" | "md";
}) {
  if (!decision) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Pending
      </span>
    );
  }

  const padding = size === "md" ? "px-3 py-1 text-xs" : "px-2.5 py-0.5 text-xs";
  const Icon =
    decision === "SAFE"
      ? CheckCircle2
      : decision === "WARN"
        ? AlertTriangle
        : decision === "REVIEW"
          ? Eye
          : ShieldAlert;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-semibold tabular-nums ${DECISION_STYLES[decision]} ${padding}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {formatDecisionLabel(decision)}
    </span>
  );
}

const PROCESSING_STYLES: Record<ProcessingStatus, string> = {
  CREATED:
    "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  ACTIVE:
    "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  QUEUED:
    "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  ANALYZING:
    "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  COMPLETED:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  COMPLETED_WITH_WARNINGS:
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  FAILED:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300",
};

export function ProcessingStatusBadge({ status }: { status: ProcessingStatus | string }) {
  const normalized = (status in PROCESSING_STYLES ? status : "ACTIVE") as ProcessingStatus;
  const Icon =
    normalized === "COMPLETED"
      ? CheckCircle2
      : normalized === "COMPLETED_WITH_WARNINGS"
        ? AlertTriangle
        : normalized === "FAILED"
          ? XCircle
          : normalized === "ANALYZING"
            ? Loader2
            : Clock;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${PROCESSING_STYLES[normalized]}`}
    >
      <Icon
        className={`h-3 w-3 ${normalized === "ANALYZING" ? "animate-spin" : ""}`}
        aria-hidden="true"
      />
      {formatProcessingLabel(normalized)}
    </span>
  );
}

const AGENT_STYLES: Record<AgentRunStatus, string> = {
  PENDING:
    "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  RUNNING:
    "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  SUCCEEDED:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  FAILED:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300",
  TIMED_OUT:
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
};

export function AgentStatusBadge({ status }: { status: AgentRunStatus | string }) {
  const key = (
    status === "completed" ? "SUCCEEDED" : status in AGENT_STYLES ? status : "PENDING"
  ) as AgentRunStatus;
  const Icon =
    key === "SUCCEEDED"
      ? CheckCircle2
      : key === "FAILED"
        ? XCircle
        : key === "TIMED_OUT"
          ? AlertTriangle
          : key === "RUNNING"
            ? Loader2
            : Clock;

  const label =
    key === "SUCCEEDED"
      ? "Completed"
      : key === "FAILED"
        ? "Failed"
        : key === "TIMED_OUT"
          ? "Timed out"
          : key === "RUNNING"
            ? "Running"
            : "Pending";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${AGENT_STYLES[key]}`}
    >
      <Icon className={`h-3 w-3 ${key === "RUNNING" ? "animate-spin" : ""}`} aria-hidden="true" />
      {label}
    </span>
  );
}

const HEALTH_LABEL_STYLES: Record<OperatorHealthLabel, string> = {
  Working:
    "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  "Needs attention":
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  Unavailable:
    "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300",
};

export function HealthStatusBadge({
  status,
}: {
  status: ComponentHealthStatus | OperatorHealthLabel;
}) {
  const label: OperatorHealthLabel =
    status === "Working" || status === "Needs attention" || status === "Unavailable"
      ? status
      : formatHealthLabel(status);
  const Icon =
    label === "Working" ? CheckCircle2 : label === "Needs attention" ? AlertTriangle : Activity;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${HEALTH_LABEL_STYLES[label]}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
