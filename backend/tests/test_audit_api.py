"""The admin household history endpoint (#37)."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, Household
from wedding.registry_api import get_now

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"


def history(household_id: int) -> str:
    return f"/api/admin/households/{household_id}/history"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin(engine) -> AdminUser:
    with Session(engine) as session:
        admin = AdminUser(email=EMAIL, password_hash=hash_password(PASSWORD))
        session.add(admin)
        session.commit()
        session.refresh(admin)
        return admin


@pytest.fixture(autouse=True)
def reset_state():
    login_limiter.reset()
    app.dependency_overrides.pop(get_now, None)
    yield
    login_limiter.reset()
    app.dependency_overrides.pop(get_now, None)


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure session cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def signed_in(client, admin):
    response = client.post("/api/admin/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 204
    return client


def add_household(
    engine, name="Jane Doe & John Smith", token="fake-link-token-000000001", **fields
):
    with Session(engine) as session:
        household = Household(display_name=name, link_token=token, **fields)
        session.add(household)
        session.commit()
        return household.id


# Access


def test_history_requires_an_admin_session(client, engine):
    household_id = add_household(engine)

    response = client.get(history(household_id))

    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("household_id", [0, 999, 2**31])
def test_history_of_an_unknown_household_is_404(signed_in, household_id):
    response = signed_in.get(history(household_id))

    assert response.status_code == 404
    assert response.json() == {"detail": "Household not found"}


def test_history_of_a_removed_household_is_404(signed_in, engine):
    household_id = add_household(engine, deleted_at="2027-01-01T00:00:00+00:00")

    response = signed_in.get(history(household_id))

    assert response.status_code == 404
    assert response.json() == {"detail": "Household not found"}


def test_history_is_never_cached(signed_in, engine):
    response = signed_in.get(history(add_household(engine)))

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
