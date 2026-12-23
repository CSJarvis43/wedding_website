"""The admin registry API: serializers, list, create, edit, remove and reorder."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pg_helpers import add_household
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding import registry
from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, AuditLog, RegistryClaim, RegistryItem
from wedding.registry_api import MAX_DESIRED, admin_item, get_now, public_item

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


# Claimers (#82). The test settings' reveal date is 2099-01-01 UTC.

REVEAL_AT = datetime(2099, 1, 1, tzinfo=UTC)
JUST_BEFORE = REVEAL_AT - timedelta(microseconds=1)
FAMILY = "The Doe Family"


def set_now(moment: datetime) -> None:
    app.dependency_overrides[get_now] = lambda: moment


def make_family(engine, **fields) -> int:
    with engine.begin() as conn:
        return add_household(conn, display_name=FAMILY, **fields)


def assert_hides_claimers(response) -> None:
    assert response.is_success
    for leak in ('"claimers"', '"household_id"', '"display_name"', FAMILY):
        assert leak not in response.text


def test_before_the_reveal_no_response_names_a_claimer(signed_in, engine):
    item_id = add_item(engine)
    add_claim(engine, item_id, make_family(engine), 2)
    set_now(JUST_BEFORE)

    listed = signed_in.get(ITEMS)

    assert listed.json()["revealed"] is False
    assert_hides_claimers(listed)
    assert_hides_claimers(signed_in.patch(f"{ITEMS}/{item_id}", json={"note": "Any colour"}))
    assert_hides_claimers(signed_in.post(ITEMS, json=VALID))


@pytest.mark.parametrize("now", [REVEAL_AT, REVEAL_AT + timedelta(days=1)], ids=["at", "after"])
def test_from_the_reveal_on_each_item_lists_its_claimers(signed_in, engine, now):
    item_id = add_item(engine, desired=4)
    add_item(engine, "Stand mixer", position=1)
    family = make_family(engine)
    removed = make_family(engine, deleted_at=datetime.now(UTC))
    add_claim(engine, item_id, family, 1)
    add_claim(engine, item_id, None, 1)
    add_claim(engine, item_id, removed, 2)
    set_now(now)

    body = signed_in.get(ITEMS).json()

    assert body["revealed"] is True
    oven, mixer = body["items"]
    assert mixer["claimers"] == []
    first, second = oven["claimers"]
    assert set(first) == {"claim_id", "household_id", "display_name", "quantity", "created_at"}
    assert first["claim_id"] < second["claim_id"]
    assert (first["household_id"], first["display_name"], first["quantity"]) == (family, FAMILY, 1)
    # A removed household's claim still counts, so it is still listed.
    assert (second["household_id"], second["quantity"]) == (removed, 2)
    assert datetime.fromisoformat(first["created_at"]).tzinfo is not None


def test_create_and_patch_answers_have_claimers_from_the_reveal(signed_in, engine):
    item_id = add_item(engine)
    add_claim(engine, item_id, make_family(engine), 1)
    set_now(REVEAL_AT)

    patched = signed_in.patch(f"{ITEMS}/{item_id}", json={"note": "Any colour"}).json()
    created = signed_in.post(ITEMS, json=VALID).json()

    assert [claimer["display_name"] for claimer in patched["claimers"]] == [FAMILY]
    assert created["claimers"] == []


# Create

VALID = {"name": "Dutch oven", "store_url": "https://store.example.com/dutch-oven", "desired": 4}


def stored_items(engine) -> list[RegistryItem]:
    with Session(engine) as session:
        return list(session.exec(select(RegistryItem).order_by(RegistryItem.id)))


def audit_rows(engine, table, action=None) -> list[AuditLog]:
    with Session(engine) as session:
        query = select(AuditLog).where(AuditLog.table_name == table).order_by(AuditLog.id)
        if action:
            query = query.where(AuditLog.action == action)
        return list(session.exec(query))


def test_create_requires_login(client, engine):
    assert client.post(ITEMS, json=VALID).status_code == 401
    assert stored_items(engine) == []


def test_create_returns_the_new_item(signed_in):
    response = signed_in.post(ITEMS, json=VALID)

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Dutch oven"
    assert (body["desired"], body["claimed"], body["over_claimed"], body["position"]) == (
        4,
        0,
        False,
        0,
    )
    assert body["admin_marks"] == []
    assert [item["id"] for item in signed_in.get(ITEMS).json()["items"]] == [body["id"]]


def test_each_new_item_goes_after_the_last(signed_in, engine):
    first = signed_in.post(ITEMS, json=VALID).json()
    second = signed_in.post(ITEMS, json=VALID).json()
    assert (first["position"], second["position"]) == (0, 1)

    with Session(engine) as session:
        session.get(RegistryItem, second["id"]).deleted_at = datetime.now(UTC)
        session.commit()
    third = signed_in.post(ITEMS, json=VALID).json()

    assert third["position"] == 1


def test_create_strips_the_name_and_turns_a_blank_note_into_null(signed_in, engine):
    signed_in.post(ITEMS, json=VALID | {"name": "  Dutch oven ", "note": "  "})

    [item] = stored_items(engine)
    assert (item.name, item.note) == ("Dutch oven", None)


def test_create_keeps_the_optional_fields(signed_in, engine):
    body = VALID | {
        "note": "Any colour",
        "price_cents": 35000,
        "image_url": "https://img.example.com/oven.jpg",
    }
    signed_in.post(ITEMS, json=body)

    [item] = stored_items(engine)
    assert (item.note, item.price_cents, item.image_url) == (
        "Any colour",
        35000,
        "https://img.example.com/oven.jpg",
    )


def test_create_is_audited_with_the_admin_as_actor(signed_in, engine, admin):
    signed_in.post(ITEMS, json=VALID)

    [row] = audit_rows(engine, "registry_item", "insert")
    assert row.actor == f"admin:{admin.id}"


BAD_ITEMS = [
    {"name": ""},
    {"name": "   "},
    {"name": "x" * 201},
    {"name": "bad\x00name"},
    {"note": "x" * 1001},
    {"note": "bad\x00note"},
    {"store_url": "ftp://x"},
    {"store_url": "javascript:alert(1)"},
    {"store_url": "https://store.example.com/" + "x" * 2000},
    {"store_url": "https://store.example.com/\x00"},
    {"store_url": None},
    {"image_url": "javascript:alert(1)"},
    {"image_url": "https://img.example.com/\x00"},
    {"desired": 0},
    {"desired": -1},
    {"desired": MAX_DESIRED + 1},
    {"desired": 1.5},
    {"desired": True},
    {"desired": "2"},
    {"price_cents": -1},
    {"price_cents": 2**31},
    {"price_cents": "350"},
    {"store_url": "https://store.example.com/a b"},
    {"store_url": "https://"},
    {"image_url": "https://img.example.com/" + "x" * 2000},
]


@pytest.mark.parametrize("change", BAD_ITEMS, ids=lambda change: str(change)[:40])
def test_create_rejects_bad_values_without_echoing_them(signed_in, engine, change):
    response = signed_in.post(ITEMS, json=VALID | change)

    assert response.status_code == 422
    assert all(set(entry) == {"loc", "type"} for entry in response.json()["detail"])
    assert stored_items(engine) == []


def test_create_needs_a_store_url(signed_in):
    body = {key: value for key, value in VALID.items() if key != "store_url"}

    assert signed_in.post(ITEMS, json=body).status_code == 422


# Edit


def item_url(item_id) -> str:
    return f"{ITEMS}/{item_id}"


def stored(engine, item_id) -> RegistryItem:
    with Session(engine) as session:
        return session.get(RegistryItem, item_id)


def test_edit_changes_only_the_fields_sent(signed_in, engine):
    item_id = add_item(engine, note="Any colour", price_cents=100)

    response = signed_in.patch(item_url(item_id), json={"name": "  Big oven "})

    assert response.status_code == 200
    assert response.json()["name"] == "Big oven"
    item = stored(engine, item_id)
    assert (item.name, item.note, item.price_cents, item.quantity_desired) == (
        "Big oven",
        "Any colour",
        100,
        4,
    )


def test_edit_changes_several_fields_at_once(signed_in, engine):
    item_id = add_item(engine)

    body = signed_in.patch(item_url(item_id), json={"price_cents": 1200, "desired": 2}).json()

    assert (body["price_cents"], body["desired"]) == (1200, 2)


def test_edit_can_clear_the_note_price_and_image(signed_in, engine):
    item_id = add_item(
        engine, note="Any colour", price_cents=100, image_url="https://img.example.com/a.jpg"
    )

    response = signed_in.patch(
        item_url(item_id), json={"note": None, "price_cents": None, "image_url": None}
    )

    assert response.status_code == 200
    item = stored(engine, item_id)
    assert (item.note, item.price_cents, item.image_url) == (None, None, None)


def test_an_empty_edit_changes_nothing(signed_in, engine, admin):
    item_id = add_item(engine)

    assert signed_in.patch(item_url(item_id), json={}).status_code == 200

    assert stored(engine, item_id).name == "Dutch oven"
    assert audit_rows(engine, "registry_item", "update") == []


def test_lowering_desired_below_claimed_keeps_the_claims(signed_in, engine):
    item_id = add_item(engine, desired=4)
    add_claim(engine, item_id, None, 3)

    body = signed_in.patch(item_url(item_id), json={"desired": 2}).json()

    assert (body["claimed"], body["over_claimed"]) == (3, True)
    with Session(engine) as session:
        assert session.exec(select(RegistryClaim)).all()[0].quantity == 3


def test_edit_is_audited_with_the_admin_as_actor(signed_in, engine, admin):
    item_id = add_item(engine)

    signed_in.patch(item_url(item_id), json={"name": "Big oven"})

    [row] = audit_rows(engine, "registry_item", "update")
    assert row.actor == f"admin:{admin.id}"


def test_edit_requires_login(client, engine):
    item_id = add_item(engine)

    assert client.patch(item_url(item_id), json={"name": "x"}).status_code == 401
    assert stored(engine, item_id).name == "Dutch oven"


@pytest.mark.parametrize("field", ["name", "store_url", "desired"])
def test_edit_cannot_clear_a_required_field(signed_in, engine, field):
    item_id = add_item(engine)

    assert signed_in.patch(item_url(item_id), json={field: None}).status_code == 422


@pytest.mark.parametrize(
    "change",
    [
        {"name": "   "},
        {"note": "x" * 1001},
        {"store_url": "ftp://x"},
        {"image_url": "javascript:alert(1)"},
        {"desired": 0},
        {"desired": MAX_DESIRED + 1},
        {"price_cents": -1},
        {"price_cents": 2**31},
        {"name": "bad\x00name"},
        {"store_url": "https://store.example.com/\x00"},
        {"image_url": "https://img.example.com/" + "x" * 2000},
        {"desired": True},
    ],
    ids=lambda change: str(change)[:40],
)
def test_edit_rejects_bad_values(signed_in, engine, change):
    item_id = add_item(engine)

    response = signed_in.patch(item_url(item_id), json=change)

    assert response.status_code == 422
    assert all(set(entry) == {"loc", "type"} for entry in response.json()["detail"])
    assert stored(engine, item_id).name == "Dutch oven"


def test_edit_of_a_missing_or_removed_item_is_404(signed_in, engine):
    removed = add_item(engine, "Removed")
    with Session(engine) as session:
        session.get(RegistryItem, removed).deleted_at = datetime.now(UTC)
        session.commit()

    for item_id in (9999, removed, 2**31, 0):
        response = signed_in.patch(item_url(item_id), json={"name": "x"})
        assert (response.status_code, response.json()) == (404, {"detail": "Item not found"})


# Remove


def test_remove_hides_the_item_but_keeps_the_row_and_its_claims(signed_in, engine):
    item_id = add_item(engine)
    keep = add_item(engine, "Stand mixer", position=1)
    add_claim(engine, item_id, None, 2)

    response = signed_in.delete(item_url(item_id))

    assert response.status_code == 204
    assert [item["id"] for item in signed_in.get(ITEMS).json()["items"]] == [keep]
    assert stored(engine, item_id).deleted_at is not None
    with Session(engine) as session:
        assert [c.quantity for c in session.exec(select(RegistryClaim))] == [2]


def test_removed_items_cannot_be_claimed(signed_in, engine):
    item_id = add_item(engine)
    signed_in.delete(item_url(item_id))

    with Session(engine) as session, pytest.raises(registry.ItemNotFound):
        registry.claim(session, item_id, None, 1)


def test_remove_is_audited_as_an_update_by_the_admin(signed_in, engine, admin):
    item_id = add_item(engine)

    signed_in.delete(item_url(item_id))

    [row] = audit_rows(engine, "registry_item", "update")
    assert row.actor == f"admin:{admin.id}"
    assert "deleted_at" in row.changes


def test_removing_twice_or_a_missing_item_is_404(signed_in, engine):
    item_id = add_item(engine)
    assert signed_in.delete(item_url(item_id)).status_code == 204

    for target in (item_id, 9999, 2**31):
        response = signed_in.delete(item_url(target))
        assert (response.status_code, response.json()) == (404, {"detail": "Item not found"})


def test_remove_requires_login(client, engine):
    item_id = add_item(engine)

    assert client.delete(item_url(item_id)).status_code == 401
    assert stored(engine, item_id).deleted_at is None


# Mark covered (#82)


def marks_url(item_id) -> str:
    return f"{ITEMS}/{item_id}/marks"


def claim_quantities(engine) -> list[tuple[int | None, int]]:
    """Every claim as (household_id, quantity), oldest first. None is an admin's mark."""
    with Session(engine) as session:
        claims = session.exec(select(RegistryClaim).order_by(RegistryClaim.id))
        return [(claim.household_id, claim.quantity) for claim in claims]


