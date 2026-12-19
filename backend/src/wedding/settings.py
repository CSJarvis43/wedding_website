from functools import lru_cache
from pathlib import Path

from pydantic import AwareDatetime, field_validator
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
