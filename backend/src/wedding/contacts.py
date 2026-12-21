"""A guest's email and phone as they are stored (D23), checked in one place.

Every writer (the Postable import, any admin entry) goes through here, so the database CHECK
constraints only backstop it. Error messages never contain the submitted value: they end up in a
422 body and in logs, and an email or phone is PII.
"""

import re
import unicodedata
from typing import Any

import phonenumbers
from pydantic import BaseModel, field_validator

from wedding.models import Guest
from wedding.names import has_hidden_characters

MAX_EMAIL_LENGTH = 254
DEFAULT_PHONE_REGION = "US"

# Deliberately loose, but strict enough to catch what a copied cell drags along. The local part is
# anything but whitespace, "@" and the RFC 5322 specials (<>()[]\,;:"), which in practice only
# appear as leftovers like "jane@example.com;" or "<jane@example.com>". The domain is two or more
# dot-separated labels of letters (any script) and digits, with hyphens inside but not at the ends.
_LABEL = r"[^\W_](?:[^\W_]|-)*(?<!-)"
_EMAIL = re.compile(rf"[^@\s<>()\[\]\\,;:\"]+@{_LABEL}(?:\.{_LABEL})+")


def _clean(value: Any) -> str:
    """The value trimmed and in NFC. Rejects anything that isn't text or hides characters."""
    if not isinstance(value, str):
        raise ValueError("must be text")
    text = unicodedata.normalize("NFC", value.strip())
    if has_hidden_characters(text):
        raise ValueError("contains characters that aren't allowed")
    return text


def normalize_email(value: Any) -> str | None:
    """The email trimmed, in NFC and lowercase, or None if blank. Raises ValueError if invalid.

    `.lower()` rather than `casefold()`, because it matches Postgres `lower()` in the CHECK.
    """
    if value is None:
        return None
    text = _clean(value).lower()
    if not text:
        return None
    # len() counts code points, as the database's char_length() does.
    if len(text) > MAX_EMAIL_LENGTH:
        raise ValueError(f"must be at most {MAX_EMAIL_LENGTH} characters")
    if not _EMAIL.fullmatch(text):
        raise ValueError("must be a valid email address")
    return text


def normalize_phone(value: Any) -> str | None:
    """The phone as E.164 (`+12025550100`), or None if blank. Raises ValueError if invalid.

    A number without a country code is read as a US number. An extension is rejected, because
    E.164 can't hold it and silently dropping it would lose information.
    """
    if value is None:
        return None
    text = _clean(value)
    if not text:
        return None
    try:
        number = phonenumbers.parse(text, DEFAULT_PHONE_REGION)
    except phonenumbers.NumberParseException:
        raise ValueError("must be a valid phone number") from None
    if number.extension or not phonenumbers.is_valid_number(number):
        raise ValueError("must be a valid phone number")
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


class ContactIn(BaseModel):
    """A guest's contact details as a writer sends them. Both are optional.

    Field-named errors, as `AddressIn` gives, so a spreadsheet row can say which cell is wrong.
    """

    email: str | None = None
    phone: str | None = None

    @field_validator("email", mode="before")
    @classmethod
    def _email(cls, value: Any) -> str | None:
        return normalize_email(value)

    @field_validator("phone", mode="before")
    @classmethod
    def _phone(cls, value: Any) -> str | None:
        return normalize_phone(value)


def apply_contact(guest: Guest, contact: ContactIn) -> None:
    """Set the guest's email and phone (None clears them). Doesn't commit.

    Done on the ORM object, so the audit log (D15) records it.
    """
    guest.email = contact.email
    guest.phone = contact.phone
