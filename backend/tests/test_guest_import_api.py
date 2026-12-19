"""The admin guest list import API: template, preview and confirm."""

import csv
import io
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AdminSession, AdminUser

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
