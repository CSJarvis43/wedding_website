"""The admin guest list import API: template, preview and confirm."""

import csv
import io
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine
from sqlmodel import Session, func, select

from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AdminSession, AdminUser, Guest, Household
from wedding.spreadsheets import MAX_BYTES, MAX_ROWS

TEMPLATE_HEADER = ["Household", "First name", "Last name", "Nickname", "Plus-ones"]
TEMPLATE_ROWS = [
    ["The Doe Family", "Jane", "Doe", "", "1"],
    ["The Doe Family", "John", "Doe", "Johnny", "1"],
]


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


# Template


@pytest.mark.parametrize("suffix", ["csv", "xlsx"])
def test_template_requires_an_admin_session(client, suffix):
    response = client.get(f"/api/admin/imports/guests/template.{suffix}")
    assert response.status_code == 401


def test_csv_template_has_the_headers_and_fake_example_rows(admin_client):
    response = admin_client.get("/api/admin/imports/guests/template.csv")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert 'filename="guest-list-template.csv"' in response.headers["content-disposition"]
    rows = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert rows == [TEMPLATE_HEADER, *TEMPLATE_ROWS]


def test_xlsx_template_has_the_headers_and_fake_example_rows(admin_client):
    response = admin_client.get("/api/admin/imports/guests/template.xlsx")

    assert response.status_code == 200
    assert response.headers["content-type"] == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert 'filename="guest-list-template.xlsx"' in response.headers["content-disposition"]
    sheet = load_workbook(io.BytesIO(response.content)).active
    rows = [["" if v is None else str(v) for v in row] for row in sheet.iter_rows(values_only=True)]
    assert rows == [TEMPLATE_HEADER, *TEMPLATE_ROWS]


# Preview

PREVIEW = "/api/admin/imports/guests/preview"
UPLOAD_HEADER = ["Household", "First name", "Last name", "Plus-ones"]
UPLOAD_ROWS = [
    ["The Doe Family", "Jane", "Doe", 1],
    ["The Doe Family", "John", "Doe", 1],
    ["Richard Roe", "Richard", "Roe", None],
    ["", "Nobody", "Here", None],
]


def make_csv(rows) -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer).writerows([["" if v is None else v for v in row] for row in rows])
    return buffer.getvalue().encode()


def make_xlsx(rows) -> bytes:
    workbook = Workbook()
    for row in rows:
        workbook.active.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def preview(client, filename, content):
    return client.post(PREVIEW, params={"filename": filename}, content=content)


def table_counts(engine) -> tuple[int, int]:
    with Session(engine) as session:
        households = session.exec(select(func.count()).select_from(Household)).one()
        guests = session.exec(select(func.count()).select_from(Guest)).one()
        return households, guests


def test_preview_requires_an_admin_session(client):
    response = preview(client, "guests.csv", make_csv([UPLOAD_HEADER, *UPLOAD_ROWS]))
    assert response.status_code == 401


def test_preview_returns_the_plan_and_saves_nothing(admin_client, engine):
    response = preview(admin_client, "guests.csv", make_csv([UPLOAD_HEADER, *UPLOAD_ROWS]))

    assert response.status_code == 200
    body = response.json()
    assert body["counts"] == {
        "new_households": 2,
        "existing_households": 0,
        "new_guests": 3,
        "existing_guests": 0,
        "flagged_rows": 1,
    }
    assert [h["name"] for h in body["households"]] == ["The Doe Family", "Richard Roe"]
    assert body["flagged"] == [{"row": 5, "message": "Household is missing."}]
    assert [r["row"] for r in body["rows"]] == [2, 3, 4]
    assert table_counts(engine) == (0, 0)


def test_csv_and_xlsx_previews_are_the_same(admin_client):
    rows = [UPLOAD_HEADER, *UPLOAD_ROWS]
    from_csv = preview(admin_client, "guests.csv", make_csv(rows)).json()
    from_xlsx = preview(admin_client, "guests.xlsx", make_xlsx(rows)).json()
    assert from_csv == from_xlsx


def test_an_upload_over_the_size_limit_is_413(admin_client):
    response = preview(admin_client, "guests.csv", b"a" * (MAX_BYTES + 1))
    assert response.status_code == 413
    assert "1 MB" in response.json()["detail"]


def test_a_streamed_upload_without_a_length_is_still_capped(admin_client):
    def chunks():
        for _ in range(MAX_BYTES // 10_000 + 2):
            yield b"a" * 10_000

    response = admin_client.post(PREVIEW, params={"filename": "guests.csv"}, content=chunks())
    assert response.status_code == 413


@pytest.mark.parametrize(
    ("filename", "content", "message"),
    [
        ("guests.pdf", b"%PDF-1.7", "CSV or XLSX"),
        ("guests.csv", make_csv([["Household", "First name"], ["Doe", "Jane"]]), "Last name"),
        (
            "guests.csv",
            make_csv([UPLOAD_HEADER] + [["H", "Jane", "Doe", None]] * (MAX_ROWS + 1)),
            str(MAX_ROWS),
        ),
    ],
    ids=["not-a-spreadsheet", "missing-column", "too-many-rows"],
)
def test_an_unusable_file_is_422_with_a_message(admin_client, engine, filename, content, message):
    response = preview(admin_client, filename, content)

    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert table_counts(engine) == (0, 0)


def test_preview_needs_a_filename(admin_client):
    response = admin_client.post(PREVIEW, content=make_csv([UPLOAD_HEADER, *UPLOAD_ROWS]))
    assert response.status_code == 422
