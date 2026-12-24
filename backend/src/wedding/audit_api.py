"""A household's history from the audit log (D15), under /api/admin. Admins only."""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import tuple_
from sqlmodel import Session, SQLModel, col, select

from wedding import registry
from wedding.auth import require_admin
from wedding.db import get_session
from wedding.models import (
    AdminUser,
    AuditAction,
    AuditLog,
    Event,
    Guest,
    Household,
    RegistryItem,
)
from wedding.registry_api import get_now
from wedding.settings import get_settings

router = APIRouter(prefix="/api/admin/households", tags=["admin history"])

DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]
Now = Annotated[datetime, Depends(get_now)]

MAX_HOUSEHOLD_ID = 2**31 - 1  # the household id column is a 32-bit integer
MAX_ROW_ID = 2**63 - 1  # audit_log.id is a 64-bit integer


def _require_household(session: Session, household_id: int) -> None:
    """404 unless the household exists and hasn't been removed."""
    found = None
    if 1 <= household_id <= MAX_HOUSEHOLD_ID:  # Postgres would error on a bigger one
        found = session.exec(
            select(Household.id).where(
                Household.id == household_id, col(Household.deleted_at).is_(None)
            )
        ).first()
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")


@dataclass(frozen=True)
class Fields:
    """What an admin sees of one table's columns. Every column is in exactly one set."""

    shown: frozenset[str]
    # Listed as changed, with no values.
    hidden: frozenset[str] = frozenset()
    # Left out: ids, bookkeeping, and which admin did something.
    omitted: frozenset[str] = frozenset()


def _names(columns: str) -> frozenset[str]:
    return frozenset(columns.split())


# The tables whose rows belong to a household. A table or column not listed here is never sent.
FIELDS = {
    "household": Fields(
        shown=_names(
            "display_name address_line1 address_line2 city state zip address_submitted_at"
            " plus_one_allowance rsvp_first_submitted_at rsvp_updated_at deleted_at"
        ),
        hidden=_names("link_token"),  # the credential on the household's personal link
        omitted=_names("id created_at"),
    ),
    "guest": Fields(
        shown=_names(
            "first_name last_name nickname email phone added_by_household maybe dietary_notes"
            " deleted_at"
        ),
        omitted=_names("id household_id created_at"),
    ),
    "rsvp_response": Fields(shown=_names("status"), omitted=_names("guest_id event_id")),
    "event_invitee": Fields(shown=frozenset(), omitted=_names("guest_id event_id")),
    "photo": Fields(
        shown=_names("content_type size_bytes uploaded_at status reviewed_at"),
        hidden=_names("r2_key"),  # PII: it points to the photo
        omitted=_names("id household_id reviewed_by"),
    ),
    "registry_claim": Fields(
        shown=_names("quantity"), omitted=_names("id item_id household_id created_at")
    ),
}


class Actor(StrEnum):
    """Who made a change, by role. Which admin or household is never sent."""

    admin = "admin"
    household = "household"
    system = "system"


# The values of the `table` filter.
Table = StrEnum("Table", {name: name for name in FIELDS})


class Change(BaseModel):
    field: str
    before: Any = None
    after: Any = None
    hidden: bool = False


class Entry(BaseModel):
    id: int
    occurred_at: datetime
    table: str
    action: AuditAction
    actor: Actor
    # Who or what the row is about. None for the household itself.
    subject: str | None
    changes: list[Change]


class History(BaseModel):
    entries: list[Entry]
    next_before: int | None
    # Set until the reveal, whether or not there are any claims to hide.
    claims_hidden_until: datetime | None


def _changes(row: AuditLog) -> list[Change]:
    """The row's changes in column order, redacted by `FIELDS`.

    An update stores {field: [old, new]}. An insert or delete stores the whole row, of which
    only the values that are set are listed.
    """
    rules = FIELDS[row.table_name]
    changes = []
    for column in SQLModel.metadata.tables[row.table_name].columns:
        field = column.name
        # A guest moving between households is worth showing. Elsewhere it's just this one.
        moved = field == "household_id" and row.action == AuditAction.update
        if field not in row.changes or not (moved or field in rules.shown | rules.hidden):
            continue
        value = row.changes[field]
        if row.action == AuditAction.update:
            before, after = value
        elif value is None or value == "":
            continue
        elif row.action == AuditAction.insert:
            before, after = None, value
        else:
            before, after = value, None
        if field in rules.hidden:
            changes.append(Change(field=field, hidden=True))
        else:
            changes.append(Change(field=field, before=before, after=after))
    return changes


def _logged(row: AuditLog, field: str) -> Any:
    """A column's value as the log row holds it: the new one for an update, or None."""
    value = row.changes.get(field)
    if row.action == AuditAction.update and value is not None:
        return value[1]
    return value


def _guest_id(row: AuditLog) -> int | None:
    return row.row_pk.get("id" if row.table_name == "guest" else "guest_id")


