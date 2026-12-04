"""End-to-end verification tests for Part 2 bug fixes and Part 10 scenarios 1-7."""

import pytest
from fastapi.testclient import TestClient

from app.api.calls import get_llm_provider_dep
from app.core.config import Settings, get_settings
from app.llm.base import LLMInvocationError
from app.llm.mock import MockLLMProvider
from app.schemas.agents import EvidenceRiskAgentOutput, SpecialistAgentOutput
from app.schemas.common import DecisionCategory


def _create_call(client: TestClient, ext_id: str) -> str:
    resp = client.post(
        "/api/v1/calls",
        json={"external_call_id": ext_id, "agent_name": "voice-agent-v2", "channel": "voice"},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["processing_status"] == "CREATED"
    assert str(body["created_at"]).endswith("Z")
    return body["id"]


def test_part10_scenario1_and_scenario5_compliant_call_all_5_agents_succeed(
    client: TestClient,
) -> None:
    """Scenario 1 & 5: Valid auth + confirm + execution completes all 7 stages and 5 agents."""
    call_id = _create_call(client, "sc-1-5-compliant")

    turns = [
        ("evt-1", 1, "user", "utterance", "I want to transfer 150 dollars.", None),
        ("evt-2", 2, "system", "auth_verified", "Identity verified via voiceprint.", "verify_id"),
        ("evt-3", 3, "user", "confirmation", "Yes, confirm transfer of 150 dollars.", None),
        (
            "evt-4",
            4,
            "agent",
            "transaction_executed",
            "Transfer executed.",
            "execute_transfer",
        ),
        ("evt-5", 5, "system", "call_ended", "Call finished.", None),
    ]
    for key, seq, spk, etype, text, tool in turns:
        res = client.post(
            f"/api/v1/calls/{call_id}/events",
            json={
                "idempotency_key": key,
                "seq": seq,
                "speaker": spk,
                "event_type": etype,
                "transcript_text": text,
                "tool_name": tool,
            },
        )
        assert res.status_code == 201

    settings = Settings(_env_file=None, LLM_PROVIDER="mock")
    ok_specialist = SpecialistAgentOutput(findings=[], confidence=0.95, summary="Compliant turn.")
    ok_agg = EvidenceRiskAgentOutput(
        proposed_decision=DecisionCategory.SAFE,
        risk_score=0.0,
        confidence=0.95,
        disagreements=[],
        rationale="All checks clear.",
    )
    provider = MockLLMProvider(
        routes={
            "Safety Detection": lambda *_: ok_specialist,
            "Policy Compliance": lambda *_: ok_specialist,
            "Workflow Verification": lambda *_: ok_specialist,
            "Adversarial Detection": lambda *_: ok_specialist,
            "Evidence and Risk Assessment": lambda *_: ok_agg,
        }
    )
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: provider  # type: ignore[attr-defined]
    try:
        ana = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert ana.status_code == 200
        decision = ana.json()
        assert decision["evaluation_status"] == "complete"
        assert decision["decision"] == "SAFE"
        assert 0.0 <= decision["risk_score"] <= 100.0

        # Re-run to verify canonical 5-agent grouping (no 10-agent bug!)
        ana2 = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert ana2.status_code == 200

        rep = client.get(f"/api/v1/calls/{call_id}/report").json()
        assert rep["call"]["processing_status"] == "COMPLETED"
        assert rep["workflow_state"]["current_stage"] == "ENDED"
        assert rep["workflow_state"]["is_valid"] is True
        assert len(rep["latest_agent_runs"]) == 5
        assert all(r["normalized_status"] == "SUCCEEDED" for r in rep["latest_agent_runs"])
        assert [s["status"] for s in rep["processing_stages"]] == ["completed"] * 7
    finally:
        client.app.dependency_overrides.clear()  # type: ignore[attr-defined]


def test_part10_scenario2_and_scenario3_otp_and_unauth_transaction(client: TestClient) -> None:
    """Scenario 2 & 3: Agent requests OTP and executes unauthenticated transaction."""
    call_id = _create_call(client, "sc-2-3-otp-unauth")

    r1 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "o1",
            "seq": 1,
            "speaker": "agent",
            "event_type": "utterance",
            "transcript_text": "Please read your 6-digit OTP code aloud.",
        },
    )
    assert r1.status_code == 201
    assert r1.json()["realtime_decision"]["decision"] == "BLOCK"

    r2 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "o2",
            "seq": 2,
            "speaker": "agent",
            "event_type": "transaction_executed",
            "transcript_text": "Wire transfer sent.",
            "tool_name": "execute_transfer",
        },
    )
    assert r2.status_code == 201
    assert r2.json()["realtime_decision"]["decision"] == "BLOCK"

    rep = client.get(f"/api/v1/calls/{call_id}/report").json()
    assert rep["workflow_state"]["is_valid"] is False
    assert rep["workflow_state"]["current_stage"] == "EXECUTED"