def test_mark_requires_login(client, engine):
    item_id = add_item(engine)

    assert client.post(marks_url(item_id), json={"quantity": 1}).status_code == 401
    assert claim_quantities(engine) == []


def test_mark_returns_the_item_with_the_new_count(signed_in, engine):
    item_id = add_item(engine, desired=4)

    response = signed_in.post(marks_url(item_id), json={"quantity": 3})

    assert response.status_code == 201
    body = response.json()
    assert (body["id"], body["claimed"], body["desired"]) == (item_id, 3, 4)
    assert [mark["quantity"] for mark in body["admin_marks"]] == [3]
    assert datetime.fromisoformat(body["admin_marks"][0]["created_at"]).tzinfo is not None
    assert claim_quantities(engine) == [(None, 3)]


def test_mark_is_audited_with_the_admin_as_actor(signed_in, engine, admin):
    item_id = add_item(engine)

    signed_in.post(marks_url(item_id), json={"quantity": 1})

    [row] = audit_rows(engine, "registry_claim", "insert")
    assert (row.actor, row.household_id) == (f"admin:{admin.id}", None)


def test_mark_of_a_missing_or_removed_item_is_404(signed_in, engine):
    removed = add_item(engine, "Removed", deleted_at=datetime.now(UTC))

    for item_id in (9999, removed, 0, 2**31):
        response = signed_in.post(marks_url(item_id), json={"quantity": 1})
        assert (response.status_code, response.json()) == (404, {"detail": "Item not found"})


