"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field, StrictInt
from sqlmodel import Session, select

from wedding import registry
from wedding.auth import SESSION_COOKIE, admin_for_token
from wedding.db import get_session
from wedding.guest_auth import require_household
from wedding.models import Household, RegistryClaim, RegistryItem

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
    claims = session.exec(
        select(RegistryClaim)
        .where(RegistryClaim.household_id == household.id)
        .order_by(RegistryClaim.id)
    ).all()
    return {"claims": [claim_out(c) for c in claims], "hidden_for_admin": False}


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
    try:
        made = registry.claim(session, body.item_id, household.id, body.quantity)
    except registry.ItemNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found") from None
    except registry.NotEnoughLeft as short:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Only {short.remaining} left") from None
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
