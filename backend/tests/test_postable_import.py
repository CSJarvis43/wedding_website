"""The Postable address book import: cleaning, parsing, matching, planning and applying."""

import csv
import io

import pytest
from openpyxl import Workbook

from wedding.models.us_states import US_STATE_CODES, US_STATE_NAMES
from wedding.postable_import import (
    OPTIONAL_COLUMNS,
    REQUIRED_COLUMNS,
    SourceAddress,
    check_address,
    check_contact,
    parse_postable,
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
    [("2134", "02134"), ("501", "00501"), ("02134", "02134"), ("80513-1234", "80513-1234")],
)
def test_a_zip_that_lost_its_leading_zeros_is_restored(cell, zip_code):
    check = check_address(addr(zip=cell))

    assert check.errors == []
    assert check.address is not None
    assert check.address.zip == zip_code
    assert check.proposed.zip == zip_code


@pytest.mark.parametrize("cell", ["ABCDE", "123456", "1234a", "021341234"])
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
    assert check.errors[0].message == "Only US addresses can be imported"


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
    assert set(raw.values) == {*REQUIRED_COLUMNS, *OPTIONAL_COLUMNS}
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
