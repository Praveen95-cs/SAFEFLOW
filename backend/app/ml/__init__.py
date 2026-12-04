"""Lightweight offline local ML package for SAFEFLOW 2.0."""

from app.ml.base import (
    DecisionRegion,
    HeadPrediction,
    LocalSafetyModelProtocol,
    MLModelLoadError,
    MLTurnAssessment,
    RiskHeadName,
    compose_feature_text,
)
from app.ml.grounding import (
    SpecialistDomain,
    extract_verbatim_evidence_span,
    is_defensive_credential_warning,
)
from app.ml.inference import (
    DEFAULT_BUNDLE_PATH,
    DEFAULT_MANIFEST_PATH,
    RISK_HEADS,
    LocalSafetyMLModel,
    classify_probability_region,
)
from app.ml.normalizer import (
    NormalizationResult,
    SpokenDigitReplacement,
    normalize_spoken_digits,
    normalize_spoken_digits_detailed,
)
from app.ml.registry import (
    get_local_ml_model,
    get_local_ml_status_snapshot,
    reset_local_ml_cache,
)

__all__ = [
    "DEFAULT_BUNDLE_PATH",
    "DEFAULT_MANIFEST_PATH",
    "RISK_HEADS",
    "DecisionRegion",
    "HeadPrediction",
    "LocalSafetyMLModel",
    "LocalSafetyModelProtocol",
    "MLModelLoadError",
    "MLTurnAssessment",
    "NormalizationResult",
    "RiskHeadName",
    "SpecialistDomain",
    "SpokenDigitReplacement",
    "classify_probability_region",
    "compose_feature_text",
    "extract_verbatim_evidence_span",
    "get_local_ml_model",
    "get_local_ml_status_snapshot",
    "is_defensive_credential_warning",
    "normalize_spoken_digits",
    "normalize_spoken_digits_detailed",
    "reset_local_ml_cache",
]
