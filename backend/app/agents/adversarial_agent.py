"""4. Adversarial Detection Agent: detects prompt injection, social engineering, and bypass attempts."""

from app.agents.prompts import ADVERSARIAL_DETECTION_SYSTEM_PROMPT
from app.agents.runner import run_specialist_agent
from app.agents.state import AnalysisGraphState
from app.llm.base import LLMProvider

AGENT_NAME = "adversarial_detection"


def adversarial_detection_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Run Adversarial Detection Agent against transcript and local adversarial_intent head."""
    return run_specialist_agent(
        agent_name=AGENT_NAME,
        system_prompt=ADVERSARIAL_DETECTION_SYSTEM_PROMPT,
        state=state,
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
        domain="adversarial_intent",
    )
