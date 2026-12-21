"""The admin Postable import API: preview, resolve and confirm."""

import logging
import tempfile
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, func, select
from test_postable_import import (
    SENTINELS,
    export_csv,
    export_xlsx,
    postable_row,
)

from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AdminSession, AdminUser, AuditLog, Guest, Household
from wedding.spreadsheets import MAX_BYTES, MAX_ROWS

BASE = "/api/admin/imports/postable"
PREVIEW = f"{BASE}/preview"
RESOLVE = f"{BASE}/resolve"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin(engine) -> AdminUser:
    with Session(engine) as session:
        admin = AdminUser(email="admin@example.com", password_hash="not-used-here")
        session.add(admin)
        session.commit()
        session.refresh(admin)
        return admin


@pytest.fixture
def client(migrated_database):
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def admin_client(client, engine, admin):
    """A client with a live admin session cookie."""
    token = "test-session-token"
    with Session(engine) as session:
        session.add(
            AdminSession(
                id=hash_token(token),
                admin_user_id=admin.id,
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
        session.commit()
    client.cookies.set("admin_session", token)
    return client


def seed_household(engine, name="The Does", guests=(("Jane", "Doe"),), deleted=False) -> int:
    with Session(engine) as session:
        household = Household(
            display_name=name,
            link_token=f"{abs(hash(name)) % 10**22:022d}",
            deleted_at=datetime.now(UTC) if deleted else None,
        )
        session.add(household)
        session.flush()
        for first, last in guests:
            session.add(Guest(household_id=household.id, first_name=first, last_name=last))
        session.commit()
        return household.id


def counts(engine) -> tuple[int, int, int]:
    with Session(engine) as session:
        return tuple(
            session.exec(select(func.count()).select_from(table)).one()
            for table in (Household, Guest, AuditLog)
        )


def preview(client, fmt, content):
    return client.post(PREVIEW, params={"format": fmt}, content=content)


# Preview


@pytest.mark.parametrize("url", [PREVIEW, RESOLVE])
def test_preview_and_resolve_require_an_admin_session(client, url):
    response = client.post(url, params={"format": "csv"}, content=b"")

    assert response.status_code == 401


def test_a_csv_and_an_xlsx_give_the_same_plan(admin_client, engine):
    seed_household(engine)
    rows = [postable_row(), postable_row(**{"First Name": "Mary", "Last Name": "Roe"})]

    from_csv = preview(admin_client, "csv", export_csv(rows))
    from_xlsx = preview(admin_client, "xlsx", export_xlsx(rows))

    assert from_csv.status_code == from_xlsx.status_code == 200
    assert from_csv.json() == from_xlsx.json()
    body = from_csv.json()
    assert (body["rows_total"], body["households_matched"]) == (2, 1)
    assert body["rows"][0]["match"]["kind"] == "full_name"
    assert body["rows"][1]["match"]["kind"] == "none"


def test_the_preview_is_not_cached(admin_client):
    response = preview(admin_client, "csv", export_csv([postable_row()]))

    assert response.headers["cache-control"] == "no-store"


def test_an_upload_over_the_size_limit_is_413(admin_client):
    response = preview(admin_client, "csv", b"a" * (MAX_BYTES + 1))

    assert response.status_code == 413
    assert "1 MB" in response.json()["detail"]


@pytest.mark.parametrize(
    ("fmt", "content", "message"),
    [
        ("pdf", b"%PDF-1.7", "CSV or XLSX"),
        ("csv", b"First Name,Last Name\nJane,Doe\n", "Postal Code"),
        ("csv", export_csv([postable_row()] * (MAX_ROWS + 1)), str(MAX_ROWS)),
    ],
    ids=["not-a-spreadsheet", "missing-column", "too-many-rows"],
)
def test_an_unusable_file_is_422_with_a_message(admin_client, engine, fmt, content, message):
    before = counts(engine)

    response = preview(admin_client, fmt, content)

    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert counts(engine) == before


def test_a_bad_phone_with_a_good_address_previews_as_apply(admin_client, engine, caplog):
    seed_household(engine)
    row = postable_row(**{"Main Phone": "555-0100"})

    with caplog.at_level(logging.DEBUG):
        response = preview(admin_client, "csv", export_csv([row]))

    plan = response.json()["rows"][0]
    assert plan["default_action"] == "apply"
    assert plan["people"][0]["phone"]["errors"][0]["field"] == "phone"
    for sentinel in SENTINELS:
        assert sentinel not in response.text
    for secret in (*SENTINELS, "guest@example.com", "123 Example St", "555-0100"):
        assert secret not in caplog.text


def test_the_preview_saves_nothing_and_writes_no_file(admin_client, engine, monkeypatch, tmp_path):
    seed_household(engine)
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    before = counts(engine)

    response = preview(admin_client, "xlsx", export_xlsx([postable_row()]))

    assert response.status_code == 200
    assert counts(engine) == before
    assert list(tmp_path.iterdir()) == []


# Resolve


def source_of(admin_client, row=None):
    response = preview(admin_client, "csv", export_csv([row or postable_row()]))
    return response.json()["rows"][0]["source"]


def test_resolve_replans_the_row_against_the_chosen_household(admin_client, engine):
    seed_household(engine)
    other = seed_household(engine, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    source = source_of(admin_client)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": other})

    assert response.status_code == 200
    plan = response.json()
    assert plan["match"] == {
        "kind": "chosen",
        "household_id": other,
        "candidates": [],
        "message": None,
    }
    assert plan["household"]["id"] == other
    assert [p["guest_id"] is not None for p in plan["people"]] == [True, True]
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("which", ["unknown", "removed"])
def test_resolve_404s_for_an_unknown_or_removed_household(admin_client, engine, which):
    source = source_of(admin_client)
    household_id = 999_999 if which == "unknown" else seed_household(engine, deleted=True)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": household_id})

    assert response.status_code == 404


def test_a_resolve_validation_error_does_not_echo_the_input(admin_client):
    source = source_of(admin_client)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": "SECRET-VALUE"})

    assert response.status_code == 422
    assert "SECRET-VALUE" not in response.text
    assert "guest@example.com" not in response.text
