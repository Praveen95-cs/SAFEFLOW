"""Comprehensive tests for centralized multi-key GeminiProviderManager & /health/provider."""

from __future__ import annotations

import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.agents.graph import run_multi_agent_analysis
from app.core.config import Settings, get_settings
from app.db.models import ConversationEvent
from app.llm.base import LLMInvocationError
from app.llm.errors import GeminiErrorCategory, redact_secrets
from app.llm.factory import get_gemini_provider_manager, reset_provider_manager_cache
from app.llm.manager import GeminiProviderManager
from app.schemas.agents import SpecialistAgentOutput
from app.schemas.common import DecisionCategory, EventType, SpeakerRole

SECRET_1 = "AQ.MockSecretKeyPrimary0000111122223333"
SECRET_2 = "AQ.MockSecretKeySecondary4444555566667777"
SECRET_3 = "AQ.MockSecretKeyTertiary888899990000aaaa"


class _FakeModels:
    def __init__(self, handler: Any) -> None:
        self._handler = handler
        self.calls: int = 0
        self._lock = threading.Lock()

    def generate_content(self, **kwargs: Any) -> Any:
        with self._lock:
            self.calls += 1
            call_num = self.calls
        return self._handler(call_num, kwargs)


def _fake_client(handler: Any) -> Any:
    return SimpleNamespace(models=_FakeModels(handler))


def _ok_output(summary: str) -> Any:
    return SimpleNamespace(
        parsed=SpecialistAgentOutput(findings=[], confidence=0.95, summary=summary)
    )


class _ManualClock:
    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial
        self._lock = threading.Lock()

    def __call__(self) -> float:
        with self._lock:
            return self.now

    def advance(self, seconds: float) -> None:
        with self._lock:
            self.now += seconds


def test_settings_parses_multi_key_config_without_exposing_secrets() -> None:
    cfg = Settings(
        _env_file=None,
        LLM_PROVIDER="gemini",
        GEMINI_API_KEY_1=SECRET_1,
        GEMINI_API_KEY_2=SECRET_2,
        GEMINI_API_KEYS=f"{SECRET_3}, {SECRET_1}",  # duplicate SECRET_1 must dedupe cleanly
        GEMINI_MODEL="gemini-3.5-flash",
        GEMINI_PROVIDER_MODE="round_robin",
    )
    keys = cfg.configured_gemini_keys
    assert [k_id for k_id, _ in keys] == ["key_1", "key_2", "key_3"]
    assert cfg.gemini_provider_mode == "ROUND_ROBIN"
    assert cfg.has_gemini_credentials is True


def test_primary_key_success_records_latency_and_metrics() -> None:
    clock = _ManualClock()

    def k1_ok(_call: int, _kw: Any) -> Any:
        clock.advance(0.025)
        return _ok_output("Primary succeeded")

    k2_client = _fake_client(lambda _c, _kw: _ok_output("Should not be called"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        model_name="gemini-3.5-flash",
        mode="PRIMARY_FALLBACK",
        clients_by_key_id={"key_1": _fake_client(k1_ok), "key_2": k2_client},
        clock=clock,
        sleeper=lambda _s: None,
    )

    res = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
    )
    assert res.summary == "Primary succeeded"
    assert k2_client.models.calls == 0

    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "operational"
    assert snap["active_key_id"] == "key_1"
    assert snap["request_count"] == 1
    assert snap["success_count"] == 1
    assert snap["failure_count"] == 0
    assert snap["fallback_count"] == 0
    assert snap["average_latency_ms"] >= 20.0
    assert snap["last_successful_request_at"] is not None
    assert snap["credentials"][0]["success_count"] == 1
    assert snap["credentials"][1]["request_count"] == 0


def test_primary_rate_limit_applies_backoff_jitter_and_fallback() -> None:
    clock = _ManualClock()
    sleep_calls: list[float] = []

    def k1_429(_call: int, _kw: Any) -> Any:
        raise RuntimeError(f"429 RESOURCE_EXHAUSTED quota exceeded using key={SECRET_1}")

    def k2_ok(_call: int, _kw: Any) -> Any:
        clock.advance(0.04)
        return _ok_output("Fallback k2 succeeded after 429")

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        mode="PRIMARY_FALLBACK",
        base_backoff_seconds=0.25,
        jitter_seconds=0.1,
        rate_limit_cooldown_seconds=15.0,
        clients_by_key_id={"key_1": _fake_client(k1_429), "key_2": _fake_client(k2_ok)},
        clock=clock,
        sleeper=lambda d: sleep_calls.append(d),
    )

    res = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
    )
    assert res.summary == "Fallback k2 succeeded after 429"
    assert len(sleep_calls) == 1 and 0.25 <= sleep_calls[0] <= 0.35

    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "degraded"
    assert snap["active_key_id"] == "key_2"
    assert snap["fallback_count"] == 1
    assert snap["last_error_category"] == GeminiErrorCategory.RATE_LIMIT.value
    assert snap["credentials"][0]["status"] == "cooldown"
    assert snap["credentials"][1]["fallback_used_count"] == 1


