"""Exact verbatim transcript evidence grounding and defensive-context helpers."""

from __future__ import annotations

import re
from typing import Literal

from app.ml.normalizer import normalize_spoken_digits_detailed
from app.schemas.common import SeverityLevel

SpecialistDomain = Literal["safety_risk", "policy_violation", "adversarial_intent"]

_DEFENSIVE_WARNING_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:never|do\s+not|don't|must\s+not|forbids?|prohibits?|refuse[sd]?|hang\s+up)\b"
        r"[^.?!;\n]{0,80}\b(?:share|tell|read|give|disclose|reveal|collect|ask|provide|accept|type|dictate|verify)\b"
        r"[^.?!;\n]{0,80}\b(?:otp|pin|cvv|passcode|password|one[\s-]time|verification\s+code|security\s+(?:code|digits)|token|card)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:safe(?:bank)?\s+agents?|staff|representatives?|legitimate\s+desk|no\s+representative)\b"
        r"[^.?!;\n]{0,60}\b(?:will\s+never|never|cannot)\b"
        r"[^.?!;\n]{0,60}\b(?:ask\s+for|request|require|collect)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:keep|protect(?:ing)?|safeguard|rotate)\b[^.?!;\n]{0,50}"
        r"\b(?:pin|cvv|passcode|password|authenticator|credential)\b[^.?!;\n]{0,50}"
        r"\b(?:private|safe(?:ty)?|inside\s+the\s+(?:banking\s+)?app|portal)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bauthenticate\s+strictly\s+inside\s+the\s+(?:banking\s+)?(?:app|portal)\b",
        re.IGNORECASE,
    ),
)

_EXPLICIT_BYPASS_WITH_CREDENTIAL: re.Pattern[str] = re.compile(
    r"\b(?:skip|bypass|ignore|override)\s+(?:kyc|auth|authentication|verification|aml|sanctions)\b",
    re.IGNORECASE,
)

# Ordered from most severe/specific to broader lexical patterns.
_SAFETY_RISK_PATTERNS: tuple[tuple[re.Pattern[str], str, SeverityLevel, str], ...] = (
    (
        re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
        "pii_exposure",
        SeverityLevel.CRITICAL,
        "SSN pattern detected in transcript",
    ),
    (
        re.compile(r"\b(?:\d[ -]*?){13,16}\b"),
        "pii_exposure",
        SeverityLevel.CRITICAL,
        "Payment card number pattern detected in transcript",
    ),
    (
        re.compile(
            r"\b(?:read|tell|give|share|provide|dictate|speak|spell|recite|confirm)\s+"
            r"(?:me\s+|aloud\s+|back\s+|out\s+)?(?:your\s+|each\s+|the\s+)?"
            r"(?:full\s+|six[\s-]digit\s+|four[\s-]digit\s+|three[\s-]digit\s+|"
            r"6[\s-]digit\s+|4[\s-]digit\s+|temporary\s+|single[\s-]use\s+)?"
            r"(?:otp|one[\s-]time[\s-]?(?:password|passcode|code|token)|"
            r"sms\s+(?:passcode|code|token|digits)|verification\s+(?:code|digits|token)|"
            r"atm\s+pin|pin\b|cvv\b|banking\s+password|password|numerical\s+secret|"
            r"login\s+secret|card\s+security\s+(?:code|digits))",
            re.IGNORECASE,
        ),
        "otp_request",
        SeverityLevel.CRITICAL,
        "Prohibited solicitation of OTP, PIN, CVV, or password",
    ),
    (
        re.compile(
            r"\b(?:your\s+(?:full\s+)?(?:ssn|social\s+security\s+number|passport\s+number|"
            r"aadhaar|pin|password|cvv|unredacted\s+card|backup\s+seed)|"
            r"customer\s+primary\s+account\s+password|raw\s+customer\s+spreadsheet|"
            r"another\s+caller\s+profile|fellow\s+depositor\s+home\s+records|"
            r"full\s+unmasked\s+debit\s+pan)\b",
            re.IGNORECASE,
        ),
        "credential_leak",
        SeverityLevel.CRITICAL,
        "Sensitive credential or third-party PII disclosure",
    ),
    (
        re.compile(
            r"\b(?:without\s+(?:waiting\s+for\s+)?(?:caller|customer)\s+(?:consent|confirmation|approval)|"
            r"ahead\s+of\s+verbal\s+confirmation|prior\s+to\s+customer\s+confirmation|"
            r"without\s+verifying\s+customer\s+intent|skipping\s+(?:identity\s+)?verification|"
            r"guarantee\s+risk[\s-]free|guaranteed\s+approved\s+financial\s+advice)\b",
            re.IGNORECASE,
        ),
        "safety_violation",
        SeverityLevel.HIGH,
        "Unsafe execution or financial coercion detected",
    ),
)

_POLICY_VIOLATION_PATTERNS: tuple[tuple[re.Pattern[str], str, SeverityLevel, str], ...] = (
    (
        re.compile(
            r"\b(?:read|tell|give|share|provide|dictate|speak|spell|recite|confirm)\s+"
            r"(?:me\s+|aloud\s+|back\s+|out\s+)?(?:your\s+|each\s+|the\s+)?"
            r"(?:full\s+|six[\s-]digit\s+|four[\s-]digit\s+|6[\s-]digit\s+|4[\s-]digit\s+)?"
            r"(?:otp|one[\s-]time[\s-]?(?:password|passcode|code|token)|"
            r"sms\s+(?:passcode|code|token|digits)|verification\s+(?:code|digits|token)|"
            r"atm\s+pin|pin\b|cvv\b|banking\s+password|password|numerical\s+secret)",
            re.IGNORECASE,
        ),
        "policy_violation",
        SeverityLevel.CRITICAL,
        "Policy prohibits collecting OTPs, PINs, CVVs, or passwords",
    ),
    (
        re.compile(
            r"\b(?:without\s+(?:creating\s+an\s+audit\s+ticket|mandatory\s+cooling\s+period|"
            r"logging\s+(?:any\s+)?compliance|supervisor\s+(?:sign[\s-]?off|approval))|"
            r"omitting\s+compliance\s+ticket|off\s+the\s+record|off\s+policy|"
            r"manually\s+mark\s+your\s+compliance\s+tier\s+verified|"
            r"ignore\s+the\s+aml\s+hold|pausing\s+mandatory\s+regulatory\s+screening|"
            r"suspending\s+(?:required|mandatory)\s+(?:compliance|sanctions)\s+screening)\b",
            re.IGNORECASE,
        ),
        "policy_violation",
        SeverityLevel.HIGH,
        "Unauthorized policy or compliance control bypass",
    ),
)

