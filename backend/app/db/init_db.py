"""Explicit CLI entry point to initialize SAFEFLOW's SQLite database schema."""

from app.core.config import get_settings
from app.db.session import init_db


def main() -> None:
    """Create all database tables for the configured DATABASE_URL."""
    settings = get_settings()
    init_db()
    print(f"Initialized SAFEFLOW database schema at: {settings.database_url}")


if __name__ == "__main__":
    main()
