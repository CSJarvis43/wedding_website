"""The registry's routers: public list, household claims, and admin management.

The routes arrive with later issues. The routers are mounted now so they have one home.
"""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from wedding.db import get_session
from wedding.guest_auth import require_household
from wedding.models import Household, RegistryClaim

public_router = APIRouter(prefix="/api/registry", tags=["registry"])
household_router = APIRouter(prefix="/api/household/registry", tags=["household registry"])
admin_router = APIRouter(prefix="/api/admin/registry", tags=["admin registry"])


def get_now() -> datetime:
    """The current time. A dependency, so tests can move the clock past the reveal."""
    return datetime.now(UTC)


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
    household: Annotated[Household, Depends(require_household)],
    session: Annotated[Session, Depends(get_session)],
) -> dict:
    """The signed-in household's own claims, oldest first."""
    claims = session.exec(
        select(RegistryClaim)
        .where(RegistryClaim.household_id == household.id)
        .order_by(RegistryClaim.id)
    ).all()
    return {"claims": [claim_out(c) for c in claims], "hidden_for_admin": False}
