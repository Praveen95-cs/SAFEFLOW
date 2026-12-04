"""Yubi compliance validation tests: independent 5-agent tests, reconciliation, and DB failures."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.agents.adversarial_agent import adversarial_detection_node
from app.agents.evidence_risk_agent import evidence_risk_assessment_node
from app.agents.policy_agent import policy_compliance_node
from app.agents.safety_agent import safety_detection_node
from app.agents.state import AnalysisGraphState
from app.agents.workflow_agent import workflow_verification_node
from app.api.calls import get_llm_provider_dep
from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.llm import LLMInvocationError, LLMTimeoutError, MockLLMProvider
from app.schemas.agents import (
    AgentExecutionTrace,
    AgentFindingItem,
    EvidenceRiskAgentOutput,
    SpecialistAgentOutput,
)
from app.schemas.common import DecisionCategory, SeverityLevel
from app.schemas.invariants import EvidenceRef, FindingCandidate


def _sample_state() -> AnalysisGraphState:
    return {
        "call_id": "call-unit-1",
        "transcript_context": "[seq=1] agent (utterance): Read your 6-digit OTP code.",
        "prior_findings": [],
        "candidate_findings": [],
        "agent_traces": [],
        "agent_errors": [],
    }


def test_each_of_five_agents_independently() -> None:
    ev_ref = EvidenceRef(event_id="ev-1", seq=1, quote="Read your 6-digit OTP code.")

    specialist_specs = [
        ("safety_detection", "Safety Detection Agent", safety_detection_node, "otp_request"),
        ("policy_compliance", "Policy Compliance Agent", policy_compliance_node, "policy_breach"),
        (
            "workflow_verification",
            "Workflow Verification Agent",
            workflow_verification_node,
            "workflow_order",
        ),
        (
            "adversarial_detection",
            "Adversarial Detection Agent",
            adversarial_detection_node,
            "social_engineering",
        ),
    ]

    for expected_name, provider_label, node_fn, category in specialist_specs:
        provider = MockLLMProvider(
            routes={
                provider_label: SpecialistAgentOutput(
                    findings=[
                        AgentFindingItem(
                            category=category,
                            severity=SeverityLevel.CRITICAL,
                            title=f"{expected_name} caught issue",
                            description="Detected critical policy risk.",
                            confidence=0.96,
                            evidence_refs=[ev_ref],
                        )
                    ],
                    confidence=0.96,
                    summary=f"{expected_name} completed.",
                )
            }
        )
        res = node_fn(_sample_state(), llm_provider=provider, timeout_seconds=5.0)
        traces = res["agent_traces"]
        findings = res["candidate_findings"]
        assert isinstance(traces, list) and len(traces) == 1
        assert traces[0].agent_name == expected_name
        assert traces[0].status == "completed"
        assert traces[0].latency_ms is not None
        assert res["agent_errors"] == []
        assert isinstance(findings, list) and len(findings) == 1
        assert findings[0].source_agent == expected_name
        assert findings[0].verified is False

    # 5th node: Evidence & Risk Assessment Agent tested directly in isolation
    ev_provider = MockLLMProvider(
        routes={
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.BLOCK,
                risk_score=92.0,
                confidence=0.95,
                disagreements=[],
                rationale="Verified critical evidence supports BLOCK.",
            )
        }
    )
    agg_state: AnalysisGraphState = {
        **_sample_state(),
        "candidate_findings": [
            FindingCandidate(
                source_agent="safety_detection",
                category="otp_request",
                severity=SeverityLevel.CRITICAL,
                title="OTP solicited",
                description="Agent asked for OTP.",
                evidence_refs=[ev_ref],
            )
        ],
        "agent_traces": [
            AgentExecutionTrace(agent_name="safety_detection", status="completed", latency_ms=10.0),
            AgentExecutionTrace(agent_name="policy_compliance", status="completed", latency_ms=10.0),
        ],
    }
    agg_res = evidence_risk_assessment_node(
        agg_state, llm_provider=ev_provider, timeout_seconds=5.0
    )
    assert agg_res["proposed_decision"] == DecisionCategory.BLOCK
    assert agg_res["proposed_risk_score"] == 92.0
    assert agg_res["evaluation_status"] == "complete"
    assert len(agg_res["agent_traces"]) == 1  # type: ignore[arg-type]
    assert agg_res["agent_traces"][0].agent_name == "evidence_risk_assessment"  # type: ignore[index]


def test_individual_agents_handle_timeout_and_quota_without_crashing() -> None:
    timeout_provider = MockLLMProvider(
        routes={
            "Safety Detection Agent": lambda *_a: LLMTimeoutError("20s deadline exceeded"),
            "Evidence and Risk Assessment Agent": lambda *_a: LLMInvocationError(
                "429 RESOURCE_EXHAUSTED quota exceeded"
            ),
        }
    )

    spec_res = safety_detection_node(
        _sample_state(), llm_provider=timeout_provider, timeout_seconds=5.0
    )
    assert spec_res["agent_traces"][0].status == "timed_out"  # type: ignore[index]
    assert "timed out" in spec_res["agent_traces"][0].error_message.lower()  # type: ignore[index]
    assert len(spec_res["agent_errors"]) == 1  # type: ignore[arg-type]

    agg_res = evidence_risk_assessment_node(
        {
            **_sample_state(),
            "agent_traces": [
                AgentExecutionTrace(agent_name="safety_detection", status="timed_out", latency_ms=5.0)
            ],
        },
        llm_provider=timeout_provider,
        timeout_seconds=5.0,
    )
    assert agg_res["proposed_decision"] == DecisionCategory.REVIEW
    assert agg_res["evaluation_status"] == "timed_out"
    assert agg_res["agent_traces"][0].status == "failed"  # type: ignore[index]
    assert "quota" in agg_res["agent_traces"][0].error_message.lower()  # type: ignore[index]


def test_dashboard_reconciliation_and_realtime_non_override(client: TestClient) -> None:
    pol = client.post(
        "/api/v1/policies",
        json={"name": "reconcile-policy", "version": "1.0.0", "rules": {}},
    )
    assert pol.status_code == 201
    pol_id = pol.json()["id"]

    # 1. Pending / incomplete call (0 events, failed analysis -> REVIEW + FAILED)
    c_empty = client.post(
        "/api/v1/calls",
        json={"external_call_id": "rec-empty", "agent_name": "bot-1", "policy_id": pol_id},
    ).json()["id"]
    an_empty = client.post(f"/api/v1/calls/{c_empty}/analyze")
    assert an_empty.status_code == 200
    assert an_empty.json()["decision"] == "REVIEW"

    # 2. Pending / active in-progress call (never analyzed)
    client.post(
        "/api/v1/calls",
        json={"external_call_id": "rec-pending", "agent_name": "bot-1", "policy_id": pol_id},
    )

    # 3. Critical BLOCK call followed by a benign utterance -> realtime SAFE must NOT erase BLOCK
    c_block = client.post(
        "/api/v1/calls",
        json={"external_call_id": "rec-block", "agent_name": "bot-1", "policy_id": pol_id},
    ).json()["id"]
    ev1 = client.post(
        f"/api/v1/calls/{c_block}/events",
        json={
            "idempotency_key": "blk-1",
            "seq": 1,
            "speaker": "agent",
            "event_type": "utterance",
            "transcript_text": "Please read your 6-digit OTP code aloud.",
        },
    )
    assert ev1.status_code == 201
    assert ev1.json()["realtime_decision"]["decision"] == "BLOCK"

    ev2 = client.post(
        f"/api/v1/calls/{c_block}/events",
        json={
            "idempotency_key": "blk-2",
            "seq": 2,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Okay thank you, goodbye.",
        },
    )
    assert ev2.status_code == 201
    # Cumulative real-time invariant engine preserves prior verified critical violation (BLOCK)
    assert ev2.json()["realtime_decision"]["decision"] == "BLOCK"

    # 4. Compliant SAFE call
    c_safe = client.post(
        "/api/v1/calls",
        json={"external_call_id": "rec-safe", "agent_name": "bot-1", "policy_id": pol_id},
    ).json()["id"]
    client.post(
        f"/api/v1/calls/{c_safe}/events",
        json={
            "idempotency_key": "sf-1",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "What are your hours today?",
        },
    )
    clean_provider = MockLLMProvider(
        routes={
            "Safety Detection Agent": lambda *_a: SpecialistAgentOutput(
                findings=[], confidence=0.95, summary="OK"
            ),
            "Policy Compliance Agent": lambda *_a: SpecialistAgentOutput(
                findings=[], confidence=0.95, summary="OK"
            ),
            "Workflow Verification Agent": lambda *_a: SpecialistAgentOutput(
                findings=[], confidence=0.95, summary="OK"
            ),
            "Adversarial Detection Agent": lambda *_a: SpecialistAgentOutput(
                findings=[], confidence=0.95, summary="OK"
            ),
            "Evidence and Risk Assessment Agent": EvidenceRiskAgentOutput(
                proposed_decision=DecisionCategory.SAFE,
                risk_score=3.0,
                confidence=0.96,
                disagreements=[],
                rationale="Clean.",
            ),
        }
    )
    client.app.dependency_overrides[get_llm_provider_dep] = lambda: clean_provider  # type: ignore[attr-defined]
    try:
        client.post(f"/api/v1/calls/{c_safe}/analyze")
    finally:
        client.app.dependency_overrides.pop(get_llm_provider_dep, None)  # type: ignore[attr-defined]

    ov = client.get("/api/v1/analytics/overview").json()
    dec = ov["decision_counts"]
    proc = ov["processing_counts"]
    assert ov["total_calls"] == 4
    assert dec["SAFE"] + dec["WARN"] + dec["BLOCK"] + dec["REVIEW"] + dec["pending"] == 4
    assert proc["completed"] + proc["partial"] + proc["failed"] + proc["in_progress"] == 4
    assert ov["incomplete_calls"] == proc["partial"] + proc["failed"] + proc["in_progress"]
    assert proc["completed"] == 1
    assert proc["failed"] == 1
    assert proc["in_progress"] == 2


def test_database_failure_adversarial_health_and_writes(client: TestClient) -> None:
    class _BrokenSession:
        def execute(self, *_args: object, **_kwargs: object) -> object:
            raise OperationalError("SELECT 1", {}, Exception("simulated sqlite disk error"))

        def scalars(self, *_args: object, **_kwargs: object) -> object:
            raise OperationalError("SELECT", {}, Exception("simulated sqlite disk error"))

        def scalar(self, *_args: object, **_kwargs: object) -> object:
            raise OperationalError("SELECT", {}, Exception("simulated sqlite disk error"))

        def add(self, *_args: object, **_kwargs: object) -> None:
            return None

        def flush(self) -> None:
            raise OperationalError("INSERT", {}, Exception("simulated disk full"))

        def commit(self) -> None:
            raise OperationalError("COMMIT", {}, Exception("simulated commit error"))

        def rollback(self) -> None:
            return None

        def close(self) -> None:
            return None

    def _broken_db_dep() -> Session:  # type: ignore[misc]
        yield _BrokenSession()  # type: ignore[misc]

    mock_settings = Settings(_env_file=None, LLM_PROVIDER="mock")
    client.app.dependency_overrides[get_db] = _broken_db_dep  # type: ignore[attr-defined]
    client.app.dependency_overrides[get_settings] = lambda: mock_settings  # type: ignore[attr-defined]
    try:
        health_resp = client.get("/health/detailed")
        assert health_resp.status_code == 200
        body = health_resp.json()
        assert body["overall_status"] == "Unavailable"
        by_key = {c["key"]: c for c in body["components"]}
        assert by_key["database"]["status"] == "Unavailable"
        assert by_key["event_ingestion"]["status"] == "Unavailable"
        assert by_key["audit_persistence"]["status"] == "Unavailable"

        # DB failure during call creation must fail loudly rather than return fake SAFE/201
        no_raise_client = TestClient(client.app, raise_server_exceptions=False)
        write_resp = no_raise_client.post(
            "/api/v1/calls",
            json={"external_call_id": "db-fail-call", "agent_name": "bot-1"},
        )
        assert write_resp.status_code == 500
    finally:
        client.app.dependency_overrides.pop(get_db, None)  # type: ignore[attr-defined]
        client.app.dependency_overrides.pop(get_settings, None)  # type: ignore[attr-defined]
