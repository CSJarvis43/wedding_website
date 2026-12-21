import pytest
from pg_helpers import add_household, add_registry_claim, add_registry_item
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError


def test_an_item_with_only_the_required_fields_is_accepted(conn):
    item_id = add_registry_item(conn)

    row = conn.execute(
        text(
            "select note, price_cents, image_url, position, created_at, deleted_at "
            "from registry_item where id = :id"
        ),
        {"id": item_id},
    ).one()
    assert (row.note, row.price_cents, row.image_url, row.deleted_at) == (None,) * 4
    assert row.position == 0
    assert row.created_at.tzinfo is not None


@pytest.mark.parametrize(
    "overrides",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 201},
        {"note": "x" * 1001},
        {"price_cents": -1},
        {"store_url": "ftp://example.com/gift"},
        {"store_url": "https://example.com/" + "x" * 2000},
        {"image_url": "javascript:alert(1)"},
        {"image_url": "https://example.com/" + "x" * 2000},
        {"quantity_desired": 0},
    ],
    ids=[
        "name_empty",
        "name_blank",
        "name_too_long",
        "note_too_long",
        "price_negative",
        "store_url_not_http",
        "store_url_too_long",
        "image_url_not_http",
        "image_url_too_long",
        "quantity_desired_zero",
    ],
)
def test_a_bad_item_is_rejected(conn, overrides):
    with pytest.raises(IntegrityError):
        add_registry_item(conn, **overrides)


@pytest.mark.parametrize(
    "overrides",
    [
        {"name": "x" * 200},
        {"note": "x" * 1000},
        {"price_cents": 0},
        {"image_url": "http://example.com/image.jpg"},
    ],
)
def test_boundary_values_are_accepted(conn, overrides):
    add_registry_item(conn, **overrides)


@pytest.mark.parametrize("column", ["store_url", "quantity_desired", "name"])
def test_required_item_columns_reject_null(conn, column):
    with pytest.raises(IntegrityError):
        add_registry_item(conn, **{column: None})


def test_a_claim_needs_an_item_and_a_positive_quantity(conn):
    item_id = add_registry_item(conn)

    with pytest.raises(IntegrityError):
        add_registry_claim(conn, None)
    with pytest.raises(IntegrityError):
        add_registry_claim(conn, item_id, quantity=0)
    with pytest.raises(IntegrityError):
        add_registry_claim(conn, item_id + 1000)


def test_a_claim_may_have_no_household(conn):
    item_id = add_registry_item(conn)

    add_registry_claim(conn, item_id, household_id=None)


def _claim_ids(conn, item_id):
    rows = conn.execute(text("select id from registry_claim where item_id = :i"), {"i": item_id})
    return {r.id for r in rows}


def test_deleting_a_household_deletes_its_claims_but_not_the_item(conn):
    item_id = add_registry_item(conn)
    household_id = add_household(conn)
    other_id = add_registry_claim(conn, item_id)
    add_registry_claim(conn, item_id, household_id=household_id)

    conn.execute(text("delete from household where id = :id"), {"id": household_id})

    assert _claim_ids(conn, item_id) == {other_id}
    assert conn.execute(text("select count(*) from registry_item")).scalar_one() == 1


def test_hard_deleting_an_item_deletes_its_claims(conn):
    item_id = add_registry_item(conn)
    add_registry_claim(conn, item_id)

    conn.execute(text("delete from registry_item where id = :id"), {"id": item_id})

    assert _claim_ids(conn, item_id) == set()
