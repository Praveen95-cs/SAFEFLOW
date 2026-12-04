import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { CALL_DECISION_FILTERS, useCallFilter } from "../hooks/useCallFilter";
import type { Call, DecisionCategory } from "../types/safeflow";
import { DecisionBadge, ProcessingStatusBadge } from "./DecisionBadge";

interface CallListProps {
  calls: Call[];
  selectedCallId: string | null;
  onSelectCall: (callId: string) => void;
  headerAction?: ReactNode;
}

const ACTIVE_CLASS: Record<"ALL" | DecisionCategory, string> = {
  ALL: "bg-blue-600 text-white border-blue-600",
  SAFE: "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700",
  WARN: "bg-orange-50 text-orange-800 border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-700",
  BLOCK:
    "bg-red-50 text-red-700 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-700",
  REVIEW:
    "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700",
};

export function CallList({
  calls,
  selectedCallId,
  onSelectCall,
  headerAction,
}: CallListProps) {
  const {
    searchQuery,
    setSearchQuery,
    decisionFilter,
    setDecisionFilter,
    filteredCalls,
  } = useCallFilter(calls);

  return (
    <aside aria-label="Active call queue" className="sf-panel flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3 dark:border-slate-800">
        <div>
          <h2 className="sf-section-title text-sm">Calls ({calls.length})</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Select a call to monitor</p>
        </div>
        {headerAction}
      </div>

      <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by ID or agent..."
            aria-label="Filter calls by ID or voice agent"
            className="sf-input pl-8"
          />
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter calls by outcome">
          {CALL_DECISION_FILTERS.map((f) => {
            const active = decisionFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setDecisionFilter(f.key)}
                aria-pressed={active}
                className={`sf-touch-target min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? ACTIVE_CLASS[f.key]
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="max-h-[540px] flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
        {filteredCalls.length === 0 ? (
          <div className="px-3.5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No calls match current filters.
          </div>
        ) : (
          filteredCalls.map((call) => {
            const active = call.id === selectedCallId;
            return (
              <button
                key={call.id}
                type="button"
                onClick={() => onSelectCall(call.id)}
                className={`sf-touch-target w-full border-l-2 px-3.5 py-3 text-left transition-colors ${
                  active
                    ? "border-blue-600 bg-blue-50/70 dark:bg-blue-950/40"
                    : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                    {call.external_call_id}
                  </span>
                  <DecisionBadge decision={call.current_decision} />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="truncate">{call.agent_name}</span>
                  <ProcessingStatusBadge status={call.processing_status} />
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
