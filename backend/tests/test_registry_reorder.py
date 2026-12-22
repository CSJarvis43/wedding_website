"""registry.reorder: positions become 0..n-1 in the order given, through ORM objects."""

from datetime import UTC, datetime

import pytest
from pg_helpers import add_registry_item
from sqlalchemy import create_engine, text
from sqlmodel import Session

from wedding.models import RegistryItem
from wedding.registry import BadOrder, reorder


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine):
    with Session(engine) as session:
        yield session
        session.rollback()


def positions(conn) -> dict[int, int]:
    return dict(conn.execute(text("select id, position from registry_item")).all())


def test_reorder_numbers_the_items_from_zero_in_the_order_given(conn, session):
    a = add_registry_item(conn, position=5)
    b = add_registry_item(conn, position=7)
    c = add_registry_item(conn, position=7)

    reorder(session, [c, a, b])
    session.commit()

    assert positions(conn) == {c: 0, a: 1, b: 2}


def test_reordering_nothing_is_fine_when_there_are_no_items(session):
    reorder(session, [])


@pytest.mark.parametrize("make_ids", ["missing", "unknown", "duplicate", "removed", "empty"])
def test_a_list_that_is_not_every_active_item_once_is_refused_and_changes_nothing(
    conn, session, make_ids
):
    a = add_registry_item(conn, position=0)
    b = add_registry_item(conn, position=1)
    gone = add_registry_item(conn, position=2, deleted_at=datetime.now(UTC))
    ids = {
        "missing": [b],
        "unknown": [b, a, 99999],
        "duplicate": [b, a, a],
        "removed": [b, a, gone],
        "empty": [],
    }[make_ids]

    with pytest.raises(BadOrder):
        reorder(session, ids)
    session.commit()

    assert positions(conn) == {a: 0, b: 1, gone: 2}


def test_only_items_whose_position_changed_are_audited(conn, session):
    a = add_registry_item(conn, position=0)
    b = add_registry_item(conn, position=1)
    c = add_registry_item(conn, position=5)

    reorder(session, [a, b, c])
    session.commit()

    updates = conn.execute(
        text(
            "select row_pk from audit_log where table_name = 'registry_item' and action = 'update'"
        )
    ).all()
    assert [row[0] for row in updates] == [{"id": c}]
    assert session.get(RegistryItem, c).position == 2