@pytest.mark.parametrize("quantity", [0, True, 1.5, "2"])
def test_mark_rejects_a_bad_quantity(signed_in, engine, quantity):
    item_id = add_item(engine)

    response = signed_in.post(marks_url(item_id), json={"quantity": quantity})

    assert response.status_code == 422
    assert all(set(entry) == {"loc", "type"} for entry in response.json()["detail"])
    assert claim_quantities(engine) == []


def test_mark_cannot_cover_more_than_is_left(signed_in, engine):
    item_id = add_item(engine, desired=3)
    add_claim(engine, item_id, make_family(engine), 2)

    too_many = signed_in.post(marks_url(item_id), json={"quantity": 2})
    signed_in.post(marks_url(item_id), json={"quantity": 1})
    none_left = signed_in.post(marks_url(item_id), json={"quantity": 1})

    assert (too_many.status_code, too_many.json()) == (409, {"detail": "Only 1 left"})
    assert (none_left.status_code, none_left.json()) == (409, {"detail": "Only 0 left"})
    assert [quantity for _, quantity in claim_quantities(engine)] == [2, 1]


def test_mark_answer_names_claimers_only_from_the_reveal(signed_in, engine):
    item_id = add_item(engine)
    add_claim(engine, item_id, make_family(engine), 1)

    set_now(JUST_BEFORE)
    assert_hides_claimers(signed_in.post(marks_url(item_id), json={"quantity": 1}))

    set_now(REVEAL_AT)
    body = signed_in.post(marks_url(item_id), json={"quantity": 1}).json()
    assert [claimer["display_name"] for claimer in body["claimers"]] == [FAMILY]


