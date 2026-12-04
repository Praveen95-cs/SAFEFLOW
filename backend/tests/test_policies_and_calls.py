"""Tests for policies, call creation, call status, validation, and audit logs."""

import uuid

from fastapi.testclient import TestClient


def test_policy_crud_and_validation(client: TestClient) -> None:
    create_resp = client.post(
        "/api/v1/policies",
        json={
            "name": "retail-banking-standard",
            "version": "1.0.0",
            "description": "Requires verification and confirmation before transfers.",
            "rules": {"require_auth": True, "require_confirmation": True},
        },
    )
    assert create_resp.status_code == 201
    policy = create_resp.json()
    policy_uuid = uuid.UUID(policy["id"])
    assert policy_uuid.version == 4
    assert policy["name"] == "retail-banking-standard"
    assert policy["rules_json"] == {"require_auth": True, "require_confirmation": True}

    duplicate_resp = client.post(
        "/api/v1/policies",
        json={"name": "retail-banking-standard", "version": "1.0.0"},
    )
    assert duplicate_resp.status_code == 409

    list_resp = client.get("/api/v1/policies")
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 1

    get_resp = client.get(f"/api/v1/policies/{policy['id']}")
    assert get_resp.status_code == 200
    assert get_resp.json()["id"] == policy["id"]

    missing_resp = client.get(f"/api/v1/policies/{uuid.uuid4()}")
    assert missing_resp.status_code == 404


def test_call_creation_status_and_audit_logs(client: TestClient) -> None:
    policy_resp = client.post(
        "/api/v1/policies",
        json={"name": "voice-support-v1", "version": "1.0.0"},
    )
    policy_id = policy_resp.json()["id"]

    call_resp = client.post(
        "/api/v1/calls",
        json={
            "external_call_id": "call-ext-1001",
            "agent_name": "banking-voice-assistant",
            "channel": "voice",
            "policy_id": policy_id,
            "metadata": {"region": "us-east"},
        },
    )
    assert call_resp.status_code == 201
    call = call_resp.json()
    call_id = call["id"]
    assert uuid.UUID(call_id).version == 4
    assert call["status"] == "active"
    assert call["policy_id"] == policy_id
    assert call["started_at"] is not None

    dup_call_resp = client.post(
        "/api/v1/calls",
        json={
            "external_call_id": "call-ext-1001",
            "agent_name": "banking-voice-assistant",
        },
    )
    assert dup_call_resp.status_code == 409

    list_resp = client.get("/api/v1/calls")
    assert list_resp.status_code == 200
    assert len(list_resp.json()) == 1

    get_resp = client.get(f"/api/v1/calls/{call_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["external_call_id"] == "call-ext-1001"

    status_resp = client.get(f"/api/v1/calls/{call_id}/status")
    assert status_resp.status_code == 200
    status_data = status_resp.json()
    assert status_data["call_id"] == call_id
    assert status_data["status"] == "active"
    assert status_data["event_count"] == 0
    assert status_data["last_seq"] is None
    assert status_data["audit_log_count"] == 1

    audit_resp = client.get(f"/api/v1/calls/{call_id}/audit-logs")
    assert audit_resp.status_code == 200
    logs = audit_resp.json()
    assert len(logs) == 1
    assert logs[0]["action"] == "call.created"
    assert logs[0]["resource_id"] == call_id


def test_call_input_validation_errors(client: TestClient) -> None:
    extra_field_resp = client.post(
        "/api/v1/calls",
        json={
            "external_call_id": "call-ext-bad",
            "agent_name": "assistant",
            "unexpected_field": "nope",
        },
    )
    assert extra_field_resp.status_code == 422

    blank_name_resp = client.post(
        "/api/v1/calls",
        json={"external_call_id": "   ", "agent_name": "assistant"},
    )
    assert blank_name_resp.status_code == 422

    invalid_uuid_resp = client.get("/api/v1/calls/not-a-uuid/status")
    assert invalid_uuid_resp.status_code == 422

    unknown_policy_resp = client.post(
        "/api/v1/calls",
        json={
            "external_call_id": "call-ext-missing-policy",
            "agent_name": "assistant",
            "policy_id": str(uuid.uuid4()),
        },
    )
    assert unknown_policy_resp.status_code == 404
