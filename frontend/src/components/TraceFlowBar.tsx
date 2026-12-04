import { AlertTriangle, ArrowRight, CheckCircle2, Circle } from "lucide-react";
import type { TraceChainStep } from "../utils/observability";

export function TraceFlowBar({ steps }: { steps: TraceChainStep[] }) {
  return (
    <section aria-label="Decision traceability chain" className="sf-panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="sf-section-title text-sm">Audit Traceability Chain</h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Call → Events → Agent Runs → Findings → Evidence → Decision → Audit Log
        </span>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
        {steps.map((step, index) => {
          const Icon =
            step.state === "done"
              ? CheckCircle2
              : step.state === "warn"
                ? AlertTriangle
                : Circle;
          const borderStyle =
            step.state === "warn"
              ? "border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/40"
              : step.state === "done"
                ? "border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-800/60"
                : "border-dashed border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900";
          const iconColor =
            step.state === "warn"
              ? "text-amber-600 dark:text-amber-400"
              : step.state === "done"
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-400 dark:text-slate-600";

          return (
            <div key={step.key} className="relative flex items-stretch gap-1.5 min-w-0">
              <div
                className={`flex min-w-0 flex-1 flex-col justify-between rounded-md border p-2.5 ${borderStyle}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {step.label}
                  </span>
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${iconColor}`} aria-hidden="true" />
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                  {step.countLabel}
                </div>
                <div
                  className="mt-0.5 break-words text-[11px] leading-snug text-slate-500 dark:text-slate-400"
                  title={step.detail}
                >
                  {step.detail}
                </div>
              </div>
              {index < steps.length - 1 && (
                <ArrowRight
                  className="hidden h-3.5 w-3.5 shrink-0 self-center text-slate-300 xl:block dark:text-slate-700"
                  aria-hidden="true"
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
