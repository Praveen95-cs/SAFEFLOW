import { ArrowDown, ArrowRight, Cpu, FileCheck2, Lock, ShieldCheck, Users } from "lucide-react";
import type {
  AgentPerformanceMetric,
  DetailedSystemHealthResponse,
  PageKey,
} from "../types/safeflow";
import { parseLocalMlHealth } from "../utils/observability";

interface PipelineSchematicProps {
  agentPerformance: AgentPerformanceMetric[];
  detailedHealth: DetailedSystemHealthResponse | null;
  onNavigate: (page: PageKey) => void;
  onOpenLive: () => void;
}

const PARALLEL_AGENTS = [
  {
    key: "safety_detection",
    num: "1",
    name: "Safety Detection Agent",
    scope: "Toxicity / OTP / PII · Hybrid",
    deterministic: false,
  },
  {
    key: "policy_compliance",
    num: "2",
    name: "Policy Compliance Agent",
    scope: "Org rule checks · Hybrid",
    deterministic: false,
  },
  {
    key: "workflow_verification",
    num: "3",
    name: "Workflow Verification Agent",
    scope: "Strict FSM · Zero LLM",
    deterministic: true,
  },
  {
    key: "adversarial_detection",
    num: "4",
    name: "Adversarial Detection Agent",
    scope: "Jailbreak / Bypass · Hybrid",
    deterministic: false,
  },
] as const;

/**
 * Clean enterprise architecture schematic illustrating:
 * 1) Agents 1..4 parallel screening (augmented by Local ML + optional Gemini, plus Agent 3 zero-LLM FSM)
 * 2) Convergence into Agent 5 (Evidence & Risk Assessment Agent)
 * 3) Deterministic INV-01..08 Gate -> Final Decision & Immutable Audit Log
 */
