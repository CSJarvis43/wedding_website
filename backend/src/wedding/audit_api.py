"""A household's history from the audit log (D15), under /api/admin. Admins only."""

from datetime import datetime
from enum import StrEnum
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlmodel import Session, col, select

from wedding import registry
from wedding.auth import require_admin
from wedding.db import get_session
from wedding.models import AdminUser, AuditAction, AuditLog, Household
from wedding.registry_api import get_now
from wedding.settings import get_settings

router = APIRouter(prefix="/api/admin/households", tags=["admin history"])

DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]
Now = Annotated[datetime, Depends(get_now)]

MAX_HOUSEHOLD_ID = 2**31 - 1  # the household id column is a 32-bit integer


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


class Actor(StrEnum):
    """Who made a change, by role. Which admin or household is never sent."""

    admin = "admin"
    household = "household"
    system = "system"


class Entry(BaseModel):
    id: int
    occurred_at: datetime
    table: str
    action: AuditAction
    actor: Actor


class History(BaseModel):
    entries: list[Entry]
    next_before: int | None
    # Set until the reveal, whether or not there are any claims to hide.
    claims_hidden_until: datetime | None


def _entry(row: AuditLog) -> Entry:
    return Entry(
        id=row.id,
        occurred_at=row.occurred_at,
        table=row.table_name,
        action=row.action,
        actor=Actor(row.actor.partition(":")[0]),
    )


def _visible(household_id: int, revealed: bool) -> list:
    """The conditions on every row an admin may see in this household's history.

    Before the reveal, gift claims are left out by the database (D24), so nothing computed from
    the rows (page sizes, cursors, names) can hint at one.
    """
    conditions = [col(AuditLog.household_id) == household_id]
    if not revealed:
        conditions.append(col(AuditLog.table_name) != "registry_claim")
    return conditions


@router.get("/{household_id}/history")
def household_history(
    household_id: int, _admin: CurrentAdmin, session: DbSession, now: Now
) -> History:
    """The household's audit rows, newest first.

    One save's rows share `occurred_at` (the transaction's time), so `id` breaks the tie.
    """
    _require_household(session, household_id)
    reveal_at = get_settings().registry_reveal_at
    revealed = registry.claims_revealed(now, reveal_at)
    rows = session.exec(
        select(AuditLog)
        .where(*_visible(household_id, revealed))
        .order_by(col(AuditLog.occurred_at).desc(), col(AuditLog.id).desc())
    ).all()
    return History(
        entries=[_entry(row) for row in rows],
        next_before=None,
        claims_hidden_until=None if revealed else reveal_at,
    )
