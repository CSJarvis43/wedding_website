"""Helpers for tests that need a real, disposable Postgres database."""

import hashlib
import itertools
import re
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.engine import make_url

from wedding.settings import ENV_FILE

BACKEND_DIR = Path(__file__).resolve().parents[1]

# Tests wipe the database they run against, so only these hosts are ever allowed.
LOCAL_HOSTS = {None, "localhost", "127.0.0.1", "::1"}
TEST_DATABASE_NAME = re.compile(r"[a-z][a-z0-9_]*_test")


class PostgresTestSettings(BaseSettings):
    """Where database tests run. Read from the environment or .env, and required."""

    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    test_database_url: str


def assert_is_test_database(url: str) -> None:
    """Refuse anything but a local `*_test` database. Never echo the URL: it has a password."""
    parsed = make_url(url)
    if not parsed.database or not TEST_DATABASE_NAME.fullmatch(parsed.database):
        raise ValueError(
            f"Refusing to use database {parsed.database!r} for tests: its name must be "
            "lowercase letters, digits and underscores, ending in '_test'."
        )
    if parsed.query:
        # The psycopg dialect applies ?dbname=... after the URL's own database, so a URL can
        # look like *_test and still connect somewhere else.
        raise ValueError("Refusing to use a test database URL with query parameters.")
    if parsed.host not in LOCAL_HOSTS:
        raise ValueError(f"Refusing to use a non-local host ({parsed.host!r}) for tests.")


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
                name = admin.dialect.identifier_preparer.quote(target.database)
                connection.execute(text(f"create database {name}"))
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


POSTGRES_NAME_LIMIT = 63


def worktree_database_url(url: str, worktree_dir: Path) -> str:
    """The configured test database URL, pointed at a database private to this worktree.

    Every worktree reads the same TEST_DATABASE_URL, and a test run wipes its database, so two
    runs at once would destroy each other's schema. The name is
    `<base>_<folder slug>_<path hash>_test`: the slug makes it recognisable in a database list,
    and the hash keeps two folders that slug alike (or get truncated alike) apart.
    """
    parsed = make_url(url)
    base = (parsed.database or "").removesuffix("_test")
    slug = re.sub(r"[^a-z0-9]+", "_", worktree_dir.name.lower()).strip("_") or "worktree"
    digest = hashlib.sha256(str(worktree_dir).encode()).hexdigest()[:6]
    # Cut the readable part, never the hash or the `_test` suffix the guard requires.
    room = POSTGRES_NAME_LIMIT - len(f"_{digest}_test")
    stem = f"{base}_{slug}"[:room].rstrip("_")
    # str(url) would mask the password as ***, so render it explicitly.
    return parsed.set(database=f"{stem}_{digest}_test").render_as_string(hide_password=False)


_tokens = itertools.count(1)

# A complete, obviously fake address. Households hold all of it or none of it.
FAKE_ADDRESS = {
    "address_line1": "123 Example St",
    "city": "Anytown",
    "state": "NY",
    "zip": "12345",
    "address_submitted_at": "2027-01-01T00:00:00+00:00",
}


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
            "link_token": f"fake-token-{next(_tokens):012d}",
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


def add_registry_item(conn: Connection, **overrides) -> int:
    return _insert(
        conn,
        "registry_item",
        {
            "name": "Fake Gift",
            "store_url": f"https://example.com/gift-{next(_tokens)}",
            "quantity_desired": 1,
        }
        | overrides,
    )


def add_registry_claim(conn: Connection, item_id: int, **overrides) -> int:
    """Insert a claim. Pass `household_id=None` (the default) for an admin's mark."""
    return _insert(
        conn,
        "registry_claim",
        {"item_id": item_id, "household_id": None, "quantity": 1} | overrides,
    )
