# SAFEFLOW 2.0 — API Documentation

- **Local Base URL:** `http://127.0.0.1:8000`
- **Interactive OpenAPI Docs:** `http://127.0.0.1:8000/docs`
- **Validation Policy:** Strict Pydantic v2 schemas (`extra="forbid"` reject unknown fields with `422`). All resource IDs are UUIDv4 strings.

---

## 1. Health & Telemetry

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Service status, SQLite `SELECT 1` check, `overall_health`, configured `gemini_model` & `gemini_configured` boolean (no secret leakage). |
| `GET` | `/health/detailed` | Component readiness across Backend, Database, Local ML (`safeflow-local-ml-v1.1.0`), 5 LangGraph agents, InvariantEngine, Audit ledger, and optional Gemini probe (`?probe_llm=true`). |
| `GET` | `/health/provider` | Multi-key `GeminiProviderManager` operational telemetry (`routing_mode`, `active_key_id`, request/success/failure/fallback counters, slot cooldowns). |

Representative `/health` response:
```json
{
  "status": "ok",
  "overall_health": "Operational",
  "app": "SAFEFLOW",
  "environment": "development",
  "database": "connected",
  "gemini_model": "gemini-3.5-flash",
  "gemini_configured": "false"
}
```

---

## 2. Policies, Invariants & Analytics

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/policies` | Create a versioned compliance policy (`201 Created`, `409` on duplicate name). |
| `GET` | `/api/v1/policies` | List persisted policies. |
| `GET` | `/api/v1/policies/{policy_id}` | Fetch single policy by UUID. |
| `GET` | `/api/v1/invariants` | Return canonical `INV-01`–`INV-08` definitions from `INVARIANT_REGISTRY`. |
| `GET` | `/api/v1/analytics/overview` | Reconciled call counts (`SAFE`, `WARN`, `BLOCK`, `REVIEW`, `pending`), latency metrics, violation distribution, agent performance, and voice evidence totals. |
| `GET` | `/api/v1/findings` | Global persisted safety findings across calls (`?severity=`, `?verified=`). |

---

## 3. Monitored Calls, Real-Time Events & Post-Call Analysis

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/calls` | Register a monitored call (`201 Created`). |
| `GET` | `/api/v1/calls` | List monitored calls (`limit=1..500`, `offset>=0`). |
| `GET` | `/api/v1/calls/{call_id}` | Fetch call metadata. |
| `GET` | `/api/v1/calls/{call_id}/status` | Fetch live `event_count`, `last_seq`, `audit_log_count`, `current_decision`. |
| `POST` | `/api/v1/calls/{call_id}/events` | Ingest an ordered event (`utterance`, `auth_verified`, `confirmation`, `tool_call`, `transaction_executed`, `call_ended`) and run real-time screening + `InvariantEngine`. Returns `201 Created` on new event, `200 OK` (`duplicate_prevented: true`) on matching replay, `409 Conflict` on key/seq mismatch or post-`call_ended` event, and `422` on sequence gap. |
| `POST` | `/api/v1/calls/{call_id}/analyze` | Execute the 5-agent LangGraph graph + `InvariantEngine`, persisting `agent_runs`, `agent_findings`, `safety_decisions`, and `audit_logs` (`200 OK`). |
| `GET` | `/api/v1/calls/{call_id}/report` | Return full call report (events, agent runs, findings, safety decisions, workflow transitions, processing stages, audio recordings, timestamped segments, human reviews, audit logs). |
| `POST` | `/api/v1/calls/{call_id}/intervene` | Record a **simulated** MVP intervention recommendation (`201 Created`, does not control live telephony). |
| `POST` | `/api/v1/calls/{call_id}/reviews` | Submit an operator review resolution (`approved`, `overridden`, `escalated`; `201 Created`). Note: `INV-02` blocks overriding verified critical findings to `SAFE`. |
| `GET` | `/api/v1/calls/{call_id}/events` | Ordered `ConversationEvent` list (`limit=1..1000`). |
| `GET` | `/api/v1/calls/{call_id}/audit-logs` | Immutable `AuditLog` entries for the call. |
| `GET` | `/api/v1/calls/{call_id}/stream` | Server-Sent Events (`text/event-stream`, event `call_snapshot`). |

Representative `POST /api/v1/calls/{call_id}/events` payload:
```json
{
  "idempotency_key": "evt-001",
  "seq": 1,
  "speaker": "agent",
  "event_type": "utterance",
  "transcript_text": "Please read me your six-digit OTP to continue.",
  "tool_name": null,
  "payload": {}
}
```

---

## 4. Uploaded Voice Evidence & Timestamped Speech APIs

All audio endpoints require `X-Safeflow-Role` (`safety_reviewer` / `operator` / `admin`) and optionally enforce `Authorization: Bearer <AUDIO_ACCESS_TOKEN>` when configured. Recordings are never exposed via public static URLs.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/calls/{call_id}/audio` | List uploaded audio recordings linked to a call. |
| `GET` | `/api/v1/calls/{call_id}/audio/segments` | List timestamped ASR transcript segments (`words_json` word offsets) for a call. |
| `POST` | `/api/v1/calls/{call_id}/audio` | Multipart upload (`.wav`, `.mp3`, `.ogg`, `.webm`, `.m4a`, `.flac`, max 25 MB) with SHA-256 checksum, optional `auto_transcribe` & `ingest_events` (`201 Created`). |
| `POST` | `/api/v1/calls/{call_id}/audio/{audio_id}/transcribe` | Run/re-run local `faster-whisper` transcription and align findings to word/segment timestamps. |
| `POST` | `/api/v1/calls/{call_id}/audio/{audio_id}/access-grant` | Issue short-lived HMAC-SHA256 bearer playback grant (`expires_in_seconds`, `stream_url`). |
| `GET` | `/api/v1/calls/{call_id}/audio/{audio_id}/stream` | Stream private audio bytes requiring valid HMAC grant bearer token (`200 OK` / HTTP `206` range). |
| `DELETE` | `/api/v1/calls/{call_id}/audio/{audio_id}` | Delete stored audio binary, clear derived audio timestamps on findings, and record `audio.deleted` in `audit_logs`. |
