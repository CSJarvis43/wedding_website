"""The admin guest list import API: template, preview and confirm."""

import csv
import io
import re
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine
from sqlmodel import Session, col, func, select

from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AdminSession, AdminUser, AuditLog, Guest, Household
from wedding.spreadsheets import MAX_BYTES, MAX_ROWS

TEMPLATE_HEADER = ["Household", "First name", "Last name", "Nickname", "Plus-ones", "Maybe"]
TEMPLATE_ROWS = [
    ["The Doe Family", "Jane", "Doe", "", "1", ""],
    ["The Doe Family", "John", "Doe", "Johnny", "1", ""],
    ["The Doe Family", "Jim", "Doe", "", "1", "maybe"],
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
    # Only the file type is sent: a filename in the URL would end up in access logs.
    file_format = filename.rsplit(".", 1)[-1] if "." in filename else ""
    return client.post(PREVIEW, params={"format": file_format}, content=content)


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
        "new_maybe_guests": 0,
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

    response = admin_client.post(PREVIEW, params={"format": "csv"}, content=chunks())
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


def test_preview_needs_a_format(admin_client):
    response = admin_client.post(PREVIEW, content=make_csv([UPLOAD_HEADER, *UPLOAD_ROWS]))
    assert response.status_code == 422


# Confirm

CONFIRM = "/api/admin/imports/guests"


def guest_row(n, household, first, last, nickname="", plus_ones=""):
    return {
        "row": n,
        "household": household,
        "first_name": first,
        "last_name": last,
        "nickname": nickname,
        "plus_ones": plus_ones,
    }


ROWS = [
    guest_row(2, "The Doe Family", "Jane", "Doe", plus_ones="1"),
    guest_row(3, "The Doe Family", "John", "Doe", nickname="Johnny"),
    guest_row(4, "Richard Roe", "Richard", "Roe"),
]


def households_in_db(engine) -> list[Household]:
    with Session(engine) as session:
        return list(session.exec(select(Household).order_by(Household.id)))


def guests_in_db(engine) -> list[tuple[int, str, str, str | None]]:
    with Session(engine) as session:
        rows = session.exec(
            select(Guest.household_id, Guest.first_name, Guest.last_name, Guest.nickname).order_by(
                Guest.id
            )
        )
        return [tuple(row) for row in rows]


def test_confirm_requires_an_admin_session(client, engine):
    assert client.post(CONFIRM, json={"rows": ROWS}).status_code == 401
    assert table_counts(engine) == (0, 0)


def test_confirm_creates_the_households_and_guests(admin_client, engine):
    response = admin_client.post(CONFIRM, json={"rows": ROWS})

    assert response.status_code == 200
    assert response.json() == {
        "households_created": 2,
        "guests_created": 3,
        "maybe_guests_created": 0,
    }
    doe, roe = households_in_db(engine)
    assert (doe.display_name, doe.plus_one_allowance) == ("The Doe Family", 1)
    assert (roe.display_name, roe.plus_one_allowance) == ("Richard Roe", 0)
    assert guests_in_db(engine) == [
        (doe.id, "Jane", "Doe", None),
        (doe.id, "John", "Doe", "Johnny"),
        (roe.id, "Richard", "Roe", None),
    ]


def test_each_new_household_gets_its_own_link_token(admin_client, engine):
    admin_client.post(CONFIRM, json={"rows": ROWS})

    tokens = [h.link_token for h in households_in_db(engine)]
    assert len(set(tokens)) == 2
    assert all(re.fullmatch(r"[A-Za-z0-9_-]{22,}", token) for token in tokens)


def test_confirming_the_same_rows_again_creates_nothing(admin_client, engine):
    admin_client.post(CONFIRM, json={"rows": ROWS})

    response = admin_client.post(CONFIRM, json={"rows": ROWS})

    assert response.json() == {
        "households_created": 0,
        "guests_created": 0,
        "maybe_guests_created": 0,
    }
    assert table_counts(engine) == (2, 3)


def test_rows_for_an_existing_household_add_only_its_new_guests(admin_client, engine):
    admin_client.post(CONFIRM, json={"rows": ROWS[:1]})

    response = admin_client.post(CONFIRM, json={"rows": ROWS})

    assert response.json() == {
        "households_created": 1,
        "guests_created": 2,
        "maybe_guests_created": 0,
    }
    assert table_counts(engine) == (2, 3)


def test_one_invalid_row_saves_nothing(admin_client, engine):
    rows = [*ROWS, guest_row(5, "", "Nobody", "Here")]

    response = admin_client.post(CONFIRM, json={"rows": rows})

    assert response.status_code == 422
    assert "Row 5: Household is missing." in response.json()["detail"]
    assert table_counts(engine) == (0, 0)


def test_too_many_rows_is_422(admin_client, engine):
    rows = [guest_row(n, "H", "Jane", f"Doe{n}") for n in range(2, MAX_ROWS + 3)]

    response = admin_client.post(CONFIRM, json={"rows": rows})

    assert response.status_code == 422
    assert table_counts(engine) == (0, 0)


def test_every_created_row_is_audited_as_the_admin(admin_client, engine, admin):
    admin_client.post(CONFIRM, json={"rows": ROWS})

    with Session(engine) as session:
        entries = session.exec(
            select(AuditLog.table_name, AuditLog.action, AuditLog.actor).where(
                col(AuditLog.table_name).in_(["household", "guest"])
            )
        ).all()
    assert sorted(entries) == sorted(
        [("household", "insert", f"admin:{admin.id}")] * 2
        + [("guest", "insert", f"admin:{admin.id}")] * 3
    )


def test_preview_flags_a_row_with_an_over_long_cell(admin_client):
    long = "Longvalue" * 120
    rows = [UPLOAD_HEADER, ["The Doe Family", "Jane", "Doe", 1], [long, "John", "Doe", None]]

    response = preview(admin_client, "guests.csv", make_csv(rows))

    assert response.status_code == 200
    assert response.json()["flagged"] == [{"row": 3, "message": "Household is too long."}]
    assert [h["name"] for h in response.json()["households"]] == ["The Doe Family"]
    assert "Longvalue" not in response.text


@pytest.mark.parametrize("suffix", ["csv", "xlsx"])
def test_a_maybe_column_is_previewed_and_saved(admin_client, engine, suffix):
    make = make_csv if suffix == "csv" else make_xlsx
    rows = [
        ["Household", "First name", "Last name", "Maybe"],
        ["The Doe Family", "Jane", "Doe", None],
        ["The Doe Family", "John", "Doe", "yes"],
    ]

    plan = preview(admin_client, f"guests.{suffix}", make(rows)).json()
    assert [g["maybe"] for g in plan["households"][0]["guests"]] == [False, True]

    response = admin_client.post("/api/admin/imports/guests", json={"rows": plan["rows"]})

    assert response.json() == {
        "households_created": 1,
        "guests_created": 1,
        "maybe_guests_created": 1,
    }
    with Session(engine) as session:
        saved = session.exec(select(Guest).order_by(col(Guest.id))).all()
        assert [g.maybe for g in saved] == [False, True]
