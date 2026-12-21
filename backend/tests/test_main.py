import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from wedding.main import app


def test_startup_fails_without_required_settings(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)

    with pytest.raises(ValidationError, match="database_url"), TestClient(app):
        pass


def test_startup_fails_without_rsvp_deadline(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.delenv("RSVP_DEADLINE")

    with pytest.raises(ValidationError, match="rsvp_deadline"), TestClient(app):
        pass


def test_startup_fails_without_registry_reveal_at(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.delenv("REGISTRY_REVEAL_AT")

    with pytest.raises(ValidationError, match="registry_reveal_at"), TestClient(app):
        pass


# Validation errors never echo what was sent

SECRET_VALUE = "fake-secret-value-0001"


@pytest.fixture
def app_settings(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")


@pytest.fixture
def address_probe(app_settings):
    """A throwaway route that takes an address, to check what a 422 contains."""
    from wedding.addresses import AddressIn

    def probe(body: AddressIn) -> None:
        return None

    app.add_api_route("/api/test-address-probe", probe, methods=["PUT"], status_code=204)
    yield
    app.router.routes[:] = [
        r for r in app.router.routes if getattr(r, "path", "") != "/api/test-address-probe"
    ]


def assert_only_loc_and_type(response, *forbidden: str):
    assert response.status_code == 422
    errors = response.json()["detail"]
    assert errors
    for error in errors:
        assert set(error) == {"loc", "type"}
    for value in forbidden:
        assert value not in response.text


def test_an_oversized_admin_login_password_is_not_echoed_in_the_422(app_settings):
    password = SECRET_VALUE + "x" * 1100
    with TestClient(app) as client:
        response = client.post(
            "/api/admin/login", json={"email": "admin@example.com", "password": password}
        )

    assert_only_loc_and_type(response, SECRET_VALUE)
    assert response.json()["detail"][0]["loc"] == ["body", "password"]


def test_a_missing_address_field_does_not_echo_the_rest_of_the_body(address_probe):
    body = {"line2": SECRET_VALUE, "city": "Anytown", "state": "CO", "zip": "80513"}  # no line1
    with TestClient(app) as client:
        response = client.put("/api/test-address-probe", json=body)

    assert_only_loc_and_type(response, SECRET_VALUE, "Anytown", "80513")
    assert response.json()["detail"][0]["loc"] == ["body", "line1"]


def test_a_bad_zip_does_not_echo_the_submitted_values(address_probe):
    body = {"line1": SECRET_VALUE, "city": "Anytown", "state": "CO", "zip": "8051"}
    with TestClient(app) as client:
        response = client.put("/api/test-address-probe", json=body)

    assert_only_loc_and_type(response, SECRET_VALUE, "Anytown", "8051")
    assert response.json()["detail"][0]["loc"] == ["body", "zip"]
