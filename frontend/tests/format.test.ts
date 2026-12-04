import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatDateTime,
  formatDuration,
  formatRiskScore,
  formatTimeOnly,
  parseUtcIso,
} from "../src/utils/format.ts";

describe("SAFEFLOW formatting & normalization helpers", () => {
  it("normalizes risk_score strictly on the 0-100 scale without multiplying by 100", () => {
    assert.equal(formatRiskScore(65.0), "65 / 100");
    assert.equal(formatRiskScore(90), "90 / 100");
    assert.equal(formatRiskScore(0), "0 / 100");
    assert.equal(formatRiskScore(140), "100 / 100");
    assert.equal(formatRiskScore(-5), "0 / 100");
    assert.equal(formatRiskScore(null), "—");
    assert.equal(formatRiskScore(undefined), "—");
  });

  it("parses both explicit Z and naive UTC ISO timestamps consistently as UTC", () => {
    const withZ = parseUtcIso("2026-12-04T08:03:48.339998Z");
    const withoutZ = parseUtcIso("2026-12-04T08:03:48.339998");
    assert.ok(withZ !== null);
    assert.ok(withoutZ !== null);
    assert.equal(withZ.getTime(), withoutZ.getTime());
    assert.equal(parseUtcIso(""), null);
    assert.equal(parseUtcIso(null), null);
  });

  it("formats timestamps cleanly with fallback dash on missing input", () => {
    assert.equal(formatDateTime(null), "—");
    assert.equal(formatTimeOnly(undefined), "—");
    assert.notEqual(formatDateTime("2026-12-04T08:03:48Z"), "—");
    assert.notEqual(formatTimeOnly("2026-12-04T08:03:48Z"), "—");
  });

  it("computes call duration in MM:SS", () => {
    assert.equal(
      formatDuration("2026-12-04T08:00:00Z", "2026-12-04T08:05:12Z"),
      "05:12",
    );
    assert.equal(formatDuration(null, null), "—");
  });
});
