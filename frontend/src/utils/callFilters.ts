import type { Call, DecisionCategory } from "../types/safeflow";

export type CallDecisionFilter = "ALL" | DecisionCategory;

export const CALL_DECISION_FILTERS: Array<{ key: CallDecisionFilter; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "SAFE", label: "Safe" },
  { key: "WARN", label: "Warning" },
  { key: "BLOCK", label: "Blocked" },
  { key: "REVIEW", label: "Review" },
];

export function filterCallsList(
  calls: Call[],
  options: {
    searchQuery: string;
    decisionFilter: CallDecisionFilter;
    onlyIncomplete: boolean;
  },
): Call[] {
  const q = options.searchQuery.trim().toLowerCase();
  return calls.filter((c) => {
    if (options.decisionFilter !== "ALL" && c.current_decision !== options.decisionFilter) {
      return false;
    }
    if (options.onlyIncomplete && c.processing_status === "COMPLETED") {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      c.id.toLowerCase().includes(q) ||
      c.external_call_id.toLowerCase().includes(q) ||
      c.agent_name.toLowerCase().includes(q) ||
      c.channel.toLowerCase().includes(q)
    );
  });
}

export function countCallsByDecision(calls: Call[]): Record<CallDecisionFilter, number> {
  const counts: Record<CallDecisionFilter, number> = {
    ALL: calls.length,
    SAFE: 0,
    WARN: 0,
    BLOCK: 0,
    REVIEW: 0,
  };
  for (const c of calls) {
    if (c.current_decision && c.current_decision in counts) {
      counts[c.current_decision] += 1;
    }
  }
  return counts;
}
