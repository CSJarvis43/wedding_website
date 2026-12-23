"""Admin edits to households and their guests (#102), under /api/admin/households.

Every change goes through ORM objects, so the audit log (D15) records it as `admin:<id>`.
Each write takes the import's advisory lock, so it can't race an import or another edit, and
the name checks below hold until it commits. Error messages never repeat what was submitted.
"""

import secrets
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import AfterValidator, BaseModel, Field, StrictBool, StrictInt
from sqlmodel import Session, col, func, select

from wedding.auth import require_admin
from wedding.contacts import ContactIn, apply_contact
from wedding.db import get_session
from wedding.guest_import import household_name_taken, lock_imports
from wedding.models import AdminUser, Guest, Household, RsvpResponse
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


def _nickname(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    if problem := name_problem(text):
        raise ValueError(problem)
    return text


class GuestIn(ContactIn):
    """A new guest as the admin form sends one. Email and phone are checked as imports check them.

    Every field but `maybe` is required, though the optional ones may be null.
    """

    first_name: Name
    last_name: Name
    nickname: Annotated[str | None, AfterValidator(_nickname)]
    email: str | None
    phone: str | None
    maybe: StrictBool = False


# An edit changes only the fields it sends (#113): a form opened before another change would
# otherwise write the old values back over it. The defaults are never validated or applied, so
# a name or allowance left out is kept, and one sent as null is a 422.


class HouseholdPatch(BaseModel):
    display_name: Annotated[Name, AfterValidator(_household_name)] = ""
    plus_one_allowance: Annotated[StrictInt, Field(ge=0, le=MAX_PLUS_ONES)] = 0


class GuestPatch(ContactIn):
    """Null clears a nickname, email or phone. They're checked as for a new guest."""

    first_name: Name = ""
    last_name: Name = ""
    nickname: Annotated[str | None, AfterValidator(_nickname)] = None
    maybe: StrictBool = False


def _conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


def _household(session: Session, household_id: int, *, removed: bool = False) -> Household:
    """The active (or removed) household, locked until the transaction ends, or 404."""
    household = None
    if 1 <= household_id <= MAX_ID:
        deleted = col(Household.deleted_at)
        household = session.exec(
            select(Household)
            .where(Household.id == household_id)
            .where(deleted.is_not(None) if removed else deleted.is_(None))
            .with_for_update()
        ).first()
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    return household


def _check_household_name_free(session: Session, name: str, household_id: int | None) -> None:
    if household_name_taken(session, name, household_id):
        raise _conflict("Another household already has that name.")


def _added_plus_ones(session: Session, household_id: int) -> int:
    return session.exec(
        select(func.count(Guest.id)).where(
            Guest.household_id == household_id,
            col(Guest.added_by_household).is_(True),
            col(Guest.deleted_at).is_(None),
        )
    ).one()


def _guest(
    session: Session, household: Household, guest_id: int, *, removed: bool = False
) -> Guest:
    """An active (or removed) guest of this household, locked, or 404."""
    guest = None
    if 1 <= guest_id <= MAX_ID:
        deleted = col(Guest.deleted_at)
        guest = session.exec(
            select(Guest)
            .where(Guest.id == guest_id, Guest.household_id == household.id)
            .where(deleted.is_not(None) if removed else deleted.is_(None))
            .with_for_update()
        ).first()
    if guest is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Guest not found")
    return guest


def _check_can_be_maybe(session: Session, guest: Guest) -> None:
    """A maybe is hidden from guests (D31), so not someone who is already taking part."""
    if guest.added_by_household:
        raise _conflict("The household added this guest, so they're invited.")
    answered = select(RsvpResponse.guest_id).where(RsvpResponse.guest_id == guest.id)
    if session.exec(answered).first() is not None:
        raise _conflict("This guest has already sent an RSVP.")


def _guest_key(first_name: str, last_name: str) -> tuple[str, str]:
    return clean_name(first_name), clean_name(last_name)


def _check_guest_name_free(
    session: Session, household: Household, first_name: str, last_name: str, guest_id: int | None
) -> None:
    key = _guest_key(first_name, last_name)
    others = session.exec(
        select(Guest).where(Guest.household_id == household.id, col(Guest.deleted_at).is_(None))
    )
    if any(g.id != guest_id and _guest_key(g.first_name, g.last_name) == key for g in others):
        raise _conflict("Another guest in this household already has that name.")


def _apply_guest(guest: Guest, body: GuestIn) -> None:
    guest.first_name = body.first_name
    guest.last_name = body.last_name
    guest.nickname = body.nickname
    guest.maybe = body.maybe
    apply_contact(guest, body)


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


class RemovedHousehold(BaseModel):
    id: int
    display_name: str
    guest_count: int
    removed_at: datetime


class RemovedGuest(BaseModel):
    id: int
    household_id: int
    household_name: str
    first_name: str
    last_name: str
    removed_at: datetime


class Removed(BaseModel):
    households: list[RemovedHousehold]
    guests: list[RemovedGuest]


@router.get("/removed")
def list_removed(_admin: CurrentAdmin, session: DbSession) -> Removed:
    """Removed households, and removed guests of households that are still on the list."""
    households = session.exec(
        select(Household.id, Household.display_name, func.count(Guest.id), Household.deleted_at)
        .outerjoin(Guest, (Guest.household_id == Household.id) & col(Guest.deleted_at).is_(None))
        .where(col(Household.deleted_at).is_not(None))
        .group_by(Household.id)
        .order_by(col(Household.deleted_at).desc(), Household.id)
    )
    guests = session.exec(
        select(Guest, Household.display_name)
        .join(Household, col(Guest.household_id) == col(Household.id))
        .where(col(Guest.deleted_at).is_not(None), col(Household.deleted_at).is_(None))
        .order_by(col(Guest.deleted_at).desc(), col(Guest.id))
    )
    return Removed(
        households=[
            RemovedHousehold(id=id_, display_name=name, guest_count=count, removed_at=removed_at)
            for id_, name, count, removed_at in households
        ],
        guests=[
            RemovedGuest(
                id=g.id,
                household_id=g.household_id,
                household_name=name,
                first_name=g.first_name,
                last_name=g.last_name,
                removed_at=g.deleted_at,
            )
            for g, name in guests
        ],
    )


@router.patch("/{household_id}", status_code=status.HTTP_204_NO_CONTENT)
def edit_household(
    household_id: int, body: HouseholdPatch, _admin: CurrentAdmin, session: DbSession
) -> None:
    lock_imports(session)
    household = _household(session, household_id)
    changes = body.model_dump(exclude_unset=True)
    name = changes.get("display_name", household.display_name)
    # Only a changed name is checked, so duplicates that already exist can still be edited.
    if clean_name(name) != clean_name(household.display_name):
        _check_household_name_free(session, name, household.id)
    if "plus_one_allowance" in changes:
        added = _added_plus_ones(session, household.id)
        if changes["plus_one_allowance"] < added:
            raise _conflict(f"This household has already added {added}.")
    for field, value in changes.items():
        setattr(household, field, value)
    session.commit()


@router.post("/{household_id}/guests", status_code=status.HTTP_201_CREATED)
def add_guest(
    household_id: int, body: GuestIn, _admin: CurrentAdmin, session: DbSession
) -> Created:
    lock_imports(session)
    household = _household(session, household_id)
    _check_guest_name_free(session, household, body.first_name, body.last_name, None)
    guest = Guest(household_id=household.id, first_name="", last_name="")
    _apply_guest(guest, body)
    session.add(guest)
    session.commit()
    return Created(id=guest.id)


@router.patch("/{household_id}/guests/{guest_id}", status_code=status.HTTP_204_NO_CONTENT)
def edit_guest(
    household_id: int, guest_id: int, body: GuestPatch, _admin: CurrentAdmin, session: DbSession
) -> None:
    lock_imports(session)
    household = _household(session, household_id)
    guest = _guest(session, household, guest_id)
    changes = body.model_dump(exclude_unset=True)
    first = changes.get("first_name", guest.first_name)
    last = changes.get("last_name", guest.last_name)
    if _guest_key(first, last) != _guest_key(guest.first_name, guest.last_name):
        _check_guest_name_free(session, household, first, last, guest.id)
    if changes.get("maybe") and not guest.maybe:
        _check_can_be_maybe(session, guest)
    for field, value in changes.items():
        setattr(guest, field, value)
    session.commit()


# Removing is a soft delete (D10): the row stays, and can be restored. A removed household's
# gift claims are kept and still count.


@router.delete("/{household_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_household(household_id: int, _admin: CurrentAdmin, session: DbSession) -> None:
    lock_imports(session)
    _household(session, household_id).deleted_at = datetime.now(UTC)
    session.commit()


@router.delete("/{household_id}/guests/{guest_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_guest(
    household_id: int, guest_id: int, _admin: CurrentAdmin, session: DbSession
) -> None:
    lock_imports(session)
    household = _household(session, household_id)
    _guest(session, household, guest_id).deleted_at = datetime.now(UTC)
    session.commit()


@router.post("/{household_id}/restore", status_code=status.HTTP_204_NO_CONTENT)
def restore_household(household_id: int, _admin: CurrentAdmin, session: DbSession) -> None:
    lock_imports(session)
    household = _household(session, household_id, removed=True)
    _check_household_name_free(session, household.display_name, household.id)
    household.deleted_at = None
    session.commit()


@router.post("/{household_id}/guests/{guest_id}/restore", status_code=status.HTTP_204_NO_CONTENT)
def restore_guest(
    household_id: int, guest_id: int, _admin: CurrentAdmin, session: DbSession
) -> None:
    lock_imports(session)
    household = _household(session, household_id)
    guest = _guest(session, household, guest_id, removed=True)
    _check_guest_name_free(session, household, guest.first_name, guest.last_name, guest.id)
    if (
        guest.added_by_household
        and _added_plus_ones(session, household.id) >= household.plus_one_allowance
    ):
        raise _conflict("Raise this household's plus-one allowance first.")
    guest.deleted_at = None
    session.commit()
