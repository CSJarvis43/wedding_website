import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.guest_auth import link_limiter, lookup_limiter
from wedding.main import app
from wedding.models import Guest, Household

DOE_TOKEN = "fake-token-000000000001"
ROE_TOKEN = "fake-token-000000000002"
SMITH_A_TOKEN = "fake-token-000000000003"
SMITH_B_TOKEN = "fake-token-000000000004"
NOT_FOUND = {"detail": "We couldn't find you. Please contact the couple."}


@pytest.fixture(autouse=True)
def reset_limiters():
    for limiter in (lookup_limiter, link_limiter):
        limiter.reset()
    yield
    for limiter in (lookup_limiter, link_limiter):
        limiter.reset()


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def households(engine) -> dict[str, int]:
    """Fake households: one Doe, one Roe, and two sharing the last name Smith."""
    seed = {
        "doe": ("The Doe Family", DOE_TOKEN, [("Jane", "Doe")]),
        "roe": ("The Roe Family", ROE_TOKEN, [("Richard", "Roe")]),
        "smith_a": ("The Smith Family", SMITH_A_TOKEN, [("Sam", "Smith")]),
        "smith_b": ("The Smith-Jones Family", SMITH_B_TOKEN, [("Sam", "Smith-Jones")]),
    }
    ids = {}
    with Session(engine) as session:
        for key, (name, token, guests) in seed.items():
            household = Household(display_name=name, link_token=token)
            session.add(household)
            session.flush()
            ids[key] = household.id
            for first, last in guests:
                session.add(Guest(household_id=household.id, first_name=first, last_name=last))
        session.commit()
    return ids


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def lookup(client, first="Jane", last="Doe", **extra):
    return client.post(
        "/api/household/lookup", json={"first_name": first, "last_name": last, **extra}
    )


def test_one_match_signs_the_guest_in_with_the_link_cookie(client, households):
    response = lookup(client)

    assert response.status_code == 204
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"guest_link={DOE_TOKEN};")
    flags = cookie.lower()
    for flag in ("httponly", "secure", "samesite=strict", "path=/api", "max-age=34560000"):
        assert flag in flags


def test_several_matches_return_choices_and_no_cookie(client, households):
    response = lookup(client, "Sam", "Smith")

    assert response.status_code == 200
    assert "set-cookie" not in response.headers
    assert response.json() == {
        "choices": [
            {"id": households["smith_a"], "display_name": "The Smith Family"},
            {"id": households["smith_b"], "display_name": "The Smith-Jones Family"},
        ]
    }


def test_choosing_one_of_the_matches_signs_that_household_in(client, households):
    response = lookup(client, "Sam", "Smith", household_id=households["smith_b"])

    assert response.status_code == 204
    assert response.headers["set-cookie"].startswith(f"guest_link={SMITH_B_TOKEN};")


def test_a_single_match_accepts_its_own_household_id(client, households):
    response = lookup(client, household_id=households["doe"])

    assert response.status_code == 204


def test_no_match_and_a_household_outside_the_matches_get_the_same_404(client, households):
    nobody = lookup(client, "Nobody", "Here")
    outside = lookup(client, "Sam", "Smith", household_id=households["roe"])
    outside_single = lookup(client, household_id=households["roe"])

    for response in (nobody, outside, outside_single):
        assert response.status_code == 404
        assert response.json() == NOT_FOUND
        assert "set-cookie" not in response.headers


def test_the_openapi_schema_builds_with_the_lookup_route():
    assert "/api/household/lookup" in app.openapi()["paths"]
