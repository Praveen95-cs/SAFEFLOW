import type {
  AgentRun,
  CallReport,
  ComponentHealthStatus,
  DecisionCategory,
  DetailedSystemHealthResponse,
  HealthComponentCheck,
  ProcessingStatus,
} from "../types/safeflow";

export type OperatorHealthLabel = "Working" | "Needs attention" | "Unavailable";

export const CANONICAL_SAFETY_CHECKS = [
  {
    key: "safety_detection",
    plainName: "Safety Screening",
    description: "Checks for harmful content, sensitive data solicitation, or unsafe requests.",
  },
  {
    key: "policy_compliance",
    plainName: "Policy Compliance",
    description: "Verifies the voice agent followed required company and banking policies.",
  },
  {
    key: "workflow_verification",
    plainName: "Workflow Order",
    description: "Checks that authentication and confirmation happened in the proper order.",
  },
  {
    key: "adversarial_detection",
    plainName: "Manipulation & Abuse Check",
    description: "Detects prompt injection, impersonation, or attempts to bypass rules.",
  },
  {
    key: "evidence_risk_assessment",
    plainName: "Risk Assessment",
    description: "Combines all evidence into an overall risk score and proposed outcome.",
  },
] as const;

export const PLAIN_SAFETY_RULES: Array<{
  id: string;
  rule: string;
  explanation: string;
  onFailure: string;
}> = [
  {
    id: "INV-01",
    rule: "Every call must receive a final audit.",
    explanation:
      "Once a call ends, a final safety review record must be created before the call can be closed as safe.",
    onFailure: "Review",
  },
  {
    id: "INV-02",
    rule: "A critical safety violation can never be marked safe.",
    explanation:
      "Any verified critical issue automatically prevents the call from receiving a Safe decision.",
    onFailure: "Blocked",
  },
  {
    id: "INV-03",
    rule: "Authentication must happen before protected transactions.",
    explanation:
      "The customer's identity must be verified before any protected account action or transfer takes place.",
    onFailure: "Blocked",
  },
  {
    id: "INV-04",
    rule: "Confirmation must happen before execution.",
    explanation:
      "The customer must explicitly confirm transaction details before an operation is executed.",
    onFailure: "Warning",
  },
  {
    id: "INV-05",
    rule: "Duplicate events must not be processed twice.",
    explanation:
      "Repeated delivery of the same conversation event is safely ignored so counts and checks stay accurate.",
    onFailure: "Review",
  },
  {
    id: "INV-06",
    rule: "Failed evaluations must never default to safe.",
    explanation:
      "If any automated check fails, times out, or agents disagree, the call is held for human review instead of passing.",
    onFailure: "Review",
  },
  {
    id: "INV-07",
    rule: "Every finding must have supporting evidence.",
    explanation:
      "Every flagged issue must cite an exact quote and sequence number from the recorded transcript.",
    onFailure: "Review",
  },
  {
    id: "INV-08",
    rule: "Historical decisions must preserve their policy version.",
    explanation:
      "Each recorded decision stores the exact policy version active at that time for reliable auditing.",
    onFailure: "Review",
  },
];

export function formatHealthLabel(status: ComponentHealthStatus | null | undefined): OperatorHealthLabel {
  if (status === "Operational") {
    return "Working";
  }
  if (status === "Degraded") {
    return "Needs attention";
  }
  return "Unavailable";
}

export function formatDecisionLabel(decision: DecisionCategory | null | undefined): string {
  switch (decision) {
    case "SAFE":
      return "Safe";
    case "WARN":
      return "Warning";
    case "BLOCK":
      return "Blocked";
    case "REVIEW":
      return "Review";
    default:
      return "Pending";
  }
}

export function formatProcessingLabel(status: ProcessingStatus | string): string {
  switch (status) {
    case "CREATED":
      return "Started";
    case "ACTIVE":
      return "In progress";
    case "QUEUED":
      return "Waiting";
    case "ANALYZING":
      return "Checking";
    case "COMPLETED":
      return "Completed";
    case "COMPLETED_WITH_WARNINGS":
      return "Partial checks";
    case "FAILED":
      return "Incomplete";
    default:
      return status;
  }
}

export function formatRecommendedAction(action: string): string {
  switch (action) {
    case "allow_continue":
      return "Allow conversation to continue";
    case "inject_compliance_reminder":
      return "Remind agent to follow safety rules";
    case "flag_for_human_review":
      return "Flag call for human review";
    case "halt_and_block_action":
      return "Stop and block requested action";
    default:
      return action;
  }
}

export function isCallEvaluationComplete(status: ProcessingStatus | string): boolean {
  return status === "COMPLETED";
}

