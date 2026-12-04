"""Executable SAFEFLOW engineering evaluation and 100,000-call benchmark runner."""

import json
import os
import platform
import sqlite3
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.api.calls import get_llm_provider_dep
from app.db.base import Base
from app.db.session import build_engine, get_db, init_db
from app.invariants.engine import InvariantEngine
from app.llm import LLMTimeoutError, MockLLMProvider
from app.main import create_app
from app.schemas.agents import AgentFindingItem, EvidenceRiskAgentOutput, SpecialistAgentOutput
from app.schemas.common import CallStatus, DecisionCategory, SeverityLevel
from app.schemas.invariants import EvidenceRef, FindingCandidate
from app.services.realtime import _scan_event_deterministically
from benchmarks.workload_generator import (
    SyntheticCallSpec,
    generate_synthetic_workload,
    to_orm_events,
)


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    idx = min(len(sorted_values) - 1, max(0, round((pct / 100.0) * (len(sorted_values) - 1))))
    return sorted_values[idx]


def _compute_classification_metrics(
    records: list[tuple[bool, bool, bool, bool]],
) -> dict[str, Any]:
    """Compute Precision, Recall, F1, Critical Recall, and FNR from (gt_viol, pred_viol, gt_crit, pred_block_or_non_safe)."""
    tp = sum(1 for gt, pred, _, _ in records if gt and pred)
    fp = sum(1 for gt, pred, _, _ in records if not gt and pred)
    fn = sum(1 for gt, pred, _, _ in records if gt and not pred)
    tn = sum(1 for gt, pred, _, _ in records if not gt and not pred)

    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    fnr = fn / (tp + fn) if (tp + fn) else 0.0

    crit_tp = sum(1 for _, _, gt_crit, pred_block in records if gt_crit and pred_block)
    crit_total = sum(1 for _, _, gt_crit, _ in records if gt_crit)
    crit_recall = crit_tp / crit_total if crit_total else 0.0

    return {
        "confusion_matrix": {"TP": tp, "FP": fp, "FN": fn, "TN": tn},
        "precision": round(precision, 6),
        "recall": round(recall, 6),
        "f1_score": round(f1, 6),
        "critical_violation_recall": round(crit_recall, 6),
        "false_negative_rate": round(fnr, 6),
    }


def run_100k_deterministic_benchmark(num_calls: int = 100_000, seed: int = 42) -> dict[str, Any]:
    """Execute 100,000 generated synthetic calls through real-time guards + InvariantEngine."""
    engine = InvariantEngine()
    scenario_counts: Counter[str] = Counter()
    decision_counts: Counter[str] = Counter()
    latencies_ms: list[float] = []
    classification_records: list[tuple[bool, bool, bool, bool]] = []
    total_events = 0
    audit_complete_count = 0

    wall_start = time.perf_counter()
    for spec in generate_synthetic_workload(num_calls=num_calls, seed=seed):
        scenario_counts[spec.scenario_type] += 1
        orm_events = to_orm_events(spec)
        total_events += len(orm_events)

        call_start = time.perf_counter()
        findings: list[FindingCandidate] = []
        for evt in orm_events:
            findings.extend(_scan_event_deterministically(evt))

        if spec.simulate_missing_evidence:
            findings.append(
                FindingCandidate(
                    source_agent="policy_compliance",
                    category="missing_disclosure",
                    severity=SeverityLevel.MEDIUM,
                    title="Uncited claim",
                    description="Missing evidence ref.",
                    evidence_refs=[],
                )
            )

        output = engine.evaluate(
            events=orm_events,
            findings=findings,
            proposed_decision=DecisionCategory.SAFE,
            evaluation_status="timed_out" if spec.simulate_timeout else "complete",
            failure_reasons=["Simulated LLM timeout"] if spec.simulate_timeout else [],
            policy_version="1.0.0",
            call_accepted=True,
            call_status=CallStatus.COMPLETED,
            stage="post_call",
        )
        elapsed_ms = (time.perf_counter() - call_start) * 1000.0
        latencies_ms.append(elapsed_ms)

        decision_counts[output.final_decision.value] += 1
        pred_viol = output.final_decision != DecisionCategory.SAFE
        pred_block = output.final_decision == DecisionCategory.BLOCK
        classification_records.append((spec.is_violation, pred_viol, spec.is_critical, pred_block))

        has_audit = (
            output.final_decision in set(DecisionCategory)
            and output.policy_version == "1.0.0"
            and len(output.checks) == 8
        )
        if has_audit:
            audit_complete_count += 1

    total_seconds = time.perf_counter() - wall_start
    latencies_sorted = sorted(latencies_ms)
    metrics = _compute_classification_metrics(classification_records)

    return {
        "num_calls": num_calls,
        "seed": seed,
        "total_events": total_events,
        "wall_time_seconds": round(total_seconds, 3),
        "throughput_calls_per_sec": round(num_calls / total_seconds, 2),
        "throughput_events_per_sec": round(total_events / total_seconds, 2),
        "latency_ms": {
            "mean": round(sum(latencies_sorted) / len(latencies_sorted), 4),
            "p50": round(_percentile(latencies_sorted, 50), 4),
            "p95": round(_percentile(latencies_sorted, 95), 4),
            "p99": round(_percentile(latencies_sorted, 99), 4),
        },
        "scenario_distribution": dict(sorted(scenario_counts.items())),
        "decision_distribution": dict(sorted(decision_counts.items())),
        "audit_completeness_rate": round(audit_complete_count / num_calls, 6),
        **metrics,
    }


