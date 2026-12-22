"""Admin edits to households and their guests (#102), under /api/admin/households.

Every change goes through ORM objects, so the audit log (D15) records it as `admin:<id>`.
Each write takes the import's advisory lock, so it can't race an import or another edit, and
the name checks below hold until it commits. Error messages never repeat what was submitted.
"""

import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import AfterValidator, BaseModel, Field, StrictInt
from sqlmodel import Session, col, func, select

from wedding.auth import require_admin
from wedding.db import get_session
from wedding.guest_import import lock_imports
from wedding.models import AdminUser, Guest, Household
from wedding.names import MAX_PLUS_ONES, clean_name, name_problem

router = APIRouter(prefix="/api/admin/households", tags=["admin households"])

DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]

MAX_ID = 2**31 - 1  # the id columns are 32-bit integers


def _name(value: str) -> str:
    text = value.strip()
    if not text:
        raise ValueError("is required")
    if problem := name_problem(text):
        raise ValueError(problem)
    return text


def _household_name(value: str) -> str:
    # Imports find households by cleaned name, so one that cleans to nothing can't be matched.
    if not clean_name(value):
        raise ValueError("needs a letter or number")
    return value


Name = Annotated[str, AfterValidator(_name)]


class HouseholdIn(BaseModel):
    display_name: Annotated[Name, AfterValidator(_household_name)]
    plus_one_allowance: Annotated[StrictInt, Field(ge=0, le=MAX_PLUS_ONES)]


def _conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


def _household(session: Session, household_id: int) -> Household:
    """The active household, locked until the transaction ends, or 404."""
    household = None
    if 1 <= household_id <= MAX_ID:
        household = session.exec(
            select(Household)
            .where(Household.id == household_id, col(Household.deleted_at).is_(None))
            .with_for_update()
        ).first()
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    return household


def _check_household_name_free(session: Session, name: str, household_id: int | None) -> None:
    key = clean_name(name)
    others = session.exec(
        select(Household.id, Household.display_name).where(col(Household.deleted_at).is_(None))
    )
    if any(id_ != household_id and clean_name(other) == key for id_, other in others):
        raise _conflict("Another household already has that name.")


def _added_plus_ones(session: Session, household_id: int) -> int:
    return session.exec(
        select(func.count(Guest.id)).where(
            Guest.household_id == household_id,
            col(Guest.added_by_household).is_(True),
            col(Guest.deleted_at).is_(None),
        )
    ).one()


class Created(BaseModel):
    id: int


@router.post("", status_code=status.HTTP_201_CREATED)
def add_household(body: HouseholdIn, _admin: CurrentAdmin, session: DbSession) -> Created:
    lock_imports(session)
    _check_household_name_free(session, body.display_name, None)
    household = Household(
        display_name=body.display_name,
        link_token=secrets.token_urlsafe(16),
        plus_one_allowance=body.plus_one_allowance,
    )
    session.add(household)
    session.commit()
    return Created(id=household.id)


@router.patch("/{household_id}", status_code=status.HTTP_204_NO_CONTENT)
def edit_household(
    household_id: int, body: HouseholdIn, _admin: CurrentAdmin, session: DbSession
) -> None:
    lock_imports(session)
    household = _household(session, household_id)
    # Only a changed name is checked, so duplicates that already exist can still be edited.
    if clean_name(body.display_name) != clean_name(household.display_name):
        _check_household_name_free(session, body.display_name, household.id)
    added = _added_plus_ones(session, household.id)
    if body.plus_one_allowance < added:
        raise _conflict(f"This household has already added {added}.")
    household.display_name = body.display_name
    household.plus_one_allowance = body.plus_one_allowance
    session.commit()
