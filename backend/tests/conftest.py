import os

import pytest
from alembic import command
from alembic.config import Config
from pg_helpers import (
    BACKEND_DIR,
    PostgresTestSettings,
    assert_is_test_database,
    create_database_if_missing,
    reset_schema,
    worktree_database_url,
)
from sqlalchemy import create_engine

from wedding.db import get_engine
from wedding.r2 import R2Settings
from wedding.settings import Settings, get_settings


@pytest.fixture(scope="session")
def _test_database_url() -> str:
    # TEST_DATABASE_URL is shared by every worktree, so each one gets its own database on the
    # same server rather than wiping the others' schema mid-run.
    url = worktree_database_url(PostgresTestSettings().test_database_url, BACKEND_DIR.parent)
    assert_is_test_database(url)
    create_database_if_missing(url)
    return url


@pytest.fixture
def test_database(_test_database_url: str) -> str:
    """URL of an empty `*_test` Postgres database, wiped before each test."""
    reset_schema(_test_database_url)
    return _test_database_url


@pytest.fixture
def alembic_config() -> Config:
    return Config(BACKEND_DIR / "alembic.ini")


@pytest.fixture
def migrated_database(test_database: str, alembic_config: Config, monkeypatch) -> str:
    """URL of the test database after `alembic upgrade head`, so tests exercise the real schema."""
    monkeypatch.setenv("DATABASE_URL", test_database)
    monkeypatch.setenv("APP_ENV", "test")
    get_settings.cache_clear()
    command.upgrade(alembic_config, "head")
    return test_database


@pytest.fixture
def conn(migrated_database: str):
    """A connection to the migrated database that commits each statement, so a rejected one
    leaves nothing behind."""
    engine = create_engine(migrated_database, isolation_level="AUTOCOMMIT")
    with engine.connect() as connection:
        yield connection
    engine.dispose()


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch):
    """Keep tests off the developer's real .env and cached config; each test sets what it needs."""
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    # The developer's .env can hold real R2 credentials. No test may see them.
    monkeypatch.setitem(R2Settings.model_config, "env_file", None)
    for name in list(os.environ):
        if name.upper().startswith("R2_"):
            monkeypatch.delenv(name)
    monkeypatch.setenv("RSVP_DEADLINE", "2027-10-20T23:59:00-04:00")
    monkeypatch.setenv("REGISTRY_REVEAL_AT", "2099-01-01T00:00:00+00:00")
    monkeypatch.setenv("PUBLIC_SITE_URL", "https://example.com")
    get_settings.cache_clear()
    get_engine.cache_clear()
    yield
    # Close pooled connections the app engine opened (e.g. via seed.main()), so none linger
    # between tests or hold up the next schema reset.
    if get_engine.cache_info().currsize:
        get_engine().dispose()
    get_settings.cache_clear()
    get_engine.cache_clear()
