"""Offline evaluation CLI verifying serialized SAFEFLOW local ML artifacts."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.ml.inference import (
    DEFAULT_BUNDLE_PATH,
    DEFAULT_MANIFEST_PATH,
    LocalSafetyMLModel,
)
from ml.datasets.build_dataset import DEFAULT_DATASET_PATH, load_dataset_jsonl
from ml.datasets.schema import DatasetRecord
from ml.train import benchmark_single_turn_latency, evaluate_split_records


def evaluate_saved_artifacts(
    *,
    dataset_path: Path = DEFAULT_DATASET_PATH,
    bundle_path: Path = DEFAULT_BUNDLE_PATH,
    manifest_path: Path = DEFAULT_MANIFEST_PATH,
) -> dict[str, Any]:
    """Load saved artifacts strictly offline and evaluate val and test splits."""
    records = load_dataset_jsonl(dataset_path)
    by_split: dict[str, list[DatasetRecord]] = {"train": [], "val": [], "test": []}
    for rec in records:
        by_split[rec.split].append(rec)

    model = LocalSafetyMLModel(bundle_path=bundle_path, manifest_path=manifest_path, strict=True)
    return {
        "model_version": model.model_version,
        "bundle_path": str(bundle_path),
        "bundle_size_bytes": bundle_path.stat().st_size,
        "thresholds": {
            head: {"low": vals[0], "high": vals[1]}
            for head, vals in model.thresholds.items()
        },
        "val_metrics": evaluate_split_records(model=model, records=by_split["val"]),
        "test_metrics": evaluate_split_records(model=model, records=by_split["test"]),
        "test_latency_ms": benchmark_single_turn_latency(model, by_split["test"]),
    }


def main() -> None:
    report = evaluate_saved_artifacts()
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
