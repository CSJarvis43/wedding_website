"""Who guests may see (D31).

A maybe guest is undecided, so nothing guests can reach may show, count or accept changes for
one. Every guest-facing query takes its conditions from here rather than repeating them.
"""

from sqlalchemy import ColumnElement, and_
from sqlmodel import col

from wedding.models import Guest


def guest_visible() -> ColumnElement[bool]:
    """A guest who is on the list and invited."""
    return and_(col(Guest.deleted_at).is_(None), col(Guest.maybe).is_(False))
