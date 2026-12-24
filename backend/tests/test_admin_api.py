"""The admin API: login, the session check, logout and the household list."""

import hashlib
import logging
from datetime import UTC, datetime, timedelta
from typing import Annotated

import pytest
from argon2 import PasswordHasher
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding import admin_api, auth
from wedding.auth import hash_password, hash_token, login_limiter, require_admin
from wedding.db import get_session
from wedding.main import app
from wedding.models import AdminSession, AdminUser, AuditLog, Guest, Household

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


@pytest.fixture(autouse=True)
def reset_login_limiter():
    login_limiter.reset()
    yield
    login_limiter.reset()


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


# The session check


def store_session(engine, admin: AdminUser, token: str, expires_at: datetime) -> None:
    with Session(engine) as session:
        session.add(
            AdminSession(id=hash_token(token), admin_user_id=admin.id, expires_at=expires_at)
        )
        session.commit()


def test_me_without_a_session_cookie_is_401(client, admin):
    assert client.get("/api/admin/me").status_code == 401


def test_me_with_an_unknown_session_token_is_401(client, admin):
    client.cookies.set("admin_session", "made-up-token")

    assert client.get("/api/admin/me").status_code == 401


def test_me_with_an_expired_session_is_401(client, admin, engine):
    store_session(engine, admin, "expired-token", datetime.now(UTC) - timedelta(seconds=1))
    client.cookies.set("admin_session", "expired-token")

    assert client.get("/api/admin/me").status_code == 401


def test_me_after_login_returns_the_admin_email(client, admin):
    login(client)

    response = client.get("/api/admin/me")

    assert response.status_code == 200
    assert response.json() == {"email": EMAIL}


def test_changes_in_an_admin_request_are_logged_as_that_admin(migrated_database, admin, engine):
    probe = FastAPI()

    @probe.post("/probe")
    def add_household(
        _admin: Annotated[AdminUser, Depends(require_admin)],
        session: Annotated[Session, Depends(get_session)],
    ) -> None:
        session.add(Household(display_name="Jane Doe", link_token="fake-token-000000000001"))
        session.commit()

    store_session(engine, admin, "valid-token", datetime.now(UTC) + timedelta(days=1))
    with TestClient(probe, base_url="https://testserver") as client:
        client.cookies.set("admin_session", "valid-token")
        assert client.post("/probe").status_code == 200

    with Session(engine) as session:
        actors = session.exec(
            select(AuditLog.actor).where(AuditLog.table_name == "household")
        ).all()
    assert actors == [f"admin:{admin.id}"]


# Logout


def test_logout_deletes_the_session_and_clears_the_cookie(client, admin, engine):
    old_token = login(client).cookies["admin_session"]

    response = client.post("/api/admin/logout")

    assert response.status_code == 204
    set_cookie = response.headers["set-cookie"].lower()
    assert set_cookie.startswith('admin_session=""') or "max-age=0" in set_cookie
    assert "path=/api" in set_cookie
    assert sessions(engine) == []
    client.cookies.set("admin_session", old_token)
    assert client.get("/api/admin/me").status_code == 401


def test_logout_without_a_session_is_still_204(client):
    assert client.post("/api/admin/logout").status_code == 204


def test_login_deletes_that_admins_expired_sessions(client, admin, engine):
    store_session(engine, admin, "expired-token", datetime.now(UTC) - timedelta(days=1))

    login(client)

    assert hash_token("expired-token") not in {s.id for s in sessions(engine)}
    assert len(sessions(engine)) == 1


# Rate limiting


class FakeClock:
    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock(monkeypatch) -> FakeClock:
    fake = FakeClock()
    monkeypatch.setattr(login_limiter, "clock", fake)
    return fake


def test_the_sixth_failed_login_for_an_email_is_429_even_with_the_right_password(
    client, admin, clock
):
    for _ in range(5):
        assert login(client, password="not the password").status_code == 401

    response = login(client)

    assert response.status_code == 429
    assert "set-cookie" not in response.headers


def test_21_failed_logins_from_one_ip_are_429_whatever_the_email(client, admin, clock):
    for n in range(20):
        assert login(client, email=f"nobody{n}@example.com").status_code == 401

    assert login(client, email="someone-new@example.com").status_code == 429


