import pytest
from pydantic import ValidationError

from wedding.addresses import AddressIn
from wedding.models.us_states import US_STATE_CODES

VALID = {
    "line1": "123 Example St",
    "line2": "Apt 4",
    "city": "Anytown",
    "state": "CO",
    "zip": "80513",
}


def make(**changes) -> AddressIn:
    return AddressIn(**{**VALID, **changes})


def failing_fields(**changes) -> set[str]:
    with pytest.raises(ValidationError) as caught:
        make(**changes)
    return {str(error["loc"][-1]) for error in caught.value.errors()}


def test_a_valid_address_is_accepted_as_given():
    assert make().model_dump() == VALID


def test_every_field_is_trimmed():
    address = AddressIn(
        line1="  123 Example St ", line2=" Apt 4 ", city=" Anytown ", state=" CO ", zip=" 80513 "
    )

    assert address.model_dump() == VALID


@pytest.mark.parametrize("blank", ["", "   ", None])
def test_a_blank_or_missing_line2_becomes_none(blank):
    assert make(line2=blank).line2 is None
    data = {k: v for k, v in VALID.items() if k != "line2"}
    assert AddressIn(**data).line2 is None


def test_the_state_is_upper_cased():
    assert make(state="co").state == "CO"


@pytest.mark.parametrize("state", ["PR", "GU", "DC", "AA", "AE", "AP"])
def test_territories_and_military_codes_are_accepted(state):
    assert make(state=state).state == state


def test_every_code_the_database_allows_is_accepted():
    for code in US_STATE_CODES:
        assert make(state=code).state == code


@pytest.mark.parametrize("zip_code", ["80513", "80513-1234"])
def test_five_and_nine_digit_zips_are_accepted(zip_code):
    assert make(zip=zip_code).zip == zip_code


@pytest.mark.parametrize("zip_code", ["8051", "805131234", "80513-12", "8051a", "", "   "])
def test_other_zips_are_rejected(zip_code):
    assert failing_fields(zip=zip_code) == {"zip"}


@pytest.mark.parametrize("field", ["line1", "city", "state"])
@pytest.mark.parametrize("blank", ["", "   "])
def test_a_blank_required_field_is_rejected(field, blank):
    assert failing_fields(**{field: blank}) == {field}


@pytest.mark.parametrize("field", ["line1", "city", "state", "zip"])
def test_a_missing_required_field_is_rejected(field):
    data = {k: v for k, v in VALID.items() if k != field}
    with pytest.raises(ValidationError) as caught:
        AddressIn(**data)
    assert {str(e["loc"][-1]) for e in caught.value.errors()} == {field}


def test_an_unknown_state_is_rejected():
    assert failing_fields(state="XX") == {"state"}


@pytest.mark.parametrize(("field", "limit"), [("line1", 100), ("line2", 100), ("city", 60)])
def test_text_fields_have_a_length_limit(field, limit):
    assert getattr(make(**{field: "a" * limit}), field) == "a" * limit
    assert failing_fields(**{field: "a" * (limit + 1)}) == {field}


def test_length_counts_characters_not_bytes():
    assert make(line1="😀" * 100).line1 == "😀" * 100
    assert failing_fields(line1="😀" * 101) == {"line1"}


def test_text_is_normalized_to_nfc():
    decomposed = "Sa\u0303o Paulo"  # "a" followed by a combining tilde

    assert make(city=decomposed).city == "S\u00e3o Paulo"


@pytest.mark.parametrize("field", ["line1", "line2", "city"])
@pytest.mark.parametrize(
    "bad", ["12\t3 Main", "12\n3 Main", "123\x00Main", "123\u200bMain", "123\u2028Main", "1\ue0003"]
)
def test_hidden_characters_are_rejected(field, bad):
    assert failing_fields(**{field: bad}) == {field}


@pytest.mark.parametrize("line1", ["123 Example St #4B", "1 O'Brien St", "Ünter den Linden 5"])
def test_ordinary_punctuation_and_accents_are_accepted(line1):
    assert make(line1=line1).line1 == line1


def test_a_value_that_is_not_text_is_rejected():
    assert failing_fields(zip=80513) == {"zip"}
    assert failing_fields(line1=["a"]) == {"line1"}
