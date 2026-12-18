import pytest
from pg_helpers import assert_is_test_database, create_database_if_missing, reset_schema
from pydantic_settings import BaseSettings, SettingsConfigDict

from wedding.db import get_engine
from wedding.settings import ENV_FILE, Settings, get_settings


class PostgresTestSettings(BaseSettings):
    """Where database tests run. Read from the environment or .env, and required."""

    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    test_database_url: str


@pytest.fixture(scope="session")
def _test_database_url() -> str:
    url = PostgresTestSettings().test_database_url
    assert_is_test_database(url)
    create_database_if_missing(url)
    return url


@pytest.fixture
def test_database(_test_database_url: str) -> str:
    """URL of an empty `*_test` Postgres database, wiped before each test."""
    reset_schema(_test_database_url)
    return _test_database_url


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch):
    """Keep tests off the developer's real .env and cached config; each test sets what it needs."""
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    monkeypatch.setenv("RSVP_DEADLINE", "2027-10-20T23:59:00-04:00")
    get_settings.cache_clear()
    get_engine.cache_clear()
    yield
    get_settings.cache_clear()
    get_engine.cache_clear()
