from pg_helpers import add_event, add_guest, add_household, add_invitee, add_rsvp
from sqlalchemy import text


def count(conn, table: str) -> int:
    return conn.execute(text(f"select count(*) from {table}")).scalar_one()


def test_deleting_a_household_deletes_its_guests(conn):
    household_id = add_household(conn)
    other_household_id = add_household(conn)
    add_guest(conn, household_id)
    add_guest(conn, household_id, first_name="John", last_name="Smith")
    add_guest(conn, other_household_id)

    conn.execute(text("delete from household where id = :id"), {"id": household_id})

    assert count(conn, "guest") == 1


def test_deleting_a_household_deletes_its_guests_answers_and_invites(conn):
    household_id = add_household(conn)
    other_household_id = add_household(conn)
    guest_id = add_guest(conn, household_id)
    other_guest_id = add_guest(conn, other_household_id)
    wedding_id = add_event(conn)
    rehearsal_id = add_event(conn, name="Rehearsal", audience="invited")
    for gid in (guest_id, other_guest_id):
        add_rsvp(conn, gid, wedding_id)
        add_invitee(conn, rehearsal_id, gid)

    conn.execute(text("delete from household where id = :id"), {"id": household_id})

    assert count(conn, "guest") == 1
    assert count(conn, "rsvp_response") == 1
    assert count(conn, "event_invitee") == 1
    assert count(conn, "event") == 2


def test_deleting_a_guest_deletes_their_answers_and_invites(conn):
    household_id = add_household(conn)
    guest_id = add_guest(conn, household_id)
    other_guest_id = add_guest(conn, household_id, first_name="John", last_name="Smith")
    event_id = add_event(conn, audience="invited")
    for gid in (guest_id, other_guest_id):
        add_rsvp(conn, gid, event_id)
        add_invitee(conn, event_id, gid)

    conn.execute(text("delete from guest where id = :id"), {"id": guest_id})

    assert count(conn, "rsvp_response") == 1
    assert count(conn, "event_invitee") == 1
    assert count(conn, "household") == 1


def test_deleting_an_event_deletes_its_answers_and_invites_but_not_guests(conn):
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn, audience="invited")
    other_event_id = add_event(conn, name="After party")
    add_rsvp(conn, guest_id, event_id)
    add_rsvp(conn, guest_id, other_event_id)
    add_invitee(conn, event_id, guest_id)

    conn.execute(text("delete from event where id = :id"), {"id": event_id})

    assert count(conn, "rsvp_response") == 1
    assert count(conn, "event_invitee") == 0
    assert count(conn, "guest") == 1
