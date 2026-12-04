import { useMemo, useState } from "react";
import type { Call } from "../types/safeflow";
import {
  CALL_DECISION_FILTERS,
  type CallDecisionFilter,
  countCallsByDecision,
  filterCallsList,
} from "../utils/callFilters";

export { CALL_DECISION_FILTERS, type CallDecisionFilter };

export function useCallFilter(calls: Call[]) {
  const [searchQuery, setSearchQuery] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<CallDecisionFilter>("ALL");
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);

  const filteredCalls = useMemo(
    () =>
      filterCallsList(calls, {
        searchQuery,
        decisionFilter,
        onlyIncomplete,
      }),
    [calls, searchQuery, decisionFilter, onlyIncomplete],
  );

  const countsByDecision = useMemo(() => countCallsByDecision(calls), [calls]);

  return {
    searchQuery,
    setSearchQuery,
    decisionFilter,
    setDecisionFilter,
    onlyIncomplete,
    setOnlyIncomplete,
    filteredCalls,
    countsByDecision,
  };
}
