from datetime import UTC, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from wedding.settings import Settings


@pytest.mark.parametrize(
    ("missing", "field"),
    [
        ("DATABASE_URL", "database_url"),
        ("APP_ENV", "app_env"),
        ("RSVP_DEADLINE", "rsvp_deadline"),
        ("REGISTRY_REVEAL_AT", "registry_reveal_at"),
        ("PUBLIC_SITE_URL", "public_site_url"),
    ],
)
def test_missing_required_setting_fails_loudly(monkeypatch, missing, field):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.delenv(missing)

    with pytest.raises(ValidationError, match=field):
        Settings(_env_file=None)


def test_loads_settings_from_environment(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")

    settings = Settings(_env_file=None)

    assert settings.database_url == "sqlite://"
    assert settings.app_env == "test"


def test_loads_rsvp_deadline_as_a_timezone_aware_datetime(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("RSVP_DEADLINE", "2027-10-20T23:59:00-04:00")

    deadline = Settings(_env_file=None).rsvp_deadline

    assert deadline == datetime(2027, 10, 21, 3, 59, tzinfo=UTC)
    assert deadline.utcoffset() == timezone(timedelta(hours=-4)).utcoffset(None)


def test_rejects_a_rsvp_deadline_without_a_timezone(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("RSVP_DEADLINE", "2027-10-20T23:59:00")

    with pytest.raises(ValidationError, match="rsvp_deadline"):
        Settings(_env_file=None)


def test_loads_registry_reveal_at_as_a_timezone_aware_datetime(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("REGISTRY_REVEAL_AT", "2099-01-01T00:00:00-04:00")

    reveal_at = Settings(_env_file=None).registry_reveal_at

    assert reveal_at == datetime(2099, 1, 1, 4, 0, tzinfo=UTC)
    assert reveal_at.utcoffset() == timezone(timedelta(hours=-4)).utcoffset(None)


def test_rejects_a_registry_reveal_at_without_a_timezone(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("REGISTRY_REVEAL_AT", "2099-01-01T00:00:00")

    with pytest.raises(ValidationError, match="registry_reveal_at"):
        Settings(_env_file=None)


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgres://u:pw@host:5432/db", "postgresql+psycopg://u:pw@host:5432/db"),
        ("postgresql://u:pw@host:5432/db", "postgresql+psycopg://u:pw@host:5432/db"),
        ("postgresql+psycopg://u:pw@host:5432/db", "postgresql+psycopg://u:pw@host:5432/db"),
        ("sqlite://", "sqlite://"),
    ],
)
def test_database_url_uses_the_psycopg_3_driver(monkeypatch, given, expected):
    # Render hands out plain postgresql:// URLs; SQLAlchemy would read that as psycopg2,
    # which isn't installed.
    monkeypatch.setenv("DATABASE_URL", given)
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("RSVP_DEADLINE", "2027-10-20T23:59:00-04:00")

    assert Settings(_env_file=None).database_url == expected


def _site_url_env(monkeypatch, url, app_env="test"):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", app_env)
    monkeypatch.setenv("PUBLIC_SITE_URL", url)


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("https://example.com", "https://example.com"),
        ("https://example.com/", "https://example.com"),
        ("http://localhost:3000", "http://localhost:3000"),
    ],
)
def test_public_site_url_has_no_trailing_slash(monkeypatch, given, expected):
    _site_url_env(monkeypatch, given)

    assert Settings(_env_file=None).public_site_url == expected


@pytest.mark.parametrize(
    "bad",
    [
        "https://example.com/wedding",
        "https://example.com?x=1",
        "https://example.com/#top",
        "example.com",
        "ftp://example.com",
        "https://",
        "",
        "https://user:pw@example.com",
        "https://example.com:abc",
        "https://example.com?",
        "https://example.com#",
    ],
)
def test_rejects_a_public_site_url_that_is_not_a_bare_origin(monkeypatch, bad):
    _site_url_env(monkeypatch, bad)

    with pytest.raises(ValidationError, match="public_site_url"):
        Settings(_env_file=None)


@pytest.mark.parametrize("app_env", ["production", "staging"])
def test_rejects_an_http_public_site_url_outside_development(monkeypatch, app_env):
    _site_url_env(monkeypatch, "http://example.com", app_env)

    with pytest.raises(ValidationError, match="public_site_url"):
        Settings(_env_file=None)


@pytest.mark.parametrize("app_env", ["development", "test"])
def test_allows_an_http_public_site_url_in_development_and_test(monkeypatch, app_env):
    _site_url_env(monkeypatch, "http://localhost:3000", app_env)

    assert Settings(_env_file=None).public_site_url == "http://localhost:3000"