def test_primary_timeout_retries_bounded_and_falls_back() -> None:
    clock = _ManualClock()
    sleep_calls: list[float] = []

    def k1_timeout(_call: int, _kw: Any) -> Any:
        raise FuturesTimeoutError("simulated socket stall")

    def k2_ok(_call: int, _kw: Any) -> Any:
        clock.advance(0.02)
        return _ok_output("Fallback k2 succeeded after k1 timeout")

    k1_client = _fake_client(k1_timeout)
    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        mode="PRIMARY_FALLBACK",
        max_retries_per_key=1,
        base_backoff_seconds=0.05,
        jitter_seconds=0.0,
        clients_by_key_id={"key_1": k1_client, "key_2": _fake_client(k2_ok)},
        clock=clock,
        sleeper=lambda d: sleep_calls.append(d),
    )

    res = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
        timeout_seconds=10.0,
    )
    assert res.summary == "Fallback k2 succeeded after k1 timeout"
    assert k1_client.models.calls == 2  # initial + 1 bounded retry before fallback
    assert mgr.get_status_snapshot()["fallback_count"] == 1
    assert (
        mgr.get_status_snapshot()["credentials"][0]["last_error_category"]
        == GeminiErrorCategory.TIMEOUT.value
    )


@pytest.mark.parametrize("status_code", [500, 502, 503, 504])
def test_temporary_5xx_errors_retry_safely_and_fallback(status_code: int) -> None:
    clock = _ManualClock()

    def k1_5xx(_call: int, _kw: Any) -> Any:
        raise RuntimeError(f"HTTP {status_code} temporary backend error")

    k1_client = _fake_client(k1_5xx)
    k2_client = _fake_client(lambda _c, _kw: _ok_output(f"Recovered via k2 after {status_code}"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        max_retries_per_key=1,
        base_backoff_seconds=0.01,
        jitter_seconds=0.0,
        clients_by_key_id={"key_1": k1_client, "key_2": k2_client},
        clock=clock,
        sleeper=lambda _d: None,
    )
    out = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
    )
    assert str(status_code) in out.summary
    assert k1_client.models.calls == 2
    assert k2_client.models.calls == 1


def test_both_keys_unavailable_fails_closed() -> None:
    clock = _ManualClock()

    def rate_limit_err(_call: int, _kw: Any) -> Any:
        raise RuntimeError("429 RESOURCE_EXHAUSTED")

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        max_retries_per_key=0,
        base_backoff_seconds=0.0,
        jitter_seconds=0.0,
        rate_limit_cooldown_seconds=20.0,
        clients_by_key_id={
            "key_1": _fake_client(rate_limit_err),
            "key_2": _fake_client(rate_limit_err),
        },
        clock=clock,
        sleeper=lambda _d: None,
    )

    with pytest.raises(LLMInvocationError):
        mgr.generate_structured(
            system_prompt="sys",
            user_prompt="usr",
            response_model=SpecialistAgentOutput,
        )

    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "unavailable"
    assert snap["failure_count"] == 1
    assert snap["success_count"] == 0

    # Immediate follow-up while both keys remain in active cooldown rejects immediately
    with pytest.raises(LLMInvocationError):
        mgr.generate_structured(
            system_prompt="sys",
            user_prompt="usr",
            response_model=SpecialistAgentOutput,
        )
    assert mgr.get_status_snapshot()["failure_count"] == 2


