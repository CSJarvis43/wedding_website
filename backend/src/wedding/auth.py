"""Admin authentication (D2, D17): password hashing and server-side sessions.

A session is a random token in an HTTP-only cookie. The database stores only its SHA-256, so a
leaked database can't be replayed as a login.
"""

import hashlib
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Cookie, Depends, HTTPException, status
from sqlmodel import Session, select

from wedding.audit import set_audit_actor
from wedding.db import get_session
from wedding.models import AdminSession, AdminUser

SESSION_COOKIE = "admin_session"
SESSION_LIFETIME = timedelta(days=14)

_hasher = PasswordHasher()  # argon2id with the library's recommended parameters
# Verified against when the email is unknown, so a response's timing doesn't reveal which
# emails belong to admins.
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def normalize_email(email: str) -> str:
    return email.strip().lower()


def authenticate(session: Session, email: str, password: str) -> AdminUser | None:
    """The admin with this email and password, or None. Takes as long either way."""
    admin = session.exec(select(AdminUser).where(AdminUser.email == normalize_email(email))).first()
    if admin is None:
        verify_password(_DUMMY_HASH, password)
        return None
    return admin if verify_password(admin.password_hash, password) else None


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(session: Session, admin: AdminUser) -> str:
    """Store a new session for `admin`, clearing its expired ones, and return the cookie token.

    Doesn't commit.
    """
    expired = session.exec(
        select(AdminSession).where(
            AdminSession.admin_user_id == admin.id, AdminSession.expires_at <= datetime.now(UTC)
        )
    )
    for old in expired:
        session.delete(old)
    token = secrets.token_urlsafe(32)
    session.add(
        AdminSession(
            id=hash_token(token),
            admin_user_id=admin.id,
            expires_at=datetime.now(UTC) + SESSION_LIFETIME,
        )
    )
    return token


def delete_session(session: Session, token: str) -> None:
    """End the session for this cookie token, if there is one. Doesn't commit."""
    stored = session.get(AdminSession, hash_token(token))
    if stored is not None:
        session.delete(stored)


def require_admin(
    session: Annotated[Session, Depends(get_session)],
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
) -> AdminUser:
    """FastAPI dependency: the logged-in admin, or 401.

    It also marks the request's database session with the admin as the audit actor, so every
    change an admin request makes is logged as `admin:<id>`.
    """
    admin = admin_for_token(session, token) if token else None
    if admin is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    set_audit_actor(session, f"admin:{admin.id}")
    return admin


def admin_for_token(session: Session, token: str) -> AdminUser | None:
    """The admin whose unexpired session matches this cookie token, or None."""
    return session.exec(
        select(AdminUser)
        .join(AdminSession)
        .where(AdminSession.id == hash_token(token), AdminSession.expires_at > datetime.now(UTC))
    ).first()


class LoginRateLimiter:
    """Counts failed logins per email and per client IP in fixed windows.

    In memory: right for a single web instance, and a restart clears it. Only failures count,
    and a success doesn't reset the IP's count.
    """

    WINDOW_SECONDS = 15 * 60
    MAX_FAILURES_PER_EMAIL = 5
    MAX_FAILURES_PER_IP = 20

    def __init__(self) -> None:
        self.clock = time.monotonic
        self._windows: dict[str, tuple[float, int]] = {}  # key -> (window start, failures)

    def reset(self) -> None:
        self._windows.clear()

    def is_blocked(self, email: str, ip: str) -> bool:
        return (
            self._failures(f"email:{email}") >= self.MAX_FAILURES_PER_EMAIL
            or self._failures(f"ip:{ip}") >= self.MAX_FAILURES_PER_IP
        )

    def record_failure(self, email: str, ip: str) -> None:
        for key in (f"email:{email}", f"ip:{ip}"):
            start, _ = self._windows.get(key, (self.clock(), 0))
            self._windows[key] = (start, self._failures(key) + 1)

    def _failures(self, key: str) -> int:
        start, failures = self._windows.get(key, (0.0, 0))
        if self.clock() - start >= self.WINDOW_SECONDS:
            self._windows.pop(key, None)
            return 0
        return failures


login_limiter = LoginRateLimiter()
