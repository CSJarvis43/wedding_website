"""The admin API, under /api/admin. Every endpoint but login requires an admin session."""

from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlmodel import Session

from wedding.auth import (
    SESSION_COOKIE,
    SESSION_LIFETIME,
    authenticate,
    create_session,
    delete_session,
    require_admin,
)
from wedding.db import get_session
from wedding.models import AdminUser

router = APIRouter(prefix="/api/admin", tags=["admin"])

DbSession = Annotated[Session, Depends(get_session)]
CurrentAdmin = Annotated[AdminUser, Depends(require_admin)]


class LoginRequest(BaseModel):
    email: str
    password: str


@router.post("/login", status_code=status.HTTP_204_NO_CONTENT)
def login(body: LoginRequest, session: DbSession, response: Response) -> None:
    admin = authenticate(session, body.email, body.password)
    if admin is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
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
