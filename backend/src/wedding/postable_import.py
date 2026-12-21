"""The Postable address book import: fill in addresses and contacts for existing households.

The admin uploads Postable's export, reviews which household each row matches, and confirms.
Only the columns named below are ever read. Everything else in the export (birthdays, children,
pets, notes) never enters a row, a response, a log or the database. Error messages carry field
names, never submitted values.
"""

import re

from wedding.models.us_states import US_STATE_NAMES


def _state_key(text: str) -> str:
    text = text.casefold().replace("&", " and ").replace(".", "").replace(",", " ")
    return " ".join(text.split())


_STATES_BY_NAME = {_state_key(name): code for name, code in US_STATE_NAMES.items()}


def state_code(text: str) -> str:
    """A state's postal code from its code or name. Anything unknown comes back unchanged,
    so `AddressIn` rejects it with its own message."""
    key = _state_key(text)
    if re.fullmatch(r"[a-z]{2}", key):
        return text.strip().upper()
    return _STATES_BY_NAME.get(key, text)
