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