# Remove a mark (#82)


def mark_url(claim_id) -> str:
    return f"/api/admin/registry/marks/{claim_id}"


def claim_ids(engine) -> list[int]:
    with Session(engine) as session:
        return list(session.exec(select(RegistryClaim.id).order_by(RegistryClaim.id)))


def test_remove_mark_requires_login(client, engine):
    add_claim(engine, add_item(engine), None, 1)
    [mark_id] = claim_ids(engine)

    assert client.delete(mark_url(mark_id)).status_code == 401
    assert claim_quantities(engine) == [(None, 1)]


def test_remove_mark_restores_the_count_and_is_audited(signed_in, engine, admin):
    item_id = add_item(engine)
    add_claim(engine, item_id, None, 2)
    [mark_id] = claim_ids(engine)

    response = signed_in.delete(mark_url(mark_id))

    assert response.status_code == 204
    [item] = signed_in.get(ITEMS).json()["items"]
    assert (item["claimed"], item["admin_marks"]) == (0, [])
    [row] = audit_rows(engine, "registry_claim", "delete")
    assert row.actor == f"admin:{admin.id}"


def test_remove_mark_never_touches_a_household_claim(signed_in, engine):
    item_id = add_item(engine)
    family = make_family(engine)
    add_claim(engine, item_id, family, 1)
    add_claim(engine, item_id, None, 1)
    household_claim, mark = claim_ids(engine)
    assert signed_in.delete(mark_url(mark)).status_code == 204

    # The same answer for someone's claim as for no claim, so it can't be used to probe.
    for claim_id in (household_claim, 9999, mark):
        response = signed_in.delete(mark_url(claim_id))
        assert (response.status_code, response.json()) == (404, {"detail": "Mark not found"})
    assert claim_quantities(engine) == [(family, 1)]


