# Contributing to SAFEFLOW 2.0

Thank you for contributing to **SAFEFLOW 2.0** (AI Voice Agent Safety & Invariant Verification Platform). Please follow these engineering conventions to preserve deterministic safety guarantees and full test reproducibility.

---

## Non-Negotiable Architecture Rules

1. **Preserve Deterministic Authority:** AI agents and local ML models (`backend/app/agents/`, `backend/app/ml/`) propose findings and risk scores only. Final authority lives strictly in `backend/app/invariants/` (`INV-01` through `INV-08`), which must have **zero LLM imports**.
2. **Never Fabricate Evidence:** Any `verified=True` finding must cite an exact persisted `(event_id, seq, quote)` substring and, when audio-backed, a genuine speech timestamp (`start_ms`, `end_ms`). Fail closed to `REVIEW` (`INV-06` / `INV-07`) when evidence or provider responses are missing or invalid.
3. **Preserve All 5 Agents:** Keep `safety_detection`, `policy_compliance`, `workflow_verification`, `adversarial_detection`, and `evidence_risk_assessment` independently testable and traceable via `agent_runs`.
4. **Offline-First Compatibility:** Changes must keep `LLM_PROVIDER=local_ml` working end-to-end with zero external API keys, and must not break `make run` / `python -m benchmarks.sample_evaluate`.
5. **No Secret Commits:** Never commit `.env`, API keys, SQLite database files, audio vault contents, or downloaded ASR weights.

---

## Development Setup

### Prerequisites
- Python `3.12+` (`uv` recommended)
- Node.js `20+` or `24+` with `npm`
- Optional: Docker & Docker Compose

### Local Bootstrap

```bash
cp .env.example .env

# Backend dependencies (locked)
cd backend
uv pip install --system -r requirements.lock
# Windows workspace alternative:
# uv pip install --target .packages -r requirements.lock

# Initialize SQLite WAL schema (10 tables)
python -m app.db.init_db

# Frontend dependencies
cd ../frontend
npm ci
```

---

## Verification & Coding Standards

Run all quality gates before opening a pull request:

```bash
# Backend linting & unit/integration suites (offline)
cd backend
python -m ruff check app tests benchmarks ml
python -m pytest -v

# Frontend typecheck, unit tests & production build
cd ../frontend
npm run typecheck
npm test
npm run build
```

### Style Guidelines
- **Python (`backend/`):** Python 3.12 type annotations, Ruff (`line-length = 100`), Pydantic v2 strict models (`extra="forbid"`), parameterized SQLAlchemy 2.x queries, explicit `BEGIN IMMEDIATE` write boundaries for SQLite WAL safety.
- **TypeScript (`frontend/`):** Strict TypeScript (`tsc --noEmit`), accessible semantic HTML, responsive layout supporting light/dark CSS tokens, and honest UI labels when backend components are unavailable or degraded.

---

## Pull Request Checklist

- [ ] No changes weaken `INV-01..INV-08`, fail-closed `REVIEW` gates, or SHA-256 ML bundle verification.
- [ ] New API endpoints have strict Pydantic schemas and `audit_logs` coverage where state mutates.
- [ ] `ruff check`, `pytest`, `npm run typecheck`, `npm test`, and `npm run build` pass cleanly.
- [ ] Documentation under `docs/` and `.env.example` stay aligned with implementation.
