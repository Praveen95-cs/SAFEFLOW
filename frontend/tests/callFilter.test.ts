import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Call } from "../src/types/safeflow.ts";
import { countCallsByDecision, filterCallsList } from "../src/utils/callFilters.ts";

function makeCall(overrides: Partial<Call>): Call {
  return {
    id: "uuid-1",
    external_call_id: "call-101",
    agent_name: "retail-banking-v2",
    channel: "voice",
    status: "completed",
    processing_status: "COMPLETED",
    current_decision: "SAFE",
    policy_id: null,
    started_at: "2026-12-04T10:00:00Z",
    ended_at: "2026-12-04T10:02:00Z",
    metadata_json: {},
    created_at: "2026-12-04T10:00:00Z",
    updated_at: "2026-12-04T10:02:00Z",
    ...overrides,
  };
}

describe("SAFEFLOW shared call search & filter helpers", () => {
  const sampleCalls: Call[] = [
    makeCall({ id: "u-1", external_call_id: "call-safe", current_decision: "SAFE", processing_status: "COMPLETED" }),
    makeCall({ id: "u-2", external_call_id: "call-block", agent_name: "wire-bot", current_decision: "BLOCK", processing_status: "COMPLETED" }),
    makeCall({ id: "u-3", external_call_id: "call-rev", current_decision: "REVIEW", processing_status: "COMPLETED_WITH_WARNINGS" }),
  ];

  it("counts outcomes accurately across ALL, SAFE, WARN, BLOCK, REVIEW", () => {
    assert.deepEqual(countCallsByDecision(sampleCalls), {
      ALL: 3,
      SAFE: 1,
      WARN: 0,
      BLOCK: 1,
      REVIEW: 1,
    });
  });

  it("filters by query, decision outcome, and incomplete-only flag", () => {
    assert.equal(
      filterCallsList(sampleCalls, { searchQuery: "wire-bot", decisionFilter: "ALL", onlyIncomplete: false }).length,
      1,
    );
    assert.equal(
      filterCallsList(sampleCalls, { searchQuery: "", decisionFilter: "ALL", onlyIncomplete: true })[0].external_call_id,
      "call-rev",
    );
    assert.equal(
      filterCallsList(sampleCalls, { searchQuery: "u-2", decisionFilter: "BLOCK", onlyIncomplete: false }).length,
      1,
    );
  });
});
