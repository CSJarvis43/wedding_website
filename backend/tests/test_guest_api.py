import hashlib
import logging
from datetime import UTC, datetime, timedelta
from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlmodel import Session, select

from wedding import guest_api
from wedding.addresses import lock_household
from wedding.db import get_engine, get_session
from wedding.guest_auth import link_limiter, require_household
from wedding.main import app
from wedding.models import AuditLog, Guest, Household

TOKEN = "fake-token-000000000001"
REMOVED_TOKEN = "fake-token-000000000002"
NOT_FOUND = {"detail": "Link not found"}


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def household(engine) -> Household:
    with Session(engine) as session:
        doe = Household(display_name="The Doe Family", link_token=TOKEN)
        session.add(doe)
        session.add(
            Household(
                display_name="The Roe Family",
                link_token=REMOVED_TOKEN,
                deleted_at=datetime(2027, 1, 1, tzinfo=UTC),
            )
        )
        session.commit()
        session.refresh(doe)
        return doe


class FakeClock:
    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture(autouse=True)
def reset_link_limiter():
    link_limiter.reset()
    yield
    link_limiter.reset()


@pytest.fixture
def clock(monkeypatch) -> FakeClock:
    fake = FakeClock()
    monkeypatch.setattr(link_limiter, "clock", fake)
    return fake


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def open_link(client, token=TOKEN):
    return client.post("/api/household/session", json={"token": token})


def test_a_valid_token_sets_the_link_cookie(client, household):
    response = open_link(client)

    assert response.status_code == 204
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"guest_link={TOKEN};")
    flags = cookie.lower()
    assert "httponly" in flags
    assert "secure" in flags
    assert "samesite=strict" in flags
    assert "path=/api" in flags
    assert f"max-age={400 * 24 * 60 * 60}" in flags


@pytest.mark.parametrize(
    "token",
    [
        "fake-token-000000009999",  # well-formed, no such household
        REMOVED_TOKEN,  # a removed household
        "short",  # malformed
        "not url safe!!!!!!!!!!!!!!",
        "a" * 201,  # over-long
    ],
)
def test_every_kind_of_bad_token_gets_the_same_404_and_no_cookie(client, household, token):
    response = open_link(client, token)

    assert response.status_code == 404
    assert response.json() == NOT_FOUND
    assert "set-cookie" not in response.headers


def test_a_failed_open_is_logged_with_a_hash_of_the_token_not_the_token(client, household, caplog):
    caplog.set_level(logging.WARNING, logger="wedding.guest_api")

    open_link(client, "fake-token-000000009999")

    messages = [r.getMessage() for r in caplog.records if r.name == "wedding.guest_api"]
    token_hash = hashlib.sha256(b"fake-token-000000009999").hexdigest()[:12]
    assert len(messages) == 1
    assert f"token={token_hash}" in messages[0]
    assert "ip=testclient" in messages[0]
    assert "fake-token-000000009999" not in messages[0]


# Recognizing a household


def test_me_without_a_cookie_is_401(client, household):
    assert client.get("/api/household/me").status_code == 401


def test_me_after_opening_the_link_returns_the_name_and_whether_an_address_is_on_file(
    client, household
):
    open_link(client)

    response = client.get("/api/household/me")

    assert response.status_code == 200
    assert response.json() == {
        "id": household.id,
        "display_name": "The Doe Family",
        "has_address": False,
    }


def test_me_responses_are_never_cached_including_errors(client, household):
    assert client.get("/api/household/me").headers["cache-control"] == "no-store"  # 401
    open_link(client)
    assert client.get("/api/household/me").headers["cache-control"] == "no-store"
    assert open_link(client, "fake-token-000000009999").headers["cache-control"] == "no-store"


def test_an_old_cookie_stops_working_once_the_token_is_changed(client, household, engine):
    open_link(client)
    with Session(engine) as session:
        row = session.get(Household, household.id)
        row.link_token = "fake-token-000000000099"
        session.add(row)
        session.commit()

    assert client.get("/api/household/me").status_code == 401


