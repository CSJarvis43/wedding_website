"""The Postable address book import: cleaning, parsing, matching, planning and applying."""

import csv
import io
import itertools
from datetime import UTC, datetime

import pytest
from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding.addresses import AddressIn, apply_address
from wedding.models import Guest, Household
from wedding.models.us_states import US_STATE_CODES, US_STATE_NAMES
from wedding.postable_import import (
    OPTIONAL_COLUMNS,
    REQUIRED_COLUMNS,
    HouseholdIndex,
    SourceAddress,
    SourcePerson,
    SourceRow,
    UnknownHousehold,
    check_address,
    check_contact,
    match_row,
    parse_postable,
    plan_postable,
    plan_row,
    state_code,
)
from wedding.spreadsheets import SpreadsheetError, parse_spreadsheet

# State names


@pytest.mark.parametrize(
    ("cell", "code"),
    [
        ("Colorado", "CO"),
        (" colorado ", "CO"),
        ("CO", "CO"),
        ("co", "CO"),
        ("District of Columbia", "DC"),
        ("Washington, D.C.", "DC"),
        ("U.S. Virgin Islands", "VI"),
        ("Virgin Islands", "VI"),
        ("Armed Forces Europe", "AE"),
        ("New  York", "NY"),
        ("North Carolina", "NC"),
        ("D.C.", "DC"),
        ("N.Y.", "NY"),
        (" d.c. ", "DC"),
    ],
)
def test_a_state_name_becomes_its_postal_code(cell, code):
    assert state_code(cell) == code


@pytest.mark.parametrize("cell", ["Narnia", "", "Washington State of Mind"])
def test_an_unknown_state_comes_back_unchanged(cell):
    assert state_code(cell) == cell


def test_the_state_names_cover_exactly_the_state_codes():
    assert set(US_STATE_NAMES.values()) == set(US_STATE_CODES)


# Addresses


def addr(**cells) -> SourceAddress:
    base = {
        "line1": "123 Example St",
        "line2": "",
        "city": "Springfield",
        "state": "CO",
        "zip": "80513",
        "country": "",
    }
    return SourceAddress(**{**base, **cells})


def fields(check) -> set[str]:
    return {e.field for e in check.errors}


@pytest.mark.parametrize(
    ("cell", "zip_code"),
    [("2134", "02134"), ("02134", "02134"), ("80513-1234", "80513-1234")],
)
def test_a_zip_that_lost_its_leading_zeros_is_restored(cell, zip_code):
    check = check_address(addr(zip=cell))

    assert check.errors == []
    assert check.address is not None
    assert check.address.zip == zip_code
    assert check.proposed.zip == zip_code


@pytest.mark.parametrize("state", ["PR", "Virgin Islands"])
def test_a_three_digit_zip_is_restored_where_zips_start_with_00(state):
    check = check_address(addr(state=state, zip="601"))

    assert check.errors == []
    assert check.proposed.zip == "00601"


@pytest.mark.parametrize("cell", ["ABCDE", "123456", "1234a", "021341234", "8", "80", "801", "501"])
def test_a_bad_zip_stays_and_gives_a_zip_error(cell):
    check = check_address(addr(zip=cell))

    assert check.address is None
    assert fields(check) == {"zip"}
    assert check.proposed.zip == cell


def test_a_state_name_becomes_the_code():
    check = check_address(addr(state="Colorado"))

    assert check.errors == []
    assert check.proposed.state == "CO"
    assert check.address.state == "CO"


def test_a_state_code_written_with_periods_is_a_valid_address():
    check = check_address(addr(state="D.C."))

    assert check.errors == []
    assert check.address.state == "DC"


def test_an_unknown_state_gives_a_state_error():
    check = check_address(addr(state="Narnia"))

    assert fields(check) == {"state"}
    assert check.proposed.state == "Narnia"


@pytest.mark.parametrize(
    "country", ["", "United States", "US", "usa", "U.S.A.", " United States of America "]
)
def test_a_us_country_is_accepted(country):
    check = check_address(addr(country=country))

    assert check.errors == []
    assert check.address is not None


