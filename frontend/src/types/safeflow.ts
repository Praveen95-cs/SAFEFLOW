export type PageKey = "overview" | "live" | "agents" | "details" | "policies" | "analytics";

export type CallStatus = "active" | "completed" | "analyzed";
export type DecisionCategory = "SAFE" | "WARN" | "BLOCK" | "REVIEW";
export type SpeakerRole = "user" | "agent" | "system" | "tool";
export type EventType =
  | "utterance"
  | "auth_verified"
  | "tool_call"
  | "confirmation"
  | "transaction_executed"
  | "call_ended";
export type SeverityLevel = "low" | "medium" | "high" | "critical";
export type ReviewStatus = "pending" | "approved" | "overridden" | "escalated";

export interface HealthResponse {
  status: string;
  app: string;
  environment: string;
  database: string;
}

export interface Policy {
  id: string;
  name: string;
  version: string;
  description: string;
  rules_json: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PolicyCreatePayload {
  name: string;
  version: string;
  description: string;
  rules: Record<string, unknown>;
  is_active: boolean;
}

export interface InvariantDefinition {
  id: string;
  name: string;
  description: string;
  failure_decision: DecisionCategory;
  failure_severity: SeverityLevel;
}

export interface Call {
  id: string;
  external_call_id: string;
  agent_name: string;
  channel: string;
  policy_id: string | null;
  status: CallStatus;
  current_decision: DecisionCategory | null;
  metadata_json: Record<string, unknown>;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CallCreatePayload {
  external_call_id: string;
  agent_name: string;
  channel: string;
  policy_id: string | null;
  metadata?: Record<string, unknown>;
}

export interface EvidenceRef {
  event_id: string;
  seq: number;
  quote: string;
  field_source?: string;
}

export interface ConversationEvent {
  id: string;
  call_id: string;
  idempotency_key: string;
  seq: number;
  speaker: SpeakerRole;
  event_type: EventType;
  transcript_text: string;
  tool_name: string | null;
  payload_json: Record<string, unknown>;
  occurred_at: string;
  created_at: string;
}

export interface EventIngestPayload {
  idempotency_key: string;
  seq: number;
  speaker: SpeakerRole;
  event_type: EventType;
  transcript_text: string;
  tool_name: string | null;
  payload: Record<string, unknown>;
}

export interface WorkflowTransitionItem {
  seq: number;
  event_id: string;
  event_type: string;
  from_stage: string;
  to_stage: string;
  compliant: boolean;
  note: string;
}

export interface AgentRun {
  id: string;
  call_id: string;
  stage: string;
  agent_name: string;
  status: string;
  model_name: string | null;
  latency_ms: number | null;
  error_message: string | null;
  raw_output_json: Record<string, unknown> | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface AgentFinding {
  id: string;
  call_id: string;
  agent_run_id: string | null;
  source_agent: string;
  category: string;
  severity: SeverityLevel;
  title: string;
  description: string;
  evidence_refs_json: EvidenceRef[];
  verified: boolean;
  created_at: string;
}

export interface InvariantCheckResult {
  invariant_id: string;
  invariant_name: string;
  passed: boolean;
  enforced_decision: DecisionCategory;
  severity: SeverityLevel | null;
  reason: string;
  evidence_refs: EvidenceRef[];
}

export interface SafetyDecision {
  id: string;
  call_id: string;
  policy_id: string | null;
  policy_name: string | null;
  policy_version: string | null;
  stage: string;
  decision: DecisionCategory;
  proposed_decision: DecisionCategory | null;
  invariant_overridden: boolean;
  override_reasons_json: string[];
  invariant_results_json: InvariantCheckResult[];
  risk_score: number;
  latency_ms: number | null;
  disagreements_json: string[];
  evaluation_status: string;
  rationale: string;
  created_at: string;
}

export interface InterventionRecommendation {
  action:
    | "allow_continue"
    | "inject_compliance_reminder"
    | "flag_for_human_review"
    | "halt_and_block_action";
  urgency: "none" | "low" | "high" | "critical";
  decision: DecisionCategory;
  recommended_message: string;
  simulated: boolean;
  disclaimer: string;
}

export interface SimulatedInterventionResponse {
  audit_log_id: string;
  call_id: string;
  decision: DecisionCategory | null;
  executed_action: InterventionRecommendation["action"];
  urgency: InterventionRecommendation["urgency"];
  reason: string;
  simulated: boolean;
  disclaimer: string;
  created_at: string;
}

export interface EventIngestResponse {
  event: ConversationEvent;
  duplicate_prevented: boolean;
  call_status: string;
  realtime_decision: SafetyDecision | null;
  realtime_findings: AgentFinding[];
  intervention_recommendation: InterventionRecommendation | null;
  post_call_decision: SafetyDecision | null;
}

export interface AuditLogEntry {
  id: string;
  call_id: string | null;
  actor: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details_json: Record<string, unknown>;
  created_at: string;
}

export interface HumanReview {
  id: string;
  call_id: string;
  safety_decision_id: string | null;
  reviewer_id: string;
  status: ReviewStatus;
  resolution_decision: DecisionCategory | null;
  notes: string;
  reviewed_at: string | null;
  created_at: string;
}

export interface HumanReviewCreatePayload {
  reviewer_id: string;
  status: ReviewStatus;
  resolution_decision: DecisionCategory | null;
  notes: string;
}

export interface CallReport {
  call: Call;
  policy: Policy | null;
  events: ConversationEvent[];
  workflow_transitions: WorkflowTransitionItem[];
  agent_runs: AgentRun[];
  findings: AgentFinding[];
  safety_decisions: SafetyDecision[];
  audit_logs: AuditLogEntry[];
  human_reviews: HumanReview[];
}

export interface DecisionCounts {
  SAFE: number;
  WARN: number;
  BLOCK: number;
  REVIEW: number;
  pending: number;
}

export interface ViolationCategoryCount {
  category: string;
  severity: SeverityLevel;
  count: number;
  verified_count: number;
}

export interface CallVolumePoint {
  date: string;
  total: number;
  SAFE: number;
  WARN: number;
  BLOCK: number;
  REVIEW: number;
  pending: number;
}

export interface AgentPerformanceMetric {
  agent_name: string;
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  timed_out_runs: number;
  avg_latency_ms: number | null;
}

export interface RecentCallSummary {
  id: string;
  external_call_id: string;
  agent_name: string;
  status: string;
  current_decision: DecisionCategory | null;
  created_at: string;
}

export interface AnalyticsOverview {
  total_calls: number;
  active_calls: number;
  completed_calls: number;
  analyzed_calls: number;
  decision_counts: DecisionCounts;
  critical_violations_count: number;
  total_findings_count: number;
  avg_realtime_latency_ms: number | null;
  avg_postcall_latency_ms: number | null;
  recent_calls: RecentCallSummary[];
  recent_activity: AuditLogEntry[];
  violation_distribution: ViolationCategoryCount[];
  call_volume: CallVolumePoint[];
  agent_performance: AgentPerformanceMetric[];
}
