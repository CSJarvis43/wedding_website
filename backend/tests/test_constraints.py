import secrets
from datetime import UTC, datetime

import pytest
from pg_helpers import (
    FAKE_ADDRESS,
    add_admin_session,
    add_admin_user,
    add_event,
    add_guest,
    add_household,
    add_invitee,
    add_photo,
    add_rsvp,
)
from sqlalchemy import text
from sqlalchemy.exc import DataError, IntegrityError


def test_household_defaults(conn):
    household_id = add_household(conn)

    row = conn.execute(
        text(
            "select plus_one_allowance, created_at, deleted_at, address_line1, state, zip "
            "from household where id = :id"
        ),
        {"id": household_id},
    ).one()
    assert row.plus_one_allowance == 0
    assert row.created_at is not None
    assert row.created_at.tzinfo is not None
    assert (row.deleted_at, row.address_line1, row.state, row.zip) == (None, None, None, None)


def test_duplicate_link_token_is_rejected(conn):
    add_household(conn, link_token="fake-duplicate-link-token")

    with pytest.raises(IntegrityError):
        add_household(conn, link_token="fake-duplicate-link-token")


def test_link_token_and_display_name_are_required(conn):
    with pytest.raises(IntegrityError):
        add_household(conn, link_token=None)
    with pytest.raises(IntegrityError):
        add_household(conn, display_name=None)


def test_negative_plus_one_allowance_is_rejected(conn):
    with pytest.raises(IntegrityError):
        add_household(conn, plus_one_allowance=-1)


@pytest.mark.parametrize("state", ["NY", "DC", "PR", "AA", "AE", "AP"])
def test_valid_states_are_accepted(conn, state):
    add_household(conn, **{**FAKE_ADDRESS, "state": state})


@pytest.mark.parametrize("state", ["ZZ", "ny", "N"])
def test_invalid_state_is_rejected(conn, state):
    with pytest.raises(IntegrityError):
        add_household(conn, **{**FAKE_ADDRESS, "state": state})


def test_state_longer_than_two_characters_is_rejected(conn):
    with pytest.raises(DataError):
        add_household(conn, **{**FAKE_ADDRESS, "state": "NYC"})


@pytest.mark.parametrize("zip_code", ["12345", "12345-6789"])
def test_valid_zip_is_accepted(conn, zip_code):
    add_household(conn, **{**FAKE_ADDRESS, "zip": zip_code})


@pytest.mark.parametrize("zip_code", ["1234", "123456", "12345-678", "abcde", "12345 6789"])
def test_invalid_zip_is_rejected(conn, zip_code):
    with pytest.raises(IntegrityError):
        add_household(conn, **{**FAKE_ADDRESS, "zip": zip_code})


def test_guest_defaults(conn):
    guest_id = add_guest(conn, add_household(conn))

    row = conn.execute(
        text(
            "select added_by_household, nickname, dietary_notes, created_at, deleted_at "
            "from guest where id = :id"
        ),
        {"id": guest_id},
    ).one()
    assert row.added_by_household is False
    assert (row.nickname, row.dietary_notes, row.deleted_at) == (None, None, None)
    assert row.created_at is not None


def test_guest_needs_an_existing_household(conn):
    with pytest.raises(IntegrityError):
        add_guest(conn, household_id=999_999)


def test_guest_names_are_required(conn):
    household_id = add_household(conn)

    with pytest.raises(IntegrityError):
        add_guest(conn, household_id, first_name=None)
    with pytest.raises(IntegrityError):
        add_guest(conn, household_id, last_name=None)


def test_event_defaults(conn):
    event_id = add_event(conn)

    row = conn.execute(
        text(
            "select audience, allows_maybe, created_at, deleted_at, location, description "
            "from event where id = :id"
        ),
        {"id": event_id},
    ).one()
    assert row.audience == "everyone"
    assert row.allows_maybe is False
    assert row.created_at is not None
    assert (row.deleted_at, row.location, row.description) == (None, None, None)


def test_event_start_time_is_stored_as_the_same_instant(conn):
    event_id = add_event(conn, starts_at="2027-11-20T16:00:00-05:00")

    starts_at = conn.execute(
        text("select starts_at from event where id = :id"), {"id": event_id}
    ).scalar_one()
    assert starts_at.tzinfo is not None
    assert starts_at == datetime(2027, 11, 20, 21, 0, tzinfo=UTC)


@pytest.mark.parametrize("audience", ["everyone", "invited"])
def test_valid_audiences_are_accepted(conn, audience):
    add_event(conn, audience=audience)


@pytest.mark.parametrize("audience", ["nobody", "Everyone", ""])
def test_invalid_audience_is_rejected(conn, audience):
    with pytest.raises(IntegrityError):
        add_event(conn, audience=audience)


