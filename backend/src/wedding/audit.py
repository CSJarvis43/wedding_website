"""The audit log (D15): SQLAlchemy session callbacks that record every change to guest data.

Any change made through ORM objects in a Session is logged: inserts, updates, deletes, and the
rows Postgres removes by cascade when a household, guest or event is deleted. Bulk `update()` /
`delete()` statements and raw SQL are not, so code that should be audited uses ORM objects.

The callbacks are registered on every Session when this module is imported (`wedding.db`
imports it).
"""

import re
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Connection, Table, event, insert, inspect, select, text
from sqlalchemy.orm import Session as OrmSession
from sqlmodel import Session

from wedding.models import (
    AuditLog,
    Event,
    EventInvitee,
    Guest,
    Household,
    Photo,
    RegistryClaim,
    RegistryItem,
    RsvpResponse,
)

TRACKED = (
    Household,
    Guest,
    Event,
    EventInvitee,
    RsvpResponse,
    Photo,
    RegistryItem,
    RegistryClaim,
)

# A role and an ID, never a name, so no personal data lands in audit_log.actor.
ACTOR = re.compile(r"system|(admin|household):[1-9][0-9]*")
ACTOR_KEY = "audit_actor"
PENDING_KEY = "audit_pending"

# What Postgres deletes by cascade when a row of the key table goes: (child table, its foreign
# key to the parent). A household's guests cascade further, to their answers and invites.
CASCADES: dict[str, list[tuple[Table, str]]] = {
    "household": [
        (Guest.__table__, "household_id"),
        (Photo.__table__, "household_id"),
        (RegistryClaim.__table__, "household_id"),
    ],
    "guest": [(RsvpResponse.__table__, "guest_id"), (EventInvitee.__table__, "guest_id")],
    "event": [(RsvpResponse.__table__, "event_id"), (EventInvitee.__table__, "event_id")],
    "registry_item": [(RegistryClaim.__table__, "item_id")],
}


def set_audit_actor(session: Session, actor: str) -> None:
    """Record `actor` on every change this session logs. Without one, changes say `system`.

    Sessions are per request (`wedding.db.get_session`), so an actor never outlives its request.
    """
    if not ACTOR.fullmatch(actor):
        raise ValueError("An audit actor must be 'system', 'admin:<id>' or 'household:<id>'.")
    session.info[ACTOR_KEY] = actor


def erase_household(session: Session, household_id: int) -> None:
    """Permanently delete a household and every audit row about it, for an erasure request.

    The delete goes through the ORM, so the callbacks log it and everything it cascades to.
    The purge then removes:
    - every row with the household's `household_id`;
    - every row naming one of its current guests, whatever household it was logged under, since
      they are the people being erased;
    - rows with no household naming any guest the log has ever recorded for it.
    A guest who moved out to another household earlier keeps their history there.

    Only the database: deleting the household's photos from R2 comes first, in the caller.
    Doesn't commit, so the caller decides.
    """
    current_guests = list(
        session.execute(select(Guest.id).where(Guest.household_id == household_id)).scalars()
    )
    household = session.get(Household, household_id)
    if household is not None:
        session.delete(household)
        session.flush()
    session.execute(
        text(
            "with guests as ("
            "  select (row_pk ->> 'id')::int as id from audit_log"
            "  where table_name = 'guest' and household_id = :h"
            ") "
            "delete from audit_log where household_id = :h"
            " or (table_name = 'guest' and (row_pk ->> 'id')::int = any(:current))"
            " or (row_pk ->> 'guest_id')::int = any(:current)"
            " or (household_id is null and ("
            "  (table_name = 'guest' and (row_pk ->> 'id')::int in (select id from guests))"
            "  or (row_pk ->> 'guest_id')::int in (select id from guests)))"
        ),
        {"h": household_id, "current": current_guests},
    )


# --- Callbacks ---------------------------------------------------------------------------------


def _json(value: Any) -> Any:
    """A column value as JSON. Timestamps are written as UTC ISO strings."""
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    return value


def _rows(
    connection: Connection, table: Table, where: dict[str, Any], *, lock: bool = False
) -> list[dict[str, Any]]:
    condition = [table.c[column] == value for column, value in where.items()]
    statement = select(table).where(*condition)
    if lock:
        statement = statement.with_for_update()
    result = connection.execute(statement).mappings()
    return [{key: _json(value) for key, value in row.items()} for row in result]


def _primary_key(table: Table, row: dict[str, Any]) -> dict[str, Any]:
    return {column.name: row[column.name] for column in table.primary_key.columns}


def _household(connection: Connection, table: Table, row: dict[str, Any]) -> int | None:
    """The household a row belongs to, so an erasure can find it. None for events."""
    if table.name == "household":
        return row["id"]
    if "household_id" in row:
        return row["household_id"]
    if "guest_id" in row:
        guest = Guest.__table__
        return connection.execute(
            select(guest.c.household_id).where(guest.c.id == row["guest_id"])
        ).scalar_one_or_none()
    return None


