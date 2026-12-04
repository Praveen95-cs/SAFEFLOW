"""Google Gemini single-credential provider using the official google-genai SDK."""

import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from typing import Any, TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, ValidationError

from app.llm.base import (
    LLMConfigurationError,
    LLMInvocationError,
    LLMTimeoutError,
)
from app.llm.errors import classify_gemini_error, redact_secrets

TModel = TypeVar("TModel", bound=BaseModel)


class GeminiProvider:
    """Single-credential Gemini structured-output provider."""

    def __init__(
        self,
        *,
        api_key: str,
        model_name: str = "gemini-3.5-flash",
        temperature: float = 0.0,
        default_timeout_seconds: float = 20.0,
        client: Any = None,
    ) -> None:
        self._api_key = api_key.strip()
        self.model_name = model_name
        self._temperature = temperature
        self._default_timeout_seconds = default_timeout_seconds
        if client is not None:
            self._client: Any = client
        elif self._api_key:
            self._client = genai.Client(api_key=self._api_key)
        else:
            self._client = None

    def invoke_once(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Execute a single bounded Gemini structured-output request without retries."""
        if (not self._api_key and self._client is None) or self._client is None:
            raise LLMConfigurationError(
                "GEMINI_API_KEY is not configured. Refusing to fabricate evaluation output."
            )

        effective_timeout = timeout_seconds or self._default_timeout_seconds
        model_lower = self.model_name.lower()
        thinking_cfg = (
            types.ThinkingConfig(thinking_budget=0)
            if "flash" in model_lower and "lite" not in model_lower
            else None
        )
        config = types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=self._temperature,
            max_output_tokens=4096,
            thinking_config=thinking_cfg,
            response_mime_type="application/json",
            response_schema=response_model,
        )

        def _call() -> Any:
            return self._client.models.generate_content(
                model=self.model_name,
                contents=user_prompt,
                config=config,
            )

        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(_call)
        try:
            response = future.result(timeout=max(0.1, effective_timeout))
        except FuturesTimeoutError as exc:
            raise LLMTimeoutError(
                f"Gemini request timed out after {effective_timeout:.1f}s."
            ) from exc
        except (LLMConfigurationError, LLMInvocationError):
            raise
        except Exception as exc:
            safe_exc_text = redact_secrets(str(exc), (self._api_key,))
            raise LLMInvocationError(f"Gemini API call failed: {safe_exc_text}") from exc
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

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

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Invoke Gemini with bounded transient retry and validate output against response_model."""
        effective_timeout = timeout_seconds or self._default_timeout_seconds
        deadline = time.monotonic() + effective_timeout
        max_attempts = 2

        for attempt in range(max_attempts):
            remaining = max(0.2, deadline - time.monotonic())
            try:
                return self.invoke_once(
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    response_model=response_model,
                    timeout_seconds=remaining,
                )
            except (LLMTimeoutError, LLMConfigurationError):
                raise
            except LLMInvocationError as exc:
                info = classify_gemini_error(exc, secrets=(self._api_key,))
                if (
                    info.retryable_same_key
                    and attempt + 1 < max_attempts
                    and deadline - time.monotonic() > 1.5
                ):
                    time.sleep(0.6 * (attempt + 1))
                    continue
                raise
        raise LLMInvocationError("Gemini API call failed after retry attempts.")
