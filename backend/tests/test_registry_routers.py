from datetime import UTC, datetime
from typing import Annotated

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from wedding.main import app
from wedding.registry_api import admin_router, get_now, household_router, public_router


@pytest.fixture(autouse=True)
def clean_overrides():
    yield
    app.dependency_overrides.clear()


def test_the_routers_have_their_prefixes_and_tags():
    assert (public_router.prefix, public_router.tags) == ("/api/registry", ["registry"])
    assert (household_router.prefix, household_router.tags) == (
        "/api/household/registry",
        ["household registry"],
    )
    assert (admin_router.prefix, admin_router.tags) == (
        "/api/admin/registry",
        ["admin registry"],
    )


def test_get_now_is_the_current_time_in_utc():
    before = datetime.now(UTC)

    now = get_now()

    assert now.utcoffset() == before.utcoffset()
    assert before <= now <= datetime.now(UTC)


def test_a_route_gets_its_time_from_the_overridable_clock():
    fixed = datetime(2099, 1, 1, tzinfo=UTC)
    probe = FastAPI()

    @probe.get("/now")
    def now(at: Annotated[datetime, Depends(get_now)]) -> str:
        return at.isoformat()

    probe.dependency_overrides[get_now] = lambda: fixed

    assert TestClient(probe).get("/now").json() == fixed.isoformat()
    probe.dependency_overrides.clear()
    assert TestClient(probe).get("/now").json() != fixed.isoformat()
