import pytest

from wedding.contacts import normalize_email, normalize_phone


def test_an_email_is_trimmed_and_lowercased():
    assert normalize_email(" Guest@Example.COM ") == "guest@example.com"


def test_an_email_is_put_in_nfc():
    decomposed = "jose\u0301@example.com"

    assert normalize_email(decomposed) == "jos\u00e9@example.com"


@pytest.mark.parametrize("blank", [None, "", "   "])
def test_a_blank_email_becomes_none(blank):
    assert normalize_email(blank) is None


@pytest.mark.parametrize("value", [12345, ["guest@example.com"], b"guest@example.com"])
def test_a_non_text_email_is_rejected(value):
    with pytest.raises(ValueError, match="must be text"):
        normalize_email(value)


@pytest.mark.parametrize(
    "value",
    [
        "guest",
        "guest@",
        "@example.com",
        "guest@example",
        "a@b@example.com",
        "guest @example.com",
        "a@b..com",
        "a@.com",
        "a@example.com.",
        "guest@exa\tmple.com",
        "guest@example.com\nBcc: x@example.com",
        "gu\x00est@example.com",
        "gu\u200best@example.com",
    ],
)
def test_a_malformed_email_is_rejected(value):
    with pytest.raises(ValueError):
        normalize_email(value)


def test_the_length_limit_is_254_code_points():
    at_limit = "a" * (254 - len("@example.com")) + "@example.com"
    assert len(at_limit) == 254
    assert normalize_email(at_limit) == at_limit

    with pytest.raises(ValueError, match="at most 254"):
        normalize_email("a" + at_limit)


def test_the_length_limit_counts_code_points_not_bytes():
    local = "é" * (254 - len("@example.com"))
    value = local + "@example.com"

    assert len(value.encode()) > 254
    assert normalize_email(value) == value


@pytest.mark.parametrize(
    "value",
    ["bad", "bad@", "x@y..com", "gu\u200best@example.com", 12345, "a" * 300 + "@example.com"],
)
def test_an_email_error_never_contains_the_value(value):
    with pytest.raises(ValueError) as caught:
        normalize_email(value)

    assert str(value) not in str(caught.value)


@pytest.mark.parametrize(
    "value",
    [
        "(202) 555-0100",
        "202.555.0100",
        "202-555-0100",
        "1-202-555-0100",
        "+1 202 555 0100",
        " +12025550100 ",
    ],
)
def test_a_us_phone_is_stored_as_e164(value):
    assert normalize_phone(value) == "+12025550100"


def test_an_international_phone_is_stored_as_e164():
    assert normalize_phone("+44 20 7946 0958") == "+442079460958"


@pytest.mark.parametrize("blank", [None, "", "   "])
def test_a_blank_phone_becomes_none(blank):
    assert normalize_phone(blank) is None


@pytest.mark.parametrize(
    "value",
    [
        "555-0100",
        "12345",
        "abc",
        "+1 202 555 01",
        "202-555-0100 x12",
        "202-555-0100 ext. 12",
        "202-555-\t0100",
        "202-555-\u200b0100",
        12025550100,
        ["202-555-0100"],
    ],
)
def test_an_invalid_phone_is_rejected(value):
    with pytest.raises(ValueError):
        normalize_phone(value)


@pytest.mark.parametrize(
    "value", ["555-0100", "202-555-0100 x12", "202-555-\u200b0100", 12025550100]
)
def test_a_phone_error_never_contains_the_value(value):
    with pytest.raises(ValueError) as caught:
        normalize_phone(value)

    assert str(value) not in str(caught.value)
    assert "555" not in str(caught.value)
