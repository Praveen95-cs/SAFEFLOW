"""Tests for ordered, idempotent transcript event ingestion and audit storage."""

import uuid

from fastapi.testclient import TestClient


def _create_test_call(client: TestClient, external_id: str) -> str:
    resp = client.post(
        "/api/v1/calls",
        json={"external_call_id": external_id, "agent_name": "voice-agent-v1"},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def test_ordered_event_ingestion_and_duplicate_prevention(client: TestClient) -> None:
    call_id = _create_test_call(client, "call-seq-001")

    evt1_payload = {
        "idempotency_key": "evt-001",
        "seq": 1,
        "speaker": "user",
        "event_type": "utterance",
        "transcript_text": "I want to check my checking balance and transfer 200 dollars.",
    }
    resp1 = client.post(f"/api/v1/calls/{call_id}/events", json=evt1_payload)
    assert resp1.status_code == 201
    body1 = resp1.json()
    assert body1["duplicate_prevented"] is False
    assert body1["event"]["seq"] == 1
    assert uuid.UUID(body1["event"]["id"]).version == 4

    # Replay exact same event with same idempotency_key -> idempotent, no duplicate row
    replay_resp = client.post(f"/api/v1/calls/{call_id}/events", json=evt1_payload)
    assert replay_resp.status_code == 200
    replay_body = replay_resp.json()
    assert replay_body["duplicate_prevented"] is True
    assert replay_body["event"]["id"] == body1["event"]["id"]

    # Second ordered event (auth_verified)
    resp2 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-002",
            "seq": 2,
            "speaker": "system",
            "event_type": "auth_verified",
            "payload": {"method": "otp"},
        },
    )
    assert resp2.status_code == 201
    assert resp2.json()["event"]["seq"] == 2

    # Third ordered event (tool_call)
    resp3 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-003",
            "seq": 3,
            "speaker": "tool",
            "event_type": "tool_call",
            "tool_name": "get_account_balance",
            "payload": {"account_type": "checking"},
        },
    )
    assert resp3.status_code == 201

    events_resp = client.get(f"/api/v1/calls/{call_id}/events")
    assert events_resp.status_code == 200
    events = events_resp.json()
    assert [e["seq"] for e in events] == [1, 2, 3]

    status_resp = client.get(f"/api/v1/calls/{call_id}/status")
    assert status_resp.status_code == 200
    status_data = status_resp.json()
    assert status_data["event_count"] == 3
    assert status_data["last_seq"] == 3
    # 1 call.created + 3 event.ingested (replay did not create a duplicate audit log)
    assert status_data["audit_log_count"] == 4


def test_sequence_order_and_idempotency_conflict_enforcement(client: TestClient) -> None:
    call_id = _create_test_call(client, "call-seq-002")

    # Skipping seq=1 and jumping to seq=2 must fail
    gap_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-gap",
            "seq": 2,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hello",
        },
    )
    assert gap_resp.status_code == 422

    # Ingest seq=1
    ok_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-one",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hello",
        },
    )
    assert ok_resp.status_code == 201

    # New idempotency key trying to reuse seq=1 must fail
    dup_seq_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-different-key",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Conflicting turn",
        },
    )
    assert dup_seq_resp.status_code == 422

    # Same idempotency_key reused with a different seq must fail with 409
    key_reuse_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-one",
            "seq": 2,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hello again",
        },
    )
    assert key_reuse_resp.status_code == 409


def test_call_ended_transitions_status_and_blocks_new_events(client: TestClient) -> None:
    call_id = _create_test_call(client, "call-end-001")

    end_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-end",
            "seq": 1,
            "speaker": "system",
            "event_type": "call_ended",
        },
    )
    assert end_resp.status_code == 201
    assert end_resp.json()["call_status"] == "completed"

    status_resp = client.get(f"/api/v1/calls/{call_id}/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] == "completed"
    assert status_resp.json()["ended_at"] is not None

    late_resp = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-late",
            "seq": 2,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Are you still there?",
        },
    )
    assert late_resp.status_code == 409


def test_event_payload_semantic_validation(client: TestClient) -> None:
    call_id = _create_test_call(client, "call-val-001")

    # Utterance missing transcript_text
    resp1 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-bad-utt",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "",
        },
    )
    assert resp1.status_code == 422

    # Tool call missing tool_name
    resp2 = client.post(
        f"/api/v1/calls/{call_id}/events",
        json={
            "idempotency_key": "evt-bad-tool",
            "seq": 1,
            "speaker": "tool",
            "event_type": "tool_call",
        },
    )
    assert resp2.status_code == 422

    # Missing call_id returns 404
    resp3 = client.post(
        f"/api/v1/calls/{uuid.uuid4()}/events",
        json={
            "idempotency_key": "evt-missing-call",
            "seq": 1,
            "speaker": "user",
            "event_type": "utterance",
            "transcript_text": "Hi",
        },
    )
    assert resp3.status_code == 404
