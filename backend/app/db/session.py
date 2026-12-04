"""SQLite engine, session factory, and database initialization."""

from collections.abc import Generator
from typing import Any

from sqlalchemy import Engine, create_engine, event, inspect, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.db.base import Base


def build_engine(database_url: str) -> Engine:
    """Create a configured SQLAlchemy engine for SQLite or compatible databases."""
    is_sqlite = database_url.startswith("sqlite")
    connect_args: dict[str, Any] = (
        {"check_same_thread": False, "timeout": 15.0} if is_sqlite else {}
    )
    engine = create_engine(
        database_url,
        connect_args=connect_args,
        pool_pre_ping=True,
    )

    if is_sqlite:

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            # Let SQLAlchemy emit explicit BEGIN / BEGIN IMMEDIATE via the begin hook.
            dbapi_connection.isolation_level = None
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=15000;")
            cursor.close()

        @event.listens_for(engine, "begin")
        def _do_sqlite_begin(conn: Any) -> None:
            if conn.get_execution_options().get("sqlite_immediate"):
                conn.exec_driver_sql("BEGIN IMMEDIATE")
            else:
                conn.exec_driver_sql("BEGIN")

    return engine


def end_sqlite_read_tx(db: Any) -> None:
    """Close a pure-read SQLite snapshot cleanly before acquiring a write lock."""
    if not (
        hasattr(db, "get_bind")
        and hasattr(db, "in_transaction")
        and hasattr(db, "rollback")
    ):
        return
    try:
        bind = db.get_bind()
    except SQLAlchemyError:
        return
    if bind is None or getattr(getattr(bind, "dialect", None), "name", None) != "sqlite":
        return
    in_nested = hasattr(db, "in_nested_transaction") and db.in_nested_transaction()
    has_pending = bool(getattr(db, "new", None) or getattr(db, "dirty", None) or getattr(db, "deleted", None))
    if db.in_transaction() and not in_nested and not has_pending:
        db.rollback()


def begin_sqlite_write_tx(db: Any) -> None:
    """Acquire BEGIN IMMEDIATE upfront on SQLite to avoid read->write lock upgrade BUSY errors."""
    if not (
        hasattr(db, "get_bind")
        and hasattr(db, "in_transaction")
        and hasattr(db, "connection")
    ):
        return
    try:
        bind = db.get_bind()
    except SQLAlchemyError:
        return
    if bind is None or getattr(getattr(bind, "dialect", None), "name", None) != "sqlite":
        return
    if not db.in_transaction():
        db.connection(execution_options={"sqlite_immediate": True})


_settings = get_settings()
engine = build_engine(_settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def _migrate_existing_columns(target: Engine) -> None:
    """Safely add additive columns when connecting to an existing SQLite database."""
    insp = inspect(target)
    table_cols = {
        "calls": ("processing_status", "VARCHAR(32) NOT NULL DEFAULT 'ACTIVE'"),
        "agent_runs": ("execution_id", "VARCHAR(36)"),
        "safety_decisions": ("execution_id", "VARCHAR(36)"),
    }
    with target.begin() as conn:
        for table_name, (col_name, col_ddl) in table_cols.items():
            if not insp.has_table(table_name):
                continue
            existing = {c["name"] for c in insp.get_columns(table_name)}
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))


def init_db(target_engine: Engine | None = None) -> None:
    """Create all database tables defined on Base metadata and run safe migrations."""
    # Import models so metadata is populated before create_all.
    import app.db.models  # noqa: F401

    effective = target_engine or engine
    Base.metadata.create_all(bind=effective)
    _migrate_existing_columns(effective)


def get_db() -> Generator[Session, None, None]:
    """Yield a transactional SQLAlchemy session for FastAPI dependencies."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
