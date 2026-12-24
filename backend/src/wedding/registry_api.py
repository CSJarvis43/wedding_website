"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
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
from wedding.auth import SESSION_COOKIE, admin_for_token, require_admin
from wedding.db import get_session
from wedding.guest_auth import (
    ShownHouseholdId,
    check_shown_household,
    not_recognized,
    require_household,
)
from wedding.models import AdminUser, Household, RegistryClaim, RegistryItem
from wedding.settings import get_settings
from wedding.visibility import is_household_visible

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


# Household claims. Ids and quantities fit a Postgres integer, so an absurd number is a 422 and
# not a database error.
Int4 = Annotated[StrictInt, Field(ge=1, le=2_147_483_647)]


class ClaimIn(BaseModel):
    item_id: Int4
    quantity: Int4
    household_id: ShownHouseholdId


def admin_present(session: Session, request: Request) -> bool:
    """Whether this browser also holds a valid admin session (R14 safeguard 1).

    An expired, unknown or malformed cookie counts as absent. It deliberately doesn't mark the
    session's audit actor, so the household stays the actor for what it does.
    """
    token = request.cookies.get(SESSION_COOKIE)
    return bool(token) and admin_for_token(session, token) is not None


def _refuse_if_admin(session: Session, request: Request) -> None:
    if admin_present(session, request):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "You're signed in to the admin dashboard. Use Mark covered there instead.",
        )


def claim_out(claim: RegistryClaim) -> dict:
    """A claim as its own household sees it. Never includes the household id."""
    return {
        "id": claim.id,
        "item_id": claim.item_id,
        "quantity": claim.quantity,
        "created_at": claim.created_at,
    }


@household_router.get("/claims")
def list_my_claims(
    request: Request,
    household: Annotated[Household, Depends(require_household)],
    session: Annotated[Session, Depends(get_session)],
) -> dict:
    """The signed-in household's own claims, oldest first.

    An admin browser gets none, so the couple can't see who claimed what by accident.
    """
    if admin_present(session, request):
        return {"claims": [], "hidden_for_admin": True}
    rows = session.exec(
        select(RegistryClaim, RegistryItem.name, RegistryItem.deleted_at)
        .join(RegistryItem, col(RegistryItem.id) == col(RegistryClaim.item_id))
        .where(RegistryClaim.household_id == household.id)
        .order_by(col(RegistryClaim.id))
    ).all()
    # A removed gift isn't on the public list, so its claim says what it was for.
    claims = [
        claim_out(claim) | ({"removed_item_name": name} if deleted_at else {})
        for claim, name, deleted_at in rows
    ]
    return {"claims": claims, "hidden_for_admin": False}


@household_router.post("/claims", status_code=status.HTTP_201_CREATED)
def make_claim(
    body: ClaimIn,
    request: Request,
    household: Annotated[Household, Depends(require_household)],
    session: Annotated[Session, Depends(get_session)],
) -> dict:
    """Claim units of an item for the signed-in household.

    The response is built before the commit, because `registry.claim` holds the item's row lock
    until then and a commit expires the objects.
    """
    _refuse_if_admin(session, request)
    check_shown_household(household, body.household_id)
    try:
        made = registry.claim(session, body.item_id, household.id, body.quantity)
    except registry.ItemNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found") from None
    except registry.NotEnoughLeft as short:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Only {short.remaining} left") from None
    # Asked again: the claim may have waited for the item's lock while the household was hidden.
    if not is_household_visible(session, household.id):
        raise not_recognized()
    session.refresh(made)
    item = session.get(RegistryItem, body.item_id)
    result = {
        "claim": claim_out(made),
        "item": public_item(item, registry.totals(session, [item.id])[item.id]),
    }
    session.commit()
    return result


@household_router.delete("/claims/{claim_id}", status_code=status.HTTP_204_NO_CONTENT)
def undo_claim(
    claim_id: Annotated[int, Path(ge=1, le=2_147_483_647)],
    # The household the page shows. A query string is text, so not the strict ShownHouseholdId.
    household_id: Annotated[int, Query(ge=1, le=2_147_483_647)],
    request: Request,
    household: Annotated[Household, Depends(require_household)],
    session: Annotated[Session, Depends(get_session)],
) -> Response:
    """Undo one of the household's own claims.

    Someone else's claim and an admin's mark are both a 404, the same as a missing id, so the
    answer never reveals that another household claimed something. No item lock is needed: undoing
    only frees units, and the next claim sums them again under its own lock.
    """
    _refuse_if_admin(session, request)
    check_shown_household(household, household_id)
    found = session.exec(
        select(RegistryClaim).where(
            RegistryClaim.id == claim_id, RegistryClaim.household_id == household.id
        )
    ).one_or_none()
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Claim not found")
    session.delete(found)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Admin management (#77). Every admin response is built by `admin_items`, the one place that
# decides whether `claimers` is in it (#82).


def admin_item(
    item: RegistryItem,
    claimed: int,
    admin_marks: list[RegistryClaim],
    claimers: list[dict] | None = None,
) -> dict:
    """An item as admins see it: the real claimed count (never clamped) and the admin's marks.

    `claimers` is None before the reveal, which leaves the key out altogether.
    """
    shown = {
        **public_item(item, claimed),
        "claimed": claimed,
        "position": item.position,
        "over_claimed": claimed > item.quantity_desired,
        "admin_marks": [
            {"id": mark.id, "quantity": mark.quantity, "created_at": mark.created_at}
            for mark in admin_marks
        ],
    }
    if claimers is not None:
        shown["claimers"] = claimers
    return shown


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


class MarkIn(BaseModel):
    quantity: Int4


class Order(BaseModel):
    ids: list[StrictInt] = Field(max_length=1000)


CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]
Now = Annotated[datetime, Depends(get_now)]


