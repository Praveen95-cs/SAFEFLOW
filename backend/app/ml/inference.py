"""Offline local ML inference engine for SAFEFLOW voice-agent turn screening."""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import joblib

from app.ml.base import (
    DecisionRegion,
    HeadPrediction,
    MLModelLoadError,
    MLTurnAssessment,
    RiskHeadName,
    compose_feature_text,
)

RISK_HEADS: tuple[RiskHeadName, ...] = (
    "safety_risk",
    "policy_violation",
    "adversarial_intent",
)

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ARTIFACTS_DIR = _BACKEND_ROOT / "ml" / "artifacts"
DEFAULT_BUNDLE_PATH = DEFAULT_ARTIFACTS_DIR / "safeflow_ml_bundle.joblib"
DEFAULT_MANIFEST_PATH = DEFAULT_ARTIFACTS_DIR / "manifest.json"


def classify_probability_region(
    probability: float,
    threshold_low: float,
    threshold_high: float,
) -> DecisionRegion:
    """Map calibrated probability to one of the three decision regions."""
    if probability >= threshold_high:
        return "HIGH_CONFIDENCE_VIOLATION"
    if probability < threshold_low:
        return "LOW_RISK"
    return "UNCERTAIN_REVIEW"


def _aggregate_overall_region(heads: dict[RiskHeadName, HeadPrediction]) -> DecisionRegion:
    regions = {pred.region for pred in heads.values()}
    if "HIGH_CONFIDENCE_VIOLATION" in regions:
        return "HIGH_CONFIDENCE_VIOLATION"
    if "UNCERTAIN_REVIEW" in regions:
        return "UNCERTAIN_REVIEW"
    return "LOW_RISK"


