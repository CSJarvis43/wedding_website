import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from wedding.contacts import ContactIn, apply_contact, normalize_email, normalize_phone
from wedding.main import app
from wedding.models import Guest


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
        # Punctuation left over from a copied spreadsheet cell or address list.
        "guest@example.com;",
        "guest@example.com,",
        "<guest@example.com>",
        "Jane Doe <guest@example.com>",
        '"guest"@example.com',
        "guest@example.com)",
        "(guest)@example.com",
        "guest:x@example.com",
        "guest\\x@example.com",
        "[guest]@example.com",
        "guest@exa_mple.com",
        "guest@-example.test",
        "guest@example-.test",
    ],
)
def test_a_malformed_email_is_rejected(value):
    with pytest.raises(ValueError):
        normalize_email(value)


@pytest.mark.parametrize(
    "value",
    [
        "jane.doe+rsvp@example.com",
        "jane_doe@mail.example.org",
        "o'brien@example.com",
        "jane-doe@my-site.test",
        "josé@exámple.com",
    ],
)
def test_ordinary_emails_are_accepted(value):
    assert normalize_email(value) == value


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


# ContactIn and apply_contact


def test_contact_in_holds_the_normalized_values():
    contact = ContactIn(email=" A@Example.com ", phone="(202) 555-0100")

    assert contact.email == "a@example.com"
    assert contact.phone == "+12025550100"


def test_contact_in_defaults_to_none_and_blank_strings_become_none():
    assert ContactIn().model_dump() == {"email": None, "phone": None}
    assert ContactIn(email="  ", phone="").model_dump() == {"email": None, "phone": None}


def test_a_bad_email_fails_on_the_email_field_without_echoing_it():
    with pytest.raises(ValidationError) as caught:
        ContactIn(email="not-an-email-0001", phone="(202) 555-0100")

    assert [e["loc"] for e in caught.value.errors()] == [("email",)]
    assert "not-an-email-0001" not in caught.value.errors(include_input=False).__str__()


def test_a_bad_phone_fails_on_the_phone_field_without_echoing_it():
    with pytest.raises(ValidationError) as caught:
        ContactIn(email="guest@example.com", phone="12345")

    assert [e["loc"] for e in caught.value.errors()] == [("phone",)]
    assert "12345" not in caught.value.errors(include_input=False).__str__()


def test_apply_contact_sets_and_clears_both_fields():
    guest = Guest(household_id=1, first_name="Jane", last_name="Doe")

    apply_contact(guest, ContactIn(email="guest@example.com", phone="202-555-0100"))
    assert (guest.email, guest.phone) == ("guest@example.com", "+12025550100")

    apply_contact(guest, ContactIn())
    assert (guest.email, guest.phone) == (None, None)


@pytest.fixture
def contact_probe(monkeypatch):
    """A throwaway route that takes a ContactIn, to check what a 422 contains."""
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("APP_ENV", "test")

    def probe(body: ContactIn) -> None:
        return None

    app.add_api_route("/api/test-contact-probe", probe, methods=["PUT"], status_code=204)
    yield
    app.router.routes[:] = [
        r for r in app.router.routes if getattr(r, "path", "") != "/api/test-contact-probe"
    ]


def test_a_422_for_a_bad_contact_does_not_echo_what_was_sent(contact_probe):
    body = {"email": "fake-secret-0001@bad", "phone": "fake-secret-0002"}
    with TestClient(app) as client:
        response = client.put("/api/test-contact-probe", json=body)

    assert response.status_code == 422
    errors = response.json()["detail"]
    assert {tuple(e["loc"]) for e in errors} == {("body", "email"), ("body", "phone")}
    for error in errors:
        assert set(error) == {"loc", "type"}
    assert "fake-secret" not in response.text