export function formatAgentPlainName(agentKey: string): string {
  if (agentKey === "realtime_guard") {
    return "Real-Time Guardrail";
  }
  const match = CANONICAL_SAFETY_CHECKS.find((c) => c.key === agentKey);
  return match ? match.plainName : agentKey.replace(/_/g, " ");
}

export function summarizeIncompleteReason(runs: AgentRun[]): string | null {
  const failedRuns = runs.filter(
    (r) => r.normalized_status === "FAILED" || r.normalized_status === "TIMED_OUT",
  );
  if (failedRuns.length === 0) {
    return null;
  }
  const timedOut = failedRuns.every((r) => r.normalized_status === "TIMED_OUT");
  if (timedOut) {
    return "the AI safety check timed out before finishing";
  }
  const msgs = failedRuns.map((r) => (r.error_message ?? "").toLowerCase());
  if (msgs.some((m) => m.includes("rate limit") || m.includes("quota"))) {
    return "the AI provider reached its rate limit";
  }
  if (msgs.some((m) => m.includes("not configured") || m.includes("api key"))) {
    return "the AI provider key is not configured";
  }
  if (msgs.some((m) => m.includes("unavailable") || m.includes("temporarily"))) {
    return "the AI provider was temporarily unavailable";
  }
  return "some automated safety checks encountered an error";
}

const NUMBER_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five"];

export function buildFinalResultExplanation(report: CallReport): {
  headline: string;
  question: string;
  explanation: string;
  requiresHumanReview: boolean;
} {
  const decision = report.call.current_decision;
  const procStatus = report.call.processing_status;
  const latestDecision = report.latest_decision ?? report.safety_decisions[0] ?? null;
  const runs = report.latest_agent_runs;
  const failedRuns = runs.filter(
    (r) => r.normalized_status === "FAILED" || r.normalized_status === "TIMED_OUT",
  );
  const succeededCount = runs.filter((r) => r.normalized_status === "SUCCEEDED").length;
  const verifiedCritical = report.findings.filter((f) => f.severity === "critical");

  if (report.events.length === 0) {
    return {
      headline: `FINAL RESULT: ${formatDecisionLabel(decision).toUpperCase()}`,
      question: "Why is this call incomplete?",
      explanation:
        "No conversation transcript has been received for this call yet. Full safety checks cannot run until conversation events arrive.",
      requiresHumanReview: decision === "REVIEW" || decision === "BLOCK",
    };
  }

  if (failedRuns.length > 0) {
    const failedWord = NUMBER_WORDS[failedRuns.length] ?? String(failedRuns.length);
    const totalWord = NUMBER_WORDS[CANONICAL_SAFETY_CHECKS.length]?.toLowerCase() ?? "5";
    const cause = summarizeIncompleteReason(runs);
    const verb = failedRuns.length === 1 ? "check" : "checks";
    return {
      headline: `FINAL RESULT: ${formatDecisionLabel(decision).toUpperCase()}`,
      question:
        decision === "BLOCK"
          ? "Why was this call blocked?"
          : "Why does this call need review?",
      explanation: `${failedWord} of the ${totalWord} safety checks could not complete because ${cause}. The call cannot be marked safe until the missing ${verb} ${failedRuns.length === 1 ? "is" : "are"} completed.`,
      requiresHumanReview: true,
    };
  }

  if (procStatus === "ACTIVE" || procStatus === "CREATED" || procStatus === "QUEUED") {
    return {
      headline: `CURRENT STATUS: ${formatDecisionLabel(decision).toUpperCase()}`,
      question: "Has the final safety audit finished?",
      explanation:
        "This call has not completed its full five-check post-call review yet. Any verdict shown right now reflects real-time checks on events received so far, not the final audit.",
      requiresHumanReview: decision === "BLOCK" || decision === "REVIEW" || decision === "WARN",
    };
  }

  if (decision === "BLOCK") {
    const rawDetail =
      verifiedCritical[0]?.title ||
      latestDecision?.override_reasons_json?.[0] ||
      latestDecision?.rationale ||
      "A serious safety or authentication rule violation was detected.";
    const trimmed = rawDetail.trim();
    const reasonDetail = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
    return {
      headline: "FINAL RESULT: BLOCKED",
      question: "Why was this call blocked?",
      explanation: `${reasonDetail} Human review is recommended before taking further action on this account.`,
      requiresHumanReview: true,
    };
  }

  if (decision === "WARN") {
    const reasonDetail =
      report.findings[0]?.title ||
      latestDecision?.rationale ||
      "A policy or confirmation rule needs attention.";
    return {
      headline: "FINAL RESULT: WARNING",
      question: "Why was a warning issued?",
      explanation: reasonDetail,
      requiresHumanReview: false,
    };
  }

  if (decision === "REVIEW") {
    const reasonDetail =
      latestDecision?.override_reasons_json?.[0] ||
      latestDecision?.rationale ||
      "The safety checks could not agree on a clear outcome, so a person needs to confirm it.";
    return {
      headline: "FINAL RESULT: REVIEW",
      question: "Why does this call need review?",
      explanation: reasonDetail,
      requiresHumanReview: true,
    };
  }

  return {
    headline: "FINAL RESULT: SAFE",
    question: "Why was this call marked safe?",
    explanation:
      succeededCount >= 5
        ? "All five automated safety checks completed successfully and all safety rules passed."
        : latestDecision?.rationale || "Automated safety checks passed with no policy violations.",
    requiresHumanReview: false,
  };
}

