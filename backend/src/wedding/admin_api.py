"""The admin API, under /api/admin. Every endpoint but login requires an admin session."""

import hashlib
import logging
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlmodel import Session, col, func, select

from wedding.addresses import AddressIn, apply_address, lock_household
from wedding.auth import (
    SESSION_COOKIE,
    SESSION_LIFETIME,
    PasswordCheckBusy,
    authenticate,
    create_session,
    delete_session,
    login_limiter,
    normalize_email,
    require_admin,
)
from wedding.db import get_session
from wedding.links import HOUSEHOLD_PAGES, household_link
from wedding.models import AdminUser, Guest, Household

router = APIRouter(prefix="/api/admin", tags=["admin"])
logger = logging.getLogger(__name__)


def _email_ref(email: str) -> str:
    # A short hash, so repeated attempts on one account can be spotted without logging the email.
    return hashlib.sha256(email.encode()).hexdigest()[:12]


DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]


class LoginRequest(BaseModel):
    # Bounded, and the email shaped like one (no control characters such as NUL), so oversized
    # or malformed input is a 422 before it reaches argon2, the database, or the rate limiter.
    email: str = Field(max_length=254, pattern=r"^\s*[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\s*$")
    password: str = Field(max_length=1024)


@router.post("/login", status_code=status.HTTP_204_NO_CONTENT)
def login(
    body: LoginRequest,
    request: Request,
    session: DbSession,
    response: Response,
    previous_token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
) -> None:
    email = normalize_email(body.email)
    ip = request.client.host if request.client else "unknown"
    # Take the failure slot before the slow password check, so parallel guesses all count.
    if not login_limiter.try_reserve(email, ip):
        logger.warning("admin login blocked email=%s ip=%s", _email_ref(email), ip)
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many failed attempts. Try again later."
        )
    try:
        admin = authenticate(session, email, body.password)
    except PasswordCheckBusy:
        login_limiter.refund(email, ip)  # the password was never checked
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "The server is busy. Try again shortly."
        ) from None
    if admin is None:
        logger.warning("admin login failed email=%s ip=%s", _email_ref(email), ip)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    login_limiter.refund(email, ip)
    if previous_token:
        delete_session(session, previous_token)  # don't leave the browser's old session live
    token = create_session(session, admin)
    session.commit()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(SESSION_LIFETIME.total_seconds()),
        path="/api",
        secure=True,
        httponly=True,
        samesite="strict",
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    session: DbSession,
    response: Response,
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
) -> None:
    # Safe to repeat: logging out without a session still succeeds.
    if token:
        delete_session(session, token)
        session.commit()
    response.delete_cookie(
        SESSION_COOKIE, path="/api", secure=True, httponly=True, samesite="strict"
    )


class Me(BaseModel):
    email: str


@router.get("/me")
def me(admin: CurrentAdmin) -> Me:
    return Me(email=admin.email)


class HouseholdSummary(BaseModel):
    id: int
    display_name: str
    guest_count: int  # invited guests
    maybe_count: int
    has_address: bool


@router.get("/households")
def list_households(_admin: CurrentAdmin, session: DbSession) -> list[HouseholdSummary]:
    """Every household not removed, by name, with its invited and maybe guests counted apart
    (removed guests not counted). One with maybes and no invited guest is hidden from guests."""
    invited = func.count(Guest.id).filter(col(Guest.maybe).is_(False))
    maybes = func.count(Guest.id).filter(col(Guest.maybe).is_(True))
    rows = session.exec(
        select(Household.id, Household.display_name, invited, maybes, Household.address_line1)
        .outerjoin(Guest, (Guest.household_id == Household.id) & col(Guest.deleted_at).is_(None))
        .where(col(Household.deleted_at).is_(None))
        .group_by(Household.id)
        .order_by(Household.display_name, Household.id)
    )
    return [
        HouseholdSummary(
            id=id_,
            display_name=name,
            guest_count=count,
            maybe_count=maybe_count,
            has_address=line1 is not None,
        )
        for id_, name, count, maybe_count, line1 in rows
    ]


MAX_ID = 2**31 - 1  # the household id column is a 32-bit integer


class GuestDetail(BaseModel):
    id: int
    first_name: str
    last_name: str
    nickname: str | None
    added_by_household: bool
    # Private: not invited yet, so hidden from guests (D31).
    maybe: bool
    # PII, for logged-in admins only (D23). Never in the household list or any guest response.
    email: str | None
    phone: str | None


class AddressDetail(BaseModel):
    line1: str
    line2: str | None
    city: str
    state: str
    zip: str


class HouseholdDetail(BaseModel):
    id: int
    display_name: str
    plus_one_allowance: int
    guests: list[GuestDetail]
    address: AddressDetail | None
    address_submitted_at: datetime | None
    # One entry per page in HOUSEHOLD_PAGES. These carry the household's secret token, so they
    # are only ever sent from this admin-only endpoint.
    links: dict[str, str]


def _active_household(session: Session, household_id: int, *, lock: bool = False) -> Household:
    """The household with this id that hasn't been removed, or a 404. `lock` it to change it."""
    if not 1 <= household_id <= MAX_ID:  # no row has one; Postgres would error on a bigger one
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    if lock:
        household = lock_household(session, household_id)
    else:
        household = session.exec(
            select(Household).where(
                Household.id == household_id, col(Household.deleted_at).is_(None)
            )
        ).first()
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    return household


@router.get("/households/{household_id}")
def get_household(household_id: int, _admin: CurrentAdmin, session: DbSession) -> HouseholdDetail:
    household = _active_household(session, household_id)
    guests = session.exec(
        select(Guest)
        .where(Guest.household_id == household.id, col(Guest.deleted_at).is_(None))
        .order_by(col(Guest.id))
    ).all()
    address = None
    if household.address_line1 is not None:
        # The all-or-nothing constraint means the other fields are set whenever line 1 is.
        address = AddressDetail(
            line1=household.address_line1,
            line2=household.address_line2,
            city=household.city or "",
            state=household.state or "",
            zip=household.zip or "",
        )
    return HouseholdDetail(
        id=household.id,
        display_name=household.display_name,
        plus_one_allowance=household.plus_one_allowance,
        guests=[
            GuestDetail(
                id=g.id,
                first_name=g.first_name,
                last_name=g.last_name,
                nickname=g.nickname,
                added_by_household=g.added_by_household,
                maybe=g.maybe,
                email=g.email,
                phone=g.phone,
            )
            for g in guests
        ],
        address=address,
        address_submitted_at=household.address_submitted_at,
        links={page: household_link(household.link_token, page) for page in HOUSEHOLD_PAGES},
    )


@router.put("/households/{household_id}/address", status_code=status.HTTP_204_NO_CONTENT)
def save_household_address(
    household_id: int, address: AddressIn, _admin: CurrentAdmin, session: DbSession
) -> None:
    """Save the household's mailing address, replacing any earlier one.

    The household is the path's, never the body's.
    """
    household = _active_household(session, household_id, lock=True)
    apply_address(household, address)
    session.add(household)
    session.commit()
