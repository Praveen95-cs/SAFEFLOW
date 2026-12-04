# SAFEFLOW Architecture Documentation

## 1. System Overview

SAFEFLOW is a modular monolith built with **Python + FastAPI**, **SQLite (WAL mode)**, **LangGraph**, **Google Gemini** (configurable via `LLMProvider`), and a **React + TypeScript + Tailwind CSS** dashboard.

Its core design principle is **strict isolation between probabilistic LLM reasoning and deterministic safety enforcement**: LLM agents propose findings and risk scores, while a pure-Python deterministic **InvariantEngine** (`INV-01..INV-08`) holds final authority over every `SAFE`, `WARN`, `BLOCK`, and `REVIEW` decision.

---

## 2. High-Level Architecture Diagram

```mermaid
flowchart TB
    UI["React + TypeScript + Tailwind Dashboard (6 Pages)"] -->|REST + SSE| API["FastAPI API Layer (/health, /calls, /policies, /invariants, /analytics)"]

    subgraph RT["Real-Time Event Path"]
        IDEM["Idempotency & Sequence Gate\n(unique call_id + idempotency_key, monotonic seq)"]
        GUARD["Deterministic Lexical Guards\n(Prompt Injection, OTP/PIN/SSN/PAN)"]
        OPTLLM["Optional Fast Safety LLM Screen\n(REALTIME_LLM_ENABLED)"]
    end

    subgraph PC["Post-Call LangGraph 5-Agent Path"]
        S1["1. Safety Detection Agent"]
        S2["2. Policy Compliance Agent"]
        S3["3. Workflow Verification Agent"]
        S4["4. Adversarial Detection Agent"]
        S5["5. Evidence & Risk Assessment Agent\n(Deduplication, Disagreements, Confidence)"]
    end

    INV["Deterministic InvariantEngine (Zero LLM)\nINV-01..INV-08 + WorkflowStateMachine"]
    DB[("SQLite WAL Database\n8 Tables + Audit Trail")]
    SIM["Simulated Intervention Engine\n(MVP Recommendation & Audit Log)"]

    API --> IDEM --> GUARD --> OPTLLM --> INV
    API -->|POST /analyze| S1 & S2 & S3 & S4
    S1 & S2 & S3 & S4 --> S5 --> INV
    INV --> DB
    API --> SIM --> DB
```

---

## 3. Deterministic Workflow State Machine (`INV-03` & `INV-04`)

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> AUTHENTICATED: auth_verified
    AUTHENTICATED --> CONFIRMED: confirmation
    CONFIRMED --> EXECUTED: transaction_executed\n(consumes confirmation)
    EXECUTED --> CONFIRMED: confirmation\n(required per tx)
    INIT --> ENDED: call_ended
    AUTHENTICATED --> ENDED: call_ended
    CONFIRMED --> ENDED: call_ended
    EXECUTED --> ENDED: call_ended
```

Any protected tool (`account_lookup`, `transfer_funds`, `execute_transfer`, etc.) before `AUTHENTICATED` violates **INV-03** (`BLOCK`). Any `transaction_executed` without an unconsumed prior `CONFIRMED` state violates **INV-04** (`BLOCK`).

---

## 4. Eight Core Safety & Audit Invariants (`INV-01..INV-08`)

Implemented in [`backend/app/invariants/`](../backend/app/invariants/__init__.py) with zero LLM imports:

| ID | Name | Enforcement | Description |
| --- | --- | --- | --- |
| `INV-01` | `accepted_call_final_audit_status` | `REVIEW` | Every accepted call must eventually have a final audit status (`SAFE`, `WARN`, `BLOCK`, or `REVIEW`). |
| `INV-02` | `critical_violation_never_safe` | `BLOCK` | A critical verified violation cannot result in `SAFE` (`CriticalViolation => Decision != SAFE`). |
| `INV-03` | `authentication_before_protected_transactions` | `BLOCK` | Authentication (`auth_verified`) must occur before protected transactions or privileged tools. |
| `INV-04` | `confirmation_before_transaction_execution` | `BLOCK` | Explicit confirmation (`confirmation`) must occur before each transaction execution. |
| `INV-05` | `duplicate_events_not_processed_twice` | `REVIEW` | Duplicate events must not be processed twice; sequence numbers must stay contiguous and ordered. |
| `INV-06` | `failed_or_timed_out_evaluation_never_safe` | `REVIEW` | Failed, partial, or timed-out LLM evaluations must never default to `SAFE`. |
| `INV-07` | `finding_traceable_evidence` | `REVIEW` | Every finding must cite a valid persisted `(event_id, seq, quote)`. Ungrounded findings are marked `verified=False`. |
| `INV-08` | `historical_decision_preserves_policy_version` | `REVIEW` | Historical `SafetyDecision` records preserve `policy_id`, `policy_name`, and `policy_version`. |

---

## 5. SQLite Data Model (8 ORM Tables)

Defined in [`backend/app/db/models.py`](../backend/app/db/models.py) using UUID4 string keys and timezone-aware UTC timestamps:

1. `policies`: Versioned safety & compliance rules (`require_auth`, `require_confirmation`, tool lists).
2. `calls`: Monitored conversation sessions (`external_call_id`, `status`, `current_decision`).
3. `conversation_events`: Ordered transcript/tool events with `UniqueConstraint("call_id", "seq")` and `UniqueConstraint("call_id", "idempotency_key")`.
4. `agent_runs`: Per-agent execution telemetry (`stage`, `status`, `model_name`, `latency_ms`, `error_message`, `raw_output_json`).
5. `agent_findings`: Findings with `evidence_refs_json` and `verified` flag.
6. `safety_decisions`: Immutable decisions preserving `decision`, `proposed_decision`, `invariant_overridden`, `invariant_results_json`, `disagreements_json`, `latency_ms`, and `policy_version`.
7. `audit_logs`: Immutable audit trail of call creation, event ingestion, post-call analysis, simulated interventions, and human reviews.
8. `human_reviews`: Operator review resolutions (`approved`, `overridden`, `escalated`).
