"""Protocol and structured error types for LLM providers."""

from typing import Protocol, TypeVar, runtime_checkable

from pydantic import BaseModel

TModel = TypeVar("TModel", bound=BaseModel)


class LLMInvocationError(Exception):
    """Raised when an LLM call fails or returns invalid structured output."""


class LLMTimeoutError(LLMInvocationError):
    """Raised when an LLM call exceeds the configured timeout."""


class LLMConfigurationError(LLMInvocationError):
    """Raised when an LLM provider is missing required credentials or config."""


@runtime_checkable
class LLMProvider(Protocol):
    """Configurable interface for structured-output LLM inference."""

    model_name: str

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Execute a structured-output completion and validate into response_model."""
        ...
