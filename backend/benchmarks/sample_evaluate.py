"""One-command offline SAFEFLOW evaluation runner (< 3 minutes, zero external keys)."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from sqlalchemy import inspect

from app.db.session import build_engine, init_db
from app.ml.inference import DEFAULT_BUNDLE_PATH, DEFAULT_MANIFEST_PATH, LocalSafetyMLModel

_BACKEND_DIR = Path(__file__).resolve().parents[1]


def _run_step(label: str, cmd: list[str]) -> float:
    """Execute a subprocess step inside backend/ and return elapsed seconds."""
    print(f"\n==> [{label}] {' '.join(cmd)}", flush=True)
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, cwd=str(_BACKEND_DIR), check=False)
    elapsed = time.perf_counter() - t0
    if proc.returncode != 0:
        raise RuntimeError(f"Step '{label}' failed with exit code {proc.returncode}.")
    print(f"==> [{label}] OK ({elapsed:.2f}s)", flush=True)
    return elapsed


def main() -> int:
    """Verify ML artifacts, isolated SQLite schema, core tests, and 100K/200 benchmarks."""
    overall_start = time.perf_counter()

    # 1. Verify bundled local ML v1.1.0 artifact integrity (SHA-256 + schema)
    print("==> [1/4] Verifying bundled local ML artifacts...", flush=True)
    model = LocalSafetyMLModel(
        bundle_path=DEFAULT_BUNDLE_PATH,
        manifest_path=DEFAULT_MANIFEST_PATH,
        strict=True,
    )
    print(
        f"    Loaded {model.model_version} (sha256={model.model_sha256}, "
        f"bytes={model.bundle_size_bytes})",
        flush=True,
    )

    # 2. Verify fresh SQLite WAL schema creation in isolated temp dir
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "clean_sample_check.db"
        engine = build_engine(f"sqlite:///{db_file}")
        init_db(engine)
        tables = sorted(inspect(engine).get_table_names())
        engine.dispose()
        if len(tables) < 8:
            raise RuntimeError(f"Expected 8 SQLite tables, got {tables}")
        print(f"    Initialized isolated SQLite WAL database ({len(tables)} tables).", flush=True)

    # 3. Verify offline ML evaluation + core invariant/scenario/hybrid/Phase5 tests
    _run_step("2/4 Offline ML Eval", [sys.executable, "-m", "ml.evaluate"])
    _run_step(
        "3/4 Core Safety, Hybrid, Concurrency & Adversarial Suites",
        [
            sys.executable,
            "-m",
            "pytest",
            "tests/test_invariants.py",
            "tests/test_evaluation_10_scenarios.py",
            "tests/test_phase4_hybrid_integration.py",
            "tests/test_phase5_concurrency_idempotency.py",
            "tests/test_phase5_adversarial_validation.py",
            "-q",
        ],
    )

    # 4. Run full benchmark (100k deterministic + 200 E2E + 200 concurrent burst)
    _run_step("4/4 100K + 200 E2E + 200 Concurrent Benchmark", [sys.executable, "-m", "benchmarks.run_evaluation"])

    results_path = _BACKEND_DIR / "benchmarks" / "benchmark_results.json"
    summary = json.loads(results_path.read_text(encoding="utf-8"))
    det = summary["deterministic_100k"]
    e2e = summary["full_pipeline_e2e"]
    conc = summary["concurrent_peak_200"]
    total_elapsed = time.perf_counter() - overall_start

    print("\n=== SAFEFLOW OFFLINE EVALUATION SUMMARY ===", flush=True)
    print(
        f"Deterministic 100K: {det['num_calls']:,} calls | {det['total_events']:,} events | "
        f"{det['throughput_calls_per_sec']:,.2f} calls/s | F1={det['f1_score']} | errors={det['error_rate']}",
        flush=True,
    )
    print(
        f"Full Pipeline E2E : {e2e['num_calls']:,} calls | {e2e['throughput_calls_per_sec']:,.2f} calls/s | "
        f"F1={e2e['f1_score']} | audit={e2e['audit_completeness_rate'] * 100:.1f}%",
        flush=True,
    )
    print(
        f"Concurrent Peak   : {conc['num_calls']:,} calls ({conc['workers']} workers) | "
        f"errors={conc['request_errors']} | sqlite_locks={conc['sqlite_lock_errors']} | "
        f"dup_prevented={conc['duplicate_prevented']}/{conc['duplicate_attempts']}",
        flush=True,
    )
    print(f"Total Sample Evaluation Time: {total_elapsed:.2f}s", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
