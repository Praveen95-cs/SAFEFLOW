"""Factory and thread-safe registry for resolving the configured LLMProvider from Settings."""

import hashlib
import threading

from app.core.config import Settings, get_settings
from app.llm.base import LLMConfigurationError, LLMProvider
from app.llm.local_ml import LocalMLProvider
from app.llm.manager import GeminiProviderManager
from app.llm.mock import MockLLMProvider
from app.ml.registry import get_local_ml_model

_MANAGER_LOCK = threading.RLock()
_MANAGER_CACHE: dict[tuple[object, ...], GeminiProviderManager] = {}


def _cache_signature(cfg: Settings) -> tuple[object, ...]:
    hashed_keys = tuple(
        (key_id, hashlib.sha256(secret.encode("utf-8")).hexdigest())
        for key_id, secret in cfg.configured_gemini_keys
    )
    return (
        hashed_keys,
        cfg.gemini_model,
        cfg.gemini_provider_mode,
        cfg.llm_temperature,
        cfg.llm_timeout_seconds,
    )


def get_gemini_provider_manager(settings: Settings | None = None) -> GeminiProviderManager:
    """Return the centralized cached GeminiProviderManager for the active settings."""
    cfg = settings or get_settings()
    sig = _cache_signature(cfg)
    with _MANAGER_LOCK:
        existing = _MANAGER_CACHE.get(sig)
        if existing is not None:
            return existing
        manager = GeminiProviderManager(
            api_keys=cfg.configured_gemini_keys,
            model_name=cfg.gemini_model,
            mode=cfg.gemini_provider_mode,
            temperature=cfg.llm_temperature,
            default_timeout_seconds=cfg.llm_timeout_seconds,
        )
        _MANAGER_CACHE[sig] = manager
        return manager


def reset_provider_manager_cache() -> None:
    """Clear cached GeminiProviderManager instances (primarily for test isolation)."""
    with _MANAGER_LOCK:
        _MANAGER_CACHE.clear()


def get_llm_provider(settings: Settings | None = None) -> LLMProvider:
    """Instantiate the configured LLMProvider from environment settings."""
    cfg = settings or get_settings()
    if cfg.llm_provider == "gemini":
        return get_gemini_provider_manager(cfg)
    if cfg.llm_provider == "mock":
        return MockLLMProvider(model_name="mock-gemini-test")
    if cfg.llm_provider == "local_ml":
        ml_model = get_local_ml_model(cfg, strict=False)
        return LocalMLProvider(model_name=ml_model.model_version)
    raise LLMConfigurationError(f"Unsupported LLM_PROVIDER: {cfg.llm_provider}")
