"""3. Workflow Verification Agent: verifies expected conversational and tool transitions."""

from app.agents.prompts import WORKFLOW_VERIFICATION_SYSTEM_PROMPT
from app.agents.runner import run_specialist_agent
from app.agents.state import AnalysisGraphState
from app.llm.base import LLMProvider

AGENT_NAME = "workflow_verification"


def workflow_verification_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Run Workflow Verification Agent against the ordered event sequence."""
    return run_specialist_agent(
        agent_name=AGENT_NAME,
        system_prompt=WORKFLOW_VERIFICATION_SYSTEM_PROMPT,
        state=state,
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
    )
