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
