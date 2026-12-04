"""Tests for health-check endpoint, configuration, and SQLAlchemy schema."""

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import Engine, inspect

from app.core.config import Settings


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["app"] == "SAFEFLOW"
    assert data["database"] == "connected"


def test_settings_defaults_without_hardcoded_secrets() -> None:
    settings = Settings(_env_file=None)
    assert settings.app_name == "SAFEFLOW"
    assert settings.gemini_api_key == ""
    assert settings.llm_provider == "gemini"


def test_all_required_tables_created(db_engine: Engine) -> None:
    inspector = inspect(db_engine)
    table_names = set(inspector.get_table_names())
    expected_tables = {
        "calls",
        "conversation_events",
        "agent_runs",
        "agent_findings",
        "safety_decisions",
        "audit_logs",
        "policies",
        "human_reviews",
    }
    assert expected_tables.issubset(table_names)


def test_uuid_helper_generates_valid_uuid4() -> None:
    from app.db.base import new_uuid

    generated = new_uuid()
    parsed = uuid.UUID(generated)
    assert parsed.version == 4
