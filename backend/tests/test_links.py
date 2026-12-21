import pytest

from wedding.links import household_link
from wedding.settings import get_settings

TOKEN = "a" * 22


@pytest.mark.parametrize("site_url", ["https://example.com", "https://example.com/"])
def test_household_link_joins_site_token_and_page(monkeypatch, site_url):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("PUBLIC_SITE_URL", site_url)
    get_settings.cache_clear()

    assert household_link(TOKEN, "address") == f"https://example.com/h/{TOKEN}/address"


def test_household_link_rejects_an_unknown_page(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    get_settings.cache_clear()

    with pytest.raises(ValueError, match="page"):
        household_link(TOKEN, "nope")