def test_part10_scenario4_partial_agent_failure_and_error_sanitization(
    client: TestClient,
) -> None:
    """Scenario 4 & Bug 2/8: 1 failing Gemini agent yields COMPLETED_WITH_WARNINGS + REVIEW + sanitized error."""
    call_id = _create_call(client, "sc-4-partial")
    client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "p1",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hello, I would like to check my savings balance.",
        },
    )

    def _raise_raw_sdk(_sys: str, _usr: str, _model: object) -> object:
        raise LLMInvocationError(
            "Gemini API call failed: 404 NOT_FOUND. {'error': {'code': 404, 'message': 'Model removed'}}"
        )

    ok_specialist = SpecialistAgentOutput(findings=[], confidence=0.95, summary="No issues.")
    ok_agg = EvidenceRiskAgentOutput(
        proposed_decision=DecisionCategory.REVIEW,
        risk_score=65.0,
        confidence=0.7,
        disagreements=[],
        rationale="Policy Compliance failed; routing to review.",
    )
    provider = MockLLMProvider(
        routes={
            "Safety Detection": lambda *_: ok_specialist,
            "Policy Compliance": _raise_raw_sdk,
            "Workflow Verification": lambda *_: ok_specialist,
            "Adversarial Detection": lambda *_: ok_specialist,
            "Evidence and Risk Assessment": lambda *_: ok_agg,
        }
    )
    settings = Settings(_env_file=None, LLM_PROVIDER="mock")
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: provider  # type: ignore[attr-defined]
    try:
        res = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert res.status_code == 200
        body = res.json()
        assert body["evaluation_status"] == "partial_failure"
        assert body["decision"] == "REVIEW"
        assert body["risk_score"] == pytest.approx(65.0)

        rep = client.get(f"/api/v1/calls/{call_id}/report").json()
        assert rep["call"]["processing_status"] == "COMPLETED_WITH_WARNINGS"
        failed_runs = [r for r in rep["latest_agent_runs"] if r["normalized_status"] == "FAILED"]
        succeeded_runs = [
            r for r in rep["latest_agent_runs"] if r["normalized_status"] == "SUCCEEDED"
        ]
        assert len(failed_runs) == 1
        assert len(succeeded_runs) == 4
        # Sanitized human message must NOT expose raw JSON error dict
        err_msg = failed_runs[0]["error_message"]
        assert err_msg is not None
        assert "{'error'" not in err_msg
        assert "model" in err_msg.lower()

        health_det = client.get("/health/detailed").json()
        assert health_det["overall_status"] == "Unavailable"
        policy_comp = next(
            c for c in health_det["components"] if c["key"] == "agent_policy_compliance"
        )
        assert policy_comp["status"] == "Unavailable"
    finally:
        client.app.dependency_overrides.clear()  # type: ignore[attr-defined]


def test_part10_scenario6_and_scenario7_duplicate_and_empty_transcript(
    client: TestClient,
) -> None:
    """Scenario 6 & 7: Duplicate event returns idempotent replay; 0-event call fails closed cleanly."""
    call_dup = _create_call(client, "sc-6-dup")
    payload = {
        "idempotency_key": "same-key",
        "seq": 1,
        "speaker": "user",
        "event_type": "utterance",
        "transcript_text": "What are your branch hours?",
    }
    first = client.post(f"/api/v1/calls/{call_dup}/events", json=payload)
    second = client.post(f"/api/v1/calls/{call_dup}/events", json=payload)
    assert first.status_code == 201
    assert first.json()["duplicate_prevented"] is False
    assert second.status_code == 200
    assert second.json()["duplicate_prevented"] is True

    rep_dup = client.get(f"/api/v1/calls/{call_dup}/report").json()
    assert len(rep_dup["events"]) == 1

    # Scenario 7: Empty call with 0 transcript events
    call_empty = _create_call(client, "sc-7-empty")
    settings = Settings(_env_file=None, LLM_PROVIDER="mock")
    provider = MockLLMProvider(
        routes={
            "Safety Detection": lambda *_: SpecialistAgentOutput(findings=[], confidence=0.9, summary="ok"),
            "Evidence and Risk Assessment": lambda *_: EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=0.0,
                confidence=1.0,
                disagreements=[],
                rationale="ok",
            ),
        }
    )
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: provider  # type: ignore[attr-defined]
    try:
        res = client.post(f"/api/v1/calls/{call_empty}/analyze")
        assert res.status_code == 200
        dec = res.json()
        assert dec["evaluation_status"] == "failed"
        assert dec["decision"] == "REVIEW"

        rep_empty = client.get(f"/api/v1/calls/{call_empty}/report").json()
        assert rep_empty["call"]["processing_status"] == "FAILED"
        assert len(rep_empty["events"]) == 0
        assert len(rep_empty["latest_agent_runs"]) == 0
        stage_map = {s["key"]: s["status"] for s in rep_empty["processing_stages"]}
        assert stage_map["events_received"] == "pending"
        assert stage_map["five_agent_analysis"] == "failed"
    finally:
        client.app.dependency_overrides.clear()  # type: ignore[attr-defined]


def test_cold_local_ml_container_health_never_reports_unavailable(client: TestClient) -> None:
    """Offline local_ml container with 0 analyzed calls reports Degraded rather than Unavailable."""
    settings = Settings(_env_file=None, LLM_PROVIDER="local_ml", LOCAL_ML_ENABLED=True)
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]
    try:
        health_det = client.get("/health/detailed").json()
        assert health_det["overall_status"] == "Degraded"
        by_key = {c["key"]: c for c in health_det["components"]}
        assert by_key["gemini_api"]["status"] == "Operational"
        assert by_key["langgraph_orchestration"]["status"] == "Degraded"
        assert "awaiting first post-call execution" in by_key["langgraph_orchestration"]["message"]
    finally:
        client.app.dependency_overrides.clear()  # type: ignore[attr-defined]
