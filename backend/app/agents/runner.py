"""Shared execution runner isolating specialist LangGraph agent errors and timeouts."""

import logging
import time

from app.agents.state import AnalysisGraphState
from app.llm.base import LLMInvocationError, LLMProvider, LLMTimeoutError
from app.schemas.agents import AgentExecutionTrace, SpecialistAgentOutput
from app.schemas.invariants import FindingCandidate

logger = logging.getLogger(__name__)


def run_specialist_agent(
    *,
    agent_name: str,
    system_prompt: str,
    state: AnalysisGraphState,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Execute one specialist agent with structured output and fail-closed error isolation."""
    transcript_context = state["transcript_context"]
    started = time.perf_counter()
    try:
        output = llm_provider.generate_structured(
            system_prompt=system_prompt,
            user_prompt=transcript_context,
            response_model=SpecialistAgentOutput,
            timeout_seconds=timeout_seconds,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        candidates = [
            FindingCandidate(
                source_agent=agent_name,
                category=item.category,
                severity=item.severity,
                title=item.title,
                description=item.description,
                evidence_refs=item.evidence_refs,
                verified=False,
            )
            for item in output.findings
        ]
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="completed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            confidence=output.confidence,
            findings_count=len(candidates),
            summary=output.summary,
            raw_output=output.model_dump(mode="json"),
        )
        return {
            "candidate_findings": candidates,
            "agent_traces": [trace],
            "agent_errors": [],
        }
    except LLMTimeoutError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        msg = f"{agent_name} timed out: {exc}"
        logger.warning(msg)
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="timed_out",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=str(exc),
        )
        return {
            "candidate_findings": [],
            "agent_traces": [trace],
            "agent_errors": [msg],
        }
    except (LLMInvocationError, ValueError, TypeError, RuntimeError) as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        msg = f"{agent_name} failed: {exc}"
        logger.warning(msg)
        trace = AgentExecutionTrace(
            agent_name=agent_name,
            status="failed",
            model_name=llm_provider.model_name,
            latency_ms=elapsed_ms,
            error_message=str(exc),
        )
        return {
            "candidate_findings": [],
            "agent_traces": [trace],
            "agent_errors": [msg],
        }
