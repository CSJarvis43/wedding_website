from datetime import datetime

from sqlalchemy import CheckConstraint, Text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, now_column


class AdminUser(SQLModel, table=True):
    """One of the two admin accounts."""

    __tablename__ = "admin_user"
    __table_args__ = (CheckConstraint("email = lower(email)", name="email_lowercase"),)

    id: int | None = Field(default=None, primary_key=True)
    # PII. Must be lowercase: the database rejects anything else, so login lookups can't miss.
    email: str = Field(sa_type=Text, unique=True)
    password_hash: str = Field(sa_type=Text)
    created_at: datetime | None = Field(default=None, sa_column=now_column())


class AdminSession(SQLModel, table=True):
    """A login. The id is the SHA-256 of the cookie token, so a leaked DB can't be replayed."""

    __tablename__ = "admin_session"

    id: str = Field(sa_type=Text, primary_key=True)
    admin_user_id: int = Field(foreign_key="admin_user.id", ondelete="CASCADE", index=True)
    created_at: datetime | None = Field(default=None, sa_column=now_column())
    expires_at: datetime = Field(sa_type=TIMESTAMPTZ)
