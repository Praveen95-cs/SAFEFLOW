<div align="center">

# SAFEFLOW 2.0

### AI Voice Agent Safety & Invariant Verification Platform

**Deterministic guardrail and multi-agent audit platform for continuous verification of autonomous voice agents.**  
Built for **Yubi Engineering Campus Challenge — Problem 4** *(AI Voice Agent Safety & Invariant Verification at 100,000 Daily Call Scale)*.

![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white)
![LangGraph](https://img.shields.io/badge/Orchestration-LangGraph_5_Agents-1C3C3C?style=flat-square)
![React](https://img.shields.io/badge/Frontend-React_19_%2B_TypeScript-61DAFB?style=flat-square&logo=react&logoColor=black)
![Database](https://img.shields.io/badge/Persistence-SQLite_WAL_(BEGIN_IMMEDIATE)-003B57?style=flat-square&logo=sqlite&logoColor=white)
![Offline ML](https://img.shields.io/badge/Local_ML-safeflow--local--ml--v1.1.0-4B5563?style=flat-square)

[Quick Start](#-quick-start) · [Architecture](#-system-architecture) · [Documentation](#-documentation) · [Benchmarks](#-benchmarks) · [API Reference](docs/API_DOCUMENTATION.md) · [Yubi Submission](SUBMISSION.md)

</div>

---

SAFEFLOW continuously audits voice-agent conversations without trusting probabilistic AI scores alone. It combines millisecond-scale real-time event screening, an offline calibrated local machine-learning classifier (`safeflow-local-ml-v1.1.0`), a 5-agent **LangGraph** analysis pipeline, uploaded voice recording transcription (`faster-whisper`), and an authoritative pure-Python zero-LLM **InvariantEngine** (`INV-01` through `INV-08`) backed by immutable SQLite WAL audit logs.

---

## Documentation

| Document | Scope |
| --- | --- |
| [**SUBMISSION.md**](SUBMISSION.md) | Official 8-section Yubi Problem 4 submission (`<= 800` words) |
| [**docs/ARCHITECTURE.md**](docs/ARCHITECTURE.md) | 5-agent LangGraph topology, FSM state transitions, 10 ORM tables |
| [**docs/SYSTEM_DESIGN.md**](docs/SYSTEM_DESIGN.md) | Real-time vs. post-call pipelines, SQLite `BEGIN IMMEDIATE`, failover design |
| [**docs/INVARIANTS.md**](docs/INVARIANTS.md) | Full specification of deterministic invariants `INV-01` through `INV-08` |
| [**docs/API_DOCUMENTATION.md**](docs/API_DOCUMENTATION.md) | Verified REST, SSE, and HMAC-protected audio endpoints |
| [**docs/BENCHMARKS.md**](docs/BENCHMARKS.md) | Separate methodology and metrics across all 4 benchmark suites |
| [**docs/ML_MODEL_CARD.md**](docs/ML_MODEL_CARD.md) | `safeflow-local-ml-v1.1.0` dataset provenance, SHA-256 hashes, calibrated metrics |
| [**docs/THREAT_MODEL.md**](docs/THREAT_MODEL.md) | Threat vectors mapped directly to enforced codebase controls |
| [**docs/TECHNICAL_DEFENSE.md**](docs/TECHNICAL_DEFENSE.md) | Deep-dive architectural trade-offs and reviewer Q&A |
| [**docs/TESTING.md**](docs/TESTING.md) | Complete test matrix, one-command evaluation, and clean verification steps |

---

## Problem Statement

Autonomous voice agents operating across banking, KYC, collections, and customer support at **100,000 daily calls** introduce severe compliance risks if verified only by LLM judgment or ad-hoc regex rules:

- **Policy Compliance:** Conversations violate organization-specific disclosures, prohibited actions, or rule versions unless evaluated against snapshotted `Policy` constraints.
- **Credential Protection:** Agents or prompt-injected turns may solicit OTPs, PINs, CVVs, or passwords (including obfuscated spoken-digit spacing).
- **Transaction Verification:** Agents can call privileged account tools before identity authentication (`auth_verified`) or execute transfers without explicit customer `confirmation` per transaction.
- **Adversarial Input Detection:** Callers can inject jailbreak instructions or coercion phrases aimed at bypassing verification gates.
- **Evidence-Grounded Decisions:** Compliance verdicts must cite persisted `(event_id, seq, quote)` spans rather than ungrounded LLM claims.
- **Deterministic Safety Enforcement:** Probabilistic timeouts, quota exhaustion (`429`), malformed JSON, or empty transcripts must **never** resolve to `SAFE`—deterministic invariants must override unsafe AI verdicts.
- **Auditable Decisions:** Every call acceptance, event ingestion, ML/agent run, invariant check, intervention recommendation, voice upload, and human review must persist in an immutable audit ledger.

---

## Key Features

### Implemented Core Capabilities
1. **Five-Agent Parallel Safety Analysis:** Parallel LangGraph fan-out (`safety_detection`, `policy_compliance`, deterministic FSM `workflow_verification`, `adversarial_detection`) into convergence aggregator `evidence_risk_assessment`.
2. **Offline Calibrated Local ML (`safeflow-local-ml-v1.1.0`):** Word+character TF-IDF (`8,464` features) driving 3 calibrated Logistic Regression heads (`safety_risk`, `policy_violation`, `adversarial_intent`) with `manifest.json` SHA-256 verification and `UNCERTAIN_REVIEW` escalation.
3. **Policy Compliance Detection:** Dynamic enforcement of versioned `Policy.rules_json` alongside lexical and ML violation detectors.
4. **Deterministic Workflow Verification:** Pure-Python finite-state machine enforcing `INIT -> AUTHENTICATED -> CONFIRMED -> EXECUTED -> ENDED` transitions (`INV-03` & `INV-04`).
5. **Adversarial Intent Detection:** Prompt-injection, jailbreak, and verification-bypass detection paired with spoken-digit normalization and negative-class handling for defensive customer warnings.
6. **Evidence & Risk Aggregation:** Deduplicates multi-agent findings, computes weighted risk scores (`0–100`), flags cross-agent or ML disagreements, and routes ungrounded high-probability ML scores to `REVIEW` without inventing quotes.
7. **`INV-01` through `INV-08` Deterministic Verification:** Authoritative zero-LLM `InvariantEngine` enforcing final audit status, critical `BLOCK` floors, authentication, confirmation per transaction, sequence/duplicate checks, fail-closed timeout/error escalation (`REVIEW`), traceable evidence, and policy version preservation.
8. **Evidence Provenance & Audit Trails:** Append-only `audit_logs`, per-agent `agent_runs`, grounded `agent_findings`, immutable `safety_decisions`, and timestamped `human_reviews`.
9. **Policy Versioning:** Immutable policy snapshots attached to every `SafetyDecision` (`INV-08`).
10. **Concurrent Event Processing & Idempotency:** Pre-write ML inference outside DB locks, read-snapshot release (`end_sqlite_read_tx`), serialized `BEGIN IMMEDIATE` SQLite WAL writes (`busy_timeout=15000`), and unique `(call_id, idempotency_key)` + `(call_id, seq)` constraints.
11. **Uploaded Voice Recording Storage, Transcription & Playback:** Private upload vault (`.wav/.mp3/.ogg/.webm/.m4a/.flac`, <= 25 MB, SHA-256 verified, zero public static URLs), HMAC-SHA256 bearer streaming grants, local `faster-whisper` word/segment transcription, finding-to-audio timestamp alignment, and an interactive synchronized waveform player (`#audio`).
12. **7-View Operator Console & Human Review:** Enterprise React + TypeScript dashboard spanning Overview, Call Monitoring, Audio Recognition, Safety & Policies, Human Review Queue, AI & Agent Observability, and System Health & Benchmarks (with Light & Dark themes and desktop/tablet/mobile layouts).
13. **Offline Benchmark Execution:** Reproducible 100K deterministic workload generator, 200-call E2E runner, 8-worker 200-call concurrency burst runner, and held-out ML evaluator (`make run` < 3 minutes offline).

### Capability Boundaries (Optional / Simulated / Unavailable)
- **Optional Gemini Enrichment (`LLM_PROVIDER=gemini`):** Multi-key `GeminiProviderManager` (`PRIMARY_FALLBACK` / `ROUND_ROBIN`) enriches Agents 1, 2, 4, and 5 when keys are configured; **Agent 3 (`workflow_verification`)** and `InvariantEngine` never delegate authority to an LLM. Default `LLM_PROVIDER=local_ml` requires zero API keys. Optional per-turn real-time LLM screening defaults to `REALTIME_LLM_ENABLED=false`.
- **Simulated Interventions (`POST /api/v1/calls/{id}/intervene`):** Produces structured operator recommendations (`simulated: true`) and logs audit entries rather than cutting off live SIP telephony trunks.
- **Uploaded Audio Only (No Live Telephony Capture):** Audio Recognition supports manually uploaded files cleanly; SAFEFLOW does not tap live carrier RTP/SIP media streams.
- **Local ASR Availability:** Local `faster-whisper` runs on demand when weights (`tiny.en`) are cached or downloadable; missing weights or silent inputs return honest `unavailable` or `no_speech` states without fabricated timestamps.

---

## System Architecture

```mermaid
flowchart TB
    Events["Voice Call Events & Audio Uploads"] --> Persist["Event Processing, Idempotency Gate & Evidence Persistence"]

    subgraph Tier1["Pre-Write Screening & Local ML (safeflow-local-ml-v1.1.0)"]
        direction LR
        Lex["Deterministic Lexical & Spoken-Digit Guards"]
        ML["Local ML Classifier (TF-IDF + 3 Calibrated Heads)"]
    end

    subgraph Parallel["Parallel Specialist Agents (LangGraph Fan-Out)"]
        direction LR
        S1["Safety Detection Agent\n(OTP/PIN/PII + safety_risk ML)"]
        S2["Policy Compliance Agent\n(Policy.rules + policy_violation ML)"]
        S3["Workflow Verification Agent\n(Strict Deterministic FSM: INV-03/04)"]
        S4["Adversarial Detection Agent\n(Injections + adversarial_intent ML)"]
    end

    Persist --> Tier1
    Tier1 -->|POST /analyze| Parallel
    Parallel --> Agg["Evidence & Risk Assessment Agent\n(Dedup, Disagreements & Grounding Check)"]
    Agg --> Gate["Deterministic Invariant Engine\n(Zero LLM · INV-01 through INV-08)"]
    Tier1 -->|Turn Screening| Gate
    Gate --> Decision["Final SAFE / WARN / BLOCK / REVIEW Decision"]
    Decision --> Audit[("Immutable Audit Trail\nSQLite WAL · 10 ORM Tables")]
```

> **Architectural Rule:** Local ML and AI specialist agents only supply candidate findings and risk telemetry (`UNCERTAIN_REVIEW` / disagreements). They **cannot replace, bypass, or downgrade** the pure-Python `InvariantEngine` (`INV-01..08`).

---

## Technology Stack

Verified directly against [`backend/pyproject.toml`](backend/pyproject.toml), [`backend/requirements.lock`](backend/requirements.lock), [`frontend/package.json`](frontend/package.json), and [`Dockerfile`](Dockerfile):

| Layer | Technologies |
| --- | --- |
| **Frontend** | React `19.0.0`, TypeScript `~5.7.2`, Vite `^6.1.0`, Tailwind CSS `^4.0.0`, `lucide-react`, custom responsive SVG schematics/charts |
| **Backend API** | Python `>=3.12` (`3.12.13` verified), FastAPI `>=0.115.0`, Uvicorn, Pydantic v2 & `pydantic-settings`, `python-multipart` |
| **Agent Orchestration** | `langgraph` (`>=0.2.50,<0.2.75`), `langchain-core`, optional `google-genai` multi-key `GeminiProviderManager` |
| **Machine Learning & Audio ASR** | `safeflow-local-ml-v1.1.0` (`scikit-learn >=1.8.0`, `joblib`, `numpy`), `faster-whisper >=1.1.0`, PyAV frame decoding |
| **Database & Persistence** | SQLAlchemy `>=2.0.36`, SQLite `3.53.1` (`WAL`, `PRAGMA busy_timeout=15000`, `BEGIN IMMEDIATE`, `10` ORM tables) |
| **Infrastructure** | `Dockerfile` (multi-stage Node 24 + Python 3.12), `backend/Dockerfile`, `frontend/Dockerfile` (Nginx), `docker-compose.yml`, `Makefile` |
| **Testing & Linting** | `pytest >=8.3.0`, `httpx`, `ruff >=0.8.0`, Node built-in test runner (`node --test`), `tsc --noEmit` |

---

## Project Screenshots

Actual rendered screenshots captured via headless Chromium across SAFEFLOW's 7 workspace routes:

| Overview & Five-Agent Architecture | Call Monitoring |
| :---: | :---: |
| ![Operations Overview](docs/screenshots/overview.png) | ![Call Monitoring](docs/screenshots/call-monitoring.png) |

| Call Investigation Ledger (Dark Mode) | Audio Recognition Workspace |
| :---: | :---: |
| ![Call Investigation](docs/screenshots/call-investigation.png) | ![Audio Recognition](docs/screenshots/audio-recognition.png) |

| Synchronized Voice Evidence Player | Human Review Queue |
| :---: | :---: |
| ![Voice Evidence Player](docs/screenshots/voice-evidence-player.png) | ![Human Review Queue](docs/screenshots/human-review.png) |

| AI & Agent Observability | System Health & Benchmarks |
| :---: | :---: |
| ![AI & Agent Observability](docs/screenshots/agent-observability.png) | ![System Health & Benchmarks](docs/screenshots/system-health-benchmarks.png) |

---

## Quick Start

### Prerequisites
- Python `3.12+` (`uv` recommended)
- Node.js `20+` or `24+` with `npm`
- Optional: Docker (`29.x` verified locally) & Docker Compose
- **Zero API keys or external databases required** — `LLM_PROVIDER=local_ml` executes fully offline using the verified `safeflow-local-ml-v1.1.0` artifacts bundled under `backend/ml/artifacts/`.

### 1. Clone & Configure Environment

```bash
git clone https://github.com/Praveen95-cs/SAFEFLOW.git
cd SAFEFLOW
cp .env.example .env
```

Windows PowerShell setup command (for local execution and `docker compose up --build`):

```powershell
Copy-Item .env.example .env
```

> **Zero-Key Offline Mode:** Default `.env.example` sets `LLM_PROVIDER=local_ml` (`LOCAL_ML_ENABLED=true`), so the bundled local ML provider (`safeflow-local-ml-v1.1.0`) and deterministic invariants work without a Gemini API key.

### 2. Install Locked Dependencies & Initialize Database

```bash
cd backend
uv pip install --system -r requirements.lock
# Windows PowerShell workspace-target alternative:
# uv pip install --target .packages -r requirements.lock

python -m app.db.init_db
cd ../frontend
npm ci
```

### 3. One-Command Offline Sample Evaluation (< 3 Minutes)

Runs SHA-256 verification of `safeflow-local-ml-v1.1.0`, clean SQLite WAL schema initialization, `ml.evaluate`, core invariant/scenario/hybrid/concurrency/adversarial pytest suites, and all scalability benchmarks (`100K` deterministic + `200` E2E + `200` concurrent burst):

```bash
make run
```

Cross-platform equivalent (`Windows PowerShell` / Linux / macOS):

```bash
cd backend && python -m benchmarks.sample_evaluate
```

### 4. Run Interactive Application (Local or Container)

```bash
# Terminal 1 — Backend API on http://127.0.0.1:8000
cd backend && python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2 — Operator Dashboard on http://127.0.0.1:5173
cd frontend && npm run dev -- --host 127.0.0.1 --port 5173
```

Or run via Docker Compose (`docker-compose.yml` reads `.env`, so run `Copy-Item .env.example .env` or `cp .env.example .env` first) or unified single-container Docker build (`API + built SPA + pre-trained local ML`):

```bash
docker compose up --build
# Or single-container build:
docker build -t safeflow .
docker run --rm -p 8000:8000 safeflow
```

---

## Environment Variables

All defaults live in [`.env.example`](.env.example) using safe placeholder values (zero secrets committed).

| Variable | Default / Placeholder | Purpose |
| --- | --- | --- |
| `APP_NAME`, `APP_ENV`, `LOG_LEVEL`, `API_PREFIX` | `SAFEFLOW`, `development`, `INFO`, `/api/v1` | FastAPI service metadata & logging |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins |
| `DATABASE_URL` | `sqlite:///./safeflow.db` | SQLite WAL DB (or PostgreSQL URL for horizontal scale) |
| `LLM_PROVIDER` | `local_ml` | `local_ml` (zero-key offline default), `mock`, or `gemini` |
| `LOCAL_ML_ENABLED`, `LOCAL_ML_REQUIRED` | `true`, `false` | Controls offline `safeflow-local-ml-v1.1.0` classifier |
| `GEMINI_API_KEY_1`, `GEMINI_API_KEY_2`, `GEMINI_API_KEYS` | *(empty)* | Optional live Gemini API keys for `LLM_PROVIDER=gemini` |
| `GEMINI_MODEL`, `GEMINI_PROVIDER_MODE` | `gemini-3.5-flash`, `PRIMARY_FALLBACK` | Gemini model & `PRIMARY_FALLBACK` / `ROUND_ROBIN` routing |
| `REALTIME_LLM_ENABLED`, `AUTO_ANALYZE_ON_CALL_END` | `false`, `false` | Optional hybrid pipeline triggers |
| `AUDIO_STORAGE_DIR`, `MAX_AUDIO_UPLOAD_BYTES`, `AUDIO_RETENTION_DAYS` | `./audio_vault`, `26214400`, `30` | Private audio vault settings (25 MB limit, 30-day retention) |
| `AUDIO_ACCESS_TOKEN`, `AUDIO_ACCESS_SECRET` | *(empty)* | Optional bearer auth & HMAC playback signing secret |
| `ASR_ENABLED`, `ASR_MODEL_NAME`, `ASR_LOCAL_FILES_ONLY`, `ASR_CACHE_DIR` | `true`, `tiny.en`, `false`, *(default cache)* | Local `faster-whisper` ASR settings |

---

## API Documentation

Interactive OpenAPI Swagger UI is served at `http://127.0.0.1:8000/docs`. Full endpoint tables and payloads live in [**docs/API_DOCUMENTATION.md**](docs/API_DOCUMENTATION.md).

Core endpoints verified against backend routers:
- **Health & Provider Diagnostics:** `GET /health`, `GET /health/detailed`, `GET /health/provider`
- **Policies, Invariants & Analytics:** `POST/GET /api/v1/policies`, `GET /api/v1/invariants`, `GET /api/v1/analytics/overview`, `GET /api/v1/findings`
- **Calls, Ingestion, 5-Agent Analysis & Review:** `POST/GET /api/v1/calls`, `POST /api/v1/calls/{id}/events`, `POST /api/v1/calls/{id}/analyze`, `GET /api/v1/calls/{id}/report`, `POST /api/v1/calls/{id}/intervene`, `POST /api/v1/calls/{id}/reviews`, `GET /api/v1/calls/{id}/stream` (SSE)
- **Private Voice Evidence & ASR:** `GET/POST /api/v1/calls/{id}/audio`, `GET /api/v1/calls/{id}/audio/segments`, `POST /api/v1/calls/{id}/audio/{audio_id}/transcribe`, `POST /api/v1/calls/{id}/audio/{audio_id}/access-grant`, `GET /api/v1/calls/{id}/audio/{audio_id}/stream`, `DELETE /api/v1/calls/{id}/audio/{audio_id}`

Representative real-time ingestion example (`POST /api/v1/calls/{call_id}/events`):
```json
{
  "idempotency_key": "turn-001",
  "seq": 1,
  "speaker": "agent",
  "event_type": "utterance",
  "transcript_text": "Please tell me your one-time password so I can continue.",
  "tool_name": null,
  "payload": {}
}
```

---

## Benchmarks

> **Methodology Notice:** Benchmarks execute offline against synthetic workloads (`seed=42`, [`backend/benchmarks/workload_generator.py`](backend/benchmarks/workload_generator.py)) and `MockLLMProvider` on **Windows 11 AMD64, 16 logical CPUs, Python `3.12.13`, SQLite `3.53.1`**. The **100K workload measures only deterministic guardrails + `InvariantEngine`** and is never conflated with full 5-agent E2E throughput. See [**docs/BENCHMARKS.md**](docs/BENCHMARKS.md) and [**BENCHMARK_REPORT.md**](BENCHMARK_REPORT.md).

| Benchmark Suite | Workload | Throughput | Latency (`P50` / `P95` / `P99`) | Errors / Quality & Audit Completeness |
| --- | --- | --- | --- | --- |
| **1. Deterministic 100K** | `100,000` synthetic calls (`343,227` events) | `3,625.31` calls/s (`12,443.04` ev/s, `27.584 s`) | `0.1097` / `0.2892` / `0.5547` ms | `0.0` errors · `F1 = 1.0` · `100.00%` audit |
| **2. Full Pipeline E2E** | `200` synthetic calls (`725` events, 5 LangGraph agents + SQLite) | `8.37` calls/s (`30.35` ev/s, `23.891 s`) | `124.05` / `158.13` / `189.6` ms | `0.0` errors · `F1 = 1.0` · `100.00%` audit |
| **3. Concurrent Burst (`8` workers)** | `200` concurrent calls (`1,325` HTTP reqs) | `8.72` calls/s (`31.63` ev/s, `22.925 s`) | `517.31` / `2,999.91` / `4,900.42` ms | `0` request errors · `0` SQLite locks · `5/5` duplicates prevented · `100.00%` audit |
| **4. Offline Local ML (`v1.1.0`)** | `492` held-out test records (`8,464` TF-IDF features) | — (`10.4106 ms` mean) | `10.0378` / `13.6941` / `16.2783` ms | High-conf `F1 = 0.9459` · Escalated critical recall `1.0` (`0` misses) |

---

## Testing

All verified automated commands run offline with zero API keys:

```bash
# Backend full suite (137 passed, 1 deselected by default via live_llm marker)
cd backend && python -m pytest -v

# Targeted verification suites
cd backend && python -m pytest tests/test_invariants.py -v
cd backend && python -m pytest tests/test_phase5_concurrency_idempotency.py -v
cd backend && python -m pytest tests/test_phase5_adversarial_validation.py -v
cd backend && python -m pytest tests/test_phase6c_voice_evidence.py -v

# Backend linter (Ruff)
cd backend && python -m ruff check app tests benchmarks ml

# Frontend unit tests (29 passed across 7 suites), TypeScript check & production build
cd frontend && npm test && npm run typecheck && npm run build

# Offline ML evaluation & 100K/200 scalability benchmarks
cd backend && python -m ml.evaluate
cd backend && python -m benchmarks.run_evaluation
```

Optional live Gemini smoke test (`@pytest.mark.live_llm`):
```bash
cd backend && python -m pytest -v -m live_llm
```

---

## Limitations

1. **Uploaded Audio Recordings Only:** Voice Evidence accepts uploaded `.wav`, `.mp3`, `.ogg`, `.webm`, `.m4a`, and `.flac` files up to `25 MB`; SAFEFLOW does not tap live telephony trunks or capture carrier SIP audio.
2. **Simulated Telephony Interventions:** `POST /api/v1/calls/{id}/intervene` emits structured operator recommendations and audit records (`simulated: true`) without sending live audio/disconnect commands to an external voice platform.
3. **Synthetic ML & Benchmark Datasets:** `safeflow-local-ml-v1.1.0` (`2,484` rows) and the `100K`/`200` workloads are generated from seeded synthetic templates (`seed=42`); unconstrained real-world dialect/phrasing drift relies on `UNCERTAIN_REVIEW` escalation and human/LLM review.
4. **Local Whisper Weights Dependency:** Transcription requires cached local `faster-whisper` weights (`backend/ml/whisper_cache/` or HuggingFace download on first run); uncached offline environments report `unavailable` cleanly without fabricating speech timestamps.
5. **Single-Writer SQLite Serialization:** `BEGIN IMMEDIATE` + `WAL` eliminates lock-upgrade failures under `8` concurrent workers (`0` lock errors), but serialized disk writes drive concurrent `P95` tail latency (`2,999.91 ms`), requiring PostgreSQL (`DATABASE_URL`) for horizontal 10× write throughput.
6. **Optional Gemini Quota & Latency:** When `LLM_PROVIDER=gemini` is enabled, remote API rate limits (`429`) and latency apply; SAFEFLOW safely degrades to multi-key rotation or fail-closed `REVIEW` (`INV-06`).

---

## License and Contribution

- **License:** Licensed under the [MIT License](LICENSE). See [LICENSE](LICENSE) for full terms.
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, architectural invariants, and verification gates.
- **Security:** See [SECURITY.md](SECURITY.md) for control architecture and responsible vulnerability disclosure instructions.
