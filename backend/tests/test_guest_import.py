from datetime import UTC, datetime

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from wedding.guest_import import (
    GuestRow,
    apply_import,
    plan_import,
    rows_from_spreadsheet,
)
from wedding.models import Guest, Household
from wedding.spreadsheets import Row

TOKEN = "a" * 22


@pytest.fixture
def session(migrated_database):
    engine = create_engine(migrated_database)
    with Session(engine) as session:
        yield session
    engine.dispose()


def row(n, household, first, last, nickname="", plus_ones="", maybe=""):
    return GuestRow(
        row=n,
        household=household,
        first_name=first,
        last_name=last,
        nickname=nickname,
        plus_ones=plus_ones,
        maybe=maybe,
    )


def add_household(session, name, guests=(), allowance=0, token=TOKEN, deleted=False):
    household = Household(
        display_name=name,
        link_token=token,
        plus_one_allowance=allowance,
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    session.add(household)
    session.flush()
    for first, last, *rest in guests:
        session.add(
            Guest(
                household_id=household.id,
                first_name=first,
                last_name=last,
                deleted_at=datetime.now(UTC) if rest and rest[0] == "deleted" else None,
            )
        )
    session.commit()
    return household


def test_rows_from_spreadsheet_maps_columns():
    rows = [
        Row(
            2,
            {
                "Household": "The Doe Family",
                "First name": "Jane",
                "Last name": "Doe",
                "Nickname": "JJ",
                "Plus-ones": "1",
                "Maybe": "yes",
            },
        )
    ]
    assert rows_from_spreadsheet(rows) == (
        [row(2, "The Doe Family", "Jane", "Doe", "JJ", "1", "yes")],
        {},
    )


def test_rows_group_into_new_households_in_file_order(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe", plus_ones="1"),
            row(3, "Richard Roe", "Richard", "Roe"),
            row(4, "the doe family", "John", "Doe", nickname="Johnny"),
        ],
    )

    assert [(h.name, h.status, h.plus_one_allowance) for h in plan.households] == [
        ("The Doe Family", "new", 1),
        ("Richard Roe", "new", 0),
    ]
    doe = plan.households[0]
    assert [(g.first_name, g.last_name, g.nickname, g.status) for g in doe.guests] == [
        ("Jane", "Doe", None, "new"),
        ("John", "Doe", "Johnny", "new"),
    ]
    assert plan.flagged == []
    assert [r.row for r in plan.rows] == [2, 3, 4]
    assert plan.counts.model_dump() == {
        "new_households": 2,
        "existing_households": 0,
        "new_guests": 3,
        "new_maybe_guests": 0,
        "existing_guests": 0,
        "flagged_rows": 0,
    }


@pytest.mark.parametrize(
    ("bad", "message"),
    [
        ({"household": ""}, "Household is missing"),
        ({"first_name": ""}, "First name is missing"),
        ({"last_name": ""}, "Last name is missing"),
        ({"household": "-- & --"}, "Household needs a letter or number"),
        ({"first_name": "x" * 201}, "First name is longer than 200 characters"),
        ({"nickname": "x" * 201}, "Nickname is longer than 200 characters"),
        ({"last_name": "Doe\x00"}, "Last name contains characters that aren't allowed"),
        ({"first_name": "Jane\u200b"}, "First name contains characters that aren't allowed"),
        ({"household": "Doe\u202eFamily"}, "Household contains characters that aren't allowed"),
        ({"last_name": "Doe\u2028Roe"}, "Last name contains characters that aren't allowed"),
        ({"first_name": "Jane\u2029"}, "First name contains characters that aren't allowed"),
        ({"plus_ones": "two"}, "Plus-ones must be a whole number from 0 to 10"),
        ({"plus_ones": "1.5"}, "Plus-ones must be a whole number from 0 to 10"),
        ({"plus_ones": "-1"}, "Plus-ones must be a whole number from 0 to 10"),
        ({"plus_ones": "11"}, "Plus-ones must be a whole number from 0 to 10"),
    ],
)
def test_invalid_rows_are_flagged_with_their_row_number(session, bad, message):
    good = row(2, "Richard Roe", "Richard", "Roe")
    fields = row(3, "The Doe Family", "Jane", "Doe").model_dump() | bad

    plan = plan_import(session, [good, GuestRow(**fields)])

    assert [(f.row, f.message) for f in plan.flagged] == [(3, message + ".")]
    assert [r.row for r in plan.rows] == [2]
    assert [h.name for h in plan.households] == ["Richard Roe"]
    assert plan.counts.flagged_rows == 1


def test_a_row_with_several_problems_lists_them_all(session):
    plan = plan_import(session, [row(2, "", "", "Doe", plus_ones="x")])

    assert [f.message for f in plan.flagged] == [
        "Household is missing. First name is missing."
        " Plus-ones must be a whole number from 0 to 10."
    ]


