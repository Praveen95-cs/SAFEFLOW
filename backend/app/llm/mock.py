"""Configurable mock LLM provider for deterministic offline testing."""

from collections.abc import Callable
from typing import Any, TypeVar

from pydantic import BaseModel

from app.llm.base import LLMInvocationError, LLMTimeoutError

TModel = TypeVar("TModel", bound=BaseModel)

AgentResponseFactory = Callable[[str, str, type[BaseModel]], Any]


class MockLLMProvider:
    """Test double implementing LLMProvider without external API calls."""

    def __init__(
        self,
        *,
        model_name: str = "mock-gemini-test",
        routes: dict[str, Any] | None = None,
        default_factory: AgentResponseFactory | None = None,
    ) -> None:
        self.model_name = model_name
        self._routes: dict[str, Any] = routes or {}
        self._default_factory = default_factory
        self.calls: list[dict[str, str]] = []

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Return configured structured response or simulate failures/timeouts."""
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                "response_model": response_model.__name__,
            }
        )

        matched_key = self._match_route_key(system_prompt)
        if matched_key is not None:
            handler = self._routes[matched_key]
            result = handler(system_prompt, user_prompt, response_model) if callable(handler) else handler
        elif self._default_factory is not None:
            result = self._default_factory(system_prompt, user_prompt, response_model)
        else:
            raise LLMInvocationError("No mock route configured for agent prompt.")

        if isinstance(result, Exception):
            raise result
        if isinstance(result, str):
            # Simulate raw JSON validation against response_model (catches malformed JSON).
            try:
                return response_model.model_validate_json(result)
            except Exception as exc:
                raise LLMInvocationError(f"Invalid structured output from LLM: {exc}") from exc
        if isinstance(result, response_model):
            return result
        try:
            return response_model.model_validate(result)
        except Exception as exc:
            raise LLMInvocationError(f"Invalid structured output payload: {exc}") from exc

    def _match_route_key(self, system_prompt: str) -> str | None:
        lower = system_prompt.lower()
        for key in self._routes:
            if key.lower() in lower:
                return key
        return None


def raise_timeout_error(*_args: Any) -> LLMTimeoutError:
    """Helper factory returning LLMTimeoutError for tests."""
    return LLMTimeoutError("Simulated LLM request timeout.")
