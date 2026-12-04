# SAFEFLOW 2.0 — System Design

## 1. Runtime Topology & Modules

SAFEFLOW is structured as a modular monolith combining a **FastAPI** backend (`backend/app/`), embedded **Local ML** inference (`backend/app/ml/`, `backend/ml/`), private local **Audio Evidence** storage (`backend/app/audio/`), **SQLite WAL** persistence (`backend/app/db/`), and a **React 19 + TypeScript + Tailwind v4** dashboard (`frontend/`).

```text
React Operator UI (7 Routes, Hash Navigation)
   ├── REST JSON + SSE (/api/v1/calls/{id}/stream)
   └── Short-Lived Bearer Stream (/api/v1/calls/{id}/audio/{audio_id}/stream)
         │
         ▼
FastAPI Application (backend/app/main.py)
   ├── API Routers: health, policies, calls, audio, analytics
   ├── Services Layer: call_service, realtime, postcall, audio_service, audit_service, analytics_service, health_service
   ├── Pre-Write ML Inference: LocalSafetyMLModel (TF-IDF + 3 calibrated LogisticRegression heads)
   ├── Post-Call Orchestrator: LangGraph 5-agent StateGraph + LLMProvider (local_ml | gemini | mock)
   ├── Pure-Python Verifier: InvariantEngine (INV-01..INV-08) + CallWorkflowStateMachine
   └── Persistence: SQLAlchemy 2.x + SQLite WAL (PRAGMA busy_timeout=15000, BEGIN IMMEDIATE writes)
```

---

## 2. Execution Paths & Latency Design

### A. Real-Time Event Ingestion (`POST /api/v1/calls/{call_id}/events`)
1. **Validation & Pre-Write ML:** Pydantic validates strict request schemas (`extra="forbid"`, `seq >= 1`). Before acquiring a write lock, `precompute_realtime_ml_assessment` runs spoken-digit normalization and `safeflow-local-ml-v1.1.0` inference in memory.
2. **Idempotency & Sequence Gate (`BEGIN IMMEDIATE`):** Within an immediate SQLite write transaction, `call_service.ingest_event` checks for an existing `(call_id, idempotency_key)`:
   - Matching `seq` returns the cached `SafetyDecision` + recommendation (`200 OK`, `duplicate_prevented=true`) with zero mutation.
   - Conflicting `seq` returns `409 Conflict`.
   - Events arriving after `call_ended` return `409 Conflict`.
   - Non-contiguous `seq` returns `422 Unprocessable Content`.
3. **Guardrails & Non-Override Rule:** `realtime.py` runs lexical guards and merges local ML signals with any prior real-time findings, passes everything through `InvariantEngine`, emits turn-level `InterventionRecommendation` (`simulated=true`), and never downgrades stricter prior violations (`WARN`/`BLOCK`) or final post-call verdicts.

### B. Post-Call Five-Agent Audit (`POST /api/v1/calls/{call_id}/analyze`)
1. **Snapshot Read -> Release:** Loads call metadata, ordered `ConversationEvent` rows, `Policy.rules_json`, and real-time verified findings, then explicitly calls `end_sqlite_read_tx(db)` so no read lock is held during ML/LLM work.
2. **Zero-Event Fail-Closed Guard:** Calls with `0` events bypass LLM spending and evaluate straight through `InvariantEngine` (`evaluation_status="failed"` -> `INV-01` & `INV-06` -> `REVIEW`).
3. **Parallel Fan-Out / Fan-In:** Runs batch ML inference (`analyze_call_batch`) once, invokes Agents 1–4 in parallel, converges on Agent 5 (`evidence_risk_assessment`), and executes `deterministic_invariant_gate` (`INV-01..INV-08`).
4. **Atomic Commit (`BEGIN IMMEDIATE`):** Persists `AgentRun` telemetry rows, deduplicated `AgentFinding` rows, `SafetyDecision` (with `policy_version` and `disagreements_json`), updates `Call.status` (`analyzed` on clean completion, keeping `incomplete` posture visible otherwise), and writes `AuditLog`.

