# SAFEFLOW — AI-Powered Voice Agent Safety and Invariant Verification Platform (Documentation)

Central index of system architecture, API specifications, deterministic invariants, ML provenance, benchmarks, validation reports, and UI captures for **SAFEFLOW 2.0**.

---

## Architecture & Technical Design

| Document | Description |
| :--- | :--- |
| [**ARCHITECTURE.md**](ARCHITECTURE.md) | 5-agent LangGraph topology, real-time vs. post-call pipelines, deterministic FSM, and 10 SQLite WAL ORM tables |
| [**SYSTEM_DESIGN.md**](SYSTEM_DESIGN.md) | System component topology, SQLite `BEGIN IMMEDIATE` concurrency design, Gemini provider failover, and HMAC audio vault design |
| [**INVARIANTS.md**](INVARIANTS.md) | Formal specification of deterministic safety invariants `INV-01` through `INV-08` and failure overrides |
| [**API_DOCUMENTATION.md**](API_DOCUMENTATION.md) | Verified REST, SSE (`stream`), and HMAC-protected audio endpoint contracts |
| [**THREAT_MODEL.md**](THREAT_MODEL.md) | Voice-agent security threats (OTP solicitation, bypasses, injections, tampering) mapped to enforced codebase controls |
| [**TECHNICAL_DEFENSE.md**](TECHNICAL_DEFENSE.md) | Architectural design rationale, single-writer SQLite vs. PostgreSQL trade-offs, and evidence grounding Q&A |

---

## Benchmarks & ML Model Documentation

| Document | Description |
| :--- | :--- |
| [**BENCHMARKS.md**](BENCHMARKS.md) | Separated methodology and metrics across Deterministic 100K, 200 E2E, 8-worker Concurrent Burst, and Local ML suites |
| [**../BENCHMARK_REPORT.md**](../BENCHMARK_REPORT.md) | Auto-generated machine-local benchmark report backed by [`../backend/benchmarks/benchmark_results.json`](../backend/benchmarks/benchmark_results.json) |
| [**ML_MODEL_CARD.md**](ML_MODEL_CARD.md) | `safeflow-local-ml-v1.1.0` dataset provenance, SHA-256 digests, calibration thresholds, and held-out split metrics |

---

## Testing & Validation Documentation

| Document | Description |
| :--- | :--- |
| [**TESTING.md**](TESTING.md) | Backend (`pytest`, `ruff`), frontend (`node --test`, `tsc`, `vite build`), ML evaluation, and `sample_evaluate` commands |
| [**../PHASE6_END_TO_END_VALIDATION_REPORT.md**](../PHASE6_END_TO_END_VALIDATION_REPORT.md) | End-to-end Docker Compose validation, 5-agent checks, `INV-01`–`INV-08` verification, audio ASR tests, and persistence evidence |
| [**../PHASE7_INPUT_UX_REDESIGN_REPORT.md**](../PHASE7_INPUT_UX_REDESIGN_REPORT.md) | Form validation, accessibility, and responsive browser verification report across all input workflows |
| [**../CHANGELOG.md**](../CHANGELOG.md) | Chronological record of implemented features and verified defect fixes |

---

## Screenshots & Diagrams

- **UI Captures ([`screenshots/`](screenshots/)):**
  - [`overview.png`](screenshots/overview.png) — Operations Overview & architecture schematic
  - [`call-monitoring.png`](screenshots/call-monitoring.png) — Call Monitoring queue, search, and filters
  - [`call-investigation.png`](screenshots/call-investigation.png) — Full decision ledger, findings, and audit chain
  - [`audio-recognition.png`](screenshots/audio-recognition.png) — Audio upload dropzone & private recording library
  - [`voice-evidence-player.png`](screenshots/voice-evidence-player.png) — PCM waveform timeline & word-level speech alignment
  - [`safety-policies.png`](screenshots/safety-policies.png) — Versioned policy snapshots & `INV-01`–`INV-08` rules
  - [`human-review.png`](screenshots/human-review.png) — Prioritized human review queue & guardrail confirmation
  - [`agent-observability.png`](screenshots/agent-observability.png) — 5-agent LangGraph & local ML telemetry
  - [`system-health-benchmarks.png`](screenshots/system-health-benchmarks.png) — Live component readiness & offline benchmark charts
- **Architecture Diagrams:** Embedded Mermaid flowcharts appear in [`ARCHITECTURE.md`](ARCHITECTURE.md), [`SYSTEM_DESIGN.md`](SYSTEM_DESIGN.md), and the root [`README.md`](../README.md).