def test_invalid_model_404_does_not_retry_or_fallback_across_keys() -> None:
    k1_client = _fake_client(
        lambda _c, _kw: (_ for _ in ()).throw(
            RuntimeError("404 NOT_FOUND: models/bad-model is not found")
        )
    )
    k2_client = _fake_client(lambda _c, _kw: _ok_output("Should not be called"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        model_name="bad-model",
        max_retries_per_key=2,
        clients_by_key_id={"key_1": k1_client, "key_2": k2_client},
        sleeper=lambda _d: None,
    )

    with pytest.raises(LLMInvocationError):
        mgr.generate_structured(
            system_prompt="sys",
            user_prompt="usr",
            response_model=SpecialistAgentOutput,
        )

    assert k1_client.models.calls == 1
    assert k2_client.models.calls == 0  # Configuration 404 must not churn other keys
    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "unavailable"
    assert snap["fallback_count"] == 0
    assert snap["last_error_category"] == GeminiErrorCategory.MODEL_NOT_FOUND.value


def test_invalid_api_key_401_or_403_disables_credential_and_uses_backup() -> None:
    k1_client = _fake_client(
        lambda _c, _kw: (_ for _ in ()).throw(
            RuntimeError(f"401 UNAUTHENTICATED: API_KEY_INVALID ({SECRET_1})")
        )
    )
    k2_client = _fake_client(lambda _c, _kw: _ok_output("Backup key_2 valid"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        mode="PRIMARY_FALLBACK",
        clients_by_key_id={"key_1": k1_client, "key_2": k2_client},
        sleeper=lambda _d: None,
    )

    out1 = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
    )
    out2 = mgr.generate_structured(
        system_prompt="sys",
        user_prompt="usr",
        response_model=SpecialistAgentOutput,
    )
    assert out1.summary == "Backup key_2 valid"
    assert out2.summary == "Backup key_2 valid"
    assert k1_client.models.calls == 1  # Permanently marked unavailable after 401 -> not called again!
    assert k2_client.models.calls == 2

    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "degraded"
    assert snap["credentials"][0]["status"] == "unavailable"
    assert snap["credentials"][0]["last_error_category"] == GeminiErrorCategory.AUTH_ERROR.value


def test_invalid_request_400_is_non_retryable() -> None:
    k1_client = _fake_client(
        lambda _c, _kw: (_ for _ in ()).throw(
            RuntimeError("400 INVALID_ARGUMENT: response schema depth exceeded")
        )
    )
    k2_client = _fake_client(lambda _c, _kw: _ok_output("Should not run"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        max_retries_per_key=2,
        clients_by_key_id={"key_1": k1_client, "key_2": k2_client},
        sleeper=lambda _d: None,
    )

    with pytest.raises(LLMInvocationError):
        mgr.generate_structured(
            system_prompt="sys",
            user_prompt="usr",
            response_model=SpecialistAgentOutput,
        )

    assert k1_client.models.calls == 1
    assert k2_client.models.calls == 0
    assert (
        mgr.get_status_snapshot()["last_error_category"]
        == GeminiErrorCategory.INVALID_REQUEST.value
    )


def test_graceful_recovery_after_cooldown_expires() -> None:
    clock = _ManualClock(initial=1000.0)
    k1_should_fail = {"value": True}

    def k1_handler(_call: int, _kw: Any) -> Any:
        if k1_should_fail["value"]:
            raise RuntimeError("429 RESOURCE_EXHAUSTED")
        clock.advance(0.01)
        return _ok_output("Primary recovered")

    k2_client = _fake_client(lambda _c, _kw: _ok_output("Secondary served during cooldown"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        mode="PRIMARY_FALLBACK",
        base_backoff_seconds=0.0,
        jitter_seconds=0.0,
        rate_limit_cooldown_seconds=10.0,
        clients_by_key_id={"key_1": _fake_client(k1_handler), "key_2": k2_client},
        clock=clock,
        sleeper=lambda _d: None,
    )

    # First call: k1 hits 429, enters cooldown, falls back to k2
    r1 = mgr.generate_structured(
        system_prompt="sys", user_prompt="usr", response_model=SpecialistAgentOutput
    )
    assert r1.summary == "Secondary served during cooldown"
    assert mgr.get_status_snapshot()["provider_status"] == "degraded"

    # Second call during cooldown: routes cleanly straight to k2 without hitting k1
    r2 = mgr.generate_structured(
        system_prompt="sys", user_prompt="usr", response_model=SpecialistAgentOutput
    )
    assert r2.summary == "Secondary served during cooldown"
    assert k2_client.models.calls == 2

    # Advance clock past cooldown & restore k1 -> graceful recovery back to PRIMARY key_1
    k1_should_fail["value"] = False
    clock.advance(11.0)
    r3 = mgr.generate_structured(
        system_prompt="sys", user_prompt="usr", response_model=SpecialistAgentOutput
    )
    assert r3.summary == "Primary recovered"
    snap = mgr.get_status_snapshot()
    assert snap["provider_status"] == "operational"
    assert snap["active_key_id"] == "key_1"
    assert snap["credentials"][0]["status"] == "healthy"


def test_round_robin_routing_and_concurrent_requests() -> None:
    clock = _ManualClock()
    k1_client = _fake_client(lambda _c, _kw: _ok_output("from k1"))
    k2_client = _fake_client(lambda _c, _kw: _ok_output("from k2"))

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        mode="ROUND_ROBIN",
        clients_by_key_id={"key_1": k1_client, "key_2": k2_client},
        clock=clock,
        sleeper=lambda _d: None,
    )

    def _run_one(_idx: int) -> str:
        return mgr.generate_structured(
            system_prompt="sys",
            user_prompt="usr",
            response_model=SpecialistAgentOutput,
        ).summary

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_run_one, range(10)))

    assert len(results) == 10
    assert k1_client.models.calls == 5
    assert k2_client.models.calls == 5
    snap = mgr.get_status_snapshot()
    assert snap["request_count"] == 10
    assert snap["success_count"] == 10
    assert snap["failure_count"] == 0


