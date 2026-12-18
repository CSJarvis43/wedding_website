"""The admin API, under /api/admin. Every endpoint but login requires an admin session."""

import hashlib
import logging
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlmodel import Session, col, func, select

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
    guest_count: int
    has_address: bool


@router.get("/households")
def list_households(_admin: CurrentAdmin, session: DbSession) -> list[HouseholdSummary]:
    """Every household not removed, by name, with its guest count (removed guests not counted)."""
    guest_count = func.count(Guest.id)
    rows = session.exec(
        select(Household.id, Household.display_name, guest_count, Household.address_line1)
        .outerjoin(Guest, (Guest.household_id == Household.id) & col(Guest.deleted_at).is_(None))
        .where(col(Household.deleted_at).is_(None))
        .group_by(Household.id)
        .order_by(Household.display_name, Household.id)
    )
    return [
        HouseholdSummary(
            id=id_, display_name=name, guest_count=count, has_address=line1 is not None
        )
        for id_, name, count, line1 in rows
    ]
