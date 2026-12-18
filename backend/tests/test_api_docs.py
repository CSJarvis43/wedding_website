"""The generated API docs are for development; production doesn't serve them."""

import pytest
from fastapi.testclient import TestClient

from wedding.main import app


@pytest.fixture
def client_in(monkeypatch):
    def make(app_env: str) -> TestClient:
        monkeypatch.setenv("DATABASE_URL", "sqlite://")
        monkeypatch.setenv("APP_ENV", app_env)
        return TestClient(app)

    return make


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_production_serves_no_api_docs(client_in, path):
    with client_in("production") as client:
        assert client.get(path).status_code == 404


@pytest.mark.parametrize("path", ["/docs", "/openapi.json"])
def test_development_serves_the_api_docs(client_in, path):
    with client_in("development") as client:
        assert client.get(path).status_code == 200
