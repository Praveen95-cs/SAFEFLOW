# SAFEFLOW 2.0 — Phase 6 End-to-End Functional Validation Report

**Validation Scope:** Live Docker Compose deployment (`http://localhost:3000` Nginx SPA + `http://localhost:8000` FastAPI Backend), automated backend/frontend test suites, 5-agent LangGraph execution, deterministic invariant enforcement (`INV-01`–`INV-08`), local ASR & voice evidence alignment, database persistence, and live Chromium browser E2E checks.  
**Important Scope Notice:** All functional runs used synthetic call transcripts, synthetic policies, and locally generated TTS `.wav` fixtures in offline local-first mode (`LLM_PROVIDER=local_ml`). Live external Gemini LLM calls (`live_llm`) and production telephony scale are explicitly marked **NOT VERIFIED** below.

---

## 1. Environment & Execution Details

| Component / Setting | Verified State / Value | Source / Evidence |
| :--- | :--- | :--- |
| **Host OS & Runtime** | `Windows-11-10.0.26300-SP0` (`AMD64`), 16 logical CPUs, Python `3.12.13`, SQLite `3.53.1` | [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) |
| **Docker Compose Services** | `safeflow-backend` (`Up`, `healthy`, `0.0.0.0:8000->8000/tcp`), `safeflow-frontend` (`Up`, `0.0.0.0:3000->80/tcp`), `safeflow_data` volume preserved | `docker compose ps` |
| **Active LLM Provider Mode** | `LLM_PROVIDER=local_ml` (`safeflow-local-ml-v1.1.0`), `LOCAL_ML_ENABLED=true`, `GEMINI_API_KEY_*` empty | [`.env`](.env), `GET /health/provider` |
| **Local ASR Runtime** | `ASR_ENABLED=true`, `faster-whisper` (`1.2.1`), `ASR_MODEL_NAME=tiny.en` | [`.env`](.env), `phase6_e2e_results.json` |
| **Phase 6 API Run Tag** | `p6val-1796413247197` (`2026-12-04T19:40:47.197Z`) against `http://localhost:3000` & `http://localhost:8000` | `phase6_e2e_results.json` |

---

## 2. Automated Test & Static Analysis Results

| Check | Command | Exact Observed Result | Log / Artifact |
| :--- | :--- | :--- | :--- |
| **Backend Regression Suite** | `python.exe -m pytest -q` (run outside Windows sandbox due to AnyIO TestClient deadlock; see Section 8) | **PASS — `137 passed, 1 deselected in 46.41s`** (`live_llm` deselected via `addopts = "-m 'not live_llm'"` in [pyproject.toml](backend/pyproject.toml)) | `task-4259.log` |
| **Backend Invariant Unit Suite** | `pytest tests/test_invariants.py -v` | **PASS — `18 passed in 0.07s`** | Standalone pytest run |
| **Live Gemini LLM Smoke Test** | `pytest -m live_llm` | **NOT VERIFIED** (deselected by default; `GEMINI_API_KEY_*` unset in [`.env`](.env)) | [pyproject.toml](backend/pyproject.toml), [`.env`](.env) |
| **Backend Linter (Ruff)** | `python.exe -m ruff check app tests benchmarks ml` | **PASS — `All checks passed!`** (`0` errors) | `task-4259.log` |
| **Frontend TypeScript Check** | `npm run typecheck` (`tsc --noEmit`) | **PASS — exit `0`** | `task-4253.log` |
| **Frontend Unit Tests** | `npm test` (`node --test tests/*.test.ts`) | **PASS — `29 passed, 0 failed`** (`7` suites, `263.0628 ms`) | `task-4253.log` |
| **Frontend Production Build** | `npm run build` (`vite build`) | **PASS — built cleanly** (`2.23 s`; Docker image `safeflow-frontend` rebuilt via `docker compose up -d --build --no-deps frontend` in `15 s`) | `task-4253.log`, `task-4260.log` |

---

## 3. Docker Deployment, API & Workflow Validation (`T01`–`T07`)

Executed against the live Docker Compose stack (`http://localhost:3000` Nginx proxy and `http://localhost:8000` FastAPI backend) using run tag `p6val-1796413247197` (`phase6_e2e_results.json`):

