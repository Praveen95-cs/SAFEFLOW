# SAFEFLOW 2.0 — Engineering Challenge Submission

**Problem Number & Title:** Problem 4 — AI Voice Agent Safety & Invariant Verification  
**Candidate Name:** Praveen S  
**Institution & Roll Identifier:** Madras Institute of Technology (MIT), Anna University — Roll No. `2023503013`  
**GitHub Repository Link:** https://github.com/Praveen95-cs/SAFEFLOW  
**Target Commit Hash:** Pending (the final commit SHA will be inserted after the submission commit is created)

---

## 1. Problem Definition

Autonomous voice agents handling authentication, OTP/PIN prompts, and transfers fail where probabilistic LLMs miss: spoken-digit credential leaks, prompt injections, skipped workflow confirmations, ungrounded claims, and silent `SAFE` defaults during LLM timeouts or quota exhaustion (`429`). Auditing toward `100,000` daily calls requires decoupling deterministic enforcement and offline ML from remote LLM latency while preserving immutable auditability.

## 2. Solution Approach with Use Case

In a retail-banking transfer call, SAFEFLOW ingests ordered events (`utterance`, `auth_verified`, `confirmation`, `tool_call`, `transaction_executed`, `call_ended`). Real-time lexical guards and pre-write local ML evaluate each turn for OTP solicitation or prompt injection without blocking or overwriting prior strict verdicts, emitting simulated operator guidance (`WARN`/`BLOCK`). Post-call, five LangGraph agents analyze safety, policy compliance, workflow order, manipulation, and evidence synthesis before `InvariantEngine` enforces `BLOCK` on skipped auth/confirmation (`INV-03`/`INV-04`) or verified credential breaches (`INV-02`), and `REVIEW` on provider/evidence failures (`INV-06`/`INV-07`). Uploaded call recordings also support SHA-256 vaulted playback and local timestamped speech alignment.

## 3. User Interface Design

A responsive 7-route **React 19 + TypeScript + Tailwind v4** console (light/dark themes) separates triage from deep traces:
- **Overview & Call Monitoring**: Reconciles counts (`SAFE+WARN+BLOCK+REVIEW+Pending == Total`), live console, and ledger investigation separating turn guidance from final `SafetyDecision` outcomes.
- **Audio Recognition**: Dedicated `#audio` workspace tracking Audio Uploaded, Transcription Completed, Evidence Aligned, and Human-Reviewed states with word-level seek controls.
- **Policies, Review, Observability & Health**: Displays versioned policies, `INV-01..08`, prioritized review queue (`INV-02` non-downgrade), agent/ML/Gemini telemetry, and offline benchmarks.

## 4. System Architecture & Technical Approach

SAFEFLOW is a FastAPI monolith backed by `10` SQLite WAL ORM tables (`policies`, `calls`, `conversation_events`, `agent_runs`, `agent_findings`, `safety_decisions`, `audit_logs`, `human_reviews`, `audio_recordings`, `transcript_segments`):
- **Local ML (`safeflow-local-ml-v1.1.0`)**: Word+char TF-IDF (`8,464` features) feeding 3 calibrated Logistic Regression heads (`2,484` synthetic rows; `high_conf_f1=0.9459`, `escalated_recall=1.0`, `0` critical misses on `492` held-out rows), SHA-256 checked via `manifest.json`.
- **5-Agent LangGraph Graph**: Parallel fan-out (`safety_detection`, `policy_compliance`, deterministic FSM `workflow_verification`, `adversarial_detection`) into `evidence_risk_assessment`, handling disagreements and ungrounded ML escalations.
- **Zero-Key Offline Default & ASR**: `LLM_PROVIDER=local_ml` requires no keys; optional `GeminiProviderManager` adds `PRIMARY_FALLBACK`/`ROUND_ROBIN`. Uploaded recordings stream via HMAC grants and `faster-whisper` (`tiny.en`) word timestamps.

## 5. Invariants, Concurrency & Edge Conditions

Pure-Python `InvariantEngine` (zero LLM imports) enforces binding floors: `INV-01` (final status), `INV-02` (critical verified never `SAFE`), `INV-03` (auth before protected tools), `INV-04` (confirmation per execution), `INV-05` (duplicate/sequence integrity), `INV-06` (failures/timeouts/`0`-event calls fail closed to `REVIEW`), `INV-07` (`(event_id, seq, quote)` substring grounding), and `INV-08` (`policy_version` snapshots). Under concurrency, ML runs pre-lock, read snapshots close via `end_sqlite_read_tx`, and SQLite WAL writes acquire `BEGIN IMMEDIATE` (`busy_timeout=15000`), enforcing unique `(call_id, idempotency_key)` and `(call_id, seq)` keys.

## 6. Empirical Benchmarks & Performance Metrics

Measured locally on synthetic workloads with `MockLLMProvider` (`seed=42`, Windows 11 AMD64, 16 CPUs, Python `3.12.13`, SQLite `3.53.1`; non-production local measurements):
- **Deterministic 100K**: `100,000` calls (`343,227` events), `3,625.31` calls/s (`12,443.04` ev/s, `27.584 s`), P50/P95/P99 `0.1097`/`0.2892`/`0.5547 ms`, F1 `1.0`, `0` errors, `100.00%` audit.
- **Full Pipeline (200 E2E)**: `200` calls (`725` events), `8.37` calls/s (`23.891 s`), P50/P95 `124.05`/`158.13 ms`, F1 `1.0`, `0` errors, `100.00%` audit.
- **Concurrent Peak (8 Workers)**: `200` calls (`1,325` HTTP reqs), `8.72` calls/s (`22.925 s`), `0` request/lock errors, `5/5` duplicates prevented, P50/P95 `517.31`/`2,999.91 ms`, `100.00%` audit.
- **Suites & Runtime**: `137` backend pytest pass (`1` `live_llm` deselected), Ruff clean, `29` frontend tests + `tsc` + Vite pass; `sample_evaluate` completes in `95.45 s` (`< 3 min`).

## 7. Trade-Off Analysis & Scalability Limits

At 10× volume, serialized SQLite WAL writes (`P95=2,999.91 ms` burst) and synchronous Gemini API latency constrain throughput. Production remediation swaps `DATABASE_URL` to MVCC PostgreSQL and offloads LangGraph nodes onto horizontal queues while sub-15 ms `local_ml` triage selectively escalates uncertain calls. Synthetic templates bound zero-shot recall, `/intervene` stays simulated, and voice evidence covers uploaded audio only.

## 8. AI Assistance Audit Log

- **Tools Used:** Google Antigravity, Google Gemini, and ChatGPT for architecture design, scaffolding, UI refinement, and adversarial test authoring.
- **Verified Bugs Fixed:** (1) Under `concurrent_peak_200`, `BEGIN DEFERRED` caused `3` `SQLITE_BUSY` read-to-write lock-upgrade `500` errors masked by substring matching; diagnosed via SQLAlchemy `handle_error` and resolved with pre-lock ML + `BEGIN IMMEDIATE`. (2) `faster_whisper` passed unsupported `metadata_errors="ignore"` to PyAV (`TypeError`); fixed via `_decode_audio_to_float32` fallback. (3) UI `6500%` risk-score scaling mismatch (`0–100` normalized) was resolved with formatting tests.
