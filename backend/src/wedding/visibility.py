"""Who guests may see (D31).

A maybe guest is undecided, so nothing guests can reach may show, count or accept changes for
one. Every guest-facing query takes its conditions from here rather than repeating them.
"""

from sqlalchemy import ColumnElement, and_, exists, or_
from sqlmodel import Session, col, select

from wedding.models import Guest, Household


def guest_visible() -> ColumnElement[bool]:
    """A guest who is on the list and invited."""
    return and_(col(Guest.deleted_at).is_(None), col(Guest.maybe).is_(False))


def household_visible() -> ColumnElement[bool]:
    """A household that is on the list and not waiting on its maybes.

    It's hidden when it has a maybe guest and no visible one. One with no guests at all isn't.
    """
    theirs = col(Guest.household_id) == col(Household.id)
    has_invited = exists().where(theirs, guest_visible())
    has_maybe = exists().where(theirs, col(Guest.deleted_at).is_(None), col(Guest.maybe).is_(True))
    return and_(col(Household.deleted_at).is_(None), or_(has_invited, ~has_maybe))


def is_household_visible(session: Session, household_id: int) -> bool:
    """Ask again after taking a household's lock: its guests may have changed while waiting."""
    found = select(Household.id).where(Household.id == household_id, household_visible())
    return session.exec(found).first() is not None
