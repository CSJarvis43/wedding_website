"""The Python side of the audit log: who made a change, and erasing a household."""

import pytest
from sqlalchemy import create_engine, text
from sqlmodel import Session
from test_audit_log import (
    new_event,
    new_guest,
    new_household,
    new_registry_claim,
    new_registry_item,
)

from wedding.audit import erase_household, set_audit_actor
from wedding.models import Audience, EventInvitee, Guest, Photo, RsvpResponse, RsvpStatus


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


def last_actor(session) -> str:
    return session.execute(
        text("select actor from audit_log order by id desc limit 1")
    ).scalar_one()


def test_the_actor_set_on_a_session_is_recorded(engine):
    with Session(engine) as session:
        set_audit_actor(session, "admin:1")
        new_household(session)
        assert last_actor(session) == "admin:1"


def test_a_change_with_no_actor_is_recorded_as_system(engine):
    with Session(engine) as session:
        new_household(session)
        assert last_actor(session) == "system"


def test_a_new_session_starts_without_an_actor(engine):
    with Session(engine) as session:
        set_audit_actor(session, "household:42")
        new_household(session)
        session.commit()
    with Session(engine) as session:
        new_household(session)
        assert last_actor(session) == "system"


@pytest.mark.parametrize("actor", ["system", "admin:1", "household:42"])
def test_valid_actors_are_accepted(engine, actor):
    with Session(engine) as session:
        set_audit_actor(session, actor)


@pytest.mark.parametrize("actor", ["", "Jane Doe", "admin:", "admin:1 ", "guest:1", "household:x"])
def test_anything_but_a_role_and_id_is_rejected(engine, actor):
    with Session(engine) as session, pytest.raises(ValueError):
        set_audit_actor(session, actor)


def add_household_with_everything(session, event_id: int, invited_event_id: int) -> int:
    household = new_household(session)
    for first_name in ("Jane", "John"):
        guest = new_guest(session, household)
        guest.first_name = first_name
        session.add(RsvpResponse(guest_id=guest.id, event_id=event_id, status=RsvpStatus.yes))
        session.add(EventInvitee(event_id=invited_event_id, guest_id=guest.id))
    session.add(
        Photo(
            household_id=household.id,
            r2_key=f"fake/photo-{household.id}.jpg",
            content_type="image/jpeg",
            size_bytes=1234,
        )
    )
    household.plus_one_allowance = 1
    session.flush()
    return household.id


def guest_ids(session, household_id: int) -> list[int]:
    return list(
        session.execute(
            text("select id from guest where household_id = :h"), {"h": household_id}
        ).scalars()
    )


def audit_rows_for(session, household_id: int, guests: list[int]) -> int:
    """Audit rows tied to the household directly, or naming one of its guests."""
    return session.execute(
        text(
            "select count(*) from audit_log where household_id = :h "
            "or (table_name = 'guest' and (row_pk ->> 'id')::int = any(:g)) "
            "or (row_pk ->> 'guest_id')::int = any(:g)"
        ),
        {"h": household_id, "g": guests},
    ).scalar_one()


def test_erasing_a_household_removes_it_and_every_audit_row_tied_to_it(engine):
    with Session(engine) as session:
        event_id = new_event(session).id
        invited_event_id = new_event(session, name="Rehearsal", audience=Audience.invited).id
        erased = add_household_with_everything(session, event_id, invited_event_id)
        kept = add_household_with_everything(session, event_id, invited_event_id)
        session.commit()
    with Session(engine) as session:
        erased_guests, kept_guests = guest_ids(session, erased), guest_ids(session, kept)
        kept_rows = audit_rows_for(session, kept, kept_guests)
        assert audit_rows_for(session, erased, erased_guests) > 0

    with Session(engine) as session:
        erase_household(session, erased)
        session.commit()

    with Session(engine) as session:
        assert audit_rows_for(session, erased, erased_guests) == 0
        assert audit_rows_for(session, kept, kept_guests) == kept_rows
        remaining = session.execute(
            text("select count(*) from household where id = :h"), {"h": erased}
        ).scalar_one()
        assert remaining == 0


