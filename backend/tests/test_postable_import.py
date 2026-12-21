"""The Postable address book import: cleaning, parsing, matching, planning and applying."""

import pytest

from wedding.models.us_states import US_STATE_CODES, US_STATE_NAMES
from wedding.postable_import import SourceAddress, check_address, check_contact, state_code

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
