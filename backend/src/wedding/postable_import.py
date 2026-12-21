"""The Postable address book import: fill in addresses and contacts for existing households.

The admin uploads Postable's export, reviews which household each row matches, and confirms.
Only the columns named below are ever read. Everything else in the export (birthdays, children,
pets, notes) never enters a row, a response, a log or the database. Error messages carry field
names, never submitted values.
"""

import re

from pydantic import BaseModel, Field, ValidationError

from wedding.addresses import AddressIn
from wedding.contacts import ContactIn
from wedding.models.us_states import US_STATE_NAMES

# A loose bound on request size; the real limits are AddressIn's and ContactIn's.
_LOOSE = 1000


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


class FieldError(BaseModel):
    field: str
    message: str


class SourceAddress(BaseModel):
    """The address cells of a Postable row, trimmed text."""

    line1: str = Field(default="", max_length=_LOOSE)
    line2: str = Field(default="", max_length=_LOOSE)
    city: str = Field(default="", max_length=_LOOSE)
    state: str = Field(default="", max_length=_LOOSE)
    zip: str = Field(default="", max_length=_LOOSE)
    country: str = Field(default="", max_length=_LOOSE)


class AddressFields(BaseModel):
    """An address as shown in the preview: cleaned text, valid or not."""

    line1: str
    line2: str
    city: str
    state: str
    zip: str


class AddressCheck(BaseModel):
    proposed: AddressFields | None
    address: AddressIn | None
    errors: list[FieldError]


_US_COUNTRIES = {"", "us", "usa", "unitedstates", "unitedstatesofamerica"}
_NOT_US = "Only US addresses can be imported"


def restore_zip(text: str) -> str:
    """Pad a short all-digit ZIP with leading zeros (Excel turns `02134` into `2134`).

    A digits-only value of 4 or fewer is never a valid ZIP, so it can't be anything else.
    """
    text = text.strip()
    if text.isascii() and text.isdigit() and len(text) <= 4:
        return text.zfill(5)
    return text


def _error_message(message: str) -> str:
    return message.removeprefix("Value error, ")


def check_address(raw: SourceAddress) -> AddressCheck:
    """Clean a Postable address and check it with `AddressIn`.

    A blank address gives no address and no errors. An invalid one still has `proposed`, so the
    preview can show what is wrong, and its errors name fields only, never values.
    """
    cells = AddressFields(
        line1=raw.line1.strip(),
        line2=raw.line2.strip(),
        city=raw.city.strip(),
        state=state_code(raw.state.strip()),
        zip=restore_zip(raw.zip),
    )
    if not any(cells.model_dump().values()):
        return AddressCheck(proposed=None, address=None, errors=[])

    errors: list[FieldError] = []
    country = "".join(ch for ch in raw.country.casefold() if ch.isalpha())
    if country not in _US_COUNTRIES:
        errors.append(FieldError(field="country", message=_NOT_US))
    address = None
    try:
        address = AddressIn(**cells.model_dump())
    except ValidationError as error:
        errors.extend(
            FieldError(field=str(e["loc"][0]), message=_error_message(e["msg"]))
            for e in error.errors()
        )
    return AddressCheck(proposed=cells, address=None if errors else address, errors=errors)


class ContactCheck(BaseModel):
    """A person's normalized email and phone (None when blank or invalid) and field errors.

    Each is judged on its own, so a bad phone doesn't drop a good email.
    """

    email: str | None
    phone: str | None
    errors: list[FieldError]


def check_contact(email: str, phone: str) -> ContactCheck:
    values: dict[str, str | None] = {"email": None, "phone": None}
    errors: list[FieldError] = []
    for name, cell in (("email", email), ("phone", phone)):
        try:
            values[name] = getattr(ContactIn(**{name: cell}), name)
        except ValidationError as error:
            errors.extend(
                FieldError(field=name, message=_error_message(e["msg"])) for e in error.errors()
            )
    return ContactCheck(email=values["email"], phone=values["phone"], errors=errors)
