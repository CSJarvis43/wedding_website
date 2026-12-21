"""A guest's email and phone as they are stored (D23), checked in one place.

Every writer (the Postable import, any admin entry) goes through here, so the database CHECK
constraints only backstop it. Error messages never contain the submitted value: they end up in a
422 body and in logs, and an email or phone is PII.
"""

import re
import unicodedata
from typing import Any

from wedding.names import has_hidden_characters

MAX_EMAIL_LENGTH = 254

# One "@", a non-empty local part, and a domain with a dot and no spaces. Deliberately loose.
_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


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
    domain = text.rpartition("@")[2]
    if not _EMAIL.fullmatch(text) or any(not label for label in domain.split(".")):
        raise ValueError("must be a valid email address")
    return text