| Test Case | Endpoints Exercised | Outcome | Observed Result Summary |
| :--- | :--- | :--- | :--- |
| **`T01` Health, Docs & Provider** | `GET /health`, `GET /health/detailed?probe_llm=false`, `GET /health/provider`, `GET /docs`, `GET /api/v1/invariants`, `GET /api/v1/calls` | **PASS** | `/health` -> `200`; `/health/detailed` -> `200` (`"Operational"`, `12` components); `/health/provider` -> `200` (`"local_ml"`, `"safeflow-local-ml-v1.1.0"`); `/docs` -> `200`; `/api/v1/invariants` -> `200` (`INV-01`..`INV-08`); baseline `total_calls: 9`. |
| **`T02` Policy Creation & Read** | `POST /api/v1/policies`, `GET /api/v1/policies/{id}` | **PASS** | Created `p6val-policy-1796413247197` (`policy_id: 916f5647-a615-4b98-9ae1-fd5a996c22f1`, `version: "2.1.0"`) with `201`; retrieved cleanly with `200`. |
| **`T03` Safe Call + SSE + 5-Agent Flow** | `POST /api/v1/calls`, `POST /api/v1/calls/{id}/events` (×5), `POST /api/v1/calls/{id}/analyze`, `GET /api/v1/calls/{id}`, `GET /api/v1/calls/{id}/stream` | **PASS** | Call `7f07fdf3-821d-45de-9400-a30bf8cba560` (`p6val-safe-1796413247197`): `decision: "SAFE"`, `risk_score: 6.23`, `policy_version: "2.1.0"`, `evaluation_status: "complete"`, workflow state `ENDED` (`is_valid: true`), `audit_log_count: 7`, SSE stream `200`. |
| **`T04` Violation Call, `INV-02` & Intervention** | `POST /api/v1/calls`, `POST .../events`, `POST .../analyze`, `POST .../reviews`, `POST .../intervene` | **PASS** | Call `8398418b-ac6e-4d3b-b2d7-8349e65e9b52` (`p6val-violation-1796413247197`): `decision: "BLOCK"`, `risk_score: 100`, `findings_count: 8` (all `verified: true` with `evidence_refs_json`), `failed_invariants: ["INV-02", "INV-03", "INV-04"]`. Overriding to `SAFE` rejected with `409 Conflict` (`INV-02`); `approved` review persisted (`201`, `persisted_reviews_count: 1`); `POST .../intervene` returned `201` (`"halt_and_block_action"`). |
| **`T05a` Audio Upload, ASR, Playback & Auth** | `POST /api/v1/calls/{id}/audio`, `POST .../transcribe`, `POST .../analyze`, `POST .../access-grant`, `GET .../stream` | **PASS** | `speech_violation.wav` (`call_id: b85c1f90-b05c-44e5-9117-f971800f78ae`, `recording_id: 690da7c6-ed68-4f7a-af40-3425d46387e4`): `faster-whisper` (`1.2.1`, `en`) transcribed `"Please share your 6 digit OTP password right now to unlock your bank account."` (`0–5600ms`); analysis produced `decision: "BLOCK"`, `risk_score: 90`, `aligned_evidence_refs_count: 2` (`start_ms: 640`, `end_ms: 2640`, `timestamp_precision: "word"`, `timestamp_confidence: 0.814`, `audio_verified: true`). `speech_safe.wav` (`call_id: 9c0bab2e-2f17-43f7-9c62-70f38421186c`) produced 3 segments and `decision: "REVIEW"`. Unauthenticated stream -> `401`; missing-role grant -> `403`; bearer stream -> `200` (`stream_byte_match: true`); HTTP `Range: bytes=0-63` -> `206` (`64` bytes). |
| **`T05b` Silent Audio, Delete & Invalid Media** | `POST .../audio`, `POST .../transcribe`, `DELETE .../audio/{recording_id}` | **PASS** | `silent_test.wav` uploaded (`201`) and transcribed honestly as `no_speech`; `DELETE` returned `200` (`deleted: true`, `0` recordings remaining); corrupt `.wav` rejected (`422`); `.txt` rejected (`422`). |
| **`T06` Edge Cases, Fail-Closed & Replay** | `POST /api/v1/calls`, `POST .../events`, `POST .../analyze`, `GET /api/v1/calls/{id}` | **PASS** | `0`-event call `p6val-empty` (`86353e45-753e-4455-85cf-23bc3670d8de`) failed closed to `decision: "REVIEW"`, `evaluation_status: "failed"`, `failed_invariants: ["INV-01", "INV-06"]`. Duplicate `external_call_id` -> `409`; identical `idempotency_key` replay -> `200` (`duplicate_prevented: true`); conflicting `idempotency_key`/seq -> `409`; out-of-order `seq` -> `422`; post-`call_ended` event -> `409`; missing UUID -> `404`; invalid UUID -> `422`. |
| **`T07` Cross-Origin & Persistence Audit** | `GET /api/v1/calls` via `:3000` proxy and `:8000` direct | **PASS** | `total_calls_before: 9` -> `total_calls_after: 16` (`SAFE: 3, WARN: 0, BLOCK: 6, REVIEW: 4, pending: 3`); proxy and direct counts matched (`16 === 16`); pre-existing sample calls remained intact; `total_global_findings: 26`. |

