"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from wedding import registry
from wedding.db import get_session
from wedding.models.registry import RegistryItem

public_router = APIRouter(prefix="/api/registry", tags=["registry"])
household_router = APIRouter(prefix="/api/household/registry", tags=["household registry"])
admin_router = APIRouter(prefix="/api/admin/registry", tags=["admin registry"])

DbSession = Annotated[Session, Depends(get_session)]


def get_now() -> datetime:
    """The current time. A dependency, so tests can move the clock past the reveal."""
    return datetime.now(UTC)


def public_item(item: RegistryItem, claimed: int) -> dict:
    """An item as guests see it. `claimed` is clamped, so over-claiming never shows publicly."""
    return {
        "id": item.id,
        "name": item.name,
        "note": item.note,
        "price_cents": item.price_cents,
        "store_url": item.store_url,
        "image_url": item.image_url,
        "desired": item.quantity_desired,
        "claimed": min(claimed, item.quantity_desired),
    }


@public_router.get("/items")
def list_items(
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    """A page of active items in display order. Public: reads no cookie and no household."""
    # One extra row tells whether another page exists, without a count query.
    rows = session.exec(
        select(RegistryItem)
        .where(RegistryItem.deleted_at.is_(None))
        .order_by(RegistryItem.position, RegistryItem.id)
        .offset(offset)
        .limit(limit + 1)
    ).all()
    items = rows[:limit]
    claimed = registry.totals(session, [item.id for item in items])
    return {
        "items": [public_item(item, claimed[item.id]) for item in items],
        "next_offset": offset + limit if len(rows) > limit else None,
    }
