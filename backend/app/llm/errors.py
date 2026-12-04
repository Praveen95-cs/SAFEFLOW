"""Structured error classification, secret redaction, and safe messages for Gemini."""

import re
from collections.abc import Iterable
from dataclasses import dataclass
from enum import Enum

from app.llm.base import LLMConfigurationError, LLMTimeoutError

_SECRET_PATTERNS = (
    re.compile(r"AQ\.[A-Za-z0-9_-]{8,}"),
    re.compile(r"AIza[A-Za-z0-9_-]{8,}"),
    re.compile(r"(?i)(api[_-]?key|x-goog-api-key|key)\s*[=:]\s*['\"]?([A-Za-z0-9._-]{8,})['\"]?"),
)


class GeminiErrorCategory(str, Enum):
    """Normalized categories for Gemini SDK/HTTP errors."""

    RATE_LIMIT = "RATE_LIMIT"
    TEMPORARY_SERVER_ERROR = "TEMPORARY_SERVER_ERROR"
    TIMEOUT = "TIMEOUT"
    AUTH_ERROR = "AUTH_ERROR"
    MODEL_NOT_FOUND = "MODEL_NOT_FOUND"
    INVALID_REQUEST = "INVALID_REQUEST"
    INVALID_RESPONSE = "INVALID_RESPONSE"
    CONFIGURATION_ERROR = "CONFIGURATION_ERROR"
    NETWORK_ERROR = "NETWORK_ERROR"
    UNKNOWN_ERROR = "UNKNOWN_ERROR"


@dataclass(frozen=True)
class GeminiErrorInfo:
    """Routing and observability instructions derived from a provider exception."""

    category: GeminiErrorCategory
    http_status: int | None
    retryable_same_key: bool
    allow_fallback: bool
    disable_credential: bool
    cooldown_seconds: float
    safe_message: str


def redact_secrets(text: str, secrets: Iterable[str] = ()) -> str:
    """Scrub API keys and credential patterns from logs and error text."""
    cleaned = text
    for secret in secrets:
        trimmed = secret.strip()
        if trimmed and len(trimmed) >= 6:
            cleaned = cleaned.replace(trimmed, "[REDACTED]")
    for idx, pattern in enumerate(_SECRET_PATTERNS):
        if idx < 2:
            cleaned = pattern.sub("[REDACTED]", cleaned)
        else:
            cleaned = pattern.sub(r"\1=[REDACTED]", cleaned)
    return cleaned


def _extract_http_status(exc: Exception, raw_upper: str) -> int | None:
    for attr in ("code", "status_code", "http_status"):
        val = getattr(exc, attr, None)
        if isinstance(val, int) and 100 <= val <= 599:
            return val
    for code in (429, 500, 502, 503, 504, 401, 403, 404, 400):
        if re.search(rf"\b{code}\b", raw_upper):
            return code
    return None