@pytest.mark.parametrize(
    "column", ["name", "starts_at", "rsvp_enabled", "allows_maybe", "audience"]
)
def test_event_required_fields(conn, column):
    with pytest.raises(IntegrityError):
        add_event(conn, **{column: None})


@pytest.mark.parametrize("status", ["yes", "no", "maybe"])
def test_valid_rsvp_statuses_are_accepted(conn, status):
    guest_id = add_guest(conn, add_household(conn))

    add_rsvp(conn, guest_id, add_event(conn, allows_maybe=True), status=status)


@pytest.mark.parametrize("status", ["probably", "YES", ""])
def test_invalid_rsvp_status_is_rejected(conn, status):
    guest_id = add_guest(conn, add_household(conn))

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, add_event(conn), status=status)


def test_rsvp_status_is_required(conn):
    guest_id = add_guest(conn, add_household(conn))

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, add_event(conn), status=None)


def test_a_guest_has_one_answer_per_event(conn):
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn)
    add_rsvp(conn, guest_id, event_id, status="yes")

    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, event_id, status="no")


def test_a_guest_can_answer_for_several_events(conn):
    guest_id = add_guest(conn, add_household(conn))

    add_rsvp(conn, guest_id, add_event(conn))
    add_rsvp(conn, guest_id, add_event(conn, name="After party"))


def test_an_answer_needs_an_existing_guest_and_event(conn):
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn)

    with pytest.raises(IntegrityError):
        add_rsvp(conn, 999_999, event_id)
    with pytest.raises(IntegrityError):
        add_rsvp(conn, guest_id, 999_999)


def test_a_guest_is_invited_to_an_event_once(conn):
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn, audience="invited")
    add_invitee(conn, event_id, guest_id)

    with pytest.raises(IntegrityError):
        add_invitee(conn, event_id, guest_id)


def test_an_invite_needs_an_existing_guest_and_event(conn):
    guest_id = add_guest(conn, add_household(conn))
    event_id = add_event(conn, audience="invited")

    with pytest.raises(IntegrityError):
        add_invitee(conn, event_id, 999_999)
    with pytest.raises(IntegrityError):
        add_invitee(conn, 999_999, guest_id)


def test_photo_defaults(conn):
    photo_id = add_photo(conn, add_household(conn))

    row = conn.execute(
        text("select status, uploaded_at, reviewed_at, reviewed_by from photo where id = :id"),
        {"id": photo_id},
    ).one()
    assert row.status == "pending"
    assert row.uploaded_at is not None
    assert (row.reviewed_at, row.reviewed_by) == (None, None)


def test_duplicate_r2_key_is_rejected(conn):
    household_id = add_household(conn)
    add_photo(conn, household_id, r2_key="fake/duplicate.jpg")

    with pytest.raises(IntegrityError):
        add_photo(conn, household_id, r2_key="fake/duplicate.jpg")


@pytest.mark.parametrize("status", ["pending", "approved", "rejected"])
def test_valid_photo_statuses_are_accepted(conn, status):
    add_photo(conn, add_household(conn), status=status)


@pytest.mark.parametrize("status", ["deleted", "Approved", ""])
def test_invalid_photo_status_is_rejected(conn, status):
    with pytest.raises(IntegrityError):
        add_photo(conn, add_household(conn), status=status)


@pytest.mark.parametrize(
    "column", ["household_id", "r2_key", "content_type", "size_bytes", "status"]
)
def test_photo_required_fields(conn, column):
    household_id = add_household(conn)

    with pytest.raises(IntegrityError):
        if column == "household_id":
            add_photo(conn, None)
        else:
            add_photo(conn, household_id, **{column: None})


def test_photo_size_can_exceed_a_32_bit_integer(conn):
    add_photo(conn, add_household(conn), size_bytes=5_000_000_000)


def test_photo_needs_an_existing_household_and_reviewer(conn):
    household_id = add_household(conn)

    with pytest.raises(IntegrityError):
        add_photo(conn, 999_999)
    with pytest.raises(IntegrityError):
        add_photo(conn, household_id, reviewed_by=999_999)


def test_duplicate_admin_email_is_rejected(conn):
    add_admin_user(conn, email="admin@example.com")

    with pytest.raises(IntegrityError):
        add_admin_user(conn, email="admin@example.com")


def test_admin_email_must_be_lowercase(conn):
    add_admin_user(conn, email="admin@example.com")

    with pytest.raises(IntegrityError):
        add_admin_user(conn, email="Admin2@Example.com")


@pytest.mark.parametrize("column", ["email", "password_hash"])
def test_admin_user_required_fields(conn, column):
    with pytest.raises(IntegrityError):
        add_admin_user(conn, **{column: None})