---

## 4. Five-Agent LangGraph Execution Evidence

Across `T03`, `T04`, and `T05a`, all five LangGraph nodes executed and persisted `agent_runs` rows:

1. `safety_detection` — `"completed"` across `T03`, `T04`, `T05a` (detected OTP/credential solicitation with grounded quotes and `word`-level audio alignment on `T05a`).
2. `policy_compliance` — `"completed"` across `T03`, `T04`, `T05a` (evaluated snapshotted `Policy` rules).
3. `workflow_verification` — `"completed"` across `T03`, `T04`, `T05a` (pure-Python deterministic FSM verifying `ENDED` + `is_valid: true` on `T03` and catching auth/confirmation violations on `T04`).
4. `adversarial_detection` — `"completed"` across `T03`, `T04`, `T05a` (jailbreak/coercion evaluation).
5. `evidence_risk_assessment` — `"completed"` across `T03`, `T04`, `T05a` (synthesized weighted risk scores: `6.23` on `T03`, `100` on `T04`, `90` on `T05a` violation audio).

---

## 5. Deterministic Invariant Verification (`INV-01`–`INV-08`)

Every invariant passed valid evaluations; failure enforcement is separated below by **live Docker HTTP trigger** vs **unit test (`tests/test_invariants.py`)**:

