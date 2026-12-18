"""Answers are checked against their event by a database trigger, so no code path can bypass it."""

import pytest
from pg_helpers import add_event, add_guest, add_household, add_invitee, add_rsvp
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError


@pytest.fixture
def guest_id(conn) -> int:
    return add_guest(conn, add_household(conn))


def test_an_answer_is_accepted_for_an_open_event(conn, guest_id):
    add_rsvp(conn, guest_id, add_event(conn), status="yes")


def test_an_answer_is_rejected_for_an_event_that_does_not_take_rsvps(conn, guest_id):
    event_id = add_event(conn, rsvp_enabled=False)

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, event_id)


def test_an_answer_to_an_invited_only_event_needs_an_invite(conn, guest_id):
    event_id = add_event(conn, audience="invited")

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, event_id)


def test_an_answer_to_an_invited_only_event_is_accepted_with_an_invite(conn, guest_id):
    event_id = add_event(conn, audience="invited")
    add_invitee(conn, event_id, guest_id)

    add_rsvp(conn, guest_id, event_id)


def test_someone_elses_invite_does_not_count(conn, guest_id):
    other_guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn, audience="invited")
    add_invitee(conn, event_id, other_guest_id)

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, event_id)


def test_maybe_is_rejected_where_the_event_does_not_allow_it(conn, guest_id):
    event_id = add_event(conn, allows_maybe=False)

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, event_id, status="maybe")


def test_maybe_is_accepted_where_the_event_allows_it(conn, guest_id):
    add_rsvp(conn, guest_id, add_event(conn, allows_maybe=True), status="maybe")


@pytest.mark.parametrize("status", ["yes", "no"])
def test_yes_and_no_are_always_accepted(conn, guest_id, status):
    add_rsvp(conn, guest_id, add_event(conn, allows_maybe=False), status=status)


def test_changing_an_answer_is_checked_too(conn, guest_id):
    event_id = add_event(conn, allows_maybe=False)
    add_rsvp(conn, guest_id, event_id, status="yes")

    with pytest.raises(IntegrityError):
        conn.execute(
            text("update rsvp_response set status = 'maybe' where guest_id = :g"),
            {"g": guest_id},
        )

    conn.execute(
        text("update rsvp_response set status = 'no' where guest_id = :g"), {"g": guest_id}
    )
    assert (
        conn.execute(
            text("select status from rsvp_response where guest_id = :g"), {"g": guest_id}
        ).scalar_one()
        == "no"
    )


def test_changing_an_event_later_does_not_touch_existing_answers(conn, guest_id):
    # The rules apply when an answer is written. An admin turning "maybe" off, or RSVPs off,
    # after people answered must not fail or delete what's already there.
    event_id = add_event(conn, allows_maybe=True)
    add_rsvp(conn, guest_id, event_id, status="maybe")

    conn.execute(
        text("update event set allows_maybe = false, rsvp_enabled = false where id = :e"),
        {"e": event_id},
    )

    assert conn.execute(text("select count(*) from rsvp_response")).scalar_one() == 1
