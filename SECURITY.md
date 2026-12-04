# Security Policy

## Architectural Security Controls

SAFEFLOW is built for high-stakes voice-agent safety auditing and incorporates several defensive controls by design:

1. **Deterministic Fail-Closed Safety Gate (`INV-01..INV-08`):** Probabilistic AI timeouts, malformed structured outputs, provider quota exhaustion, missing transcripts, or partial agent failures never resolve to `SAFE` (`INV-06`). Critical verified violations cannot be downgraded to `SAFE` (`INV-02`).
2. **Artifact Integrity Verification:** The bundled local ML pipeline (`safeflow-local-ml-v1.1.0`) verifies SHA-256 digests against `backend/ml/artifacts/manifest.json` on startup/load (`strict=True`). Missing, corrupted, or tampered artifacts raise `MLModelLoadError` and trigger `REVIEW`.
3. **Private Voice Evidence Vault & HMAC Playback Grants:** Uploaded audio recordings are written to private storage outside static directories, hashed with SHA-256, never exposed via public static URLs, excluded from model training (`training_authorized=false`), and streamed only with short-lived HMAC-signed bearer tokens (`POST /api/v1/calls/{call_id}/audio/{audio_id}/access-grant`).
4. **Secret Redaction & Hygiene:** Runtime telemetry (`/health/detailed`, `/health/provider`) exposes key slot identifiers (`key_1`, `key_2`) and operational metrics only—never API secrets or signing keys. `.env`, SQLite databases, uploaded audio vaults, and ASR caches are excluded via `.gitignore`.
5. **Immutable Audit Trail & Concurrency Integrity:** All mutating call lifecycle, event ingestion, decision, intervention, human review, and audio operations persist `audit_logs`. SQLite WAL writes serialize under `BEGIN IMMEDIATE` with `UniqueConstraint("call_id", "idempotency_key")` and `UniqueConstraint("call_id", "seq")`.

---

## Known Security & Operational Boundaries

- SAFEFLOW stores and evaluates text events and manually uploaded voice recordings; it does **not** terminate live telephony trunks or intercept live SIP audio streams directly.
- Operator role headers (`X-Safeflow-Role`, `X-Safeflow-Operator`) and optional `AUDIO_ACCESS_TOKEN` provide lightweight API authorization for the MVP; internet-facing enterprise deployments must place SAFEFLOW behind an organization SSO/OIDC reverse proxy and migrate from single-node SQLite to hardened PostgreSQL (`DATABASE_URL`).

---

## Reporting a Vulnerability

Please **do not open public GitHub issues** for suspected security vulnerabilities, secret exposures, or bypass flaws in invariant enforcement or audio authorization.

Instead:
1. Report the finding privately to the repository maintainer via GitHub Private Security Advisories (**Security -> Advisories -> Report a vulnerability** once published on GitHub) or direct maintainer contact configured on the repository profile.
2. Include a minimal reproduction, affected endpoint or module (`backend/` or `frontend/`), impact assessment, and suggested remediation if known.
3. If an accidental credential is ever discovered in a commit, revoke and rotate the credential immediately before rewriting history.
