"""The Python side of the audit log: who made a change, and erasing a household."""

import pytest
from pg_helpers import add_household
from sqlalchemy import create_engine, text
from sqlmodel import Session

from wedding.audit import set_audit_actor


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
