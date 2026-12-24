from datetime import datetime

from sqlalchemy import CheckConstraint, Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, now_column

# E.164: "+", a country code that doesn't start with 0, and 7 to 15 digits in all.
PHONE_PATTERN = r"^\+[1-9][0-9]{6,14}$"


class Guest(SQLModel, table=True):
    """A person in a household. Name lookup matches against guests."""

    __tablename__ = "guest"
    __table_args__ = (
        # wedding.contacts normalizes both before they get here, so these are a backstop.
        CheckConstraint("email = lower(email)", name="email_lowercase"),
        CheckConstraint("char_length(email) BETWEEN 3 AND 254", name="email_length"),
        CheckConstraint(f"phone ~ '{PHONE_PATTERN}'", name="phone_e164"),
    )

    id: int | None = Field(default=None, primary_key=True)
    household_id: int = Field(foreign_key="household.id", ondelete="CASCADE", index=True)
    # PII.
    first_name: str = Field(sa_type=Text)
    last_name: str = Field(sa_type=Text)
    nickname: str | None = Field(default=None, sa_type=Text)
    # PII, admins only (D23). Optional, per person, not unique: a couple often shares an address.
    email: str | None = Field(default=None, sa_type=Text)
    phone: str | None = Field(default=None, sa_type=Text)
    added_by_household: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )
    # Private: undecided, so hidden from guests until marked invited (wedding.visibility).
    maybe: bool = Field(default=False, sa_column_kwargs={"server_default": text("false")})
    dietary_notes: str | None = Field(default=None, sa_type=Text)
    created_at: datetime | None = Field(default=None, sa_column=now_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