def test_login_works_again_once_the_window_passes(client, admin, clock):
    for _ in range(5):
        login(client, password="not the password")
    assert login(client).status_code == 429

    clock.now += 15 * 60

    assert login(client).status_code == 204


# Household list

EARLIER = datetime(2027, 1, 1, tzinfo=UTC)
ADDRESS = {
    "address_line1": "123 Example St",
    "city": "Anytown",
    "state": "NY",
    "zip": "12345",
    "address_submitted_at": EARLIER,
}


def add_households(engine) -> dict[str, int]:
    with Session(engine) as session:
        roe = Household(display_name="Richard Roe", link_token="fake-token-000000000010")
        does = Household(
            display_name="Jane Doe & John Doe", link_token="fake-token-000000000011", **ADDRESS
        )
        gone = Household(
            display_name="Mary Major", link_token="fake-token-000000000012", deleted_at=EARLIER
        )
        session.add_all([roe, does, gone])
        session.flush()
        session.add_all(
            [
                Guest(household_id=does.id, first_name="Jane", last_name="Doe"),
                Guest(household_id=does.id, first_name="John", last_name="Doe"),
                Guest(
                    household_id=does.id,
                    first_name="Sam",
                    last_name="Sample",
                    deleted_at=EARLIER,
                ),
                Guest(household_id=gone.id, first_name="Mary", last_name="Major"),
            ]
        )
        session.commit()
        return {"roe": roe.id, "does": does.id}


def test_household_list_without_a_session_is_401(client, admin):
    assert client.get("/api/admin/households").status_code == 401


def test_household_list_shows_non_removed_households_with_guest_counts_and_address_status(
    client, admin, engine
):
    ids = add_households(engine)
    login(client)

    response = client.get("/api/admin/households")

    assert response.status_code == 200
    assert response.json() == [
        {
            "id": ids["does"],
            "display_name": "Jane Doe & John Doe",
            "guest_count": 2,
            "maybe_count": 0,
            "has_address": True,
        },
        {
            "id": ids["roe"],
            "display_name": "Richard Roe",
            "guest_count": 0,
            "maybe_count": 0,
            "has_address": False,
        },
    ]


def test_the_household_list_counts_maybe_guests_apart_from_invited_ones(client, admin, engine):
    ids = add_households(engine)
    with Session(engine) as session:
        for first, removed in (("Janet", None), ("Jim", EARLIER)):
            for household_id in (ids["does"], ids["roe"]):
                session.add(
                    Guest(
                        household_id=household_id,
                        first_name=first,
                        last_name="Doe",
                        maybe=True,
                        deleted_at=removed,
                    )
                )
        session.commit()
    login(client)

    rows = client.get("/api/admin/households").json()

    assert [(r["id"], r["guest_count"], r["maybe_count"]) for r in rows] == [
        (ids["does"], 2, 1),
        (ids["roe"], 0, 1),
    ]


def test_a_new_window_after_expiry_allows_exactly_5_failures(client, admin, clock):
    for _ in range(5):
        login(client, password="not the password")
    clock.now += 15 * 60

    for _ in range(5):
        assert login(client, password="not the password").status_code == 401

    assert login(client).status_code == 429


def test_the_failure_slot_is_taken_before_the_password_is_checked(
    client, admin, clock, monkeypatch
):
    # Concurrent requests must not all pass the limit while argon2 runs: by the time a
    # password is checked, its attempt already counts.
    seen: list[bool] = []

    def slow_authenticate(session, email, password):
        seen.append(login_limiter.is_blocked(email, "testclient"))
        return None

    monkeypatch.setattr(admin_api, "authenticate", slow_authenticate)
    for _ in range(5):
        login(client, password="not the password")

    assert seen == [False, False, False, False, True]


def test_expired_entries_are_swept_so_the_limiter_does_not_grow(client, admin, clock):
    for n in range(50):
        login(client, email=f"nobody{n}@example.com")
    clock.now += 15 * 60

    login(client, email="someone-new@example.com")

    assert len(login_limiter) == 2  # the new email and this client's IP


def test_successful_logins_do_not_count_toward_the_limit(client, admin, clock):
    for _ in range(6):
        assert login(client).status_code == 204


# Password-check load