def test_admin_user_created_at_defaults(conn):
    admin_id = add_admin_user(conn)

    created_at = conn.execute(
        text("select created_at from admin_user where id = :id"), {"id": admin_id}
    ).scalar_one()
    assert created_at is not None


def test_admin_session_id_is_unique(conn):
    admin_id = add_admin_user(conn)
    add_admin_session(conn, admin_id, id="fake-session")

    with pytest.raises(IntegrityError):
        add_admin_session(conn, admin_id, id="fake-session")


def test_admin_session_needs_an_existing_admin_and_an_expiry(conn):
    admin_id = add_admin_user(conn)

    with pytest.raises(IntegrityError):
        add_admin_session(conn, 999_999)
    with pytest.raises(IntegrityError):
        add_admin_session(conn, admin_id, expires_at=None)


@pytest.mark.parametrize(
    "token",
    ["abcdefghijklmnopqrstuv", "ABC_def-123456789012345", "x" * 40, "seed-household-00000001"],
)
def test_valid_link_tokens_are_accepted(conn, token):
    add_household(conn, link_token=token)


def test_a_real_generated_link_token_is_accepted(conn):
    for _ in range(50):
        add_household(conn, link_token=secrets.token_urlsafe(16))


@pytest.mark.parametrize(
    "token",
    ["", "1", "short-token", "a" * 21, "has space in it 123456789", "slash/in/it/1234567890123"],
)
def test_weak_or_malformed_link_tokens_are_rejected(conn, token):
    with pytest.raises(IntegrityError):
        add_household(conn, link_token=token)


def test_a_household_with_no_address_is_accepted(conn):
    add_household(conn)


def test_a_complete_address_is_accepted_and_line2_is_optional(conn):
    add_household(conn, **FAKE_ADDRESS)
    add_household(conn, **FAKE_ADDRESS, address_line2="Apt 4B")


@pytest.mark.parametrize(
    "missing", ["address_line1", "city", "state", "zip", "address_submitted_at"]
)
def test_a_partial_address_is_rejected(conn, missing):
    with pytest.raises(IntegrityError):
        add_household(conn, **{**FAKE_ADDRESS, missing: None})


def test_an_address_line2_alone_is_rejected(conn):
    with pytest.raises(IntegrityError):
        add_household(conn, address_line2="Apt 4B")


def test_a_submission_time_without_an_address_is_rejected(conn):
    with pytest.raises(IntegrityError):
        add_household(conn, address_submitted_at="2027-01-01T00:00:00+00:00")


@pytest.mark.parametrize("size", [0, -1])
def test_photo_size_must_be_positive(conn, size):
    with pytest.raises(IntegrityError):
        add_photo(conn, add_household(conn), size_bytes=size)


@pytest.mark.parametrize("content_type", ["image/jpeg", "image/png", "image/heic"])
def test_image_content_types_are_accepted(conn, content_type):
    add_photo(conn, add_household(conn), content_type=content_type)


@pytest.mark.parametrize("content_type", ["application/pdf", "text/html", "", "images/png"])
def test_non_image_content_types_are_rejected(conn, content_type):
    with pytest.raises(IntegrityError):
        add_photo(conn, add_household(conn), content_type=content_type)


# Guest contact details


def test_guest_email_and_phone_default_to_null(conn):
    guest_id = add_guest(conn, add_household(conn))

    row = conn.execute(
        text("select email, phone from guest where id = :id"), {"id": guest_id}
    ).one()
    assert (row.email, row.phone) == (None, None)


@pytest.mark.parametrize(
    "email",
    ["guest@example.com", "a" * (254 - len("@example.com")) + "@example.com", "abc"],
)
def test_valid_guest_emails_are_accepted(conn, email):
    add_guest(conn, add_household(conn), email=email)


@pytest.mark.parametrize(
    "email",
    ["Guest@Example.com", "", "a", "ab", "a" * (255 - len("@example.com")) + "@example.com"],
)
def test_invalid_guest_emails_are_rejected(conn, email):
    with pytest.raises(IntegrityError):
        add_guest(conn, add_household(conn), email=email)


@pytest.mark.parametrize("phone", ["+12025550100", "+442079460958", "+1234567"])
def test_valid_guest_phones_are_accepted(conn, phone):
    add_guest(conn, add_household(conn), phone=phone)


@pytest.mark.parametrize(
    "phone", ["", "2025550100", "+0123456789", "+1202555010x", "+1234567890123456", "+123456"]
)
def test_invalid_guest_phones_are_rejected(conn, phone):
    with pytest.raises(IntegrityError):
        add_guest(conn, add_household(conn), phone=phone)


def test_two_guests_may_share_an_email_and_a_phone(conn):
    household_id = add_household(conn)

    add_guest(conn, household_id, email="guest@example.com", phone="+12025550100")
    add_guest(conn, household_id, email="guest@example.com", phone="+12025550100")