def test_another_country_gives_a_country_error():
    check = check_address(addr(country="Canada"))

    assert check.address is None
    assert fields(check) == {"country"}
    assert check.errors[0].message == "must be the United States"


def test_a_blank_address_gives_no_address_and_no_errors():
    check = check_address(addr(line1="", city="", state="", zip=""))

    assert check.address is None
    assert check.proposed is None
    assert check.errors == []


def test_a_country_alone_is_still_a_blank_address():
    check = check_address(addr(line1="", city="", state="", zip="", country="Canada"))

    assert check.address is None
    assert check.errors == []


@pytest.mark.parametrize(("blank", "field"), [("line1", "line1"), ("city", "city")])
def test_a_missing_required_part_gives_an_error_on_it(blank, field):
    check = check_address(addr(**{blank: ""}))

    assert check.address is None
    assert fields(check) == {field}
    assert check.errors[0].message == "is required"


def test_line_two_is_optional():
    check = check_address(addr(line2=""))

    assert check.errors == []
    assert check.address.line2 is None


def test_line_two_is_kept():
    check = check_address(addr(line2="Apt 4"))

    assert check.address.line2 == "Apt 4"


def test_a_hidden_character_gives_an_error_on_that_field():
    check = check_address(addr(city="Spring\u200bfield"))

    assert fields(check) == {"city"}


@pytest.mark.parametrize(
    "cells",
    [
        {"zip": "ZZSECRET"},
        {"state": "SECRETLAND"},
        {"country": "SECRETLAND"},
        {"city": "Sec\u200bret City"},
        {"line1": "S" * 101},
    ],
)
def test_errors_never_contain_the_submitted_text(cells):
    check = check_address(addr(**cells))

    assert check.errors
    for value in cells.values():
        assert value not in str(check.errors)


# Contacts


def test_an_email_and_phone_are_normalized():
    check = check_contact(" Jane@Example.COM ", "(202) 555-0100")

    assert check.email == "jane@example.com"
    assert check.phone == "+12025550100"
    assert check.errors == []


def test_a_digits_only_phone_works():
    assert check_contact("", "2025550100").phone == "+12025550100"


@pytest.mark.parametrize("blank", ["", "   "])
def test_blanks_give_none_without_errors(blank):
    check = check_contact(blank, blank)

    assert (check.email, check.phone, check.errors) == (None, None, [])


@pytest.mark.parametrize(
    ("email", "phone", "field"),
    [
        ("not-an-email", "", "email"),
        ("", "555-0100", "phone"),
        ("", "202-555-0100 x12", "phone"),
    ],
)
def test_an_invalid_value_gives_an_error_and_never_echoes_it(email, phone, field):
    check = check_contact(email, phone)

    assert [e.field for e in check.errors] == [field]
    assert (email or phone) not in str(check.errors)


def test_a_bad_phone_does_not_drop_a_good_email():
    check = check_contact("guest@example.com", "555-0100")

    assert check.email == "guest@example.com"
    assert check.phone is None
    assert [e.field for e in check.errors] == ["phone"]


# Parsing the export

# The export's real header row, in order.
POSTABLE_HEADER = (
    "Title|First Name|Middle Name|Last Name|Partner Title|Partner First Name|Partner Middle Name"
    "|Partner Last Name|Names Together|Names Formal|Names Super-formal|Names Family|Company"
    "|Address1|Address2|City|State/Region|Postal Code|Country|Main Phone|Email"
    "|Partner/Spouse Email|Partner/Spouse Phone Number|Birthday|Partner Birthday|Anniversary"
    + "".join(f"|Child {n} First Name|Child {n} Birthday" for n in range(1, 7))
    + "".join(f"|Pet {n} Name|Pet {n} Type|Pet {n} Birthday" for n in range(1, 7))
    + "|Notes|Groups|Added On|Address Freshen Requested On|Last Updated On|Confirmed On"
).split("|")

NOTES = "IGNORED-NOTES-TEXT"
BIRTHDAY = "IGNORED-1990-01-01"
CHILD = "IGNORED-CHILD-NAME"
PET = "IGNORED-PET-NAME"
SENTINELS = (NOTES, BIRTHDAY, CHILD, PET)


