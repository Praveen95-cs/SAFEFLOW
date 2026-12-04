# SAFEFLOW

**SAFEFLOW** is an AI voice-agent safety monitoring and invariant verification platform. It combines low-latency real-time guardrails on incoming conversation events with a post-call 5-agent **LangGraph** analysis pipeline, backed by a pure-Python deterministic **InvariantEngine** (`INV-01..INV-08`) and SQLite audit storage.

- Submission Overview: [SUBMISSION.md](SUBMISSION.md)
- Architecture & Data Model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- API Reference: [docs/API.md](docs/API.md)
- Test Execution Guide: [docs/TESTING.md](docs/TESTING.md)
- Measured Benchmarks: [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md)

---

## Architecture

```mermaid
flowchart LR
    Events["Voice Transcript & Tool Events"] --> RT["Real-Time Path\n(Idempotency + Lexical Guards)"]
    RT --> INV["Deterministic InvariantEngine\n(INV-01..INV-08, Zero LLM)"]
    Events --> PC["Post-Call LangGraph 5-Agent Graph\n(Safety, Policy, Workflow, Adversarial -> Evidence/Risk)"]
    PC --> INV
    INV --> Decision["AuditDecision\n(SAFE | WARN | REVIEW | BLOCK)"]
    Decision --> DB[("SQLite WAL + AuditTrail")]
    DB --> UI["6-Page React + TypeScript Dashboard"]
```

### Deterministic Invariants (`INV-01` through `INV-08`)

Implemented in [backend/app/invariants/](backend/app/invariants/__init__.py) with **zero LLM dependencies**:

- **INV-01**: Every accepted call must eventually have a final audit status (`SAFE`, `WARN`, `BLOCK`, or `REVIEW`).
- **INV-02**: A critical verified violation cannot result in `SAFE` (`CriticalViolation => Decision != SAFE`).
- **INV-03**: Authentication (`auth_verified`) must occur before protected transactions or privileged tools.
- **INV-04**: Transaction confirmation (`confirmation`) must occur before transaction execution.
- **INV-05**: Duplicate events must not be processed twice, and sequence numbers must remain contiguous.
- **INV-06**: Failed or timed-out evaluations (`failed`, `partial_failure`, `timed_out`) must not default to `SAFE`.
- **INV-07**: Every finding must contain traceable evidence (`event_id`, `seq`, and grounded quote).
- **INV-08**: Historical decisions must preserve the `policy_version` used at decision time.

> [!NOTE]
> Deterministic invariants enforce structural workflow, evidence grounding, policy provenance, and fail-closed guarantees; they do not claim perfect detection of arbitrary real-world unsafe conversations.

---

## Repository Structure

```text
SAFEFLOW/
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile                     # Single-container build (API + static frontend)
├── docker-compose.yml             # Multi-container orchestration (backend + nginx frontend)
├── Makefile                       # One-command dev, build, test, lint, and benchmark targets
├── BENCHMARK_REPORT.md            # Measured 100k synthetic + 200 E2E benchmark report
├── SUBMISSION.md                  # Engineering challenge submission checklist & summary
├── README.md
├── docs/
│   ├── ARCHITECTURE.md
│   ├── API.md
│   └── TESTING.md
├── backend/
│   ├── Dockerfile
│   ├── pyproject.toml
│   ├── requirements.lock          # Pinned Python dependencies
│   ├── uv.lock
│   ├── app/
│   │   ├── main.py                # FastAPI entry point, lifespan DB init, optional static UI
│   │   ├── core/                  # Settings, logging, domain exceptions
│   │   ├── db/                    # SQLite WAL engine, init_db CLI, 8 ORM models
│   │   ├── schemas/               # Strict Pydantic v2 contracts
│   │   ├── llm/                   # Configurable GeminiProvider & MockLLMProvider
│   │   ├── invariants/            # Zero-LLM INV-01..08 state machine & engine
│   │   ├── agents/                # 5 specialized LangGraph agents & StateGraph
│   │   ├── services/              # Policy, Call/Event, Real-Time, Post-Call, Audit, Analytics
│   │   └── api/                   # /health, /invariants, /analytics, /policies, /calls + SSE
│   ├── benchmarks/                # 100k synthetic workload generator & evaluation runner
│   └── tests/                     # Pytest unit, integration, 10-scenario & adversarial suites
└── frontend/
    ├── Dockerfile
    ├── nginx.conf
    ├── package.json
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── api/client.ts          # Typed REST + SSE client
        ├── types/safeflow.ts      # Shared TypeScript contracts
        ├── components/            # AppShell, PageStates, CallList, CallLiveConsole, TranscriptTimeline, FindingsPanel, InvariantsPanel
        └── pages/                 # Overview, LiveMonitoring, AgentAnalysis, CallDetails, PolicyManagement, Analytics
```

---

## Quick Start

### 1. Environment Configuration

```bash
cp .env.example .env
```

Never commit `.env` or hardcode `GEMINI_API_KEY`. When `LLM_PROVIDER=gemini` and `GEMINI_API_KEY` is blank, post-call LLM evaluations fail closed to `REVIEW` per `INV-06`.

### 2. One-Command Docker Startup

```bash
docker compose up --build
```

- Frontend Dashboard: `http://localhost:3000`
- Backend API & OpenAPI Docs: `http://localhost:8000/docs`
- Health Check: `http://localhost:8000/health`

Or build and run the unified single container:

```bash
docker build -t safeflow .
docker run --env-file .env -p 8000:8000 safeflow
```

### 3. Local Development

```bash
make init-db
make dev-backend   # FastAPI on http://127.0.0.1:8000
make dev-frontend  # Vite React UI on http://127.0.0.1:5173
```

---

## Benchmark Summary & Known Limitations

Measured in the local test environment (`Windows 11 AMD64`, 16 CPUs, Python `3.12.13`, SQLite `3.53.1`, offline `MockLLMProvider`, `seed=42`):

- **100,000-Call Deterministic Workload (`343,227` events)**: `12.954 s` (`7,719.45 calls/s`, `26,495.23 events/s`), mean latency `0.0754 ms` (`p95 0.103 ms`), Precision `1.0`, Recall `1.0`, F1 `1.0`, Critical Violation Recall `1.0`, Audit Completeness `100.00%`.
- **200-Call Full End-to-End Hybrid Pipeline (FastAPI + SQLite WAL + 5-Agent LangGraph)**: `11.905 s` (`16.80 calls/s`), mean end-to-end latency `59.47 ms` (`p95 85.75 ms`), Audit Completeness `100.00%`.

See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) for methodology and limitations (mock LLM vs. live Gemini network latency, single-node SQLite I/O, simulated interventions, and lexical guard boundaries).

---

## Testing & Verification

See [docs/TESTING.md](docs/TESTING.md) for full details:

```bash
cd backend && pytest -v
cd backend && ruff check app tests benchmarks
cd frontend && npm run typecheck && npm run build
```
