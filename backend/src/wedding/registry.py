"""Registry rules: what's been claimed, and the one function that adds a claim.

Claims are rows, and what's claimed or left is always summed from them (research R5). A counter
column would drift and lose history.
"""

from datetime import datetime

from sqlalchemy import func
from sqlmodel import Session, select

from wedding.models import RegistryClaim, RegistryItem


class ItemNotFound(Exception):
    """The item doesn't exist, or has been removed."""


class NotEnoughLeft(Exception):
    """The claim is bigger than what's left of the item."""

    def __init__(self, remaining: int) -> None:
        super().__init__(f"Only {remaining} left")
        self.remaining = remaining


def totals(session: Session, item_ids: list[int]) -> dict[int, int]:
    """How many of each item are claimed. Items with no claims count 0."""
    if not item_ids:
        return {}
    rows = session.exec(
        select(RegistryClaim.item_id, func.sum(RegistryClaim.quantity))
        .where(RegistryClaim.item_id.in_(item_ids))
        .group_by(RegistryClaim.item_id)
    )
    claimed = {item_id: int(total) for item_id, total in rows}
    return {item_id: claimed.get(item_id, 0) for item_id in item_ids}


def claim(session: Session, item_id: int, household_id: int | None, quantity: int) -> RegistryClaim:
    """Claim `quantity` of an item for a household (None: an admin's "mark covered").

    Locks the item row, so claims on one item run one after another, then sums its claims in a
    separate query. A sum folded into the locking statement would read the snapshot from before
    the wait and let two guests over-claim. Flushes but doesn't commit, so the lock is held until
    the caller commits.

    `quantity` must be at least 1: the database refuses less, but callers validate it first.
    """
    item = session.exec(
        select(RegistryItem)
        .where(RegistryItem.id == item_id, RegistryItem.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if item is None:
        raise ItemNotFound
    claimed = totals(session, [item_id])[item_id]
    remaining = max(item.quantity_desired - claimed, 0)
    if quantity > remaining:
        raise NotEnoughLeft(remaining)
    made = RegistryClaim(item_id=item_id, household_id=household_id, quantity=quantity)
    session.add(made)
    session.flush()
    return made


def claims_revealed(now: datetime, reveal_at: datetime) -> bool:
    """Whether admins may see who claimed what. The one place that decides it."""
    return now >= reveal_at
