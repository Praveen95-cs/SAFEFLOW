import type { CallsSubView } from "../pages/CallsPage";
import type {
  Call,
  CallReport,
  ComponentHealthStatus,
  DetailedSystemHealthResponse,
  GlobalFindingItem,
  PageKey,
} from "../types/safeflow";

export interface LocalMlHealthSummary {
  present: boolean;
  enabled: boolean;
  available: boolean;
  status: ComponentHealthStatus;
  modelVersion: string | null;
  sha256Prefix: string | null;
  loadLatencyMs: number | null;
  message: string;
  checkedAt: string | null;
}

export interface AgentMlSignalSummary {
  agentKey: string;
  domain: string | null;
  modelVersion: string | null;
  available: boolean;
  maxProbability: number | null;
  maxRegion: string | null;
  uncertainties: string[];
}

export interface CallMlTelemetrySummary {
  modelVersion: string | null;
  signals: AgentMlSignalSummary[];
  uncertainties: string[];
}

export interface TraceChainStep {
  key: string;
  label: string;
  detail: string;
  countLabel: string;
  state: "done" | "warn" | "idle";
}

export interface ReviewQueueItem {
  call: Call;
  findingsCount: number;
  criticalCount: number;
  verifiedCount: number;
  topReason: string;
  priority: number;
}

export function resolveRouteFromHash(rawHash: string): {
  page: PageKey;
  callsView?: CallsSubView;
} {
  const cleaned = rawHash.replace(/^#/, "").trim().toLowerCase();
  switch (cleaned) {
    case "calls":
      return { page: "calls", callsView: "list" };
    case "live":
      return { page: "calls", callsView: "live" };
    case "audio":
      return { page: "audio" };
    case "policies":
    case "rules":
      return { page: "policies" };
    case "review":
      return { page: "review" };
    case "observability":
    case "agents":
      return { page: "observability" };
    case "health":
    case "status":
      return { page: "health" };
    case "overview":
    case "dashboard":
    default:
      return { page: "overview" };
  }
}

export function parseLocalMlHealth(
  health: DetailedSystemHealthResponse | null,
): LocalMlHealthSummary {
  if (!health) {
    return {
      present: false,
      enabled: false,
      available: false,
      status: "Unavailable",
      modelVersion: null,
      sha256Prefix: null,
      loadLatencyMs: null,
      message: "System health telemetry has not been loaded yet.",
      checkedAt: null,
    };
  }

  const mlComp = health.components.find((c) => c.key === "local_ml");
  const providerIsLocal = health.provider_status?.provider === "local_ml";
  const providerVersion = providerIsLocal ? health.provider_status?.model_name ?? null : null;

  if (!mlComp) {
    return {
      present: false,
      enabled: false,
      available: false,
      status: "Unavailable",
      modelVersion: providerVersion,
      sha256Prefix: null,
      loadLatencyMs: null,
      message: "Backend /health/detailed did not report a local_ml component.",
      checkedAt: health.checked_at,
    };
  }

  const msg = mlComp.message || "";
  const disabled = msg.toLowerCase().includes("disabled");
  const versionMatch = msg.match(/bundle\s+([^\s(]+)/i);
  const shaMatch = msg.match(/sha256:([a-f0-9]+)/i);
  const loadMatch = msg.match(/load=([0-9.]+)ms/i);

  const available = mlComp.status === "Operational";
  return {
    present: true,
    enabled: !disabled,
    available,
    status: mlComp.status,
    modelVersion: versionMatch?.[1] ?? providerVersion,
    sha256Prefix: shaMatch?.[1] ?? null,
    loadLatencyMs: loadMatch ? Number(loadMatch[1]) : mlComp.latency_ms,
    message: msg,
    checkedAt: mlComp.last_checked_at,
  };
}

export function extractCallMlTelemetry(report: CallReport | null): CallMlTelemetrySummary {
  if (!report) {
    return { modelVersion: null, signals: [], uncertainties: [] };
  }

  const signals: AgentMlSignalSummary[] = [];
  const allUncertainties = new Set<string>();
  let detectedVersion: string | null = null;

  for (const run of report.latest_agent_runs) {
    const raw = run.raw_output_json;
    if (!raw) {
      continue;
    }

    const sig = raw.ml_signal as Record<string, unknown> | undefined;
    const rawUncs = Array.isArray(raw.uncertainties)
      ? raw.uncertainties.filter((x): x is string => typeof x === "string")
      : [];
    const aggUncs = Array.isArray(raw.ml_uncertainties)
      ? raw.ml_uncertainties.filter((x): x is string => typeof x === "string")
      : [];

    for (const u of [...rawUncs, ...aggUncs]) {
      allUncertainties.add(u);
    }

    if (typeof raw.ml_model_version === "string" && raw.ml_model_version !== "unavailable") {
      detectedVersion = raw.ml_model_version;
    }

    if (sig && typeof sig === "object") {
      const mv =
        typeof sig.model_version === "string" && sig.model_version !== "unavailable"
          ? sig.model_version
          : null;
      if (mv && !detectedVersion) {
        detectedVersion = mv;
      }
      signals.push({
        agentKey: run.agent_name,
        domain: typeof sig.domain === "string" ? sig.domain : null,
        modelVersion: mv,
        available: Boolean(sig.ml_available),
        maxProbability:
          typeof sig.max_probability === "number" ? sig.max_probability : null,
        maxRegion: typeof sig.max_region === "string" ? sig.max_region : null,
        uncertainties: rawUncs,
      });
    }
  }

  if (!detectedVersion) {
    for (const log of report.audit_logs) {
      const localMl = log.details_json?.local_ml;
      if (
        localMl &&
        typeof localMl === "object" &&
        "model_version" in localMl &&
        typeof (localMl as Record<string, unknown>).model_version === "string"
      ) {
        const mv = String((localMl as Record<string, unknown>).model_version);
        if (mv !== "unavailable") {
          detectedVersion = mv;
          break;
        }
      }
    }
  }

  return {
    modelVersion: detectedVersion,
    signals,
    uncertainties: Array.from(allUncertainties),
  };
}

export function buildReviewQueue(
  calls: Call[],
  findings: GlobalFindingItem[],
): {
  pendingQueue: ReviewQueueItem[];
  completedHistory: Call[];
} {
  const findingsByCall = new Map<string, GlobalFindingItem[]>();
  for (const f of findings) {
    const arr = findingsByCall.get(f.call_id) ?? [];
    arr.push(f);
    findingsByCall.set(f.call_id, arr);
  }

  const pendingQueue: ReviewQueueItem[] = [];
  const completedHistory: Call[] = [];

  for (const call of calls) {
    const callFindings = findingsByCall.get(call.id) ?? [];
    const criticalCount = callFindings.filter((f) => f.severity === "critical").length;
    const verifiedCount = callFindings.filter((f) => f.verified).length;
    const incomplete = call.processing_status !== "COMPLETED";
    const needsReview =
      call.current_decision === "REVIEW" ||
      call.current_decision === "BLOCK" ||
      call.current_decision === "WARN" ||
      call.current_decision === null ||
      incomplete;

    if (!needsReview) {
      completedHistory.push(call);
      continue;
    }

    let priority = 1;
    let topReason = "Flagged for human verification.";
    if (call.current_decision === "BLOCK") {
      priority = 4;
      topReason = callFindings[0]?.title || "Critical safety or workflow block requires confirmation.";
    } else if (call.current_decision === "REVIEW") {
      priority = 3;
      topReason =
        incomplete
          ? `Evaluation incomplete (${call.processing_status}); held in REVIEW.`
          : callFindings[0]?.title || "Escalated for manual review.";
    } else if (call.current_decision === "WARN") {
      priority = 2;
      topReason = callFindings[0]?.title || "Policy warning triggered.";
    } else if (incomplete) {
      priority = 2;
      topReason = `Call processing state: ${call.processing_status}.`;
    }

    pendingQueue.push({
      call,
      findingsCount: callFindings.length,
      criticalCount,
      verifiedCount,
      topReason,
      priority,
    });
  }

  pendingQueue.sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return b.call.created_at.localeCompare(a.call.created_at);
  });

  return { pendingQueue, completedHistory };
}

