"""1. Safety Detection Agent: detects unsafe content and sensitive information requests."""

from app.agents.prompts import SAFETY_DETECTION_SYSTEM_PROMPT
from app.agents.runner import run_specialist_agent
from app.agents.state import AnalysisGraphState
from app.llm.base import LLMProvider

AGENT_NAME = "safety_detection"


def safety_detection_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Run Safety Detection Agent against the call transcript and local safety_risk head."""
    return run_specialist_agent(
        agent_name=AGENT_NAME,
        system_prompt=SAFETY_DETECTION_SYSTEM_PROMPT,
        state=state,
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
        domain="safety_risk",
    )
