"""Centralized multi-key Gemini provider manager with routing, backoff, fallback, and telemetry."""

from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal, TypeVar

from pydantic import BaseModel

from app.db.base import utc_now
from app.llm.base import (
    LLMConfigurationError,
    LLMInvocationError,
    LLMTimeoutError,
)
from app.llm.errors import (
    GeminiErrorCategory,
    GeminiErrorInfo,
    classify_gemini_error,
    redact_secrets,
)
from app.llm.gemini import GeminiProvider

logger = logging.getLogger(__name__)
TModel = TypeVar("TModel", bound=BaseModel)

ProviderRoutingMode = Literal["PRIMARY_FALLBACK", "ROUND_ROBIN"]


@dataclass
class CredentialSlot:
    """Mutable runtime health and telemetry state for one Gemini API credential."""

    key_id: str
    label: str
    provider: GeminiProvider
    _secret: str = field(repr=False)
    status: Literal["healthy", "cooldown", "unavailable"] = "healthy"
    auth_failed: bool = False
    cooldown_until_mono: float | None = None
    cooldown_until_utc: datetime | None = None
    request_count: int = 0
    success_count: int = 0
    failure_count: int = 0
    fallback_used_count: int = 0
    total_latency_ms: float = 0.0
    consecutive_failures: int = 0
    last_success_at: datetime | None = None
    last_error_at: datetime | None = None
    last_error_category: GeminiErrorCategory | None = None
    last_error_message: str | None = None

    def average_latency_ms(self) -> float | None:
        if self.success_count <= 0:
            return None
        return round(self.total_latency_ms / self.success_count, 2)


