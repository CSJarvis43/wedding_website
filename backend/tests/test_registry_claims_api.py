import logging
from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from pg_helpers import add_admin_session, add_admin_user, add_registry_claim, add_registry_item
from sqlalchemy import create_engine
from sqlmodel import Session, select
from starlette.requests import Request

from wedding import registry
from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AuditLog, Guest, Household, RegistryClaim
from wedding.registry import claim, totals
from wedding.registry_api import admin_present

DOE_TOKEN = "fake-token-000000000001"
ROE_TOKEN = "fake-token-000000000002"
# Large ids, so a test can search for the id string without false hits. Safe to fix because the
# schema is reset for every test.
DOE_ID = 424242
ROE_ID = 424243
CLAIMS = "/api/household/registry/claims"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def households(engine) -> dict[str, int]:
    """Two fake households with fixed ids."""
    with Session(engine) as session:
        session.add(Household(id=DOE_ID, display_name="The Doe Family", link_token=DOE_TOKEN))
        session.add(Household(id=ROE_ID, display_name="The Roe Family", link_token=ROE_TOKEN))
        session.commit()
    return {"doe": DOE_ID, "roe": ROE_ID}


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure cookies.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def item(engine) -> int:
    with engine.begin() as conn:
        return add_registry_item(conn, quantity_desired=3)


def as_household(client, token=DOE_TOKEN):
    client.cookies.set("guest_link", token)
    return client


# List


def test_listing_needs_a_household(client, households):
    assert client.get(CLAIMS).status_code == 401

    as_household(client, "fake-token-000000009999")
    assert client.get(CLAIMS).status_code == 401


def test_listing_shows_only_this_households_claims(client, households, engine):
    with engine.begin() as conn:
        first = add_registry_item(conn)
        second = add_registry_item(conn, quantity_desired=5)
        mine_a = add_registry_claim(conn, first, household_id=DOE_ID, quantity=1)
        mine_b = add_registry_claim(conn, second, household_id=DOE_ID, quantity=2)
        add_registry_claim(conn, second, household_id=ROE_ID, quantity=1)
        add_registry_claim(conn, second, household_id=None, quantity=1)

    response = as_household(client).get(CLAIMS)

    assert response.status_code == 200
    body = response.json()
    assert body["hidden_for_admin"] is False
    assert [(c["id"], c["item_id"], c["quantity"]) for c in body["claims"]] == [
        (mine_a, first, 1),
        (mine_b, second, 2),
    ]
    assert all(set(c) == {"id", "item_id", "quantity", "created_at"} for c in body["claims"])
    assert "household_id" not in response.text


def test_listing_with_no_claims_is_empty(client, households):
    response = as_household(client).get(CLAIMS)

    assert response.status_code == 200
    assert response.json() == {"claims": [], "hidden_for_admin": False}


# Claim


def claim_rows(engine):
    with Session(engine) as session:
        return session.exec(select(RegistryClaim).order_by(RegistryClaim.id)).all()


def post_claim(client, item_id, quantity, household_id=None):
    """Claim as the dialog does, naming the household it shows (by default, the signed-in one)."""
    shown = household_id or client.get("/api/household/me").json().get("id", DOE_ID)
    body = {"item_id": item_id, "quantity": quantity, "household_id": shown}
    return client.post(CLAIMS, json=body)


def test_claiming_returns_the_claim_and_the_updated_item(client, households, engine, item):
    response = post_claim(as_household(client), item, 2)

    assert response.status_code == 201
    body = response.json()
    assert set(body) == {"claim", "item"}
    assert body["claim"]["item_id"] == item
    assert body["claim"]["quantity"] == 2
    assert isinstance(body["claim"]["id"], int)
    datetime.fromisoformat(body["claim"]["created_at"])
    assert body["item"] == {
        "id": item,
        "name": "Fake Gift",
        "note": None,
        "price_cents": None,
        "store_url": body["item"]["store_url"],
        "image_url": None,
        "desired": 3,
        "claimed": 2,
    }
    assert "household_id" not in response.text


def test_a_claim_meant_for_another_household_is_409_and_adds_nothing(
    client, households, engine, item
):
    response = post_claim(as_household(client, ROE_TOKEN), item, 1, household_id=DOE_ID)

    assert response.status_code == 409
    assert response.json() == {"detail": "You're now signed in as another household"}
    assert claim_rows(engine) == []


