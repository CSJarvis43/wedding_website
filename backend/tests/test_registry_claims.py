"""The claim rule: a gift is never over-claimed, even by two guests at once."""

import threading
import time
from datetime import UTC, datetime, timedelta

import pytest
from pg_helpers import add_household, add_registry_claim, add_registry_item
from sqlalchemy import create_engine, text
from sqlmodel import Session

from wedding.models import RegistryItem
from wedding.registry import ItemNotFound, NotEnoughLeft, claim, claims_revealed, totals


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


def claimed_sum(conn, item_id: int) -> int:
    return conn.execute(
        text("select coalesce(sum(quantity), 0) from registry_claim where item_id = :i"),
        {"i": item_id},
    ).scalar_one()


def test_totals_sums_the_claims_per_item_and_counts_unclaimed_items_as_zero(conn, session):
    household_id = add_household(conn)
    first = add_registry_item(conn, quantity_desired=5)
    second = add_registry_item(conn)
    unclaimed = add_registry_item(conn)
    add_registry_claim(conn, first, household_id=household_id, quantity=2)
    add_registry_claim(conn, first, quantity=1)
    add_registry_claim(conn, second, household_id=household_id)

    assert totals(session, [first, second, unclaimed]) == {first: 3, second: 1, unclaimed: 0}


def test_totals_of_no_items_is_empty(session):
    assert totals(session, []) == {}


def test_claim_inserts_a_row_for_the_household(conn, session):
    household_id = add_household(conn)
    item_id = add_registry_item(conn, quantity_desired=3)

    made = claim(session, item_id, household_id, 2)

    assert made.id is not None
    assert (made.item_id, made.household_id, made.quantity) == (item_id, household_id, 2)
    assert totals(session, [item_id]) == {item_id: 2}


def test_claim_up_to_exactly_what_is_left_succeeds(conn, session):
    household_id = add_household(conn)
    item_id = add_registry_item(conn, quantity_desired=2)
    add_registry_claim(conn, item_id, quantity=1)

    claim(session, item_id, household_id, 1)

    assert totals(session, [item_id]) == {item_id: 2}


def test_claim_of_a_missing_item_is_not_found(session):
    with pytest.raises(ItemNotFound):
        claim(session, 999_999, None, 1)


def test_claim_of_a_removed_item_is_not_found(conn, session):
    item_id = add_registry_item(conn, deleted_at="2027-01-01T00:00:00+00:00")

    with pytest.raises(ItemNotFound):
        claim(session, item_id, None, 1)


def test_claim_more_than_is_left_says_how_many_are_left(conn, session):
    item_id = add_registry_item(conn, quantity_desired=3)
    add_registry_claim(conn, item_id, quantity=2)

    with pytest.raises(NotEnoughLeft) as error:
        claim(session, item_id, None, 2)

    assert error.value.remaining == 1
    assert claimed_sum(conn, item_id) == 2


def test_an_admin_mark_counts_toward_the_total(conn, session):
    household_id = add_household(conn)
    item_id = add_registry_item(conn, quantity_desired=1)

    mark = claim(session, item_id, None, 1)

    assert mark.household_id is None
    with pytest.raises(NotEnoughLeft) as error:
        claim(session, item_id, household_id, 1)
    assert error.value.remaining == 0


def test_claim_checks_the_current_quantity_not_a_copy_the_session_loaded_earlier(conn, session):
    item_id = add_registry_item(conn, quantity_desired=5)
    session.get(RegistryItem, item_id)  # the session now holds a copy saying 5
    conn.execute(
        text("update registry_item set quantity_desired = 1 where id = :i"), {"i": item_id}
    )

    with pytest.raises(NotEnoughLeft) as error:
        claim(session, item_id, None, 2)

    assert error.value.remaining == 1


def test_claims_are_revealed_from_the_reveal_time_on():
    reveal_at = datetime(2099, 1, 1, tzinfo=UTC)

    assert not claims_revealed(reveal_at - timedelta(microseconds=1), reveal_at)
    assert claims_revealed(reveal_at, reveal_at)
    assert claims_revealed(reveal_at + timedelta(days=1), reveal_at)


def waiting_on_a_lock(conn, pid: int) -> bool:
    return (
        conn.execute(
            text("select wait_event_type from pg_stat_activity where pid = :p"), {"p": pid}
        ).scalar_one_or_none()
        == "Lock"
    )


def test_two_guests_claiming_the_last_unit_at_once_cannot_both_get_it(conn, engine):
    item_id = add_registry_item(conn, quantity_desired=1)
    first_household, second_household = add_household(conn), add_household(conn)
    outcome: dict[str, BaseException | None] = {}
    first, second = Session(engine), Session(engine)
    thread = None
    try:
        second.execute(text("SET lock_timeout = '5s'"))
        second_pid = second.execute(text("select pg_backend_pid()")).scalar_one()
        # B keeps this connection (and its pid) for its claim, so A can't be handed it.

        # A holds the item's row lock: it has claimed but not committed.
        claim(first, item_id, first_household, 1)

        def second_claim() -> None:
            try:
                claim(second, item_id, second_household, 1)
                second.commit()
                outcome["error"] = None
            except BaseException as error:  # noqa: BLE001 - the test inspects it
                outcome["error"] = error

        thread = threading.Thread(target=second_claim)
        thread.start()

        deadline = time.monotonic() + 5
        while not waiting_on_a_lock(conn, second_pid) and time.monotonic() < deadline:
            time.sleep(0.02)
        assert waiting_on_a_lock(conn, second_pid), f"B never waited: {outcome!r}"
        assert thread.is_alive()

        first.commit()
        thread.join(timeout=10)
        assert not thread.is_alive()
    finally:
        # Release A's lock so B can finish, wait for B's thread, and only then close the sessions.
        first.rollback()
        if thread is not None:
            thread.join(timeout=10)
        second.close()
        first.close()

    assert isinstance(outcome["error"], NotEnoughLeft)
    assert outcome["error"].remaining == 0
    assert claimed_sum(conn, item_id) == 1
