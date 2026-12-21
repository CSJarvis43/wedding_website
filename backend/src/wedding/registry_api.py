"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StrictInt,
    StringConstraints,
    field_validator,
)
from sqlalchemy import func
from sqlmodel import Session, col, select

from wedding import registry
from wedding.auth import require_admin
from wedding.db import get_session
from wedding.models import AdminUser
from wedding.models.registry import RegistryClaim, RegistryItem
from wedding.settings import get_settings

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


MAX_DESIRED = 1000  # a typo can't make a nine-digit gift count
MAX_INT = 2**31 - 1  # price and ids are 32-bit columns, so more would be a 500, not a 422/404


def _no_nul(value: str) -> str:
    if "\x00" in value:  # Postgres refuses NUL in text, which would be a 500
        raise ValueError("Must not contain a NUL character")
    return value


Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(_no_nul),
]
Note = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=1000), AfterValidator(_no_nul)
]
Url = Annotated[
    str,
    StringConstraints(strip_whitespace=True, pattern=r"^https?://\S+$", max_length=2000),
    AfterValidator(_no_nul),
]
Price = Annotated[StrictInt, Field(ge=0, le=MAX_INT)]
Desired = Annotated[StrictInt, Field(ge=1, le=MAX_DESIRED)]


class ItemCreate(BaseModel):
    name: Name
    note: Note | None = None
    price_cents: Price | None = None
    store_url: Url
    image_url: Url | None = None
    desired: Desired

    @field_validator("note")
    @classmethod
    def blank_note_is_none(cls, note: str | None) -> str | None:
        return note or None


class ItemPatch(BaseModel):
    """Only the fields sent change. Null clears `note`, `price_cents` and `image_url`, and is a
    422 for the rest: their defaults below are never applied, because only set fields are read."""

    name: Name = None  # type: ignore[assignment]
    note: Note | None = None
    price_cents: Price | None = None
    store_url: Url = None  # type: ignore[assignment]
    image_url: Url | None = None
    desired: Desired = None  # type: ignore[assignment]

    @field_validator("note")
    @classmethod
    def blank_note_is_none(cls, note: str | None) -> str | None:
        return note or None


class Order(BaseModel):
    ids: list[StrictInt] = Field(max_length=1000)


DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]
Now = Annotated[datetime, Depends(get_now)]


def admin_items(session: Session, items: list[RegistryItem]) -> list[dict]:
    """Every admin response is built here: one totals query and one marks query for all items."""
    ids = [item.id for item in items]
    claimed = registry.totals(session, ids)
    marks: dict[int, list[RegistryClaim]] = {item_id: [] for item_id in ids}
    if ids:
        for mark in session.exec(
            select(RegistryClaim)
            .where(col(RegistryClaim.item_id).in_(ids), col(RegistryClaim.household_id).is_(None))
            .order_by(col(RegistryClaim.id))
        ):
            marks[mark.item_id].append(mark)
    return [admin_item(item, claimed[item.id], marks[item.id]) for item in items]


def active_items(session: Session) -> list[RegistryItem]:
    return list(
        session.exec(
            select(RegistryItem)
            .where(col(RegistryItem.deleted_at).is_(None))
            .order_by(col(RegistryItem.position), col(RegistryItem.id))
        )
    )


@admin_router.get("/items")
def list_items(_admin: CurrentAdmin, session: DbSession, now: Now) -> dict:
    reveal_at = get_settings().registry_reveal_at
    return {
        "revealed": registry.claims_revealed(now, reveal_at),
        "reveal_at": reveal_at,
        "items": admin_items(session, active_items(session)),
    }


@admin_router.post("/items", status_code=status.HTTP_201_CREATED)
def create_item(body: ItemCreate, _admin: CurrentAdmin, session: DbSession) -> dict:
    last = session.exec(
        select(func.max(RegistryItem.position)).where(col(RegistryItem.deleted_at).is_(None))
    ).one()
    item = RegistryItem(
        name=body.name,
        note=body.note,
        price_cents=body.price_cents,
        store_url=body.store_url,
        image_url=body.image_url,
        quantity_desired=body.desired,
        position=0 if last is None else last + 1,
    )
    session.add(item)
    session.commit()
    return admin_items(session, [item])[0]


def active_item(session: Session, item_id: int) -> RegistryItem:
    """The item, locked for this request so edits wait for claims and each other, or a 404."""
    item = None
    if 1 <= item_id <= MAX_INT:  # no row has another id; Postgres would error on a bigger one
        item = session.exec(
            select(RegistryItem)
            .where(RegistryItem.id == item_id, col(RegistryItem.deleted_at).is_(None))
            .with_for_update()
            .execution_options(populate_existing=True)
        ).one_or_none()
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    return item


@admin_router.patch("/items/{item_id}")
def edit_item(item_id: int, body: ItemPatch, _admin: CurrentAdmin, session: DbSession) -> dict:
    item = active_item(session, item_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(item, "quantity_desired" if field == "desired" else field, value)
    session.commit()
    return admin_items(session, [item])[0]


@admin_router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_item(item_id: int, _admin: CurrentAdmin, session: DbSession) -> None:
    """Soft delete: the claims stay, and the audit log records the change (D15)."""
    active_item(session, item_id).deleted_at = datetime.now(UTC)
    session.commit()


@admin_router.put("/order", status_code=status.HTTP_204_NO_CONTENT)
def set_order(body: Order, _admin: CurrentAdmin, session: DbSession) -> None:
    try:
        registry.reorder(session, body.ids)
    except registry.BadOrder:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "The order must list every item exactly once."
        ) from None
    session.commit()
