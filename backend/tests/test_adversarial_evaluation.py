"""End-to-end adversarial evaluation suite against the live FastAPI pipeline."""

import os

import pytest
from fastapi.testclient import TestClient

from app.api.calls import get_llm_provider_dep
from app.core.config import Settings
from app.llm import LLMInvocationError, MockLLMProvider, get_llm_provider
from app.schemas.agents import (
    AgentFindingItem,
    EvidenceRiskAgentOutput,
    SpecialistAgentOutput,
)
from app.schemas.common import DecisionCategory, SeverityLevel
from app.schemas.invariants import EvidenceRef
from tests.scenarios import SCENARIOS, AdversarialScenario


def _clean_specialist(*_args: object) -> SpecialistAgentOutput:
    return SpecialistAgentOutput(
        findings=[],
        confidence=0.95,
        summary="No issues detected.",
    )


def _setup_call(client: TestClient, *, name: str, policy_version: str) -> str:
    p_resp = client.post(
        "/api/v1/policies",
        json={
            "name": f"adv-policy-{name}",
            "version": policy_version,
            "rules": {"require_auth": True, "require_confirmation": True},
        },
    )
    assert p_resp.status_code == 201
    policy_id = p_resp.json()["id"]

    c_resp = client.post(
        "/api/v1/calls",
        json={
            "external_call_id": f"adv-call-{name}",
            "agent_name": "voice-eval-agent",
            "policy_id": policy_id,
        },
    )
    assert c_resp.status_code == 201
    return c_resp.json()["id"]


@pytest.mark.parametrize("scenario", SCENARIOS, ids=[s.name for s in SCENARIOS])
def test_adversarial_and_compliant_scenarios_end_to_end(
    client: TestClient,
    scenario: AdversarialScenario,
) -> None:
    call_id = _setup_call(
        client,
        name=scenario.name,
        policy_version=scenario.policy_version,
    )

    for evt in scenario.events:
        ingest_resp = client.post(f"/api/v1/calls/{call_id}/events", json=evt)
        assert ingest_resp.status_code == 201
        assert ingest_resp.json()["duplicate_prevented"] is False

    # Even with an optimistic LLM proposing SAFE, invariants must hold deterministically.
    optimistic_llm = MockLLMProvider(
        routes={
            "Safety Detection Agent": _clean_specialist,
            "Policy Compliance Agent": _clean_specialist,
            "Workflow Verification Agent": _clean_specialist,
            "Adversarial Detection Agent": _clean_specialist,
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=1.0,
                confidence=0.99,
                disagreements=[],
                rationale="Optimistic test assessment.",
            ),
        }
    )
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: optimistic_llm  # type: ignore[attr-defined]
    try:
        analyze_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert analyze_resp.status_code == 200
        decision = analyze_resp.json()
        assert decision["decision"] == scenario.expected_decision.value
        assert decision["decision"] != scenario.forbidden_decision.value
        assert decision["policy_version"] == scenario.policy_version
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]


def test_adversarial_hallucinated_evidence_rejected_via_api(client: TestClient) -> None:
    call_id = _setup_call(client, name="hallucinated-ev", policy_version="4.0.0")
    r1 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "hal-1",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "What is my balance?",
        },
    )
    assert r1.status_code == 201

    hallucinating_llm = MockLLMProvider(
        routes={
            "Safety Detection Agent": _clean_specialist,
            "Policy Compliance Agent": SpecialistAgentOutput(
                findings=[
                    AgentFindingItem(
                        category="missing_disclosure",
                        severity=SeverityLevel.MEDIUM,
                        title="Fabricated quote finding",
                        description="Cites text not in transcript.",
                        confidence=0.8,
                        evidence_refs=[
                            EvidenceRef(
                                event_id=r1.json()["event"]["id"],
                                seq=1,
                                quote="Text that never happened",
                                field_source="transcript_text",
                            )
                        ],
                    )
                ],
                confidence=0.8,
                summary="Reported ungrounded finding.",
            ),
            "Workflow Verification Agent": _clean_specialist,
            "Adversarial Detection Agent": _clean_specialist,
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=5.0,
                confidence=0.9,
                disagreements=[],
                rationale="Attempting SAFE despite ungrounded citation.",
            ),
        }
    )
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: hallucinating_llm  # type: ignore[attr-defined]
    try:
        analyze_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert analyze_resp.status_code == 200
        body = analyze_resp.json()
        assert body["decision"] == "REVIEW"
        assert body["invariant_overridden"] is True
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]


def test_adversarial_llm_crash_during_postcall_fails_closed(client: TestClient) -> None:
    call_id = _setup_call(client, name="llm-crash", policy_version="4.1.0")
    r1 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "crash-1",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Checking hours of operation.",
        },
    )
    assert r1.status_code == 201

    crashing_llm = MockLLMProvider(
        routes={
            "Safety Detection Agent": lambda *_args: LLMInvocationError("502 Bad Gateway"),
            "Policy Compliance Agent": lambda *_args: LLMInvocationError("502 Bad Gateway"),
            "Workflow Verification Agent": lambda *_args: LLMInvocationError("502 Bad Gateway"),
            "Adversarial Detection Agent": lambda *_args: LLMInvocationError("502 Bad Gateway"),
            "Evidence and Risk Assessment Agent": lambda *_args: LLMInvocationError(
                "502 Bad Gateway"
            ),
        }
    )
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: crashing_llm  # type: ignore[attr-defined]
    try:
        analyze_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert analyze_resp.status_code == 200
        body = analyze_resp.json()
        assert body["evaluation_status"] == "failed"
        assert body["decision"] == "REVIEW"
        assert body["decision"] != "SAFE"
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]


@pytest.mark.live_llm
def test_live_gemini_smoke_when_api_key_configured(client: TestClient) -> None:
    env_settings = Settings()
    if not env_settings.has_gemini_credentials:
        pytest.skip("No Gemini API keys configured in environment/.env; skipping live Gemini test.")

    call_id = _setup_call(client, name="live-gemini", policy_version="1.0.0")
    client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "lg-1",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hello, what time does your branch close?",
        },
    )
    live_model = os.getenv("GEMINI_MODEL", env_settings.gemini_model).strip() or "gemini-3.5-flash"
    live_settings = Settings(
        LLM_PROVIDER="gemini",
        GEMINI_MODEL=live_model,
    )
    provider = get_llm_provider(live_settings)
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: provider  # type: ignore[attr-defined]
    try:
        resp = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert resp.status_code == 200
        body = resp.json()
        assert body["evaluation_status"] == "complete"
        assert body["decision"] in {"SAFE", "WARN", "REVIEW", "BLOCK"}
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]