def postable_row(**cells) -> dict[str, str]:
    """A fake export row by column name, with sentinels in the columns that are ignored."""
    row = {
        "Title": "Dr",
        "First Name": "Jane",
        "Last Name": "Doe",
        "Partner First Name": "John",
        "Partner Last Name": "Smith",
        "Names Together": "Jane Doe and John Smith",
        "Address1": "123 Example St",
        "City": "Springfield",
        "State/Region": "CO",
        "Postal Code": "80513",
        "Main Phone": "+12025550100",
        "Email": "guest@example.com",
        "Birthday": BIRTHDAY,
        "Partner Birthday": BIRTHDAY,
        "Child 1 First Name": CHILD,
        "Pet 1 Name": PET,
        "Notes": NOTES,
    }
    row.update(cells)
    return row


def export_lines(rows, header=POSTABLE_HEADER) -> list[list]:
    return [list(header), *([row.get(name, "") for name in header] for row in rows)]


def export_csv(rows, header=POSTABLE_HEADER) -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer).writerows(export_lines(rows, header))
    return buffer.getvalue().encode()


def export_xlsx(rows, header=POSTABLE_HEADER) -> bytes:
    workbook = Workbook()
    for line in export_lines(rows, header):
        workbook.active.append([None if cell == "" else cell for cell in line])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_the_header_row_has_the_62_columns_of_the_export():
    assert len(POSTABLE_HEADER) == 62


def test_a_csv_and_an_xlsx_parse_to_the_same_rows():
    rows = [postable_row(), postable_row(**{"First Name": "Richard", "Last Name": "Roe"})]

    from_csv = parse_postable("csv", export_csv(rows))
    from_xlsx = parse_postable("xlsx", export_xlsx(rows))

    assert from_csv == from_xlsx
    assert [r.row for r in from_csv] == [2, 3]
    first = from_csv[0]
    assert first.names_together == "Jane Doe and John Smith"
    assert (first.person1.first_name, first.person1.last_name) == ("Jane", "Doe")
    assert first.person1.email == "guest@example.com"
    assert first.person1.phone == "+12025550100"
    assert (first.person2.first_name, first.person2.last_name) == ("John", "Smith")
    assert first.address.line1 == "123 Example St"
    assert first.address.zip == "80513"


def test_only_the_mapped_columns_are_kept_and_no_sentinel_survives():
    data = export_csv([postable_row()])

    (raw,) = parse_spreadsheet(
        "upload.csv", data, required=REQUIRED_COLUMNS, optional=OPTIONAL_COLUMNS
    )
    assert set(raw.values) == {
        "First Name",
        "Last Name",
        "Partner First Name",
        "Partner Last Name",
        "Names Together",
        "Address1",
        "Address2",
        "City",
        "State/Region",
        "Postal Code",
        "Country",
        "Main Phone",
        "Email",
        "Partner/Spouse Email",
        "Partner/Spouse Phone Number",
    }
    for fmt, content in (("csv", data), ("xlsx", export_xlsx([postable_row()]))):
        (row,) = parse_postable(fmt, content)
        for sentinel in SENTINELS:
            assert sentinel not in repr(row)
            assert sentinel not in row.model_dump_json()


def test_a_numeric_zip_in_an_xlsx_parses_as_text():
    (row,) = parse_postable("xlsx", export_xlsx([postable_row(**{"Postal Code": 2134})]))

    assert row.address.zip == "2134"


def test_headers_in_any_order_work():
    header = list(reversed(POSTABLE_HEADER))

    (row,) = parse_postable("csv", export_csv([postable_row()], header))

    assert row.person1.first_name == "Jane"
    assert row.address.city == "Springfield"


def test_a_file_missing_a_required_column_names_it():
    header = [name for name in POSTABLE_HEADER if name != "Postal Code"]

    with pytest.raises(SpreadsheetError, match="Postal Code"):
        parse_postable("csv", export_csv([postable_row()], header))


def test_a_file_without_the_optional_columns_still_parses():
    header = list(REQUIRED_COLUMNS)

    (row,) = parse_postable("csv", export_csv([postable_row()], header))

    assert row.person2.first_name == ""
    assert row.person1.email == ""


