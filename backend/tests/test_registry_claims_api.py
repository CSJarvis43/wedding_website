import pytest
from fastapi.testclient import TestClient
from pg_helpers import add_registry_claim, add_registry_item
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.main import app
from wedding.models import Household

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
