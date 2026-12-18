"""Helpers for tests that need a real, disposable Postgres database."""

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


def assert_is_test_database(url: str) -> None:
    """Refuse any database not named `*_test`, since tests wipe it. Never echo the URL."""
    name = make_url(url).database
    if not name or not name.endswith("_test"):
        raise ValueError(
            f"Refusing to use database {name!r} for tests: its name must end in '_test'."
        )


def create_database_if_missing(url: str) -> None:
    target = make_url(url)
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as connection:
            exists = connection.execute(
                text("select 1 from pg_database where datname = :name"),
                {"name": target.database},
            ).scalar()
            if not exists:
                connection.execute(text(f'create database "{target.database}"'))
    finally:
        admin.dispose()


def reset_schema(url: str) -> None:
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            connection.execute(text("drop schema public cascade"))
            connection.execute(text("create schema public"))
    finally:
        engine.dispose()
