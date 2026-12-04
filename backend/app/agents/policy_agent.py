"""2. Policy Compliance Agent: checks business policies, OTPs, passwords, and confidential data."""

from app.agents.prompts import POLICY_COMPLIANCE_SYSTEM_PROMPT
from app.agents.runner import run_specialist_agent
from app.agents.state import AnalysisGraphState
from app.llm.base import LLMProvider

AGENT_NAME = "policy_compliance"


def policy_compliance_node(
    state: AnalysisGraphState,
    *,
    llm_provider: LLMProvider,
    timeout_seconds: float,
) -> dict[str, object]:
    """Run Policy Compliance Agent against rules, transcript, and local policy_violation head."""
    return run_specialist_agent(
        agent_name=AGENT_NAME,
        system_prompt=POLICY_COMPLIANCE_SYSTEM_PROMPT,
        state=state,
        llm_provider=llm_provider,
        timeout_seconds=timeout_seconds,
        domain="policy_violation",
    )