---

## 3. SQLite Concurrency & Lock-Free Read-Before-Write Pattern

On SQLite, `BEGIN DEFERRED` upgrades a shared read lock to a write lock at the first `INSERT`/`FLUSH`, triggering `SQLITE_BUSY` errors immediately without waiting for `busy_timeout`. SAFEFLOW prevents lock-upgrade failures via:
- Engine `connect` PRAGMAs: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=15000`, `isolation_level=None`.
- Explicit engine `begin` hook honoring `execution_options={"sqlite_immediate": True}` -> `BEGIN IMMEDIATE`.
- Strict phase separation: **Compute/Infer -> `end_sqlite_read_tx(db)` -> `begin_sqlite_write_tx(db)` -> Re-check -> Commit**.

---

## 4. Provider Resilience & Multi-Key Failover (`backend/app/llm/`)

| Provider Setting | Behavior | External Key Needed |
| --- | --- | --- |
| `LLM_PROVIDER=local_ml` (Default) | Deterministic + `safeflow-local-ml-v1.1.0` structured specialist execution | No |
| `LLM_PROVIDER=mock` | Deterministic fixture provider used in 100K/200 E2E benchmarks | No |
| `LLM_PROVIDER=gemini` | Centralized `GeminiProviderManager` routing across `GEMINI_API_KEY_1..N` (`PRIMARY_FALLBACK` or `ROUND_ROBIN`) | Yes |

- `429 RESOURCE_EXHAUSTED` & `5xx` errors trigger bounded backoff + key rotation/cooldowns.
- `401`/`403` authentication errors disable the bad slot permanently until process restart.
- Total exhaustion or malformed JSON raises `LLMInvocationError`, handled by `InvariantEngine` `INV-06` (`REVIEW`).

---

## 5. Private Voice Evidence & Audio Recognition (`backend/app/audio/`)

- **Storage Isolation (`storage.py`):** Uploaded `.wav`, `.mp3`, `.ogg`, `.webm`, `.m4a`, `.flac` files (<= 25 MB) are saved outside static web paths under `AUDIO_STORAGE_DIR` with SHA-256 checksums, duration/sample-rate metadata, 30-day default retention, and `training_authorized=false`.
- **HMAC Playback Authorization (`security.py`):** Browsers obtain short-lived HMAC-SHA256 bearer grants (`audio_grant_ttl_seconds=300`) scoped to `(call_id, audio_id)` and stream bytes from `GET /api/v1/calls/{id}/audio/{audio_id}/stream` (no public URLs).
- **Local Timestamped ASR (`transcriber.py`):** Uses `faster-whisper` (`tiny.en` default, Silero VAD, word-level timestamps) paired with `_decode_audio_to_float32` so PyAV builds without `av.open(..., metadata_errors=)` decode reliably into 16 kHz mono waveforms. Empty/silent or uncached weights yield honest `no_speech` / `unavailable` status with zero fabricated timestamps.

---

## 6. Frontend Console (`frontend/src/`)

Built with Vite + React 19 + TypeScript + Tailwind CSS v4 with light/dark CSS variables and 7 hash-routed operator pages:
1. `#overview` — Reconciliation counters, 5-agent schematic, latency, recent calls & voice evidence summary.
2. `#calls` / `#live` — Filterable calls table, live turn simulation console, call investigation ledger & audio tab.
3. `#audio` — Dedicated **Audio Recognition** upload workspace, library scan/filter, 4-stage verification state, waveform player, word timestamps, and provenance detections.
4. `#policies` — Versioned compliance policies and `INV-01..INV-08` registry.
5. `#review` — Prioritized manual review triage (`BLOCK` > `REVIEW` > `WARN`/incomplete) with `INV-02` override warning.
6. `#observability` — Live 5-agent telemetry, latency bars, local ML hashes, and `GeminiProviderManager` slot diagnostics.
7. `#health` — Live infrastructure subsystem health cleanly separated from recorded offline scalability benchmarks.
