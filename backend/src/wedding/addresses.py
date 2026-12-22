"""A US mailing address as a household sends it (the guest address form, and the admin's entry).

Validation here is what the database CHECK constraints backstop, so a bad address is a clear
422 and the constraints never fire.
"""

import re
import unicodedata
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, field_validator
from sqlmodel import Session, col, select

from wedding.models import Household
from wedding.models.household import ZIP_PATTERN
from wedding.models.us_states import US_STATE_CODES
from wedding.names import has_hidden_characters

MAX_LINE_LENGTH = 100
MAX_CITY_LENGTH = 60

_ZIP = re.compile(ZIP_PATTERN)


def _clean(value: Any) -> str:
    """The value trimmed and in NFC. Rejects anything that isn't text or hides characters.

    Tabs, newlines, NUL, zero-width and similar characters would end up on a mailing label, so
    a field that holds one is rejected rather than cleaned. A character allow-list would break
    "#4B", "O'Brien St" and accented city names, so there isn't one.
    """
    if not isinstance(value, str):
        raise ValueError("must be text")
    text = unicodedata.normalize("NFC", value.strip())
    if has_hidden_characters(text):
        raise ValueError("contains characters that aren't allowed")
    return text


def _limited(text: str, limit: int) -> str:
    # len() counts code points, and the browser's check counts the same way.
    if len(text) > limit:
        raise ValueError(f"must be at most {limit} characters")
    return text


class AddressIn(BaseModel):
    line1: str
    line2: str | None = None
    city: str
    state: str
    zip: str

    @field_validator("line1", mode="before")
    @classmethod
    def _line1(cls, value: Any) -> str:
        text = _limited(_clean(value), MAX_LINE_LENGTH)
        if not text:
            raise ValueError("is required")
        return text

    @field_validator("line2", mode="before")
    @classmethod
    def _line2(cls, value: Any) -> str | None:
        if value is None:
            return None
        return _limited(_clean(value), MAX_LINE_LENGTH) or None

    @field_validator("city", mode="before")
    @classmethod
    def _city(cls, value: Any) -> str:
        text = _limited(_clean(value), MAX_CITY_LENGTH)
        if not text:
            raise ValueError("is required")
        return text

    @field_validator("state", mode="before")
    @classmethod
    def _state(cls, value: Any) -> str:
        code = _clean(value).upper()
        if code not in US_STATE_CODES:
            raise ValueError("must be a US state, territory or military code")
        return code

    @field_validator("zip", mode="before")
    @classmethod
    def _zip(cls, value: Any) -> str:
        text = _clean(value)
        if not _ZIP.fullmatch(text):
            raise ValueError("must be a ZIP like 80513 or 80513-1234")
        return text


def lock_household(session: Session, household_id: int, *conditions: Any) -> Household | None:
    """The household, locked until the transaction ends and re-read, or None if it was removed.

    Lock it before `apply_address`: the UPDATE writes only the columns that differ from what was
    read, so a stale read could leave another save's line 2 (or any field) in this address.
    Waiting for the lock re-checks `conditions` against the row the other transaction left.
    """
    return session.exec(
        select(Household)
        .where(Household.id == household_id, col(Household.deleted_at).is_(None), *conditions)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()


def apply_address(household: Household, address: AddressIn) -> None:
    """Set the household's address and when it was submitted. Doesn't commit.

    Done on the ORM object, so the audit log (D15) records it. A blank line 2 clears the old one.
    """
    household.address_line1 = address.line1
    household.address_line2 = address.line2
    household.city = address.city
    household.state = address.state
    household.zip = address.zip
    household.address_submitted_at = datetime.now(UTC)
