"""Helpers for tests that need a real, disposable Postgres database."""

import itertools

from sqlalchemy import Connection, create_engine, text
from sqlalchemy.engine import make_url


def assert_is_test_database(url: str) -> None:
    """Refuse any database not named `*_test`, since tests wipe it. Never echo the URL."""
    name = make_url(url).database
    if not name or not name.endswith("_test"):
        raise ValueError(
            f"Refusing to use database {name!r} for tests: its name must end in '_test'."
        )


def create_database_if_missing(url: str) -> None:
    target = make_url(url)
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as connection:
            exists = connection.execute(
                text("select 1 from pg_database where datname = :name"),
                {"name": target.database},
            ).scalar()
            if not exists:
                connection.execute(text(f'create database "{target.database}"'))
    finally:
        admin.dispose()


def reset_schema(url: str) -> None:
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            connection.execute(text("drop schema public cascade"))
            connection.execute(text("create schema public"))
    finally:
        engine.dispose()


_tokens = itertools.count(1)


def _insert(conn: Connection, table: str, values: dict, *, returning_id: bool = True) -> int | None:
    columns = ", ".join(values)
    placeholders = ", ".join(f":{name}" for name in values)
    statement = f"insert into {table} ({columns}) values ({placeholders})"
    if not returning_id:
        conn.execute(text(statement), values)
        return None
    return conn.execute(text(f"{statement} returning id"), values).scalar_one()


def add_household(conn: Connection, **overrides) -> int:
    """Insert a household with fake data via raw SQL, so tests hit the database's own rules."""
    return _insert(
        conn,
        "household",
        {
            "display_name": "Jane Doe & John Smith",
            "link_token": f"fake-token-{next(_tokens)}",
        }
        | overrides,
    )


def add_guest(conn: Connection, household_id: int, **overrides) -> int:
    return _insert(
        conn,
        "guest",
        {"household_id": household_id, "first_name": "Jane", "last_name": "Doe"} | overrides,
    )


def add_event(conn: Connection, **overrides) -> int:
    return _insert(
        conn,
        "event",
        {"name": "Wedding", "starts_at": "2027-11-20T16:00:00-05:00", "rsvp_enabled": True}
        | overrides,
    )


def add_invitee(conn: Connection, event_id: int, guest_id: int) -> None:
    _insert(
        conn,
        "event_invitee",
        {"event_id": event_id, "guest_id": guest_id},
        returning_id=False,
    )


def add_rsvp(conn: Connection, guest_id: int, event_id: int, **overrides) -> None:
    _insert(
        conn,
        "rsvp_response",
        {"guest_id": guest_id, "event_id": event_id, "status": "yes"} | overrides,
        returning_id=False,
    )


def add_admin_user(conn: Connection, **overrides) -> int:
    n = next(_tokens)
    return _insert(
        conn,
        "admin_user",
        {"email": f"admin{n}@example.com", "password_hash": "fake-password-hash"} | overrides,
    )


def add_admin_session(conn: Connection, admin_user_id: int, **overrides) -> str:
    values = {
        "id": f"fake-session-hash-{next(_tokens)}",
        "admin_user_id": admin_user_id,
        "expires_at": "2027-01-01T00:00:00+00:00",
    } | overrides
    _insert(conn, "admin_session", values, returning_id=False)
    return values["id"]


def add_photo(conn: Connection, household_id: int, **overrides) -> int:
    return _insert(
        conn,
        "photo",
        {
            "household_id": household_id,
            "r2_key": f"fake/photo-{next(_tokens)}.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 1234,
        }
        | overrides,
    )