def classify_gemini_error(
    exc: Exception,
    *,
    secrets: Iterable[str] = (),
) -> GeminiErrorInfo:
    """Classify an exception per SAFEFLOW routing, cooldown, and fallback policy."""
    if isinstance(exc, (LLMTimeoutError, TimeoutError)):
        return GeminiErrorInfo(
            category=GeminiErrorCategory.TIMEOUT,
            http_status=504,
            retryable_same_key=True,
            allow_fallback=True,
            disable_credential=False,
            cooldown_seconds=3.0,
            safe_message="Agent timed out waiting for AI model response.",
        )

    if isinstance(exc, LLMConfigurationError):
        raw_upper = redact_secrets(str(exc), secrets).upper()
        if "404" in raw_upper or "NOT_FOUND" in raw_upper or "MODEL" in raw_upper:
            return GeminiErrorInfo(
                category=GeminiErrorCategory.MODEL_NOT_FOUND,
                http_status=404,
                retryable_same_key=False,
                allow_fallback=False,
                disable_credential=False,
                cooldown_seconds=0.0,
                safe_message="Configured AI model is unavailable or not found.",
            )
        return GeminiErrorInfo(
            category=GeminiErrorCategory.CONFIGURATION_ERROR,
            http_status=None,
            retryable_same_key=False,
            allow_fallback=False,
            disable_credential=False,
            cooldown_seconds=0.0,
            safe_message="AI provider API key is not configured; automated analysis cannot run.",
        )

    raw_redacted = redact_secrets(str(exc), secrets)
    upper = raw_redacted.upper()
    status = _extract_http_status(exc, upper)

    if status == 404 or "NOT_FOUND" in upper or "NO LONGER AVAILABLE" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.MODEL_NOT_FOUND,
            http_status=404,
            retryable_same_key=False,
            allow_fallback=False,
            disable_credential=False,
            cooldown_seconds=0.0,
            safe_message="Configured AI model is unavailable or not found for this API key.",
        )

    if (
        status in (401, 403)
        or "API_KEY_INVALID" in upper
        or "PERMISSION_DENIED" in upper
        or "UNAUTHENTICATED" in upper
    ):
        return GeminiErrorInfo(
            category=GeminiErrorCategory.AUTH_ERROR,
            http_status=status or 401,
            retryable_same_key=False,
            allow_fallback=True,
            disable_credential=True,
            cooldown_seconds=0.0,
            safe_message="AI provider authentication or permission failed for the configured credential.",
        )

    if status == 429 or "RESOURCE_EXHAUSTED" in upper or "QUOTA" in upper or "RATE LIMIT" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.RATE_LIMIT,
            http_status=429,
            retryable_same_key=True,
            allow_fallback=True,
            disable_credential=False,
            cooldown_seconds=15.0,
            safe_message="AI provider quota or rate limit exceeded; retry shortly.",
        )

    if (
        status in (500, 502, 503, 504)
        or "UNAVAILABLE" in upper
        or "HIGH DEMAND" in upper
        or "INTERNAL" in upper
        or "BAD GATEWAY" in upper
        or "SERVICE UNAVAILABLE" in upper
    ):
        return GeminiErrorInfo(
            category=GeminiErrorCategory.TEMPORARY_SERVER_ERROR,
            http_status=status or 503,
            retryable_same_key=True,
            allow_fallback=True,
            disable_credential=False,
            cooldown_seconds=5.0,
            safe_message="AI service is temporarily unavailable; retry analysis shortly.",
        )

    if "TIMED OUT" in upper or "TIMEOUT" in upper or "DEADLINE_EXCEEDED" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.TIMEOUT,
            http_status=504,
            retryable_same_key=True,
            allow_fallback=True,
            disable_credential=False,
            cooldown_seconds=3.0,
            safe_message="Agent timed out waiting for AI model response.",
        )

    if (
        status == 400
        or "INVALID_ARGUMENT" in upper
        or "FAILED_PRECONDITION" in upper
        or "BAD REQUEST" in upper
    ):
        return GeminiErrorInfo(
            category=GeminiErrorCategory.INVALID_REQUEST,
            http_status=400,
            retryable_same_key=False,
            allow_fallback=False,
            disable_credential=False,
            cooldown_seconds=0.0,
            safe_message="AI request payload was rejected as invalid.",
        )

    if "SCHEMA VALIDATION" in upper or "VALIDATIONERROR" in upper or "EMPTY RESPONSE" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.INVALID_RESPONSE,
            http_status=None,
            retryable_same_key=False,
            allow_fallback=False,
            disable_credential=False,
            cooldown_seconds=0.0,
            safe_message="AI model returned an invalid structured response format.",
        )

    if "RUNTIME" in upper or "CONNECTION" in upper or "NETWORK" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.NETWORK_ERROR,
            http_status=None,
            retryable_same_key=True,
            allow_fallback=True,
            disable_credential=False,
            cooldown_seconds=5.0,
            safe_message="Unable to reach AI provider due to a network error.",
        )

    if "NOT CONFIGURED" in upper or "NO GEMINI API KEYS" in upper:
        return GeminiErrorInfo(
            category=GeminiErrorCategory.CONFIGURATION_ERROR,
            http_status=None,
            retryable_same_key=False,
            allow_fallback=False,
            disable_credential=False,
            cooldown_seconds=0.0,
            safe_message="AI provider API key is not configured; automated analysis cannot run.",
        )

    return GeminiErrorInfo(
        category=GeminiErrorCategory.UNKNOWN_ERROR,
        http_status=status,
        retryable_same_key=False,
        allow_fallback=False,
        disable_credential=False,
        cooldown_seconds=0.0,
        safe_message="AI evaluation failed due to an unexpected provider error.",
    )


def sanitize_llm_error(exc: Exception) -> str:
    """Map technical SDK/HTTP exceptions into safe, understandable user messages."""
    return classify_gemini_error(exc).safe_message
