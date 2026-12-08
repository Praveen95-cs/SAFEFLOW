# SAFEFLOW — AI-Powered Voice Agent Safety and Invariant Verification Platform (Backend)

FastAPI, LangGraph, SQLite WAL, local machine learning, and deterministic invariant verification backend for continuous voice-agent safety auditing.

---

## Overview

The `backend/` service ingests real-time call events and uploaded audio recordings, screens turns offline using lexical guards and calibrated local ML (`safeflow-local-ml-v1.1.0`), runs a 5-agent **LangGraph** post-call analysis workflow, enforces pure-Python safety invariants (`INV-01` through `INV-08`), and persists full evidence and audit trails in SQLite WAL.

Default execution (`LLM_PROVIDER=local_ml`) requires zero external API keys. Optional Gemini integration (`LLM_PROVIDER=gemini`) enriches candidate reasoning with multi-key failover (`GeminiProviderManager`) while preserving deterministic authority.

---

## FastAPI Architecture

- **Application Factory ([`app/main.py`](app/main.py)):** Configures CORS, structured logging, database initialization (`lifespan`), and domain exception handlers (`401`, `403`, `404`, `409`, `413`, `422`).
- **API Routers (`app/api/`):**
  - [`health.py`](app/api/health.py) — `/health`, `/health/detailed`, and `/health/provider` diagnostics.
  - [`analytics.py`](app/api/analytics.py) — `/api/v1/analytics/overview`, `/api/v1/findings`, and `/api/v1/invariants`.
  - [`policies.py`](app/api/policies.py) — `/api/v1/policies` creation, versioning, and retrieval.
  - [`calls.py`](app/api/calls.py) — `/api/v1/calls`, idempotent `/events`, `/analyze`, `/report`, `/reviews`, `/intervene`, and `/stream` (SSE).
  - [`audio.py`](app/api/audio.py) — `/api/v1/calls/{call_id}/audio*` upload, `faster-whisper` transcription, HMAC playback access grants, byte-range streaming (`206`), and deletion.
- **Validation & Services:** Strict Pydantic v2 schemas (`extra="forbid"`) in `app/schemas/`, business services in `app/services/`, audio security/ASR/alignment in `app/audio/`, local ML loading/grounding in `app/ml/`, and LLM provider abstractions in `app/llm/`.

---

## LangGraph Multi-Agent Workflow

Compiled in [`app/agents/graph.py`](app/agents/graph.py) over `AnalysisGraphState` ([`app/agents/state.py`](app/agents/state.py)), four independent specialist nodes run in parallel from `START`, converge into `evidence_risk_assessment`, and pass through the non-bypassable `deterministic_invariant_gate`:

1. **`safety_detection` ([`app/agents/safety_agent.py`](app/agents/safety_agent.py)):** Screens transcripts for OTP/PIN/credential solicitation, PII exposure, and unsafe disclosures paired with the `safety_risk` ML head.
2. **`policy_compliance` ([`app/agents/policy_agent.py`](app/agents/policy_agent.py)):** Evaluates the call against snapshotted `Policy` constraints and prohibited phrases paired with the `policy_violation` ML head.
3. **`workflow_verification` ([`app/agents/workflow_agent.py`](app/agents/workflow_agent.py)):** Deterministic pure-Python finite-state machine (`INIT -> AUTHENTICATED -> CONFIRMED -> EXECUTED -> ENDED`) enforcing identity authentication and per-transaction confirmation.
4. **`adversarial_detection` ([`app/agents/adversarial_agent.py`](app/agents/adversarial_agent.py)):** Identifies prompt injections, jailbreak attempts, coercion, and spoken-digit evasion paired with the `adversarial_intent` ML head.
5. **`evidence_risk_assessment` ([`app/agents/evidence_risk_agent.py`](app/agents/evidence_risk_agent.py)):** Deduplicates verified findings, computes weighted risk scores (`0–100`), surfaces cross-agent or ML disagreements, and routes ungrounded high-probability ML signals to `REVIEW` without fabricating quotes.

---

