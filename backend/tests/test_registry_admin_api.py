"""The admin registry API: serializers, list, create, edit, remove and reorder."""

from datetime import UTC, datetime

from wedding.models import RegistryClaim, RegistryItem
from wedding.registry_api import admin_item, public_item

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
