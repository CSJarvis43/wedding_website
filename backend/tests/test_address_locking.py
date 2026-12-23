"""Both address PUTs lock the household, so a save that overlaps another write is all or nothing.

Each test holds the household's row in a second connection with an uncommitted change, sends a
PUT, waits until Postgres says the PUT is blocked on that connection, and then commits.
"""

import threading
import time
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlmodel import Session, select

from wedding.auth import hash_password, login_limiter
from wedding.main import app
from wedding.models import AdminUser, AuditLog, Household

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
TOKEN = "fake-token-000000000001"
# What the PUT sends. Line 2 is blank, as it was before the other writer filled it in.
SENT = {
    "line1": "123 Example St",
    "line2": "",
    "city": "Anytown",
    "state": "NY",
    "zip": "12345",
}
OTHER_WRITE = text(
    "update household set address_line1 = '456 Example Ave', address_line2 = 'Apt 4',"
    " city = 'Otherville', state = 'CO', zip = '80513', address_submitted_at = now()"
    " where id = :id"
)
REMOVE = text("update household set deleted_at = now() where id = :id")
RESET_LINK = text("update household set link_token = 'fake-token-000000000099' where id = :id")


@pytest.fixture
def engine(migrated_database, monkeypatch):
    # A statement stuck behind a lock gives up, so a failing test can't hang the suite.
    monkeypatch.setenv("PGOPTIONS", "-c lock_timeout=10s")
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture(autouse=True)
def reset_login_limiter():
    login_limiter.reset()
    yield
    login_limiter.reset()


@pytest.fixture
def household_id(engine) -> int:
    with Session(engine) as session:
        household = Household(
            display_name="The Doe Family",
            link_token=TOKEN,
            address_line1="789 Example Rd",
            city="Oldtown",
            state="NY",
            zip="12345",
            address_submitted_at=datetime(2027, 1, 1, tzinfo=UTC),
        )
        session.add(household)
        session.commit()
        return household.id


@pytest.fixture
def client(engine):
    # https, so the client sends back the Secure cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture(params=["admin", "guest"])
def put(request, engine, client, household_id):
    """Sign in and return (send the address PUT, the status when the household is gone)."""
    if request.param == "admin":
        with Session(engine) as session:
            session.add(AdminUser(email=EMAIL, password_hash=hash_password(PASSWORD)))
            session.commit()
        login = client.post("/api/admin/login", json={"email": EMAIL, "password": PASSWORD})
        url, gone = f"/api/admin/households/{household_id}/address", 404
    else:
        login = client.post("/api/household/session", json={"token": TOKEN})
        url, gone = "/api/household/address", 401
    assert login.status_code == 204
    sent = {**SENT, "household_id": household_id}  # the admin route ignores it
    return (lambda: client.put(url, json=sent)), gone


def put_during(engine, conn, statement, household_id: int, send):
    """The PUT's response when `statement` commits while the PUT is waiting for it."""
    outcome = {}
    thread = threading.Thread(target=lambda: outcome.update(response=send()), daemon=True)
    with engine.connect() as other:
        try:
            pid = other.execute(text("select pg_backend_pid()")).scalar_one()
            other.execute(statement, {"id": household_id})
            thread.start()
            blocked = text(
                "select count(*) from pg_stat_activity where :pid = any(pg_blocking_pids(pid))"
            )
            deadline = time.monotonic() + 5
            while not conn.execute(blocked, {"pid": pid}).scalar_one():
                assert time.monotonic() < deadline, f"the PUT never waited: {outcome!r}"
                time.sleep(0.02)
            other.commit()
        finally:
            other.rollback()  # no-op after the commit; otherwise it frees the PUT
            if thread.ident is not None:
                thread.join(timeout=15)
    assert not thread.is_alive()
    return outcome["response"]


def stored(engine, household_id: int) -> tuple:
    with Session(engine) as session:
        row = session.get(Household, household_id)
        return (row.address_line1, row.address_line2, row.city, row.state, row.zip)


def address_audits(engine) -> list[AuditLog]:
    with Session(engine) as session:
        return list(
            session.exec(
                select(AuditLog).where(
                    AuditLog.table_name == "household", AuditLog.action == "update"
                )
            )
        )


def test_a_save_that_waits_for_another_replaces_the_whole_address(engine, conn, household_id, put):
    send, _gone = put

    response = put_during(engine, conn, OTHER_WRITE, household_id, send)

    assert response.status_code == 204
    assert stored(engine, household_id) == ("123 Example St", None, "Anytown", "NY", "12345")
    [entry] = address_audits(engine)
    assert entry.changes["address_line1"] == ["456 Example Ave", "123 Example St"]
    assert entry.changes["address_line2"] == ["Apt 4", None]
    assert entry.changes["city"] == ["Otherville", "Anytown"]
    assert entry.changes["state"] == ["CO", "NY"]
    assert entry.changes["zip"] == ["80513", "12345"]


def test_a_household_removed_while_a_save_waits_is_not_written(engine, conn, household_id, put):
    send, gone = put

    response = put_during(engine, conn, REMOVE, household_id, send)

    assert response.status_code == gone
    assert stored(engine, household_id) == ("789 Example Rd", None, "Oldtown", "NY", "12345")
    assert [e for e in address_audits(engine) if "address_line1" in e.changes] == []


@pytest.mark.parametrize("put", ["guest"], indirect=True)
def test_a_link_reset_while_a_guest_save_waits_ends_it(engine, conn, household_id, put):
    send, gone = put

    response = put_during(engine, conn, RESET_LINK, household_id, send)

    assert response.status_code == gone
    assert stored(engine, household_id) == ("789 Example Rd", None, "Oldtown", "NY", "12345")