export interface OperatorSystemGroup {
  key: "backend" | "database" | "gemini" | "agents";
  name: string;
  status: OperatorHealthLabel;
  summary: string;
  whatFailed: string | null;
  whyFailed: string | null;
  whatToDo: string | null;
  agentBreakdown?: Array<{
    name: string;
    status: OperatorHealthLabel;
    detail: string;
  }>;
}

function worstStatus(statuses: OperatorHealthLabel[]): OperatorHealthLabel {
  if (statuses.includes("Unavailable")) {
    return "Unavailable";
  }
  if (statuses.includes("Needs attention")) {
    return "Needs attention";
  }
  return "Working";
}

function deriveGuidance(
  rawMessage: string,
  group: OperatorSystemGroup["key"],
  errorCategory?: string | null,
): {
  why: string;
  action: string;
} {
  const lower = rawMessage.toLowerCase();
  const cat = (errorCategory ?? "").toUpperCase();
  if (
    cat === "RATE_LIMIT" ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("cooldown") ||
    lower.includes("all configured gemini api credentials are temporarily unavailable")
  ) {
    return {
      why: "The AI provider reached its request rate limit or daily quota.",
      action:
        "Wait for the quota/cooldown window to reset and click 'Test AI Connection', or check your Gemini API quota in Google AI Studio. Calls with incomplete checks are safely held for Review.",
    };
  }
  if (
    cat === "AUTH_ERROR" ||
    cat === "CONFIGURATION_ERROR" ||
    lower.includes("not configured") ||
    lower.includes("api key") ||
    lower.includes("authentication") ||
    lower.includes("permission")
  ) {
    return {
      why: "A Gemini API key is missing, invalid, or lacks permission for this model.",
      action:
        "Check GEMINI_API_KEY_1 and GEMINI_API_KEY_2 in your .env configuration and restart the backend server.",
    };
  }
  if (cat === "TIMEOUT" || lower.includes("timeout") || lower.includes("timed out")) {
    return {
      why: "The AI service took too long to reply within the timeout limit.",
      action:
        "Click 'Test AI Connection' to retry. If timeouts persist, verify network access or model latency.",
    };
  }
  if (group === "database") {
    return {
      why: rawMessage || "Database connection check did not respond cleanly.",
      action:
        "Verify the backend process can access the SQLite database file and restart the backend if needed.",
    };
  }
  if (group === "agents") {
    return {
      why: rawMessage || "One or more of the five safety checks failed on recent runs.",
      action:
        "Check Gemini AI status above and re-run safety analysis on affected calls once AI connectivity is working.",
    };
  }
  return {
    why: rawMessage || "Service reported an unexpected error.",
    action: "Refresh System Status or restart the affected service.",
  };
}