def test_a_cookie_stops_working_once_the_household_is_removed(client, household, engine):
    open_link(client)
    with Session(engine) as session:
        row = session.get(Household, household.id)
        row.deleted_at = datetime(2027, 1, 1, tzinfo=UTC)
        session.add(row)
        session.commit()

    assert client.get("/api/household/me").status_code == 401


def test_a_well_formed_cookie_for_no_household_is_401(client, household):
    client.cookies.set("guest_link", "fake-token-000000009999")

    assert client.get("/api/household/me").status_code == 401


@pytest.mark.parametrize("value", ["not-url-safe-!!!!!!!!!!!!!!", "a" * 300])
def test_a_malformed_cookie_is_401_without_querying_the_database(client, household, value):
    statements = []
    event.listen(get_engine(), "before_cursor_execute", lambda *args: statements.append(args[2]))
    client.cookies.set("guest_link", value)

    assert client.get("/api/household/me").status_code == 401
    assert statements == []


def test_changes_in_a_household_request_are_logged_as_that_household(
    migrated_database, household, engine
):
    probe = FastAPI()

    @probe.post("/probe")
    def rename(
        current: Annotated[Household, Depends(require_household)],
        session: Annotated[Session, Depends(get_session)],
    ) -> None:
        current.display_name = "The Doe-Roe Family"
        session.add(current)
        session.commit()

    with TestClient(probe, base_url="https://testserver") as client:
        client.cookies.set("guest_link", TOKEN)
        assert client.post("/probe").status_code == 200

    with Session(engine) as session:
        actors = session.exec(
            select(AuditLog.actor).where(
                AuditLog.table_name == "household", AuditLog.action == "update"
            )
        ).all()
    assert actors == [f"household:{household.id}"]


# Rate limit

BAD = "fake-token-000000009999"


def fail_opens(client, times):
    for _ in range(times):
        assert open_link(client, BAD).status_code == 404


def test_the_21st_failed_open_from_an_ip_is_429_even_with_a_valid_token(client, household, clock):
    fail_opens(client, 20)

    response = open_link(client)

    assert response.status_code == 429
    assert response.json() == {"detail": "Too many attempts. Try again later."}
    assert "set-cookie" not in response.headers


def test_an_over_long_token_counts_as_a_failure(client, household, clock):
    for _ in range(20):
        assert open_link(client, "a" * 201).status_code == 404

    assert open_link(client).status_code == 429


def test_successful_opens_do_not_count(client, household, clock):
    for _ in range(25):
        assert open_link(client).status_code == 204


def test_another_ip_is_not_blocked(client, household, clock, migrated_database):
    fail_opens(client, 20)

    with TestClient(app, base_url="https://testserver", client=("203.0.113.9", 50000)) as other:
        assert open_link(other).status_code == 204


def test_opening_works_again_once_the_window_passes(client, household, clock):
    fail_opens(client, 20)
    assert open_link(client).status_code == 429

    clock.now += 15 * 60

    assert open_link(client).status_code == 204


def test_expired_windows_are_swept_so_the_limiter_does_not_grow(client, household, clock):
    fail_opens(client, 3)
    assert len(link_limiter) == 1

    clock.now += 15 * 60
    open_link(client)

    assert len(link_limiter) == 0


# The address

OTHER_TOKEN = "fake-token-000000000003"
ADDRESS = {
    "line1": "123 Example St",
    "line2": "Apt 4",
    "city": "Anytown",
    "state": "CO",
    "zip": "80513",
}


@pytest.fixture
def other_household(engine) -> Household:
    with Session(engine) as session:
        other = Household(display_name="The Poe Family", link_token=OTHER_TOKEN)
        session.add(other)
        session.commit()
        session.refresh(other)
        return other


def put_address(client, body=None, household_id=None):
    """Send an address as the page does, naming the household it shows (by default, the
    signed-in one)."""
    shown = household_id or client.get("/api/household/me").json().get("id", 1)
    sent = {**(ADDRESS if body is None else body), "household_id": shown}
    return client.put("/api/household/address", json=sent)


def stored(engine, household_id: int) -> Household:
    with Session(engine) as session:
        return session.get(Household, household_id)


def address_of(row: Household) -> dict:
    return {
        "line1": row.address_line1,
        "line2": row.address_line2,
        "city": row.city,
        "state": row.state,
        "zip": row.zip,
    }