def test_erasing_does_not_commit_on_its_own(engine):
    with Session(engine) as session:
        household_id = new_household(session).id
        session.commit()

    with Session(engine) as session:
        erase_household(session, household_id)
        session.rollback()

    with Session(engine) as session:
        assert audit_rows_for(session, household_id, []) == 1


def test_erasing_a_household_also_purges_a_guest_deleted_earlier(engine):
    # Code review finding: a guest deleted on their own used to leave their answer and invite
    # history behind, with no household, out of reach of a later erasure.
    with Session(engine) as session:
        event_id = new_event(session).id
        invited_event_id = new_event(session, name="Rehearsal", audience=Audience.invited).id
        household_id = add_household_with_everything(session, event_id, invited_event_id)
        guests = guest_ids(session, household_id)
        session.delete(session.get(Guest, guests[0]))
        session.commit()

    with Session(engine) as session:
        erase_household(session, household_id)
        session.commit()

    with Session(engine) as session:
        assert audit_rows_for(session, household_id, guests) == 0


def test_erasing_a_household_keeps_a_moved_guests_history_in_their_new_household(engine):
    with Session(engine) as session:
        erased, kept = new_household(session), new_household(session)
        guest = new_guest(session, erased)
        guest.household_id = kept.id
        session.flush()
        session.add(
            RsvpResponse(guest_id=guest.id, event_id=new_event(session).id, status=RsvpStatus.yes)
        )
        session.commit()
        erased_id, kept_id, guest_id = erased.id, kept.id, guest.id

    with Session(engine) as session:
        erase_household(session, erased_id)
        session.commit()

    with Session(engine) as session:
        surviving = session.execute(
            text(
                "select table_name, action from audit_log where household_id = :k "
                "and (row_pk ->> 'guest_id')::int = :g"
            ),
            {"k": kept_id, "g": guest_id},
        ).all()
        assert [(row.table_name, row.action) for row in surviving] == [("rsvp_response", "insert")]


def test_erasing_a_household_purges_a_current_guests_rows_from_their_old_household(engine):
    with Session(engine) as session:
        old, erased = new_household(session), new_household(session)
        guest = new_guest(session, old)
        session.add(
            RsvpResponse(guest_id=guest.id, event_id=new_event(session).id, status=RsvpStatus.yes)
        )
        session.flush()
        guest.household_id = erased.id
        session.commit()
        erased_id, guest_id = erased.id, guest.id

    with Session(engine) as session:
        erase_household(session, erased_id)
        session.commit()

    with Session(engine) as session:
        assert audit_rows_for(session, erased_id, [guest_id]) == 0


def test_the_actor_is_recorded_on_a_registry_item_change(engine):
    with Session(engine) as session:
        item = new_registry_item(session)
        set_audit_actor(session, "admin:1")

        item.name = "Another Fake Gift"
        session.flush()

        assert last_actor(session) == "admin:1"


def test_erasing_a_household_purges_its_claims_audit_rows_and_keeps_the_item(engine):
    with Session(engine) as session:
        item = new_registry_item(session)
        erased = new_registry_claim(session, item)
        kept = new_registry_claim(session, item)
        erased_household, item_id = erased.household_id, item.id
        kept_household = kept.household_id
        session.commit()

    with Session(engine) as session:
        before = session.execute(
            text(
                "select count(*) from audit_log where table_name = 'registry_claim' "
                "and household_id = :h"
            ),
            {"h": erased_household},
        ).scalar_one()
        assert before > 0
        erase_household(session, erased_household)
        session.commit()

    with Session(engine) as session:
        left = (
            session.execute(
                text("select household_id from audit_log where table_name = 'registry_claim'")
            )
            .scalars()
            .all()
        )
        assert erased_household not in left
        assert kept_household in left
        assert (
            session.execute(
                text("select count(*) from registry_claim where household_id = :h"),
                {"h": erased_household},
            ).scalar_one()
            == 0
        )
        assert (
            session.execute(
                text("select count(*) from audit_log where table_name = 'registry_item'")
            ).scalar_one()
            == 1
        )
        assert (
            session.execute(
                text("select count(*) from registry_item where id = :i"), {"i": item_id}
            ).scalar_one()
            == 1
        )
