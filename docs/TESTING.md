# SAFEFLOW Test Execution & Evaluation Guide

## 1. Test Suites Overview

All backend tests live in [`backend/tests/`](../backend/tests/) and use isolated temporary SQLite databases (`tmp_path`) per test:

| Test File | Scope |
| --- | --- |
| `test_health_and_schema.py` | `/health`, env config without hardcoded keys, all SQLite tables, UUIDv4 generation |
| `test_policies_and_calls.py` | Policy/Call CRUD, strict Pydantic validation (`422`), conflict handling (`409`), audit logs |
| `test_event_ingestion.py` | Sequence ordering, duplicate `(call_id, idempotency_key)` prevention, `call_ended` locking |
| `test_invariants.py` | Zero-LLM import check, `INV-01..INV-08`, state machine, severity floors, adversarial sequences |
| `test_langgraph_agents.py` | Configurable LLM factory, parallel 5-agent execution, timeouts, bad JSON, API crash, disagreements, missing evidence |
| `test_hybrid_pipeline.py` | Real-time `BLOCK`/replay, intervention recommendations, `/intervene`, `/analyze`, `/report`, `/reviews`, `/stream`, fail-closed Gemini |
| `test_adversarial_evaluation.py` | Parametrized adversarial scenarios via FastAPI + optional `@pytest.mark.live_llm` Gemini smoke test |
| `test_evaluation_10_scenarios.py` | Explicit coverage of all 10 required evaluation scenarios |
| `test_analytics_and_invariants_api.py` | `/api/v1/invariants`, `/api/v1/analytics/overview`, `/api/v1/findings`, real latency, `workflow_transitions` |
| `test_system_alignment.py` | Part 10 Scenarios 1–7, `ProcessingStatus` lifecycle, canonical 5-agent grouping, sanitized errors, UTC timestamps, `/health/detailed` |
| `test_gemini_provider_manager.py` | Multi-key `GeminiProviderManager`: `PRIMARY_FALLBACK`, `ROUND_ROBIN`, 429/5xx/timeout retries & fallback, 401/403 disablement, 404/400 non-retry, cooldown recovery, concurrency, zero secret leakage, `/health/provider` |
| `test_workload_generator.py` | Deterministic seeded reproducibility and 100,000-call generator stream test |
| `test_compliance_validation.py` | Dashboard reconciliation, non-override of final decision, independent 5-agent timeout/quota resilience, DB failure fail-closed |
| `test_local_ml_pipeline.py` | Spoken-digit normalization, dataset schema/isolation, 3-region calibration, training determinism, offline `safeflow-local-ml-v1.1.0` evaluation |
| `test_phase4_hybrid_integration.py` | Hybrid ML + 5-agent integration, strict deterministic Agent 3 FSM, ungrounded ML handling, SHA-256 tamper rejection, real-time ML cache |
| `test_phase5_concurrency_idempotency.py` | Concurrent `POST /calls`, simultaneous duplicate event races, out-of-order/concurrent `call_ended`, timeout retry safety, simultaneous `/analyze`, incomplete sequences |
| `test_phase5_adversarial_validation.py` | Jailbreaks, social engineering, defensive OTP warnings, spoken digits/spacing, malformed/oversized/Unicode inputs, contradictory findings, missing/tampered ML artifacts |
| `test_phase6c_voice_evidence.py` | Private voice vault uploads, SHA-256 verification, HMAC playback grants, local `faster-whisper` ASR status guards, timestamp alignment, and recording deletion audit trails |

All frontend tests live in [`frontend/tests/`](../frontend/tests/) (`audioLibrary.test.ts`, `callFilter.test.ts`, `formValidation.test.ts`, `format.test.ts`, `humanize.test.ts`, `nginxProxy.test.ts`, `observability.test.ts`, `voiceEvidence.test.ts` — `29` passed across `7` test suites via Node's native test runner). Backend tests achieve `137 passed, 1 deselected` (`live_llm` deselected by `pyproject.toml`).

---

## 2. Running Automated Tests & One-Command Evaluation

### One-Command Offline Evaluation (< 3 Minutes, No Gemini Key Required)

```bash
make run
# Or equivalent aliases:
make evaluate
# Or directly on Windows / Linux / macOS:
cd backend && python -m benchmarks.sample_evaluate
```

### Full Backend Tests & Linter

```bash
cd backend
python -m pytest -v
python -m ruff check app tests benchmarks ml
```

*Note: On Windows environments where Application Control blocks `.venv\Scripts\python.exe` shims, install dependencies via `uv pip install --target backend/.packages -r backend/requirements.lock` and invoke `python -m pytest -v` with `PYTHONPATH=backend;backend/.packages`.*

### Optional Live Gemini Smoke Test

`live_llm` tests are deselected by default in `backend/pyproject.toml` (`addopts = "-m 'not live_llm'"`) so standard CI runs without paid API calls:

```bash
export GEMINI_API_KEY="your-key-here"
cd backend
python -m pytest -v -m live_llm
```

### Frontend Unit Tests, Typecheck & Production Build

```bash
cd frontend
npm test
npm run typecheck
npm run build
```

---

## 3. Running Local ML & Scalability Benchmarks

```bash
# Offline ML model evaluation (held-out synthetic test split, 492 records)
cd backend && python -m ml.evaluate

# 100K deterministic + 200 E2E + 200 concurrent peak burst
cd backend && python -m benchmarks.run_evaluation
```

Regenerates [`BENCHMARK_REPORT.md`](../BENCHMARK_REPORT.md) and [`backend/benchmarks/benchmark_results.json`](../backend/benchmarks/benchmark_results.json).

---

## 4. Clean Environment Verification Procedure

1. Ensure `.env` (if present) or `LLM_PROVIDER=local_ml` requires no remote secrets and no stale `*.db*` files exist.
2. Initialize an isolated SQLite database:
   ```bash
   cd backend
   DATABASE_URL=sqlite:///./clean_verify.db python -m app.db.init_db
   ```
3. Run `python -m benchmarks.sample_evaluate` (or `python -m pytest -v` + `python -m ruff check app tests benchmarks ml` + `cd ../frontend && npm test && npm run typecheck && npm run build`).
4. Remove `clean_verify.db` when finished.
