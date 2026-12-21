from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import AwareDatetime, ValidationInfo, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/src/wedding/settings.py -> repo root, where .env lives.
# Missing files are ignored, so containers rely on real environment variables.
ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    database_url: str
    app_env: str
    # When guests can no longer change their answers. Must include a timezone.
    rsvp_deadline: AwareDatetime
    # When admins start seeing who claimed each registry gift. Must include a timezone.
    registry_reveal_at: AwareDatetime
    # Where guests open their personal links, e.g. https://example.com. Declared after app_env
    # because the https rule depends on it.
    public_site_url: str

    @field_validator("public_site_url")
    @classmethod
    def be_a_bare_origin(cls, url: str, info: ValidationInfo) -> str:
        try:
            parts = urlsplit(url)
            hostname = parts.hostname
            parts.port  # noqa: B018 - raises ValueError on a bad port
        except ValueError:
            raise ValueError("must be a URL like https://example.com") from None
        if (
            parts.scheme not in ("http", "https")
            or not hostname
            or parts.path not in ("", "/")
            or parts.query
            or parts.fragment
            or parts.username
            or parts.password
            or url.endswith(("?", "#"))
        ):
            raise ValueError("must be an http(s) origin with no path, like https://example.com")
        # Skip the https rule when app_env is missing, so that is the error that gets reported.
        app_env = info.data.get("app_env")
        if (
            app_env is not None
            and app_env not in ("development", "test")
            and parts.scheme != "https"
        ):
            raise ValueError("must use https unless APP_ENV is development or test")
        return url.rstrip("/")

    @field_validator("database_url")
    @classmethod
    def use_psycopg_3_driver(cls, url: str) -> str:
        # Render gives out postgres:// or postgresql:// URLs, which SQLAlchemy reads as psycopg2.
        # Only psycopg 3 is installed, so name it. Any other URL is left alone.
        for scheme in ("postgres://", "postgresql://"):
            if url.startswith(scheme):
                return "postgresql+psycopg://" + url[len(scheme) :]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