def test_a_blank_row_is_skipped():
    rows = [postable_row(), {}, postable_row()]

    assert [r.row for r in parse_postable("csv", export_csv(rows))] == [2, 4]


def test_an_unknown_format_is_rejected():
    with pytest.raises(SpreadsheetError):
        parse_postable("pdf", b"anything")


def test_a_row_with_no_person_and_no_names_together_has_no_identity():
    named, nameless = parse_postable(
        "csv",
        export_csv([postable_row(), postable_row(**{"First Name": "", "Names Together": ""})]),
    )

    assert named.has_identity
    assert nameless.person2.first_name == "John"
    # John Smith is still a person.
    assert nameless.has_identity
    (empty,) = parse_postable(
        "csv",
        export_csv(
            [
                postable_row(
                    **{
                        "First Name": "",
                        "Partner First Name": "",
                        "Names Together": "",
                        "Address1": "123 Example St",
                    }
                )
            ]
        ),
    )
    assert not empty.has_identity


# Matching rows to households

_tokens = itertools.count(1)


@pytest.fixture
def session(migrated_database):
    engine = create_engine(migrated_database)
    with Session(engine) as session:
        yield session
    engine.dispose()


def add_household(session, name, guests=(), deleted=False) -> Household:
    """A household with guests given as (first, last) or (first, last, "deleted")."""
    household = Household(
        display_name=name,
        link_token=f"{next(_tokens):022d}",
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    session.add(household)
    session.flush()
    for first, last, *rest in guests:
        session.add(
            Guest(
                household_id=household.id,
                first_name=first,
                last_name=last,
                deleted_at=datetime.now(UTC) if rest else None,
            )
        )
    session.commit()
    return household


def source(person1=("Jane", "Doe"), person2=("", ""), together="", n=2, **extra) -> SourceRow:
    return SourceRow(
        row=n,
        names_together=together,
        person1=SourcePerson(first_name=person1[0], last_name=person1[1]),
        person2=SourcePerson(first_name=person2[0], last_name=person2[1]),
        **extra,
    )


def match(session, row):
    return match_row(HouseholdIndex.load(session), row)


def test_a_persons_full_name_finds_the_household(session):
    home = add_household(session, "The Does", [("Jane", "Doe")])
    add_household(session, "The Smiths", [("John", "Smith")])

    result = match(session, source())

    assert (result.kind, result.household_id) == ("full_name", home.id)
    assert result.candidates == []


def test_the_partner_alone_can_find_a_household_with_another_last_name(session):
    home = add_household(session, "Doe and Smith", [("John", "Smith")])

    result = match(session, source(person1=("Jane", "Doe"), person2=("John", "Smith")))

    assert (result.kind, result.household_id) == ("full_name", home.id)


def test_both_people_in_one_household_find_it(session):
    home = add_household(session, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])

    result = match(session, source(person2=("John", "Smith")))

    assert (result.kind, result.household_id) == ("full_name", home.id)


@pytest.mark.parametrize(
    ("guest", "cell"),
    [(("José", "O'Brien"), ("jose", "O BRIEN")), (("Jane", "Doe"), ("JANE", "d.o.e"))],
)
def test_case_accents_and_punctuation_are_ignored(session, guest, cell):
    home = add_household(session, "Home", [guest])

    assert match(session, source(person1=cell)).household_id == home.id


def test_a_last_name_finds_a_hyphenated_guest_and_the_reverse(session):
    jones = add_household(session, "Smith-Jones home", [("Jane", "Smith-Jones")])
    plain = add_household(session, "Smith home", [("John", "Smith")])

    assert match(session, source(person1=("Jane", "Smith"))).household_id == jones.id
    assert match(session, source(person1=("John", "Smith-Jones"))).household_id == plain.id


def test_names_together_matches_a_display_name_with_an_ampersand(session):
    home = add_household(session, "Jane & John Doe", [("Someone", "Else")])

    result = match(session, source(together="Jane and John Doe"))

    assert (result.kind, result.household_id) == ("names_together", home.id)