def test_conflicting_plus_ones_flag_every_row_of_that_household(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe", plus_ones="1"),
            row(3, "The Doe Family", "John", "Doe", plus_ones="2"),
            row(4, "The Doe Family", "Baby", "Doe"),
            row(5, "Richard Roe", "Richard", "Roe"),
        ],
    )

    assert [f.row for f in plan.flagged] == [2, 3, 4]
    assert all("Plus-ones" in f.message for f in plan.flagged)
    assert [h.name for h in plan.households] == ["Richard Roe"]
    assert [r.row for r in plan.rows] == [5]


def test_blank_plus_ones_do_not_conflict_with_a_given_value(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe"),
            row(3, "The Doe Family", "John", "Doe", plus_ones="2"),
        ],
    )

    assert plan.flagged == []
    assert plan.households[0].plus_one_allowance == 2


def test_a_repeated_guest_in_a_household_is_flagged(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe"),
            row(3, "The Doe Family", "JANE", "doe"),
        ],
    )

    assert [(f.row, f.message) for f in plan.flagged] == [(3, "Repeats row 2.")]
    assert [g.first_name for g in plan.households[0].guests] == ["Jane"]
    assert [r.row for r in plan.rows] == [2]


def test_a_repeat_with_different_plus_ones_flags_only_the_repeat(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe", plus_ones="1"),
            row(3, "The Doe Family", "Jane", "Doe", plus_ones="2"),
            row(4, "The Doe Family", "John", "Doe", plus_ones="1"),
        ],
    )

    assert [(f.row, f.message) for f in plan.flagged] == [(3, "Repeats row 2.")]
    [household] = plan.households
    assert household.plus_one_allowance == 1
    assert [g.first_name for g in household.guests] == ["Jane", "John"]
    assert [r.row for r in plan.rows] == [2, 4]


def test_the_same_name_in_different_households_is_allowed(session):
    plan = plan_import(
        session,
        [row(2, "The Doe Family", "Jane", "Doe"), row(3, "Jane Doe", "Jane", "Doe")],
    )

    assert plan.flagged == []
    assert plan.counts.new_households == 2


def test_an_existing_household_matches_ignoring_case_accents_and_punctuation(session):
    existing = add_household(session, "The O'Brien-José Family", guests=[("Jane", "O'Brien")])

    plan = plan_import(
        session,
        [
            row(2, "the obrien jose family", "jane", "obrien"),
            row(3, "THE O BRIEN JOSE FAMILY", "John", "O'Brien"),
        ],
    )

    [household] = plan.households
    assert (household.status, household.id, household.name) == (
        "existing",
        existing.id,
        "The O'Brien-José Family",
    )
    assert [(g.first_name, g.status) for g in household.guests] == [
        ("jane", "existing"),
        ("John", "new"),
    ]
    assert plan.counts.model_dump() == {
        "new_households": 0,
        "existing_households": 1,
        "new_guests": 1,
        "new_maybe_guests": 0,
        "existing_guests": 1,
        "flagged_rows": 0,
    }


def test_rows_for_removed_households_and_guests_are_flagged(session):
    add_household(session, "Richard Roe", guests=[("Richard", "Roe")], deleted=True)
    add_household(
        session,
        "The Doe Family",
        guests=[("Jane", "Doe", "deleted"), ("John", "Doe")],
        token="b" * 22,
    )

    plan = plan_import(
        session,
        [
            row(2, "richard roe", "Richard", "Roe"),
            row(3, "The Doe Family", "Jane", "Doe"),
            row(4, "The Doe Family", "John", "Doe"),
        ],
    )

    assert [(f.row, f.message) for f in plan.flagged] == [
        (2, "This household was removed. Restore it to import this row."),
        (3, "This guest was removed. Restore them to import this row."),
    ]
    assert [(h.name, h.status) for h in plan.households] == [("The Doe Family", "existing")]
    assert [g.first_name for g in plan.households[0].guests] == ["John"]
    assert [r.row for r in plan.rows] == [4]
    assert (plan.counts.new_households, plan.counts.new_guests) == (0, 0)


def test_an_active_household_or_guest_wins_over_a_removed_one(session):
    add_household(session, "The Doe Family", deleted=True)
    add_household(
        session,
        "The Doe Family",
        guests=[("Jane", "Doe", "deleted"), ("Jane", "Doe")],
        token="b" * 22,
    )

    plan = plan_import(session, [row(2, "The Doe Family", "Jane", "Doe")])

    assert plan.flagged == []
    assert plan.households[0].guests[0].status == "existing"


