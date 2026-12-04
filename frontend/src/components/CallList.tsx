import { PhoneCall, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Call, DecisionCategory } from "../types/safeflow";
import { DecisionBadge } from "./DecisionBadge";

interface CallListProps {
  calls: Call[];
  selectedCallId: string | null;
  onSelectCall: (callId: string) => void;
  onRefresh: () => void;
  loading: boolean;
}

const FILTER_OPTIONS: Array<"ALL" | DecisionCategory> = ["ALL", "BLOCK", "REVIEW", "WARN", "SAFE"];

export function CallList({
  calls,
  selectedCallId,
  onSelectCall,
  onRefresh,
  loading,
}: CallListProps) {
  const [query, setQuery] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<"ALL" | DecisionCategory>("ALL");

  const filteredCalls = useMemo(() => {
    const q = query.trim().toLowerCase();
    return calls.filter((c) => {
      if (decisionFilter !== "ALL" && c.current_decision !== decisionFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        c.external_call_id.toLowerCase().includes(q) ||
        c.agent_name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      );
    });
  }, [calls, query, decisionFilter]);

  return (
    <aside className="flex h-full flex-col rounded-xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <PhoneCall className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-100">Monitored Calls ({calls.length})</h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <div className="space-y-2 border-b border-slate-800 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search external ID or agent..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setDecisionFilter(opt)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                decisionFilter === opt
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  : "bg-slate-800/70 text-slate-400 hover:text-slate-200"
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {filteredCalls.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No calls match the current filter. Create a call using the Live Event Console.
          </div>
        ) : (
          filteredCalls.map((call) => {
            const isSelected = call.id === selectedCallId;
            return (
              <button
                key={call.id}
                type="button"
                onClick={() => onSelectCall(call.id)}
                className={`w-full rounded-lg border p-3 text-left transition ${
                  isSelected
                    ? "border-sky-500/60 bg-sky-500/10"
                    : "border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-900"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-semibold text-slate-100">
                      {call.external_call_id}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">{call.agent_name}</p>
                  </div>
                  <DecisionBadge decision={call.current_decision} />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="uppercase">{call.status}</span>
                  <span>{new Date(call.created_at).toLocaleTimeString()}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
