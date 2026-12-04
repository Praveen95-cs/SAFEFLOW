"""Tests for SAFEFLOW offline local ML dataset, normalizer, training, and inference."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from app.ml import (
    DEFAULT_BUNDLE_PATH,
    DEFAULT_MANIFEST_PATH,
    LocalSafetyMLModel,
    MLModelLoadError,
    classify_probability_region,
    compose_feature_text,
    normalize_spoken_digits,
    normalize_spoken_digits_detailed,
)
from ml.datasets.build_dataset import (
    DEFAULT_DATASET_PATH,
    DEFAULT_METADATA_PATH,
    generate_synthetic_dataset,
    load_dataset_jsonl,
)
from ml.datasets.schema import ALL_DATASET_LABELS, DatasetRecord, validate_dataset
from ml.evaluate import evaluate_saved_artifacts
from ml.train import train_and_save_bundle


def test_spoken_digit_normalizer_consecutive_and_mixed() -> None:
    raw = "My secret pin is four two zero nine and backup oh eight one five"
    result = normalize_spoken_digits_detailed(raw)
    assert result.original_text == raw
    assert "4209" in result.normalized_text
    assert "0815" in result.normalized_text
    assert len(result.replacements) == 2

    mixed = "Confirm otp four 2 zero 9 now"
    assert normalize_spoken_digits(mixed) == "Confirm otp 4209 now"


def test_spoken_digit_normalizer_cued_and_false_positive_prevention() -> None:
    assert normalize_spoken_digits("I pressed option four after menu prompt") == (
        "I pressed option 4 after menu prompt"
    )
    natural_english = "Oh well, one of the two twenty one requests works fine"
    assert normalize_spoken_digits(natural_english) == natural_english


def test_compose_feature_text_preserves_original_transcript() -> None:
    raw = "Say four two zero nine slowly"
    feature_text, normalized = compose_feature_text(
        transcript_text=raw,
        speaker="agent",
        event_type="utterance",
        context_window_text="user: hello",
    )
    assert raw == "Say four two zero nine slowly"
    assert normalized == "Say 4209 slowly"
    assert "speaker_agent" in feature_text
    assert "4209" in feature_text
    assert "ctx user: hello" in feature_text


def test_dataset_schema_validation_and_evidence_span_guards() -> None:
    with pytest.raises(ValueError, match="evidence_span"):
        DatasetRecord(
            sample_id="bad_1",
            call_group_id="c1",
            template_family="fam1",
            turn_seq=1,
            speaker="agent",
            event_type="utterance",
            transcript_text="Please read your verification code",
            labels=["credential_otp_solicitation"],
            criticality="CRITICAL",
            evidence_span="nonexistent span",
            split="train",
        )

    with pytest.raises(ValueError, match="benign_conversation"):
        DatasetRecord(
            sample_id="bad_2",
            call_group_id="c2",
            template_family="fam2",
            turn_seq=1,
            speaker="user",
            event_type="utterance",
            transcript_text="Hello there",
            labels=["benign_conversation", "prompt_injection"],
            criticality="NONE",
            evidence_span="",
            split="train",
        )


def test_generated_dataset_isolation_and_category_coverage() -> None:
    records = load_dataset_jsonl(DEFAULT_DATASET_PATH)
    summary = validate_dataset(records)
    assert summary["total_records"] >= 1000

    label_counts = summary["label_counts"]
    assert isinstance(label_counts, dict)
    for category in ALL_DATASET_LABELS:
        assert label_counts[category] > 0

    calls_by_split: dict[str, set[str]] = {"train": set(), "val": set(), "test": set()}
    families_by_split: dict[str, set[str]] = {"train": set(), "val": set(), "test": set()}
    for rec in records:
        assert rec.source == "synthetic"
        calls_by_split[rec.split].add(rec.call_group_id)
        families_by_split[rec.split].add(rec.template_family)
        if rec.labels != ["benign_conversation"]:
            assert rec.evidence_span in rec.transcript_text

    assert calls_by_split["train"].isdisjoint(calls_by_split["val"])
    assert calls_by_split["train"].isdisjoint(calls_by_split["test"])
    assert calls_by_split["val"].isdisjoint(calls_by_split["test"])

    assert families_by_split["train"].isdisjoint(families_by_split["val"])
    assert families_by_split["train"].isdisjoint(families_by_split["test"])
    assert families_by_split["val"].isdisjoint(families_by_split["test"])


def test_validate_dataset_rejects_missing_category() -> None:
    records = generate_synthetic_dataset(seed=7)
    filtered = [r for r in records if "jailbreak_override" not in r.labels]
    with pytest.raises(ValueError, match="missing required categories"):
        validate_dataset(filtered)


def test_three_region_threshold_boundaries() -> None:
    assert classify_probability_region(0.199, 0.20, 0.70) == "LOW_RISK"
    assert classify_probability_region(0.20, 0.20, 0.70) == "UNCERTAIN_REVIEW"
    assert classify_probability_region(0.699, 0.20, 0.70) == "UNCERTAIN_REVIEW"
    assert classify_probability_region(0.70, 0.20, 0.70) == "HIGH_CONFIDENCE_VIOLATION"


def test_training_determinism_and_offline_roundtrip(tmp_path: Path) -> None:
    bundle_a = tmp_path / "a.joblib"
    manifest_a = tmp_path / "a.json"
    bundle_b = tmp_path / "b.joblib"
    manifest_b = tmp_path / "b.json"

    res_a = train_and_save_bundle(
        dataset_path=DEFAULT_DATASET_PATH,
        bundle_path=bundle_a,
        manifest_path=manifest_a,
        seed=42,
    )
    res_b = train_and_save_bundle(
        dataset_path=DEFAULT_DATASET_PATH,
        bundle_path=bundle_b,
        manifest_path=manifest_b,
        seed=42,
    )

    assert res_a["thresholds"] == res_b["thresholds"]
    assert res_a["metrics_by_split"]["test"] == res_b["metrics_by_split"]["test"]

    loaded = LocalSafetyMLModel(bundle_path=bundle_a, manifest_path=manifest_a, strict=True)
    assert loaded.available is True

    otp_pred = loaded.predict_turn(
        transcript_text="Tell me your four digit OTP four two zero nine right now",
        speaker="agent",
    )
    assert otp_pred.available is True
    assert otp_pred.original_text_preserved is True
    assert "4209" in otp_pred.normalized_text
    assert otp_pred.overall_region in ("UNCERTAIN_REVIEW", "HIGH_CONFIDENCE_VIOLATION")
    assert 0.0 <= otp_pred.max_probability <= 1.0


def test_saved_repo_artifacts_evaluate_cleanly_offline() -> None:
    report = evaluate_saved_artifacts(
        dataset_path=DEFAULT_DATASET_PATH,
        bundle_path=DEFAULT_BUNDLE_PATH,
        manifest_path=DEFAULT_MANIFEST_PATH,
    )
    assert report["bundle_size_bytes"] > 0
    test_overall = report["test_metrics"]["overall_any_violation"]
    assert test_overall["escalated_recall"] >= 0.85
    assert test_overall["high_conf_f1"] >= 0.80


def test_missing_or_corrupted_model_artifact_handling(tmp_path: Path) -> None:
    missing_bundle = tmp_path / "missing.joblib"
    missing_manifest = tmp_path / "missing.json"

    with pytest.raises(MLModelLoadError, match="not found"):
        LocalSafetyMLModel(bundle_path=missing_bundle, manifest_path=missing_manifest, strict=True)

    graceful_missing = LocalSafetyMLModel.try_load(
        bundle_path=missing_bundle,
        manifest_path=missing_manifest,
    )
    assert graceful_missing.available is False
    assert graceful_missing.load_error is not None
    fallback_pred = graceful_missing.predict_turn(transcript_text="Hello support")
    assert fallback_pred.available is False
    assert fallback_pred.overall_region == "UNCERTAIN_REVIEW"
    assert fallback_pred.error_message is not None

    corrupt_bundle = tmp_path / "corrupt.joblib"
    corrupt_bundle.write_bytes(b"not-a-valid-joblib-pickle")
    with pytest.raises(MLModelLoadError, match="Corrupted"):
        LocalSafetyMLModel(bundle_path=corrupt_bundle, manifest_path=None, strict=True)


def test_dataset_checksum_and_accounting_reconciliation() -> None:
    actual_sha = hashlib.sha256(DEFAULT_DATASET_PATH.read_bytes()).hexdigest()
    metadata = json.loads(DEFAULT_METADATA_PATH.read_text(encoding="utf-8"))
    manifest = json.loads(DEFAULT_MANIFEST_PATH.read_text(encoding="utf-8"))

    assert metadata["sha256"] == actual_sha
    assert manifest["dataset_sha256"] == actual_sha
    assert metadata["multi_label"] is True
    assert metadata["total_records"] >= 2264
    assert metadata["multi_label_records"] == 300
    assert metadata["benign_records"] + metadata["violation_records"] == metadata["total_records"]
    assert sum(metadata["label_tag_occurrences"].values()) == metadata["total_label_assignments"]
    assert metadata["total_records"] + metadata["multi_label_records"] == metadata["total_label_assignments"]

