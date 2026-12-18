"""The audit_log table and the trigger that fills it, tested against the real schema."""

import pytest
from pg_helpers import (
    add_admin_session,
    add_admin_user,
    add_event,
    add_guest,
    add_household,
    add_invitee,
    add_photo,
    add_rsvp,
)
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError


def test_an_unknown_action_is_rejected(conn):
    with pytest.raises(IntegrityError):
        conn.execute(
            text(
                "insert into audit_log (table_name, row_pk, action, actor, changes) "
                "values ('guest', '{\"id\": 1}', 'upsert', 'system', '{}')"
            )
        )


def audit_rows(conn, table: str) -> list:
    return conn.execute(
        text(
            "select action, row_pk, actor, household_id, changes from audit_log "
            "where table_name = :t order by id"
        ),
        {"t": table},
    ).all()


def current_row(conn, table: str, where: dict) -> dict:
    condition = " and ".join(f"{column} = :{column}" for column in where)
    return conn.execute(
        text(f"select to_jsonb(t) from {table} t where {condition}"), where
    ).scalar_one()


def make_household(conn) -> dict:
    return {"id": add_household(conn)}


def make_guest(conn) -> dict:
    return {"id": add_guest(conn, add_household(conn))}


def make_event(conn) -> dict:
    return {"id": add_event(conn)}


def make_invitee(conn) -> dict:
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn, audience="invited")
    add_invitee(conn, event_id, guest_id)
    return {"event_id": event_id, "guest_id": guest_id}


def make_rsvp(conn) -> dict:
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn)
    add_rsvp(conn, guest_id, event_id)
    return {"guest_id": guest_id, "event_id": event_id}


def make_photo(conn) -> dict:
    return {"id": add_photo(conn, add_household(conn))}


TRACKED = {
    "household": make_household,
    "guest": make_guest,
    "event": make_event,
    "event_invitee": make_invitee,
    "rsvp_response": make_rsvp,
    "photo": make_photo,
}


@pytest.mark.parametrize("table", TRACKED)
def test_an_insert_is_logged_with_the_full_row(conn, table):
    pk = TRACKED[table](conn)

    [row] = audit_rows(conn, table)
    assert row.action == "insert"
    assert row.row_pk == pk
    assert row.changes == current_row(conn, table, pk)


@pytest.mark.parametrize("table", TRACKED)
def test_a_delete_is_logged_with_the_old_row(conn, table):
    pk = TRACKED[table](conn)
    old = current_row(conn, table, pk)
    condition = " and ".join(f"{column} = :{column}" for column in pk)

    conn.execute(text(f"delete from {table} where {condition}"), pk)

    row = audit_rows(conn, table)[-1]
    assert row.action == "delete"
    assert row.row_pk == pk
    assert row.changes == old


def test_admin_tables_are_not_logged(conn):
    add_admin_session(conn, add_admin_user(conn))

    assert conn.execute(text("select count(*) from audit_log")).scalar_one() == 0


def test_an_update_logs_only_the_changed_fields(conn):
    pk = make_rsvp(conn)

    conn.execute(
        text("update rsvp_response set status = 'no' where guest_id = :guest_id"),
        pk,
    )

    row = audit_rows(conn, "rsvp_response")[-1]
    assert row.action == "update"
    assert row.row_pk == pk
    assert row.changes == {"status": ["yes", "no"]}


def test_an_update_that_changes_nothing_is_not_logged(conn):
    pk = make_guest(conn)

    conn.execute(text("update guest set first_name = first_name where id = :id"), pk)

    assert [row.action for row in audit_rows(conn, "guest")] == ["insert"]


def test_soft_delete_and_restore_are_logged_as_updates(conn):
    pk = make_guest(conn)

    conn.execute(text("update guest set deleted_at = '2027-01-01T00:00:00Z' where id = :id"), pk)
    conn.execute(text("update guest set deleted_at = null where id = :id"), pk)

    removed, restored = audit_rows(conn, "guest")[-2:]
    assert (removed.action, restored.action) == ("update", "update")
    assert removed.changes == {"deleted_at": [None, "2027-01-01T00:00:00+00:00"]}
    assert restored.changes == {"deleted_at": ["2027-01-01T00:00:00+00:00", None]}


def test_logged_timestamps_are_utc_whatever_the_session_time_zone(conn):
    pk = make_guest(conn)
    conn.execute(text("set timezone = 'America/New_York'"))

    conn.execute(text("update guest set deleted_at = '2027-01-01T00:00:00Z' where id = :id"), pk)

    assert audit_rows(conn, "guest")[-1].changes == {
        "deleted_at": [None, "2027-01-01T00:00:00+00:00"]
    }


def owning_household(conn, table: str, pk: dict) -> int | None:
    if table == "household":
        return pk["id"]
    if table in ("guest", "photo"):
        return current_row(conn, table, pk)["household_id"]
    if table in ("rsvp_response", "event_invitee"):
        return current_row(conn, "guest", {"id": pk["guest_id"]})["household_id"]
    return None


@pytest.mark.parametrize("table", TRACKED)
def test_each_row_records_its_household(conn, table):
    pk = TRACKED[table](conn)
    expected = owning_household(conn, table, pk)
    assert (expected is None) == (table == "event")

    [row] = audit_rows(conn, table)
    assert row.household_id == expected
