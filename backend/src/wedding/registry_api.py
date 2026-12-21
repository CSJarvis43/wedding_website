"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime

from fastapi import APIRouter

from wedding.models.registry import RegistryClaim, RegistryItem

public_router = APIRouter(prefix="/api/registry", tags=["registry"])
household_router = APIRouter(prefix="/api/household/registry", tags=["household registry"])
admin_router = APIRouter(prefix="/api/admin/registry", tags=["admin registry"])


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


# Admin management (#77). Every admin response is built by `admin_items`, so the reveal-gated
# `claimers` list (#82) is added in this one place.


def admin_item(item: RegistryItem, claimed: int, admin_marks: list[RegistryClaim]) -> dict:
    """An item as admins see it: the real claimed count (never clamped) and the admin's marks."""
    return {
        **public_item(item, claimed),
        "claimed": claimed,
        "position": item.position,
        "over_claimed": claimed > item.quantity_desired,
        "admin_marks": [
            {"id": mark.id, "quantity": mark.quantity, "created_at": mark.created_at}
            for mark in admin_marks
        ],
    }
