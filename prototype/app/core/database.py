from collections.abc import Generator
import os

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def _resolve_database_url(database_url: str) -> str:
    # Serverless hosts like Vercel have a read-only app directory; use /tmp for relative SQLite files
    if (os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV")) and database_url.startswith("sqlite:///./"):
        filename = database_url.removeprefix("sqlite:///./").lstrip("/") or "hisaab_ai.db"
        return f"sqlite:////tmp/{filename}"
    return database_url


def _make_engine(database_url: str):
    connect_args = {}
    if database_url.startswith("sqlite"):
        connect_args = {"check_same_thread": False}
    eng = create_engine(database_url, connect_args=connect_args, future=True)

    if database_url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


settings = get_settings()
resolved_database_url = _resolve_database_url(settings.database_url)
engine = _make_engine(resolved_database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    import app.models.db_models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    # Safely add new columns to existing local SQLite databases without wiping data
    if resolved_database_url.startswith("sqlite"):
        with engine.begin() as conn:
            cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(deliveries)").fetchall()}
            if "rescheduled_to_date" not in cols:
                conn.exec_driver_sql("ALTER TABLE deliveries ADD COLUMN rescheduled_to_date DATE")
            if "rescheduled_from_date" not in cols:
                conn.exec_driver_sql("ALTER TABLE deliveries ADD COLUMN rescheduled_from_date DATE")
