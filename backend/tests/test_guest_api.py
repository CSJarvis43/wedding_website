import hashlib
import logging
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.main import app
from wedding.models import Household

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
