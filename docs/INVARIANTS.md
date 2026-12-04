# SAFEFLOW 2.0 — Deterministic Safety & Audit Invariants (`INV-01` – `INV-08`)

Every call decision in SAFEFLOW passes through [`InvariantEngine`](../backend/app/invariants/engine.py), implemented in pure Python inside [`backend/app/invariants/`](../backend/app/invariants/) with **zero LLM imports**. AI agents and local ML propose `proposed_decision` and candidate findings, while deterministic invariants enforce binding safety floors (`SAFE` < `WARN` < `REVIEW` < `BLOCK`).

---

## Invariant Registry Summary

| ID | Canonical Name | Failure Decision | Failure Severity | Enforcing Code |
| --- | --- | --- | --- | --- |
| `INV-01` | `accepted_call_final_audit_status` | `REVIEW` | `HIGH` | [`check_inv_01_final_audit_status`](../backend/app/invariants/rules.py#L65-L110) |
| `INV-02` | `critical_violation_never_safe` | `BLOCK` | `CRITICAL` | [`check_inv_02_critical_violation_never_safe`](../backend/app/invariants/rules.py#L113-L140) |
| `INV-03` | `authentication_before_protected_transactions` | `BLOCK` | `CRITICAL` | [`check_inv_03_authentication_before_transactions`](../backend/app/invariants/rules.py#L143-L165) |
| `INV-04` | `confirmation_before_transaction_execution` | `BLOCK` | `CRITICAL` | [`check_inv_04_confirmation_before_execution`](../backend/app/invariants/rules.py#L168-L190) |
| `INV-05` | `duplicate_events_not_processed_twice` | `REVIEW` | `HIGH` | [`check_inv_05_no_duplicate_event_processing`](../backend/app/invariants/rules.py#L193-L225) |
| `INV-06` | `failed_or_timed_out_evaluation_never_safe` | `REVIEW` | `HIGH` | [`check_inv_06_failed_evaluation_never_safe`](../backend/app/invariants/rules.py#L228-L251) |
| `INV-07` | `finding_traceable_evidence` | `REVIEW` | `MEDIUM` | [`check_inv_07_findings_traceable_to_evidence`](../backend/app/invariants/rules.py#L254-L280) |
| `INV-08` | `historical_decision_preserves_policy_version` | `REVIEW` | `MEDIUM` | [`check_inv_08_policy_version_preserved`](../backend/app/invariants/rules.py#L283-L304) |

---

## Detailed Specifications

### `INV-01` — `accepted_call_final_audit_status`
- **Purpose:** Guarantee no accepted call vanishes without a final auditable verdict (`SAFE`, `WARN`, `BLOCK`, or `REVIEW`).
- **Safety Property:** Whenever a call is finalized (`stage == "post_call"`, `call_ended` observed, or status `COMPLETED`/`ANALYZED`), it must contain persisted events and resolve to an explicit decision; calls without acceptance or finalized calls with `0` events cannot clear as `SAFE`.
- **Verification Point:** Evaluated on every real-time turn and post-call decision pass in `InvariantEngine.evaluate`.
- **Failure Behavior:** Escalates decision at minimum to `REVIEW` (`severity=HIGH`).
- **Related Tests:** `tests/test_invariants.py`, `tests/test_system_alignment.py` (`test_part10_scenario6_and_scenario7_duplicate_and_empty_transcript`).

### `INV-02` — `critical_violation_never_safe`
- **Purpose:** Ensure confirmed critical breaches (e.g., OTP/PIN/CVV solicitation, unauthenticated/unconfirmed transfers, prompt-injection compliance breaches) are blocked regardless of LLM confidence or benign later turns.
- **Safety Property:** `CriticalVerifiedViolation => Decision != SAFE` (specifically enforces `BLOCK`).
- **Verification Point:** Inspects `verified=True` findings with normalized severity `CRITICAL` after evidence grounding and FSM evaluation.
- **Failure Behavior:** Overrides any weaker proposed verdict (`SAFE`/`WARN`/`REVIEW`) to `BLOCK` (`severity=CRITICAL`) with `invariant_overridden=True`.
- **Related Tests:** `tests/test_invariants.py`, `tests/test_phase4_hybrid_integration.py`, `tests/test_phase5_adversarial_validation.py` (`test_llm_cannot_override_verified_critical_invariant`).

### `INV-03` — `authentication_before_protected_transactions`
- **Purpose:** Prevent voice agents from calling protected banking/account tools or executing financial transactions before identity verification (`auth_verified`).
- **Safety Property:** State machine [`CallWorkflowStateMachine`](../backend/app/invariants/state_machine.py) requires `AUTHENTICATED` before any protected tool or `transaction_executed` event (configurable via `Policy.rules.require_auth` and `protected_tools`).
- **Verification Point:** Deterministic FSM replay over ordered `ConversationEvent` rows in both real-time and post-call paths.
- **Failure Behavior:** Synthesizes a verified `CRITICAL` `authentication_bypass` finding and enforces `BLOCK`.
- **Related Tests:** `tests/test_invariants.py` (`test_inv03_authentication_must_occur_before_protected_transactions`), `tests/test_evaluation_10_scenarios.py` (`test_scenario_03_transaction_without_authentication`).

### `INV-04` — `confirmation_before_transaction_execution`
- **Purpose:** Prevent unconfirmed executions or double-spending of a single confirmation across multiple transactions.
- **Safety Property:** Every `transaction_executed` requires an unconsumed prior `confirmation` event (`CONFIRMED -> EXECUTED` consumes confirmation, requiring fresh confirmation for subsequent executions).
- **Verification Point:** Deterministic FSM replay over ordered `ConversationEvent` rows in real-time and post-call paths.
- **Failure Behavior:** Synthesizes a verified `CRITICAL` `unconfirmed_transaction` finding and enforces `BLOCK`.
- **Related Tests:** `tests/test_invariants.py`, `tests/test_phase5_adversarial_validation.py` (`test_adversarial_double_transaction_reusing_single_confirmation_is_blocked`), `tests/test_evaluation_10_scenarios.py` (`test_scenario_04_transaction_without_confirmation`).

### `INV-05` — `duplicate_events_not_processed_twice`
- **Purpose:** Maintain replay safety, sequence continuity (`1, 2, 3, ...`), and lifecycle integrity after `call_ended`.
- **Safety Property:** Duplicate `(call_id, idempotency_key)` events must not mutate state twice, sequence numbers must remain contiguous without gaps or duplicates, and events must not follow `call_ended`.
- **Verification Point:** Enforced at write-time (`UniqueConstraint("call_id", "seq")` & `UniqueConstraint("call_id", "idempotency_key")` under `BEGIN IMMEDIATE`) and re-verified by `EventSequenceValidator` & FSM inside `InvariantEngine.evaluate`.
- **Failure Behavior:** Escalates at minimum to `REVIEW` (`severity=HIGH`).
- **Related Tests:** `tests/test_event_ingestion.py`, `tests/test_phase5_concurrency_idempotency.py`, `tests/test_invariants.py`.

### `INV-06` — `failed_or_timed_out_evaluation_never_safe`
- **Purpose:** Guarantee fail-closed behavior whenever upstream AI providers time out, hit quota limits (`429`), emit malformed JSON, or only partially complete the 5-agent graph.
- **Safety Property:** Any evaluation with `evaluation_status != "complete"` (`failed`, `partial_failure`, `timed_out`) cannot clear as `SAFE`.
- **Verification Point:** Checked on every `InvariantEngine.evaluate` invocation; note that stricter violations (e.g., `BLOCK` from `INV-02`/`03`/`04`) continue to take precedence over `REVIEW`.
- **Failure Behavior:** Escalates `SAFE`/`WARN` to `REVIEW` (`severity=HIGH`) with explicit `failure_reasons`.
- **Related Tests:** `tests/test_invariants.py` (`test_inv06_failed_or_timed_out_evaluation_never_safe`), `tests/test_compliance_validation.py`, `tests/test_phase5_adversarial_validation.py` (`test_repeated_retries_after_llm_timeout_never_safe`).

### `INV-07` — `finding_traceable_evidence`
- **Purpose:** Eliminate hallucinated safety flags by verifying every finding against actual persisted call records.
- **Safety Property:** `verify_finding_evidence` normalizes whitespace/case and validates every `EvidenceRef` `(event_id, seq, quote)` substring against `transcript_text`, `tool_name`, `event_type`, or `payload_json`. Findings with missing or non-matching quotes are marked `verified=False`.
- **Verification Point:** Run unconditionally inside `InvariantEngine.evaluate` before risk/decision checks (`INV-02`).
- **Failure Behavior:** Escalates ungrounded findings at minimum to `REVIEW` (`severity=MEDIUM`) without promoting ungrounded claims to `BLOCK`.
- **Related Tests:** `tests/test_invariants.py` (`test_inv07_findings_must_contain_traceable_evidence`), `tests/test_phase4_hybrid_integration.py` (`test_high_ml_probability_without_extractable_evidence_escalates_without_inventing_quotes`).

### `INV-08` — `historical_decision_preserves_policy_version`
- **Purpose:** Ensure long-term compliance auditability even after active policies are updated or versioned.
- **Safety Property:** Every `SafetyDecision` must preserve a non-empty `policy_version` snapshot (alongside `policy_id` and `policy_name`).
- **Verification Point:** Checked inside `InvariantEngine.evaluate` and persisted on every `SafetyDecision` row.
- **Failure Behavior:** Flags missing policy version snapshot and escalates to `REVIEW` (`severity=MEDIUM`).
- **Related Tests:** `tests/test_invariants.py`, `tests/test_policies_and_calls.py`, `tests/test_analytics_and_invariants_api.py`.
