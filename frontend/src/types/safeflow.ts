export type PageKey =
  | "overview"
  | "calls"
  | "audio"
  | "policies"
  | "review"
  | "observability"
  | "health";

export type ThemeMode = "light" | "dark";

export type CallStatus = "active" | "completed" | "analyzed";
export type ProcessingStatus =
  | "CREATED"
  | "ACTIVE"
  | "QUEUED"
  | "ANALYZING"
  | "COMPLETED"
  | "COMPLETED_WITH_WARNINGS"
  | "FAILED";

export type DecisionCategory = "SAFE" | "WARN" | "BLOCK" | "REVIEW";
export type AgentRunStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT";
export type ComponentHealthStatus = "Operational" | "Degraded" | "Unavailable";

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
  overall_health: ComponentHealthStatus;
  app: string;
  environment: string;
  database: string;
  gemini_model: string;
  gemini_configured: string;
}

export interface HealthComponentCheck {
  key: string;
  name: string;
  category: string;
  status: ComponentHealthStatus;
  message: string;
  last_success_at: string | null;
  last_checked_at: string;
  latency_ms: number | null;
}

export interface CredentialStatusItem {
  key_id: string;
  label: string;
  status: string;
  request_count: number;
  success_count: number;
  failure_count: number;
  fallback_used_count: number;
  average_latency_ms: number | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error_category: string | null;
  last_error_message: string | null;
  cooldown_until: string | null;
}

export interface ProviderManagerStatusResponse {
  provider: string;
  model_name: string;
  routing_mode: string;
  provider_status: string;
  configured_key_count: number;
  active_key_id: string | null;
  request_count: number;
  success_count: number;
  failure_count: number;
  fallback_count: number;
  average_latency_ms: number | null;
  last_successful_request_at: string | null;
  last_error_at: string | null;
  last_error_category: string | null;
  last_error_message: string | null;
  credentials: CredentialStatusItem[];
}

export interface DetailedSystemHealthResponse {
  overall_status: ComponentHealthStatus;
  checked_at: string;
  gemini_model: string;
  gemini_configured: boolean;
  provider_status?: ProviderManagerStatusResponse | null;
  components: HealthComponentCheck[];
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
  processing_status: ProcessingStatus;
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
  audio_recording_id?: string | null;
  segment_id?: string | null;
  start_ms?: number | null;
  end_ms?: number | null;
  timestamp_precision?: "word" | "segment" | "unavailable" | null;
  timestamp_confidence?: number | null;
  audio_verified?: boolean;
}

export interface TranscriptWordItem {
  word: string;
  start_ms: number;
  end_ms: number;
  confidence: number | null;
}

