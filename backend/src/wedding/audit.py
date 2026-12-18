"""The audit log (D15): SQLAlchemy session callbacks that record every change to guest data.

Any change made through ORM objects in a Session is logged: inserts, updates and deletes. Bulk
`update()` / `delete()` statements and raw SQL are not, so code that should be audited uses ORM
objects.

The callbacks are registered on every Session when this module is imported (`wedding.db`
imports it).
"""

import re
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Connection, Table, event, insert, inspect, select, text
from sqlalchemy.orm import Session as OrmSession
from sqlmodel import Session

from wedding.models import AuditLog, Event, EventInvitee, Guest, Household, Photo, RsvpResponse

TRACKED = (Household, Guest, Event, EventInvitee, RsvpResponse, Photo)

# A role and an ID, never a name, so no personal data lands in audit_log.actor.
ACTOR = re.compile(r"system|(admin|household):[1-9][0-9]*")
ACTOR_KEY = "audit_actor"
PENDING_KEY = "audit_pending"


def set_audit_actor(session: Session, actor: str) -> None:
    """Record `actor` on every change this session logs. Without one, changes say `system`.

    Sessions are per request (`wedding.db.get_session`), so an actor never outlives its request.
    """
    if not ACTOR.fullmatch(actor):
        raise ValueError("An audit actor must be 'system', 'admin:<id>' or 'household:<id>'.")
    session.info[ACTOR_KEY] = actor


def erase_household(session: Session, household_id: int) -> None:
    """Permanently delete a household and every audit row about it, for an erasure request.

    Only the database: deleting the household's photos from R2 comes first, in the caller.
    Doesn't commit, so the caller decides.
    """
    guests = list(
        session.execute(
            text("select id from guest where household_id = :h"), {"h": household_id}
        ).scalars()
    )
    session.execute(text("delete from household where id = :h"), {"h": household_id})
    session.execute(
        text(
            "delete from audit_log where household_id = :h"
            " or (table_name = 'guest' and (row_pk ->> 'id')::int = any(:g))"
            " or (row_pk ->> 'guest_id')::int = any(:g)"
        ),
        {"h": household_id, "g": guests},
    )


# --- Callbacks ---------------------------------------------------------------------------------


def _json(value: Any) -> Any:
    """A column value as JSON. Timestamps are written as UTC ISO strings."""
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    return value


def _rows(connection: Connection, table: Table, where: dict[str, Any]) -> list[dict[str, Any]]:
    condition = [table.c[column] == value for column, value in where.items()]
    result = connection.execute(select(table).where(*condition)).mappings()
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


def _identity(obj: Any) -> dict[str, Any]:
    """The object's primary key, read from its attributes (new objects have no identity yet)."""
    mapper = inspect(obj).mapper
    values = mapper.primary_key_from_instance(obj)
    return {column.name: value for column, value in zip(mapper.primary_key, values, strict=True)}


@event.listens_for(OrmSession, "before_flush")
def _before_flush(session: OrmSession, flush_context, instances) -> None:
    """Read updated and deleted rows while they still hold their old values."""
    connection = session.connection()
    pending = session.info.setdefault(PENDING_KEY, {"updates": [], "deletes": []})
    seen = {(entry["table_name"], str(entry["row_pk"])) for entry in pending["deletes"]}

    for table, obj in _tracked(session.dirty):
        if session.is_modified(obj, include_collections=False):
            [old] = _rows(connection, table, _identity(obj))
            pending["updates"].append((table, old, _household(connection, table, old)))

    for table, obj in _tracked(session.deleted):
        [old] = _rows(connection, table, _identity(obj))
        household_id = _household(connection, table, old)
        for row_table, row, row_household in [(table, old, household_id)]:
            key = (row_table.name, str(_primary_key(row_table, row)))
            if key not in seen:
                seen.add(key)
                pending["deletes"].append(
                    _entry(session, row_table, row, "delete", row, row_household)
                )


@event.listens_for(OrmSession, "after_flush")
def _after_flush(session: OrmSession, flush_context) -> None:
    """Log inserts (now that they have keys), the updates that changed something, and deletes."""
    connection = session.connection()
    pending = session.info.pop(PENDING_KEY, {"updates": [], "deletes": []})
    entries = []

    for table, obj in _tracked(session.new):
        [row] = _rows(connection, table, _identity(obj))
        entries.append(
            _entry(session, table, row, "insert", row, _household(connection, table, row))
        )

    for table, old, household_id in pending["updates"]:
        [new] = _rows(connection, table, _primary_key(table, old))
        diff = {key: [old[key], new[key]] for key in new if old[key] != new[key]}
        if diff:
            entries.append(_entry(session, table, new, "update", diff, household_id))

    entries.extend(pending["deletes"])
    if entries:
        connection.execute(insert(AuditLog.__table__), entries)