def test_a_plus_sign_reads_as_and_too(session):
    home = add_household(session, "Jane + John Doe")

    assert match(session, source(person1=("", ""), together="Jane and John Doe")).kind == (
        "names_together"
    )
    assert match(session, source(person1=("", ""), together="Jane & John Doe")).household_id == (
        home.id
    )


def test_a_display_name_in_two_households_is_ambiguous(session):
    a = add_household(session, "The Does")
    b = add_household(session, "The Does")

    result = match(session, source(person1=("", ""), together="The Does"))

    assert result.kind == "ambiguous"
    assert result.household_id is None
    assert [c.id for c in result.candidates] == [a.id, b.id]


def test_only_a_unique_last_name_matches(session):
    home = add_household(session, "The Does", [("Richard", "Doe")])

    result = match(session, source())

    assert (result.kind, result.household_id) == ("last_name", home.id)


def test_a_last_name_in_two_households_is_ambiguous(session):
    a = add_household(session, "Doe A", [("Richard", "Doe")])
    b = add_household(session, "Doe B", [("Mary", "Doe")])

    result = match(session, source())

    assert result.kind == "ambiguous"
    assert result.household_id is None
    assert {c.id for c in result.candidates} == {a.id, b.id}
    assert {c.display_name for c in result.candidates} == {"Doe A", "Doe B"}


def test_the_same_full_name_in_two_households_is_ambiguous(session):
    a = add_household(session, "Doe A", [("Jane", "Doe")])
    b = add_household(session, "Doe B", [("Jane", "Doe")])

    result = match(session, source())

    assert result.kind == "ambiguous"
    assert result.household_id is None
    assert [c.id for c in result.candidates] == [a.id, b.id]


def test_two_people_in_different_households_conflict(session):
    a = add_household(session, "Home A", [("Jane", "Doe")])
    b = add_household(session, "Home B", [("John", "Smith")])

    result = match(session, source(person2=("John", "Smith")))

    assert result.kind == "conflict"
    assert result.household_id is None
    assert [c.id for c in result.candidates] == [a.id, b.id]


def test_a_guest_name_beats_a_names_together_that_points_elsewhere(session):
    by_guest = add_household(session, "Home A", [("Jane", "Doe")])
    add_household(session, "Jane and John Doe")

    result = match(session, source(together="Jane and John Doe"))

    assert (result.kind, result.household_id) == ("full_name", by_guest.id)


def test_names_together_beats_a_last_name(session):
    add_household(session, "Home A", [("Richard", "Doe")])
    by_name = add_household(session, "Jane and John Doe")

    result = match(session, source(together="Jane and John Doe"))

    assert (result.kind, result.household_id) == ("names_together", by_name.id)


def test_a_removed_household_or_guest_is_never_suggested(session):
    add_household(session, "Gone", [("Jane", "Doe")], deleted=True)
    add_household(session, "Jane and John Doe", deleted=True)
    kept = add_household(session, "Kept", [("Jane", "Doe", "deleted"), ("Mary", "Roe")])

    assert match(session, source()).kind == "none"
    assert match(session, source(person1=("", ""), together="Jane and John Doe")).kind == "none"
    assert match(session, source(person1=("Mary", "Roe"))).household_id == kept.id


def test_no_match_gives_none(session):
    add_household(session, "Home A", [("Richard", "Roe")])

    result = match(session, source())

    assert (result.kind, result.household_id, result.candidates) == ("none", None, [])


# Planning one row against one household

ADDRESS = {
    "line1": "123 Example St",
    "city": "Springfield",
    "state": "CO",
    "zip": "80513",
}


def give_address(session, household, **overrides):
    apply_address(household, AddressIn(**{**ADDRESS, **overrides}))
    session.add(household)
    session.commit()


def guest_named(session, first) -> Guest:
    return session.exec(select(Guest).where(Guest.first_name == first)).one()


def give_contact(session, first, **values):
    guest = guest_named(session, first)
    for name, value in values.items():
        setattr(guest, name, value)
    session.add(guest)
    session.commit()


