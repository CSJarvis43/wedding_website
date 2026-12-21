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
from wedding.spreadsheets import Row, parse_spreadsheet

# The only columns read from the export. Nothing else is requested, so nothing else is kept.
REQUIRED_COLUMNS = (
    "First Name",
    "Last Name",
    "Names Together",
    "Address1",
    "City",
    "State/Region",
    "Postal Code",
)
OPTIONAL_COLUMNS = (
    "Partner First Name",
    "Partner Last Name",
    "Address2",
    "Country",
    "Main Phone",
    "Email",
    "Partner/Spouse Email",
    "Partner/Spouse Phone Number",
)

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


class SourcePerson(BaseModel):
    first_name: str = Field(default="", max_length=_LOOSE)
    last_name: str = Field(default="", max_length=_LOOSE)
    email: str = Field(default="", max_length=_LOOSE)
    phone: str = Field(default="", max_length=_LOOSE)

    @property
    def present(self) -> bool:
        """A person is someone with both a first and a last name."""
        return bool(self.first_name and self.last_name)


class SourceRow(BaseModel):
    """One Postable row, reduced to the mapped columns. Field names are ours, not Postable's."""

    row: int
    names_together: str = Field(default="", max_length=_LOOSE)
    person1: SourcePerson = SourcePerson()
    person2: SourcePerson = SourcePerson()
    address: SourceAddress = SourceAddress()

    @property
    def people(self) -> list[tuple[int, SourcePerson]]:
        """The people present in the row, with their slot (1 or 2)."""
        return [(slot, p) for slot, p in ((1, self.person1), (2, self.person2)) if p.present]

    @property
    def has_identity(self) -> bool:
        """Whether there is anyone, or a Names Together, to match the row on."""
        return bool(self.people or self.names_together)


def _source_row(raw: Row) -> SourceRow:
    v = raw.values
    return SourceRow(
        row=raw.number,
        names_together=v["Names Together"],
        person1=SourcePerson(
            first_name=v["First Name"],
            last_name=v["Last Name"],
            email=v["Email"],
            phone=v["Main Phone"],
        ),
        person2=SourcePerson(
            first_name=v["Partner First Name"],
            last_name=v["Partner Last Name"],
            email=v["Partner/Spouse Email"],
            phone=v["Partner/Spouse Phone Number"],
        ),
        address=SourceAddress(
            line1=v["Address1"],
            line2=v["Address2"],
            city=v["City"],
            state=v["State/Region"],
            zip=v["Postal Code"],
            country=v["Country"],
        ),
    )


def parse_postable(file_format: str, data: bytes) -> list[SourceRow]:
    """Parse the export (`csv` or `xlsx`) in memory. Raises SpreadsheetError if unusable."""
    rows = parse_spreadsheet(
        f"upload.{file_format}", data, required=REQUIRED_COLUMNS, optional=OPTIONAL_COLUMNS
    )
    return [_source_row(r) for r in rows]
