# SAFEFLOW 2.0 — Verified Benchmarks & Scalability Methodology

> **Important Disclosure:** All benchmark metrics below were measured locally using synthetic call streams generated via [`backend/benchmarks/workload_generator.py`](../backend/benchmarks/workload_generator.py) (`seed=42`) and `MockLLMProvider`. The **100,000-call** suite measures the **deterministic guardrail + invariant engine**, and is reported separately from the **200-call** full FastAPI + SQLite + 5-agent LangGraph end-to-end suite and **200-call** 8-worker concurrent stress suite. Offline benchmarks do not represent live telephony trunk capacity.

---

## 1. Test Environment

| Component | Measured Environment |
| --- | --- |
| Operating System | `Windows-11-10.0.26300-SP0` (`AMD64`) |
| CPU | `Intel64 Family 6 Model 154 Stepping 3, GenuineIntel` (`16` logical CPUs) |
| Python Runtime | `3.12.13` |
| SQLite Engine | `3.53.1` (WAL mode, `busy_timeout=15000`, `BEGIN IMMEDIATE`) |
| LLM Provider (Benchmarks) | `MockLLMProvider` (`0 ms` external wait, deterministic structured fixtures + simulated timeouts) |
| Local ML Bundle | `safeflow-local-ml-v1.1.0` (`492`-sample test split P50 inference `10.0378 ms`) |

Source artifacts: [`BENCHMARK_REPORT.md`](../BENCHMARK_REPORT.md) and [`backend/benchmarks/benchmark_results.json`](../backend/benchmarks/benchmark_results.json).

---

## 2. Suite 1 — Deterministic 100,000-Call Synthetic Workload

Measures deterministic real-time guardrails + `InvariantEngine` (`INV-01..08`) throughput without SQLite/HTTP overhead across `100,000` calls (`343,227` events, `seed=42`):

| Metric | Measured Result |
| --- | --- |
| Calls / Events | `100,000` calls / `343,227` events |
| Wall Time | `27.584 s` |
| Call Throughput | `3,625.31 calls/sec` |
| Event Throughput | `12,443.04 events/sec` |
| Latency (`Mean` / `P50` / `P95` / `P99`) | `0.1618` / `0.1097` / `0.2892` / `0.5547 ms` |
| Precision / Recall / F1 | `1.0` / `1.0` / `1.0` (`TP=45,013`, `FP=0`, `FN=0`, `TN=54,987`) |
| Outcomes | `SAFE=54,987`, `BLOCK=26,074`, `REVIEW=18,939` |
| Errors / Audit Completeness | `0.0` / `100.00%` |

---

## 3. Suite 2 — Full End-to-End Pipeline (`200` Calls)

Measures full HTTP -> FastAPI -> SQLite WAL -> 5-agent LangGraph -> `InvariantEngine` -> `/report`:

| Metric | Measured Result |
| --- | --- |
| Calls / Events | `200` calls / `725` events |
| Wall Time | `23.891 s` |
| Throughput | `8.37 calls/sec` (`30.35 events/sec`) |
| Latency (`Mean` / `P50` / `P95` / `P99`) | `119.39` / `124.05` / `158.13` / `189.6 ms` |
| Precision / Recall / F1 | `1.0` / `1.0` / `1.0` (`TP=79`, `FP=0`, `FN=0`, `TN=121`) |
| Errors / Audit Completeness | `0.0` / `100.00%` |

Per-agent latency breakdown (`194` runs with `MockLLMProvider`): `workflow_verification` (`0.012 ms` mean / `0.02 ms` P95), `adversarial_detection` (`0.068` / `0.1 ms`), `evidence_risk_assessment` (`0.087` / `0.21 ms`), `policy_compliance` (`0.117` / `0.17 ms`), `safety_detection` (`0.161` / `0.25 ms`).

---

## 4. Suite 3 — Concurrent Burst & Duplicate Storm (`200` Calls, `8` Workers)

| Metric | Measured Result |
| --- | --- |
| Concurrency | `8` worker threads sharing single SQLite WAL DB (`1,325` HTTP requests, `725` events) |
| Wall Time | `22.925 s` |
| Throughput | `8.72 calls/sec` (`31.63 events/sec`) |
| Latency (`Mean` / `P50` / `P95` / `P99`) | `899.24` / `517.31` / `2,999.91` / `4,900.42 ms` |
| Request Errors / SQLite Lock Errors | `0` / `0` across all `errors_by_category` counters |
| Duplicate Prevention Rate | `5/5` (`100.00%`) |
| Audit Completeness | `100.00%` |

**Scaling Takeaway:** `BEGIN IMMEDIATE` + lock-free pre-write inference guarantees zero lock-upgrade `500` errors at `8` workers, while elevated tail latency (`2,999.91 ms` P95) directly quantifies SQLite's single-writer bottleneck and justifies PostgreSQL (`DATABASE_URL`) for horizontal 10× write throughput.

---

## 5. Suite 4 — Offline Local ML Evaluation (`safeflow-local-ml-v1.1.0`)

Executed via `python -m ml.evaluate` on held-out synthetic split (`492` test records):
- **Overall High-Confidence F1 / Escalated Recall:** `0.9459` F1 (`precision=0.9545`, `recall=0.9375`), `1.0` escalated recall (`0` critical misses), `0.1455` escalated FPR.
- **CPU Inference Latency (`492` samples):** `mean=10.4106 ms`, `P50=10.0378 ms`, `P95=13.6941 ms`, `P99=16.2783 ms`, `max=20.1047 ms`.

---

## 6. Reproduction Commands

```bash
# One-command full offline validation + benchmark (< 3 minutes, zero API key)
make run
# Or from backend/:
python -m benchmarks.sample_evaluate

# Re-run full benchmark suite alone (updates BENCHMARK_REPORT.md & benchmark_results.json)
python -m benchmarks.run_evaluation
```