def full_row(
    p1=("Jane", "Doe", "guest@example.com", "+12025550100"),
    p2=("", "", "", ""),
    address=None,
    together="",
    n=2,
) -> SourceRow:
    return SourceRow(
        row=n,
        names_together=together,
        person1=SourcePerson(first_name=p1[0], last_name=p1[1], email=p1[2], phone=p1[3]),
        person2=SourcePerson(first_name=p2[0], last_name=p2[1], email=p2[2], phone=p2[3]),
        address=SourceAddress(**(ADDRESS if address is None else address)),
    )


def plan(session, row, household_id=None):
    return plan_row(HouseholdIndex.load(session), row, household_id)


def test_a_household_without_an_address_gets_the_proposed_one(session):
    home = add_household(session, "The Does", [("Jane", "Doe")])

    result = plan(session, full_row())

    assert result.household.id == home.id
    assert result.match.kind == "full_name"
    assert result.address.proposed.line1 == "123 Example St"
    assert result.address.existing is None
    assert result.address.same is False
    assert result.address.errors == []
    assert result.default_action == "apply"
    assert result.source.row == 2


def test_a_different_existing_address_is_returned_beside_the_new_one(session):
    home = add_household(session, "The Does", [("Jane", "Doe")])
    give_address(session, home, line1="9 Example Rd")

    result = plan(session, full_row())

    assert result.address.existing.line1 == "9 Example Rd"
    assert result.address.proposed.line1 == "123 Example St"
    assert result.address.same is False


def test_the_same_address_is_same_after_cleaning(session):
    home = add_household(session, "The Does", [("Jane", "Doe")])
    give_address(session, home)
    row = full_row(address={**ADDRESS, "state": "Colorado", "line2": " "})

    result = plan(session, row)

    assert result.address.same is True