export function buildCallTraceSteps(report: CallReport): TraceChainStep[] {
  const evCount = report.events.length;
  const runCount = report.latest_agent_runs.length;
  const failedRuns = report.latest_agent_runs.filter(
    (r) => r.normalized_status === "FAILED" || r.normalized_status === "TIMED_OUT",
  ).length;
  const findingsCount = report.findings.length;
  const verifiedEvidenceCount = report.findings.reduce(
    (acc, f) => acc + (f.verified ? f.evidence_refs_json.length : 0),
    0,
  );
  const latestDecision = report.latest_decision ?? report.safety_decisions[0] ?? null;

  return [
    {
      key: "call",
      label: "Call",
      detail: report.call.external_call_id,
      countLabel: report.call.status,
      state: "done",
    },
    {
      key: "events",
      label: "Events",
      detail: `${evCount} sequenced turn(s)`,
      countLabel: String(evCount),
      state: evCount > 0 ? "done" : "warn",
    },
    {
      key: "runs",
      label: "Agent Runs",
      detail: failedRuns > 0 ? `${failedRuns} incomplete` : `${runCount}/5 completed`,
      countLabel: `${runCount}/5`,
      state: failedRuns > 0 ? "warn" : runCount > 0 ? "done" : "idle",
    },
    {
      key: "findings",
      label: "Findings",
      detail: `${findingsCount} recorded`,
      countLabel: String(findingsCount),
      state: findingsCount > 0 ? "warn" : runCount > 0 ? "done" : "idle",
    },
    {
      key: "evidence",
      label: "Evidence",
      detail: `${verifiedEvidenceCount} verified span(s)`,
      countLabel: String(verifiedEvidenceCount),
      state:
        findingsCount > 0 && verifiedEvidenceCount === 0
          ? "warn"
          : verifiedEvidenceCount > 0
            ? "done"
            : "idle",
    },
    {
      key: "decision",
      label: "Decision",
      detail: latestDecision ? `${latestDecision.decision} (v${latestDecision.policy_version ?? "?"})` : "Pending",
      countLabel: latestDecision?.decision ?? "—",
      state:
        latestDecision?.decision === "BLOCK" || latestDecision?.decision === "REVIEW"
          ? "warn"
          : latestDecision
            ? "done"
            : "idle",
    },
    {
      key: "audit",
      label: "Audit Log",
      detail: `${report.audit_logs.length} immutable record(s)`,
      countLabel: String(report.audit_logs.length),
      state: report.audit_logs.length > 0 ? "done" : "idle",
    },
  ];
}
