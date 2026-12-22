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


# What is stored


def address_of(row: Household) -> dict:
    return {
        "line1": row.address_line1,
        "line2": row.address_line2,
        "city": row.city,
        "state": row.state,
        "zip": row.zip,
    }


def test_saving_stores_the_cleaned_address_and_when_it_was_saved(client, admin, household, engine):
    login(client)
    before = datetime.now(UTC)

    response = put_address(
        client,
        household.id,
        {
            "line1": "  123 Example St ",
            "line2": " Apt 4 ",
            "city": " Anytown ",
            "state": "ny",
            "zip": " 80513 ",
        },
    )

    after = datetime.now(UTC)
    assert response.status_code == 204
    assert response.content == b""
    row = stored(engine, household.id)
    assert address_of(row) == {**ADDRESS, "state": "NY"}
    assert before <= row.address_submitted_at <= after


def test_saving_again_replaces_every_field_and_clears_a_blank_line2(
    client, admin, household, engine
):
    login(client)
    put_address(client, household.id)
    first = stored(engine, household.id).address_submitted_at

    response = put_address(
        client,
        household.id,
        {
            "line1": "456 Example Ave",
            "line2": "  ",
            "city": "Otherville",
            "state": "NY",
            "zip": "12345-6789",
        },
    )

    assert response.status_code == 204
    row = stored(engine, household.id)
    assert address_of(row) == {
        "line1": "456 Example Ave",
        "line2": None,
        "city": "Otherville",
        "state": "NY",
        "zip": "12345-6789",
    }
    assert row.address_submitted_at > first


def test_the_household_comes_from_the_path_not_the_body(client, admin, household, engine):
    other = add_household(engine, "The Poe Family", "fake-token-000000000003")
    login(client)

    put_address(client, household.id, {**ADDRESS, "household_id": other.id, "id": other.id})

    assert address_of(stored(engine, household.id)) == ADDRESS
    untouched = stored(engine, other.id)
    assert address_of(untouched) == dict.fromkeys(ADDRESS)
    assert untouched.address_submitted_at is None


def test_the_household_page_data_shows_the_saved_address(client, admin, household):
    login(client)
    put_address(client, household.id)

    body = client.get(f"/api/admin/households/{household.id}").json()

    assert body["address"] == ADDRESS
    assert body["address_submitted_at"] is not None
