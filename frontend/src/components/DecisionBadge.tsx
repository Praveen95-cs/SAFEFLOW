import { AlertTriangle, CheckCircle2, Eye, ShieldAlert } from "lucide-react";
import type { DecisionCategory } from "../types/safeflow";

interface DecisionBadgeProps {
  decision: DecisionCategory | null | undefined;
  size?: "sm" | "md";
}

const BADGE_STYLES: Record<DecisionCategory, string> = {
  SAFE: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  WARN: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  REVIEW: "bg-sky-500/15 text-sky-300 border-sky-500/40",
  BLOCK: "bg-rose-500/15 text-rose-300 border-rose-500/40",
};

export function DecisionBadge({ decision, size = "sm" }: DecisionBadgeProps) {
  if (!decision) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs font-medium text-slate-400">
        PENDING
      </span>
    );
  }

  const padding = size === "md" ? "px-3 py-1 text-sm" : "px-2.5 py-0.5 text-xs";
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
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold tracking-wide ${BADGE_STYLES[decision]} ${padding}`}
    >
      <Icon className={size === "md" ? "h-4 w-4" : "h-3.5 w-3.5"} />
      {decision}
    </span>
  );
}