def test_a_claim_that_names_no_household_is_422(client, households, engine, item):
    response = as_household(client).post(CLAIMS, json={"item_id": item, "quantity": 1})

    assert response.status_code == 422
    assert claim_rows(engine) == []


def test_claims_add_up_and_the_last_units_can_be_claimed(client, households, item):
    post_claim(as_household(client, DOE_TOKEN), item, 2)

    roe = post_claim(as_household(client, ROE_TOKEN), item, 1)

    assert roe.status_code == 201
    assert roe.json()["item"]["claimed"] == 3


def test_claiming_without_a_household_is_401_and_adds_nothing(client, households, engine, item):
    assert post_claim(client, item, 1).status_code == 401
    assert claim_rows(engine) == []


def test_the_claim_is_audited_as_the_household(client, households, engine, item):
    post_claim(as_household(client), item, 1)

    with Session(engine) as session:
        rows = session.exec(
            select(AuditLog).where(
                AuditLog.table_name == "registry_claim", AuditLog.action == "insert"
            )
        ).all()
    assert [(r.actor, r.household_id) for r in rows] == [(f"household:{DOE_ID}", DOE_ID)]


@pytest.mark.parametrize("quantity", [0, -1, 2_147_483_648, "two", True, 1.5, None])
def test_a_bad_quantity_is_422(client, households, engine, item, quantity):
    response = post_claim(as_household(client), item, quantity)

    assert response.status_code == 422
    assert claim_rows(engine) == []


@pytest.mark.parametrize("item_id", [0, -1, 2_147_483_648, "one", True, None])
def test_a_bad_item_id_is_422(client, households, engine, item_id):
    assert post_claim(as_household(client), item_id, 1).status_code == 422


@pytest.mark.parametrize("body", [{}, {"item_id": 1}, {"quantity": 1}])
def test_a_missing_field_is_422(client, households, body):
    assert as_household(client).post(CLAIMS, json=body).status_code == 422


def test_a_bad_body_without_a_cookie_is_401_first(client, households):
    # The household dependency raises before FastAPI reports the body's errors.
    assert client.post(CLAIMS, json={}).status_code == 401


def test_an_unknown_item_is_404(client, households, engine):
    response = post_claim(as_household(client), 999_999, 1)

    assert response.status_code == 404
    assert response.json() == {"detail": "Item not found"}
    assert claim_rows(engine) == []


def test_a_removed_item_is_404(client, households, engine):
    with engine.begin() as conn:
        removed = add_registry_item(conn, deleted_at="2027-01-01T00:00:00+00:00")

    response = post_claim(as_household(client), removed, 1)

    assert response.status_code == 404
    assert claim_rows(engine) == []


def test_asking_for_more_than_is_left_is_409_and_adds_nothing(client, households, engine, item):
    with engine.begin() as conn:
        add_registry_claim(conn, item, household_id=None, quantity=1)
        add_registry_claim(conn, item, household_id=ROE_ID, quantity=1)

    response = post_claim(as_household(client), item, 2)

    assert response.status_code == 409
    assert response.json() == {"detail": "Only 1 left"}
    assert len(claim_rows(engine)) == 2
    # Nothing is left wedged: the one remaining unit can still be claimed.
    assert post_claim(client, item, 1).status_code == 201


def test_a_fully_claimed_item_is_409_only_0_left(client, households, engine, item):
    with engine.begin() as conn:
        add_registry_claim(conn, item, household_id=ROE_ID, quantity=3)

    response = post_claim(as_household(client), item, 1)

    assert response.status_code == 409
    assert response.json() == {"detail": "Only 0 left"}


# Undo


def undo(client, claim_id, household_id=DOE_ID):
    return client.delete(f"{CLAIMS}/{claim_id}", params={"household_id": household_id})


def test_undo_from_a_page_showing_another_household_is_409(client, households, engine, item):
    with engine.begin() as conn:
        theirs = add_registry_claim(conn, item, household_id=ROE_ID)

    response = undo(as_household(client), theirs, household_id=ROE_ID)

    assert response.status_code == 409
    assert response.json() == {"detail": "You're now signed in as another household"}
    assert [c.id for c in claim_rows(engine)] == [theirs]


