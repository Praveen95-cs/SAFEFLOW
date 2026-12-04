/**
 * Offline recorded benchmark provenance copied strictly from BENCHMARK_REPORT.md
 * and backend/benchmarks/benchmark_results.json (generated 2026-12-05).
 * NOTE: These are NOT live backend metrics; SAFEFLOW has no live benchmark endpoint.
 */

export interface OfflineBenchmarkSuiteRecord {
  id: "deterministic_100k" | "full_pipeline_e2e" | "concurrent_peak_200";
  categoryLabel: string;
  title: string;
  workloadSize: string;
  wallTimeSeconds: number;
  throughputCallsPerSec: number;
  throughputEventsPerSec: number;
  latencyMeanMs: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  errorSummary: string;
  auditCompletenessPct: number;
  notes: string;
}

export const OFFLINE_BENCHMARK_METADATA = {
  recordedDate: "2026-12-05",
  sourceArtifact: "BENCHMARK_REPORT.md & backend/benchmarks/benchmark_results.json",
  seed: 42,
  environment: "Windows 11 AMD64 · 16 Logical CPUs · Python 3.12.13 · SQLite 3.53.1",
  llmProviderMode: "MockLLMProvider (0 ms remote wait, deterministic offline simulation)",
  reproduceCommand: "cd backend && python -m benchmarks.run_evaluation",
};

export const OFFLINE_BENCHMARK_SUITES: OfflineBenchmarkSuiteRecord[] = [
  {
    id: "deterministic_100k",
    categoryLabel: "A. Deterministic 100K Workload",
    title: "Real-Time Guardrails + Deterministic InvariantEngine (INV-01..INV-08)",
    workloadSize: "100,000 synthetic calls (343,227 events)",
    wallTimeSeconds: 27.584,
    throughputCallsPerSec: 3625.31,
    throughputEventsPerSec: 12443.04,
    latencyMeanMs: 0.1618,
    latencyP50Ms: 0.1097,
    latencyP95Ms: 0.2892,
    latencyP99Ms: 0.5547,
    errorSummary: "0.0% error rate (Precision 1.0 · Recall 1.0 · F1 1.0)",
    auditCompletenessPct: 100.0,
    notes: "Evaluates pure-Python invariant & guardrail kernel throughput in memory without HTTP or LLM network wait.",
  },
  {
    id: "full_pipeline_e2e",
    categoryLabel: "B. Full-Pipeline End-to-End Workload",
    title: "FastAPI + SQLite WAL + 5-Agent LangGraph + Audit Report",
    workloadSize: "200 calls (725 events)",
    wallTimeSeconds: 23.891,
    throughputCallsPerSec: 8.37,
    throughputEventsPerSec: 30.35,
    latencyMeanMs: 119.39,
    latencyP50Ms: 124.05,
    latencyP95Ms: 158.13,
    latencyP99Ms: 189.6,
    errorSummary: "0.0% error rate (TP=79, FP=0, FN=0, TN=121)",
    auditCompletenessPct: 100.0,
    notes: "Exercises full HTTP API, database persistence, all 5 LangGraph agents, and INV-01..INV-08 end to end.",
  },
  {
    id: "concurrent_peak_200",
    categoryLabel: "C. Concurrent HTTP Workload",
    title: "8 Concurrent Workers + Duplicate Burst + Shared SQLite WAL (BEGIN IMMEDIATE)",
    workloadSize: "200 calls (1,325 HTTP requests, 725 events)",
    wallTimeSeconds: 22.925,
    throughputCallsPerSec: 8.72,
    throughputEventsPerSec: 31.63,
    latencyMeanMs: 899.24,
    latencyP50Ms: 517.31,
    latencyP95Ms: 2999.91,
    latencyP99Ms: 4900.42,
    errorSummary: "0 request errors · 0 SQLite lock errors · 5/5 duplicate bursts blocked",
    auditCompletenessPct: 100.0,
    notes: "Single-file SQLite WAL write serialization eliminates lock errors at the cost of higher P95/P99 queueing under burst concurrency.",
  },
];
