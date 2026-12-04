# SAFEFLOW Test Execution & Evaluation Guide

## 1. Test Suites Overview

All backend tests live in [`backend/tests/`](../backend/tests/) and use isolated temporary SQLite databases (`tmp_path`) per test:

| Test File | Scope |
| --- | --- |
| `test_health_and_schema.py` | `/health`, env config without hardcoded keys, all 8 SQLite tables, UUIDv4 generation |
| `test_policies_and_calls.py` | Policy/Call CRUD, strict Pydantic validation (`422`), conflict handling (`409`), audit logs |
| `test_event_ingestion.py` | Sequence ordering, duplicate `(call_id, idempotency_key)` prevention, `call_ended` locking |
| `test_invariants.py` | Zero-LLM import check, `INV-01..INV-08`, state machine, severity floors, adversarial sequences |
| `test_langgraph_agents.py` | Configurable LLM factory, parallel 5-agent execution, timeouts, bad JSON, API crash, disagreements, missing evidence |
| `test_hybrid_pipeline.py` | Real-time `BLOCK`/replay, intervention recommendations, `/intervene`, `/analyze`, `/report`, `/reviews`, `/stream`, fail-closed Gemini |
| `test_adversarial_evaluation.py` | Parametrized adversarial scenarios via FastAPI + optional `@pytest.mark.live_llm` Gemini smoke test |
| `test_evaluation_10_scenarios.py` | Explicit coverage of all 10 required evaluation scenarios |
| `test_analytics_and_invariants_api.py` | `/api/v1/invariants`, `/api/v1/analytics/overview`, real latency, `workflow_transitions` |
| `test_workload_generator.py` | Deterministic seeded reproducibility and 100,000-call generator stream test |

---

## 2. Running Automated Tests

### Backend Tests & Linter

```bash
cd backend
pytest -v
ruff check app tests benchmarks
```

*Note: On Windows environments where Application Control blocks `.venv\Scripts\python.exe` shims, install dependencies via `uv pip install --target backend/.packages -r backend/requirements.lock` and invoke `python -m pytest -v` with `PYTHONPATH=backend;backend/.packages`.*

### Optional Live Gemini Smoke Test

`live_llm` tests are deselected by default in `backend/pyproject.toml` so standard CI runs without paid API calls. To run against live Gemini:

```bash
export GEMINI_API_KEY="your-key-here"
cd backend
pytest -v -m live_llm
```

### Frontend Typecheck & Production Build

```bash
cd frontend
npm run typecheck
npm run build
```

---

## 3. Running the 100,000-Call Synthetic Benchmark

```bash
cd backend
python -m benchmarks.run_evaluation
```

This executes:
1. **100,000 synthetic calls** (`seed=42`) through the deterministic real-time scanner and `InvariantEngine` (`INV-01..INV-08`).
2. **200 full end-to-end calls** through FastAPI, SQLite WAL, and the 5-agent LangGraph pipeline (`MockLLMProvider`).
3. Regenerates [`BENCHMARK_REPORT.md`](../BENCHMARK_REPORT.md) and [`backend/benchmarks/benchmark_results.json`](../backend/benchmarks/benchmark_results.json).

---

## 4. Clean Environment Verification Procedure

1. Ensure no `.env` or `*.db` files with secrets or stale state exist.
2. Initialize an isolated SQLite database:
   ```bash
   cd backend
   DATABASE_URL=sqlite:///./clean_verify.db python -m app.db.init_db
   ```
3. Run `pytest -v` (creates fresh `tmp_path` SQLite DBs per test).
4. Run `ruff check app tests benchmarks` and `cd frontend && npm ci && npm run typecheck && npm run build`.
5. Remove `clean_verify.db` when finished.
