"""The guest API, under /api/household. A guest is a household, recognized by its link (D22)."""

import hashlib
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StringConstraints
from sqlmodel import Session

from wedding.addresses import AddressIn, apply_address, lock_household
from wedding.db import get_session
from wedding.guest_auth import (
    GUEST_COOKIE,
    ShownHouseholdId,
    check_shown_household,
    household_for_token,
    link_limiter,
    lookup_limiter,
    not_recognized,
    require_household,
    set_guest_cookie,
)
from wedding.lookup import match_households
from wedding.models import Household
from wedding.visibility import is_household_visible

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
    set_guest_cookie(response, household)


NAME_NOT_FOUND = "We couldn't find you. Please contact the couple."


# Typed names are PII, so a name outside these limits is a 422 that never repeats it (main.py).
TypedName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class LookupIn(BaseModel):
    first_name: TypedName
    last_name: TypedName
    household_id: int | None = None


@router.post("/lookup", response_model=None)
def lookup_name(body: LookupIn, request: Request, session: DbSession) -> Response:
    """Sign a household in by a guest's typed name, for guests without their personal link.

    One match signs in with the same cookie the link sets. Several matches return a list to
    choose from, and the choice is sent back as `household_id`, which must be one of the matches.
    Every attempt from an IP counts toward its limit, found or not. The typed names are never
    logged or echoed.
    """
    ip = request.client.host if request.client else "unknown"
    if not lookup_limiter.try_take(ip):
        logger.warning("guest lookup blocked ip=%s", ip)
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again later."
        )
    matches = match_households(session, body.first_name, body.last_name)
    if body.household_id is not None:
        matches = [h for h in matches if h.id == body.household_id]
    if not matches:
        logger.info("guest lookup no_match ip=%s", ip)
        raise HTTPException(status.HTTP_404_NOT_FOUND, NAME_NOT_FOUND)
    if len(matches) > 1:
        return JSONResponse(
            {"choices": [{"id": h.id, "display_name": h.display_name} for h in matches]}
        )
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    set_guest_cookie(response, matches[0])
    return response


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
    # Sent back with each write, so the server can tell the page is out of date.
    id: int
    display_name: str
    # Whether an address is on file, never the address itself: a guest is never shown it back (D8).
    has_address: bool


@router.get("/me")
def me(household: CurrentHousehold) -> HouseholdMe:
    return HouseholdMe(
        id=household.id,
        display_name=household.display_name,
        has_address=household.address_line1 is not None,
    )


class GuestAddressIn(AddressIn):
    household_id: ShownHouseholdId


@router.put("/address", status_code=status.HTTP_204_NO_CONTENT)
def save_address(address: GuestAddressIn, household: CurrentHousehold, session: DbSession) -> None:
    """Save the household's mailing address, replacing any earlier one.

    The household is the cookie's, never the body's: the body's id can only refuse the save.
    Nothing here returns an address.
    """
    check_shown_household(household, address.household_id)
    # The token too, so a link reset while this waits for the lock ends the save.
    locked = lock_household(session, household.id, Household.link_token == household.link_token)
    if locked is None or not is_household_visible(session, household.id):
        raise not_recognized()
    apply_address(locked, address)
    session.add(locked)
    session.commit()