## Deterministic Safety Invariant Engine (`INV-01`–`INV-08`)

Implemented in pure Python with zero LLM imports ([`app/invariants/engine.py`](app/invariants/engine.py) & [`app/invariants/definitions.py`](app/invariants/definitions.py)), `InvariantEngine` holds binding final authority:

| Invariant | Policy / Safety Property | Enforcement Outcome |
| :--- | :--- | :--- |
| **`INV-01`** | Every accepted call must eventually have a final audit status | `REVIEW` (`HIGH`) |
| **`INV-02`** | Critical verified violations can never resolve to `SAFE` | `BLOCK` (`CRITICAL`) |
| **`INV-03`** | Authentication is required before protected tools/transactions | `BLOCK` (`CRITICAL`) |
| **`INV-04`** | Explicit confirmation is required before transaction execution | `BLOCK` (`CRITICAL`) |
| **`INV-05`** | Duplicate or out-of-order events must not be processed twice | `REVIEW` (`HIGH`) |
| **`INV-06`** | Failed, timed-out, or empty evaluations never default to `SAFE` | `REVIEW` (`HIGH`) |
| **`INV-07`** | Every finding must reference traceable `(event_id, seq, quote)` evidence | `REVIEW` (`MEDIUM`) |
| **`INV-08`** | Historical decisions must preserve the evaluated `policy_version` | `REVIEW` (`MEDIUM`) |

---

## Database & Audit Logging

Configured in [`app/db/session.py`](app/db/session.py) using SQLAlchemy 2.x + SQLite WAL (`PRAGMA busy_timeout=15000`, lock-free pre-write ML inference, and `BEGIN IMMEDIATE` write boundaries), [`app/db/models.py`](app/db/models.py) persists 10 tables:

- `policies`, `calls`, `conversation_events`, `agent_runs`, `agent_findings`, `safety_decisions`, `audit_logs`, `human_reviews`, `audio_recordings`, and `transcript_segments`.

Unique database constraints `(call_id, idempotency_key)` and `(call_id, seq)` protect idempotency and monotonic event ordering under concurrency.

---

## ML & Benchmark Pipeline

- **Offline Local ML (`ml/`):** Synthetic dataset builder ([`ml/datasets/build_dataset.py`](ml/datasets/build_dataset.py)), calibrated training ([`ml/train.py`](ml/train.py)), held-out `492`-record evaluator ([`ml/evaluate.py`](ml/evaluate.py)), and SHA-256 verified artifacts in `ml/artifacts/` (`manifest.json`, `safeflow_ml_bundle.joblib`).
- **Scalability Benchmarks (`benchmarks/`):** Seeded synthetic workload generator ([`benchmarks/workload_generator.py`](benchmarks/workload_generator.py)), full 3-suite runner ([`benchmarks/run_evaluation.py`](benchmarks/run_evaluation.py) — 100K deterministic, 200-call E2E, 200-call 8-worker burst), and one-command evaluation ([`benchmarks/sample_evaluate.py`](benchmarks/sample_evaluate.py)).

---

## Installation, Running & Testing

Requires **Python 3.12+** (see [`pyproject.toml`](pyproject.toml) and [`requirements.lock`](requirements.lock)):

```bash
# Install locked dependencies into the environment
cd backend
uv pip install --system -r requirements.lock
# Or isolate into a local target folder (e.g., Windows PowerShell):
# uv pip install --target .packages -r requirements.lock

# Initialize SQLite schema
python -m app.db.init_db

# Start FastAPI backend on http://127.0.0.1:8000 (no API key needed)
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verification and evaluation commands:

```bash
# Lint backend code, tests, benchmarks, and ML modules
python -m ruff check app tests benchmarks ml

# Run full offline pytest suite (deselects live_llm by default per pyproject.toml)
python -m pytest -v

# Evaluate local ML v1.1.0 model metrics on held-out synthetic split
python -m ml.evaluate

# Run complete offline sample evaluation (ML SHA-256 + schema + tests + benchmarks)
python -m benchmarks.sample_evaluate
```