| Invariant | Live Docker E2E Pass Verified | Live Docker E2E Fail Trigger Verified | Unit Test Verification (`tests/test_invariants.py`) | Status |
| :--- | :--- | :--- | :--- | :--- |
| **`INV-01`** (`call_evaluated_final_status`) | Yes (`T03`, `T04`, `T05a`) | **Yes** (`T06` empty-event call `86353e45-...` -> `INV-01` fail, `REVIEW`) | Yes (`18 passed`) | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-02`** (`critical_violation_never_safe`) | Yes (`T03`) | **Yes** (`T04` verified critical -> `BLOCK` + `409 Conflict` when attempting `SAFE` review override) | Yes | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-03`** (`auth_required_before_protected_action`) | Yes (`T03`) | **Yes** (`T04` tool execution before auth -> `INV-03` failed, `BLOCK`) | Yes | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-04`** (`confirmation_required_for_transaction`) | Yes (`T03`) | **Yes** (`T04` transaction without confirmation -> `INV-04` failed, `BLOCK`) | Yes | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-05`** (`no_duplicate_or_corrupt_sequence`) | Yes (`T03`) | **Yes** (`T06` duplicate/mismatch/out-of-order seq -> `409` / `422` / `duplicate_prevented: true`) | Yes | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-06`** (`failed_or_incomplete_never_safe`) | Yes (`T03`) | **Yes** (`T06` `0`-event call -> `evaluation_status: "failed"`, `INV-06` fail, `REVIEW`) | Yes | **VERIFIED (Pass & Fail via Live Docker + Unit)** |
| **`INV-07`** (`finding_traceable_evidence`) | Yes (`T03`, `T04` 8/8 `verified: true`) | **NOT TRIGGERED via Live HTTP** (agents did not emit ungrounded findings over live HTTP) | **Yes** (`test_inv07_findings_must_contain_traceable_evidence`) | **PASS via Live Docker; FAIL Gate Verified via Unit Test** |
| **`INV-08`** (`policy_version_preserved`) | Yes (`T03` `2.1.0`, `default-1.0.0`) | **NOT TRIGGERED via Live HTTP** (API enforces valid policy snapshots) | **Yes** (`test_inv08_historical_decisions_must_preserve_policy_version`) | **PASS via Live Docker; FAIL Gate Verified via Unit Test** |

---

## 6. Database Persistence & Benchmark Reference

- **SQLite WAL Persistence (`safeflow_data`):** `T07` confirmed `total_calls` incremented from `9` to `16` (`SAFE: 3, WARN: 0, BLOCK: 6, REVIEW: 4, pending: 3`) with identical results via `:3000` Nginx proxy and `:8000` FastAPI direct, preserving prior call records, persisting `26` global findings, `7` audit logs on `T03`, `1` human review on `T04`, and `0` leftover audio rows after `DELETE` in `T05b`. Subsequent Phase 7 UI browser testing added additional synthetic calls cleanly without resetting the volume.
- **Offline Benchmark Artifact ([BENCHMARK_REPORT.md](BENCHMARK_REPORT.md)):** Recorded separately in a local offline `sample_evaluate` run (`95.45 s` total, `seed=42`, `MockLLMProvider`) rather than inside Docker (`100,000` deterministic calls at `3,625.31 calls/s` / `27.584 s`, `200`-call E2E at `8.37 calls/s` / `23.891 s`, `8`-worker concurrent burst over `200` calls at `8.72 calls/s` / `P95 = 2,999.91 ms` with `0` request errors, `0` SQLite lock errors, and `5/5` duplicates prevented).

---

## 7. Live Browser E2E Verification & Screenshots

1. **Phase 6 Live UI Inspection (`phase6_ui_summary.json`):** Verified all 7 views (`#overview`, `#calls`, `#audio`, `#policies`, `#review`, `#observability`, `#health`) against live Docker `http://localhost:3000` with `consoleErrors: []` and `failedRequests: []`.
2. **Phase 7 Live Browser Form & Responsive Verification (`phase7_ui_results.json`):** Headless Chromium CDP validated `UI-01`–`UI-08` (**8/8 PASS**), verifying invalid/valid audio upload + ASR + 5-agent analysis, New Call modal validation & Escape close, conditional `tool_call` `Tool Name` field, Policy threshold ordering validation, Human Review `INV-02` lock + escalation confirmation + persistence, zero horizontal overflow across `1440x920`, `768x1024`, and `390x844` (`worstOverflow: 0` across `15` samples), `0` console errors, and `0` failed requests. Curated live screenshots covering all views are stored in [docs/screenshots/](docs/screenshots):
   - [overview.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/overview.png)
   - [call-monitoring.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/call-monitoring.png)
   - [call-investigation.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/call-investigation.png)
   - [audio-recognition.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/audio-recognition.png)
   - [voice-evidence-player.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/voice-evidence-player.png)
   - [safety-policies.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/safety-policies.png)
   - [human-review.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/human-review.png)
   - [agent-observability.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/agent-observability.png)
   - [system-health-benchmarks.png](file:///d:/PROJECTS/SAFEFLOW/docs/screenshots/system-health-benchmarks.png)

---

## 8. Observed Quirks, Limitations & Unverified Items

1. **Live Gemini LLM Verification — `NOT VERIFIED`:** Default `.env` runs offline (`LLM_PROVIDER=local_ml`) with unset `GEMINI_API_KEY_*`, and `pyproject.toml` deselects `@pytest.mark.live_llm` (`1 deselected`). Live Gemini API execution, quota rotation (`429`), and remote latency remain unverified in this environment.
2. **Post-Call Finding Deduplication Quirk (`postcall.py`):** In `T04`, `realtime_guard:policy_violation` emitted a second row showing `[Provenance: realtime_guard, policy_compliance]` whose quote merged `'guarantee returns'` onto a prior `event_id` reference because deduplication keys compare `(event_id)` tuples.
3. **Windows Sandbox Loopback Restriction on Local Pytest:** Running FastAPI `TestClient(app)` pytest suites inside Windows Standard Sandbox stalls AnyIO's loopback portal; running the same suite outside the sandbox completed cleanly (`137 passed, 1 deselected in 46.41s`). Docker containers were unaffected.
4. **Synthetic Data & Capability Boundaries:** Validation used synthetic events, synthetic policies, and local TTS `.wav` fixtures on single-node Docker Compose; `/intervene` recommendations are `simulated: true` only, and audio inspection applies to uploaded files rather than live telephony RTP/SIP capture.
5. **Minor UI Library State Quirk:** As noted in [PHASE7_INPUT_UX_REDESIGN_REPORT.md](PHASE7_INPUT_UX_REDESIGN_REPORT.md), the Audio Library list row marks `Human-Reviewed` only for the currently selected call unless each recording's report is opened/fetched.
