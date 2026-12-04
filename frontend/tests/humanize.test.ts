import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallReport, DetailedSystemHealthResponse } from "../src/types/safeflow.ts";
import {
  buildFinalResultExplanation,
  buildOperatorSystemGroups,
  formatAgentPlainName,
  formatDecisionLabel,
  formatHealthLabel,
  formatProcessingLabel,
  isCallEvaluationComplete,
} from "../src/utils/humanize.ts";

function makeBaseReport(overrides: Partial<CallReport> = {}): CallReport {
  return {
    call: {
      id: "call-1",
      external_call_id: "call-abc",
      agent_name: "retail-banking-voice-v2",
      channel: "voice",
      policy_id: null,
      status: "analyzed",
      processing_status: "COMPLETED",
      current_decision: "SAFE",
      metadata_json: {},
      started_at: "2026-12-04T09:30:00Z",
      ended_at: "2026-12-04T09:32:00Z",
      created_at: "2026-12-04T09:30:00Z",
      updated_at: "2026-12-04T09:32:00Z",
    },
    policy: null,
    events: [
      {
        id: "ev-1",
        call_id: "call-1",
        idempotency_key: "k-1",
        seq: 1,
        speaker: "user",
        event_type: "utterance",
        transcript_text: "Hello",
        tool_name: null,
        payload_json: {},
        occurred_at: "2026-12-04T09:30:05Z",
        created_at: "2026-12-04T09:30:05Z",
      },
    ],
    workflow_state: {
      current_stage: "INIT",
      expected_next_stage: "AUTHENTICATED",
      is_valid: true,
      authenticated: false,
      confirmed: false,
      executed_tx_count: 0,
      call_ended: false,
    },
    workflow_transitions: [],
    processing_stages: [],
    latest_agent_runs: [],
    agent_runs: [],
    findings: [],
    latest_decision: null,
    safety_decisions: [],
    audit_logs: [],
    human_reviews: [],
    ...overrides,
  };
}