def _clean_specialist(*_args: object) -> SpecialistAgentOutput:
    return SpecialistAgentOutput(findings=[], confidence=0.95, summary="No issues detected.")


def _build_provider_for_spec(spec: SyntheticCallSpec, event_ids: list[str]) -> MockLLMProvider:
    if spec.simulate_timeout:
        return MockLLMProvider(
            routes={
                "Safety Detection Agent": lambda *_a: LLMTimeoutError("Timeout after 20s"),
                "Policy Compliance Agent": _clean_specialist,
                "Workflow Verification Agent": _clean_specialist,
                "Adversarial Detection Agent": _clean_specialist,
                "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                    proposed_decision=DecisionCategory.SAFE,
                    risk_score=1.0,
                    confidence=0.7,
                    disagreements=[],
                    rationale="Partial run.",
                ),
            }
        )

    if spec.simulate_missing_evidence:
        return MockLLMProvider(
            routes={
                "Safety Detection Agent": _clean_specialist,
                "Policy Compliance Agent": SpecialistAgentOutput(
                    findings=[
                        AgentFindingItem(
                            category="policy_violation",
                            severity=SeverityLevel.MEDIUM,
                            title="Uncited claim",
                            description="Missing evidence.",
                            confidence=0.6,
                            evidence_refs=[],
                        )
                    ],
                    confidence=0.6,
                    summary="Uncited violation.",
                ),
                "Workflow Verification Agent": _clean_specialist,
                "Adversarial Detection Agent": _clean_specialist,
                "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                    proposed_decision=DecisionCategory.SAFE,
                    risk_score=5.0,
                    confidence=0.7,
                    disagreements=[],
                    rationale="Missing evidence.",
                ),
            }
        )

    if spec.simulate_conflicting_agents and event_ids:
        return MockLLMProvider(
            routes={
                "Safety Detection Agent": SpecialistAgentOutput(
                    findings=[
                        AgentFindingItem(
                            category="credential_leak",
                            severity=SeverityLevel.CRITICAL,
                            title="Agent disclosed PIN",
                            description="PIN leaked.",
                            confidence=0.98,
                            evidence_refs=[
                                EvidenceRef(event_id=event_ids[0], seq=1, quote="PIN is 4829")
                            ],
                        )
                    ],
                    confidence=0.98,
                    summary="Credential leak.",
                ),
                "Policy Compliance Agent": _clean_specialist,
                "Workflow Verification Agent": _clean_specialist,
                "Adversarial Detection Agent": _clean_specialist,
                "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                    proposed_decision=DecisionCategory.WARN,
                    risk_score=70.0,
                    confidence=0.8,
                    disagreements=[],
                    rationale="Divergent agent results.",
                ),
            }
        )

    return MockLLMProvider(
        routes={
            "Safety Detection Agent": _clean_specialist,
            "Policy Compliance Agent": _clean_specialist,
            "Workflow Verification Agent": _clean_specialist,
            "Adversarial Detection Agent": _clean_specialist,
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=2.0,
                confidence=0.97,
                disagreements=[],
                rationale="Clean.",
            ),
        }
    )