export interface AudioRecording {
  id: string;
  call_id: string;
  original_filename: string;
  content_type: string;
  file_extension: string;
  byte_size: number;
  sha256_checksum: string;
  duration_ms: number | null;
  sample_rate_hz: number | null;
  channels: number | null;
  upload_source: string;
  uploaded_by: string;
  training_authorized: boolean;
  retention_until: string;
  deleted_at: string | null;
  transcription_status:
    | "pending"
    | "completed"
    | "no_speech"
    | "unsupported_language"
    | "failed"
    | "unavailable"
    | string;
  transcription_engine: string | null;
  transcription_engine_version: string | null;
  language: string | null;
  language_probability: number | null;
  transcription_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface TranscriptSegment {
  id: string;
  call_id: string;
  audio_recording_id: string;
  event_id: string | null;
  seq: number;
  speaker: string | null;
  text: string;
  start_ms: number;
  end_ms: number;
  confidence: number | null;
  timestamp_precision: "word" | "segment";
  words_json: TranscriptWordItem[];
  alignment_score: number | null;
  created_at: string;
}

export interface AudioUploadResponse {
  recording: AudioRecording;
  segments: TranscriptSegment[];
  linked_findings_count: number;
}

export interface AudioAccessGrant {
  call_id: string;
  audio_id: string;
  token: string;
  token_type: "bearer";
  expires_in_seconds: number;
  expires_at: string;
  stream_url: string;
}

export interface AudioDeleteResponse {
  call_id: string;
  audio_id: string;
  deleted: boolean;
  cleared_findings_count: number;
  audit_log_id: string;
}

export interface VoiceDetectionSummary {
  finding_id: string;
  call_id: string;
  external_call_id: string;
  audio_recording_id: string;
  segment_id: string | null;
  category: string;
  severity: SeverityLevel;
  title: string;
  quote: string;
  start_ms: number;
  end_ms: number;
  timestamp_precision: "word" | "segment";
  timestamp_confidence: number | null;
  created_at: string;
}

export interface VoiceEvidenceOverviewSummary {
  calls_with_recordings: number;
  total_recordings: number;
  audio_verified_detections: number;
  latest_voice_detections: VoiceDetectionSummary[];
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

export interface WorkflowStateSummary {
  current_stage: string;
  expected_next_stage: string;
  is_valid: boolean;
  authenticated: boolean;
  confirmed: boolean;
  executed_tx_count: number;
  call_ended: boolean;
}

export type StageProgressState =
  | "completed"
  | "completed_with_warnings"
  | "in_progress"
  | "failed"
  | "pending"
  | "skipped";

export interface ProcessingStageItem {
  key: string;
  label: string;
  status: StageProgressState;
  detail: string;
}

export interface AgentRun {
  id: string;
  call_id: string;
  execution_id: string | null;
  stage: string;
  agent_name: string;
  status: string;
  normalized_status: AgentRunStatus;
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

export interface GlobalFindingItem {
  id: string;
  call_id: string;
  external_call_id: string;
  call_decision: DecisionCategory | null;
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
  execution_id: string | null;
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
  workflow_state: WorkflowStateSummary;
  workflow_transitions: WorkflowTransitionItem[];
  processing_stages: ProcessingStageItem[];
  latest_agent_runs: AgentRun[];
  agent_runs: AgentRun[];
  findings: AgentFinding[];
  latest_decision: SafetyDecision | null;
  safety_decisions: SafetyDecision[];
  audit_logs: AuditLogEntry[];
  human_reviews: HumanReview[];
  audio_recordings?: AudioRecording[];
  transcript_segments?: TranscriptSegment[];
}

export interface DecisionCounts {
  SAFE: number;
  WARN: number;
  BLOCK: number;
  REVIEW: number;
  pending: number;
}

export interface ProcessingCounts {
  completed: number;
  partial: number;
  failed: number;
  in_progress: number;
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
  last_status: string | null;
  last_error_message: string | null;
  last_success_at: string | null;
}

export interface RecentCallSummary {
  id: string;
  external_call_id: string;
  agent_name: string;
  status: string;
  processing_status: ProcessingStatus;
  current_stage: string;
  current_decision: DecisionCategory | null;
  agent_execution_status: string;
  agents_succeeded: number;
  agents_total: number;
  event_count: number;
  created_at: string;
}

export interface AnalyticsOverview {
  total_calls: number;
  active_calls: number;
  completed_calls: number;
  analyzed_calls: number;
  calls_requiring_review: number;
  failed_processing_calls: number;
  incomplete_calls?: number;
  decision_counts: DecisionCounts;
  processing_counts?: ProcessingCounts;
  critical_violations_count: number;
  total_findings_count: number;
  avg_realtime_latency_ms: number | null;
  avg_postcall_latency_ms: number | null;
  system_health_status: ComponentHealthStatus;
  recent_calls: RecentCallSummary[];
  recent_activity: AuditLogEntry[];
  violation_distribution: ViolationCategoryCount[];
  call_volume: CallVolumePoint[];
  agent_performance: AgentPerformanceMetric[];
  voice_evidence?: VoiceEvidenceOverviewSummary;
}
