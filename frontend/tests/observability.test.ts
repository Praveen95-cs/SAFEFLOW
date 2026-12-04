import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OFFLINE_BENCHMARK_SUITES } from "../src/data/benchmarkProvenance.ts";
import type {
  Call,
  CallReport,
  DetailedSystemHealthResponse,
  GlobalFindingItem,
} from "../src/types/safeflow.ts";
import {
  buildCallTraceSteps,
  buildReviewQueue,
  extractCallMlTelemetry,
  parseLocalMlHealth,
  resolveRouteFromHash,
} from "../src/utils/observability.ts";

describe("SAFEFLOW Phase 6A observability, review queue & routing helpers", () => {
  it("resolves canonical 6-page routes and legacy hash aliases consistently", () => {
    assert.deepEqual(resolveRouteFromHash("#overview"), { page: "overview" });
    assert.deepEqual(resolveRouteFromHash("#dashboard"), { page: "overview" });
    assert.deepEqual(resolveRouteFromHash("#calls"), { page: "calls", callsView: "list" });
    assert.deepEqual(resolveRouteFromHash("#live"), { page: "calls", callsView: "live" });
    assert.deepEqual(resolveRouteFromHash("#audio"), { page: "audio" });
    assert.deepEqual(resolveRouteFromHash("#policies"), { page: "policies" });
    assert.deepEqual(resolveRouteFromHash("#rules"), { page: "policies" });
    assert.deepEqual(resolveRouteFromHash("#review"), { page: "review" });
    assert.deepEqual(resolveRouteFromHash("#observability"), { page: "observability" });
    assert.deepEqual(resolveRouteFromHash("#health"), { page: "health" });
    assert.deepEqual(resolveRouteFromHash("#status"), { page: "health" });
    assert.deepEqual(resolveRouteFromHash(""), { page: "overview" });
  });

  it("parses honest local ML status without faking health when unavailable or disabled", () => {
    assert.equal(parseLocalMlHealth(null).available, false);
    assert.equal(parseLocalMlHealth(null).status, "Unavailable");

    const healthy: DetailedSystemHealthResponse = {
      overall_status: "Operational",
      checked_at: "2026-12-04T12:00:00Z",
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
        {
          key: "local_ml",
          name: "Local ML Screener",
          category: "AI Provider",
          status: "Operational",
          message: "Loaded offline bundle safeflow-local-ml-v1.1.0 (sha256:7fe3dffdc915, load=22.4ms).",
          last_success_at: "2026-12-04T12:00:00Z",
          last_checked_at: "2026-12-04T12:00:00Z",
          latency_ms: 22.4,
        },
      ],
    };
    const parsedHealthy = parseLocalMlHealth(healthy);
    assert.equal(parsedHealthy.available, true);
    assert.equal(parsedHealthy.modelVersion, "safeflow-local-ml-v1.1.0");
    assert.equal(parsedHealthy.sha256Prefix, "7fe3dffdc915");
    assert.equal(parsedHealthy.loadLatencyMs, 22.4);

    const disabled: DetailedSystemHealthResponse = {
      ...healthy,
      overall_status: "Degraded",
      components: [
        {
          key: "local_ml",
          name: "Local ML Screener",
          category: "AI Provider",
          status: "Degraded",
          message: "Local ML screening disabled via LOCAL_ML_ENABLED=false.",
          last_success_at: null,
          last_checked_at: "2026-12-04T12:00:00Z",
          latency_ms: 0,
        },
      ],
    };
    const parsedDisabled = parseLocalMlHealth(disabled);
    assert.equal(parsedDisabled.available, false);
    assert.equal(parsedDisabled.enabled, false);
    assert.equal(parsedDisabled.status, "Degraded");
  });

  it("prioritizes BLOCK > REVIEW > WARN/incomplete calls in the human review queue", () => {
    const baseCall: Omit<Call, "id" | "external_call_id" | "current_decision" | "processing_status"> = {
      agent_name: "retail-agent",
      channel: "voice",
      policy_id: null,
      status: "analyzed",
      metadata_json: {},
      started_at: "2026-12-04T10:00:00Z",
      ended_at: "2026-12-04T10:02:00Z",
      created_at: "2026-12-04T10:00:00Z",
      updated_at: "2026-12-04T10:02:00Z",
    };

    const calls: Call[] = [
      { ...baseCall, id: "c-safe", external_call_id: "ext-safe", current_decision: "SAFE", processing_status: "COMPLETED" },
      { ...baseCall, id: "c-rev", external_call_id: "ext-rev", current_decision: "REVIEW", processing_status: "COMPLETED_WITH_WARNINGS" },
      { ...baseCall, id: "c-blk", external_call_id: "ext-blk", current_decision: "BLOCK", processing_status: "COMPLETED" },
    ];
    const findings: GlobalFindingItem[] = [
      {
        id: "f1",
        call_id: "c-blk",
        external_call_id: "ext-blk",
        call_decision: "BLOCK",
        source_agent: "safety_detection",
        category: "otp_request",
        severity: "critical",
        title: "OTP requested",
        description: "Agent asked for OTP",
        evidence_refs_json: [{ event_id: "e1", seq: 1, quote: "read OTP" }],
        verified: true,
        created_at: "2026-12-04T10:01:00Z",
      },
    ];

    const { pendingQueue, completedHistory } = buildReviewQueue(calls, findings);
    assert.equal(completedHistory.length, 1);
    assert.equal(completedHistory[0].id, "c-safe");
    assert.deepEqual(
      pendingQueue.map((item) => item.call.id),
      ["c-blk", "c-rev"],
    );
    assert.equal(pendingQueue[0].criticalCount, 1);
    assert.equal(pendingQueue[0].verifiedCount, 1);
  });

  it("extracts call ML signals & 7-step audit trace chain without fabricating values", () => {
    const report: CallReport = {
      call: {
        id: "call-1",
        external_call_id: "ext-1",
        agent_name: "voice-1",
        channel: "voice",
        policy_id: null,
        status: "analyzed",
        processing_status: "COMPLETED",
        current_decision: "REVIEW",
        metadata_json: {},
        started_at: "2026-12-04T10:00:00Z",
        ended_at: "2026-12-04T10:01:00Z",
        created_at: "2026-12-04T10:00:00Z",
        updated_at: "2026-12-04T10:01:00Z",
      },
      policy: null,
      events: [
        {
          id: "e1",
          call_id: "call-1",
          idempotency_key: "k1",
          seq: 1,
          speaker: "agent",
          event_type: "utterance",
          transcript_text: "Checking status",
          tool_name: null,
          payload_json: {},
          occurred_at: "2026-12-04T10:00:05Z",
          created_at: "2026-12-04T10:00:05Z",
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
      latest_agent_runs: [
        {
          id: "r1",
          call_id: "call-1",
          execution_id: "ex-1",
          stage: "post_call",
          agent_name: "safety_detection",
          status: "completed",
          normalized_status: "SUCCEEDED",
          model_name: "safeflow-local-ml-v1.1.0",
          latency_ms: 1.5,
          error_message: null,
          raw_output_json: {
            ml_signal: {
              domain: "safety_risk",
              model_version: "safeflow-local-ml-v1.1.0",
              ml_available: true,
              max_probability: 0.72,
              max_region: "UNCERTAIN_REVIEW",
            },
            uncertainties: ["High uncertainty on ambiguous phrasing."],
          },
          started_at: "2026-12-04T10:00:10Z",
          completed_at: "2026-12-04T10:00:11Z",
          created_at: "2026-12-04T10:00:10Z",
        },
      ],
      agent_runs: [],
      findings: [],
      latest_decision: {
        id: "d1",
        call_id: "call-1",
        execution_id: "ex-1",
        policy_id: null,
        policy_name: "Default",
        policy_version: "1.0.0",
        stage: "post_call",
        decision: "REVIEW",
        proposed_decision: "REVIEW",
        invariant_overridden: false,
        override_reasons_json: [],
        invariant_results_json: [],
        risk_score: 52,
        latency_ms: 10,
        disagreements_json: [],
        evaluation_status: "complete",
        rationale: "Escalated to review",
        created_at: "2026-12-04T10:00:12Z",
      },
      safety_decisions: [],
      audit_logs: [
        {
          id: "a1",
          call_id: "call-1",
          actor: "post_call_pipeline",
          action: "call.post_call_analyzed",
          resource_type: "safety_decision",
          resource_id: "d1",
          details_json: {},
          created_at: "2026-12-04T10:00:12Z",
        },
      ],
      human_reviews: [],
    };

    const ml = extractCallMlTelemetry(report);
    assert.equal(ml.modelVersion, "safeflow-local-ml-v1.1.0");
    assert.equal(ml.signals.length, 1);
    assert.equal(ml.signals[0].maxProbability, 0.72);
    assert.deepEqual(ml.uncertainties, ["High uncertainty on ambiguous phrasing."]);

    const steps = buildCallTraceSteps(report);
    assert.equal(steps.length, 7);
    assert.deepEqual(
      steps.map((s) => s.label),
      ["Call", "Events", "Agent Runs", "Findings", "Evidence", "Decision", "Audit Log"],
    );
    assert.equal(steps[5].countLabel, "REVIEW");

    assert.equal(OFFLINE_BENCHMARK_SUITES.length, 3);
    assert.equal(OFFLINE_BENCHMARK_SUITES[0].throughputCallsPerSec, 3625.31);
    assert.equal(OFFLINE_BENCHMARK_SUITES[1].throughputCallsPerSec, 8.37);
  });
});
