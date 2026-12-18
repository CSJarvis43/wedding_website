"""Admin authentication (D2, D17): password hashing and server-side sessions.

A session is a random token in an HTTP-only cookie. The database stores only its SHA-256, so a
leaked database can't be replayed as a login.
"""

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlmodel import Session, select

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
    """Store a new session for `admin` and return the cookie token. Doesn't commit."""
    token = secrets.token_urlsafe(32)
    session.add(
        AdminSession(
            id=hash_token(token),
            admin_user_id=admin.id,
            expires_at=datetime.now(UTC) + SESSION_LIFETIME,
        )
    )
    return token