def _entry(
    session: OrmSession,
    table: Table,
    row: dict[str, Any],
    action: str,
    changes: dict[str, Any],
    household_id: int | None,
) -> dict[str, Any]:
    return {
        "table_name": table.name,
        "row_pk": _primary_key(table, row),
        "action": action,
        "actor": session.info.get(ACTOR_KEY, "system"),
        "household_id": household_id,
        "changes": changes,
    }


def _tracked(session_objects) -> list[tuple[Table, Any]]:
    return [(type(obj).__table__, obj) for obj in session_objects if isinstance(obj, TRACKED)]


def _current_key(obj: Any) -> dict[str, Any]:
    """The object's primary key as its attributes hold it now (new objects have no identity)."""
    mapper = inspect(obj).mapper
    values = mapper.primary_key_from_instance(obj)
    return {column.name: value for column, value in zip(mapper.primary_key, values, strict=True)}


def _loaded_key(obj: Any) -> dict[str, Any]:
    """The primary key the object was loaded with, which is the row's key until the flush."""
    state = inspect(obj)
    columns = state.mapper.primary_key
    return {column.name: value for column, value in zip(columns, state.identity, strict=True)}


def _cascaded(
    connection: Connection, table: Table, row: dict[str, Any], household_id: int | None
) -> list[tuple[Table, dict[str, Any], int | None]]:
    """Rows Postgres will delete along with `row`, each with its household.

    Read before the delete, so an answer or invite still finds its guest's household. The
    parent is already locked, so no new child can be added before Postgres removes them; the
    children are locked too, since a guest is itself a parent of answers and invites.
    """
    found = []
    for child, foreign_key in CASCADES.get(table.name, []):
        for child_row in _rows(connection, child, {foreign_key: row["id"]}, lock=True):
            child_household = household_id
            if child_household is None:  # under an event: each answer has its own household
                child_household = _household(connection, child, child_row)
            found.append((child, child_row, child_household))
            found.extend(_cascaded(connection, child, child_row, child_household))
    return found


@event.listens_for(OrmSession, "before_flush")
def _before_flush(session: OrmSession, flush_context, instances) -> None:
    """Read updated and deleted rows while they still hold their old values."""
    tracked_changes = [*_tracked(session.new), *_tracked(session.dirty), *_tracked(session.deleted)]
    if instances is not None and tracked_changes:
        # The callbacks log everything pending in the session, not a chosen subset. SQLAlchemy
        # has deprecated `Session.flush(objects)` anyway.
        raise NotImplementedError("Partial flushes of audited rows aren't supported.")

    connection = session.connection()
    # A fresh queue for every flush, so one that failed leaves nothing behind.
    pending: dict[str, list] = {"updates": [], "deletes": []}
    session.info[PENDING_KEY] = pending
    seen: set[tuple[str, str]] = set()

    for table, obj in _tracked(session.dirty):
        if session.is_modified(obj, include_collections=False):
            old_rows = _rows(connection, table, _loaded_key(obj))
            if old_rows:  # gone already: the update will fail on its own
                [old] = old_rows
                household_id = _household(connection, table, old)
                pending["updates"].append((table, old, _current_key(obj), household_id))

    for table, obj in _tracked(session.deleted):
        old_rows = _rows(connection, table, _loaded_key(obj), lock=True)
        if not old_rows:  # removed earlier, e.g. by a cascade: nothing left to delete
            continue
        [old] = old_rows
        household_id = _household(connection, table, old)
        for row_table, row, row_household in [
            (table, old, household_id),
            *_cascaded(connection, table, old, household_id),
        ]:
            key = (row_table.name, str(_primary_key(row_table, row)))
            if key not in seen:
                seen.add(key)
                pending["deletes"].append(
                    _entry(session, row_table, row, "delete", row, row_household)
                )


@event.listens_for(OrmSession, "after_soft_rollback")
def _after_rollback(session: OrmSession, previous_transaction) -> None:
    session.info.pop(PENDING_KEY, None)


@event.listens_for(OrmSession, "after_flush")
def _after_flush(session: OrmSession, flush_context) -> None:
    """Log inserts (now that they have keys), the updates that changed something, and deletes."""
    connection = session.connection()
    pending = session.info.pop(PENDING_KEY, {"updates": [], "deletes": []})
    entries = []

    # A row inserted or updated here can already be gone, removed by a cascade from a delete
    # in the same flush. Its delete is logged from before_flush, with the values it had then.
    for table, obj in _tracked(session.new):
        for row in _rows(connection, table, _current_key(obj)):
            entries.append(
                _entry(session, table, row, "insert", row, _household(connection, table, row))
            )

    for table, old, new_key, household_id in pending["updates"]:
        new_rows = _rows(connection, table, new_key)
        if not new_rows:
            continue
        [new] = new_rows
        diff = {key: [old[key], new[key]] for key in new if old[key] != new[key]}
        if diff:
            entries.append(_entry(session, table, new, "update", diff, household_id))

    entries.extend(pending["deletes"])
    if entries:
        connection.execute(insert(AuditLog.__table__), entries)
