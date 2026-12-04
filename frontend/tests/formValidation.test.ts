import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasValidationErrors,
  validateEventTurnInput,
  validateHumanReviewInput,
  validateNewCallInput,
  validateOperatorIdentity,
  validatePolicyFormInput,
} from "../src/utils/formValidation.ts";

describe("Phase 7 Input UX validation rules", () => {
  it("validates required Call Creation fields and lengths", () => {
    const empty = validateNewCallInput({
      externalCallId: "  ",
      agentName: "",
      channel: "",
    });
    assert.ok(empty.externalCallId);
    assert.ok(empty.agentName);
    assert.ok(empty.channel);
    assert.equal(hasValidationErrors(empty as Record<string, string | undefined>), true);

    const valid = validateNewCallInput({
      externalCallId: "call-review-01",
      agentName: "retail-banking-voice-v2",
      channel: "voice",
    });
    assert.equal(hasValidationErrors(valid as Record<string, string | undefined>), false);
  });

  it("enforces EventIngestRequest rules for utterance text and tool_call tool_name", () => {
    const emptyUtterance = validateEventTurnInput({
      eventType: "utterance",
      transcriptText: "  ",
      toolName: "",
    });
    assert.ok(emptyUtterance.transcriptText);

    const missingTool = validateEventTurnInput({
      eventType: "tool_call",
      transcriptText: "Checking balance",
      toolName: "",
    });
    assert.ok(missingTool.toolName);

    const validEnd = validateEventTurnInput({
      eventType: "call_ended",
      transcriptText: "",
      toolName: "",
    });
    assert.equal(hasValidationErrors(validEnd as Record<string, string | undefined>), false);
  });

  it("validates Policy name, semver format, and Review < Block threshold ordering", () => {
    const badThresholds = validatePolicyFormInput({
      name: "Wire Policy",
      version: "1.0.0",
      description: "",
      reviewFloorPct: "90",
      blockFloorPct: "85",
    });
    assert.ok(badThresholds.blockFloorPct);

    const badVersion = validatePolicyFormInput({
      name: "Wire Policy",
      version: "bad version!",
      description: "",
      reviewFloorPct: "50",
      blockFloorPct: "85",
    });
    assert.ok(badVersion.version);

    const ok = validatePolicyFormInput({
      name: "Wire Policy",
      version: "2.0.0",
      description: "Strict policy",
      reviewFloorPct: "55",
      blockFloorPct: "85",
    });
    assert.equal(hasValidationErrors(ok as Record<string, string | undefined>), false);
  });

  it("enforces INV-02 critical override protection and confirmation on consequential reviews", () => {
    const criticalFindings = [{ verified: true, severity: "critical" as const }];

    const blockedOverride = validateHumanReviewInput({
      reviewerId: "ops-analyst",
      status: "overridden",
      resolutionDecision: "SAFE",
      notes: "Trying to clear critical call",
      findings: criticalFindings,
    });
    assert.equal(blockedOverride.blockedByInv02, true);
    assert.ok(blockedOverride.errors.resolutionDecision);

    const allowedEscalate = validateHumanReviewInput({
      reviewerId: "ops-analyst",
      status: "escalated",
      resolutionDecision: "",
      notes: "Escalated for compliance review",
      findings: criticalFindings,
    });
    assert.equal(allowedEscalate.blockedByInv02, false);
    assert.equal(allowedEscalate.requiresConfirmation, true);
    assert.equal(hasValidationErrors(allowedEscalate.errors), false);

    const approved = validateHumanReviewInput({
      reviewerId: "ops-analyst",
      status: "approved",
      resolutionDecision: "",
      notes: "Verified blocked verdict",
      findings: criticalFindings,
    });
    assert.equal(approved.requiresConfirmation, false);
    assert.equal(hasValidationErrors(approved.errors), false);
  });

  it("requires non-empty reviewer identity", () => {
    assert.ok(validateOperatorIdentity("   "));
    assert.equal(validateOperatorIdentity("qa-reviewer"), null);
  });
});
