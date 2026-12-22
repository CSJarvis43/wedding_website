"""The admin's address entry: PUT /api/admin/households/{household_id}/address."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, Household

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
NOT_FOUND = {"detail": "Household not found"}
ADDRESS = {
    "line1": "123 Example St",
    "line2": "Apt 4",
    "city": "Anytown",
    "state": "CO",
    "zip": "80513",
}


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
def reset_login_limiter():
    login_limiter.reset()
    yield
    login_limiter.reset()


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure session cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def add_household(engine, name: str, token: str, **fields) -> Household:
    with Session(engine) as session:
        household = Household(display_name=name, link_token=token, **fields)
        session.add(household)
        session.commit()
        session.refresh(household)
        return household


@pytest.fixture
def household(engine) -> Household:
    return add_household(engine, "The Doe Family", "fake-token-000000000001")


@pytest.fixture
def removed_household(engine) -> Household:
    return add_household(
        engine,
        "The Roe Family",
        "fake-token-000000000002",
        deleted_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


def login(client) -> None:
    response = client.post("/api/admin/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 204


def put_address(client, household_id: int, body=None):
    return client.put(
        f"/api/admin/households/{household_id}/address", json=ADDRESS if body is None else body
    )


def stored(engine, household_id: int) -> Household:
    with Session(engine) as session:
        return session.get(Household, household_id)


# Who and which household


def test_saving_without_a_session_is_401_and_changes_nothing(client, admin, household, engine):
    response = put_address(client, household.id)

    assert response.status_code == 401
    assert stored(engine, household.id).address_line1 is None


@pytest.mark.parametrize("household_id", [999999, 0, 2147483648])
def test_saving_to_an_id_with_no_household_is_404(client, admin, household_id):
    login(client)

    response = put_address(client, household_id)

    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def test_saving_to_a_removed_household_is_404_and_changes_nothing(
    client, admin, removed_household, engine
):
    login(client)

    response = put_address(client, removed_household.id)

    assert response.status_code == 404
    assert response.json() == NOT_FOUND
    assert stored(engine, removed_household.id).address_line1 is None
