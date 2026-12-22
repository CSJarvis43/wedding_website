"""The admin household history endpoint (#37)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.audit import set_audit_actor
from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import (
    AdminUser,
    AuditLog,
    Guest,
    Household,
    RegistryClaim,
    RegistryItem,
)
from wedding.registry_api import get_now

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
# After anything the tests write through the ORM, which is stamped with the real time.
LATER = datetime(2090, 1, 1, 12, tzinfo=UTC)
# REGISTRY_REVEAL_AT, as conftest sets it.
REVEAL_AT = datetime(2099, 1, 1, tzinfo=UTC)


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


def add_guest(engine, household_id, actor="system", first="Jane", last="Doe", **fields) -> int:
    with Session(engine) as session:
        set_audit_actor(session, actor)
        guest = Guest(household_id=household_id, first_name=first, last_name=last, **fields)
        session.add(guest)
        session.commit()
        return guest.id


def add_log_row(engine, household_id, **fields) -> None:
    """An audit row written directly, to choose its id and time."""
    row = {
        "occurred_at": LATER,
        "table_name": "guest",
        "row_pk": {"id": 1},
        "action": "update",
        "actor": "system",
        "changes": {"nickname": [None, "Janie"]},
    } | fields
    with Session(engine) as session:
        session.add(AuditLog(household_id=household_id, **row))
        session.commit()


def entries(client, household_id, **params) -> list[dict]:
    response = client.get(history(household_id), params=params)
    assert response.status_code == 200, response.text
    return response.json()["entries"]


def add_item(engine, name="Dutch oven") -> int:
    with Session(engine) as session:
        item = RegistryItem(
            name=name, store_url="https://store.example.com/gift", quantity_desired=4
        )
        session.add(item)
        session.commit()
        return item.id


def claim_and_undo(engine, household_id, item_id) -> None:
    """A household claims a gift and takes it back, as the guest routes do."""
    with Session(engine) as session:
        set_audit_actor(session, f"household:{household_id}")
        claim = RegistryClaim(item_id=item_id, household_id=household_id, quantity=2)
        session.add(claim)
        session.commit()
        session.delete(claim)
        session.commit()


def at(now: datetime) -> None:
    app.dependency_overrides[get_now] = lambda: now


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


# Rows and order


def test_history_has_only_this_households_rows(signed_in, engine):
    mine = add_household(engine)
    theirs = add_household(engine, "John Roe", token="fake-link-token-000000002")
    add_guest(engine, mine, actor="admin:1")
    add_guest(engine, theirs, first="John", last="Roe")

    found = entries(signed_in, mine)

    assert [(e["table"], e["action"], e["actor"]) for e in found] == [
        ("guest", "insert", "admin"),
        ("household", "insert", "system"),
    ]
    assert datetime.fromisoformat(found[0]["occurred_at"]) >= datetime.fromisoformat(
        found[1]["occurred_at"]
    )


def test_history_names_the_actor_by_role_only(signed_in, engine):
    household_id = add_household(engine)
    add_guest(engine, household_id, actor=f"household:{household_id}")

    assert entries(signed_in, household_id)[0]["actor"] == "household"


def test_history_is_newest_first_with_ties_broken_by_id(signed_in, engine):
    household_id = add_household(engine)
    # Inserted out of order, and the newest time has the lowest id.
    add_log_row(engine, household_id, id=1001)
    add_log_row(engine, household_id, id=1003)
    add_log_row(engine, household_id, id=1002)
    add_log_row(engine, household_id, id=900, occurred_at=LATER + timedelta(seconds=1))

    found = entries(signed_in, household_id)

    assert [e["id"] for e in found[:4]] == [900, 1003, 1002, 1001]
    assert found[4]["table"] == "household"


# Gift claims (D24)


def test_nothing_shows_a_gift_claim_before_the_reveal(signed_in, engine):
    household_id = add_household(engine)
    item_id = add_item(engine)
    at(REVEAL_AT - timedelta(microseconds=1))
    before = signed_in.get(history(household_id))

    claim_and_undo(engine, household_id, item_id)
    after = signed_in.get(history(household_id))

    # The whole body, byte for byte, so no count, cursor or name can give a claim away.
    assert after.content == before.content
    assert "registry_claim" not in after.text
    assert "Dutch oven" not in after.text
    assert datetime.fromisoformat(after.json()["claims_hidden_until"]) == REVEAL_AT


def test_gift_claims_show_from_the_reveal(signed_in, engine):
    household_id = add_household(engine)
    claim_and_undo(engine, household_id, add_item(engine))
    at(REVEAL_AT)

    body = signed_in.get(history(household_id)).json()

    assert [(e["table"], e["action"], e["actor"]) for e in body["entries"][:2]] == [
        ("registry_claim", "delete", "household"),
        ("registry_claim", "insert", "household"),
    ]
    assert body["claims_hidden_until"] is None