export function PipelineSchematic({
  agentPerformance,
  detailedHealth,
  onNavigate,
  onOpenLive,
}: PipelineSchematicProps) {
  const byKey = new Map(agentPerformance.map((a) => [a.agent_name, a]));
  const compByKey = new Map((detailedHealth?.components ?? []).map((c) => [c.key, c]));
  const mlHealth = parseLocalMlHealth(detailedHealth);
  const aggPerf = byKey.get("evidence_risk_assessment");
  const dbOperational = compByKey.get("database")?.status === "Operational";

  function agentDot(agentKey: string) {
    const comp = compByKey.get(`agent_${agentKey}`);
    if (comp?.status === "Operational") {
      return { color: "bg-emerald-500", label: "Operational" };
    }
    if (comp?.status === "Degraded") {
      return { color: "bg-amber-500", label: "Needs attention" };
    }
    if (comp?.status === "Unavailable") {
      return { color: "bg-red-500", label: "Unavailable" };
    }
    return { color: "bg-slate-400", label: "Unknown" };
  }

  return (
    <section
      aria-label="Five-agent and deterministic invariant architecture"
      className="sf-panel space-y-4 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div>
          <h2 className="sf-section-title">Verification Pipeline Architecture</h2>
          <p className="sf-section-subtitle">
            Four parallel specialist agents converge into Agent 5 before deterministic invariant
            enforcement (INV-01 to INV-08) and audit logging.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={onOpenLive}
            className="sf-btn-secondary min-h-[34px] px-2.5 py-1 text-xs"
          >
            Real-Time Screen
          </button>
          <button
            type="button"
            onClick={() => onNavigate("observability")}
            className="sf-btn-secondary min-h-[34px] px-2.5 py-1 text-xs"
          >
            Inspect 5 Agents →
          </button>
        </div>
      </div>

      {/* Explicit Conceptual Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
          <strong>1. Specialist Screening</strong> (Agents 1–4)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600 dark:bg-indigo-400" aria-hidden="true" />
          <strong>2. Evidence Aggregation</strong> (Agent 5)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
          <strong>3. Zero-LLM Gate</strong> (INV-01..08)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-slate-700 dark:bg-slate-400" aria-hidden="true" />
          <strong>4. Verdict &amp; Audit Log</strong>
        </span>
      </div>

      {/* Responsive Architecture Pipeline Grid */}
      <div className="grid gap-3 xl:grid-cols-[1.55fr_auto_0.95fr_auto_1.35fr] xl:items-stretch">
        {/* Stage 1: Parallel Specialists (Agents 1-4) */}
        <div className="rounded-lg border border-blue-200/90 bg-blue-50/35 p-3.5 dark:border-blue-900/70 dark:bg-blue-950/20">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950 dark:text-blue-200">
              <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              Parallel Screening Layer (Agents 1–4)
            </span>
            <span
              className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                mlHealth.available
                  ? "border-blue-200 bg-white text-blue-700 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
                  : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
              }`}
            >
              {mlHealth.available
                ? mlHealth.modelVersion ?? "Local ML"
                : mlHealth.enabled
                  ? "ML Unavailable"
                  : "ML Disabled"}
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {PARALLEL_AGENTS.map((ag) => {
              const perf = byKey.get(ag.key);
              const dot = agentDot(ag.key);
              return (
                <div
                  key={ag.key}
                  className={`flex flex-col justify-between rounded-md border bg-white p-2.5 dark:bg-slate-900 ${
                    ag.deterministic
                      ? "border-emerald-200 dark:border-emerald-900/70"
                      : "border-slate-200 dark:border-slate-800"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {ag.num}. {ag.name.replace(" Agent", "")}
                      </div>
                      <div
                        className={`text-[11px] ${
                          ag.deterministic
                            ? "font-medium text-emerald-700 dark:text-emerald-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {ag.scope}
                      </div>
                    </div>
                    <span
                      className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${dot.color}`}
                      title={`Status: ${dot.label}`}
                      aria-label={`Agent ${ag.num} status: ${dot.label}`}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 font-mono text-[11px] text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-400">
                    <span>{perf ? `${perf.completed_runs}/${perf.total_runs} ok` : "0/0"}</span>
                    <span>
                      {perf?.avg_latency_ms !== null && perf?.avg_latency_ms !== undefined
                        ? `${perf.avg_latency_ms.toFixed(0)} ms`
                        : "—"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Connector 1: Agents 1-4 -> Agent 5 */}
        <div className="flex items-center justify-center py-0.5 xl:py-0" aria-hidden="true">
          <ArrowDown className="h-4 w-4 text-slate-400 xl:hidden dark:text-slate-600" />
          <ArrowRight className="hidden h-5 w-5 text-slate-400 xl:block dark:text-slate-600" />
        </div>

        {/* Stage 2: Agent 5 Evidence & Risk Aggregator */}
        <div className="flex flex-col justify-between rounded-lg border border-indigo-200 bg-indigo-50/35 p-3.5 dark:border-indigo-900/70 dark:bg-indigo-950/20">
          <div>
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                <Cpu className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                Agent 5 Aggregator
              </span>
              <span
                className={`h-2.5 w-2.5 rounded-full ${agentDot("evidence_risk_assessment").color}`}
                title={`Status: ${agentDot("evidence_risk_assessment").label}`}
                aria-label={`Agent 5 status: ${agentDot("evidence_risk_assessment").label}`}
              />
            </div>
            <div className="mt-1.5 text-xs font-bold text-slate-900 dark:text-white">
              Evidence &amp; Risk Assessment Agent
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Deduplicates specialist findings, verifies verbatim transcript spans, computes risk
              score, and flags ML disagreements.
            </p>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-indigo-200/70 pt-2 font-mono text-[11px] text-indigo-950 tabular-nums dark:border-indigo-900 dark:text-indigo-300">
            <span>{aggPerf ? `${aggPerf.completed_runs}/${aggPerf.total_runs} ok` : "0/0 runs"}</span>
            <span>
              {aggPerf?.avg_latency_ms != null ? `${aggPerf.avg_latency_ms.toFixed(0)} ms` : "—"}
            </span>
          </div>
        </div>

        {/* Connector 2: Agent 5 -> Deterministic Gate */}
        <div className="flex items-center justify-center py-0.5 xl:py-0" aria-hidden="true">
          <ArrowDown className="h-4 w-4 text-slate-400 xl:hidden dark:text-slate-600" />
          <ArrowRight className="hidden h-5 w-5 text-slate-400 xl:block dark:text-slate-600" />
        </div>

        {/* Stage 3 & 4: Deterministic Invariant Gate -> Final Decision & Audit Log */}
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50/35 p-3.5 dark:border-emerald-800/80 dark:bg-emerald-950/20">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Deterministic Invariant Gate
                </span>
                <div className="mt-1 font-mono text-xs font-bold text-slate-900 dark:text-white">
                  INV-01 through INV-08 · Pure Python
                </div>
              </div>
              <Lock
                className={`h-4 w-4 shrink-0 ${
                  dbOperational ? "text-emerald-700 dark:text-emerald-400" : "text-amber-600"
                }`}
                aria-hidden="true"
              />
            </div>

            <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              Authoritative zero-LLM gate: overrides AI predictions if invariants fail, blocks
              critical violations, and fails closed to <code>REVIEW</code> on incomplete runs.
            </p>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <FileCheck2 className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" aria-hidden="true" />
                <span>SAFE / REVIEW / BLOCK</span>
                <span className="text-slate-400">→</span>
                <span>AuditLog</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("policies")}
                className="text-xs font-semibold text-emerald-800 hover:underline dark:text-emerald-300"
              >
                Inspect INV-01..08 →
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
