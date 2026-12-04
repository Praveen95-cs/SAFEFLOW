# Changelog

All notable engineering milestones in **SAFEFLOW 2.0** are documented below in chronological order, grounded in implemented modules and verification reports.

---

## [2.0.0] — GitHub Release Preparation & Audio Recognition Workspace

### Added
- **Phase 1A Dedicated Audio Recognition Workspace (`#audio`):** Added `AudioRecognitionPage.tsx` and sidebar navigation item between Call Monitoring and Safety & Policies, with drag-and-drop upload validation (`audioLibrary.ts`), live upload progress (`XMLHttpRequest`), per-call Recording Library scanning/filtering, two-step recording deletion, and word-level timestamp inspection in `VoiceEvidencePlayer.tsx`.
- **Phase 6C Voice Evidence & Timestamped Transcription:** Added private audio storage (`backend/app/audio/storage.py`), HMAC short-lived playback grants (`security.py`), local `faster-whisper` word/segment transcription (`transcriber.py`), finding-to-audio timestamp alignment (`alignment.py`), REST endpoints under `/api/v1/calls/{id}/audio*`, and `audio_recordings` / `transcript_segments` SQLite tables (expanding schema to 10 ORM tables).
- **Phase 0 / 0B / 1 Enterprise Console & Phase 6A Observability:** Expanded the React + TypeScript UI to 7 operator routes (`Overview`, `Call Monitoring`, `Audio Recognition`, `Safety & Policies`, `Human Review`, `AI & Agent Observability`, `System Health & Benchmarks`), added light/dark CSS token themes, responsive desktop/tablet/mobile layouts, 5-agent pipeline schematics, decision traceability flow bars, and recorded benchmark separation.
- **Release & Challenge Documentation:** Updated `README.md`, `SUBMISSION.md` (800-word Yubi format), `docs/` architecture/system/invariant/API/benchmark/ML-card/threat/defense guides, `CONTRIBUTING.md`, `SECURITY.md`, `Makefile` (`make run`), and curated UI screenshots in `docs/screenshots/`.

### Fixed
- **Backend Dependency Lock Conflict (`backend/uv.lock`, `backend/requirements.lock`):** Resolved `tenacity==9.2.1` conflict against `google-genai==3.7.0` (`tenacity>=8.2.3,<9.2.0`) by regenerating locks with `tenacity==9.1.4` (`ctranslate2==4.9.2`), resolving `77` packages cleanly across Docker and local environments.
- **PyAV Audio Decoding & Windows DLL Fallback (`backend/app/audio/transcriber.py`):** Bypassed `faster_whisper.audio.decode_audio` passing unsupported `metadata_errors="ignore"` to `av.open(...)`, and added fail-closed `except OSError:` handling in `_get_engine_version()` so hosts blocking `ctranslate2.dll` degrade cleanly to `unavailable` without HTTP `500`.
- **Responsive UI, Tailwind v4 Layering & Accessibility Polish (`frontend/src/`):** Wrapped `.sf-*` utility components in `@layer components` (`index.css`), added favicon SVG (`index.html`), widened sidebar to `260px` (`AppShell.tsx`) to eliminate tablet/mobile overlap and truncation, fixed `OverviewPage.tsx` mobile header/table clipping, replaced literal backticks with semantic `<code>`, restored route-change `window.scrollTo` (`App.tsx`), and added `aria-label` attributes in `Charts.tsx`.

---

## [1.2.0] — Phase 4 & 5: Offline Local ML, Concurrency Hardening & Adversarial Validation

### Added
- **Offline Local ML Triage (`safeflow-local-ml-v1.1.0`):** Built synthetic multi-label dataset (`2,484` records, `seed=42`), shared word+char TF-IDF (`8,464` features) + 3 calibrated Logistic Regression heads (`safety_risk`, `policy_violation`, `adversarial_intent`), validation-calibrated uncertainty thresholds (`UNCERTAIN_REVIEW`), SHA-256 `manifest.json` verification, and spoken-digit normalization.
- **Benchmark & One-Command Runner:** Added `benchmarks/workload_generator.py` (`100,000` calls, `343,227` events), `benchmarks/run_evaluation.py` (100K deterministic + 200 E2E + 200 concurrent 8-worker burst), and `benchmarks/sample_evaluate.py` (`< 3 min` offline runner).
- **Multi-Key Gemini Failover (`GeminiProviderManager`):** Added `PRIMARY_FALLBACK` and `ROUND_ROBIN` routing, exponential backoff on `429`/`5xx`, permanent disablement of `401`/`403`, and secret-safe `/health/provider`.

### Fixed
- **SQLite Lock Contention Under 8-Worker Burst:** Eliminated `BEGIN DEFERRED` read-to-write lock upgrades (`3 -> 0` HTTP errors, `0` SQLite lock errors across `1,325` burst HTTP requests) by running local ML inference before transactions and serializing writes under `BEGIN IMMEDIATE` (`busy_timeout=15000`).

---

## [1.0.0] — Initial SAFEFLOW MVP (`ec3cd73`)

### Added
- FastAPI core API, SQLite WAL persistence, `Policy` versioning, idempotent ordered event ingestion (`UniqueConstraint("call_id", "seq")`, `UniqueConstraint("call_id", "idempotency_key")`), 5-agent LangGraph fan-out/fan-in graph, pure-Python `InvariantEngine` (`INV-01..INV-08`) + deterministic FSM, simulated interventions, human reviews, and initial React dashboard.