def test_an_existing_households_allowance_is_kept_and_a_different_value_noted(session):
    add_household(session, "The Doe Family", allowance=2)
    add_household(session, "Richard Roe", allowance=1, token="b" * 22)

    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe", plus_ones="3"),
            row(3, "Richard Roe", "Richard", "Roe"),
        ],
    )

    doe, roe = plan.households
    assert doe.plus_one_allowance == 2
    assert doe.note == "Plus-ones stays at 2. The file says 3."
    assert roe.plus_one_allowance == 1
    assert roe.note is None


def test_planning_with_lock_holds_the_matched_households_until_the_transaction_ends(
    session, migrated_database
):
    doe = add_household(session, "The Doe Family")
    roe = add_household(session, "Richard Roe", token="b" * 22)

    plan_import(session, [row(2, "The Doe Family", "John", "Doe")], lock=True)

    other = create_engine(migrated_database)
    try:
        with other.connect() as connection:
            # A removal racing the import has to wait for it.
            with pytest.raises(OperationalError, match="could not obtain lock"):
                connection.execute(
                    text("SELECT id FROM household WHERE id = :id FOR UPDATE NOWAIT"),
                    {"id": doe.id},
                )
            connection.rollback()
            # Households the file doesn't touch stay free.
            connection.execute(
                text("SELECT id FROM household WHERE id = :id FOR UPDATE NOWAIT"),
                {"id": roe.id},
            )
    finally:
        session.rollback()
        other.dispose()


def test_a_guest_removed_from_a_duplicate_household_is_not_added_to_the_other(session):
    add_household(session, "The Doe Family", guests=[("Jane", "Doe")])
    add_household(session, "The Doe Family", guests=[("John", "Doe", "deleted")], token="b" * 22)

    plan = plan_import(session, [row(2, "The Doe Family", "John", "Doe")])

    assert [f.row for f in plan.flagged] == [2]


@pytest.mark.parametrize(
    ("stored", "note"),
    [
        ("JJ", "Jane Doe’s nickname stays “JJ”. The file says “Janey”."),
        (None, "Jane Doe gets no nickname. The file says “Janey”."),
    ],
)
def test_an_existing_guest_shows_the_nickname_that_is_kept(session, stored, note):
    add_household(session, "The Doe Family", guests=[("Jane", "Doe")])
    guest = session.exec(select(Guest)).one()
    guest.nickname = stored
    session.commit()

    plan = plan_import(session, [row(2, "The Doe Family", "Jane", "Doe", nickname="Janey")])

    (household,) = plan.households
    assert [g.nickname for g in household.guests] == [stored]
    assert household.note == note


# The Maybe column (D31)


@pytest.mark.parametrize(
    ("value", "maybe"),
    [("", False), ("no", False), ("No", False), ("yes", True), ("YES", True), ("Maybe", True)],
)
def test_the_maybe_column_marks_guests(session, value, maybe):
    plan = plan_import(session, [row(2, "The Doe Family", "Jane", "Doe", maybe=value)])

    assert plan.flagged == []
    assert [g.maybe for g in plan.households[0].guests] == [maybe]


@pytest.mark.parametrize("value", ["x", "true", "1", "perhaps"])
def test_an_unknown_maybe_value_is_flagged_without_echoing_it(session, value):
    plan = plan_import(session, [row(2, "The Doe Family", "Jane", "Doe", maybe=value)])

    assert plan.households == []
    assert [(f.row, f.message) for f in plan.flagged] == [
        (2, "Maybe must be “yes”, “maybe”, “no” or blank.")
    ]


def test_new_maybe_guests_are_counted_apart_and_saved_as_maybes(session):
    plan = plan_import(
        session,
        [
            row(2, "The Doe Family", "Jane", "Doe"),
            row(3, "The Doe Family", "John", "Doe", maybe="yes"),
        ],
    )

    assert (plan.counts.new_guests, plan.counts.new_maybe_guests) == (1, 1)
    apply_import(session, plan)
    session.commit()
    guests = session.exec(select(Guest).order_by(Guest.id)).all()
    assert [(g.first_name, g.maybe) for g in guests] == [("Jane", False), ("John", True)]


@pytest.mark.parametrize(
    ("stored", "value", "note"),
    [
        (False, "yes", "Jane Doe stays invited. The file says maybe."),
        (True, "no", "Jane Doe stays a maybe. The file says invited."),
        # A blank cell, or a file without the column, says nothing either way.
        (True, "", None),
        (True, "maybe", None),
    ],
)
def test_re_importing_keeps_the_flag_and_notes_a_difference(session, stored, value, note):
    add_household(session, "The Doe Family", [("Jane", "Doe")])
    session.exec(select(Guest)).one().maybe = stored
    session.commit()

    plan = plan_import(session, [row(2, "The Doe Family", "Jane", "Doe", maybe=value)])

    assert plan.households[0].note == note
    assert [(g.status, g.maybe) for g in plan.households[0].guests] == [("existing", stored)]
    apply_import(session, plan)
    session.commit()
    assert [g.maybe for g in session.exec(select(Guest))] == [stored]
