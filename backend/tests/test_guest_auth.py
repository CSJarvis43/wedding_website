import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime

import pytest
from fastapi import Response
from sqlalchemy import create_engine, event
from sqlmodel import Session

from wedding.guest_auth import LookupRateLimiter, household_for_token, set_guest_cookie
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


class FakeClock:
    now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def lookup_limiter():
    limiter = LookupRateLimiter()
    limiter.clock = FakeClock()
    return limiter


def test_the_eleventh_lookup_in_a_window_is_refused(lookup_limiter):
    assert [lookup_limiter.try_take("1.1.1.1") for _ in range(10)] == [True] * 10
    assert lookup_limiter.try_take("1.1.1.1") is False
    assert lookup_limiter.try_take("2.2.2.2") is True


def test_a_lookup_is_allowed_again_after_the_window(lookup_limiter):
    for _ in range(11):
        lookup_limiter.try_take("1.1.1.1")

    lookup_limiter.clock.now += LookupRateLimiter.WINDOW_SECONDS
    assert lookup_limiter.try_take("2.2.2.2") is True
    assert len(lookup_limiter) == 1  # the old window was swept
    assert lookup_limiter.try_take("1.1.1.1") is True


def test_reset_clears_the_lookup_windows(lookup_limiter):
    for _ in range(11):
        lookup_limiter.try_take("1.1.1.1")

    lookup_limiter.reset()

    assert len(lookup_limiter) == 0
    assert lookup_limiter.try_take("1.1.1.1") is True


def test_parallel_lookups_from_one_ip_never_exceed_the_limit(lookup_limiter):
    barrier = threading.Barrier(15)

    def attempt(_):
        barrier.wait()
        return lookup_limiter.try_take("1.1.1.1")

    with ThreadPoolExecutor(max_workers=15) as pool:
        results = list(pool.map(attempt, range(15)))

    assert results.count(True) == 10


def test_the_guest_cookie_holds_the_token_and_is_locked_down():
    response = Response()

    set_guest_cookie(response, Household(display_name="The Doe Family", link_token=TOKEN))

    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"guest_link={TOKEN};")
    flags = cookie.lower()
    for flag in ("httponly", "secure", "samesite=strict", "path=/api", f"max-age={400 * 86400}"):
        assert flag in flags