def test_an_old_parameter_hash_is_upgraded_on_login(client, engine):
    with Session(engine) as session:
        session.add(AdminUser(email=EMAIL, password_hash=PasswordHasher().hash(PASSWORD)))
        session.commit()

    assert login(client).status_code == 204

    with Session(engine) as session:
        stored = session.exec(select(AdminUser)).one().password_hash
    assert "$m=19456,t=2,p=1$" in stored


def test_logins_beyond_6_concurrent_password_checks_get_503_and_do_not_count(
    client, admin, monkeypatch
):
    monkeypatch.setattr(auth, "PASSWORD_CHECK_WAIT_SECONDS", 0)
    for _ in range(auth.MAX_CONCURRENT_PASSWORD_CHECKS):
        assert auth.password_check_slots.acquire(blocking=False)
    try:
        for _ in range(6):
            assert login(client, password="not the password").status_code == 503
    finally:
        for _ in range(auth.MAX_CONCURRENT_PASSWORD_CHECKS):
            auth.password_check_slots.release()

    assert login(client).status_code == 204  # the 503s used none of the 5 allowed failures


# Login input


@pytest.mark.parametrize(
    "body",
    [
        {"email": "a" * 250 + "@example.com", "password": PASSWORD},  # over 254
        {"email": EMAIL, "password": "x" * 1025},
        {"email": "a\u0000b@example.com", "password": PASSWORD},  # NUL byte
        {"email": "not-an-email", "password": PASSWORD},
    ],
)
def test_oversized_or_malformed_login_input_is_rejected_with_422(client, admin, clock, body):
    response = client.post("/api/admin/login", json=body)

    assert response.status_code == 422
    assert len(login_limiter) == 0  # rejected before the limiter stores anything


# Caching


def test_admin_responses_are_never_cached_including_errors(client, admin):
    assert client.get("/api/admin/me").headers["cache-control"] == "no-store"  # 401
    login(client)
    assert client.get("/api/admin/households").headers["cache-control"] == "no-store"


def test_non_admin_responses_keep_their_own_caching(client):
    assert "cache-control" not in client.get("/api/health").headers


def test_logging_in_again_ends_the_session_the_browser_already_had(client, admin, engine):
    first = login(client).cookies["admin_session"]

    second = login(client).cookies["admin_session"]

    assert [s.id for s in sessions(engine)] == [hash_token(second)]
    client.cookies.set("admin_session", first)
    assert client.get("/api/admin/me").status_code == 401


# Logging


def test_failed_and_blocked_logins_are_logged_without_the_email(client, admin, clock, caplog):
    caplog.set_level(logging.WARNING, logger="wedding.admin_api")
    for _ in range(5):
        login(client, password="not the password")
    login(client)

    messages = [r.getMessage() for r in caplog.records if r.name == "wedding.admin_api"]
    email_hash = hashlib.sha256(EMAIL.encode()).hexdigest()[:12]
    assert sum("admin login failed" in m for m in messages) == 5
    assert sum("admin login blocked" in m for m in messages) == 1
    assert all(f"email={email_hash}" in m and "ip=testclient" in m for m in messages)
    assert not any(EMAIL in m for m in messages)


# Household detail

DOES_TOKEN = "fake-token-000000000011"
ROE_TOKEN = "fake-token-000000000010"


def test_household_detail_without_a_session_is_401(client, admin, engine):
    ids = add_households(engine)

    assert client.get(f"/api/admin/households/{ids['does']}").status_code == 401


def test_household_detail_is_404_for_an_unknown_or_removed_household(client, admin, engine):
    add_households(engine)
    with Session(engine) as session:
        gone = session.exec(select(Household).where(Household.display_name == "Mary Major")).one()
        gone_id = gone.id
    login(client)

    for household_id in (999999, gone_id):
        response = client.get(f"/api/admin/households/{household_id}")
        assert response.status_code == 404
        assert response.json() == {"detail": "Household not found"}


@pytest.mark.parametrize("household_id", ["0", "2147483648", "9" * 40])
def test_household_detail_is_404_for_an_id_no_row_can_have(client, admin, household_id):
    login(client)

    response = client.get(f"/api/admin/households/{household_id}")

    assert response.status_code == 404
    assert response.json() == {"detail": "Household not found"}


