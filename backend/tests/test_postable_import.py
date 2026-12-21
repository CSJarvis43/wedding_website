"""The Postable address book import: cleaning, parsing, matching, planning and applying."""

import pytest

from wedding.models.us_states import US_STATE_CODES, US_STATE_NAMES
from wedding.postable_import import state_code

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
