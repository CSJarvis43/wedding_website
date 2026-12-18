from datetime import datetime

from sqlalchemy import CHAR, CheckConstraint, Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, created_at_column
from wedding.models.us_states import US_STATE_CODES

_STATE_LIST = ", ".join(f"'{code}'" for code in US_STATE_CODES)


class Household(SQLModel, table=True):
    """The unit that is invited: one invitation, one RSVP, one address, one personal link."""

    __tablename__ = "household"
    __table_args__ = (
        CheckConstraint(f"state IN ({_STATE_LIST})", name="state_valid"),
        CheckConstraint("zip ~ '^[0-9]{5}(-[0-9]{4})?$'", name="zip_format"),
        CheckConstraint("plus_one_allowance >= 0", name="plus_one_allowance_nonneg"),
    )

    id: int | None = Field(default=None, primary_key=True)
    display_name: str = Field(sa_type=Text)
    link_token: str = Field(sa_type=Text, unique=True)
    # PII. Empty until the household submits the address form.
    address_line1: str | None = Field(default=None, sa_type=Text)
    address_line2: str | None = Field(default=None, sa_type=Text)
    city: str | None = Field(default=None, sa_type=Text)
    state: str | None = Field(default=None, sa_type=CHAR(2))
    zip: str | None = Field(default=None, sa_type=Text)
    address_submitted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
    plus_one_allowance: int = Field(default=0, sa_column_kwargs={"server_default": text("0")})
    rsvp_first_submitted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
    rsvp_updated_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
    created_at: datetime | None = Field(default=None, sa_column=created_at_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
