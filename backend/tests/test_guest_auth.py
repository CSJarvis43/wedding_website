from datetime import UTC, datetime

import pytest
from sqlalchemy import create_engine, event
from sqlmodel import Session

from wedding.guest_auth import household_for_token
from wedding.models import Household

TOKEN = "fake-token-000000000001"
REMOVED_TOKEN = "fake-token-000000000002"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        session.add(Household(display_name="The Doe Family", link_token=TOKEN))
        session.add(
            Household(
                display_name="The Roe Family",
                link_token=REMOVED_TOKEN,
                deleted_at=datetime(2027, 1, 1, tzinfo=UTC),
            )
        )
        session.commit()
        yield session


def test_a_token_finds_its_active_household(db):
    household = household_for_token(db, TOKEN)

    assert household is not None
    assert household.display_name == "The Doe Family"


@pytest.mark.parametrize("token", ["fake-token-000000009999", REMOVED_TOKEN])
def test_an_unknown_or_removed_households_token_finds_nothing(db, token):
    assert household_for_token(db, token) is None


@pytest.mark.parametrize(
    "token",
    [
        "",
        "short",
        "a" * 21,
        "a" * 22 + "\n",
        "fake token 00000000001!",
        "a" * 300,
        "../../etc/passwd" + "a" * 22,
    ],
)
def test_a_malformed_token_finds_nothing_and_runs_no_query(db, engine, token):
    statements = []
    event.listen(engine, "before_cursor_execute", lambda *args: statements.append(args[2]))

    assert household_for_token(db, token) is None
    assert statements == []
