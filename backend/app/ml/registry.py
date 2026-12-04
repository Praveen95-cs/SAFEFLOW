"""Thread-safe load-once registry caching LocalSafetyMLModel across requests and agents."""

from __future__ import annotations

import threading
from typing import Any

from app.core.config import Settings, get_settings
from app.ml.inference import LocalSafetyMLModel

_ML_CACHE_LOCK = threading.RLock()
_ML_MODEL_CACHE: dict[tuple[str, str, bool], LocalSafetyMLModel] = {}


def get_local_ml_model(
    settings: Settings | None = None,
    *,
    strict: bool = False,
) -> LocalSafetyMLModel:
    """Return a cached LocalSafetyMLModel instance, loading artifacts once per configuration."""
    cfg = settings or get_settings()
    if not cfg.local_ml_enabled:
        return LocalSafetyMLModel.disabled()

    bundle_path = cfg.resolved_ml_bundle_path
    manifest_path = cfg.resolved_ml_manifest_path
    cache_key = (str(bundle_path.resolve()), str(manifest_path.resolve()), bool(cfg.local_ml_enabled))

    with _ML_CACHE_LOCK:
        cached = _ML_MODEL_CACHE.get(cache_key)
        if cached is not None:
            if strict and not cached.available:
                return LocalSafetyMLModel(
                    bundle_path=bundle_path,
                    manifest_path=manifest_path,
                    strict=True,
                )
            return cached

        model = LocalSafetyMLModel(
            bundle_path=bundle_path,
            manifest_path=manifest_path,
            strict=strict,
        )
        _ML_MODEL_CACHE[cache_key] = model
        return model


def get_local_ml_status_snapshot(settings: Settings | None = None) -> dict[str, Any]:
    """Return secret-free metadata describing local ML availability, version, and thresholds."""
    cfg = settings or get_settings()
    if not cfg.local_ml_enabled:
        return {
            "enabled": False,
            "required": cfg.local_ml_required,
            "available": False,
            "model_version": "disabled",
            "bundle_path": str(cfg.resolved_ml_bundle_path),
            "bundle_sha256": None,
            "load_latency_ms": 0.0,
            "error_message": "Local ML screening disabled via LOCAL_ML_ENABLED=false.",
            "thresholds": {},
        }

    model = get_local_ml_model(cfg, strict=False)
    return {
        "enabled": True,
        "required": cfg.local_ml_required,
        "available": model.available,
        "model_version": model.model_version,
        "bundle_path": str(model.bundle_path),
        "bundle_sha256": model.model_sha256,
        "bundle_size_bytes": model.bundle_size_bytes,
        "load_latency_ms": model.load_latency_ms,
        "error_message": model.load_error,
        "thresholds": {
            head: {"low": vals[0], "high": vals[1]}
            for head, vals in model.thresholds.items()
        },
    }


def reset_local_ml_cache() -> None:
    """Clear cached LocalSafetyMLModel instances (primarily for test isolation)."""
    with _ML_CACHE_LOCK:
        _ML_MODEL_CACHE.clear()