def _subjects(session: Session, rows: list[AuditLog]) -> dict[int, str | None]:
    """Each row's subject, by row id. One query per kind of name, however many rows there are.

    Names are the current ones, removed rows included. Pass only rows the admin may see: a claim
    row's subject is the gift's name.
    """

    def by_id(model: type[SQLModel], ids: set) -> dict:
        ids.discard(None)
        if not ids:
            return {}
        return {row.id: row for row in session.exec(select(model).where(col(model.id).in_(ids)))}

    guests = by_id(Guest, {_guest_id(row) for row in rows})
    events = by_id(Event, {row.row_pk.get("event_id") for row in rows})
    items = by_id(
        RegistryItem,
        {_logged(row, "item_id") for row in rows if row.table_name == "registry_claim"},
    )

    def guest_name(row: AuditLog) -> str:
        guest_id = _guest_id(row)
        if guest := guests.get(guest_id):
            return f"{guest.first_name} {guest.last_name}"
        # Permanently deleted: an insert or delete row still holds the name.
        logged = [_logged(row, field) for field in ("first_name", "last_name")]
        return " ".join(filter(None, logged)) or f"Guest #{guest_id}"

    def subject(row: AuditLog) -> str | None:
        match row.table_name:
            case "guest":
                return guest_name(row)
            case "rsvp_response" | "event_invitee":
                event_id = row.row_pk["event_id"]
                gathering = events.get(event_id)
                name = gathering.name if gathering else f"Event #{event_id}"
                return f"{guest_name(row)} · {name}"
            case "photo":
                return f"Photo #{row.row_pk['id']}"
            case "registry_claim":
                item_id = _logged(row, "item_id")
                if item_id is None:
                    return None
                item = items.get(item_id)
                return item.name if item else f"Gift #{item_id}"
            case _:
                return None

    return {row.id: subject(row) for row in rows}


def _entry(row: AuditLog, subject: str | None) -> Entry:
    return Entry(
        id=row.id,
        occurred_at=row.occurred_at,
        table=row.table_name,
        action=row.action,
        actor=Actor(row.actor.partition(":")[0]),
        subject=subject,
        changes=_changes(row),
    )


def _visible(household_id: int, revealed: bool) -> list:
    """The conditions on every row an admin may see in this household's history.

    Before the reveal, gift claims are left out by the database (D24), so nothing computed from
    the rows (page sizes, cursors, names) can hint at one.
    """
    conditions = [
        col(AuditLog.household_id) == household_id,
        col(AuditLog.table_name).in_(FIELDS),
    ]
    if not revealed:
        conditions.append(col(AuditLog.table_name) != "registry_claim")
    return conditions


@router.get("/{household_id}/history")
def household_history(
    household_id: int,
    _admin: CurrentAdmin,
    session: DbSession,
    now: Now,
    table: Table | None = None,
    action: AuditAction | None = None,
    actor: Actor | None = None,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    before: Annotated[int | None, Query(ge=1, le=MAX_ROW_ID)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> History:
    """A page of the household's audit rows, newest first.

    One save's rows share `occurred_at` (the transaction's time), so `id` breaks the tie.
    `since` is included and `until` isn't. `before` is the id of the last row already shown:
    paging by position would repeat rows whenever a save landed between two requests.
    """
    _require_household(session, household_id)
    if since is not None and until is not None and since >= until:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "since must be before until")
    reveal_at = get_settings().registry_reveal_at
    revealed = registry.claims_revealed(now, reveal_at)
    visible = _visible(household_id, revealed)
    # Filters only narrow what's visible, so none can reach another household or a hidden claim.
    conditions = list(visible)
    if table is not None:
        conditions.append(col(AuditLog.table_name) == table.value)
    if action is not None:
        conditions.append(col(AuditLog.action) == action.value)
    if actor == Actor.system:
        conditions.append(col(AuditLog.actor) == actor.value)
    elif actor is not None:
        conditions.append(col(AuditLog.actor).startswith(f"{actor.value}:"))
    if since is not None:
        conditions.append(col(AuditLog.occurred_at) >= since)
    if until is not None:
        conditions.append(col(AuditLog.occurred_at) < until)
    if before is not None:
        # Looked up as the page is, so the id of a hidden row is as unknown as any other.
        shown_at = session.exec(
            select(AuditLog.occurred_at).where(*visible, col(AuditLog.id) == before)
        ).first()
        if shown_at is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown cursor")
        conditions.append(tuple_(col(AuditLog.occurred_at), col(AuditLog.id)) < (shown_at, before))
    # One extra row tells whether another page exists, without a count query.
    rows = session.exec(
        select(AuditLog)
        .where(*conditions)
        .order_by(col(AuditLog.occurred_at).desc(), col(AuditLog.id).desc())
        .limit(limit + 1)
    ).all()
    page = rows[:limit]
    subjects = _subjects(session, page)
    return History(
        entries=[_entry(row, subjects[row.id]) for row in page],
        next_before=page[-1].id if len(rows) > limit else None,
        claims_hidden_until=None if revealed else reveal_at,
    )
