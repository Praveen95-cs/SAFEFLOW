"""Factory for resolving the configured LLMProvider from Settings."""

from app.core.config import Settings, get_settings
from app.llm.base import LLMConfigurationError, LLMProvider
from app.llm.gemini import GeminiProvider
from app.llm.mock import MockLLMProvider


def get_llm_provider(settings: Settings | None = None) -> LLMProvider:
    """Instantiate the configured LLMProvider from environment settings."""
    cfg = settings or get_settings()
    if cfg.llm_provider == "gemini":
        return GeminiProvider(
            api_key=cfg.gemini_api_key,
            model_name=cfg.gemini_model,
            temperature=cfg.llm_temperature,
            default_timeout_seconds=cfg.llm_timeout_seconds,
        )
    if cfg.llm_provider == "mock":
        return MockLLMProvider(model_name="mock-gemini-test")
    raise LLMConfigurationError(f"Unsupported LLM_PROVIDER: {cfg.llm_provider}")