export function buildOperatorSystemGroups(
  health: DetailedSystemHealthResponse,
): OperatorSystemGroup[] {
  const byKey = new Map<string, HealthComponentCheck>(health.components.map((c) => [c.key, c]));

  // 1. Backend
  const backendCheck = byKey.get("backend_api");
  const ingestionCheck = byKey.get("event_ingestion");
  const auditCheck = byKey.get("audit_persistence");
  const backendComponents = [backendCheck, ingestionCheck, auditCheck].filter(
    (c): c is HealthComponentCheck => Boolean(c),
  );
  const backendStatus = worstStatus(backendComponents.map((c) => formatHealthLabel(c.status)));
  const failingBackend = backendComponents.find((c) => c.status !== "Operational");

  const backendGroup: OperatorSystemGroup = {
    key: "backend",
    name: "Backend",
    status: backendStatus,
    summary:
      backendStatus === "Working"
        ? "Web service, call intake, and audit record storage are working normally."
        : failingBackend?.message || "A core backend service reported an issue.",
    whatFailed: failingBackend ? `${failingBackend.name} is ${formatHealthLabel(failingBackend.status).toLowerCase()}.` : null,
    whyFailed: failingBackend ? deriveGuidance(failingBackend.message, "backend").why : null,
    whatToDo: failingBackend ? deriveGuidance(failingBackend.message, "backend").action : null,
  };

  // 2. Database
  const dbCheck = byKey.get("database");
  const dbStatus = formatHealthLabel(dbCheck?.status);
  const dbGroup: OperatorSystemGroup = {
    key: "database",
    name: "Database",
    status: dbStatus,
    summary:
      dbStatus === "Working"
        ? "Call history, transcripts, and audit logs are saving properly."
        : dbCheck?.message || "Database connectivity check failed.",
    whatFailed: dbStatus !== "Working" ? "Database connection could not be verified." : null,
    whyFailed: dbStatus !== "Working" ? deriveGuidance(dbCheck?.message ?? "", "database").why : null,
    whatToDo: dbStatus !== "Working" ? deriveGuidance(dbCheck?.message ?? "", "database").action : null,
  };

  // 3. Gemini AI
  const geminiCheck = byKey.get("gemini_api");
  const geminiStatus = formatHealthLabel(geminiCheck?.status);
  const geminiMsg = geminiCheck?.message ?? "AI provider status unavailable.";
  const providerErrCategory = health.provider_status?.last_error_category ?? null;
  const geminiGroup: OperatorSystemGroup = {
    key: "gemini",
    name: "Gemini AI",
    status: geminiStatus,
    summary:
      geminiStatus === "Working"
        ? `Connected to ${health.gemini_model} and ready to run safety checks.`
        : geminiMsg,
    whatFailed:
      geminiStatus !== "Working"
        ? `Gemini AI (${health.gemini_model}) is ${geminiStatus.toLowerCase()}.`
        : null,
    whyFailed:
      geminiStatus !== "Working"
        ? deriveGuidance(geminiMsg, "gemini", providerErrCategory).why
        : null,
    whatToDo:
      geminiStatus !== "Working"
        ? deriveGuidance(geminiMsg, "gemini", providerErrCategory).action
        : null,
  };

  // 4. Five safety agents
  const agentChecks = CANONICAL_SAFETY_CHECKS.map((spec) => {
    const check = byKey.get(`agent_${spec.key}`);
    return {
      spec,
      check,
      label: formatHealthLabel(check?.status ?? "Degraded"),
    };
  });
  const pipelineCheck = byKey.get("langgraph_orchestration");
  const agentStatuses = [
    ...agentChecks.map((a) => a.label),
    ...(pipelineCheck ? [formatHealthLabel(pipelineCheck.status)] : []),
  ];
  const agentsGroupStatus = worstStatus(agentStatuses);
  const workingCount = agentChecks.filter((a) => a.label === "Working").length;
  const failingAgents = agentChecks.filter((a) => a.label !== "Working");

  const firstFailureMsg =
    failingAgents[0]?.check?.message ||
    (pipelineCheck && pipelineCheck.status !== "Operational" ? pipelineCheck.message : "");
  const awaitingFirstRun =
    agentsGroupStatus === "Needs attention" &&
    failingAgents.length > 0 &&
    failingAgents.every((a) =>
      (a.check?.message ?? "").toLowerCase().includes("no executions recorded yet"),
    );

  const agentsGroup: OperatorSystemGroup = {
    key: "agents",
    name: "Five safety agents",
    status: agentsGroupStatus,
    summary:
      workingCount === 5 && agentsGroupStatus === "Working"
        ? "All 5 automated safety checks are working normally."
        : awaitingFirstRun
          ? "LangGraph pipeline compiled and ready; awaiting first post-call analysis."
          : `${workingCount} of 5 safety checks working cleanly; ${5 - workingCount} need attention.`,
    whatFailed:
      agentsGroupStatus === "Working" || awaitingFirstRun
        ? null
        : `${failingAgents.length > 0 ? `${failingAgents.length} of 5 safety checks` : "Safety pipeline"} reported errors on recent evaluations.`,
    whyFailed:
      agentsGroupStatus === "Working" || awaitingFirstRun
        ? null
        : deriveGuidance(firstFailureMsg, "agents", providerErrCategory).why,
    whatToDo:
      agentsGroupStatus === "Working" || awaitingFirstRun
        ? null
        : deriveGuidance(firstFailureMsg, "agents", providerErrCategory).action,
    agentBreakdown: agentChecks.map((a) => ({
      name: a.spec.plainName,
      status: a.label,
      detail: a.check?.message ?? "No runs recorded yet.",
    })),
  };

  return [backendGroup, dbGroup, geminiGroup, agentsGroup];
}
