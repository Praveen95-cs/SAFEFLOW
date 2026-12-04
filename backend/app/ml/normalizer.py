"""Pure-Python deterministic spoken-number normalizer preserving original transcript quotes."""

from __future__ import annotations

import re
from dataclasses import dataclass

STRICT_DIGIT_WORDS: dict[str, str] = {
    "zero": "0",
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
}

NUMERIC_PREFIX_CUES: frozenset[str] = frozenset(
    {
        "code",
        "cvv",
        "dial",
        "digit",
        "digits",
        "enter",
        "ext",
        "extension",
        "key",
        "num",
        "number",
        "option",
        "otp",
        "passcode",
        "pin",
        "press",
        "select",
    }
)

CARDINAL_MODIFIERS: frozenset[str] = frozenset(
    {
        "twenty",
        "thirty",
        "forty",
        "fifty",
        "sixty",
        "seventy",
        "eighty",
        "ninety",
        "hundred",
        "thousand",
        "million",
        "billion",
    }
)

_TOKEN_RE = re.compile(r"[A-Za-z0-9]+|[^\w\s]+|\s+")


@dataclass(frozen=True)
class SpokenDigitReplacement:
    """Audit record of one spoken-digit sequence replacement (non-destructive)."""

    original_span: str
    normalized_digits: str
    start_char: int
    end_char: int


@dataclass(frozen=True)
class NormalizationResult:
    """Pair of untouched original text and normalized text for downstream feature extraction."""

    original_text: str
    normalized_text: str
    replacements: tuple[SpokenDigitReplacement, ...]


def _is_run_separator(tok: str) -> bool:
    return tok.isspace() or tok == "-"


def _token_digit_value(tok: str, *, allow_oh: bool) -> str | None:
    low = tok.lower()
    if low in STRICT_DIGIT_WORDS:
        return STRICT_DIGIT_WORDS[low]
    if allow_oh and low == "oh":
        return "0"
    if tok.isdigit():
        return tok
    return None


def normalize_spoken_digits_detailed(text: str) -> NormalizationResult:
    """Normalize spoken digit sequences without mutating the original transcript."""
    if not text:
        return NormalizationResult(original_text=text, normalized_text=text, replacements=())

    tokens: list[tuple[int, int, str]] = [
        (m.start(), m.end(), m.group(0)) for m in _TOKEN_RE.finditer(text)
    ]

    output_parts: list[str] = []
    replacements: list[SpokenDigitReplacement] = []
    idx = 0
    n = len(tokens)

    while idx < n:
        start_char, end_char, tok = tokens[idx]
        low = tok.lower()

        # Check previous meaningful word (ignoring whitespace) for cardinal modifiers
        prev_word = ""
        k = idx - 1
        while k >= 0 and tokens[k][2].isspace():
            k -= 1
        if k >= 0:
            prev_word = tokens[k][2].lower()

        # If preceded by cardinal multiplier ("twenty one", "hundred four"), leave untouched.
        if prev_word in CARDINAL_MODIFIERS:
            output_parts.append(tok)
            idx += 1
            continue

        # Attempt to collect a multi-token digit run (word digits, 'oh', or numeric digits)
        first_val = _token_digit_value(tok, allow_oh=True)
        if first_val is not None:
            run_end_idx = idx
            run_items: list[tuple[int, str, str]] = [(idx, tok, first_val)]
            probe = idx + 1
            while probe + 1 < n and _is_run_separator(tokens[probe][2]):
                # Single space or single hyphen bridges digit words; newlines do not.
                sep = tokens[probe][2]
                if "\n" in sep or "\r" in sep:
                    break
                nxt_tok = tokens[probe + 1][2]
                nxt_val = _token_digit_value(nxt_tok, allow_oh=True)
                if nxt_val is None:
                    break
                run_items.append((probe + 1, nxt_tok, nxt_val))
                run_end_idx = probe + 1
                probe += 2

            has_strict_or_num = any(
                item_tok.lower() in STRICT_DIGIT_WORDS or item_tok.isdigit()
                for _, item_tok, _ in run_items
            )
            has_spoken_word = any(
                item_tok.lower() in STRICT_DIGIT_WORDS or item_tok.lower() == "oh"
                for _, item_tok, _ in run_items
            )

            # Case 1: Multi-token sequence (>= 2 digit elements, at least one spoken & one non-'oh')
            if len(run_items) >= 2 and has_strict_or_num and has_spoken_word:
                # Guard against malformed "two hundred" where run stopped before "hundred"
                after_idx = run_end_idx + 1
                while after_idx < n and tokens[after_idx][2].isspace():
                    after_idx += 1
                next_word = tokens[after_idx][2].lower() if after_idx < n else ""

                if next_word not in CARDINAL_MODIFIERS:
                    merged_digits = "".join(val for _, _, val in run_items)
                    span_start = tokens[idx][0]
                    span_end = tokens[run_end_idx][1]
                    orig_span = text[span_start:span_end]
                    output_parts.append(merged_digits)
                    replacements.append(
                        SpokenDigitReplacement(
                            original_span=orig_span,
                            normalized_digits=merged_digits,
                            start_char=span_start,
                            end_char=span_end,
                        )
                    )
                    idx = run_end_idx + 1
                    continue

            # Case 2: Individual strict spoken digit explicitly cued ("option four", "press one")
            if low in STRICT_DIGIT_WORDS and prev_word in NUMERIC_PREFIX_CUES:
                after_idx = idx + 1
                while after_idx < n and tokens[after_idx][2].isspace():
                    after_idx += 1
                next_word = tokens[after_idx][2].lower() if after_idx < n else ""
                if next_word not in CARDINAL_MODIFIERS:
                    digit = STRICT_DIGIT_WORDS[low]
                    output_parts.append(digit)
                    replacements.append(
                        SpokenDigitReplacement(
                            original_span=tok,
                            normalized_digits=digit,
                            start_char=start_char,
                            end_char=end_char,
                        )
                    )
                    idx += 1
                    continue

        output_parts.append(tok)
        idx += 1

    return NormalizationResult(
        original_text=text,
        normalized_text="".join(output_parts),
        replacements=tuple(replacements),
    )


def normalize_spoken_digits(text: str) -> str:
    """Return normalized text with spoken digit sequences converted, leaving input immutable."""
    return normalize_spoken_digits_detailed(text).normalized_text
