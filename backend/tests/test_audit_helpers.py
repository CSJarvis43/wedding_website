"""The Python side of the audit log: who made a change, and erasing a household."""

import pytest
from pg_helpers import add_event, add_guest, add_household, add_invitee, add_photo, add_rsvp
from sqlalchemy import create_engine, text
from sqlmodel import Session

from wedding.audit import erase_household, set_audit_actor


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


def last_actor(connection) -> str:
    return connection.execute(
        text("select actor from audit_log order by id desc limit 1")
    ).scalar_one()


def test_the_actor_set_for_a_transaction_is_recorded(engine):
    with Session(engine) as session:
        set_audit_actor(session, "admin:1")
        add_household(session.connection())
        assert last_actor(session.connection()) == "admin:1"


def test_a_change_with_no_actor_is_recorded_as_system(engine):
    with engine.begin() as connection:
        add_household(connection)
        assert last_actor(connection) == "system"


def test_the_actor_does_not_carry_into_the_next_transaction(engine):
    with engine.connect() as connection:
        with connection.begin():
            set_audit_actor(connection, "household:42")
            add_household(connection)
        with connection.begin():
            add_household(connection)
            assert last_actor(connection) == "system"


@pytest.mark.parametrize("actor", ["system", "admin:1", "household:42"])
def test_valid_actors_are_accepted(engine, actor):
    with engine.begin() as connection:
        set_audit_actor(connection, actor)


@pytest.mark.parametrize("actor", ["", "Jane Doe", "admin:", "admin:1 ", "guest:1", "household:x"])
def test_anything_but_a_role_and_id_is_rejected(engine, actor):
    with engine.begin() as connection, pytest.raises(ValueError):
        set_audit_actor(connection, actor)


def add_household_with_everything(connection, event_id: int, invited_event_id: int) -> int:
    household_id = add_household(connection)
    for first_name in ("Jane", "John"):
        guest_id = add_guest(connection, household_id, first_name=first_name)
        add_rsvp(connection, guest_id, event_id)
        add_invitee(connection, invited_event_id, guest_id)
    add_photo(connection, household_id)
    connection.execute(
        text("update household set plus_one_allowance = 1 where id = :id"), {"id": household_id}
    )
    return household_id


def guest_ids(connection, household_id: int) -> list[int]:
    return list(
        connection.execute(
            text("select id from guest where household_id = :h"), {"h": household_id}
        ).scalars()
    )


def audit_rows_for(connection, household_id: int, guests: list[int]) -> int:
    """Audit rows tied to the household directly, or naming one of its guests."""
    return connection.execute(
        text(
            "select count(*) from audit_log where household_id = :h "
            "or (table_name = 'guest' and (row_pk ->> 'id')::int = any(:g)) "
            "or (row_pk ->> 'guest_id')::int = any(:g)"
        ),
        {"h": household_id, "g": guests},
    ).scalar_one()


def test_erasing_a_household_removes_it_and_every_audit_row_tied_to_it(engine):
    with engine.begin() as connection:
        event_id = add_event(connection)
        invited_event_id = add_event(connection, name="Rehearsal", audience="invited")
        erased = add_household_with_everything(connection, event_id, invited_event_id)
        kept = add_household_with_everything(connection, event_id, invited_event_id)
    with engine.connect() as connection:
        erased_guests, kept_guests = guest_ids(connection, erased), guest_ids(connection, kept)
        kept_rows = audit_rows_for(connection, kept, kept_guests)
        assert audit_rows_for(connection, erased, erased_guests) > 0

    with Session(engine) as session:
        erase_household(session, erased)
        session.commit()

    with engine.connect() as connection:
        assert audit_rows_for(connection, erased, erased_guests) == 0
        assert audit_rows_for(connection, kept, kept_guests) == kept_rows
        remaining = connection.execute(
            text("select count(*) from household where id = :h"), {"h": erased}
        ).scalar_one()
        assert remaining == 0


def test_erasing_does_not_commit_on_its_own(engine):
    with engine.begin() as connection:
        household_id = add_household(connection)

    with Session(engine) as session:
        erase_household(session, household_id)
        session.rollback()

    with engine.connect() as connection:
        assert audit_rows_for(connection, household_id, []) == 1
