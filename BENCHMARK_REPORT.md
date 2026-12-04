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
| Wall Time | `12.954 s` |
| Throughput (Calls/sec) | `7,719.45 calls/s` |
| Throughput (Events/sec) | `26,495.23 events/s` |
| Latency Mean / P50 / P95 / P99 | `0.0754 / 0.0751 / 0.103 / 0.1926 ms` |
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
| Wall Time | `11.905 s` |
| Throughput (Calls/sec) | `16.80 calls/s` |
| Throughput (Events/sec) | `60.90 events/s` |
| End-to-End Latency Mean / P50 / P95 / P99 | `59.47 / 64.39 / 85.75 / 117.29 ms` |
| Precision | `1.0` |
| Recall | `1.0` |
| F1 Score | `1.0` |
| Critical Violation Recall | `1.0` |
| False-Negative Rate | `0.0` |
| Audit Completeness | `100.00%` |

#### Per-Agent Latency (LangGraph Post-Call Nodes with `MockLLMProvider`)

| Agent | Runs | Mean Latency | P95 Latency |
| --- | ---: | ---: | ---: |
| `adversarial_detection` | 200 | 0.012 ms | 0.02 ms |
| `evidence_risk_assessment` | 200 | 0.01 ms | 0.01 ms |
| `policy_compliance` | 200 | 0.013 ms | 0.02 ms |
| `safety_detection` | 200 | 0.025 ms | 0.04 ms |
| `workflow_verification` | 200 | 0.011 ms | 0.01 ms |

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