def test_household_detail_lists_active_guests_in_id_order_and_the_address(client, admin, engine):
    ids = add_households(engine)
    login(client)

    response = client.get(f"/api/admin/households/{ids['does']}")

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == ids["does"]
    assert body["display_name"] == "Jane Doe & John Doe"
    assert body["plus_one_allowance"] == 0
    ids_in_order = [g.pop("id") for g in body["guests"]]
    assert ids_in_order == sorted(ids_in_order)
    assert body["guests"] == [
        {
            "first_name": "Jane",
            "last_name": "Doe",
            "nickname": None,
            "added_by_household": False,
            "maybe": False,
            "email": None,
            "phone": None,
        },
        {
            "first_name": "John",
            "last_name": "Doe",
            "nickname": None,
            "added_by_household": False,
            "maybe": False,
            "email": None,
            "phone": None,
        },
    ]
    assert body["address"] == {
        "line1": "123 Example St",
        "line2": None,
        "city": "Anytown",
        "state": "NY",
        "zip": "12345",
    }
    assert body["address_submitted_at"] is not None


def test_household_detail_without_an_address_has_a_null_address(client, admin, engine):
    ids = add_households(engine)
    login(client)

    body = client.get(f"/api/admin/households/{ids['roe']}").json()

    assert body["address"] is None
    assert body["address_submitted_at"] is None
    assert body["guests"] == []


def test_household_detail_links_are_built_from_the_token(client, admin, engine):
    from wedding.links import household_link

    ids = add_households(engine)
    login(client)

    body = client.get(f"/api/admin/households/{ids['does']}").json()

    assert body["links"] == {"address": household_link(DOES_TOKEN, "address")}
    assert body["links"]["address"] == f"https://example.com/h/{DOES_TOKEN}/address"


def test_household_detail_is_never_cached(client, admin, engine):
    ids = add_households(engine)
    login(client)

    response = client.get(f"/api/admin/households/{ids['does']}")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


def test_the_household_list_does_not_contain_link_tokens(client, admin, engine):
    add_households(engine)
    login(client)

    assert "fake-token" not in client.get("/api/admin/households").text


def test_listing_and_opening_a_household_logs_no_link_token(client, admin, engine, caplog):
    ids = add_households(engine)
    login(client)
    caplog.set_level(logging.DEBUG)

    client.get("/api/admin/households")
    client.get(f"/api/admin/households/{ids['does']}")

    assert not any("fake-token" in r.getMessage() for r in caplog.records)


# Guest email and phone (D23)

JANE_EMAIL = "jane@example.com"
JANE_PHONE = "+12025550100"


def give_jane_contact_details(engine) -> None:
    with Session(engine) as session:
        jane = session.exec(select(Guest).where(Guest.first_name == "Jane")).one()
        jane.email = JANE_EMAIL
        jane.phone = JANE_PHONE
        session.commit()


def test_household_detail_returns_each_guests_email_and_phone_or_null(client, admin, engine):
    ids = add_households(engine)
    give_jane_contact_details(engine)
    login(client)

    guests = client.get(f"/api/admin/households/{ids['does']}").json()["guests"]

    assert [(g["first_name"], g["email"], g["phone"]) for g in guests] == [
        ("Jane", JANE_EMAIL, JANE_PHONE),
        ("John", None, None),
    ]


def test_household_detail_with_contact_details_is_still_never_cached(client, admin, engine):
    ids = add_households(engine)
    give_jane_contact_details(engine)
    login(client)

    response = client.get(f"/api/admin/households/{ids['does']}")

    assert JANE_EMAIL in response.text
    assert response.headers["cache-control"] == "no-store"


def test_the_household_list_does_not_contain_email_or_phone(client, admin, engine):
    add_households(engine)
    give_jane_contact_details(engine)
    login(client)

    text = client.get("/api/admin/households").text

    assert JANE_EMAIL not in text
    assert JANE_PHONE not in text


def test_listing_and_opening_a_household_logs_no_email_or_phone(client, admin, engine, caplog):
    ids = add_households(engine)
    give_jane_contact_details(engine)
    login(client)
    caplog.set_level(logging.DEBUG)

    client.get("/api/admin/households")
    client.get(f"/api/admin/households/{ids['does']}")

    messages = [r.getMessage() for r in caplog.records]
    assert not any(JANE_EMAIL in m or JANE_PHONE in m for m in messages)
