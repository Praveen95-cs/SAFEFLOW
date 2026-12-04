"""Offline LocalMLProvider allowing full 5-agent SAFEFLOW execution without Gemini keys."""

from __future__ import annotations

from typing import TypeVar

from pydantic import BaseModel

from app.llm.base import LLMConfigurationError, LLMProvider

T = TypeVar("T", bound=BaseModel)


class LocalMLProvider(LLMProvider):
    """Offline sentinel LLMProvider indicating local ML + deterministic execution mode."""

    provider_name = "local_ml"

    def __init__(self, model_name: str = "safeflow-local-ml-v1.1.0") -> None:
        self.model_name = model_name

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        timeout_seconds: float = 20.0,
    ) -> T:
        """LocalMLProvider executes via local ML + deterministic nodes, not external LLM prompts."""
        del system_prompt, user_prompt, response_model, timeout_seconds
        raise LLMConfigurationError(
            "LocalMLProvider does not invoke remote generative endpoints directly."
        )
