/**
 * Standardized date/time, risk score, and duration formatters across SAFEFLOW.
 * Backend serializes all datetimes in UTC ISO-8601 (ending with 'Z').
 */

export function parseUtcIso(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const hasZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(trimmed);
  const normalized = hasZone ? trimmed : `${trimmed}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDateTime(value: string | null | undefined): string {
  const date = parseUtcIso(value);
  if (!date) {
    return "—";
  }
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatTimeOnly(value: string | null | undefined): string {
  const date = parseUtcIso(value);
  if (!date) {
    return "—";
  }
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/**
 * Backend stores risk_score strictly on the 0–100 scale.
 * Never multiply by 100 again!
 */
export function formatRiskScore(score: number | null | undefined): string {
  if (score === null || score === undefined || Number.isNaN(score)) {
    return "—";
  }
  const clamped = Math.max(0, Math.min(100, score));
  return `${Math.round(clamped)} / 100`;
}

export function formatDuration(startedAt: string | null | undefined, endedAt: string | null | undefined): string {
  const start = parseUtcIso(startedAt);
  if (!start) {
    return "—";
  }
  const end = parseUtcIso(endedAt) ?? new Date();
  const secs = Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}
