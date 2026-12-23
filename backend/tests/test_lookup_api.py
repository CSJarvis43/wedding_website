import logging
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding.guest_auth import link_limiter, lookup_limiter
from wedding.main import app
from wedding.models import AuditLog, Guest, Household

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


# Validation

TYPED_FIRST = "Zzyzx"
TYPED_LAST = "Quuxby"


@pytest.mark.parametrize(
    ("first", "last", "field"),
    [
        ("", TYPED_LAST, "first_name"),
        ("   ", TYPED_LAST, "first_name"),
        (TYPED_FIRST, "", "last_name"),
        (TYPED_FIRST, "   ", "last_name"),
        ("a" * 101, TYPED_LAST, "first_name"),
        (TYPED_FIRST, "b" * 101, "last_name"),
    ],
)
def test_a_blank_or_over_long_name_is_422_and_never_echoed(client, households, first, last, field):
    response = lookup(client, first, last)

    assert response.status_code == 422
    assert [e["loc"][-1] for e in response.json()["detail"]] == [field]
    for typed in (TYPED_FIRST, TYPED_LAST, "a" * 101, "b" * 101):
        assert typed not in response.text


def test_surrounding_whitespace_is_ignored(client, households):
    assert lookup(client, "  Jane ", " Doe  ").status_code == 204


# Rate limit


def test_the_11th_lookup_from_an_ip_is_429(client, households):
    statuses = [
        lookup(client, *(("Jane", "Doe") if i % 2 else ("No", "Body"))).status_code
        for i in range(10)
    ]
    assert 429 not in statuses
    assert set(statuses) == {204, 404}

    response = lookup(client)

    assert response.status_code == 429
    assert response.json() == {"detail": "Too many attempts. Try again later."}
    assert "set-cookie" not in response.headers


def test_successful_lookups_count(client, households):
    assert [lookup(client).status_code for _ in range(10)] == [204] * 10
    assert lookup(client).status_code == 429


def test_invalid_requests_do_not_use_a_slot(client, households):
    for _ in range(15):
        assert lookup(client, "", TYPED_LAST).status_code == 422
    assert lookup(client).status_code == 204


def test_parallel_lookups_never_exceed_the_limit(client, households):
    with ThreadPoolExecutor(max_workers=15) as pool:
        codes = list(pool.map(lambda _: lookup(client).status_code, range(15)))

    assert codes.count(429) == 5


# Logging


def test_typed_names_are_never_logged(client, households, caplog):
    caplog.set_level(logging.DEBUG)
    requests = [
        (TYPED_FIRST, TYPED_LAST),  # 404
        ("Jane", "Doe"),  # 204
        ("Sam", "Smith"),  # 200
        ("", TYPED_LAST),  # 422
    ]
    for first, last in requests:
        lookup(client, first, last)
    for _ in range(10):  # 429
        lookup(client, TYPED_FIRST, TYPED_LAST)

    assert "guest lookup no_match ip=" in caplog.text
    logged = caplog.text + " ".join(str(r.args) for r in caplog.records)
    for typed in (TYPED_FIRST, TYPED_LAST, "Jane", "Smith"):
        assert typed not in logged


# Session

ADDRESS = {
    "line1": "123 Example St",
    "line2": None,
    "city": "Anytown",
    "state": "CO",
    "zip": "80513",
}


def test_after_a_lookup_the_guest_can_read_their_household_and_save_an_address(
    client, households, engine
):
    assert lookup(client).status_code == 204

    me = client.get("/api/household/me")
    assert me.status_code == 200
    assert me.json()["display_name"] == "The Doe Family"

    sent = {**ADDRESS, "household_id": me.json()["id"]}
    assert client.put("/api/household/address", json=sent).status_code == 204
    with Session(engine) as session:
        actors = session.exec(
            select(AuditLog.actor).where(
                AuditLog.table_name == "household", AuditLog.action == "update"
            )
        ).all()
    assert actors == [f"household:{households['doe']}"]


def test_a_maybe_guest_gets_the_same_answer_as_an_unknown_name(client, households, engine):
    with Session(engine) as session:
        guest = session.exec(select(Guest).where(Guest.household_id == households["doe"])).one()
        guest.maybe = True
        session.commit()

    response = lookup(client)

    assert response.status_code == 404
    assert response.json() == NOT_FOUND
    assert "set-cookie" not in response.headers