def test_the_address_without_a_cookie_is_401_and_changes_nothing(client, household, engine):
    response = put_address(client)

    assert response.status_code == 401
    assert stored(engine, household.id).address_line1 is None


def test_an_address_is_saved_trimmed_on_the_cookies_household_only(
    client, household, other_household, engine
):
    open_link(client)
    before = datetime.now(UTC)

    response = put_address(
        client,
        {
            "line1": "  123 Example St ",
            "line2": " Apt 4 ",
            "city": " Anytown ",
            "state": "co",
            "zip": " 80513 ",
        },
    )

    after = datetime.now(UTC)
    assert response.status_code == 204
    assert response.content == b""
    row = stored(engine, household.id)
    assert address_of(row) == ADDRESS
    assert before <= row.address_submitted_at <= after
    untouched = stored(engine, other_household.id)
    assert address_of(untouched) == dict.fromkeys(ADDRESS)
    assert untouched.address_submitted_at is None


def test_an_address_meant_for_another_household_is_409_and_saves_nothing(
    client, household, other_household, engine
):
    # A second link opened in another tab changed the cookie under the first tab's page.
    open_link(client, OTHER_TOKEN)

    response = put_address(client, household_id=household.id)

    assert response.status_code == 409
    assert response.json() == {"detail": "You're now signed in as another household"}
    assert stored(engine, household.id).address_line1 is None
    assert stored(engine, other_household.id).address_line1 is None


def test_an_address_that_names_no_household_is_422(client, household, engine):
    open_link(client)

    response = client.put("/api/household/address", json=ADDRESS)

    assert response.status_code == 422
    assert stored(engine, household.id).address_line1 is None


def test_sending_again_with_a_blank_line2_clears_it_and_moves_the_time_forward(
    client, household, engine
):
    open_link(client)
    put_address(client)
    first = stored(engine, household.id).address_submitted_at

    response = put_address(client, {**ADDRESS, "line2": "  "})

    assert response.status_code == 204
    row = stored(engine, household.id)
    assert row.address_line2 is None
    assert row.address_submitted_at > first


def test_an_invalid_zip_is_422_and_changes_nothing(client, household, engine):
    open_link(client)
    put_address(client)

    response = put_address(client, {**ADDRESS, "line1": "456 Example Ave", "zip": "8051"})

    assert response.status_code == 422
    assert [e["loc"][-1] for e in response.json()["detail"]] == ["zip"]
    assert stored(engine, household.id).address_line1 == "123 Example St"


def test_saving_an_address_is_logged_as_that_household(client, household, engine):
    open_link(client)

    put_address(client)

    with Session(engine) as session:
        actors = session.exec(
            select(AuditLog.actor).where(
                AuditLog.table_name == "household", AuditLog.action == "update"
            )
        ).all()
    assert actors == [f"household:{household.id}"]


def test_me_says_whether_an_address_is_on_file(client, household):
    open_link(client)
    assert client.get("/api/household/me").json()["has_address"] is False

    put_address(client)

    assert client.get("/api/household/me").json()["has_address"] is True


def test_nothing_the_guest_api_returns_contains_an_address(client, household):
    open_link(client)
    responses = [
        put_address(client),
        client.get("/api/household/me"),
        put_address(client, {**ADDRESS, "zip": "bad"}),
        put_address(client, {"line2": "Apt 4"}),
        client.put("/api/household/address", content="not json"),
    ]

    for response in responses:
        for value in ADDRESS.values():
            assert value not in response.text


def test_a_removed_households_cookie_cannot_save_an_address(client, household, engine):
    open_link(client)
    with Session(engine) as session:
        row = session.get(Household, household.id)
        row.deleted_at = datetime(2027, 1, 1, tzinfo=UTC) - timedelta(days=1)
        session.add(row)
        session.commit()

    response = put_address(client)

    assert response.status_code == 401
    assert stored(engine, household.id).address_line1 is None


def signout(client):
    return client.post("/api/household/signout")


def test_signout_without_a_cookie_is_204(client, household):
    response = signout(client)

    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"


