from datetime import UTC, datetime

import pytest
from sqlalchemy import create_engine, text
from sqlmodel import Session, select

from wedding import seed
from wedding.models import RegistryItem
from wedding.settings import get_settings

TABLES = ["household", "guest", "event", "event_invitee", "rsvp_response", "registry_item"]

# Every name the seed may use. Anything else would be a sign of real data sneaking in.
FAKE_NAMES = {
    "Jane Doe",
    "John Doe",
    "Richard Roe",
    "Mary Major",
    "Sam Sample",
    "Alex Example",
    "Pat Placeholder",
}


def counts(conn) -> dict[str, int]:
    return {
        table: conn.execute(text(f"select count(*) from {table}")).scalar_one() for table in TABLES
    }


def scalar(conn, sql: str):
    return conn.execute(text(sql)).scalar_one()


def test_running_the_seed_twice_changes_nothing_the_second_time(conn):
    seed.main()
    first = counts(conn)

    seed.main()

    assert counts(conn) == first
    assert all(count > 0 for count in first.values())


def test_seed_covers_the_cases_the_dashboard_needs(conn):
    seed.main()

    assert scalar(conn, "select count(*) from household where plus_one_allowance > 0") >= 1
    assert scalar(conn, "select count(*) from household where deleted_at is not null") == 1
    assert scalar(conn, "select count(*) from guest where added_by_household") >= 1
    assert scalar(conn, "select count(*) from event") == 4


def test_rehearsal_is_invited_only_with_an_invitee(conn):
    seed.main()

    audience, rsvp_enabled = conn.execute(
        text("select audience, rsvp_enabled from event where name = 'Rehearsal'")
    ).one()
    assert (audience, rsvp_enabled) == ("invited", False)
    assert (
        scalar(
            conn,
            "select count(*) from event_invitee i join event e on e.id = i.event_id "
            "where e.name = 'Rehearsal'",
        )
        >= 1
    )


def test_seed_follows_the_apps_answer_rules(conn):
    seed.main()

    # No "maybe" where the event doesn't allow it, and none for events off the RSVP form.
    assert (
        scalar(
            conn,
            "select count(*) from rsvp_response r join event e on e.id = r.event_id "
            "where (r.status = 'maybe' and not e.allows_maybe) or not e.rsvp_enabled",
        )
        == 0
    )


def test_seed_uses_only_fake_data(conn):
    seed.main()

    guests = conn.execute(text("select first_name, last_name from guest")).all()
    households = conn.execute(
        text("select display_name, address_line1, link_token from household")
    ).all()
    assert {f"{first} {last}" for first, last in guests} <= FAKE_NAMES
    for display_name, address_line1, link_token in households:
        assert address_line1 in (None, "123 Example St")
        assert link_token.startswith("seed-household-")
        assert all(part.strip() in FAKE_NAMES for part in display_name.split("&")), display_name


@pytest.mark.parametrize("app_env", ["production", "Production", "prod", "staging", ""])
def test_seed_refuses_any_environment_that_is_not_development_or_test(conn, monkeypatch, app_env):
    monkeypatch.setenv("APP_ENV", app_env)
    get_settings.cache_clear()

    with pytest.raises(SystemExit, match="Refusing to seed"):
        seed.main()

    assert counts(conn) == dict.fromkeys(TABLES, 0)


@pytest.mark.parametrize("host", ["db.example.com", "10.0.0.5", "wedding-prod.internal"])
def test_seed_refuses_a_database_on_a_non_local_host(monkeypatch, host):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", f"postgresql+psycopg://jane:pw@{host}:5432/wedding")
    get_settings.cache_clear()

    with pytest.raises(SystemExit, match="non-local"):
        seed.main()


@pytest.mark.parametrize("host", [None, "localhost", "127.0.0.1", "db"])
def test_local_hosts_are_allowed_including_the_compose_db_service(host):
    assert seed.is_local_host(host)


def test_seed_adds_generic_registry_items(conn):
    seed.main()

    rows = conn.execute(
        text(
            "select name, quantity_desired, store_url, image_url, position "
            "from registry_item order by position"
        )
    ).all()
    assert 6 <= len(rows) <= 8
    positions = [row.position for row in rows]
    assert positions == sorted(set(positions))
    assert all(row.store_url.startswith("https://store.example.com/") for row in rows)
    assert all(row.image_url is None or "img.example.com" in row.image_url for row in rows)
    assert {row.name: row.quantity_desired for row in rows}["Dinner place settings"] == 8
    assert scalar(conn, "select count(*) from registry_claim") == 0


def test_seed_does_not_bring_back_a_removed_item(conn, migrated_database):
    seed.main()
    # Through the ORM, as the admin API does, so the change is audited like a real removal.
    engine = create_engine(migrated_database)
    with Session(engine) as session:
        mixer = session.exec(select(RegistryItem).where(RegistryItem.name == "Stand mixer")).one()
        mixer.deleted_at = datetime.now(UTC)
        session.commit()
    engine.dispose()
    before = scalar(conn, "select count(*) from registry_item")

    seed.main()

    assert scalar(conn, "select count(*) from registry_item") == before
    assert (
        scalar(
            conn,
            "select count(*) from registry_item "
            "where name = 'Stand mixer' and deleted_at is not null",
        )
        == 1
    )
