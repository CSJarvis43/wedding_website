import pytest

from wedding.names import clean_name, has_hidden_characters


@pytest.mark.parametrize("raw", ["O'Brien", "obrien", "O Brien", "  O-BRIEN  "])
def test_punctuation_spaces_and_case_are_ignored(raw):
    assert clean_name(raw) == "obrien"


def test_accents_are_stripped():
    assert clean_name("José") == "jose"
    assert clean_name("Zoë Müller") == "zoemuller"


def test_household_names_keep_only_letters_and_digits():
    assert clean_name("Jane Doe & John Doe") == "janedoejohndoe"
    assert clean_name("Jane Doe and John Doe") == "janedoeandjohndoe"


def test_digits_are_kept():
    assert clean_name("John Doe 3rd") == "johndoe3rd"


def test_casefold_handles_special_cases():
    assert clean_name("STRASSE") == clean_name("Straße")


def test_empty_stays_empty():
    assert clean_name("") == ""
    assert clean_name("  .-' ") == ""


@pytest.mark.parametrize(
    "value",
    [
        "Jane\tDoe",
        "Jane\nDoe",
        "Jane\x00",
        "Jane\u200b",
        "Jane\u2028Doe",
        "Jane\u2029",
        "Jane\ue000",
    ],
)
def test_hidden_characters_are_found(value):
    assert has_hidden_characters(value)


@pytest.mark.parametrize("value", ["#4B", "O'Brien", "São Paulo", "123 Example St", "", "日本橋"])
def test_ordinary_text_has_no_hidden_characters(value):
    assert not has_hidden_characters(value)