def test_undoing_removes_the_claim_and_frees_the_units(client, households, engine, item):
    with engine.begin() as conn:
        mine = add_registry_claim(conn, item, household_id=DOE_ID, quantity=3)

    response = undo(as_household(client), mine)

    assert response.status_code == 204
    assert response.content == b""
    assert claim_rows(engine) == []
    with Session(engine) as session:
        assert totals(session, [item]) == {item: 0}
        deleted = session.exec(
            select(AuditLog).where(
                AuditLog.table_name == "registry_claim", AuditLog.action == "delete"
            )
        ).all()
    assert [r.actor for r in deleted] == [f"household:{DOE_ID}"]
    assert post_claim(client, item, 3).status_code == 201


def test_undoing_someone_elses_claim_is_404(client, households, engine, item):
    with engine.begin() as conn:
        theirs = add_registry_claim(conn, item, household_id=ROE_ID)

    assert undo(as_household(client), theirs).status_code == 404
    assert [c.id for c in claim_rows(engine)] == [theirs]


def test_undoing_an_admin_mark_is_404(client, households, engine, item):
    with engine.begin() as conn:
        mark = add_registry_claim(conn, item, household_id=None)

    assert undo(as_household(client), mark).status_code == 404
    assert [c.id for c in claim_rows(engine)] == [mark]


def test_undoing_a_missing_claim_is_404(client, households):
    assert undo(as_household(client), 999_999).status_code == 404


def test_undoing_without_a_household_is_401(client, households, engine, item):
    with engine.begin() as conn:
        mine = add_registry_claim(conn, item, household_id=DOE_ID)

    assert undo(client, mine).status_code == 401
    assert len(claim_rows(engine)) == 1


@pytest.mark.parametrize("claim_id", [0, 2_147_483_648])
def test_a_bad_claim_id_is_422(client, households, claim_id):
    assert undo(as_household(client), claim_id).status_code == 422


def test_undo_still_works_after_the_item_was_removed(client, households, engine):
    with engine.begin() as conn:
        removed = add_registry_item(conn, deleted_at="2027-01-01T00:00:00+00:00")
        mine = add_registry_claim(conn, removed, household_id=DOE_ID)

    assert undo(as_household(client), mine).status_code == 204


def test_claims_on_a_removed_item_stay_in_the_list(client, households, engine):
    with engine.begin() as conn:
        removed = add_registry_item(conn, deleted_at="2027-01-01T00:00:00+00:00")
        mine = add_registry_claim(conn, removed, household_id=DOE_ID)

    claims = as_household(client).get(CLAIMS).json()["claims"]

    assert [c["id"] for c in claims] == [mine]


# Hidden for admins

ADMIN_TOKEN = "fake-admin-token"
ADMIN_REFUSAL = {
    "detail": "You're signed in to the admin dashboard. Use Mark covered there instead."
}


def admin_cookie(conn, expires_at="2099-01-01T00:00:00+00:00") -> str:
    """Insert an admin with a session, and return the cookie token that matches it."""
    user = add_admin_user(conn)
    add_admin_session(conn, user, id=hash_token(ADMIN_TOKEN), expires_at=expires_at)
    return ADMIN_TOKEN


def as_admin_too(client, engine, **kwargs):
    with engine.begin() as conn:
        client.cookies.set("admin_session", admin_cookie(conn, **kwargs), path="/api")
    return client


def test_an_admin_browser_sees_no_claims(client, households, engine, item):
    with engine.begin() as conn:
        add_registry_claim(conn, item, household_id=DOE_ID)
    as_admin_too(as_household(client), engine)

    response = client.get(CLAIMS)

    assert response.status_code == 200
    assert response.json() == {"claims": [], "hidden_for_admin": True}


def test_an_admin_browser_cannot_claim(client, households, engine, item):
    as_admin_too(as_household(client), engine)

    response = post_claim(client, item, 1)

    assert response.status_code == 403
    assert response.json() == ADMIN_REFUSAL
    assert claim_rows(engine) == []


def test_an_admin_browser_cannot_undo(client, households, engine, item):
    with engine.begin() as conn:
        mine = add_registry_claim(conn, item, household_id=DOE_ID)
    as_admin_too(as_household(client), engine)

    response = undo(client, mine)

    assert response.status_code == 403
    assert response.json() == ADMIN_REFUSAL
    assert [c.id for c in claim_rows(engine)] == [mine]


def test_a_bad_body_from_an_admin_browser_is_422_before_403(client, households, engine, item):
    as_admin_too(as_household(client), engine)

    assert post_claim(client, item, 0).status_code == 422