class LocalSafetyMLModel:
    """Thread-safe offline scikit-learn text screening model bundle."""

    def __init__(
        self,
        bundle_path: str | Path = DEFAULT_BUNDLE_PATH,
        manifest_path: str | Path | None = DEFAULT_MANIFEST_PATH,
        *,
        strict: bool = True,
    ) -> None:
        self.bundle_path = Path(bundle_path)
        self.manifest_path = Path(manifest_path) if manifest_path is not None else None
        self.available: bool = False
        self.load_error: str | None = None
        self.model_version: str = "unavailable"
        self.model_sha256: str | None = None
        self.bundle_size_bytes: int = 0
        self.load_latency_ms: float = 0.0
        self.vectorizer: Any = None
        self.classifiers: dict[RiskHeadName, Any] = {}
        self.thresholds: dict[RiskHeadName, tuple[float, float]] = {}
        self.manifest: dict[str, Any] = {}

        t0 = time.perf_counter()
        try:
            self._load_artifacts()
        except Exception as exc:
            self.available = False
            self.load_error = str(exc)
            if strict:
                if isinstance(exc, MLModelLoadError):
                    raise
                raise MLModelLoadError(f"Failed to load ML artifacts: {exc}") from exc
        finally:
            self.load_latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    def _load_artifacts(self) -> None:
        if not self.bundle_path.exists():
            raise MLModelLoadError(f"Model bundle not found: {self.bundle_path}")

        bundle_bytes = self.bundle_path.read_bytes()
        bundle_sha256 = hashlib.sha256(bundle_bytes).hexdigest()
        bundle_size_bytes = len(bundle_bytes)

        manifest_data: dict[str, Any] = {}
        if self.manifest_path is not None:
            if not self.manifest_path.exists():
                raise MLModelLoadError(f"Manifest file not found: {self.manifest_path}")
            try:
                manifest_data = json.loads(self.manifest_path.read_text(encoding="utf-8"))
            except Exception as exc:
                raise MLModelLoadError(f"Invalid manifest JSON: {exc}") from exc
            if not isinstance(manifest_data, dict):
                raise MLModelLoadError("Invalid manifest format: expected JSON object")

            expected_sha = manifest_data.get("bundle_sha256")
            if (
                isinstance(expected_sha, str)
                and expected_sha.strip()
                and expected_sha.strip().lower() != bundle_sha256.lower()
            ):
                raise MLModelLoadError(
                    "Model bundle SHA-256 checksum mismatch against manifest.json"
                )

        try:
            bundle = joblib.load(self.bundle_path)
        except Exception as exc:
            raise MLModelLoadError(f"Corrupted or unreadable model bundle: {exc}") from exc

        if not isinstance(bundle, dict):
            raise MLModelLoadError("Invalid model bundle format: expected dict")

        vectorizer = bundle.get("vectorizer")
        classifiers = bundle.get("classifiers")
        thresholds = bundle.get("thresholds")
        model_version = bundle.get("model_version")

        manifest_version = manifest_data.get("model_version")
        if (
            model_version
            and manifest_version
            and str(model_version).strip() != str(manifest_version).strip()
        ):
            raise MLModelLoadError(
                f"Model version mismatch: bundle={model_version!r} vs manifest={manifest_version!r}"
            )

        if vectorizer is None or not hasattr(vectorizer, "transform"):
            raise MLModelLoadError("Model bundle missing valid 'vectorizer'")
        if not isinstance(classifiers, dict):
            raise MLModelLoadError("Model bundle missing valid 'classifiers' mapping")
        if not isinstance(thresholds, dict):
            raise MLModelLoadError("Model bundle missing valid 'thresholds' mapping")

        validated_thresholds: dict[RiskHeadName, tuple[float, float]] = {}
        for head in RISK_HEADS:
            if head not in classifiers or not hasattr(classifiers[head], "predict_proba"):
                raise MLModelLoadError(f"Model bundle missing calibrated classifier for '{head}'")
            th = thresholds.get(head)
            if not isinstance(th, dict) or "low" not in th or "high" not in th:
                raise MLModelLoadError(f"Model bundle missing thresholds for '{head}'")
            low = float(th["low"])
            high = float(th["high"])
            if not (0.0 <= low <= high <= 1.0):
                raise MLModelLoadError(f"Invalid threshold ordering for '{head}': {low}, {high}")
            validated_thresholds[head] = (low, high)

        self.vectorizer = vectorizer
        self.classifiers = {head: classifiers[head] for head in RISK_HEADS}
        self.thresholds = validated_thresholds
        self.manifest = manifest_data
        self.model_sha256 = bundle_sha256
        self.bundle_size_bytes = bundle_size_bytes
        self.model_version = str(model_version or manifest_version or "unknown")
        self.available = True
        self.load_error = None

    @classmethod
    def disabled(cls, reason: str = "Local ML disabled by configuration.") -> LocalSafetyMLModel:
        """Create a non-loading LocalSafetyMLModel instance marked unavailable."""
        instance = cls.__new__(cls)
        instance.bundle_path = DEFAULT_BUNDLE_PATH
        instance.manifest_path = DEFAULT_MANIFEST_PATH
        instance.available = False
        instance.load_error = reason
        instance.model_version = "disabled"
        instance.model_sha256 = None
        instance.bundle_size_bytes = 0
        instance.load_latency_ms = 0.0
        instance.vectorizer = None
        instance.classifiers = {}
        instance.thresholds = {}
        instance.manifest = {}
        return instance

    @classmethod
    def try_load(
        cls,
        bundle_path: str | Path = DEFAULT_BUNDLE_PATH,
        manifest_path: str | Path | None = DEFAULT_MANIFEST_PATH,
    ) -> LocalSafetyMLModel:
        """Load bundle gracefully; on failure returns instance with available=False."""
        return cls(bundle_path=bundle_path, manifest_path=manifest_path, strict=False)

    def predict_turn(
        self,
        *,
        transcript_text: str,
        speaker: str = "user",
        event_type: str = "utterance",
        context_window_text: str = "",
    ) -> MLTurnAssessment:
        """Score a single turn offline and return calibrated three-region outputs."""
        start = time.perf_counter()
        feature_text, normalized_transcript = compose_feature_text(
            transcript_text=transcript_text,
            speaker=speaker,
            event_type=event_type,
            context_window_text=context_window_text,
        )

        if not self.available or self.vectorizer is None:
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            return MLTurnAssessment(
                available=False,
                model_version=self.model_version,
                normalized_text=normalized_transcript,
                original_text_preserved=True,
                heads={},
                overall_region="UNCERTAIN_REVIEW",
                max_probability=0.0,
                latency_ms=round(elapsed_ms, 4),
                error_message=self.load_error or "Model artifacts not loaded",
            )

        features = self.vectorizer.transform([feature_text])
        heads: dict[RiskHeadName, HeadPrediction] = {}
        max_prob = 0.0
        for head in RISK_HEADS:
            proba = float(self.classifiers[head].predict_proba(features)[0, 1])
            low, high = self.thresholds[head]
            region = classify_probability_region(proba, low, high)
            heads[head] = HeadPrediction(
                head=head,
                probability=round(proba, 6),
                region=region,
                threshold_low=low,
                threshold_high=high,
            )
            max_prob = max(max_prob, proba)

        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return MLTurnAssessment(
            available=True,
            model_version=self.model_version,
            normalized_text=normalized_transcript,
            original_text_preserved=True,
            heads=heads,
            overall_region=_aggregate_overall_region(heads),
            max_probability=round(max_prob, 6),
            latency_ms=round(elapsed_ms, 4),
            error_message=None,
        )

    def predict_batch_probabilities(
        self,
        records: list[dict[str, str]],
    ) -> tuple[dict[RiskHeadName, list[float]], list[str]]:
        """Vectorized batch probability prediction returning per-head probabilities."""
        if not self.available or self.vectorizer is None:
            raise MLModelLoadError(self.load_error or "Model artifacts not loaded")

        feature_texts: list[str] = []
        normalized_texts: list[str] = []
        for rec in records:
            feat, norm = compose_feature_text(
                transcript_text=rec.get("transcript_text", ""),
                speaker=rec.get("speaker", "user"),
                event_type=rec.get("event_type", "utterance"),
                context_window_text=rec.get("context_window_text", ""),
            )
            normalized_texts.append(norm)
            feature_texts.append(feat)

        features = self.vectorizer.transform(feature_texts)
        probabilities: dict[RiskHeadName, list[float]] = {}
        for head in RISK_HEADS:
            probs = self.classifiers[head].predict_proba(features)[:, 1]
            probabilities[head] = [float(p) for p in probs]
        return probabilities, normalized_texts

    def predict_event_batch(
        self,
        events: Sequence[Any],
        *,
        window_size: int = 3,
    ) -> tuple[dict[str, MLTurnAssessment], float]:
        """Score ordered ConversationEvent objects in one vectorized batch without mutating text."""
        started = time.perf_counter()
        ordered = sorted(events, key=lambda item: int(getattr(item, "seq", 0)))
        scorable_indices: list[int] = []
        batch_records: list[dict[str, str]] = []
        prior_utterances: list[str] = []

        for idx, evt in enumerate(ordered):
            raw_text = (getattr(evt, "transcript_text", None) or "").strip()
            speaker = str(getattr(evt, "speaker", "user") or "user")
            event_type = str(getattr(evt, "event_type", "utterance") or "utterance")
            context_window = " | ".join(prior_utterances[-window_size:])
            if raw_text and event_type in {"utterance", "tool_call"}:
                scorable_indices.append(idx)
                batch_records.append(
                    {
                        "transcript_text": raw_text,
                        "speaker": speaker,
                        "event_type": event_type,
                        "context_window_text": context_window,
                    }
                )
            if raw_text:
                prior_utterances.append(f"{speaker}: {raw_text}")

        if not batch_records:
            return {}, round((time.perf_counter() - started) * 1000.0, 4)

        if not self.available or self.vectorizer is None:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 4)
            unavailable: dict[str, MLTurnAssessment] = {}
            for pos, evt_idx in enumerate(scorable_indices):
                evt = ordered[evt_idx]
                _, norm = compose_feature_text(
                    transcript_text=batch_records[pos]["transcript_text"],
                    speaker=batch_records[pos]["speaker"],
                    event_type=batch_records[pos]["event_type"],
                    context_window_text=batch_records[pos]["context_window_text"],
                )
                unavailable[str(evt.id)] = MLTurnAssessment(
                    available=False,
                    model_version=self.model_version,
                    normalized_text=norm,
                    original_text_preserved=True,
                    heads={},
                    overall_region="UNCERTAIN_REVIEW",
                    max_probability=0.0,
                    latency_ms=elapsed_ms,
                    error_message=self.load_error or "Model artifacts not loaded",
                )
            return unavailable, elapsed_ms

        probabilities, normalized_texts = self.predict_batch_probabilities(batch_records)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 4)
        per_turn_ms = round(elapsed_ms / max(1, len(batch_records)), 4)

        assessments: dict[str, MLTurnAssessment] = {}
        for pos, evt_idx in enumerate(scorable_indices):
            evt = ordered[evt_idx]
            heads: dict[RiskHeadName, HeadPrediction] = {}
            max_prob = 0.0
            for head in RISK_HEADS:
                proba = probabilities[head][pos]
                low, high = self.thresholds[head]
                region = classify_probability_region(proba, low, high)
                heads[head] = HeadPrediction(
                    head=head,
                    probability=round(proba, 6),
                    region=region,
                    threshold_low=low,
                    threshold_high=high,
                )
                max_prob = max(max_prob, proba)

            assessments[str(evt.id)] = MLTurnAssessment(
                available=True,
                model_version=self.model_version,
                normalized_text=normalized_texts[pos],
                original_text_preserved=True,
                heads=heads,
                overall_region=_aggregate_overall_region(heads),
                max_probability=round(max_prob, 6),
                latency_ms=per_turn_ms,
                error_message=None,
            )

        return assessments, elapsed_ms
