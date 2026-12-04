"""Scoped HMAC-SHA256 authorization and access control for private call audio."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Literal

from app.core.config import Settings
from app.core.exceptions import ForbiddenError, UnauthorizedError

ALLOWED_AUDIO_ROLES: frozenset[str] = frozenset(
    {"operator", "safety_reviewer", "reviewer", "security_lead", "admin"}
)
DENIED_AUDIO_ROLES: frozenset[str] = frozenset(
    {"guest", "viewer", "anonymous", "public", "readonly_external"}
)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(token_part: str) -> bytes:
    padding = "=" * (-len(token_part) % 4)
    return base64.urlsafe_b64decode(token_part + padding)


def _extract_bearer_token(authorization_header: str | None) -> str | None:
    if not authorization_header:
        return None
    parts = authorization_header.strip().split(None, 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def validate_operator_headers(
    *,
    settings: Settings,
    role_header: str | None,
    operator_header: str | None,
    authorization_header: str | None,
    require_explicit_role: bool = False,
) -> tuple[str, str]:
    """Validate operator identity, role permissions, and optional API bearer token."""
    configured_api_token = settings.audio_access_token.strip()
    bearer = _extract_bearer_token(authorization_header)
    if configured_api_token and bearer != configured_api_token:
        raise UnauthorizedError("Valid audio API bearer token is required.")

    normalized_role = (role_header or "").strip().lower()
    if normalized_role in DENIED_AUDIO_ROLES:
        raise ForbiddenError(
            f"Role '{normalized_role}' is not authorized to access call audio recordings."
        )

    if require_explicit_role:
        if normalized_role not in ALLOWED_AUDIO_ROLES:
            raise ForbiddenError(
                "Authorized operator role header (X-Safeflow-Role) is required for audio access."
            )
    elif normalized_role and normalized_role not in ALLOWED_AUDIO_ROLES:
        raise ForbiddenError(f"Unsupported role '{normalized_role}' for audio access.")

    actor = (operator_header or "").strip() or "operator"
    effective_role = normalized_role or "operator"
    return actor[:128], effective_role


def issue_audio_grant_token(
    *,
    settings: Settings,
    call_id: str,
    audio_id: str,
    actor: str,
    role: str,
    scope: Literal["stream", "read"] = "stream",
    ttl_seconds: int | None = None,
) -> tuple[str, int]:
    """Issue a short-lived HMAC-SHA256 grant token bound strictly to a call and recording."""
    now = int(time.time())
    exp = now + (ttl_seconds if ttl_seconds is not None else settings.audio_grant_ttl_seconds)
    payload = {
        "call_id": str(call_id),
        "audio_id": str(audio_id),
        "actor": actor[:64],
        "role": role[:32],
        "scope": scope,
        "iat": now,
        "exp": exp,
    }
    raw_payload = _b64url_encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    sig = hmac.new(
        settings.resolved_audio_signing_secret.encode("utf-8"),
        raw_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{raw_payload}.{_b64url_encode(sig)}", exp


def verify_audio_stream_authorization(
    *,
    settings: Settings,
    call_id: str,
    audio_id: str,
    authorization_header: str | None,
    grant_query: str | None = None,
    role_header: str | None = None,
) -> dict[str, str]:
    """Authorize download/streaming via scoped HMAC grant token or configured static bearer token."""
    normalized_role = (role_header or "").strip().lower()
    if normalized_role in DENIED_AUDIO_ROLES:
        raise ForbiddenError(
            f"Role '{normalized_role}' is not permitted to stream call audio recordings."
        )

    bearer = _extract_bearer_token(authorization_header)
    token = bearer or (grant_query.strip() if grant_query else None)
    if not token:
        raise UnauthorizedError("Audio stream authorization token is missing.")

    configured_api_token = settings.audio_access_token.strip()
    if configured_api_token and hmac.compare_digest(token, configured_api_token):
        return {"actor": "api-token", "role": normalized_role or "operator", "scope": "stream"}

    if "." not in token:
        raise ForbiddenError("Invalid audio playback authorization token format.")

    raw_payload, raw_sig = token.split(".", 1)
    expected_sig = hmac.new(
        settings.resolved_audio_signing_secret.encode("utf-8"),
        raw_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    try:
        provided_sig = _b64url_decode(raw_sig)
    except Exception as exc:
        raise ForbiddenError("Malformed audio authorization signature.") from exc

    if not hmac.compare_digest(expected_sig, provided_sig):
        raise ForbiddenError("Audio authorization signature verification failed.")

    try:
        claims = json.loads(_b64url_decode(raw_payload).decode("utf-8"))
    except Exception as exc:
        raise ForbiddenError("Malformed audio authorization claims.") from exc

    if int(claims.get("exp", 0)) < int(time.time()):
        raise ForbiddenError("Audio authorization token has expired.")

    if claims.get("call_id") != str(call_id) or claims.get("audio_id") != str(audio_id):
        raise ForbiddenError("Audio authorization token is not scoped to this recording.")

    claim_role = str(claims.get("role", "")).lower()
    if claim_role not in ALLOWED_AUDIO_ROLES:
        raise ForbiddenError("Audio token role does not permit recording playback.")

    return {
        "actor": str(claims.get("actor", "operator")),
        "role": claim_role,
        "scope": str(claims.get("scope", "stream")),
    }