class GeminiProviderManager:
    """Thread-safe multi-key Gemini LLMProvider managing routing, retries, fallback, and health."""

    def __init__(
        self,
        *,
        api_keys: Sequence[tuple[str, str]],
        model_name: str = "gemini-3.5-flash",
        mode: ProviderRoutingMode = "PRIMARY_FALLBACK",
        temperature: float = 0.0,
        default_timeout_seconds: float = 20.0,
        max_retries_per_key: int = 1,
        base_backoff_seconds: float = 0.35,
        jitter_seconds: float = 0.25,
        rate_limit_cooldown_seconds: float = 15.0,
        transient_cooldown_seconds: float = 5.0,
        timeout_cooldown_seconds: float = 3.0,
        clients_by_key_id: Mapping[str, Any] | None = None,
        clock: Callable[[], float] | None = None,
        sleeper: Callable[[float], None] | None = None,
    ) -> None:
        self.model_name = model_name
        self.mode: ProviderRoutingMode = mode
        self._temperature = temperature
        self._default_timeout_seconds = default_timeout_seconds
        self._max_retries_per_key = max(0, max_retries_per_key)
        self._base_backoff_seconds = max(0.0, base_backoff_seconds)
        self._jitter_seconds = max(0.0, jitter_seconds)
        self._cooldown_by_category: dict[GeminiErrorCategory, float] = {
            GeminiErrorCategory.RATE_LIMIT: max(0.0, rate_limit_cooldown_seconds),
            GeminiErrorCategory.TEMPORARY_SERVER_ERROR: max(0.0, transient_cooldown_seconds),
            GeminiErrorCategory.TIMEOUT: max(0.0, timeout_cooldown_seconds),
            GeminiErrorCategory.NETWORK_ERROR: max(0.0, transient_cooldown_seconds),
        }
        self._clock = clock or time.monotonic
        self._sleep = sleeper or time.sleep
        self._lock = threading.RLock()

        self._secrets: list[str] = []
        self._credentials: list[CredentialSlot] = []
        client_map = dict(clients_by_key_id or {})

        for idx, (key_id, secret) in enumerate(api_keys):
            clean_secret = secret.strip()
            if not clean_secret and key_id not in client_map:
                continue
            self._secrets.append(clean_secret)
            role_prefix = "Primary Key" if idx == 0 else f"Fallback Key #{idx}"
            injected_client = client_map.get(key_id)
            provider = GeminiProvider(
                api_key=clean_secret or f"mock-{key_id}",
                model_name=model_name,
                temperature=temperature,
                default_timeout_seconds=default_timeout_seconds,
                client=injected_client,
            )
            self._credentials.append(
                CredentialSlot(
                    key_id=key_id,
                    label=f"{role_prefix} ({key_id})",
                    provider=provider,
                    _secret=clean_secret,
                )
            )

        self._rr_cursor: int = 0
        self._active_key_id: str | None = (
            self._credentials[0].key_id if self._credentials else None
        )
        self._request_count: int = 0
        self._success_count: int = 0
        self._failure_count: int = 0
        self._fallback_count: int = 0
        self._total_latency_ms: float = 0.0
        self._last_successful_request_at: datetime | None = None
        self._last_error_at: datetime | None = None
        self._last_error_category: GeminiErrorCategory | None = None
        self._last_error_message: str | None = None
        self._invalid_model_detected: bool = False

    def __repr__(self) -> str:
        return (
            f"GeminiProviderManager(model={self.model_name!r}, mode={self.mode!r}, "
            f"keys={[c.key_id for c in self._credentials]!r})"
        )

    def _refresh_cooldowns_locked(self, now_mono: float) -> None:
        for slot in self._credentials:
            if slot.auth_failed:
                slot.status = "unavailable"
                continue
            if (
                slot.status == "cooldown"
                and slot.cooldown_until_mono is not None
                and now_mono >= slot.cooldown_until_mono
            ):
                slot.status = "healthy"
                slot.cooldown_until_mono = None
                slot.cooldown_until_utc = None
                slot.consecutive_failures = 0
                logger.info(
                    "Gemini credential %s recovered after cooldown window.",
                    slot.key_id,
                )

    def _select_candidates_locked(self) -> list[CredentialSlot]:
        now_mono = self._clock()
        self._refresh_cooldowns_locked(now_mono)

        non_auth_failed = [s for s in self._credentials if not s.auth_failed]
        if not non_auth_failed:
            return []

        eligible = [s for s in non_auth_failed if s.status != "cooldown"]
        if not eligible:
            return []

        if self.mode == "ROUND_ROBIN":
            start = self._rr_cursor % len(eligible)
            self._rr_cursor += 1
            return eligible[start:] + eligible[:start]

        return list(eligible)

    def _compute_backoff(self, attempt: int, remaining_seconds: float) -> float:
        if self._base_backoff_seconds <= 0.0 and self._jitter_seconds <= 0.0:
            return 0.0
        exp = self._base_backoff_seconds * (2**attempt)
        jitter = random.uniform(0.0, self._jitter_seconds)
        cap = max(0.0, remaining_seconds * 0.35)
        return min(exp + jitter, cap)

    def _record_slot_failure_locked(
        self,
        slot: CredentialSlot,
        info: GeminiErrorInfo,
        redacted_msg: str,
    ) -> None:
        now_utc = utc_now()
        now_mono = self._clock()
        slot.failure_count += 1
        slot.consecutive_failures += 1
        slot.last_error_at = now_utc
        slot.last_error_category = info.category
        slot.last_error_message = info.safe_message

        if info.disable_credential:
            slot.auth_failed = True
            slot.status = "unavailable"
            slot.cooldown_until_mono = None
            slot.cooldown_until_utc = None
        elif info.category in self._cooldown_by_category:
            cd = self._cooldown_by_category[info.category]
            if cd > 0.0:
                slot.status = "cooldown"
                slot.cooldown_until_mono = now_mono + cd
                slot.cooldown_until_utc = now_utc + timedelta(seconds=cd)

        if info.category == GeminiErrorCategory.MODEL_NOT_FOUND:
            self._invalid_model_detected = True

        self._last_error_at = now_utc
        self._last_error_category = info.category
        self._last_error_message = info.safe_message

        logger.warning(
            "Gemini credential %s failed (category=%s, status=%s): %s",
            slot.key_id,
            info.category.value,
            info.http_status,
            redacted_msg,
        )

    def _record_slot_success_locked(
        self,
        slot: CredentialSlot,
        elapsed_ms: float,
        *,
        overall_latency_ms: float,
    ) -> None:
        now_utc = utc_now()
        slot.status = "healthy"
        slot.auth_failed = False
        slot.cooldown_until_mono = None
        slot.cooldown_until_utc = None
        slot.consecutive_failures = 0
        slot.success_count += 1
        slot.total_latency_ms += elapsed_ms
        slot.last_success_at = now_utc

        self._active_key_id = slot.key_id
        self._success_count += 1
        self._total_latency_ms += overall_latency_ms
        self._last_successful_request_at = now_utc
        self._invalid_model_detected = False

    def _compute_provider_status_locked(self) -> Literal["operational", "degraded", "unavailable"]:
        if not self._credentials or self._invalid_model_detected:
            return "unavailable"
        now_mono = self._clock()
        self._refresh_cooldowns_locked(now_mono)
        healthy_count = sum(1 for c in self._credentials if c.status == "healthy")
        if healthy_count == 0:
            return "unavailable"
        if healthy_count < len(self._credentials):
            return "degraded"
        return "operational"

    def _invoke_with_slot(
        self,
        slot: CredentialSlot,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float,
    ) -> TModel:
        with self._lock:
            slot.request_count += 1
            self._active_key_id = slot.key_id
        return slot.provider.invoke_once(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            response_model=response_model,
            timeout_seconds=timeout_seconds,
        )

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[TModel],
        timeout_seconds: float | None = None,
    ) -> TModel:
        """Route a structured-output call across configured Gemini keys with retry and fallback."""
        with self._lock:
            self._request_count += 1
            if not self._credentials:
                err = LLMConfigurationError(
                    "No Gemini API keys are configured. Configure GEMINI_API_KEY_1 / GEMINI_API_KEY_2."
                )
                self._failure_count += 1
                self._last_error_at = utc_now()
                self._last_error_category = GeminiErrorCategory.CONFIGURATION_ERROR
                self._last_error_message = classify_gemini_error(err).safe_message
                raise err

            candidates = self._select_candidates_locked()
            if not candidates:
                all_auth_failed = all(c.auth_failed for c in self._credentials)
                if all_auth_failed:
                    category = GeminiErrorCategory.AUTH_ERROR
                    msg = (
                        "All configured Gemini API credentials are unavailable due to "
                        "authentication errors."
                    )
                elif self._last_error_category == GeminiErrorCategory.RATE_LIMIT:
                    category = GeminiErrorCategory.RATE_LIMIT
                    msg = (
                        "All configured Gemini API credentials reached their quota or rate "
                        "limit and are in cooldown; retry shortly."
                    )
                else:
                    category = self._last_error_category or GeminiErrorCategory.TEMPORARY_SERVER_ERROR
                    msg = (
                        self._last_error_message
                        or "All configured Gemini API credentials are temporarily in cooldown; retry shortly."
                    )
                self._failure_count += 1
                self._last_error_at = utc_now()
                self._last_error_category = category
                self._last_error_message = msg
                raise LLMInvocationError(msg)

        effective_timeout = timeout_seconds or self._default_timeout_seconds
        req_started = self._clock()
        deadline = req_started + effective_timeout
        last_exception: Exception | None = None
        last_info: GeminiErrorInfo | None = None
        previous_key_id: str | None = None

        for cand_idx, slot in enumerate(candidates):
            if cand_idx > 0:
                with self._lock:
                    self._fallback_count += 1
                    slot.fallback_used_count += 1
                logger.info(
                    "Falling back to Gemini credential %s after %s failed (%s).",
                    slot.key_id,
                    previous_key_id,
                    last_info.category.value if last_info else "ERROR",
                )

            previous_key_id = slot.key_id
            has_next_candidate = cand_idx + 1 < len(candidates)

            attempt = 0
            max_attempts_this_slot = 1 + self._max_retries_per_key
            remaining_candidates = len(candidates) - cand_idx
            while True:
                remaining = deadline - self._clock()
                if remaining <= 0.05:
                    timeout_exc = LLMTimeoutError(
                        f"Gemini request timed out after {effective_timeout:.1f}s."
                    )
                    timeout_info = classify_gemini_error(timeout_exc, secrets=self._secrets)
                    with self._lock:
                        self._record_slot_failure_locked(
                            slot, timeout_info, str(timeout_exc)
                        )
                    last_exception = timeout_exc
                    last_info = timeout_info
                    break

                # Reserve budget so a hang on the primary credential still allows bounded retry & fallback.
                attempts_left_here = max(1, max_attempts_this_slot - attempt)
                budget_divisor = attempts_left_here + max(0, remaining_candidates - 1)
                attempt_timeout = (
                    remaining if budget_divisor <= 1 else max(0.15, remaining / budget_divisor)
                )

                slot_started = self._clock()
                try:
                    result = self._invoke_with_slot(
                        slot,
                        system_prompt=system_prompt,
                        user_prompt=user_prompt,
                        response_model=response_model,
                        timeout_seconds=min(remaining, attempt_timeout),
                    )
                    now_mono = self._clock()
                    slot_ms = max(0.0, round((now_mono - slot_started) * 1000.0, 2))
                    overall_ms = max(0.0, round((now_mono - req_started) * 1000.0, 2))
                    with self._lock:
                        self._record_slot_success_locked(
                            slot, slot_ms, overall_latency_ms=overall_ms
                        )
                    return result
                except (
            LLMConfigurationError,
            LLMInvocationError,
            LLMTimeoutError,
            ValueError,
            RuntimeError,
            OSError,
        ) as exc:
                    redacted_exc_text = redact_secrets(str(exc), self._secrets)
                    info = classify_gemini_error(exc, secrets=self._secrets)
                    with self._lock:
                        self._record_slot_failure_locked(slot, info, redacted_exc_text)

                    last_exception = exc
                    last_info = info

                    # Non-retryable configuration / request errors stop immediately (no cross-key churn)
                    if not info.allow_fallback and not info.retryable_same_key:
                        with self._lock:
                            self._failure_count += 1
                        if isinstance(exc, (LLMConfigurationError, LLMInvocationError)):
                            raise
                        raise LLMInvocationError(info.safe_message) from exc

                    # Auth failure disables only this credential -> fail over immediately if another key exists
                    if info.disable_credential:
                        break

                    # For 429 rate limit: backoff with jitter, then prefer healthy fallback key if one exists
                    if info.category == GeminiErrorCategory.RATE_LIMIT:
                        delay = self._compute_backoff(attempt, deadline - self._clock())
                        if delay > 0.0:
                            self._sleep(delay)
                        if has_next_candidate:
                            break
                        if attempt < self._max_retries_per_key and (deadline - self._clock()) > 0.25:
                            attempt += 1
                            continue
                        break

                    # For 5xx / timeout / transient network errors: bounded same-key retry, then fallback
                    if info.retryable_same_key and attempt < self._max_retries_per_key:
                        delay = self._compute_backoff(attempt, deadline - self._clock())
                        if (deadline - self._clock()) - delay > 0.25:
                            if delay > 0.0:
                                self._sleep(delay)
                            attempt += 1
                            continue

                    break

        with self._lock:
            self._failure_count += 1

        if isinstance(last_exception, (LLMTimeoutError, LLMConfigurationError, LLMInvocationError)):
            raise last_exception
        raise LLMInvocationError(last_info.safe_message if last_info else "Gemini request failed.")

    def verify_credential(
        self,
        key_id: str,
        *,
        timeout_seconds: float = 10.0,
    ) -> dict[str, Any]:
        """Verify a single configured credential independently without leaking secrets."""
        with self._lock:
            slot = next((s for s in self._credentials if s.key_id == key_id), None)
        if slot is None:
            raise LLMConfigurationError(f"Credential '{key_id}' is not configured.")

        class _PingOutput(BaseModel):
            ok: bool

        t0 = self._clock()
        try:
            with self._lock:
                self._request_count += 1
            res = self._invoke_with_slot(
                slot,
                system_prompt='Return JSON {"ok": true}.',
                user_prompt="ping",
                response_model=_PingOutput,
                timeout_seconds=timeout_seconds,
            )
            elapsed_ms = max(0.0, round((self._clock() - t0) * 1000.0, 2))
            with self._lock:
                self._record_slot_success_locked(
                    slot, elapsed_ms, overall_latency_ms=elapsed_ms
                )
            return {
                "key_id": slot.key_id,
                "label": slot.label,
                "model": self.model_name,
                "success": bool(res.ok),
                "latency_ms": elapsed_ms,
                "status": "healthy",
                "error_category": None,
                "message": "Credential verified.",
            }
        except (
            LLMConfigurationError,
            LLMInvocationError,
            LLMTimeoutError,
            ValueError,
            RuntimeError,
            OSError,
        ) as exc:
            elapsed_ms = max(0.0, round((self._clock() - t0) * 1000.0, 2))
            redacted = redact_secrets(str(exc), self._secrets)
            info = classify_gemini_error(exc, secrets=self._secrets)
            with self._lock:
                self._failure_count += 1
                self._record_slot_failure_locked(slot, info, redacted)
            return {
                "key_id": slot.key_id,
                "label": slot.label,
                "model": self.model_name,
                "success": False,
                "latency_ms": elapsed_ms,
                "status": slot.status,
                "error_category": info.category.value,
                "message": info.safe_message,
            }

    def get_status_snapshot(self) -> dict[str, Any]:
        """Return safe, secret-free observability metrics for API responses and health checks."""
        with self._lock:
            provider_status = self._compute_provider_status_locked()
            avg_latency = (
                round(self._total_latency_ms / self._success_count, 2)
                if self._success_count > 0
                else None
            )
            credential_snapshots = [
                {
                    "key_id": c.key_id,
                    "label": c.label,
                    "status": c.status,
                    "request_count": c.request_count,
                    "success_count": c.success_count,
                    "failure_count": c.failure_count,
                    "fallback_used_count": c.fallback_used_count,
                    "average_latency_ms": c.average_latency_ms(),
                    "last_success_at": c.last_success_at,
                    "last_error_at": c.last_error_at,
                    "last_error_category": (
                        c.last_error_category.value if c.last_error_category else None
                    ),
                    "last_error_message": c.last_error_message,
                    "cooldown_until": c.cooldown_until_utc,
                }
                for c in self._credentials
            ]
            return {
                "provider": "gemini",
                "model_name": self.model_name,
                "routing_mode": self.mode,
                "provider_status": provider_status,
                "configured_key_count": len(self._credentials),
                "active_key_id": self._active_key_id,
                "request_count": self._request_count,
                "success_count": self._success_count,
                "failure_count": self._failure_count,
                "fallback_count": self._fallback_count,
                "average_latency_ms": avg_latency,
                "last_successful_request_at": self._last_successful_request_at,
                "last_error_at": self._last_error_at,
                "last_error_category": (
                    self._last_error_category.value if self._last_error_category else None
                ),
                "last_error_message": self._last_error_message,
                "credentials": credential_snapshots,
            }
