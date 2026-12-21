import hashlib
import logging
from datetime import UTC, datetime
from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlmodel import Session, select

from wedding.db import get_engine, get_session
from wedding.guest_auth import require_household
from wedding.main import app
from wedding.models import AuditLog, Household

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


def test_me_after_opening_the_link_returns_only_the_display_name(client, household):
    open_link(client)

    response = client.get("/api/household/me")

    assert response.status_code == 200
    assert response.json() == {"display_name": "The Doe Family"}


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
