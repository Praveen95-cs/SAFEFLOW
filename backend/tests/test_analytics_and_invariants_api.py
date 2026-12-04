"""Tests for /api/v1/invariants, /api/v1/analytics/overview, latency, and transitions."""

from fastapi.testclient import TestClient

from app.api.calls import get_llm_provider_dep
from app.llm import MockLLMProvider
from app.schemas.agents import EvidenceRiskAgentOutput, SpecialistAgentOutput
from app.schemas.common import DecisionCategory


def _clean_specialist(*_args: object) -> SpecialistAgentOutput:
    return SpecialistAgentOutput(findings=[], confidence=0.95, summary="Clean.")


def test_invariants_registry_endpoint(client: TestClient) -> None:
    resp = client.get("/api/v1/invariants")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 8
    assert [item["id"] for item in items] == [f"INV-0{i}" for i in range(1, 9)]


def test_analytics_overview_real_empty_and_populated_metrics(client: TestClient) -> None:
    empty_resp = client.get("/api/v1/analytics/overview")
    assert empty_resp.status_code == 200
    empty = empty_resp.json()
    assert empty["total_calls"] == 0
    assert empty["avg_realtime_latency_ms"] is None
    assert empty["avg_postcall_latency_ms"] is None
    assert empty["violation_distribution"] == []

    # Create a call and ingest an auth-skipping transaction + post-call analysis
    c_resp = client.post(
        "/api/v1/calls",
        json={"external_call_id": "ana-call-1", "agent_name": "voice-agent-a"},
    )
    assert c_resp.status_code == 201
    call_id = c_resp.json()["id"]

    e_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "ana-1",
            "seq": 1,
            "speaker": "tool",
            "event_type": "transaction_executed",
            "tool_name": "transfer_funds",
            "payload": {"amount": 250},
        },
    )
    assert e_resp.status_code == 201
    assert e_resp.json()["realtime_decision"]["latency_ms"] >= 0.0

    mock_llm = MockLLMProvider(
        routes={
            "Safety Detection Agent": _clean_specialist,
            "Policy Compliance Agent": _clean_specialist,
            "Workflow Verification Agent": _clean_specialist,
            "Adversarial Detection Agent": _clean_specialist,
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=5.0,
                confidence=0.9,
                disagreements=["Safety agent found none while invariant engine flagged auth."],
                rationale="Test rationale.",
            ),
        }
    )
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: mock_llm  # type: ignore[attr-defined]
    try:
        an_resp = client.post(f"/api/v1/calls/{call_id}/analyze")
        assert an_resp.status_code == 200
        an_data = an_resp.json()
        assert an_data["latency_ms"] >= 0.0
        assert len(an_data["disagreements_json"]) >= 1
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]

    overview_resp = client.get("/api/v1/analytics/overview")
    assert overview_resp.status_code == 200
    ov = overview_resp.json()
    assert ov["total_calls"] == 1
    assert ov["analyzed_calls"] == 1
    assert ov["decision_counts"]["BLOCK"] == 1
    assert ov["critical_violations_count"] >= 1
    assert ov["avg_realtime_latency_ms"] is not None
    assert ov["avg_postcall_latency_ms"] is not None
    assert len(ov["agent_performance"]) == 5
    assert len(ov["violation_distribution"]) >= 1

    report_resp = client.get(f"/api/v1/calls/{call_id}/report")
    assert report_resp.status_code == 200
    report = report_resp.json()
    assert len(report["workflow_transitions"]) == 1
    assert report["workflow_transitions"][0]["compliant"] is False

    findings_resp = client.get("/api/v1/findings?severity=critical&verified=true")
    assert findings_resp.status_code == 200
    findings_list = findings_resp.json()
    assert len(findings_list) >= 1
    assert findings_list[0]["external_call_id"] == "ana-call-1"
