import pytest
from pg_helpers import add_guest, add_household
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
    add_household(conn, link_token="fake-duplicate")

    with pytest.raises(IntegrityError):
        add_household(conn, link_token="fake-duplicate")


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
    add_household(conn, state=state)


@pytest.mark.parametrize("state", ["ZZ", "ny", "N"])
def test_invalid_state_is_rejected(conn, state):
    with pytest.raises(IntegrityError):
        add_household(conn, state=state)


def test_state_longer_than_two_characters_is_rejected(conn):
    with pytest.raises(DataError):
        add_household(conn, state="NYC")


@pytest.mark.parametrize("zip_code", ["12345", "12345-6789"])
def test_valid_zip_is_accepted(conn, zip_code):
    add_household(conn, zip=zip_code)


@pytest.mark.parametrize("zip_code", ["1234", "123456", "12345-678", "abcde", "12345 6789"])
def test_invalid_zip_is_rejected(conn, zip_code):
    with pytest.raises(IntegrityError):
        add_household(conn, zip=zip_code)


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
