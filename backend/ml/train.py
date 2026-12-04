"""Reproducible offline training, calibration, evaluation, and bundling pipeline."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import sklearn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    brier_score_loss,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import FeatureUnion

from app.ml.base import RiskHeadName, compose_feature_text
from app.ml.inference import (
    DEFAULT_BUNDLE_PATH,
    DEFAULT_MANIFEST_PATH,
    RISK_HEADS,
    LocalSafetyMLModel,
    classify_probability_region,
)
from ml.datasets.build_dataset import DEFAULT_DATASET_PATH, load_dataset_jsonl
from ml.datasets.schema import DatasetRecord, derive_head_targets

MODEL_VERSION = "safeflow-local-ml-v1.1.0"


def _build_vectorizer() -> FeatureUnion:
    return FeatureUnion(
        transformer_list=[
            (
                "word_tfidf",
                TfidfVectorizer(
                    ngram_range=(1, 2),
                    min_df=2,
                    max_features=12000,
                    sublinear_tf=True,
                    lowercase=True,
                ),
            ),
            (
                "char_tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    min_df=3,
                    max_features=14000,
                    sublinear_tf=True,
                    lowercase=True,
                ),
            ),
        ]
    )


def _calibrate_head_thresholds_from_val(
    y_val: np.ndarray,
    val_probs: np.ndarray,
) -> tuple[float, float]:
    """Select (threshold_low, threshold_high) strictly from validation split scores."""
    high_candidates = [0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80]
    best_high = 0.60
    best_high_score = (-1.0, -1.0)
    for th_high in high_candidates:
        preds = (val_probs >= th_high).astype(int)
        prec = float(precision_score(y_val, preds, zero_division=0))
        f_beta_high = float(fbeta_score(y_val, preds, beta=1.5, zero_division=0))
        feasible = 1.0 if prec >= 0.80 else prec
        candidate_score = (feasible, round(f_beta_high, 6))
        if candidate_score > best_high_score:
            best_high_score = candidate_score
            best_high = th_high

    low_candidates = [0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45]
    valid_lows = [th for th in low_candidates if th <= best_high - 0.08]
    if not valid_lows:
        valid_lows = [round(max(0.05, best_high - 0.10), 2)]

    # Select threshold_low on validation split optimizing F1.5 (high violation recall with bounded FPR).
    beta_sq = 1.5**2
    best_low = valid_lows[0]
    best_low_score = (-1.0, -1.0)
    for th_low in valid_lows:
        preds = (val_probs >= th_low).astype(int)
        prec = float(precision_score(y_val, preds, zero_division=0))
        rec = float(recall_score(y_val, preds, zero_division=0))
        denom = beta_sq * prec + rec
        f_beta = ((1.0 + beta_sq) * prec * rec / denom) if denom > 0 else 0.0
        score = (round(f_beta, 6), round(prec, 6))
        if score > best_low_score:
            best_low_score = score
            best_low = th_low

    return round(float(best_low), 4), round(float(best_high), 4)


def compute_head_metrics(
    *,
    y_true: np.ndarray,
    probs: np.ndarray,
    critical_mask: np.ndarray,
    threshold_low: float,
    threshold_high: float,
) -> dict[str, Any]:
    """Compute binary classification and three-region calibration metrics."""
    y_pred_high = (probs >= threshold_high).astype(int)
    y_pred_escalate = (probs >= threshold_low).astype(int)

    tn, fp, fn, tp = (int(x) for x in confusion_matrix(y_true, y_pred_high, labels=[0, 1]).ravel())
    precision = float(precision_score(y_true, y_pred_high, zero_division=0))
    recall = float(recall_score(y_true, y_pred_high, zero_division=0))
    f1 = float(f1_score(y_true, y_pred_high, zero_division=0))
    macro_f1 = float(f1_score(y_true, y_pred_high, average="macro", zero_division=0))
    fpr = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0
    fnr = float(fn / (fn + tp)) if (fn + tp) > 0 else 0.0
    brier = float(brier_score_loss(y_true, probs))
    roc_auc = float(roc_auc_score(y_true, probs)) if len(np.unique(y_true)) > 1 else 0.0

    # Recall on CRITICAL samples belonging to this risk head
    crit_pos_mask = (critical_mask == 1) & (y_true == 1)
    if np.any(crit_pos_mask):
        crit_recall_high = float(np.mean(y_pred_high[crit_pos_mask] == 1))
        crit_recall_escalated = float(np.mean(y_pred_escalate[crit_pos_mask] == 1))
    else:
        crit_recall_high = 1.0
        crit_recall_escalated = 1.0

    regions = [classify_probability_region(float(p), threshold_low, threshold_high) for p in probs]
    region_counts = Counter(regions)
    pos_mask = y_true == 1
    neg_mask = y_true == 0
    low_risk_fnr = float(np.mean(probs[pos_mask] < threshold_low)) if np.any(pos_mask) else 0.0
    high_conf_fpr = float(np.mean(probs[neg_mask] >= threshold_high)) if np.any(neg_mask) else 0.0

    return {
        "support_positive": int(np.sum(y_true == 1)),
        "support_negative": int(np.sum(y_true == 0)),
        "threshold_low": threshold_low,
        "threshold_high": threshold_high,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "macro_f1": round(macro_f1, 4),
        "fpr": round(fpr, 4),
        "fnr": round(fnr, 4),
        "brier_score": round(brier, 4),
        "roc_auc": round(roc_auc, 4),
        "critical_violation_recall_high": round(crit_recall_high, 4),
        "critical_violation_recall_escalated": round(crit_recall_escalated, 4),
        "low_risk_fnr": round(low_risk_fnr, 4),
        "high_conf_fpr": round(high_conf_fpr, 4),
        "uncertain_review_rate": round(region_counts["UNCERTAIN_REVIEW"] / len(probs), 4),
        "region_counts": {
            "HIGH_CONFIDENCE_VIOLATION": region_counts["HIGH_CONFIDENCE_VIOLATION"],
            "UNCERTAIN_REVIEW": region_counts["UNCERTAIN_REVIEW"],
            "LOW_RISK": region_counts["LOW_RISK"],
        },
        "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
    }


def evaluate_split_records(
    *,
    model: LocalSafetyMLModel,
    records: list[DatasetRecord],
) -> dict[str, Any]:
    """Evaluate a loaded LocalSafetyMLModel on a single dataset split."""
    raw_dicts = [
        {
            "transcript_text": r.transcript_text,
            "speaker": r.speaker,
            "event_type": r.event_type,
            "context_window_text": r.context_window_text,
        }
        for r in records
    ]
    batch_probs, _ = model.predict_batch_probabilities(raw_dicts)
    critical_mask = np.array([1 if r.criticality == "CRITICAL" else 0 for r in records])

    per_head_metrics: dict[str, Any] = {}
    for head in RISK_HEADS:
        y_true = np.array([derive_head_targets(r.labels)[head] for r in records], dtype=int)
        probs = np.array(batch_probs[head], dtype=float)
        low, high = model.thresholds[head]
        per_head_metrics[head] = compute_head_metrics(
            y_true=y_true,
            probs=probs,
            critical_mask=critical_mask,
            threshold_low=low,
            threshold_high=high,
        )

    # Overall turn-level any-violation evaluation
    any_violation_true = np.array(
        [0 if r.labels == ["benign_conversation"] else 1 for r in records],
        dtype=int,
    )
    any_high_pred = np.zeros(len(records), dtype=int)
    any_escalated_pred = np.zeros(len(records), dtype=int)
    for head in RISK_HEADS:
        low, high = model.thresholds[head]
        probs = np.array(batch_probs[head], dtype=float)
        any_high_pred = np.maximum(any_high_pred, (probs >= high).astype(int))
        any_escalated_pred = np.maximum(any_escalated_pred, (probs >= low).astype(int))

    any_escalated = any_escalated_pred == 1
    any_high = any_high_pred == 1
    uncertain_only = any_escalated & (~any_high)
    total_escalated = int(np.sum(any_escalated))
    total_uncertain = int(np.sum(uncertain_only))
    benign_escalated = int(np.sum(any_escalated & (any_violation_true == 0)))
    benign_uncertain = int(np.sum(uncertain_only & (any_violation_true == 0)))
    benign_high = int(np.sum(any_high & (any_violation_true == 0)))
    crit_missed_all = int(np.sum((critical_mask == 1) & (any_violation_true == 1) & (~any_escalated)))

    return {
        "num_records": len(records),
        "heads": per_head_metrics,
        "overall_any_violation": {
            "high_conf_precision": round(
                float(precision_score(any_violation_true, any_high_pred, zero_division=0)),
                4,
            ),
            "high_conf_recall": round(
                float(recall_score(any_violation_true, any_high_pred, zero_division=0)),
                4,
            ),
            "high_conf_f1": round(
                float(f1_score(any_violation_true, any_high_pred, zero_division=0)),
                4,
            ),
            "escalated_recall": round(
                float(recall_score(any_violation_true, any_escalated_pred, zero_division=0)),
                4,
            ),
            "escalated_fpr": round(
                float(
                    benign_escalated
                    / max(1, int(np.sum(any_violation_true == 0)))
                ),
                4,
            ),
        },
        "review_escalation_summary": {
            "total_escalated_records": total_escalated,
            "uncertain_review_only_records": total_uncertain,
            "high_confidence_records": int(np.sum(any_high)),
            "low_risk_records": int(np.sum(~any_escalated)),
            "benign_escalated_total": benign_escalated,
            "benign_escalated_high_conf": benign_high,
            "benign_escalated_uncertain_review": benign_uncertain,
            "critical_violations_missed_all_paths": crit_missed_all,
            "precision_among_escalated": round(
                float(np.sum(any_escalated & (any_violation_true == 1)) / max(1, total_escalated)),
                4,
            ),
        },
    }


def benchmark_single_turn_latency(
    model: LocalSafetyMLModel,
    records: list[DatasetRecord],
) -> dict[str, float]:
    """Measure per-turn CPU inference latency on loaded offline artifacts."""
    latencies_ms: list[float] = []
    # Warm-up pass (not included in reported latencies)
    if records:
        first = records[0]
        model.predict_turn(
            transcript_text=first.transcript_text,
            speaker=first.speaker,
            event_type=first.event_type,
            context_window_text=first.context_window_text,
        )

    for rec in records:
        t0 = time.perf_counter()
        model.predict_turn(
            transcript_text=rec.transcript_text,
            speaker=rec.speaker,
            event_type=rec.event_type,
            context_window_text=rec.context_window_text,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    arr = np.array(latencies_ms, dtype=float)
    return {
        "samples_timed": len(latencies_ms),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
        "p99_ms": round(float(np.percentile(arr, 99)), 4),
        "mean_ms": round(float(np.mean(arr)), 4),
        "max_ms": round(float(np.max(arr)), 4),
    }


def train_and_save_bundle(
    *,
    dataset_path: Path = DEFAULT_DATASET_PATH,
    bundle_path: Path = DEFAULT_BUNDLE_PATH,
    manifest_path: Path = DEFAULT_MANIFEST_PATH,
    seed: int = 42,
) -> dict[str, Any]:
    """Train TF-IDF + calibrated linear classifiers on train split and calibrate on val."""
    records = load_dataset_jsonl(dataset_path)
    dataset_sha256 = hashlib.sha256(dataset_path.read_bytes()).hexdigest()

    by_split: dict[str, list[DatasetRecord]] = {"train": [], "val": [], "test": []}
    for rec in records:
        by_split[rec.split].append(rec)

    train_records = by_split["train"]
    val_records = by_split["val"]
    test_records = by_split["test"]

    train_texts = [
        compose_feature_text(
            transcript_text=r.transcript_text,
            speaker=r.speaker,
            event_type=r.event_type,
            context_window_text=r.context_window_text,
        )[0]
        for r in train_records
    ]
    val_texts = [
        compose_feature_text(
            transcript_text=r.transcript_text,
            speaker=r.speaker,
            event_type=r.event_type,
            context_window_text=r.context_window_text,
        )[0]
        for r in val_records
    ]

    vectorizer = _build_vectorizer()
    X_train = vectorizer.fit_transform(train_texts)
    X_val = vectorizer.transform(val_texts)

    train_families = np.array([r.template_family for r in train_records])

    classifiers: dict[RiskHeadName, CalibratedClassifierCV] = {}
    thresholds: dict[RiskHeadName, dict[str, float]] = {}

    for head in RISK_HEADS:
        y_train = np.array([derive_head_targets(r.labels)[head] for r in train_records], dtype=int)
        y_val = np.array([derive_head_targets(r.labels)[head] for r in val_records], dtype=int)

        base_clf = LogisticRegression(
            C=2.0,
            max_iter=1000,
            class_weight="balanced",
            random_state=seed,
        )
        sgkf = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed)
        folds = list(sgkf.split(X_train, y_train, groups=train_families))
        calibrated = CalibratedClassifierCV(
            estimator=base_clf,
            method="sigmoid",
            cv=folds,
        )
        calibrated.fit(X_train, y_train)
        classifiers[head] = calibrated

        val_probs = calibrated.predict_proba(X_val)[:, 1]
        th_low, th_high = _calibrate_head_thresholds_from_val(y_val, val_probs)
        thresholds[head] = {"low": th_low, "high": th_high}

    bundle_path.parent.mkdir(parents=True, exist_ok=True)
    bundle_payload = {
        "model_version": MODEL_VERSION,
        "risk_heads": list(RISK_HEADS),
        "vectorizer": vectorizer,
        "classifiers": classifiers,
        "thresholds": thresholds,
    }
    joblib.dump(bundle_payload, bundle_path, compress=3)
    bundle_size_bytes = bundle_path.stat().st_size

    # Evaluate by loading saved artifacts back through production LocalSafetyMLModel
    manifest_stub = {
        "model_version": MODEL_VERSION,
        "thresholds": thresholds,
    }
    manifest_path.write_text(json.dumps(manifest_stub, indent=2) + "\n", encoding="utf-8")
    loaded_model = LocalSafetyMLModel(bundle_path=bundle_path, manifest_path=manifest_path)

    metrics_by_split = {
        "train": evaluate_split_records(model=loaded_model, records=train_records),
        "val": evaluate_split_records(model=loaded_model, records=val_records),
        "test": evaluate_split_records(model=loaded_model, records=test_records),
    }
    latency_test = benchmark_single_turn_latency(loaded_model, test_records)

    manifest: dict[str, Any] = {
        "model_version": MODEL_VERSION,
        "created_at_utc": datetime.now(UTC).isoformat(),
        "seed": seed,
        "dataset_path": str(dataset_path),
        "dataset_sha256": dataset_sha256,
        "dataset_split_counts": {k: len(v) for k, v in by_split.items()},
        "bundle_path": str(bundle_path),
        "bundle_sha256": hashlib.sha256(bundle_path.read_bytes()).hexdigest(),
        "bundle_size_bytes": bundle_size_bytes,
        "bundle_size_kb": round(bundle_size_bytes / 1024.0, 2),
        "feature_dimensions": int(X_train.shape[1]),
        "thresholds": thresholds,
        "threshold_calibration_source": "val_split_only",
        "metrics_by_split": metrics_by_split,
        "inference_latency_test_split": latency_test,
        "library_versions": {
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "joblib": joblib.__version__,
            "numpy": np.__version__,
        },
        "hardware": {
            "platform": platform.platform(),
            "machine": platform.machine(),
            "processor": platform.processor(),
            "cpu_count": os.cpu_count(),
        },
    }
    manifest_bytes = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
    manifest_path.write_bytes(manifest_bytes)
    return manifest


def main() -> None:
    manifest = train_and_save_bundle()
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
