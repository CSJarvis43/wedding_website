from datetime import datetime

from sqlalchemy import CHAR, CheckConstraint, Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, now_column
from wedding.models.us_states import US_STATE_CODES

_STATE_LIST = ", ".join(f"'{code}'" for code in US_STATE_CODES)

# 22+ URL-safe characters, which is what secrets.token_urlsafe(16) produces. The database CHECK
# and the code that reads a token from a request both use it.
LINK_TOKEN_PATTERN = r"^[A-Za-z0-9_-]{22,}$"
# A ZIP or ZIP+4. The database CHECK and the address form both use it.
ZIP_PATTERN = r"^[0-9]{5}(-[0-9]{4})?$"


class Household(SQLModel, table=True):
    """The unit that is invited: one invitation, one RSVP, one address, one personal link."""

    __tablename__ = "household"
    __table_args__ = (
        CheckConstraint(f"state IN ({_STATE_LIST})", name="state_valid"),
        CheckConstraint(f"zip ~ '{ZIP_PATTERN}'", name="zip_format"),
        CheckConstraint("plus_one_allowance >= 0", name="plus_one_allowance_nonneg"),
        # The only credential on a guest's personal link: 22+ URL-safe characters, which is
        # what secrets.token_urlsafe(16) produces. Rejects empty or guessable values.
        CheckConstraint(f"link_token ~ '{LINK_TOKEN_PATTERN}'", name="link_token_format"),
        # The address form requires every field but line 2, so a household holds a whole
        # address (with the time it was submitted) or none of it.
        CheckConstraint(
            "(address_submitted_at IS NULL AND address_line1 IS NULL AND address_line2 IS NULL"
            " AND city IS NULL AND state IS NULL AND zip IS NULL)"
            " OR (address_submitted_at IS NOT NULL AND address_line1 IS NOT NULL"
            " AND city IS NOT NULL AND state IS NOT NULL AND zip IS NOT NULL)",
            name="address_all_or_nothing",
        ),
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
    created_at: datetime | None = Field(default=None, sa_column=now_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
