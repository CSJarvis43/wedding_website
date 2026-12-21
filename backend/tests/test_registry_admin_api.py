"""The admin registry API: serializers, list, create, edit, remove and reorder."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding import registry
from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, RegistryClaim, RegistryItem
from wedding.registry_api import admin_item, get_now, public_item

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
ITEMS = "/api/admin/registry/items"

CONTRACT_KEYS = {
    "id",
    "name",
    "note",
    "price_cents",
    "store_url",
    "image_url",
    "desired",
    "claimed",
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


def add_item(engine, name="Dutch oven", position=0, desired=4, **fields) -> int:
    with Session(engine) as session:
        item = RegistryItem(
            name=name,
            position=position,
            quantity_desired=desired,
            store_url=f"https://store.example.com/{name.lower().replace(' ', '-')}",
            **fields,
        )
        session.add(item)
        session.commit()
        return item.id


def add_claim(engine, item_id, household_id=None, quantity=1) -> None:
    with Session(engine) as session:
        registry.claim(session, item_id, household_id, quantity)
        session.commit()


def make_item() -> RegistryItem:
    return RegistryItem(
        id=3,
        name="Dutch oven",
        quantity_desired=4,
        store_url="https://store.example.com/dutch-oven",
    )


# Serializers


def test_public_item_has_the_contract_keys_and_clamps_claimed():
    shown = public_item(make_item(), 6)

    assert set(shown) == CONTRACT_KEYS
    assert (shown["claimed"], shown["desired"]) == (4, 4)


def test_admin_item_reports_the_real_claimed_count_and_over_claiming():
    item = make_item()
    item.position = 2

    over = admin_item(item, 6, [])
    exact = admin_item(item, 4, [])

    assert (over["claimed"], over["over_claimed"], over["position"]) == (6, True, 2)
    assert over["admin_marks"] == []
    assert exact["over_claimed"] is False
    assert "claimers" not in over


def test_admin_item_lists_admin_marks():
    created = datetime(2027, 1, 1, tzinfo=UTC)
    mark = RegistryClaim(id=9, item_id=3, household_id=None, quantity=1, created_at=created)

    shown = admin_item(make_item(), 1, [mark])

    assert shown["admin_marks"] == [{"id": 9, "quantity": 1, "created_at": created}]


# List


def test_list_requires_login(client):
    assert client.get(ITEMS).status_code == 401


def test_list_of_an_empty_registry(signed_in):
    body = signed_in.get(ITEMS).json()

    assert body["revealed"] is False
    assert datetime.fromisoformat(body["reveal_at"]) == datetime(2099, 1, 1, tzinfo=UTC)
    assert body["items"] == []


def test_list_has_active_items_in_position_then_id_order(signed_in, engine):
    third = add_item(engine, "Third", position=2)
    first = add_item(engine, "First", position=0)
    second = add_item(engine, "Second", position=1)
    with Session(engine) as session:
        gone = RegistryItem(
            name="Gone",
            quantity_desired=1,
            store_url="https://store.example.com/gone",
            deleted_at=datetime.now(UTC),
        )
        session.add(gone)
        session.commit()

    items = signed_in.get(ITEMS).json()["items"]

    assert [item["id"] for item in items] == [first, second, third]


def test_list_counts_household_claims_and_admin_marks(signed_in, engine):
    from pg_helpers import add_household

    item_id = add_item(engine, desired=4)
    with engine.begin() as conn:
        household_id = add_household(conn)
    add_claim(engine, item_id, household_id, 2)
    add_claim(engine, item_id, None, 1)

    [item] = signed_in.get(ITEMS).json()["items"]

    assert (item["claimed"], item["desired"], item["over_claimed"]) == (3, 4, False)
    assert [mark["quantity"] for mark in item["admin_marks"]] == [1]
    assert "household_id" not in item["admin_marks"][0]


def test_list_shows_the_real_count_when_an_item_is_over_claimed(signed_in, engine):
    item_id = add_item(engine, desired=1)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "insert into registry_claim (item_id, quantity) values (%s, 3)", (item_id,)
        )

    [item] = signed_in.get(ITEMS).json()["items"]

    assert (item["claimed"], item["over_claimed"]) == (3, True)


def test_list_has_no_claimers_even_after_the_reveal(signed_in, engine):
    add_item(engine)
    app.dependency_overrides[get_now] = lambda: datetime(2100, 1, 1, tzinfo=UTC)

    body = signed_in.get(ITEMS).json()

    assert body["revealed"] is True
    assert "claimers" not in body["items"][0]