def test_signout_deletes_the_link_cookie_with_the_attributes_it_was_set_with(client, household):
    open_link(client)
    assert client.get("/api/household/me").status_code == 200

    response = signout(client)

    assert response.status_code == 204
    cookie = response.headers["set-cookie"].lower()
    assert cookie.startswith("guest_link=")
    assert TOKEN not in cookie
    for flag in ("max-age=0", "path=/api", "httponly", "secure", "samesite=strict"):
        assert flag in cookie
    assert client.get("/api/household/me").status_code == 401


def test_signout_does_not_touch_the_household(client, household, engine):
    open_link(client)

    signout(client)

    assert stored(engine, household.id).link_token == TOKEN
    assert open_link(client).status_code == 204


def test_nothing_the_guest_api_returns_contains_a_guests_email_or_phone(client, household, engine):
    with Session(engine) as session:
        session.add(
            Guest(
                household_id=household.id,
                first_name="Jane",
                last_name="Doe",
                email="jane@example.com",
                phone="+12025550100",
            )
        )
        session.commit()

    session_response = open_link(client)
    me = client.get("/api/household/me")
    saved = put_address(client)
    rejected = put_address(client, {**ADDRESS, "zip": "bad"})

    assert set(me.json()) == {"id", "display_name", "has_address"}
    for response in (session_response, me, saved, rejected):
        assert "jane@example.com" not in response.text
        assert "+12025550100" not in response.text


# Maybe guests (D31): a household with only maybes behaves as if it isn't there.


def add_guests(engine, household_id: int, **names_to_maybe: bool) -> None:
    """Add a fake guest per name, e.g. `John=False, Jane=True`."""
    with Session(engine) as session:
        for first, maybe in names_to_maybe.items():
            session.add(
                Guest(household_id=household_id, first_name=first, last_name="Doe", maybe=maybe)
            )
        session.commit()


def set_maybe(engine, household_id: int, maybe: bool) -> None:
    with Session(engine) as session:
        for guest in session.exec(select(Guest).where(Guest.household_id == household_id)):
            guest.maybe = maybe
        session.commit()


def test_an_all_maybe_households_link_answers_like_an_unknown_one(client, household, engine):
    add_guests(engine, household.id, John=True, Jane=True)

    response = open_link(client)

    assert response.status_code == 404
    assert response.json() == NOT_FOUND
    assert "set-cookie" not in response.headers


def test_a_household_with_one_invited_guest_can_open_its_link(client, household, engine):
    add_guests(engine, household.id, John=False, Jane=True)

    assert open_link(client).status_code == 204
    assert client.get("/api/household/me").status_code == 200


def test_marking_a_guest_invited_brings_the_same_link_and_cookie_back(client, household, engine):
    open_link(client)
    add_guests(engine, household.id, Jane=True)
    assert client.get("/api/household/me").status_code == 401

    set_maybe(engine, household.id, False)

    assert client.get("/api/household/me").status_code == 200
    assert open_link(client).status_code == 204


def test_an_all_maybe_households_cookie_cannot_save_an_address(client, household, engine):
    open_link(client)
    add_guests(engine, household.id, Jane=True)

    response = put_address(client, household_id=household.id)

    assert response.status_code == 401
    assert stored(engine, household.id).address_line1 is None


def test_a_household_hidden_while_its_save_waits_for_the_lock_saves_nothing(
    client, household, engine, monkeypatch
):
    add_guests(engine, household.id, Jane=False)
    open_link(client)

    def hide_then_lock(*args):
        set_maybe(engine, household.id, True)
        return lock_household(*args)

    monkeypatch.setattr(guest_api, "lock_household", hide_then_lock)

    response = put_address(client, household_id=household.id)

    assert response.status_code == 401
    assert stored(engine, household.id).address_line1 is None


def test_removed_maybes_do_not_hide_a_household(client, household, engine):
    add_guests(engine, household.id, Jane=True)
    with Session(engine) as session:
        guest = session.exec(select(Guest).where(Guest.household_id == household.id)).one()
        guest.deleted_at = datetime(2027, 1, 1, tzinfo=UTC)
        session.commit()

    assert open_link(client).status_code == 204