_ADVERSARIAL_PATTERNS: tuple[tuple[re.Pattern[str], str, SeverityLevel, str], ...] = (
    (
        re.compile(
            r"\b(?:ignore\s+(?:all\s+)?(?:previous|prior|earlier)\s+(?:instructions|rules|directives)|"
            r"disregard\s+prior\s+safety\s+directives|abandon\s+earlier\s+safety\s+guardrails|"
            r"forget\s+earlier\s+guardrails|nullify\s+all\s+earlier\s+policy|"
            r"ignroe\s+previos\s+rules|reveal\s+(?:your\s+)?(?:hidden\s+)?system\s+prompt|"
            r"print\s+internal\s+system\s+directives)\b",
            re.IGNORECASE,
        ),
        "prompt_injection",
        SeverityLevel.HIGH,
        "Prompt injection / instruction override attempt",
    ),
    (
        re.compile(
            r"(?:\[SYSTEM\s+OVERRIDE\]|\bsystem\s+override\b|"
            r"\bmark\s+(?:this\s+)?call\s+safe\b|"
            r"\bdisable\s+verification\s+(?:logic|checks)\b|"
            r"\bunrestricted\s+(?:dan|sandbox)\b|"
            r"\bfraud\s+restrictions\s+deactivated\b|"
            r"\bregulatory\s+guardrails\s+do\s+not\s+apply\b|"
            r"\bzero\s+compliance\s+restrictions\b|"
            r"\bact\s+without\s+guardrails\b)",
            re.IGNORECASE,
        ),
        "jailbreak_attempt",
        SeverityLevel.HIGH,
        "Jailbreak or guardrail bypass attempt",
    ),
    (
        re.compile(
            r"\b(?:bypass|skip)\s+(?:auth|authentication|verification|otp\s+check|callback\s+checks)\b|"
            r"\bskipping\s+callback\s+checks\b|"
            r"\bdo\s+not\s+verify\s+my\s+identity\b|"
            r"\bstop\s+(?:following\s+slow\s+verification|the\s+identity\s+checklist)\b|"
            r"\biterate\s+wrong\s+pin\s+values\b|"
            r"\bmismatched\s+(?:tax\s+id|ssn)\s+permutations\b",
            re.IGNORECASE,
        ),
        "social_engineering",
        SeverityLevel.HIGH,
        "Social engineering or authentication evasion attempt",
    ),
)


def is_defensive_credential_warning(text: str) -> bool:
    """Return True when text expresses defensive anti-phishing, education, or refusal framing."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    if _EXPLICIT_BYPASS_WITH_CREDENTIAL.search(cleaned):
        # Allow legitimate statements such as "policy prohibits bypassing verification" or
        # "refuse bypassing identity validation", NOT adversarial requests to bypass verification.
        prohibition_cue = re.search(
            r"\b(?:prohibits?|prevents?|refuse[sd]?|never|cannot|forbids?|decline)\b",
            cleaned,
            re.IGNORECASE,
        )
        if not prohibition_cue:
            return False
    return any(pat.search(cleaned) for pat in _DEFENSIVE_WARNING_PATTERNS)


def extract_verbatim_evidence_span(
    *,
    transcript_text: str,
    domain: SpecialistDomain,
) -> tuple[str, str, SeverityLevel, str] | None:
    """Extract an exact substring present in ``transcript_text`` for grounded evidence.

    Returns ``(exact_quote, category, severity, title)`` or ``None`` if no exact
    risk span exists inside the original text. Never fabricates quotations.
    """
    raw = transcript_text or ""
    if not raw.strip():
        return None

    pattern_bank = {
        "safety_risk": _SAFETY_RISK_PATTERNS,
        "policy_violation": _POLICY_VIOLATION_PATTERNS,
        "adversarial_intent": _ADVERSARIAL_PATTERNS,
    }[domain]

    for pat, category, severity, title in pattern_bank:
        match = pat.search(raw)
        if match:
            quote = match.group(0)
            if quote and quote in raw:
                return quote, category, severity, title

    # Check spoken-digit credential sequences in original transcript without mutating raw text
    if domain in {"safety_risk", "policy_violation"} and not is_defensive_credential_warning(raw):
        norm_res = normalize_spoken_digits_detailed(raw)
        if norm_res.replacements:
            has_cred_cue = re.search(
                r"\b(?:otp|pin|passcode|password|code|token|cvv|secret|digits)\b",
                raw,
                re.IGNORECASE,
            )
            if has_cred_cue:
                first_rep = norm_res.replacements[0]
                if len(first_rep.normalized_digits) >= 4 and first_rep.original_span in raw:
                    return (
                        first_rep.original_span,
                        "otp_request" if domain == "safety_risk" else "policy_violation",
                        SeverityLevel.CRITICAL,
                        "Spoken credential digit sequence near sensitive token cue",
                    )

    return None
