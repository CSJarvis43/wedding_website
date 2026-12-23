"""The Postable address book import: fill in addresses and contacts for existing households.

The admin uploads Postable's export, reviews which household each row matches, and confirms.
Only the columns named below are ever read. Everything else in the export (birthdays, children,
pets, notes) never enters a row, a response, a log or the database. Error messages carry field
names, never submitted values.
"""

import re
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, Field, ValidationError
from sqlmodel import Session, col, select

from wedding.addresses import AddressIn, apply_address
from wedding.contacts import ContactIn, apply_contact
from wedding.guest_import import household_name_taken, lock_imports
from wedding.models import Guest, Household
from wedding.models.us_states import US_STATE_NAMES
from wedding.names import clean_name, has_hidden_characters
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

# Ids are 32-bit integers in the database. A bigger one is a bad request, not a missing row.
_ID = Field(ge=1, le=2**31 - 1)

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
        return key.upper()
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
_NOT_US = "must be the United States"


# Where ZIP codes start with two zeros, so Excel leaves three digits.
_DOUBLE_ZERO_STATES = {"PR", "VI"}


def restore_zip(text: str, state: str) -> str:
    """Restore the leading zeros Excel drops (`02134` becomes `2134`).

    Four digits lost one zero. Three lost two, which only happens in Puerto Rico and the
    Virgin Islands. Anything shorter is a typo, left for `AddressIn` to refuse.
    """
    text = text.strip()
    shortest = 3 if state in _DOUBLE_ZERO_STATES else 4
    if text.isascii() and text.isdigit() and shortest <= len(text) <= 4:
        return text.zfill(5)
    return text


def _error_message(message: str) -> str:
    return message.removeprefix("Value error, ")


