"""The guest API, under /api/household. A guest is a household, recognized by its link (D22)."""

import hashlib
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlmodel import Session

from wedding.addresses import AddressIn, apply_address
from wedding.db import get_session
from wedding.guest_auth import (
    COOKIE_LIFETIME,
    GUEST_COOKIE,
    household_for_token,
    link_limiter,
    require_household,
)
from wedding.models import Household

router = APIRouter(prefix="/api/household", tags=["household"])
logger = logging.getLogger(__name__)

DbSession = Annotated[Session, Depends(get_session)]


def _token_ref(token: str) -> str:
    # A short hash, so repeated attempts can be spotted without logging the credential.
    return hashlib.sha256(token.encode()).hexdigest()[:12]


class OpenLink(BaseModel):
    # No length cap here: an over-long token must get the same 404 as any other bad one, not a
    # 422 that tells a guesser which values are even looked up.
    token: str


@router.post("/session", status_code=status.HTTP_204_NO_CONTENT)
def open_link(body: OpenLink, request: Request, session: DbSession, response: Response) -> None:
    """Sign a household in from its personal link by storing the link token in a cookie."""
    ip = request.client.host if request.client else "unknown"
    if link_limiter.is_blocked(ip):
        logger.warning("guest link blocked ip=%s", ip)
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again later."
        )
    household = household_for_token(session, body.token)
    if household is None:
        link_limiter.record_failure(ip)
        logger.warning("guest link failed token=%s ip=%s", _token_ref(body.token), ip)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Link not found")
    response.set_cookie(
        GUEST_COOKIE,
        household.link_token,
        max_age=int(COOKIE_LIFETIME.total_seconds()),
        path="/api",
        secure=True,
        httponly=True,
        samesite="strict",
    )


@router.post("/signout", status_code=status.HTTP_204_NO_CONTENT)
def signout(response: Response) -> None:
    """Forget this browser's household. Local to this browser; it doesn't reset the household's
    link (#66 does), so the link still works on other devices.

    No household is required: signing out with no cookie is still a 204. Nothing is logged.
    """
    # The same attributes open_link set the cookie with, so the deletion mirrors it. The browser
    # matches on name and path, so the path must be /api.
    response.delete_cookie(GUEST_COOKIE, path="/api", secure=True, httponly=True, samesite="strict")


CurrentHousehold = Annotated[Household, Depends(require_household)]


class HouseholdMe(BaseModel):
    display_name: str
    # Whether an address is on file, never the address itself: a guest is never shown it back (D8).
    has_address: bool


@router.get("/me")
def me(household: CurrentHousehold) -> HouseholdMe:
    return HouseholdMe(
        display_name=household.display_name, has_address=household.address_line1 is not None
    )


@router.put("/address", status_code=status.HTTP_204_NO_CONTENT)
def save_address(address: AddressIn, household: CurrentHousehold, session: DbSession) -> None:
    """Save the household's mailing address, replacing any earlier one.

    The household is the cookie's, never the body's. Nothing here returns an address.
    """
    apply_address(household, address)
    session.add(household)
    session.commit()