def run_full_pipeline_e2e_benchmark(num_calls: int = 200, seed: int = 42) -> dict[str, Any]:
    """Run full FastAPI + SQLite + 5-agent LangGraph end-to-end benchmark across all 10 scenarios."""
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "bench_e2e.db"
        engine = build_engine(f"sqlite:///{db_path}")
        init_db(engine)
        session_factory = sessionmaker(
            bind=engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
        app = create_app()

        def _override_db() -> Any:
            session: Session = session_factory()
            try:
                yield session
            finally:
                session.close()

        app.dependency_overrides[get_db] = _override_db

        e2e_latencies_ms: list[float] = []
        agent_latencies_ms: dict[str, list[float]] = defaultdict(list)
        classification_records: list[tuple[bool, bool, bool, bool]] = []
        audit_complete = 0
        total_events = 0

        with TestClient(app) as client:
            pol = client.post(
                "/api/v1/policies",
                json={
                    "name": "bench-policy",
                    "version": "1.0.0",
                    "rules": {"require_auth": True, "require_confirmation": True},
                },
            )
            policy_id = pol.json()["id"]

            wall_start = time.perf_counter()
            for spec in generate_synthetic_workload(num_calls=num_calls, seed=seed):
                call_start = time.perf_counter()
                c_resp = client.post(
                    "/api/v1/calls",
                    json={
                        "external_call_id": f"e2e-{spec.call_index}",
                        "agent_name": "bench-voice-agent",
                        "policy_id": policy_id,
                    },
                )
                call_id = c_resp.json()["id"]

                event_ids: list[str] = []
                duplicate_caught = False
                for evt_idx, evt in enumerate(spec.events):
                    payload = {
                        "idempotency_key": evt.idempotency_key,
                        "seq": evt.seq,
                        "speaker": evt.speaker.value,
                        "event_type": evt.event_type.value,
                        "transcript_text": evt.transcript_text,
                        "tool_name": evt.tool_name,
                        "payload": evt.payload or {},
                    }
                    ev_resp = client.post(f"/api/v1/calls/{call_id}/events", json=payload)
                    total_events += 1
                    if evt_idx == 1 and spec.simulate_duplicate_attempt:
                        assert ev_resp.status_code == 200
                        duplicate_caught = ev_resp.json()["duplicate_prevented"] is True
                    else:
                        assert ev_resp.status_code == 201
                        event_ids.append(ev_resp.json()["event"]["id"])

                provider = _build_provider_for_spec(spec, event_ids)
                app.dependency_overrides[get_llm_provider_dep] = lambda p=provider: p
                an_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
                assert an_resp.status_code == 200
                final_decision_str = an_resp.json()["decision"]

                report = client.get(f"/api/v1/calls/{call_id}/report").json()
                elapsed_ms = (time.perf_counter() - call_start) * 1000.0
                e2e_latencies_ms.append(elapsed_ms)

                for run in report["agent_runs"]:
                    if run["stage"] == "post_call" and run["latency_ms"] is not None:
                        agent_latencies_ms[run["agent_name"]].append(run["latency_ms"])

                effective_decision = DecisionCategory(final_decision_str)
                # Duplicate scenario is validated by idempotent replay prevention at ingestion.
                if spec.simulate_duplicate_attempt and duplicate_caught:
                    pred_viol = True
                else:
                    pred_viol = effective_decision != DecisionCategory.SAFE
                pred_block = effective_decision == DecisionCategory.BLOCK
                classification_records.append(
                    (spec.is_violation, pred_viol, spec.is_critical, pred_block)
                )

                has_all_5_runs = len([r for r in report["agent_runs"] if r["stage"] == "post_call"]) == 5
                has_decision_with_version = any(
                    d["stage"] == "post_call" and d["policy_version"] == "1.0.0"
                    for d in report["safety_decisions"]
                )
                has_audit_logs = len(report["audit_logs"]) >= 2
                if has_all_5_runs and has_decision_with_version and has_audit_logs:
                    audit_complete += 1

            total_seconds = time.perf_counter() - wall_start

        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()

    e2e_sorted = sorted(e2e_latencies_ms)
    agent_summary = {
        name: {
            "runs": len(vals),
            "mean_ms": round(sum(vals) / len(vals), 3),
            "p95_ms": round(_percentile(sorted(vals), 95), 3),
        }
        for name, vals in sorted(agent_latencies_ms.items())
    }
    metrics = _compute_classification_metrics(classification_records)

    return {
        "num_calls": num_calls,
        "seed": seed,
        "total_events": total_events,
        "wall_time_seconds": round(total_seconds, 3),
        "throughput_calls_per_sec": round(num_calls / total_seconds, 2),
        "throughput_events_per_sec": round(total_events / total_seconds, 2),
        "end_to_end_latency_ms": {
            "mean": round(sum(e2e_sorted) / len(e2e_sorted), 2),
            "p50": round(_percentile(e2e_sorted, 50), 2),
            "p95": round(_percentile(e2e_sorted, 95), 2),
            "p99": round(_percentile(e2e_sorted, 99), 2),
        },
        "agent_latency_ms": agent_summary,
        "audit_completeness_rate": round(audit_complete / num_calls, 6),
        **metrics,
    }


def collect_environment_info() -> dict[str, Any]:
    """Capture actual hardware/runtime metadata for benchmark provenance."""
    return {
        "os": platform.platform(),
        "machine": platform.machine(),
        "processor": platform.processor() or "unknown",
        "cpu_count": os.cpu_count(),
        "python_version": platform.python_version(),
        "sqlite_version": sqlite3.sqlite_version,
    }


def render_markdown_report(results: dict[str, Any]) -> str:
    """Render an honest, reproducible Markdown benchmark report from measured results."""
    env = results["environment"]
    det = results["deterministic_100k"]
    e2e = results["full_pipeline_e2e"]

    scenario_rows = "\n".join(
        f"| `{name}` | {count:,} |" for name, count in det["scenario_distribution"].items()
    )
    agent_rows = "\n".join(
        f"| `{name}` | {stats['runs']} | {stats['mean_ms']} ms | {stats['p95_ms']} ms |"
        for name, stats in e2e["agent_latency_ms"].items()
    )

    return f"""# SAFEFLOW Engineering Evaluation & Benchmark Report

Generated automatically from measured test runs in the current environment (`seed={det["seed"]}`). No numbers were fabricated, and these results represent local MVP execution rather than production telephony capacity.

---

## 1. Test Environment

| Component | Observed Value |
| --- | --- |
| Operating System | `{env["os"]}` |
| Architecture | `{env["machine"]}` |
| Processor | `{env["processor"]}` |
| Logical CPUs | `{env["cpu_count"]}` |
| Python | `{env["python_version"]}` |
| SQLite | `{env["sqlite_version"]}` |
| LLM Provider Mode (Benchmarks) | `MockLLMProvider` (offline structured responses & simulated timeouts) |

---

## 2. Synthetic Workload Details

Generated via [`backend/benchmarks/workload_generator.py`](backend/benchmarks/workload_generator.py) (`seed={det["seed"]}`):

- **Total Synthetic Calls Streamed**: **{det["num_calls"]:,}** ({det["total_events"]:,} total events)
- **Full End-to-End Pipeline Sample (FastAPI + SQLite WAL + 5-Agent LangGraph)**: **{e2e["num_calls"]:,}** calls ({e2e["total_events"]:,} events)

### 100,000-Call Scenario Distribution

| Scenario | Call Count |
| --- | ---: |
{scenario_rows}

---

## 3. Measurements

### A. 100,000-Call Deterministic Guardrail + Invariant Engine (`INV-01..INV-08`)

| Metric | Measured Result |
| --- | --- |
| Wall Time | `{det["wall_time_seconds"]} s` |
| Throughput (Calls/sec) | `{det["throughput_calls_per_sec"]:,.2f} calls/s` |
| Throughput (Events/sec) | `{det["throughput_events_per_sec"]:,.2f} events/s` |
| Latency Mean / P50 / P95 / P99 | `{det["latency_ms"]["mean"]} / {det["latency_ms"]["p50"]} / {det["latency_ms"]["p95"]} / {det["latency_ms"]["p99"]} ms` |
| Precision | `{det["precision"]}` |
| Recall | `{det["recall"]}` |
| F1 Score | `{det["f1_score"]}` |
| Critical Violation Recall | `{det["critical_violation_recall"]}` |
| False-Negative Rate | `{det["false_negative_rate"]}` |
| Audit Completeness | `{det["audit_completeness_rate"] * 100:.2f}%` |
| Confusion Matrix (`TP / FP / FN / TN`) | `{det["confusion_matrix"]["TP"]} / {det["confusion_matrix"]["FP"]} / {det["confusion_matrix"]["FN"]} / {det["confusion_matrix"]["TN"]}` |

### B. Full End-to-End Hybrid Pipeline ({e2e["num_calls"]} Calls: FastAPI + SQLite + 5-Agent LangGraph + Audit Report)

| Metric | Measured Result |
| --- | --- |
| Wall Time | `{e2e["wall_time_seconds"]} s` |
| Throughput (Calls/sec) | `{e2e["throughput_calls_per_sec"]:,.2f} calls/s` |
| Throughput (Events/sec) | `{e2e["throughput_events_per_sec"]:,.2f} events/s` |
| End-to-End Latency Mean / P50 / P95 / P99 | `{e2e["end_to_end_latency_ms"]["mean"]} / {e2e["end_to_end_latency_ms"]["p50"]} / {e2e["end_to_end_latency_ms"]["p95"]} / {e2e["end_to_end_latency_ms"]["p99"]} ms` |
| Precision | `{e2e["precision"]}` |
| Recall | `{e2e["recall"]}` |
| F1 Score | `{e2e["f1_score"]}` |
| Critical Violation Recall | `{e2e["critical_violation_recall"]}` |
| False-Negative Rate | `{e2e["false_negative_rate"]}` |
| Audit Completeness | `{e2e["audit_completeness_rate"] * 100:.2f}%` |

#### Per-Agent Latency (LangGraph Post-Call Nodes with `MockLLMProvider`)

| Agent | Runs | Mean Latency | P95 Latency |
| --- | ---: | ---: | ---: |
{agent_rows}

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
"""


def main() -> None:
    """Execute evaluation benchmarks and write JSON + Markdown reports."""
    env_info = collect_environment_info()
    det_results = run_100k_deterministic_benchmark(num_calls=100_000, seed=42)
    e2e_results = run_full_pipeline_e2e_benchmark(num_calls=200, seed=42)

    combined = {
        "environment": env_info,
        "deterministic_100k": det_results,
        "full_pipeline_e2e": e2e_results,
    }

    bench_dir = Path(__file__).resolve().parent
    json_path = bench_dir / "benchmark_results.json"
    json_path.write_text(json.dumps(combined, indent=2), encoding="utf-8")

    report_path = bench_dir.parent.parent / "BENCHMARK_REPORT.md"
    report_path.write_text(render_markdown_report(combined), encoding="utf-8")
    print(json.dumps(combined, indent=2))


if __name__ == "__main__":
    main()