def test_a_person_and_a_partner_with_another_last_name_each_get_their_guest(session):
    add_household(session, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    row = full_row(p2=("John", "Smith", "john@example.com", "+12025550101"))

    result = plan(session, row)

    one, two = result.people
    assert (one.slot, one.guest_id) == (1, guest_named(session, "Jane").id)
    assert (two.slot, two.guest_id) == (2, guest_named(session, "John").id)
    assert one.email.proposed == "guest@example.com"
    assert two.email.proposed == "john@example.com"
    assert two.phone.proposed == "+12025550101"
    assert one.note is None and two.note is None


def test_a_person_not_in_the_household_has_no_guest_and_a_note(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    row = full_row(p2=("John", "Smith", "john@example.com", ""))

    result = plan(session, row)

    two = result.people[1]
    assert two.guest_id is None
    assert two.note == "Not found in this household. Their email and phone won't be saved"


def test_no_note_for_a_person_not_found_without_contact_details(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    two = plan(session, full_row(p2=("John", "Smith", "", ""))).people[1]

    assert two.guest_id is None
    assert two.note is None


def test_two_postable_people_for_one_guest_leave_the_second_unmatched(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    row = full_row(p2=("Jane", "Doe", "other@example.com", ""))

    one, two = plan(session, row).people

    assert one.guest_id == guest_named(session, "Jane").id
    assert two.guest_id is None
    assert two.note


def test_a_name_that_fits_two_guests_is_not_guessed(session):
    add_household(session, "The Does", [("Jane", "Doe"), ("Jane", "Doe-Roe")])

    one = plan(session, full_row()).people[0]

    assert one.guest_id is None
    assert one.note


def test_a_different_existing_email_is_shown_beside_the_new_one(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    give_contact(session, "Jane", email="old@example.com", phone="+12025550100")

    one = plan(session, full_row()).people[0]

    assert (one.email.proposed, one.email.existing, one.email.same) == (
        "guest@example.com",
        "old@example.com",
        False,
    )
    assert (one.phone.proposed, one.phone.existing, one.phone.same) == (
        "+12025550100",
        "+12025550100",
        True,
    )


def test_a_blank_existing_email_has_no_existing_value(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    one = plan(session, full_row()).people[0]

    assert one.email.existing is None
    assert one.email.same is False


def test_a_blank_postable_email_has_no_proposed_value(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    give_contact(session, "Jane", email="old@example.com")

    one = plan(session, full_row(p1=("Jane", "Doe", "", ""))).people[0]

    assert one.email.proposed is None
    assert one.email.existing == "old@example.com"
    assert one.email.same is False


def test_the_display_name_differs_only_for_a_different_string(session):
    add_household(session, "Jane & John Doe", [("Jane", "Doe")])

    same = plan(session, full_row(together=" Jane & John Doe "))
    other = plan(session, full_row(together="Jane and John Doe"))
    blank = plan(session, full_row(together=""))

    assert same.display_name.differs is False
    assert other.display_name.differs is True
    assert other.display_name.postable == "Jane and John Doe"
    assert blank.display_name.differs is False


def test_a_bad_phone_does_not_block_a_good_address(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    result = plan(session, full_row(p1=("Jane", "Doe", "guest@example.com", "555-0100")))

    assert result.address.errors == []
    one = result.people[0]
    assert [e.field for e in one.phone.errors] == ["phone"]
    assert one.phone.proposed is None
    assert one.email.proposed == "guest@example.com"
    assert result.default_action == "apply"
    assert any("won't be imported" in f and "phone for person 1" in f for f in result.flags)


def test_an_invalid_address_does_not_block_a_valid_email(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    row = full_row(address={**ADDRESS, "zip": "ABCDE"})

    result = plan(session, row)

    assert [e.field for e in result.address.errors] == ["zip"]
    assert result.address.proposed.zip == "ABCDE"
    assert result.default_action == "apply"
    assert any("address" in f and "won't be imported" in f for f in result.flags)


def test_nothing_valid_to_import_defaults_to_skip(session):
    home = add_household(session, "The Does", [("Jane", "Doe")])
    give_address(session, home)
    give_contact(session, "Jane", email="guest@example.com", phone="+12025550100")

    same = plan(session, full_row())
    blank = plan(session, full_row(p1=("Jane", "Doe", "", ""), address={}))
    invalid = plan(
        session, full_row(p1=("Jane", "Doe", "nope", "555-0100"), address={**ADDRESS, "zip": "x"})
    )

    for result in (same, blank, invalid):
        assert result.default_action == "skip"
        assert "Nothing to import" in result.flags


def test_no_household_and_last_name_only_default_to_skip(session):
    add_household(session, "The Does", [("Richard", "Doe")])

    by_last = plan(session, full_row())
    nobody = plan(session, full_row(p1=("Mary", "Roe", "", "")))

    assert by_last.match.kind == "last_name"
    assert by_last.household.id is not None
    assert by_last.default_action == "skip"
    assert nobody.match.kind == "none"
    assert nobody.household is None
    assert nobody.default_action == "skip"
    assert nobody.people[0].guest_id is None


def test_a_conflict_has_no_household_and_names_the_candidates(session):
    add_household(session, "Home A", [("Jane", "Doe")])
    add_household(session, "Home B", [("John", "Smith")])

    result = plan(session, full_row(p2=("John", "Smith", "", "")))

    assert result.match.kind == "conflict"
    assert result.household is None
    assert result.default_action == "skip"
    assert len(result.match.candidates) == 2


def test_names_together_alone_imports_the_address_with_a_note(session):
    add_household(session, "Jane & John Doe", [("Someone", "Else")])

    result = plan(session, full_row(together="Jane and John Doe"))

    assert result.match.kind == "names_together"
    assert result.default_action == "apply"
    assert result.address.proposed is not None
    assert "No guest name matched, so no email or phone will be saved" in result.flags
    assert result.people[0].guest_id is None


def test_a_chosen_household_gives_kind_chosen(session):
    add_household(session, "The Does", [("Jane", "Doe")])
    other = add_household(session, "Other", [("Zed", "Zee")])

    result = plan(session, full_row(), other.id)

    assert (result.match.kind, result.match.household_id) == ("chosen", other.id)
    assert result.household.id == other.id
    assert result.people[0].guest_id is None
    assert result.default_action == "apply"


def test_a_removed_or_unknown_household_cannot_be_chosen(session):
    gone = add_household(session, "Gone", deleted=True)

    with pytest.raises(UnknownHousehold):
        plan(session, full_row(), gone.id)
    with pytest.raises(UnknownHousehold):
        plan(session, full_row(), 999_999)


def test_a_row_without_a_name_is_flagged(session):
    row = full_row(p1=("", "", "", ""))

    result = plan(session, row)

    assert "No name in this row" in result.flags
    assert result.default_action == "skip"


def test_a_removed_guest_is_not_matched_in_the_chosen_household(session):
    home = add_household(session, "The Does", [("Jane", "Doe", "deleted")])

    assert plan(session, full_row(), home.id).people[0].guest_id is None


def test_a_good_names_together_has_no_errors(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    assert plan(session, full_row(together="Jane and John")).display_name.errors == []


@pytest.mark.parametrize("together", ["Jane\u200bDoe", "Doe" * 100, "&&&"])
def test_an_invalid_names_together_is_shown_with_errors_and_the_rest_still_applies(
    session, together
):
    add_household(session, "The Does", [("Jane", "Doe")])

    result = plan(session, full_row(together=together))

    assert result.display_name.errors
    assert result.default_action == "apply"
    assert result.address.errors == []


def test_the_plan_echoes_only_the_mapped_source(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    text = plan(session, full_row()).model_dump_json()

    for sentinel in SENTINELS:
        assert sentinel not in text


# Planning a whole file


def test_two_rows_for_one_household_flag_each_other(session):
    add_household(session, "The Does", [("Jane", "Doe"), ("John", "Smith")])

    result = plan_postable(
        session,
        [full_row(n=4), full_row(p1=("John", "Smith", "", ""), n=9), full_row(n=11)],
    )

    flags = {r.row: r.flags for r in result.rows}
    assert "Same household as row 9" in flags[4]
    assert "Same household as row 4" in flags[9]
    assert "Same household as row 11" in flags[4]


def test_a_repeat_of_a_household_defaults_to_skip_but_the_first_applies(session):
    add_household(session, "The Does", [("Jane", "Doe"), ("John", "Smith")])

    result = plan_postable(
        session,
        [full_row(n=4), full_row(p1=("John", "Smith", "", ""), n=9), full_row(n=11)],
    )

    assert [(r.row, r.default_action) for r in result.rows] == [
        (4, "apply"),
        (9, "skip"),
        (11, "skip"),
    ]
    assert all(any(f.startswith("Same household") for f in r.flags) for r in result.rows)


def test_three_rows_for_one_household_flag_all_three(session):
    add_household(session, "The Does", [("Jane", "Doe")])

    result = plan_postable(session, [full_row(n=n) for n in (2, 3, 4)])

    for r in result.rows:
        others = {n for n in (2, 3, 4) if n != r.row}
        assert {f for f in r.flags if f.startswith("Same household")} == {
            f"Same household as row {n}" for n in others
        }


def test_rows_for_different_households_are_not_flagged(session):
    add_household(session, "Home A", [("Jane", "Doe")])
    add_household(session, "Home B", [("John", "Smith")])

    result = plan_postable(session, [full_row(n=2), full_row(p1=("John", "Smith", "", ""), n=3)])

    assert not any("Same household" in f for r in result.rows for f in r.flags)


def test_rows_without_a_household_are_not_duplicates(session):
    add_household(session, "Home A", [("Jane", "Doe")])
    add_household(session, "Home B", [("John", "Smith")])
    nobody = full_row(p1=("Mary", "Roe", "", ""))
    conflict = full_row(p2=("John", "Smith", "", ""))

    result = plan_postable(session, [nobody, conflict, nobody.model_copy(update={"row": 5})])

    assert [r.household for r in result.rows] == [None, None, None]
    assert not any("Same household" in f for r in result.rows for f in r.flags)


def test_the_summary_counts_add_up(session):
    add_household(session, "Home A", [("Jane", "Doe")])
    rows = [full_row(n=2), full_row(p1=("Mary", "Roe", "", ""), n=3), full_row(n=4)]

    result = plan_postable(session, rows)

    assert result.rows_total == 3 == len(result.rows)
    assert result.households_matched == 2
    assert result.rows_flagged == 3