@pytest.mark.parametrize("cookie", ["expired", "unknown", "garbage"])
def test_an_admin_cookie_that_is_not_valid_is_ignored(client, households, engine, item, cookie):
    with engine.begin() as conn:
        mine = add_registry_claim(conn, item, household_id=DOE_ID)
    as_household(client)
    if cookie == "expired":
        as_admin_too(client, engine, expires_at="2000-01-01T00:00:00+00:00")
    else:
        client.cookies.set(
            "admin_session", "not-a-session" if cookie == "unknown" else "!!", path="/api"
        )

    listed = client.get(CLAIMS).json()
    assert listed["hidden_for_admin"] is False
    assert [c["id"] for c in listed["claims"]] == [mine]
    assert post_claim(client, item, 1).status_code == 201
    assert undo(client, mine).status_code == 204


def test_an_admin_cookie_alone_is_401_everywhere(client, households, engine, item):
    as_admin_too(client, engine)

    assert client.get(CLAIMS).status_code == 401
    assert post_claim(client, item, 1).status_code == 401
    assert undo(client, 1).status_code == 401


def request_with_cookie(value=None) -> Request:
    headers = [(b"cookie", f"admin_session={value}".encode())] if value else []
    return Request({"type": "http", "headers": headers})


def test_admin_present_is_true_only_for_a_live_admin_session(engine):
    with engine.begin() as conn:
        admin_cookie(conn)
    with Session(engine) as session:
        assert admin_present(session, request_with_cookie(ADMIN_TOKEN)) is True
        assert admin_present(session, request_with_cookie("not-a-session")) is False
        assert admin_present(session, request_with_cookie()) is False


def test_admin_present_is_false_for_an_expired_session(engine):
    with engine.begin() as conn:
        admin_cookie(conn, expires_at="2000-01-01T00:00:00+00:00")
    with Session(engine) as session:
        assert admin_present(session, request_with_cookie(ADMIN_TOKEN)) is False


# Logging


def test_no_log_line_carries_a_household_id_or_link_token(client, households, engine, item, caplog):
    caplog.set_level(logging.DEBUG, logger="wedding")
    as_household(client)
    with engine.begin() as conn:
        mine = add_registry_claim(conn, item, household_id=DOE_ID)

    client.get(CLAIMS)
    post_claim(client, item, 1)  # 201
    post_claim(client, 999_999, 1)  # 404
    post_claim(client, item, 3)  # 409
    post_claim(client, item, 0)  # 422
    undo(client, mine)  # 204
    undo(client, mine)  # 404
    as_admin_too(client, engine)
    post_claim(client, item, 1)  # 403

    haystack = caplog.text + " ".join(r.getMessage() for r in caplog.records)
    assert str(DOE_ID) not in haystack
    assert DOE_TOKEN not in haystack


def test_a_claim_on_a_removed_item_names_it(client, households, engine, item):
    with engine.begin() as conn:
        gone = add_registry_item(conn, name="Old Kettle", deleted_at="2027-01-01T00:00:00+00:00")
        add_registry_claim(conn, gone, household_id=DOE_ID)
        add_registry_claim(conn, item, household_id=DOE_ID)

    removed, listed = as_household(client).get(CLAIMS).json()["claims"]

    assert removed["removed_item_name"] == "Old Kettle"
    assert "removed_item_name" not in listed


def test_an_all_maybe_household_has_no_claims_access(client, households, engine, item):
    with Session(engine) as session:
        session.add(Guest(household_id=DOE_ID, first_name="Jane", last_name="Doe", maybe=True))
        session.commit()
    as_household(client)

    assert client.get(CLAIMS).status_code == 401
    made = client.post(CLAIMS, json={"item_id": item, "quantity": 1, "household_id": DOE_ID})
    assert made.status_code == 401


def test_a_household_hidden_while_its_claim_waits_claims_nothing(
    client, households, engine, item, monkeypatch
):
    def hide_then_claim(session, *args):
        with Session(engine) as other:
            other.add(Guest(household_id=DOE_ID, first_name="Jane", last_name="Doe", maybe=True))
            other.commit()
        return claim(session, *args)

    monkeypatch.setattr(registry, "claim", hide_then_claim)

    made = as_household(client).post(
        CLAIMS, json={"item_id": item, "quantity": 1, "household_id": DOE_ID}
    )

    assert made.status_code == 401
    with Session(engine) as session:
        assert session.exec(select(RegistryClaim)).all() == []
