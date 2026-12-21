import json

import pg_helpers
import pytest
from fastapi.testclient import TestClient

from wedding.main import app

PUBLIC_KEYS = {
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
def client(migrated_database):
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def test_lists_active_items_in_position_then_id_order_without_a_cookie(client, conn):
    third = pg_helpers.add_registry_item(conn, name="Third", position=2)
    first = pg_helpers.add_registry_item(conn, name="First", position=1)
    second = pg_helpers.add_registry_item(conn, name="Second", position=1)

    response = client.get("/api/registry/items")

    assert response.status_code == 200
    assert [item["id"] for item in response.json()["items"]] == [first, second, third]


def test_a_removed_item_is_not_listed(client, conn):
    kept = pg_helpers.add_registry_item(conn, name="Kept")
    pg_helpers.add_registry_item(conn, name="Removed", deleted_at="2027-01-01T00:00:00+00:00")

    response = client.get("/api/registry/items")

    assert [item["id"] for item in response.json()["items"]] == [kept]


def test_an_item_has_the_public_fields(client, conn):
    pg_helpers.add_registry_item(
        conn, name="Dutch oven", note="Red", price_cents=35000, quantity_desired=4
    )

    (item,) = client.get("/api/registry/items").json()["items"]

    assert set(item) == PUBLIC_KEYS
    assert item["desired"] == 4
    assert item["claimed"] == 0
    assert item["price_cents"] == 35000


def add_items(conn, count):
    return [pg_helpers.add_registry_item(conn, name=f"Gift {n}", position=n) for n in range(count)]


def test_pages_ten_at_a_time_and_says_where_the_next_page_starts(client, conn):
    ids = add_items(conn, 25)

    first = client.get("/api/registry/items").json()
    second = client.get("/api/registry/items?offset=10").json()
    last = client.get("/api/registry/items?offset=20").json()

    assert [i["id"] for i in first["items"]] == ids[:10]
    assert first["next_offset"] == 10
    assert [i["id"] for i in second["items"]] == ids[10:20]
    assert second["next_offset"] == 20
    assert [i["id"] for i in last["items"]] == ids[20:]
    assert last["next_offset"] is None


def test_exactly_one_full_page_has_no_next_page(client, conn):
    add_items(conn, 10)

    body = client.get("/api/registry/items").json()

    assert len(body["items"]) == 10
    assert body["next_offset"] is None


def test_limit_and_offset_slice_the_list(client, conn):
    ids = add_items(conn, 10)

    body = client.get("/api/registry/items?limit=3&offset=3").json()

    assert [i["id"] for i in body["items"]] == ids[3:6]
    assert body["next_offset"] == 6


def test_an_offset_past_the_end_is_an_empty_last_page(client, conn):
    add_items(conn, 3)

    response = client.get("/api/registry/items?offset=50")

    assert response.status_code == 200
    assert response.json() == {"items": [], "next_offset": None}


@pytest.mark.parametrize("query", ["limit=0", "limit=51", "offset=-1", "limit=abc"])
def test_bad_paging_is_a_422(client, query):
    assert client.get(f"/api/registry/items?{query}").status_code == 422


def test_the_biggest_page_is_fifty(client, conn):
    add_items(conn, 3)

    assert client.get("/api/registry/items?limit=50").status_code == 200


def test_claimed_never_exceeds_what_is_wanted(client, conn):
    over = pg_helpers.add_registry_item(conn, name="Over", position=1, quantity_desired=2)
    household = pg_helpers.add_household(conn)
    pg_helpers.add_registry_claim(conn, over, household_id=household, quantity=2)
    pg_helpers.add_registry_claim(conn, over, quantity=1)
    some = pg_helpers.add_registry_item(conn, name="Some", position=2, quantity_desired=8)
    pg_helpers.add_registry_claim(conn, some, quantity=3)

    items = {i["id"]: i for i in client.get("/api/registry/items").json()["items"]}

    assert items[over]["claimed"] == 2
    assert items[some]["claimed"] == 3


def test_nothing_says_who_claimed(client, conn):
    item = pg_helpers.add_registry_item(conn, quantity_desired=3)
    household = pg_helpers.add_household(conn, display_name="The Secret Family")
    pg_helpers.add_registry_claim(conn, item, household_id=household, quantity=1)
    pg_helpers.add_registry_claim(conn, item, quantity=1)

    response = client.get("/api/registry/items")
    body = response.json()

    assert all(set(i) == PUBLIC_KEYS for i in body["items"])
    assert set(body) == {"items", "next_offset"}
    text = json.dumps(body).lower()
    assert "secret family" not in text
    assert "household" not in text


def test_a_link_cookie_changes_nothing(client, conn):
    item = pg_helpers.add_registry_item(conn)
    household = pg_helpers.add_household(conn, link_token="fake-token-000000000099")
    pg_helpers.add_registry_claim(conn, item, household_id=household)

    anonymous = client.get("/api/registry/items").json()
    client.cookies.set("guest_link", "fake-token-000000000099")
    signed_in = client.get("/api/registry/items").json()

    assert signed_in == anonymous
