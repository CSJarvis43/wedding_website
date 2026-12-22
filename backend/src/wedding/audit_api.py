"""A household's history from the audit log (D15), under /api/admin. Admins only."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlmodel import Session, col, select

from wedding.auth import require_admin
from wedding.db import get_session
from wedding.models import AdminUser, Household

router = APIRouter(prefix="/api/admin/households", tags=["admin history"])

DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]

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


@router.get("/{household_id}/history")
def household_history(household_id: int, _admin: CurrentAdmin, session: DbSession) -> dict:
    _require_household(session, household_id)
    return {"entries": [], "next_before": None}
