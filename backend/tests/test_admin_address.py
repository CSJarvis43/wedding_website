"""The admin's address entry: PUT /api/admin/households/{household_id}/address."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, AuditLog, Household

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


# The guest form's endpoint and this one apply the same rules

# Each entry is what changes from ADDRESS.
ACCEPTED = {
    "lower-case state": {"state": "ny"},
    "blank line 2": {"line2": "   "},
    "ZIP+4": {"zip": "80513-1234"},
    "territory": {"state": "PR"},
    "military code": {"state": "AE"},
    "values at the length limits": {"line1": "a" * 100, "line2": "b" * 100, "city": "c" * 60},
}
# Each entry is what changes from ADDRESS, and the field that should be reported.
REJECTED = {
    **{
        f"{label} {field}": ({field: value}, field)
        for field in ("line1", "city", "state", "zip")
        for label, value in (("blank", ""), ("whitespace-only", "   "))
    },
    "unknown state": ({"state": "XX"}, "state"),
    "four-digit ZIP": ({"zip": "8051"}, "zip"),
    "short ZIP+4": ({"zip": "80513-12"}, "zip"),
    "long line 1": ({"line1": "a" * 101}, "line1"),
    "long line 2": ({"line2": "a" * 101}, "line2"),
    "long city": ({"city": "a" * 61}, "city"),
    "zero-width character": ({"line1": "123\u200b Example St"}, "line1"),
}
EARLIER_ADDRESS = {
    "address_line1": "789 Example Rd",
    "city": "Oldtown",
    "state": "NY",
    "zip": "12345",
    "address_submitted_at": datetime(2027, 1, 1, tzinfo=UTC),
}


def send_to_both(client, engine, body) -> list[tuple]:
    """PUT `body` as a guest, then as an admin, each to a household that already has an address.

    Returns (response, stored row) for each.
    """
    guest_token = "fake-token-000000000004"
    guests = add_household(engine, "The Doe Family", guest_token, **EARLIER_ADDRESS)
    admins = add_household(engine, "The Roe Family", "fake-token-000000000005", **EARLIER_ADDRESS)
    assert client.post("/api/household/session", json={"token": guest_token}).status_code == 204
    login(client)
    from_guest = client.put("/api/household/address", json={**body, "household_id": guests.id})
    from_admin = put_address(client, admins.id, body)
    return [(from_guest, stored(engine, guests.id)), (from_admin, stored(engine, admins.id))]


@pytest.mark.parametrize("changes", ACCEPTED.values(), ids=ACCEPTED.keys())
def test_guest_and_admin_accept_the_same_addresses(client, admin, engine, changes):
    (guest, guest_row), (mine, admin_row) = send_to_both(client, engine, {**ADDRESS, **changes})

    assert guest.status_code == mine.status_code == 204
    assert address_of(guest_row) == address_of(admin_row)
    assert address_of(admin_row)["line1"] != EARLIER_ADDRESS["address_line1"]


@pytest.mark.parametrize(("changes", "field"), REJECTED.values(), ids=REJECTED.keys())
def test_guest_and_admin_reject_the_same_addresses(client, admin, engine, changes, field):
    results = send_to_both(client, engine, {**ADDRESS, **changes})

    for response, row in results:
        assert response.status_code == 422
        assert {error["loc"][-1] for error in response.json()["detail"]} == {field}
        assert address_of(row) == {
            "line1": "789 Example Rd",
            "line2": None,
            "city": "Oldtown",
            "state": "NY",
            "zip": "12345",
        }
        assert row.address_submitted_at == EARLIER_ADDRESS["address_submitted_at"]


# Audit and caching


def test_saving_is_logged_as_the_admin_with_the_old_and_new_address(client, admin, engine):
    doe = add_household(engine, "The Doe Family", "fake-token-000000000001", **EARLIER_ADDRESS)
    login(client)

    put_address(client, doe.id)

    with Session(engine) as session:
        entry = session.exec(
            select(AuditLog).where(AuditLog.table_name == "household", AuditLog.action == "update")
        ).one()
    assert entry.actor == f"admin:{admin.id}"
    assert entry.household_id == doe.id
    assert entry.changes["address_line1"] == ["789 Example Rd", "123 Example St"]


def test_no_response_to_an_address_save_may_be_cached(client, admin, household):
    unauthorized = put_address(client, household.id)
    login(client)
    responses = {
        204: put_address(client, household.id),
        401: unauthorized,
        404: put_address(client, 999999),
        422: put_address(client, household.id, {**ADDRESS, "zip": "8051"}),
    }

    for status_code, response in responses.items():
        assert response.status_code == status_code
        assert response.headers["cache-control"] == "no-store"
