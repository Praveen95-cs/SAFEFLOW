"""Google Gemini provider using the official google-genai SDK."""

from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, ValidationError

from app.llm.base import (
    LLMConfigurationError,
    LLMInvocationError,
    LLMTimeoutError,
)

TModel = TypeVar("TModel", bound=BaseModel)


class GeminiProvider:
    """Configurable Gemini structured-output provider."""

    def __init__(
        self,
        *,
        api_key: str,
        model_name: str = "gemini-2.5-flash",
        temperature: float = 0.0,
        default_timeout_seconds: float = 20.0,
    ) -> None:
        self._api_key = api_key.strip()
        self.model_name = model_name
        self._temperature = temperature
        self._default_timeout_seconds = default_timeout_seconds
        self._client = genai.Client(api_key=self._api_key) if self._api_key else None

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Invoke Gemini and validate structured JSON output against response_model."""
        if not self._api_key or self._client is None:
            raise LLMConfigurationError(
                "GEMINI_API_KEY is not configured. Refusing to fabricate evaluation output."
            )

        effective_timeout = timeout_seconds or self._default_timeout_seconds
        config = types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=self._temperature,
            response_mime_type="application/json",
            response_schema=response_model,
        )

        def _call() -> types.GenerateContentResponse:
            assert self._client is not None
            return self._client.models.generate_content(
                model=self.model_name,
                contents=user_prompt,
                config=config,
            )

        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(_call)
            try:
                response = future.result(timeout=effective_timeout)
            except FuturesTimeoutError as exc:
                raise LLMTimeoutError(
                    f"Gemini request timed out after {effective_timeout:.1f}s."
                ) from exc
            except Exception as exc:
                raise LLMInvocationError(f"Gemini API call failed: {exc}") from exc

        if getattr(response, "parsed", None) is not None:
            parsed = response.parsed
            if isinstance(parsed, response_model):
                return parsed
            try:
                return response_model.model_validate(parsed)
            except ValidationError as exc:
                raise LLMInvocationError(
                    f"Gemini parsed response failed schema validation: {exc}"
                ) from exc

        raw_text = getattr(response, "text", None)
        if not raw_text:
            raise LLMInvocationError("Gemini returned an empty response payload.")

        try:
            return response_model.model_validate_json(raw_text)
        except ValidationError as exc:
            raise LLMInvocationError(
                f"Gemini JSON output failed schema validation: {exc}"
            ) from exc
