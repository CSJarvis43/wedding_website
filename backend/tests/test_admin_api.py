"""The admin API: login, the session check, logout and the household list."""

import hashlib
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding.auth import hash_password
from wedding.main import app
from wedding.models import AdminSession, AdminUser

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
INVALID = {"detail": "Invalid email or password"}


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin(engine) -> AdminUser:
    with Session(engine) as session:
        admin = AdminUser(email=EMAIL, password_hash=hash_password(PASSWORD))
        session.add(admin)
        session.commit()
        session.refresh(admin)
        return admin


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure session cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def login(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/admin/login", json={"email": email, "password": password})


def sessions(engine) -> list[AdminSession]:
    with Session(engine) as session:
        return list(session.exec(select(AdminSession)))


# Login


def test_login_with_correct_credentials_sets_a_session_cookie(client, admin):
    response = login(client)

    assert response.status_code == 204
    set_cookie = response.headers["set-cookie"]
    assert set_cookie.startswith("admin_session=")
    for flag in ("HttpOnly", "Secure", "SameSite=strict", "Path=/api"):
        assert flag.lower() in set_cookie.lower()


def test_login_stores_the_hash_of_the_cookie_token_with_a_14_day_expiry(client, admin, engine):
    response = login(client)

    token = response.cookies["admin_session"]
    [stored] = sessions(engine)
    assert stored.id == hashlib.sha256(token.encode()).hexdigest()
    assert stored.admin_user_id == admin.id
    expected = datetime.now(UTC) + timedelta(days=14)
    assert abs(stored.expires_at - expected) < timedelta(minutes=1)


def test_login_matches_the_email_case_insensitively(client, admin):
    assert login(client, email="  Admin@Example.COM ").status_code == 204


def test_wrong_password_and_unknown_email_get_the_same_401(client, admin, engine):
    wrong_password = login(client, password="not the password")
    unknown_email = login(client, email="nobody@example.com")

    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json() == INVALID
    assert "set-cookie" not in wrong_password.headers
    assert sessions(engine) == []