@pytest.mark.parametrize("claim_id", [0, 2**31])
def test_remove_mark_rejects_an_impossible_id(signed_in, claim_id):
    assert signed_in.delete(mark_url(claim_id)).status_code == 422


# Reorder

ORDER = "/api/admin/registry/order"


def listed_ids(client) -> list[int]:
    return [item["id"] for item in client.get(ITEMS).json()["items"]]


def test_reorder_sets_the_order(signed_in, engine, admin):
    a = add_item(engine, "A", position=0)
    b = add_item(engine, "B", position=1)
    c = add_item(engine, "C", position=2)

    response = signed_in.put(ORDER, json={"ids": [c, a, b]})

    assert response.status_code == 204
    assert listed_ids(signed_in) == [c, a, b]
    assert {row.actor for row in audit_rows(engine, "registry_item", "update")} == {
        f"admin:{admin.id}"
    }


def test_reorder_of_no_items_is_fine(signed_in):
    assert signed_in.put(ORDER, json={"ids": []}).status_code == 204


def test_reorder_requires_login(client, engine):
    a = add_item(engine, "A", position=0)
    b = add_item(engine, "B", position=1)

    assert client.put(ORDER, json={"ids": [b, a]}).status_code == 401


def test_reorder_must_list_every_active_item_once(signed_in, engine):
    a = add_item(engine, "A", position=0)
    b = add_item(engine, "B", position=1)
    gone = add_item(engine, "Gone", position=2)
    with Session(engine) as session:
        session.get(RegistryItem, gone).deleted_at = datetime.now(UTC)
        session.commit()

    for ids in ([b], [b, a, 99999], [b, a, a], [b, a, gone], []):
        response = signed_in.put(ORDER, json={"ids": ids})
        assert response.status_code == 422, ids
        assert response.json() == {"detail": "The order must list every item exactly once."}

    assert listed_ids(signed_in) == [a, b]


@pytest.mark.parametrize(
    "body",
    [{"ids": ["3"]}, {"ids": [1.5]}, {"ids": "1,2"}, {}, {"ids": list(range(1, 1002))}],
    ids=["string-id", "float-id", "not-a-list", "missing", "too-long"],
)
def test_reorder_rejects_a_malformed_body(signed_in, engine, body):
    a = add_item(engine, "A", position=0)
    b = add_item(engine, "B", position=1)

    response = signed_in.put(ORDER, json=body)

    assert response.status_code == 422
    assert all(set(entry) == {"loc", "type"} for entry in response.json()["detail"])
    assert listed_ids(signed_in) == [a, b]


# Removed gifts keep their claims visible (#114)


def remove(engine, *item_ids):
    with Session(engine) as session:
        for item_id in item_ids:
            session.get(RegistryItem, item_id).deleted_at = datetime.now(UTC)
        session.commit()


def test_the_list_has_removed_gifts_that_a_household_claimed(signed_in, engine):
    family = make_family(engine)
    claimed = add_item(engine, "Claimed", position=0)
    marked = add_item(engine, "Only marked", position=1)
    never = add_item(engine, "Never claimed", position=2)
    add_claim(engine, claimed, household_id=family)
    add_claim(engine, marked)
    remove(engine, claimed, marked, never)

    response = signed_in.get(ITEMS)

    assert response.json()["items"] == []
    [removed] = response.json()["removed"]
    assert (removed["id"], removed["name"], removed["claimed"]) == (claimed, "Claimed", 1)
    assert_hides_claimers(response)


def test_a_removed_gift_names_its_givers_from_the_reveal_on(signed_in, engine):
    family = make_family(engine)
    claimed = add_item(engine, "Claimed")
    add_claim(engine, claimed, household_id=family)
    remove(engine, claimed)
    set_now(datetime(2099, 2, 1, tzinfo=UTC))

    [removed] = signed_in.get(ITEMS).json()["removed"]

    assert [c["display_name"] for c in removed["claimers"]] == [FAMILY]
