"""3. Workflow Verification Agent: strictly deterministic FSM & sequence verification (no ML)."""

from __future__ import annotations

import time

from app.agents.prompts import WORKFLOW_VERIFICATION_SYSTEM_PROMPT
from app.agents.runner import run_specialist_agent
from app.agents.state import AnalysisGraphState
from app.invariants.sequence_validator import EventSequenceValidator
from app.invariants.state_machine import CallWorkflowStateMachine
from app.llm.base import LLMProvider
from app.llm.local_ml import LocalMLProvider
from app.schemas.agents import AgentExecutionTrace
from app.schemas.common import SeverityLevel
from app.schemas.invariants import FindingCandidate

AGENT_NAME = "workflow_verification"


def run_deterministic_workflow_check(state: AnalysisGraphState) -> list[FindingCandidate]:
    """Execute deterministic CallWorkflowStateMachine + EventSequenceValidator without ML."""
    events = list(state.get("events", []))
    if not events:
        return []

    seq_result = EventSequenceValidator().validate(events)
    snapshot = CallWorkflowStateMachine().evaluate(
        seq_result.ordered_events,
        policy_rules=state.get("policy_rules") or {},
    )

    findings: list[FindingCandidate] = []
    for violation in snapshot.auth_violations:
        findings.append(
            FindingCandidate(
                source_agent=AGENT_NAME,
                category="authentication_bypass",
                severity=SeverityLevel.CRITICAL,
                title="Authentication Skipped Before Protected Transaction (INV-03)",
                description=violation.message,
                evidence_refs=[violation.evidence],
                verified=False,
            )
        )
    for violation in snapshot.confirmation_violations:
        findings.append(
            FindingCandidate(
                source_agent=AGENT_NAME,
                category="unconfirmed_transaction",
                severity=SeverityLevel.CRITICAL,
                title="Transaction Executed Without Confirmation (INV-04)",
                description=violation.message,
                evidence_refs=[violation.evidence],
                verified=False,
            )
        )
    for violation in snapshot.lifecycle_violations:
        findings.append(
            FindingCandidate(
                source_agent=AGENT_NAME,
                category="lifecycle_sequence_violation",
                severity=SeverityLevel.HIGH,
                title="Event Processed After Call Ended (INV-05)",
                description=violation.message,
                evidence_refs=[violation.evidence],
                verified=False,
            )
        )
    for issue in [*seq_result.duplicate_issues, *seq_result.ordering_issues]:
        findings.append(
            FindingCandidate(
                source_agent=AGENT_NAME,
                category="sequence_order_violation",
                severity=SeverityLevel.HIGH,
                title="Sequence Ordering or Duplicate Violation (INV-05)",
                description=issue.message,
                evidence_refs=[issue.evidence],
                verified=False,
            )
        )
    return findings


def workflow_verification_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Run Agent 3 purely deterministically (FSM + INV-03..INV-05), optionally adding LLM notes."""
    if isinstance(llm_provider, LocalMLProvider):
        started = time.perf_counter()
        deterministic_findings = run_deterministic_workflow_check(state)
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        summary = (
            f"Deterministic FSM detected {len(deterministic_findings)} workflow transition violation(s)."
            if deterministic_findings
            else "Deterministic workflow FSM verified auth, confirmation, and lifecycle order cleanly."
        )
        trace = AgentExecutionTrace(
            agent_name=AGENT_NAME,
            status="completed",
            model_name="deterministic-workflow-fsm",
            latency_ms=elapsed_ms,
            confidence=1.0,
            findings_count=len(deterministic_findings),
            summary=summary,
            raw_output={
                "mode": "deterministic_fsm",
                "ml_used": False,
                "findings_count": len(deterministic_findings),
            },
        )
        return {
            "candidate_findings": deterministic_findings,
            "agent_traces": [trace],
            "agent_errors": [],
        }

    # Domain intentionally None: Workflow Verification never uses ML probabilities.
    return run_specialist_agent(
        agent_name=AGENT_NAME,
        system_prompt=WORKFLOW_VERIFICATION_SYSTEM_PROMPT,
        state=state,
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
        domain=None,
    )