def claimers_by_item(session: Session, item_ids: list[int]) -> dict[int, list[dict]]:
    """Who claimed each item, oldest first. Only call this once claims are revealed.

    Removed households are included: their claims still count towards the total.
    """
    claimers: dict[int, list[dict]] = {item_id: [] for item_id in item_ids}
    if item_ids:
        for claim, display_name in session.exec(
            select(RegistryClaim, Household.display_name)
            .join(Household, col(Household.id) == col(RegistryClaim.household_id))
            .where(col(RegistryClaim.item_id).in_(item_ids))
            .order_by(col(RegistryClaim.id))
        ):
            claimers[claim.item_id].append(
                {
                    "claim_id": claim.id,
                    "household_id": claim.household_id,
                    "display_name": display_name,
                    "quantity": claim.quantity,
                    "created_at": claim.created_at,
                }
            )
    return claimers


def admin_items(session: Session, items: list[RegistryItem], now: datetime) -> list[dict]:
    """Every admin response is built here, with one query of each kind for all the items.

    Before the reveal the claimers aren't queried, so no household name is even loaded.
    """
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
    revealed = registry.claims_revealed(now, get_settings().registry_reveal_at)
    claimers = claimers_by_item(session, ids) if revealed else {}
    return [
        admin_item(item, claimed[item.id], marks[item.id], claimers.get(item.id)) for item in items
    ]


def active_items(session: Session) -> list[RegistryItem]:
    return list(
        session.exec(
            select(RegistryItem)
            .where(col(RegistryItem.deleted_at).is_(None))
            .order_by(col(RegistryItem.position), col(RegistryItem.id))
        )
    )


def removed_claimed_items(session: Session) -> list[RegistryItem]:
    """Removed gifts that a household claimed. Their claims still stand, so the couple needs
    to see them to know who gave what."""
    claimed = select(RegistryClaim.item_id).where(col(RegistryClaim.household_id).is_not(None))
    return list(
        session.exec(
            select(RegistryItem)
            .where(col(RegistryItem.deleted_at).is_not(None))
            .where(col(RegistryItem.id).in_(claimed))
            .order_by(col(RegistryItem.name), col(RegistryItem.id))
        )
    )


@admin_router.get("/items")
def admin_list_items(_admin: CurrentAdmin, session: DbSession, now: Now) -> dict:
    reveal_at = get_settings().registry_reveal_at
    return {
        "revealed": registry.claims_revealed(now, reveal_at),
        "reveal_at": reveal_at,
        "items": admin_items(session, active_items(session), now),
        "removed": admin_items(session, removed_claimed_items(session), now),
    }


@admin_router.post("/items", status_code=status.HTTP_201_CREATED)
def create_item(body: ItemCreate, _admin: CurrentAdmin, session: DbSession, now: Now) -> dict:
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
    return admin_items(session, [item], now)[0]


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
def edit_item(
    item_id: int, body: ItemPatch, _admin: CurrentAdmin, session: DbSession, now: Now
) -> dict:
    item = active_item(session, item_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(item, "quantity_desired" if field == "desired" else field, value)
    session.commit()
    return admin_items(session, [item], now)[0]


@admin_router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_item(item_id: int, _admin: CurrentAdmin, session: DbSession) -> None:
    """Soft delete: the claims stay, and the audit log records the change (D15)."""
    active_item(session, item_id).deleted_at = datetime.now(UTC)
    session.commit()


@admin_router.post("/items/{item_id}/marks", status_code=status.HTTP_201_CREATED)
def mark_covered(
    item_id: int, body: MarkIn, _admin: CurrentAdmin, session: DbSession, now: Now
) -> dict:
    """Mark units of an item as covered: a claim with no household.

    It goes through `registry.claim`, so the item's row lock stops a mark and a guest's claim
    both taking the last unit. As for a guest's claim, the response is built before the commit.
    """
    try:
        if not 1 <= item_id <= MAX_INT:  # no row has another id
            raise registry.ItemNotFound
        registry.claim(session, item_id, None, body.quantity)
    except registry.ItemNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found") from None
    except registry.NotEnoughLeft as short:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Only {short.remaining} left") from None
    result = admin_items(session, [session.get(RegistryItem, item_id)], now)[0]
    session.commit()
    return result


@admin_router.delete("/marks/{claim_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_mark(
    claim_id: Annotated[int, Path(ge=1, le=MAX_INT)], _admin: CurrentAdmin, session: DbSession
) -> None:
    """Take back an admin's mark.

    A household's claim is a 404, the same as a missing id, so the answer never says that one
    exists.
    """
    mark = session.exec(
        select(RegistryClaim).where(
            RegistryClaim.id == claim_id, col(RegistryClaim.household_id).is_(None)
        )
    ).one_or_none()
    if mark is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Mark not found")
    session.delete(mark)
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
