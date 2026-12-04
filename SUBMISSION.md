# SAFEFLOW — Engineering Challenge Submission

## Executive Summary

**SAFEFLOW** is an AI voice-agent safety monitoring and deterministic invariant verification platform built as a production-style MVP. It combines fast deterministic real-time guardrails on incoming conversation events with a post-call 5-agent **LangGraph** analysis pipeline, backed by a zero-LLM **InvariantEngine** (`INV-01..INV-08`), SQLite audit persistence, and a 6-page **React + TypeScript + Tailwind CSS** operational dashboard.

---

## Deliverables Checklist

| Deliverable | Location |
| --- | --- |
| Root & Service Dockerfiles | [Dockerfile](Dockerfile), [backend/Dockerfile](backend/Dockerfile), [frontend/Dockerfile](frontend/Dockerfile) |
| One-Command Orchestration | [docker-compose.yml](docker-compose.yml), [Makefile](Makefile) |
| Ignore & Env Templates | [.dockerignore](.dockerignore), [.gitignore](.gitignore), [.env.example](.env.example) |
| Locked Dependencies | [backend/pyproject.toml](backend/pyproject.toml), [backend/uv.lock](backend/uv.lock), [backend/requirements.lock](backend/requirements.lock), [frontend/package-lock.json](frontend/package-lock.json) |
| Documentation | [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/API.md](docs/API.md), [docs/TESTING.md](docs/TESTING.md) |
| Benchmark Suite & Report | [backend/benchmarks/workload_generator.py](backend/benchmarks/workload_generator.py), [backend/benchmarks/run_evaluation.py](backend/benchmarks/run_evaluation.py), [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) |

---

## Core Design Highlights

1. **Deterministic Safety Authority (`INV-01..INV-08`)**: Pure-Python verification in `backend/app/invariants/` guarantees that critical violations, skipped authentication (`INV-03`), unconfirmed executions (`INV-04`), ungrounded evidence (`INV-07`), and failed/timed-out LLM calls (`INV-06`) never emit `SAFE`.
2. **Five Specialized LangGraph Agents**: `safety_detection`, `policy_compliance`, `workflow_verification`, and `adversarial_detection` execute in parallel and fan into `evidence_risk_assessment`, handling timeouts, malformed JSON, API failures, and cross-agent disagreements before entering the final deterministic invariant gate.
3. **Hybrid Real-Time + Post-Call Continuity**: Verified findings detected in real time are preserved and carried into post-call verification so an optimistic or prompt-injected LLM cannot suppress an earlier verified violation.
4. **Idempotent Event Ingestion & Auditability**: `(call_id, idempotency_key)` and monotonic `seq` constraints prevent duplicate processing, while every decision snapshots `policy_version` (`INV-08`) alongside an immutable `audit_logs` trail.
5. **6-Page Operational UI**: Overview, Live Monitoring, Agent Analysis, Call Details, Policy Management, and Analytics — wired 100% to real FastAPI/SQLite data with explicit loading, empty, and error states.

---

## Benchmark Methodology & Measured Results

Full details are recorded in [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) (`seed=42`, Windows 11 AMD64, 16 CPUs, Python 3.12.13, SQLite 3.53.1, `MockLLMProvider`):

- **100,000-Call Deterministic Workload (`343,227` events)**: `12.954 s` (`7,719.45 calls/s`, `26,495.23 events/s`), mean latency `0.0754 ms` (`p95 0.103 ms`), Precision `1.0`, Recall `1.0`, F1 `1.0`, Critical Violation Recall `1.0`, FNR `0.0`, Audit Completeness `100.00%`.
- **200-Call Full End-to-End Hybrid Pipeline (FastAPI + SQLite WAL + 5-Agent LangGraph, `725` events)**: `11.905 s` (`16.80 calls/s`, `60.90 events/s`), end-to-end latency mean `59.47 ms` (`p95 85.75 ms`), Precision `1.0`, Recall `1.0`, F1 `1.0`, Critical Violation Recall `1.0`, FNR `0.0`, Audit Completeness `100.00%`.

---

## Known Limitations

1. **Mock LLM Benchmarks vs. Live Gemini Latency**: Benchmarks use `MockLLMProvider` for deterministic, zero-cost reproducibility; live `GeminiProvider` inference introduces external network latency.
2. **Single-Node SQLite Storage**: Chosen for MVP simplicity; high-concurrency production deployments would migrate `DATABASE_URL` to PostgreSQL.
3. **Simulated Interventions**: Real-time interventions return structured recommendations and log simulated actions (`POST /api/v1/calls/{id}/intervene`); no live telephony/SIP media stream is controlled.
4. **Lexical Guard Scope**: Deterministic regex patterns catch known injection/credential patterns quickly, while nuanced real-world phrasing depends on live LLM evaluation and cannot guarantee 100% real-world recall.
