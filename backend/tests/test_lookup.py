import itertools
from datetime import UTC, datetime

import pytest
from sqlalchemy import create_engine
from sqlmodel import Session

from wedding.lookup import _first_name_matches, levenshtein, match_households
from wedding.models import Guest, Household


@pytest.mark.parametrize(
    ("a", "b", "distance"),
    [
        ("john", "jon", 1),
        ("john", "jonh", 1),
        ("", "abc", 3),
        ("same", "same", 0),
        ("kitten", "sitting", 3),
    ],
)
def test_levenshtein(a, b, distance):
    assert levenshtein(a, b) == distance
    assert levenshtein(b, a) == distance


_tokens = itertools.count(1)
REMOVED = datetime(2027, 1, 1, tzinfo=UTC)


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine):
    with Session(engine) as session:
        yield session


def add_household(session, name, guests, *, removed=False):
    """Add a household whose guests are (first, last, nickname, flags) tuples; return its id."""
    household = Household(
        display_name=name,
        link_token=f"fake-token-{next(_tokens):012d}",
        deleted_at=REMOVED if removed else None,
    )
    session.add(household)
    session.flush()
    for first, last, *rest in guests:
        extra = rest[0] if rest else {}
        session.add(Guest(household_id=household.id, first_name=first, last_name=last, **extra))
    session.commit()
    return household.id


def ids(session, first, last):
    return [h.id for h in match_households(session, first, last)]


def test_accents_case_and_punctuation_are_ignored(session):
    jose = add_household(session, "Jose", [("José", "O Brien")])
    assert ids(session, "JOSÉ", "o'brien") == [jose]
    assert ids(session, "jose", "OBRIEN") == [jose]


def test_a_part_of_a_hyphenated_last_name_matches(session):
    john = add_household(session, "John", [("John", "Smith-Jones")])
    assert ids(session, "John", "Smith") == [john]
    assert ids(session, "John", "Jones") == [john]
    assert ids(session, "John", "Smith-Jones") == [john]
    assert ids(session, "John", "Smith Jones") == [john]


def test_an_empty_part_of_a_stored_last_name_is_dropped(session):
    john = add_household(session, "John", [("John", "Jones-")])
    assert ids(session, "John", "Jones") == [john]
    assert ids(session, "John", "") == []


def test_the_typed_last_name_is_not_split(session):
    add_household(session, "John", [("John", "Smith-Jones")])
    add_household(session, "Jane", [("Jane", "Smith")])
    assert ids(session, "John", "Jones-Brown") == []
    assert ids(session, "Jane", "Smith-Brown") == []


def test_a_wrong_last_name_finds_nothing(session):
    add_household(session, "Jane", [("Jane", "Doe")])
    assert ids(session, "Jane", "Roe") == []
    assert ids(session, "Jane", "Do") == []


def test_a_first_name_prefix_of_three_letters_matches(session):
    robert = add_household(session, "Robert", [("Robert", "Roe")])
    assert ids(session, "Rob", "Roe") == [robert]
    assert ids(session, "Ro", "Roe") == []


def test_a_typed_name_longer_than_the_stored_one_is_not_a_prefix(session):
    add_household(session, "Robert", [("Robert", "Roe")])
    assert ids(session, "Robertson", "Roe") == []


def test_a_nickname_matches(session):
    robert = add_household(session, "Robert", [("Robert", "Roe", {"nickname": "Bobby"})])
    assert ids(session, "Bobby", "Roe") == [robert]
    assert ids(session, "Bob", "Roe") == [robert]
    assert ids(session, "Bobbi", "Roe") == [robert]


def test_a_blank_nickname_matches_nothing(session):
    add_household(session, "A", [("Alan", "Roe", {"nickname": ""})])
    add_household(session, "B", [("Bea", "Roe", {"nickname": " "})])
    add_household(session, "C", [("Cy", "Roe", {"nickname": "!"})])
    assert ids(session, "J", "Roe") == []
    assert ids(session, "!", "Roe") == []


def test_a_one_edit_typo_matches_a_short_name(session):
    john = add_household(session, "John", [("John", "Doe")])
    assert ids(session, "Jonh", "Doe") == [john]
    assert ids(session, "Jon", "Doe") == [john]
    assert ids(session, "Joan", "Doe") == [john]


def test_a_two_edit_typo_needs_a_name_longer_than_five_letters(session):
    add_household(session, "Short", [("Jonas", "Doe")])
    long = add_household(session, "Long", [("Jonathan", "Roe")])
    assert ids(session, "Jnaos", "Doe") == []
    assert ids(session, "Jonthn", "Roe") == [long]


def test_the_threshold_uses_the_stored_name_length(session):
    tom = add_household(session, "Tom", [("Tom", "Doe")])
    bobby = add_household(session, "Bobby", [("Bobby", "Roe")])
    assert ids(session, "Tim", "Doe") == [tom]
    assert ids(session, "Bobbi", "Roe") == [bobby]


def test_a_one_letter_typed_name_matches_nothing_by_edit_distance(session):
    add_household(session, "J", [("Jo", "Doe")])
    assert ids(session, "J", "Doe") == []


@pytest.mark.parametrize("typed", ["", "  ", "!!!"])
def test_a_first_name_that_cleans_to_nothing_finds_nothing(session, typed):
    add_household(session, "Jane", [("Jane", "Doe")])
    assert ids(session, typed, "Doe") == []


def test_guests_who_cannot_be_looked_up_are_skipped(session):
    add_household(session, "Added", [("Jane", "Doe", {"added_by_household": True})])
    add_household(session, "Gone", [("Jane", "Doe", {"deleted_at": REMOVED})])
    add_household(session, "Removed", [("Jane", "Doe")], removed=True)
    assert ids(session, "Jane", "Doe") == []


def test_households_sharing_a_last_name_are_listed_by_id_once(session):
    first = add_household(session, "First", [("Jane", "Doe"), ("Janie", "Doe")])
    second = add_household(session, "Second", [("Jane", "Doe")])
    assert ids(session, "Jane", "Doe") == [first, second]
    assert ids(session, "Jane", "Doe") == [first, second]


@pytest.mark.parametrize("stored", [None, "", " ", "!"])
def test_a_stored_name_that_cleans_to_nothing_never_matches_even_an_empty_typed_one(stored):
    # match_households rejects an empty typed name first; this guards the helper on its own,
    # since an empty typed name would otherwise equal an empty stored one.
    assert _first_name_matches("", stored) is False


def test_a_maybe_guest_is_never_matched(session):
    add_household(session, "Undecided", [("Jane", "Doe", {"maybe": True})])
    assert ids(session, "Jane", "Doe") == []


def test_the_invited_guest_still_finds_a_household_with_a_maybe_in_it(session):
    mixed = add_household(session, "Mixed", [("John", "Doe"), ("Jane", "Roe", {"maybe": True})])
    assert ids(session, "John", "Doe") == [mixed]
    assert ids(session, "Jane", "Roe") == []
