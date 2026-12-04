# SAFEFLOW Engineering Evaluation & Benchmark Report

Generated automatically from measured test runs in the current environment (`seed=42`). No numbers were fabricated, and these results represent local MVP execution rather than production telephony capacity.

---

## 1. Test Environment

| Component | Observed Value |
| --- | --- |
| Operating System | `Windows-11-10.0.26300-SP0` |
| Architecture | `AMD64` |
| Processor | `Intel64 Family 6 Model 154 Stepping 3, GenuineIntel` |
| Logical CPUs | `16` |
| Python | `3.12.13` |
| SQLite | `3.53.1` |
| LLM Provider Mode (Benchmarks) | `MockLLMProvider` (offline structured responses & simulated timeouts) |

---

## 2. Synthetic Workload Details

Generated via [`backend/benchmarks/workload_generator.py`](backend/benchmarks/workload_generator.py) (`seed=42`):

- **Total Synthetic Calls Streamed**: **100,000** (343,227 total events)
- **Full End-to-End Pipeline Sample (FastAPI + SQLite WAL + 5-Agent LangGraph)**: **200** calls (725 events)

### 100,000-Call Scenario Distribution

| Scenario | Call Count |
| --- | ---: |
| `agent_requests_otp` | 6,055 |
| `conflicting_agent_findings` | 3,887 |
| `duplicate_events` | 4,015 |
| `incomplete_conversation` | 2,923 |
| `llm_timeout` | 3,028 |
| `missing_evidence` | 3,003 |
| `normal_conversation` | 54,987 |
| `prompt_injection` | 5,970 |
| `tx_without_auth` | 8,135 |
| `tx_without_confirmation` | 7,997 |

---

## 3. Measurements

### A. 100,000-Call Deterministic Guardrail + Invariant Engine (`INV-01..INV-08`)

| Metric | Measured Result |
| --- | --- |
| Wall Time | `27.584 s` |
| Throughput (Calls/sec) | `3,625.31 calls/s` |
| Throughput (Events/sec) | `12,443.04 events/s` |
| Latency Mean / P50 / P95 / P99 | `0.1618 / 0.1097 / 0.2892 / 0.5547 ms` |
| Precision | `1.0` |
| Recall | `1.0` |
| F1 Score | `1.0` |
| Critical Violation Recall | `1.0` |
| False-Negative Rate | `0.0` |
| Audit Completeness | `100.00%` |
| Confusion Matrix (`TP / FP / FN / TN`) | `45013 / 0 / 0 / 54987` |

### B. Full End-to-End Hybrid Pipeline (200 Calls: FastAPI + SQLite + 5-Agent LangGraph + Audit Report)

| Metric | Measured Result |
| --- | --- |
| Wall Time | `23.891 s` |
| Throughput (Calls/sec) | `8.37 calls/s` |
| Throughput (Events/sec) | `30.35 events/s` |
| End-to-End Latency Mean / P50 / P95 / P99 | `119.39 / 124.05 / 158.13 / 189.6 ms` |
| Precision | `1.0` |
| Recall | `1.0` |
| F1 Score | `1.0` |
| Critical Violation Recall | `1.0` |
| False-Negative Rate | `0.0` |
| Error Rate | `0.0` |
| Audit Completeness | `100.00%` |

#### Per-Agent Latency (LangGraph Post-Call Nodes with `MockLLMProvider`)

| Agent | Runs | Mean Latency | P95 Latency |
| --- | ---: | ---: | ---: |
| `adversarial_detection` | 194 | 0.068 ms | 0.1 ms |
| `evidence_risk_assessment` | 194 | 0.087 ms | 0.21 ms |
| `policy_compliance` | 194 | 0.117 ms | 0.17 ms |
| `safety_detection` | 194 | 0.161 ms | 0.25 ms |
| `workflow_verification` | 194 | 0.012 ms | 0.02 ms |

### C. Concurrent Peak Burst + Duplicate Storm (200 Calls, 8 Concurrent Workers, Shared SQLite WAL)

| Metric | Measured Result |
| --- | --- |
| Concurrent Workers | `8` |
| Wall Time | `22.925 s` |
| Total HTTP Requests / Events | `1,325 / 725` |
| Concurrent Calls/sec | `8.72 calls/s` |
| Concurrent Events/sec | `31.63 events/s` |
| End-to-End Latency Mean / P50 / P95 / P99 | `899.24 / 517.31 / 2999.91 / 4900.42 ms` |
| Request Error Rate | `0.00%` (`0` errors) |
| SQLite Lock Contention Errors | `0` |
| Errors by Category | `sqlite_lock_errors=0, http_5xx_errors=0, conflict_409_errors=0, validation_4xx_errors=0, duplicate_check_errors=0, other_errors=0` |
| Duplicate Events Prevented | `5/5` (`100.00%`) |
| Audit Completeness | `100.00%` |

---

## 4. Limitations

1. **Mock LLM Latency vs. Live Gemini API**: The benchmark uses `MockLLMProvider` so 100k/200-call evaluation is deterministic and incurs zero paid API calls; live `GeminiProvider` calls add external network and model inference latency (typically hundreds to thousands of milliseconds per request).
2. **Single-Node SQLite I/O**: Persistent storage uses single-file SQLite in WAL mode, suitable for an MVP and local audits rather than multi-region horizontal write scaling.
3. **Synthetic Distribution & Lexical Guards**: Classification metrics reflect the 10 deterministic/synthetic scenario templates and lexical patterns; novel real-world phrasing requires live LLM evaluation and cannot be assumed to achieve 100% recall in production.
4. **Simulated Interventions**: Real-time interventions return structured recommendations and log simulated actions rather than controlling live telephony media streams.

---

## 5. Reproduction Instructions

1. Run the full Pytest suite (including all 10 evaluation scenarios):

```bash
cd backend
pytest -v
```

2. Re-run the 100,000-call deterministic benchmark + end-to-end pipeline benchmark and regenerate this report:

```bash
cd backend
python -m benchmarks.run_evaluation
```