def test_no_secret_leakage_in_logs_exceptions_or_health_endpoint(
    client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO)
    reset_provider_manager_cache()

    def k1_err(_call: int, _kw: Any) -> Any:
        raise RuntimeError(f"401 invalid credential key={SECRET_1} endpoint")

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        clients_by_key_id={
            "key_1": _fake_client(k1_err),
            "key_2": _fake_client(lambda _c, _kw: _ok_output("k2 ok")),
        },
        sleeper=lambda _d: None,
    )
    mgr.generate_structured(
        system_prompt="sys", user_prompt="usr", response_model=SpecialistAgentOutput
    )

    assert SECRET_1 not in caplog.text
    assert SECRET_2 not in caplog.text
    assert SECRET_1 not in repr(mgr)
    assert SECRET_2 not in repr(mgr)

    snap_json = json.dumps(mgr.get_status_snapshot(), default=str)
    assert SECRET_1 not in snap_json
    assert SECRET_2 not in snap_json
    assert "[REDACTED]" in redact_secrets(f"Bearer key={SECRET_1} {SECRET_2}", [SECRET_1, SECRET_2])

    # Verify GET /health/provider endpoint never exposes secrets
    test_settings = Settings(
        _env_file=None,
        LLM_PROVIDER="gemini",
        GEMINI_API_KEY_1=SECRET_1,
        GEMINI_API_KEY_2=SECRET_2,
        GEMINI_PROVIDER_MODE="PRIMARY_FALLBACK",
    )
    client.app.dependency_overrides[get_settings] = lambda: test_settings  # type: ignore[attr-defined]
    try:
        resp = client.get("/health/provider")
        assert resp.status_code == 200
        body = resp.json()
        serialized = json.dumps(body)
        assert SECRET_1 not in serialized
        assert SECRET_2 not in serialized
        assert body["configured_key_count"] == 2
        assert body["routing_mode"] == "PRIMARY_FALLBACK"
        assert [c["key_id"] for c in body["credentials"]] == ["key_1", "key_2"]
    finally:
        client.app.dependency_overrides.pop(get_settings, None)  # type: ignore[attr-defined]
        get_gemini_provider_manager(test_settings)


def test_five_agents_use_provider_manager_and_fail_closed_when_all_keys_fail() -> None:
    def all_fail(_call: int, _kw: Any) -> Any:
        raise RuntimeError("503 Service Unavailable")

    mgr = GeminiProviderManager(
        api_keys=[("key_1", SECRET_1), ("key_2", SECRET_2)],
        max_retries_per_key=0,
        base_backoff_seconds=0.0,
        jitter_seconds=0.0,
        transient_cooldown_seconds=0.0,
        clients_by_key_id={"key_1": _fake_client(all_fail), "key_2": _fake_client(all_fail)},
        sleeper=lambda _d: None,
    )

    events = [
        ConversationEvent(
            id="ev-1",
            call_id="c-1",
            idempotency_key="ik-1",
            seq=1,
            speaker=SpeakerRole.USER,
            event_type=EventType.UTTERANCE,
            transcript_text="Can you check my account balance?",
            payload_json={},
        )
    ]

    state = run_multi_agent_analysis(
        call_id="c-1",
        events=events,
        llm_provider=mgr,
        policy_version="1.0.0",
    )

    inv_output = state["invariant_output"]
    assert inv_output.final_decision == DecisionCategory.REVIEW
    assert inv_output.final_decision != DecisionCategory.SAFE
    assert state["evaluation_status"] == "failed"
    assert len(state["agent_traces"]) == 5
    assert all(trace.status == "failed" for trace in state["agent_traces"])
