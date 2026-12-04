"""Contracts, exceptions, and shared text-feature builder for SAFEFLOW local ML inference."""

from __future__ import annotations

from typing import Literal, Protocol, runtime_checkable

from pydantic import BaseModel, Field

from app.ml.normalizer import normalize_spoken_digits

DecisionRegion = Literal["HIGH_CONFIDENCE_VIOLATION", "UNCERTAIN_REVIEW", "LOW_RISK"]
RiskHeadName = Literal["safety_risk", "policy_violation", "adversarial_intent"]


class MLModelLoadError(RuntimeError):
    """Raised when local ML artifacts are missing, corrupted, or incompatible."""


class HeadPrediction(BaseModel):
    """Calibrated prediction and decision region for one classification head."""

    head: RiskHeadName
    probability: float = Field(ge=0.0, le=1.0)
    region: DecisionRegion
    threshold_low: float = Field(ge=0.0, le=1.0)
    threshold_high: float = Field(ge=0.0, le=1.0)


class MLTurnAssessment(BaseModel):
    """Structured multi-head output returned by local ML turn inference."""

    available: bool
    model_version: str
    normalized_text: str
    original_text_preserved: bool = True
    heads: dict[RiskHeadName, HeadPrediction] = Field(default_factory=dict)
    overall_region: DecisionRegion = "UNCERTAIN_REVIEW"
    max_probability: float = Field(default=0.0, ge=0.0, le=1.0)
    latency_ms: float = Field(default=0.0, ge=0.0)
    error_message: str | None = None


@runtime_checkable
class LocalSafetyModelProtocol(Protocol):
    """Protocol implemented by local serialized safety classifiers."""

    model_version: str

    def predict_turn(
        self,
        *,
        transcript_text: str,
        speaker: str = "user",
        event_type: str = "utterance",
        context_window_text: str = "",
    ) -> MLTurnAssessment:
        """Score a single conversation turn deterministically on CPU."""
        ...


def compose_feature_text(
    *,
    transcript_text: str,
    speaker: str = "user",
    event_type: str = "utterance",
    context_window_text: str = "",
) -> tuple[str, str]:
    """Build combined feature string using spoken-digit normalization while preserving raw text."""
    normalized_turn = normalize_spoken_digits(transcript_text)
    normalized_ctx = normalize_spoken_digits(context_window_text) if context_window_text else ""
    parts = [f"speaker_{speaker.strip().lower()} event_{event_type.strip().lower()} {normalized_turn}"]
    if normalized_ctx and normalized_ctx != normalized_turn:
        parts.append(f"ctx {normalized_ctx}")
    return " | ".join(parts).strip(), normalized_turn