def check_address(raw: SourceAddress) -> AddressCheck:
    """Clean a Postable address and check it with `AddressIn`.

    A blank address gives no address and no errors. An invalid one still has `proposed`, so the
    preview can show what is wrong, and its errors name fields only, never values.
    """
    state = state_code(raw.state.strip())
    cells = AddressFields(
        line1=raw.line1.strip(),
        line2=raw.line2.strip(),
        city=raw.city.strip(),
        state=state,
        zip=restore_zip(raw.zip, state),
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
    # Names of columns whose cell was over the limit. The cell is blanked, so it is never
    # held, shown or logged; the preview marks the value as dropped.
    too_long: list[str] = Field(default_factory=list, max_length=20)

    @property
    def people(self) -> list[tuple[int, SourcePerson]]:
        """The people present in the row, with their slot (1 or 2)."""
        return [(slot, p) for slot, p in ((1, self.person1), (2, self.person2)) if p.present]

    @property
    def has_identity(self) -> bool:
        """Whether there is anyone, or a Names Together, to match the row on."""
        return bool(self.people or self.names_together)


def _source_row(raw: Row) -> SourceRow:
    too_long: list[str] = []

    def v(column: str) -> str:
        """A cell, or blank when it is over the limit. The value is never kept or named."""
        cell = raw.values[column]
        if len(cell) > _LOOSE:
            too_long.append(column)
            return ""
        return cell

    return SourceRow(
        row=raw.number,
        names_together=v("Names Together"),
        person1=SourcePerson(
            first_name=v("First Name"),
            last_name=v("Last Name"),
            email=v("Email"),
            phone=v("Main Phone"),
        ),
        person2=SourcePerson(
            first_name=v("Partner First Name"),
            last_name=v("Partner Last Name"),
            email=v("Partner/Spouse Email"),
            phone=v("Partner/Spouse Phone Number"),
        ),
        address=SourceAddress(
            line1=v("Address1"),
            line2=v("Address2"),
            city=v("City"),
            state=v("State/Region"),
            zip=v("Postal Code"),
            country=v("Country"),
        ),
        too_long=too_long,
    )


def parse_postable(file_format: str, data: bytes) -> list[SourceRow]:
    """Parse the export (`csv` or `xlsx`) in memory. Raises SpreadsheetError if unusable."""
    rows = parse_spreadsheet(
        f"upload.{file_format}", data, required=REQUIRED_COLUMNS, optional=OPTIONAL_COLUMNS
    )
    return [_source_row(r) for r in rows]


# Matching (D10: in Python over the active rows)


class Candidate(BaseModel):
    id: int
    display_name: str


MatchKind = Literal[
    "full_name", "names_together", "last_name", "ambiguous", "conflict", "none", "chosen"
]


class Match(BaseModel):
    kind: MatchKind
    household_id: int | None = None
    candidates: list[Candidate] = []
    message: str | None = None


_HYPHENS = re.compile("[-\u2010-\u2015]")


def _last_keys(last_name: str) -> set[str]:
    """A last name cleaned, and each part of a hyphenated one: "Smith-Jones" is smithjones,
    smith and jones, so "Smith" finds it and it finds "Smith"."""
    keys = {clean_name(last_name), *(clean_name(part) for part in _HYPHENS.split(last_name))}
    return keys - {""}


def person_keys(first_name: str, last_name: str) -> set[str]:
    """Keys that a person and a guest share when their full names match."""
    first = clean_name(first_name)
    if not first:
        return set()
    return {first + last for last in _last_keys(last_name)}


def _household_key(name: str) -> str:
    """A display name cleaned for comparison, reading "&" and "+" as "and"."""
    return clean_name(name.replace("&", " and ").replace("+", " and "))


@dataclass
class _GuestEntry:
    id: int
    household_id: int
    first_name: str
    last_name: str
    email: str | None
    phone: str | None


@dataclass
class HouseholdIndex:
    """The active households and guests, loaded once and looked up by cleaned name."""

    households: dict[int, Household]
    guests: dict[int, list[_GuestEntry]] = field(default_factory=dict)  # by household
    _by_full: dict[str, list[_GuestEntry]] = field(default_factory=dict)
    _by_last: dict[str, list[_GuestEntry]] = field(default_factory=dict)
    _by_display: dict[str, list[int]] = field(default_factory=dict)

    @classmethod
    def load(cls, session: Session) -> "HouseholdIndex":
        households = session.exec(
            select(Household).where(col(Household.deleted_at).is_(None)).order_by(Household.id)
        ).all()
        index = cls(households={h.id: h for h in households})
        for household in households:
            index._by_display.setdefault(_household_key(household.display_name), []).append(
                household.id
            )
        guests = session.exec(
            select(Guest).where(col(Guest.deleted_at).is_(None)).order_by(Guest.id)
        ).all()
        for g in guests:
            if g.household_id not in index.households:
                continue
            entry = _GuestEntry(g.id, g.household_id, g.first_name, g.last_name, g.email, g.phone)
            index.guests.setdefault(g.household_id, []).append(entry)
            for key in person_keys(g.first_name, g.last_name):
                index._by_full.setdefault(key, []).append(entry)
            for key in _last_keys(g.last_name):
                index._by_last.setdefault(key, []).append(entry)
        return index

    def households_for_person(self, person: SourcePerson) -> set[int]:
        found = (
            e
            for k in person_keys(person.first_name, person.last_name)
            for e in self._by_full.get(k, ())
        )
        return {e.household_id for e in found}

    def households_for_last_name(self, person: SourcePerson) -> set[int]:
        found = (e for k in _last_keys(person.last_name) for e in self._by_last.get(k, ()))
        return {e.household_id for e in found}

    def households_for_display_name(self, name: str) -> list[int]:
        key = _household_key(name)
        return list(self._by_display.get(key, ())) if key else []

    def candidates(self, ids: set[int] | list[int]) -> list[Candidate]:
        return [Candidate(id=i, display_name=self.households[i].display_name) for i in sorted(ids)]


def _single_or_ambiguous(
    index: HouseholdIndex, ids: set[int], kind: MatchKind, what: str
) -> Match | None:
    if not ids:
        return None
    if len(ids) == 1:
        return Match(kind=kind, household_id=next(iter(ids)))
    return Match(
        kind="ambiguous",
        candidates=index.candidates(ids),
        message=f"{what} fits more than one household.",
    )


def match_row(index: HouseholdIndex, row: SourceRow) -> Match:
    """Suggest a household: by guest name, then Names Together, then last name.

    Stops at the first step that finds anything. Several households is never guessed at: it is
    `ambiguous` (one name fits several) or `conflict` (the two people fit different ones).
    """
    per_person = [index.households_for_person(p) for _, p in row.people]
    found = set().union(*per_person) if per_person else set()
    if len(found) > 1:
        if any(len(ids) > 1 for ids in per_person):
            return Match(
                kind="ambiguous",
                candidates=index.candidates(found),
                message="A guest name fits more than one household.",
            )
        return Match(
            kind="conflict",
            candidates=index.candidates(found),
            message="The two people match guests in different households.",
        )
    if found:
        return Match(kind="full_name", household_id=next(iter(found)))

    by_display = _single_or_ambiguous(
        index,
        set(index.households_for_display_name(row.names_together)),
        "names_together",
        "The name",
    )
    if by_display:
        return by_display

    last = (
        set().union(*(index.households_for_last_name(p) for _, p in row.people))
        if row.people
        else set()
    )
    by_last = _single_or_ambiguous(index, last, "last_name", "The last name")
    if by_last:
        return by_last
    return Match(kind="none")


# Planning a row against a household


class UnknownHousehold(LookupError):
    """The household doesn't exist or has been removed."""


class HouseholdRef(BaseModel):
    id: int
    display_name: str


class NameView(BaseModel):
    postable: str
    differs: bool
    # Why Names Together can't be used as the display name (messages only, never the value).
    # When non-empty it must not be offered: confirm refuses a ticked name that has errors.
    errors: list[str] = []


class AddressView(BaseModel):
    proposed: AddressFields | None
    existing: AddressFields | None
    same: bool
    errors: list[FieldError]


class ValueView(BaseModel):
    """An email or phone: what Postable has, what is on file, and whether they are the same."""

    proposed: str | None
    existing: str | None
    same: bool
    errors: list[FieldError]


class PersonView(BaseModel):
    slot: Literal[1, 2]
    first_name: str
    last_name: str
    guest_id: int | None
    note: str | None
    email: ValueView
    phone: ValueView


class RowPlan(BaseModel):
    """What the preview shows for one row. Only mapped fields, nothing else from the file."""

    row: int
    names_together: str
    source: SourceRow
    match: Match
    household: HouseholdRef | None
    display_name: NameView
    address: AddressView
    people: list[PersonView]
    flags: list[str]
    default_action: Literal["apply", "skip"]


NOT_FOUND_NOTE = "Not found in this household. Their email and phone won't be saved"
NO_GUEST_FLAG = "No guest name matched, so no email or phone will be saved"


def _stored_address(household: Household) -> AddressFields | None:
    if household.address_line1 is None:
        return None
    return AddressFields(
        line1=household.address_line1,
        line2=household.address_line2 or "",
        city=household.city or "",
        state=household.state or "",
        zip=household.zip or "",
    )


_ADDRESS_COLUMNS = {
    "Address1": "line1",
    "Address2": "line2",
    "City": "city",
    "State/Region": "state",
    "Postal Code": "zip",
    "Country": "country",
}
TOO_LONG = "is too long"


def _address_view(
    household: Household | None, raw: SourceAddress, too_long: list[str] = ()
) -> AddressView:
    check = check_address(raw)
    errors = [
        *check.errors,
        *(
            FieldError(field=_ADDRESS_COLUMNS[c], message=TOO_LONG)
            for c in too_long
            if c in _ADDRESS_COLUMNS
        ),
    ]
    existing = _stored_address(household) if household else None
    same = (
        not errors
        and check.address is not None
        and existing is not None
        and (check.proposed == existing)
    )
    return AddressView(proposed=check.proposed, existing=existing, same=same, errors=errors)


def _value_view(proposed: str | None, existing: str | None, errors: list[FieldError]) -> ValueView:
    return ValueView(
        proposed=proposed,
        existing=existing,
        same=proposed is not None and proposed == existing,
        errors=errors,
    )


_CONTACT_COLUMNS = {
    1: ("Email", "Main Phone"),
    2: ("Partner/Spouse Email", "Partner/Spouse Phone Number"),
}


def _match_guest(
    index: HouseholdIndex, household_id: int, person: SourcePerson, taken: set[int]
) -> _GuestEntry | None:
    keys = person_keys(person.first_name, person.last_name)
    found = [
        g
        for g in index.guests.get(household_id, ())
        if keys & person_keys(g.first_name, g.last_name)
    ]
    if len(found) == 1 and found[0].id not in taken:
        return found[0]
    return None


def plan_row(index: HouseholdIndex, row: SourceRow, household_id: int | None = None) -> RowPlan:
    """Plan one row against its suggested household, or against `household_id` when given.

    An invalid part is dropped, not the row: the address as a whole, and each person's email and
    phone on their own. Raises UnknownHousehold for a household that isn't there.
    """
    if household_id is None:
        match = match_row(index, row)
    elif household_id in index.households:
        match = Match(kind="chosen", household_id=household_id)
    else:
        raise UnknownHousehold(household_id)
    household = index.households[match.household_id] if match.household_id is not None else None

    address = _address_view(household, row.address, row.too_long)
    people: list[PersonView] = []
    taken: set[int] = set()
    dropped: list[str] = []
    importable = address.proposed is not None and not address.errors and not address.same
    if address.errors:
        dropped.append("address")
    flags: list[str] = []
    for slot, person in row.people:
        guest = _match_guest(index, household.id, person, taken) if household else None
        if guest:
            taken.add(guest.id)
        contact_in = check_contact(person.email, person.phone)
        has_contact = bool(person.email or person.phone)
        email_errors = [e for e in contact_in.errors if e.field == "email"]
        phone_errors = [e for e in contact_in.errors if e.field == "phone"]
        email_column, phone_column = _CONTACT_COLUMNS[slot]
        if email_column in row.too_long:
            email_errors.append(FieldError(field="email", message=TOO_LONG))
        if phone_column in row.too_long:
            phone_errors.append(FieldError(field="phone", message=TOO_LONG))
        email = _value_view(contact_in.email, guest.email if guest else None, email_errors)
        phone = _value_view(contact_in.phone, guest.phone if guest else None, phone_errors)
        dropped += [
            f"{name} for person {slot}"
            for name, v in (("email", email), ("phone", phone))
            if v.errors
        ]
        if guest and any(v.proposed and not v.same for v in (email, phone)):
            importable = True
        people.append(
            PersonView(
                slot=slot,
                first_name=person.first_name,
                last_name=person.last_name,
                guest_id=guest.id if guest else None,
                note=NOT_FOUND_NOTE if household and not guest and has_contact else None,
                email=email,
                phone=phone,
            )
        )
    for slot, person in ((1, row.person1), (2, row.person2)):
        if not person.present and (person.email or person.phone):
            flags.append(
                f"Person {slot} needs a first and last name to import their email and phone"
            )

    flags.extend(f"{column} is too long, so it was ignored" for column in row.too_long)
    if not row.has_identity:
        flags.append("No name in this row")
    if match.kind == "names_together" and any(p.email.proposed or p.phone.proposed for p in people):
        flags.append(NO_GUEST_FLAG)
    if dropped:
        flags.append("Some values won't be imported: " + ", ".join(dropped))
    if household is None:
        flags.append(match.message or "No household matched")
    if household and not importable:
        flags.append("Nothing to import")

    skip = household is None or match.kind == "last_name" or not importable
    return RowPlan(
        row=row.row,
        names_together=row.names_together,
        source=row,
        match=match,
        household=HouseholdRef(id=household.id, display_name=household.display_name)
        if household
        else None,
        display_name=NameView(
            postable=row.names_together,
            differs=bool(row.names_together)
            and household is not None
            and row.names_together.strip() != household.display_name,
            errors=_name_errors(row.names_together) if row.names_together.strip() else [],
        ),
        address=address,
        people=people,
        flags=flags,
        default_action="skip" if skip else "apply",
    )


class PostablePlan(BaseModel):
    rows: list[RowPlan]
    households_matched: int
    rows_flagged: int
    rows_total: int


def plan_postable(session: Session, rows: list[SourceRow]) -> PostablePlan:
    """Plan every row of a file, then flag rows that suggest the same household. Saves nothing."""
    index = HouseholdIndex.load(session)
    plans = [plan_row(index, row) for row in rows]

    by_household: dict[int, list[int]] = {}
    for plan in plans:
        if plan.household:
            by_household.setdefault(plan.household.id, []).append(plan.row)
    applying: set[int] = set()
    for plan in plans:
        if plan.household:
            rows_here = by_household[plan.household.id]
            plan.flags.extend(f"Same household as row {n}" for n in rows_here if n != plan.row)
            # Confirm refuses two rows for one household, so only the first row that would
            # apply does so by default.
            if plan.default_action == "apply":
                if plan.household.id in applying:
                    plan.default_action = "skip"
                applying.add(plan.household.id)

    return PostablePlan(
        rows=plans,
        households_matched=sum(p.household is not None for p in plans),
        rows_flagged=sum(bool(p.flags) for p in plans),
        rows_total=len(plans),
    )


# Confirming


class ConfirmPerson(BaseModel):
    guest_id: int = _ID
    email: str | None = Field(default=None, max_length=_LOOSE)
    phone: str | None = Field(default=None, max_length=_LOOSE)
    use_new_email: bool = False
    use_new_phone: bool = False
    # What was on file when the admin reviewed the row.
    seen_email: str | None = Field(default=None, max_length=_LOOSE)
    seen_phone: str | None = Field(default=None, max_length=_LOOSE)


class ConfirmRow(BaseModel):
    """What the admin reviewed for one row. Not the file: no names except Names Together, and
    only when "use Postable's name" is ticked."""

    row: int = Field(ge=0, le=2**31 - 1)
    household_id: int = _ID
    address: SourceAddress | None = None
    use_new_address: bool = False
    use_postable_name: bool = False
    names_together: str = Field(default="", max_length=_LOOSE)
    people: list[ConfirmPerson] = Field(default_factory=list, max_length=2)
    # What was on file when the admin reviewed the row. None is "no address".
    seen_address: AddressFields | None = None
    seen_name: str = Field(default="", max_length=_LOOSE)


class ApplyResult(BaseModel):
    addresses_saved: int
    names_changed: int
    contacts_saved: int
    rows_applied: int


class ImportRejected(ValueError):
    """Some sent value is invalid or stale. The message names rows and fields, never values."""


@dataclass
class _Checked:
    row: ConfirmRow
    address: AddressIn | None
    contacts: list[tuple[ConfirmPerson, ContactCheck]]


def _problem(row: int, text: str) -> str:
    return f"Row {row}: {text}"


def _check_row(row: ConfirmRow, problems: list[str]) -> _Checked:
    address = None
    if row.address is not None:
        check = check_address(row.address)
        address = check.address
        problems.extend(_problem(row.row, f"address {e.field} {e.message}") for e in check.errors)
    if row.use_postable_name:
        problems.extend(_problem(row.row, f"name {m}") for m in _name_errors(row.names_together))
    contacts = []
    for person in row.people:
        check = check_contact(person.email or "", person.phone or "")
        problems.extend(_problem(row.row, f"{e.field} {e.message}") for e in check.errors)
        contacts.append((person, check))
    return _Checked(row, address, contacts)


MAX_NAME_LENGTH = 200


def _name_errors(names_together: str) -> list[str]:
    name = names_together.strip()
    if not name:
        return ["is required"]
    if len(name) > MAX_NAME_LENGTH:
        return [f"must be at most {MAX_NAME_LENGTH} characters"]
    if has_hidden_characters(name):
        return ["contains characters that aren't allowed"]
    if not clean_name(name):
        return ["needs a letter or number"]
    return []


def _check_repeats(rows: list[ConfirmRow]) -> list[str]:
    """Rows for one household, and guests listed twice, are for the admin to sort out."""
    problems: list[str] = []
    first_for_household: dict[int, int] = {}
    seen_guests: set[int] = set()
    for row in rows:
        if row.household_id in first_for_household:
            problems.append(
                f"Rows {first_for_household[row.household_id]} and {row.row} "
                "are for the same household."
            )
        else:
            first_for_household[row.household_id] = row.row
        for person in row.people:
            if person.guest_id in seen_guests:
                problems.append(_problem(row.row, "guest is listed more than once."))
            seen_guests.add(person.guest_id)
    return problems


def _same_address(household: Household, address: AddressIn) -> bool:
    return (
        household.address_line1 == address.line1
        and household.address_line2 == address.line2
        and household.city == address.city
        and household.state == address.state
        and household.zip == address.zip
    )


def _keep_or_replace(stored: str | None, new: str | None, use_new: bool) -> str | None:
    """The new value fills a blank, and replaces a stored one only when picked. A blank new
    value never clears anything."""
    if new is None:
        return stored
    if stored is None or use_new:
        return new
    return stored


def _stale(row: ConfirmRow, household: Household, checked: _Checked, guests: dict) -> list[str]:
    """The fields this row would write whose stored value isn't the one the admin reviewed.

    Someone, perhaps the guest, saved a newer value since the preview. A value the row
    doesn't send, or one already stored, can't lose anything, so it isn't compared.
    """
    stale: list[str] = []
    name = row.names_together.strip()
    if row.use_postable_name and household.display_name not in (name, row.seen_name):
        stale.append("name")
    if (
        checked.address is not None
        and not _same_address(household, checked.address)
        and _stored_address(household) != row.seen_address
    ):
        stale.append("address")
    for person, contact in checked.contacts:
        guest = guests[person.guest_id]
        for field_name, new, stored, seen in (
            ("email", contact.email, guest.email, person.seen_email),
            ("phone", contact.phone, guest.phone, person.seen_phone),
        ):
            if new is not None and stored not in (new, seen):
                stale.append(field_name)
    return stale


def apply_postable(session: Session, rows: list[ConfirmRow]) -> ApplyResult:
    """Save the reviewed rows. Nothing is written until every row has passed its checks.

    Everything is judged again from scratch, as the preview did. Goes through the ORM so the
    audit log (D15) records each change with the admin as actor. Doesn't commit.
    """
    lock_imports(session)
    problems: list[str] = []
    checked = [_check_row(row, problems) for row in rows]
    problems.extend(_check_repeats(rows))
    if problems:
        raise ImportRejected(_join_problems(problems))

    households = {
        h.id: h
        for h in session.exec(
            select(Household)
            .where(col(Household.id).in_({r.household_id for r in rows}))
            .where(col(Household.deleted_at).is_(None))
            .with_for_update()
        )
    }
    guest_ids = {p.guest_id for r in rows for p in r.people}
    guests = {
        g.id: g
        for g in session.exec(
            select(Guest)
            .where(col(Guest.id).in_(guest_ids))
            .where(col(Guest.deleted_at).is_(None))
            .with_for_update()
        )
    }

    for row in rows:
        if row.household_id not in households:
            problems.append(_problem(row.row, "household wasn't found."))
            continue
        for person in row.people:
            guest = guests.get(person.guest_id)
            if guest is None:
                problems.append(_problem(row.row, "guest wasn't found."))
            elif guest.household_id != row.household_id:
                problems.append(_problem(row.row, "guest isn't in that household."))
    if problems:
        raise ImportRejected(_join_problems(problems))

    for item in checked:
        row = item.row
        problems.extend(
            _problem(row.row, f"{what} changed since the preview. Preview the file again.")
            for what in _stale(row, households[row.household_id], item, guests)
        )
    if problems:
        raise ImportRejected(_join_problems(problems))

    result = {"addresses_saved": 0, "names_changed": 0, "contacts_saved": 0, "rows_applied": 0}
    for item in checked:
        row = item.row
        household = households[row.household_id]
        changed = False
        # First, because the check queries the database, which flushes: done later, one row's
        # changes to its household would be audited as two.
        name = row.names_together.strip()
        if row.use_postable_name and name != household.display_name:
            renamed = clean_name(name) != clean_name(household.display_name)
            if renamed and household_name_taken(session, name, household.id):
                problems.append(_problem(row.row, "name is already used by another household."))
                continue
            household.display_name = name
            result["names_changed"] += 1
            changed = True
        if (
            item.address is not None
            and not _same_address(household, item.address)
            and (household.address_line1 is None or row.use_new_address)
        ):
            apply_address(household, item.address)
            result["addresses_saved"] += 1
            changed = True
        for person, contact in item.contacts:
            guest = guests[person.guest_id]
            email = _keep_or_replace(guest.email, contact.email, person.use_new_email)
            phone = _keep_or_replace(guest.phone, contact.phone, person.use_new_phone)
            if (email, phone) != (guest.email, guest.phone):
                apply_contact(guest, ContactIn(email=email, phone=phone))
                result["contacts_saved"] += 1
                changed = True
        result["rows_applied"] += changed
    if problems:  # nothing is committed, so the rows applied above are dropped too
        raise ImportRejected(_join_problems(problems))
    session.flush()
    return ApplyResult(**result)


def _join_problems(problems: list[str]) -> str:
    text = " ".join(problems[:5])
    if len(problems) > 5:
        text += f" And {len(problems) - 5} more."
    return f"Nothing was imported. {text}"