describe("SAFEFLOW operator language & UX consistency helpers", () => {
  it("translates backend health, decision, and processing codes into operator-friendly labels", () => {
    assert.equal(formatHealthLabel("Operational"), "Working");
    assert.equal(formatHealthLabel("Degraded"), "Needs attention");
    assert.equal(formatHealthLabel("Unavailable"), "Unavailable");

    assert.equal(formatDecisionLabel("SAFE"), "Safe");
    assert.equal(formatDecisionLabel("WARN"), "Warning");
    assert.equal(formatDecisionLabel("BLOCK"), "Blocked");
    assert.equal(formatDecisionLabel("REVIEW"), "Review");
    assert.equal(formatDecisionLabel(null), "Pending");

    assert.equal(formatProcessingLabel("COMPLETED_WITH_WARNINGS"), "Partial checks");
    assert.equal(isCallEvaluationComplete("COMPLETED"), true);
    assert.equal(isCallEvaluationComplete("ACTIVE"), false);
    assert.equal(isCallEvaluationComplete("COMPLETED_WITH_WARNINGS"), false);
  });

  it("explains partial 3-of-5 quota failure plainly and requires human review", () => {
    const partialReport = makeBaseReport({
      call: {
        ...makeBaseReport().call,
        processing_status: "COMPLETED_WITH_WARNINGS",
        current_decision: "REVIEW",
      },
      latest_agent_runs: [
        {
          id: "r1",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "safety_detection",
          status: "failed",
          normalized_status: "FAILED",
          model_name: "gemini-3.5-flash",
          latency_ms: 1000,
          error_message: "AI provider quota or rate limit exceeded; retry shortly.",
          raw_output_json: null,
          started_at: "2026-12-04T09:31:00Z",
          completed_at: "2026-12-04T09:31:01Z",
          created_at: "2026-12-04T09:31:00Z",
        },
        {
          id: "r2",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "policy_compliance",
          status: "completed",
          normalized_status: "SUCCEEDED",
          model_name: "gemini-3.5-flash",
          latency_ms: 1200,
          error_message: null,
          raw_output_json: { summary: "OK" },
          started_at: "2026-12-04T09:31:00Z",
          completed_at: "2026-12-04T09:31:01Z",
          created_at: "2026-12-04T09:31:00Z",
        },
        {
          id: "r3",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "workflow_verification",
          status: "failed",
          normalized_status: "FAILED",
          model_name: "gemini-3.5-flash",
          latency_ms: 1000,
          error_message: "AI provider quota or rate limit exceeded; retry shortly.",
          raw_output_json: null,
          started_at: "2026-12-04T09:31:00Z",
          completed_at: "2026-12-04T09:31:01Z",
          created_at: "2026-12-04T09:31:00Z",
        },
        {
          id: "r4",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "adversarial_detection",
          status: "failed",
          normalized_status: "FAILED",
          model_name: "gemini-3.5-flash",
          latency_ms: 1000,
          error_message: "AI provider quota or rate limit exceeded; retry shortly.",
          raw_output_json: null,
          started_at: "2026-12-04T09:31:00Z",
          completed_at: "2026-12-04T09:31:01Z",
          created_at: "2026-12-04T09:31:00Z",
        },
        {
          id: "r5",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "evidence_risk_assessment",
          status: "completed",
          normalized_status: "SUCCEEDED",
          model_name: "gemini-3.5-flash",
          latency_ms: 900,
          error_message: null,
          raw_output_json: { rationale: "Partial failure" },
          started_at: "2026-12-04T09:31:00Z",
          completed_at: "2026-12-04T09:31:01Z",
          created_at: "2026-12-04T09:31:00Z",
        },
      ],
    });

    const summary = buildFinalResultExplanation(partialReport);
    assert.equal(summary.headline, "FINAL RESULT: REVIEW");
    assert.equal(summary.requiresHumanReview, true);
    assert.match(summary.explanation, /Three of the five safety checks could not complete/i);
    assert.match(summary.explanation, /rate limit/i);
  });

  it("identifies missing transcripts honestly without claiming checks passed", () => {
    const emptyReport = makeBaseReport({
      call: {
        ...makeBaseReport().call,
        processing_status: "FAILED",
        current_decision: "REVIEW",
      },
      events: [],
    });
    const summary = buildFinalResultExplanation(emptyReport);
    assert.equal(summary.requiresHumanReview, true);
    assert.match(summary.explanation, /No conversation transcript has been received/i);
  });

  it("groups detailed backend health into 4 operator groups with failure explanations", () => {
    const health: DetailedSystemHealthResponse = {
      overall_status: "Unavailable",
      checked_at: "2026-12-04T09:41:00Z",
      gemini_model: "gemini-3.5-flash",
      gemini_configured: true,
      components: [
        {
          key: "backend_api",
          name: "Backend API",
          category: "Core Service",
          status: "Operational",
          message: "OK",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 0.2,
        },
        {
          key: "database",
          name: "Database",
          category: "Storage",
          status: "Operational",
          message: "OK",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 0.4,
        },
        {
          key: "gemini_api",
          name: "Gemini API",
          category: "AI Provider",
          status: "Unavailable",
          message: "AI provider quota or rate limit exceeded; retry shortly.",
          last_success_at: null,
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: null,
        },
        {
          key: "agent_safety_detection",
          name: "1. Safety Detection",
          category: "LangGraph Agent",
          status: "Unavailable",
          message: "AI provider quota or rate limit exceeded; retry shortly.",
          last_success_at: null,
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: null,
        },
        {
          key: "agent_policy_compliance",
          name: "2. Policy Compliance",
          category: "LangGraph Agent",
          status: "Operational",
          message: "Succeeded",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 1200,
        },
        {
          key: "agent_workflow_verification",
          name: "3. Workflow Verification",
          category: "LangGraph Agent",
          status: "Operational",
          message: "Succeeded",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 1200,
        },
        {
          key: "agent_adversarial_detection",
          name: "4. Adversarial Detection",
          category: "LangGraph Agent",
          status: "Operational",
          message: "Succeeded",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 1200,
        },
        {
          key: "agent_evidence_risk_assessment",
          name: "5. Evidence & Risk",
          category: "LangGraph Agent",
          status: "Operational",
          message: "Succeeded",
          last_success_at: "2026-12-04T09:41:00Z",
          last_checked_at: "2026-12-04T09:41:00Z",
          latency_ms: 1200,
        },
      ],
    };

    const groups = buildOperatorSystemGroups(health);
    assert.equal(groups.length, 4);
    assert.equal(groups[0].name, "Backend");
    assert.equal(groups[0].status, "Working");
    assert.equal(groups[1].name, "Database");
    assert.equal(groups[1].status, "Working");
    assert.equal(groups[2].name, "Gemini AI");
    assert.equal(groups[2].status, "Unavailable");
    assert.ok(groups[2].whatFailed && groups[2].whyFailed && groups[2].whatToDo);
    assert.equal(groups[3].name, "Five safety agents");
    assert.equal(groups[3].status, "Unavailable");
    assert.match(groups[3].summary, /4 of 5 safety checks working/i);
  });

  it("gives quota/rate-limit guidance when all credentials are in cooldown", () => {
    const cooldownHealth: DetailedSystemHealthResponse = {
      overall_status: "Unavailable",
      checked_at: "2026-12-04T09:44:00Z",
      gemini_model: "gemini-3.5-flash",
      gemini_configured: true,
      provider_status: {
        provider: "gemini",
        model_name: "gemini-3.5-flash",
        routing_mode: "PRIMARY_FALLBACK",
        provider_status: "unavailable",
        configured_key_count: 2,
        active_key_id: "key_2",
        request_count: 5,
        success_count: 0,
        failure_count: 5,
        fallback_count: 1,
        average_latency_ms: null,
        last_successful_request_at: null,
        last_error_at: "2026-12-04T09:44:00Z",
        last_error_category: "RATE_LIMIT",
        last_error_message: "All configured Gemini API credentials are in cooldown.",
        credentials: [],
      },
      components: [
        {
          key: "backend_api",
          name: "Backend API",
          category: "Core Service",
          status: "Operational",
          message: "OK",
          last_success_at: "2026-12-04T09:44:00Z",
          last_checked_at: "2026-12-04T09:44:00Z",
          latency_ms: 0.1,
        },
        {
          key: "database",
          name: "Database",
          category: "Storage",
          status: "Operational",
          message: "OK",
          last_success_at: "2026-12-04T09:44:00Z",
          last_checked_at: "2026-12-04T09:44:00Z",
          latency_ms: 0.2,
        },
        {
          key: "gemini_api",
          name: "Gemini API",
          category: "AI Provider",
          status: "Unavailable",
          message: "All configured Gemini API credentials are temporarily unavailable; retry shortly.",
          last_success_at: null,
          last_checked_at: "2026-12-04T09:44:00Z",
          latency_ms: null,
        },
      ],
    };

    const groups = buildOperatorSystemGroups(cooldownHealth);
    assert.match(groups[2].whyFailed ?? "", /rate limit|quota/i);
    assert.match(groups[2].whatToDo ?? "", /Google AI Studio/i);
  });

  it("formats realtime_guard cleanly and adds sentence punctuation in BLOCK explanations", () => {
    assert.equal(formatAgentPlainName("realtime_guard"), "Real-Time Guardrail");

    const blockedReport = makeBaseReport({
      call: {
        ...makeBaseReport().call,
        processing_status: "COMPLETED",
        current_decision: "BLOCK",
      },
      findings: [
        {
          id: "f1",
          call_id: "call-1",
          source_agent: "safety_detection",
          category: "otp_request",
          severity: "critical",
          title: "Prohibited solicitation of OTP, PIN, CVV, or password",
          description: "Agent asked for OTP.",
          evidence_quote: "Please share your 6-digit OTP",
          evidence_event_id: "ev-1",
          verified: true,
          confidence: 1,
          created_at: "2026-12-04T09:30:10Z",
        },
      ],
    });
    const out = buildFinalResultExplanation(blockedReport);
    assert.match(out.explanation, /OTP, PIN, CVV, or password\. Human review is recommended/);
  });

  it("keeps cold awaiting-first-run agent state as Needs attention without fake error banner", () => {
    const now = "2026-12-05T00:00:00Z";
    const coldHealth: DetailedSystemHealthResponse = {
      overall_status: "Degraded",
      checked_at: now,
      gemini_model: "gemini-3.5-flash",
      gemini_configured: false,
      provider_status: {
        provider: "local_ml",
        model_name: "safeflow-local-ml-v1.1.0",
        routing_mode: "LOCAL_ONLY",
        provider_status: "operational",
        configured_key_count: 0,
        active_key_id: "local_ml",
        request_count: 0,
        success_count: 0,
        failure_count: 0,
        fallback_count: 0,
        average_latency_ms: null,
        last_successful_request_at: null,
        last_error_at: null,
        last_error_category: null,
        last_error_message: null,
        credentials: [],
      },
      components: [
        { key: "backend_api", name: "Backend API", category: "Core", status: "Operational", message: "OK", last_success_at: now, last_checked_at: now, latency_ms: 0.1 },
        { key: "database", name: "Database", category: "Storage", status: "Operational", message: "OK", last_success_at: now, last_checked_at: now, latency_ms: 0.2 },
        { key: "gemini_api", name: "Gemini", category: "AI", status: "Operational", message: "Zero-Gemini local-only mode active.", last_success_at: now, last_checked_at: now, latency_ms: 1.0 },
        { key: "langgraph_orchestration", name: "LangGraph", category: "Pipeline", status: "Degraded", message: "LangGraph compiled; awaiting first post-call execution.", last_success_at: now, last_checked_at: now, latency_ms: null },
        { key: "agent_safety_detection", name: "1", category: "Agent", status: "Degraded", message: "No executions recorded yet.", last_success_at: null, last_checked_at: now, latency_ms: null },
        { key: "agent_policy_compliance", name: "2", category: "Agent", status: "Degraded", message: "No executions recorded yet.", last_success_at: null, last_checked_at: now, latency_ms: null },
        { key: "agent_workflow_verification", name: "3", category: "Agent", status: "Degraded", message: "No executions recorded yet.", last_success_at: null, last_checked_at: now, latency_ms: null },
        { key: "agent_adversarial_detection", name: "4", category: "Agent", status: "Degraded", message: "No executions recorded yet.", last_success_at: null, last_checked_at: now, latency_ms: null },
        { key: "agent_evidence_risk_assessment", name: "5", category: "Agent", status: "Degraded", message: "No executions recorded yet.", last_success_at: null, last_checked_at: now, latency_ms: null },
      ],
    };

    const groups = buildOperatorSystemGroups(coldHealth);
    assert.equal(groups[3].name, "Five safety agents");
    assert.equal(groups[3].status, "Needs attention");
    assert.equal(groups[3].whatFailed, null);
    assert.match(groups[3].summary, /awaiting first post-call/i);
  });
});
