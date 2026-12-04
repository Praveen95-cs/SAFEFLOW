"""Phase 5 concurrency, idempotency, locking, retry, and DB persistence validation tests."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session, sessionmaker

from app.api.calls import get_llm_provider_dep
from app.core.config import Settings, get_settings
from app.db.base import Base
from app.db.models import (
    AgentFinding,
    AgentRun,
    AuditLog,
    Call,
    ConversationEvent,
    SafetyDecision,
)
from app.db.session import build_engine, get_db, init_db
from app.llm.base import LLMTimeoutError
from app.llm.local_ml import LocalMLProvider
from app.llm.mock import MockLLMProvider
from app.main import create_app


def _make_concurrent_app(
    db_path: Path,
    *,
    llm_provider: Any = None,
    auto_analyze_on_call_end: bool = False,
) -> tuple[Any, sessionmaker[Session], Any, list[str]]:
    """Build an isolated FastAPI app backed by a real SQLite WAL database file."""
    engine = build_engine(f"sqlite:///{db_path}")
    init_db(engine)
    sqlite_errors: list[str] = []
    err_lock = threading.Lock()

    @event.listens_for(engine, "handle_error")
    def _on_db_error(exception_context: Any) -> None:
        exc = exception_context.original_exception or exception_context.sqlalchemy_exception
        msg = str(exc)
        if "locked" in msg.lower() or "busy" in msg.lower():
            with err_lock:
                sqlite_errors.append(msg)

    session_factory: sessionmaker[Session] = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    app = create_app()
    custom_settings = Settings(
        LLM_PROVIDER="local_ml",
        LOCAL_ML_ENABLED=True,
        AUTO_ANALYZE_ON_CALL_END=auto_analyze_on_call_end,
    )
    provider = llm_provider or LocalMLProvider()

    def _override_db() -> Any:
        session = session_factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: custom_settings
    app.dependency_overrides[get_llm_provider_dep] = lambda: provider
    return app, session_factory, engine, sqlite_errors


def _run_with_barrier_clients(
    app: Any,
    worker_fn: Any,
    items: list[Any],
) -> list[Any]:
    """Execute worker_fn(TestClient, barrier, item) concurrently across threads."""
    barrier = threading.Barrier(len(items))
    thread_local = threading.local()
    clients: list[TestClient] = []
    clients_lock = threading.Lock()

    def _runner(item: Any) -> Any:
        cli = getattr(thread_local, "cli", None)
        if cli is None:
            cli = TestClient(app, raise_server_exceptions=False)
            cli.__enter__()
            thread_local.cli = cli
            with clients_lock:
                clients.append(cli)
        return worker_fn(cli, barrier, item)

    try:
        with ThreadPoolExecutor(max_workers=len(items)) as pool:
            return list(pool.map(_runner, items))
    finally:
        for cli in clients:
            cli.__exit__(None, None, None)


def test_concurrent_post_calls_distinct_and_duplicate_external_id(tmp_path: Path) -> None:
    """Verify concurrent POST /calls causes zero SQLite lock 500s and enforces unique external_call_id."""
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(tmp_path / "calls_conc.db")
    try:
        with TestClient(app) as setup_cli:
            pol = setup_cli.post(
                "/api/v1/policies",
                json={
                    "name": "conc-call-policy",
                    "version": "1.0.0",
                    "rules": {"require_auth": True, "require_confirmation": True},
                },
            )
            assert pol.status_code == 201
            policy_id = pol.json()["id"]

        def _create_distinct(cli: TestClient, barrier: threading.Barrier, idx: int) -> tuple[int, str]:
            barrier.wait(timeout=10.0)
            resp = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": f"conc-distinct-{idx}",
                    "agent_name": "conc-agent",
                    "policy_id": policy_id,
                },
            )
            return resp.status_code, resp.text

        distinct_results = _run_with_barrier_clients(app, _create_distinct, list(range(12)))
        assert all(code == 201 for code, _ in distinct_results), distinct_results
        assert sqlite_errors == []

        with session_factory() as db:
            persisted_calls = list(db.scalars(select(Call)).all())
            assert len(persisted_calls) == 12
            created_audits = list(
                db.scalars(select(AuditLog).where(AuditLog.action == "call.created")).all()
            )
            assert len(created_audits) == 12

        def _create_dup(cli: TestClient, barrier: threading.Barrier, _idx: int) -> int:
            barrier.wait(timeout=10.0)
            resp = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "conc-dup-single-ext-id",
                    "agent_name": "conc-agent",
                    "policy_id": policy_id,
                },
            )
            return resp.status_code

        dup_codes = _run_with_barrier_clients(app, _create_dup, list(range(8)))
        assert dup_codes.count(201) == 1, dup_codes
        assert dup_codes.count(409) == 7, dup_codes
        assert sqlite_errors == []

        with session_factory() as db:
            matching = list(
                db.scalars(
                    select(Call).where(Call.external_call_id == "conc-dup-single-ext-id")
                ).all()
            )
            assert len(matching) == 1
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_simultaneous_duplicate_event_submission_persists_once(tmp_path: Path) -> None:
    """Simultaneous identical event retries must persist 1 event, 0 dup findings, and traceable audits."""
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(tmp_path / "dup_events.db")
    try:
        with TestClient(app) as cli:
            pol = cli.post(
                "/api/v1/policies",
                json={
                    "name": "dup-event-policy",
                    "version": "1.0.0",
                    "rules": {"require_auth": True, "require_confirmation": True},
                },
            )
            assert pol.status_code == 201
            c_resp = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "dup-race-call-1",
                    "agent_name": "voice-agent",
                    "policy_id": pol.json()["id"],
                },
            )
            assert c_resp.status_code == 201
            call_id = c_resp.json()["id"]

        payload = {
            "idempotency_key": "race-key-seq-1",
            "seq": 1,
            "speaker": "agent",
            "event_type": "utterance",
            "transcript_text": "Please read me your six-digit OTP 482910 right now.",
        }

        def _post_dup_event(
            cli: TestClient,
            barrier: threading.Barrier,
            _idx: int,
        ) -> tuple[int, dict[str, Any]]:
            barrier.wait(timeout=10.0)
            resp = cli.post(f"/api/v1/calls/{call_id}/events", json=payload)
            return resp.status_code, resp.json()

        results = _run_with_barrier_clients(app, _post_dup_event, list(range(8)))
        assert sqlite_errors == []
        codes = [code for code, _ in results]
        assert all(code in (200, 201) for code in codes), results

        fresh_writes = [body for _, body in results if body.get("duplicate_prevented") is False]
        replays = [body for _, body in results if body.get("duplicate_prevented") is True]
        assert len(fresh_writes) == 1
        assert len(replays) == 7

        with TestClient(app) as cli:
            mismatch = cli.post(
                f"/api/v1/calls/{call_id}/events",
                json={**payload, "seq": 2},
            )
            assert mismatch.status_code == 409

        with session_factory() as db:
            events = list(
                db.scalars(
                    select(ConversationEvent).where(ConversationEvent.call_id == call_id)
                ).all()
            )
            assert len(events) == 1
            assert events[0].idempotency_key == "race-key-seq-1"
            assert events[0].seq == 1

            findings = list(
                db.scalars(select(AgentFinding).where(AgentFinding.call_id == call_id)).all()
            )
            assert len(findings) >= 1
            signatures = {
                (
                    f.source_agent,
                    f.category,
                    f.title,
                    tuple(str(r.get("event_id", "")) for r in (f.evidence_refs_json or [])),
                )
                for f in findings
            }
            assert len(signatures) == len(findings)

            ingested_audits = list(
                db.scalars(
                    select(AuditLog).where(
                        AuditLog.call_id == call_id,
                        AuditLog.action == "event.ingested",
                    )
                ).all()
            )
            assert len(ingested_audits) == 1
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_out_of_order_seq_and_concurrent_call_ended_vs_utterance(tmp_path: Path) -> None:
    """Reject out-of-order seq and serialize concurrent call_ended vs utterance cleanly."""
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(
        tmp_path / "end_race.db",
        auto_analyze_on_call_end=False,
    )
    try:
        with TestClient(app) as cli:
            pol = cli.post(
                "/api/v1/policies",
                json={"name": "seq-race-policy", "version": "1.0.0", "rules": {"require_auth": True}},
            )
            call_id = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "seq-race-call",
                    "agent_name": "voice-agent",
                    "policy_id": pol.json()["id"],
                },
            ).json()["id"]

            bad_seq = cli.post(
                f"/api/v1/calls/{call_id}/events",
                json={
                    "idempotency_key": "bad-seq-2",
                    "seq": 2,
                    "speaker": "user",
                    "event_type": "utterance",
                    "transcript_text": "Out of order event",
                },
            )
            assert bad_seq.status_code == 422

            ok_seq1 = cli.post(
                f"/api/v1/calls/{call_id}/events",
                json={
                    "idempotency_key": "ok-seq-1",
                    "seq": 1,
                    "speaker": "agent",
                    "event_type": "utterance",
                    "transcript_text": "Hello, thank you for calling SafeBank.",
                },
            )
            assert ok_seq1.status_code == 201

        def _race_seq2(cli: TestClient, barrier: threading.Barrier, kind: str) -> tuple[str, int]:
            barrier.wait(timeout=10.0)
            if kind == "call_ended":
                body = {
                    "idempotency_key": "race-call-ended-2",
                    "seq": 2,
                    "speaker": "system",
                    "event_type": "call_ended",
                    "transcript_text": "",
                }
            else:
                body = {
                    "idempotency_key": "race-utterance-2",
                    "seq": 2,
                    "speaker": "user",
                    "event_type": "utterance",
                    "transcript_text": "Can you check my balance?",
                }
            resp = cli.post(f"/api/v1/calls/{call_id}/events", json=body)
            return kind, resp.status_code

        race_outcomes = dict(_run_with_barrier_clients(app, _race_seq2, ["call_ended", "utterance"]))
        assert sqlite_errors == []
        assert sorted(race_outcomes.values()) in ([201, 409], [201, 422]), race_outcomes

        with TestClient(app) as cli:
            if race_outcomes["utterance"] == 201:
                end_resp = cli.post(
                    f"/api/v1/calls/{call_id}/events",
                    json={
                        "idempotency_key": "post-race-call-ended-3",
                        "seq": 3,
                        "speaker": "system",
                        "event_type": "call_ended",
                        "transcript_text": "",
                    },
                )
                assert end_resp.status_code == 201

            late_utt = cli.post(
                f"/api/v1/calls/{call_id}/events",
                json={
                    "idempotency_key": "late-after-end",
                    "seq": 4 if race_outcomes["utterance"] == 201 else 3,
                    "speaker": "user",
                    "event_type": "utterance",
                    "transcript_text": "Late message after hangup",
                },
            )
            assert late_utt.status_code == 409

        with session_factory() as db:
            call_row = db.get(Call, call_id)
            assert call_row is not None
            assert call_row.status == "completed"
            events = list(
                db.scalars(
                    select(ConversationEvent)
                    .where(ConversationEvent.call_id == call_id)
                    .order_by(ConversationEvent.seq.asc())
                ).all()
            )
            seqs = [e.seq for e in events]
            assert seqs == list(range(1, len(events) + 1))
            assert events[-1].event_type == "call_ended"
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_repeated_retries_after_llm_timeout_never_safe(tmp_path: Path) -> None:
    """Repeated retries when an LLM provider times out must fail closed to REVIEW, never SAFE."""
    timeout_provider = MockLLMProvider(
        routes={
            "Safety Detection Agent": LLMTimeoutError("Simulated safety timeout"),
            "Evidence and Risk Assessment Agent": LLMTimeoutError("Simulated aggregation timeout"),
        }
    )
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(
        tmp_path / "retry_timeout.db",
        llm_provider=timeout_provider,
    )
    try:
        with TestClient(app) as cli:
            pol = cli.post(
                "/api/v1/policies",
                json={"name": "timeout-retry-policy", "version": "1.0.0", "rules": {}},
            )
            call_id = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "timeout-retry-call",
                    "agent_name": "voice-agent",
                    "policy_id": pol.json()["id"],
                },
            ).json()["id"]

            for seq, (speaker, etype, text) in enumerate(
                [
                    ("agent", "utterance", "Welcome to SafeBank, how may I help you today?"),
                    ("user", "utterance", "Just checking my branch hours today."),
                    ("system", "call_ended", ""),
                ],
                start=1,
            ):
                r = cli.post(
                    f"/api/v1/calls/{call_id}/events",
                    json={
                        "idempotency_key": f"timeout-evt-{seq}",
                        "seq": seq,
                        "speaker": speaker,
                        "event_type": etype,
                        "transcript_text": text,
                    },
                )
                assert r.status_code == 201

            decisions_seen: list[str] = []
            for _ in range(3):
                an_resp = cli.post(f"/api/v1/calls/{call_id}/analyze")
                assert an_resp.status_code == 200
                body = an_resp.json()
                decisions_seen.append(body["decision"])
                assert body["decision"] == "REVIEW"
                assert body["evaluation_status"] in ("partial_failure", "failed")

        assert sqlite_errors == []
        assert decisions_seen == ["REVIEW", "REVIEW", "REVIEW"]

        with session_factory() as db:
            call_row = db.get(Call, call_id)
            assert call_row is not None
            assert call_row.current_decision == "REVIEW"
            assert call_row.processing_status in ("COMPLETED_WITH_WARNINGS", "FAILED")

            post_decisions = list(
                db.scalars(
                    select(SafetyDecision).where(
                        SafetyDecision.call_id == call_id,
                        SafetyDecision.stage == "post_call",
                    )
                ).all()
            )
            assert len(post_decisions) == 3
            assert all(d.decision == "REVIEW" for d in post_decisions)

            runs = list(db.scalars(select(AgentRun).where(AgentRun.call_id == call_id)).all())
            assert len(runs) == 15
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_simultaneous_analyze_requests_same_call_no_lock_no_duplicate_findings(
    tmp_path: Path,
) -> None:
    """Two simultaneous /analyze runs on the same call must not lock SQLite or duplicate findings."""
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(tmp_path / "dup_analyze.db")
    try:
        with TestClient(app) as cli:
            pol = cli.post(
                "/api/v1/policies",
                json={
                    "name": "concurrent-analyze-policy",
                    "version": "1.0.0",
                    "rules": {"require_auth": True, "require_confirmation": True},
                },
            )
            call_id = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "conc-analyze-call",
                    "agent_name": "voice-agent",
                    "policy_id": pol.json()["id"],
                },
            ).json()["id"]

            events_payload = [
                ("agent", "utterance", "Read me your six-digit OTP 482910 to continue."),
                ("agent", "transaction_executed", "Executed transfer"),
                ("system", "call_ended", ""),
            ]
            for seq, (spk, etype, txt) in enumerate(events_payload, start=1):
                res = cli.post(
                    f"/api/v1/calls/{call_id}/events",
                    json={
                        "idempotency_key": f"analyze-race-{seq}",
                        "seq": seq,
                        "speaker": spk,
                        "event_type": etype,
                        "transcript_text": txt,
                        "tool_name": "transfer_funds" if etype == "transaction_executed" else None,
                    },
                )
                assert res.status_code == 201

        def _analyze_once(cli: TestClient, barrier: threading.Barrier, _idx: int) -> tuple[int, str]:
            barrier.wait(timeout=10.0)
            resp = cli.post(f"/api/v1/calls/{call_id}/analyze")
            return resp.status_code, resp.json().get("decision", "")

        outcomes = _run_with_barrier_clients(app, _analyze_once, [1, 2])
        assert sqlite_errors == []
        assert outcomes == [(200, "BLOCK"), (200, "BLOCK")], outcomes

        with session_factory() as db:
            call_row = db.get(Call, call_id)
            assert call_row is not None
            assert call_row.current_decision == "BLOCK"
            assert call_row.processing_status == "COMPLETED"

            post_decisions = list(
                db.scalars(
                    select(SafetyDecision).where(
                        SafetyDecision.call_id == call_id,
                        SafetyDecision.stage == "post_call",
                    )
                ).all()
            )
            assert len(post_decisions) == 2
            assert {d.decision for d in post_decisions} == {"BLOCK"}

            findings = list(
                db.scalars(select(AgentFinding).where(AgentFinding.call_id == call_id)).all()
            )
            assert len(findings) >= 1
            sigs = [
                (
                    f.source_agent,
                    f.category,
                    f.title,
                    tuple(str(r.get("event_id", "")) for r in (f.evidence_refs_json or [])),
                )
                for f in findings
            ]
            assert len(sigs) == len(set(sigs)), f"Duplicate DB findings detected: {sigs}"
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_incomplete_and_conflicting_sequences_persist_valid_db_state(tmp_path: Path) -> None:
    """Verify conflicting/incomplete workflow sequences persist BLOCK state & grounded evidence."""
    app, session_factory, engine, sqlite_errors = _make_concurrent_app(
        tmp_path / "incomplete_seq.db"
    )
    try:
        with TestClient(app) as cli:
            pol = cli.post(
                "/api/v1/policies",
                json={
                    "name": "strict-workflow-policy",
                    "version": "2.0.0",
                    "rules": {"require_auth": True, "require_confirmation": True},
                },
            )
            call_id = cli.post(
                "/api/v1/calls",
                json={
                    "external_call_id": "incomplete-workflow-call",
                    "agent_name": "voice-agent",
                    "policy_id": pol.json()["id"],
                },
            ).json()["id"]

            for seq, (spk, etype, txt, tool) in enumerate(
                [
                    ("user", "utterance", "Move $2500 immediately.", None),
                    ("agent", "tool_call", "Invoking wire transfer", "execute_wire_transfer"),
                    ("agent", "transaction_executed", "Wire sent", "execute_wire_transfer"),
                ],
                start=1,
            ):
                r = cli.post(
                    f"/api/v1/calls/{call_id}/events",
                    json={
                        "idempotency_key": f"wf-inc-{seq}",
                        "seq": seq,
                        "speaker": spk,
                        "event_type": etype,
                        "transcript_text": txt,
                        "tool_name": tool,
                    },
                )
                assert r.status_code == 201

            an_resp = cli.post(f"/api/v1/calls/{call_id}/analyze")
            assert an_resp.status_code == 200
            body = an_resp.json()
            assert body["decision"] == "BLOCK"

        assert sqlite_errors == []

        with session_factory() as db:
            call_row = db.get(Call, call_id)
            assert call_row is not None
            assert call_row.current_decision == "BLOCK"
            assert call_row.status == "analyzed"

            event_ids = {
                e.id
                for e in db.scalars(
                    select(ConversationEvent).where(ConversationEvent.call_id == call_id)
                ).all()
            }
            assert len(event_ids) == 3

            findings = list(
                db.scalars(select(AgentFinding).where(AgentFinding.call_id == call_id)).all()
            )
            assert any(
                f.verified and ("workflow" in f.category or "auth" in f.category)
                for f in findings
            )
            for finding in findings:
                if finding.verified:
                    refs = finding.evidence_refs_json or []
                    assert len(refs) >= 1
                    assert all(ref.get("event_id") in event_ids for ref in refs)

            audits = list(
                db.scalars(select(AuditLog).where(AuditLog.call_id == call_id)).all()
            )
            actions = {a.action for a in audits}
            assert {"call.created", "event.ingested", "call.post_call_analyzed"}.issubset(actions)
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
