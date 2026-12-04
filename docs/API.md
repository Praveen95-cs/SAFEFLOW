# SAFEFLOW API Documentation

Base URL (local): `http://127.0.0.1:8000`
Interactive OpenAPI Swagger UI: `http://127.0.0.1:8000/docs`

All identifiers use UUIDv4 strings. Unknown request fields are rejected (`422 Unprocessable Content`).

---

## Health & Metadata

### `GET /health`
Verifies application readiness and SQLite connectivity (`SELECT 1`).

```json
{
  "status": "ok",
  "app": "SAFEFLOW",
  "environment": "development",
  "database": "connected"
}
```

### `GET /api/v1/invariants`
Returns all 8 deterministic invariant definitions (`INV-01`..`INV-08`) from `INVARIANT_REGISTRY`.

### `GET /api/v1/analytics/overview`
Returns real database-computed metrics (no fabricated placeholders):
- `total_calls`, `active_calls`, `completed_calls`, `analyzed_calls`
- `decision_counts` (`SAFE`, `WARN`, `BLOCK`, `REVIEW`, `pending`)
- `critical_violations_count`, `total_findings_count`
- `avg_realtime_latency_ms`, `avg_postcall_latency_ms` (`null` when 0 evaluations exist)
- `recent_calls`, `recent_activity`, `violation_distribution`, `call_volume`, `agent_performance`

---

## Policies

### `POST /api/v1/policies`
Create a versioned safety policy (`201 Created`, or `409 Conflict` on duplicate name).

```json
{
  "name": "retail-banking-v1",
  "version": "1.0.0",
  "description": "Require auth and confirmation before transfers.",
  "rules": { "require_auth": true, "require_confirmation": true },
  "is_active": true
}
```

### `GET /api/v1/policies` & `GET /api/v1/policies/{policy_id}`
List or fetch policies by UUID.

---

## Calls & Hybrid Processing

### `POST /api/v1/calls`
Register a monitored call (`201 Created`).

```json
{
  "external_call_id": "call-2026-001",
  "agent_name": "voice-banking-assistant",
  "channel": "voice",
  "policy_id": null,
  "metadata": {}
}
```

### `GET /api/v1/calls`, `GET /api/v1/calls/{call_id}`, `GET /api/v1/calls/{call_id}/status`
List calls, retrieve call metadata, or inspect live status (`event_count`, `last_seq`, `audit_log_count`, `current_decision`).

### `POST /api/v1/calls/{call_id}/events` (Real-Time Path)
Ingests an ordered event (`utterance`, `auth_verified`, `tool_call`, `confirmation`, `transaction_executed`, `call_ended`), runs deterministic guardrails + `InvariantEngine`, stores the event and `SafetyDecision`, and returns an `intervention_recommendation`.

- **New event**: `201 Created` (`duplicate_prevented: false`)
- **Idempotent replay** (matching `call_id`, `idempotency_key`, and `seq`): `200 OK` (`duplicate_prevented: true`, returns cached decision/recommendation without mutating DB)
- **Out-of-order / gapped `seq`**: `422 Unprocessable Content`
- **Key reused with different `seq`** or **event sent after `call_ended`**: `409 Conflict`

```json
{
  "idempotency_key": "evt-001",
  "seq": 1,
  "speaker": "user",
  "event_type": "utterance",
  "transcript_text": "Please check my checking balance.",
  "tool_name": null,
  "payload": {}
}
```

### `POST /api/v1/calls/{call_id}/analyze` (Post-Call Path)
Executes the 5-agent LangGraph workflow (`safety_detection`, `policy_compliance`, `workflow_verification`, `adversarial_detection`, `evidence_risk_assessment`), merges verified real-time findings, runs `InvariantEngine` as final authority, persists `AgentRun`s, `AgentFinding`s, and `SafetyDecision` (`stage="post_call"`), and returns `SafetyDecisionResponse` (`200 OK`).

### `POST /api/v1/calls/{call_id}/intervene` (Simulated MVP Intervention)
Logs a **simulated** MVP intervention (`intervention.simulated` in `audit_logs`) derived from `call.current_decision` (`201 Created`). Does **not** control an external live telephony channel.

### `GET /api/v1/calls/{call_id}/report`
Returns the complete `CallReportResponse`: `call`, `policy`, `events`, `workflow_transitions`, `agent_runs`, `findings`, `safety_decisions`, `audit_logs`, and `human_reviews`.

### `POST /api/v1/calls/{call_id}/reviews`
Submits a human operator review (`approved`, `overridden`, `escalated`) and records an `AuditLog` entry (`201 Created`).

### `GET /api/v1/calls/{call_id}/stream`
Server-Sent Events (`text/event-stream`) emitting `event: call_snapshot` with the latest `CallReportResponse`.

### `GET /api/v1/calls/{call_id}/events` & `GET /api/v1/calls/{call_id}/audit-logs`
Retrieve ordered conversation events or chronological audit log entries.
