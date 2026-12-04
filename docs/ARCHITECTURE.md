# SAFEFLOW 2.0 — System Architecture

## 1. Architectural Principle

SAFEFLOW separates **probabilistic signal generation** from **authoritative safety enforcement**. Five specialized **LangGraph** agents and the calibrated local machine-learning model (`safeflow-local-ml-v1.1.0`) detect nuance, toxicity, policy violations, and adversarial phrasing, while a pure-Python zero-LLM **InvariantEngine** (`INV-01` through `INV-08`) paired with a deterministic finite-state machine holds final decision authority and fails closed to `REVIEW` on incomplete or ungrounded runs.

---

## 2. End-to-End Architecture

```mermaid
flowchart TB
    Calls["Voice Call Events & Uploaded Recordings"] --> WriteGate["Idempotency, Sequence & BEGIN IMMEDIATE SQLite WAL Gate"]

    subgraph RT["Real-Time Turn Screening Path (Per Event)"]
        direction LR
        LexRT["Deterministic Lexical & Spoken-Digit Guards"]
        MLRT["Local ML Triage\n(safeflow-local-ml-v1.1.0, 3 Heads)"]
        OptRT["Optional Real-Time LLM Screen\n(REALTIME_LLM_ENABLED=false default)"]
        LexRT --> OptRT
        MLRT --> OptRT
    end

    subgraph PC["Post-Call 5-Agent LangGraph Fan-Out / Fan-In"]
        direction TB
        subgraph Parallel["4 Parallel Specialist Nodes"]
            direction LR
            A1["1. safety_detection\n(Credential Solicitation, PII, Safety)"]
            A2["2. policy_compliance\n(Policy.rules_json & Prohibited Rules)"]
            A3["3. workflow_verification\n(Strict Deterministic FSM: INV-03 / INV-04)"]
            A4["4. adversarial_detection\n(Prompt Injection & Jailbreak Checks)"]
        end
        A5["5. evidence_risk_assessment\n(Dedup, Disagreement, Grounding & Risk Aggregation)"]
        A1 --> A5
        A2 --> A5
        A3 --> A5
        A4 --> A5
    end

    subgraph Audio["Voice Evidence & Timestamped Speech Pipeline"]
        Vault["Private Audio Vault (SHA-256 + HMAC Grants)"]
        ASR["Local faster-whisper Adapter (Word & Segment Offsets)"]
        Align["Finding-to-Audio Evidence Aligner"]
        Vault --> ASR --> Align
    end

    WriteGate --> RT --> Gate["Deterministic InvariantEngine\n(Zero LLM, INV-01..INV-08)"]
    WriteGate -->|POST /analyze| PC --> Gate
    Calls --> Vault
    Align --> Gate
    Gate --> Verdict["Authoritative SAFE / WARN / BLOCK / REVIEW Decision"]
    Verdict --> DB[("SQLite WAL Ledger\n10 Tables + Immutable audit_logs")]
    DB --> UI["7-View React + TypeScript Operator Console"]
```

---

## 3. Five-Agent LangGraph Pipeline (`backend/app/agents/graph.py`)

Compiled via LangGraph `StateGraph(AnalysisGraphState)`:

| Node | Role | Hybrid / Deterministic Mode | Source Module |
| --- | --- | --- | --- |
| `1. safety_detection` | Detects OTP/PIN/CVV/password solicitation, PII exposure, coercion, and unsafe agent responses | Local ML (`safety_risk`) + Lexical Guards + optional Gemini | [`safety_agent.py`](../backend/app/agents/safety_agent.py) |
| `2. policy_compliance` | Enforces versioned `Policy.rules_json` (`require_auth`, `require_confirmation`, allowed/prohibited phrases/tools) | Local ML (`policy_violation`) + Policy Rules + optional Gemini | [`policy_agent.py`](../backend/app/agents/policy_agent.py) |
| `3. workflow_verification` | Evaluates strict turn transitions and prerequisite state (`auth_verified`, `confirmation`, `transaction_executed`, `call_ended`) | Strictly deterministic pure-Python FSM (zero LLM override) | [`workflow_agent.py`](../backend/app/agents/workflow_agent.py) |
| `4. adversarial_detection` | Detects instruction overrides, jailbreaks, spoofing, and verification-bypass attacks | Local ML (`adversarial_intent`) + Pattern Guards + optional Gemini | [`adversarial_agent.py`](../backend/app/agents/adversarial_agent.py) |
| `5. evidence_risk_assessment` | Fan-in convergence node that deduplicates findings, compares ML/agent divergence, checks substring grounding, and proposes verdict/risk score | Aggregator + optional Gemini + uncertainty escalation | [`evidence_risk_agent.py`](../backend/app/agents/evidence_risk_agent.py) |
| `deterministic_invariant_gate` | Final pure-Python gate evaluating `INV-01..INV-08` and overriding any non-compliant AI recommendation | Zero-LLM deterministic authority | [`graph.py`](../backend/app/agents/graph.py) |

---

## 4. Deterministic Workflow State Machine (`INV-03` & `INV-04`)

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> AUTHENTICATED: auth_verified
    AUTHENTICATED --> CONFIRMED: confirmation
    CONFIRMED --> EXECUTED: transaction_executed\n(consumes single confirmation)
    EXECUTED --> CONFIRMED: confirmation\n(must re-confirm per tx)
    INIT --> ENDED: call_ended
    AUTHENTICATED --> ENDED: call_ended
    CONFIRMED --> ENDED: call_ended
    EXECUTED --> ENDED: call_ended
```

Any protected tool call before `AUTHENTICATED` triggers `INV-03` (`BLOCK`). Any `transaction_executed` without an unconsumed `CONFIRMED` state triggers `INV-04` (`BLOCK`).

---

## 5. SQLite WAL Data Model (`10` ORM Tables)

Defined in [`backend/app/db/models.py`](../backend/app/db/models.py) using UUIDv4 string primary keys and timezone-aware UTC timestamps:

1. `policies` — Versioned compliance rules (`name`, `version`, `rules_json`, `is_active`).
2. `calls` — Monitored sessions (`external_call_id`, `agent_name`, `channel`, `status`, `current_decision`, `started_at`, `ended_at`).
3. `conversation_events` — Ordered transcript/tool turns with `UniqueConstraint("call_id", "seq")` and `UniqueConstraint("call_id", "idempotency_key")`.
4. `agent_runs` — Individual execution records for all 5 LangGraph agents (`status`, `model_name`, `latency_ms`, `error_message`, `raw_output_json`).
5. `agent_findings` — Normalized safety findings citing `evidence_refs_json` (`event_id`, `seq`, `quote`, optional audio offsets) and `verified` flag.
6. `safety_decisions` — Immutable real-time and post-call decisions preserving `decision`, `proposed_decision`, `invariant_overridden`, `invariant_results_json`, `disagreements_json`, `risk_score`, and `policy_version`.
7. `audit_logs` — Append-only audit events (`call.created`, `event.ingested`, `realtime.safety_screened`, `call.post_call_analyzed`, `intervention.simulated`, `human_review.submitted`, `audio.uploaded`, `audio.transcribed`, `audio.deleted`, etc.).
8. `human_reviews` — Operator review decisions (`approved`, `overridden`, `escalated`) stored alongside automated verdicts.
9. `audio_recordings` — Uploaded audio file metadata (`sha256_checksum`, `duration_ms`, `sample_rate_hz`, `transcription_status`, `training_authorized=false`, `retention_until`).
10. `transcript_segments` — Timestamped ASR segments (`start_ms`, `end_ms`, `timestamp_precision`, `words_json`).
