"""The admin household history endpoint (#37)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlmodel import Session, SQLModel, select

from wedding.audit import TRACKED, set_audit_actor
from wedding.audit_api import FIELDS
from wedding.auth import hash_password, login_limiter
from wedding.db import get_engine
from wedding.main import app
from wedding.models import (
    AdminUser,
    AuditLog,
    Event,
    EventInvitee,
    Guest,
    Household,
    Photo,
    RegistryClaim,
    RegistryItem,
    RsvpResponse,
)
from wedding.registry_api import get_now

EMAIL = "admin@example.com"
PASSWORD = "correct horse battery"
# After anything the tests write through the ORM, which is stamped with the real time.
LATER = datetime(2090, 1, 1, 12, tzinfo=UTC)
# REGISTRY_REVEAL_AT, as conftest sets it.
REVEAL_AT = datetime(2099, 1, 1, tzinfo=UTC)


def history(household_id: int) -> str:
    return f"/api/admin/households/{household_id}/history"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin(engine) -> AdminUser:
    with Session(engine) as session:
        admin = AdminUser(email=EMAIL, password_hash=hash_password(PASSWORD))
        session.add(admin)
        session.commit()
        session.refresh(admin)
        return admin


@pytest.fixture(autouse=True)
def reset_state():
    login_limiter.reset()
    app.dependency_overrides.pop(get_now, None)
    yield
    login_limiter.reset()
    app.dependency_overrides.pop(get_now, None)


@pytest.fixture
def client(migrated_database):
    # https, so the client sends back the Secure session cookie.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def signed_in(client, admin):
    response = client.post("/api/admin/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 204
    return client


def add_household(
    engine, name="Jane Doe & John Smith", token="fake-link-token-000000001", **fields
):
    with Session(engine) as session:
        household = Household(display_name=name, link_token=token, **fields)
        session.add(household)
        session.commit()
        return household.id


def add_guest(engine, household_id, actor="system", first="Jane", last="Doe", **fields) -> int:
    with Session(engine) as session:
        set_audit_actor(session, actor)
        guest = Guest(household_id=household_id, first_name=first, last_name=last, **fields)
        session.add(guest)
        session.commit()
        return guest.id


def add_log_row(engine, household_id, **fields) -> None:
    """An audit row written directly, to choose its id and time."""
    row = {
        "occurred_at": LATER,
        "table_name": "guest",
        "row_pk": {"id": 1},
        "action": "update",
        "actor": "system",
        "changes": {"nickname": [None, "Janie"]},
    } | fields
    with Session(engine) as session:
        session.add(AuditLog(household_id=household_id, **row))
        session.commit()


def entries(client, household_id, **params) -> list[dict]:
    response = client.get(history(household_id), params=params)
    assert response.status_code == 200, response.text
    return response.json()["entries"]


def add_item(engine, name="Dutch oven") -> int:
    with Session(engine) as session:
        item = RegistryItem(
            name=name, store_url="https://store.example.com/gift", quantity_desired=4
        )
        session.add(item)
        session.commit()
        return item.id


def claim_and_undo(engine, household_id, item_id) -> None:
    """A household claims a gift and takes it back, as the guest routes do."""
    with Session(engine) as session:
        set_audit_actor(session, f"household:{household_id}")
        claim = RegistryClaim(item_id=item_id, household_id=household_id, quantity=2)
        session.add(claim)
        session.commit()
        session.delete(claim)
        session.commit()


def at(now: datetime) -> None:
    app.dependency_overrides[get_now] = lambda: now


# Access


def test_history_requires_an_admin_session(client, engine):
    household_id = add_household(engine)

    response = client.get(history(household_id))

    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("household_id", [0, 999, 2**31])
def test_history_of_an_unknown_household_is_404(signed_in, household_id):
    response = signed_in.get(history(household_id))

    assert response.status_code == 404
    assert response.json() == {"detail": "Household not found"}


def test_history_of_a_removed_household_is_404(signed_in, engine):
    household_id = add_household(engine, deleted_at="2027-01-01T00:00:00+00:00")

    response = signed_in.get(history(household_id))

    assert response.status_code == 404
    assert response.json() == {"detail": "Household not found"}


def test_history_is_never_cached(signed_in, engine):
    response = signed_in.get(history(add_household(engine)))

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


# Rows and order


def test_history_has_only_this_households_rows(signed_in, engine):
    mine = add_household(engine)
    theirs = add_household(engine, "John Roe", token="fake-link-token-000000002")
    add_guest(engine, mine, actor="admin:1")
    add_guest(engine, theirs, first="John", last="Roe")

    found = entries(signed_in, mine)

    assert [(e["table"], e["action"], e["actor"]) for e in found] == [
        ("guest", "insert", "admin"),
        ("household", "insert", "system"),
    ]
    assert datetime.fromisoformat(found[0]["occurred_at"]) >= datetime.fromisoformat(
        found[1]["occurred_at"]
    )


def test_history_names_the_actor_by_role_only(signed_in, engine):
    household_id = add_household(engine)
    add_guest(engine, household_id, actor=f"household:{household_id}")

    assert entries(signed_in, household_id)[0]["actor"] == "household"


def test_history_is_newest_first_with_ties_broken_by_id(signed_in, engine):
    household_id = add_household(engine)
    # Inserted out of order, and the newest time has the lowest id.
    add_log_row(engine, household_id, id=1001)
    add_log_row(engine, household_id, id=1003)
    add_log_row(engine, household_id, id=1002)
    add_log_row(engine, household_id, id=900, occurred_at=LATER + timedelta(seconds=1))

    found = entries(signed_in, household_id)

    assert [e["id"] for e in found[:4]] == [900, 1003, 1002, 1001]
    assert found[4]["table"] == "household"


# Gift claims (D24)


def test_nothing_shows_a_gift_claim_before_the_reveal(signed_in, engine):
    household_id = add_household(engine)
    item_id = add_item(engine)
    at(REVEAL_AT - timedelta(microseconds=1))
    before = signed_in.get(history(household_id))

    claim_and_undo(engine, household_id, item_id)
    after = signed_in.get(history(household_id))

    # The whole body, byte for byte, so no count, cursor or name can give a claim away.
    assert after.content == before.content
    assert "registry_claim" not in after.text
    assert "Dutch oven" not in after.text
    assert datetime.fromisoformat(after.json()["claims_hidden_until"]) == REVEAL_AT


def test_gift_claims_show_from_the_reveal(signed_in, engine):
    household_id = add_household(engine)
    claim_and_undo(engine, household_id, add_item(engine))
    at(REVEAL_AT)

    body = signed_in.get(history(household_id)).json()

    assert [(e["table"], e["action"], e["actor"]) for e in body["entries"][:2]] == [
        ("registry_claim", "delete", "household"),
        ("registry_claim", "insert", "household"),
    ]
    assert body["claims_hidden_until"] is None


# Fields


def changes(entry: dict) -> dict[str, tuple]:
    """An entry's changes as {field: (before, after, hidden)}."""
    return {c["field"]: (c["before"], c["after"], c["hidden"]) for c in entry["changes"]}


def test_every_column_of_a_household_table_is_classified():
    # A new column is shown, hidden or omitted on purpose, never by default.
    household_tables = {
        model.__tablename__
        for model in TRACKED
        # Items and events belong to no household, so no row of theirs is ever returned.
        if model.__tablename__ not in ("event", "registry_item")
    }
    assert set(FIELDS) == household_tables
    for name, rules in FIELDS.items():
        columns = {column.name for column in SQLModel.metadata.tables[name].columns}
        assert columns == rules.shown | rules.hidden | rules.omitted, name
        assert len(columns) == len(rules.shown) + len(rules.hidden) + len(rules.omitted), name


def test_the_link_token_and_photo_key_are_never_sent(signed_in, engine):
    household_id = add_household(engine, token="fake-old-token-0000000001")
    with Session(engine) as session:
        session.get(Household, household_id).link_token = "fake-new-token-0000000002"
        session.commit()
        photo = Photo(
            household_id=household_id,
            r2_key="fake/photo-secret.jpg",
            content_type="image/jpeg",
            size_bytes=1234,
        )
        session.add(photo)
        session.commit()
        session.delete(photo)
        session.commit()

    response = signed_in.get(history(household_id))

    for secret in ("fake-old-token", "fake-new-token", "fake/photo-secret"):
        assert secret not in response.text
    deleted, added, renewed, created = response.json()["entries"]
    hidden = (None, None, True)
    assert changes(deleted)["r2_key"] == changes(added)["r2_key"] == hidden
    assert changes(renewed) == {"link_token": hidden}
    assert changes(created)["link_token"] == hidden


def test_inserts_and_deletes_list_the_values_that_are_set(signed_in, engine):
    household_id = add_household(engine)
    guest_id = add_guest(engine, household_id, nickname="", dietary_notes="No nuts")
    with Session(engine) as session:
        session.delete(session.get(Guest, guest_id))
        session.commit()

    deleted, added = entries(signed_in, household_id)[:2]

    # No ids, no created_at, nothing null or empty. False is a value.
    values = {
        "first_name": "Jane",
        "last_name": "Doe",
        "added_by_household": False,
        "maybe": False,
        "dietary_notes": "No nuts",
    }
    assert changes(added) == {field: (None, value, False) for field, value in values.items()}
    assert changes(deleted) == {field: (value, None, False) for field, value in values.items()}


def test_updates_list_old_and_new(signed_in, engine):
    household_id = add_household(engine)
    other_id = add_household(engine, "John Roe", token="fake-link-token-000000002")
    guest_id = add_guest(engine, household_id, nickname="Janie")
    with Session(engine) as session:
        guest = session.get(Guest, guest_id)
        guest.nickname = None
        guest.email = "guest@example.com"
        guest.household_id = other_id
        session.commit()

    updated = entries(signed_in, household_id)[0]

    assert changes(updated) == {
        "household_id": (household_id, other_id, False),
        "nickname": ("Janie", None, False),
        "email": (None, "guest@example.com", False),
    }


def test_which_admin_reviewed_a_photo_is_not_sent(signed_in, engine, admin):
    household_id = add_household(engine)
    add_log_row(engine, household_id, table_name="photo", changes={"reviewed_by": [None, admin.id]})

    assert entries(signed_in, household_id)[0]["changes"] == []


def test_unknown_fields_and_tables_are_left_out(signed_in, engine):
    household_id = add_household(engine)
    add_log_row(engine, household_id, changes={"password": ["fake-a", "fake-b"]})
    add_log_row(engine, household_id, table_name="something_new", changes={"x": [1, 2]})

    response = signed_in.get(history(household_id))

    assert "fake-a" not in response.text
    assert [e["table"] for e in response.json()["entries"]] == ["guest", "household"]
    assert response.json()["entries"][0]["changes"] == []


# Pages


def page(client, household_id, **params) -> tuple[list[int], int | None]:
    response = client.get(history(household_id), params=params)
    assert response.status_code == 200, response.text
    body = response.json()
    return [e["id"] for e in body["entries"]], body["next_before"]


def add_tied_rows(engine, household_id) -> list[int]:
    """Seven rows in all, with shared times. Returns their ids, newest first."""
    for row_id, seconds in [(1001, 0), (1002, 0), (1003, 0), (1004, 1), (1005, 1), (1006, 1)]:
        add_log_row(engine, household_id, id=row_id, occurred_at=LATER + timedelta(seconds=seconds))
    with Session(engine) as session:
        created = session.exec(select(AuditLog.id).where(AuditLog.table_name == "household")).one()
    return [1006, 1005, 1004, 1003, 1002, 1001, created]


def test_pages_cover_every_row_once(signed_in, engine):
    household_id = add_household(engine)
    ids = add_tied_rows(engine, household_id)

    first, cursor = page(signed_in, household_id, limit=3)
    second, cursor_2 = page(signed_in, household_id, limit=3, before=cursor)
    third, cursor_3 = page(signed_in, household_id, limit=3, before=cursor_2)

    assert [len(first), len(second), len(third)] == [3, 3, 1]
    assert first + second + third == ids
    assert (cursor, cursor_2, cursor_3) == (first[-1], second[-1], None)


def test_a_full_last_page_has_no_cursor(signed_in, engine):
    household_id = add_household(engine)
    ids = add_tied_rows(engine, household_id)

    assert page(signed_in, household_id, limit=7) == (ids, None)


def test_pages_hold_25_rows_by_default(signed_in, engine):
    household_id = add_household(engine)
    for _ in range(25):
        add_log_row(engine, household_id)

    found, cursor = page(signed_in, household_id)

    assert (len(found), cursor) == (25, found[-1])


def test_a_new_change_does_not_shift_the_next_page(signed_in, engine):
    household_id = add_household(engine)
    add_tied_rows(engine, household_id)
    _, cursor = page(signed_in, household_id, limit=3)
    second = page(signed_in, household_id, limit=3, before=cursor)

    add_log_row(engine, household_id, occurred_at=LATER + timedelta(hours=1))

    assert page(signed_in, household_id, limit=3, before=cursor) == second


def test_a_cursor_must_be_a_row_the_admin_can_see(signed_in, engine):
    household_id = add_household(engine)
    other_id = add_household(engine, "John Roe", token="fake-link-token-000000002")
    add_log_row(engine, other_id, id=2001)
    add_log_row(
        engine,
        household_id,
        id=2002,
        table_name="registry_claim",
        action="insert",
        changes={"quantity": 1},
    )
    add_log_row(engine, household_id, id=2003, table_name="something_new")

    # Another household's row, a hidden claim, an unlisted table and no row at all: one answer.
    responses = [
        signed_in.get(history(household_id), params={"before": before})
        for before in (2001, 2002, 2003, 999_999)
    ]

    assert [r.status_code for r in responses] == [422] * 4
    assert len({r.content for r in responses}) == 1


def test_a_claim_row_is_a_cursor_after_the_reveal(signed_in, engine):
    household_id = add_household(engine)
    add_log_row(
        engine,
        household_id,
        id=2002,
        table_name="registry_claim",
        action="insert",
        changes={"quantity": 1},
    )
    at(REVEAL_AT)

    found, _ = page(signed_in, household_id, before=2002)

    assert len(found) == 1


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 101}, {"before": 0}, {"before": 2**63}])
def test_page_sizes_and_cursors_are_bounded(signed_in, engine, params):
    response = signed_in.get(history(add_household(engine)), params=params)

    assert response.status_code == 422


# Filters


def add_mixed_rows(engine, household_id) -> None:
    for row_id, table, action, actor in [
        (3001, "guest", "insert", "admin:1"),
        (3002, "guest", "update", "admin:2"),
        (3003, "rsvp_response", "update", f"household:{household_id}"),
        (3004, "rsvp_response", "delete", "system"),
        (3005, "guest", "update", f"household:{household_id}"),
    ]:
        add_log_row(
            engine,
            household_id,
            id=row_id,
            table_name=table,
            action=action,
            actor=actor,
            row_pk={"id": 1} if table == "guest" else {"guest_id": 1, "event_id": 1},
            changes={},
        )


@pytest.mark.parametrize(
    "params, expected",
    [
        ({"table": "rsvp_response"}, [3004, 3003]),
        ({"action": "update"}, [3005, 3003, 3002]),
        ({"actor": "admin"}, [3002, 3001]),
        ({"actor": "household"}, [3005, 3003]),
        ({"table": "guest", "action": "update", "actor": "household"}, [3005]),
        ({"table": "photo"}, []),
    ],
)
def test_history_can_be_filtered(signed_in, engine, params, expected):
    household_id = add_household(engine)
    add_mixed_rows(engine, household_id)

    assert page(signed_in, household_id, **params) == (expected, None)


def test_system_rows_can_be_filtered(signed_in, engine):
    household_id = add_household(engine)
    add_mixed_rows(engine, household_id)

    found, _ = page(signed_in, household_id, actor="system")

    assert found[0] == 3004
    assert len(found) == 2  # and the household's own insert


def test_filtering_for_claims_before_the_reveal_finds_nothing(signed_in, engine):
    household_id = add_household(engine)
    empty = signed_in.get(history(household_id), params={"table": "registry_claim"})

    claim_and_undo(engine, household_id, add_item(engine))

    for params in (
        {"table": "registry_claim"},
        {"table": "registry_claim", "actor": "household", "action": "insert", "limit": 1},
    ):
        assert signed_in.get(history(household_id), params=params).content == empty.content
    assert empty.json()["entries"] == []


def test_a_filter_applies_across_pages(signed_in, engine):
    household_id = add_household(engine)
    add_mixed_rows(engine, household_id)

    first, cursor = page(signed_in, household_id, action="update", limit=2)

    assert first == [3005, 3003]
    assert page(signed_in, household_id, action="update", before=cursor) == ([3002], None)


@pytest.mark.parametrize(
    "params",
    [
        {"table": "event"},
        {"table": "registry_item"},
        {"table": "admin_user"},
        {"action": "erase"},
        {"actor": "admin:1"},
        {"actor": ""},
    ],
)
def test_unknown_filter_values_are_rejected(signed_in, engine, params):
    response = signed_in.get(history(add_household(engine)), params=params)

    assert response.status_code == 422


# Dates


def test_history_can_be_limited_to_a_date_range(signed_in, engine):
    household_id = add_household(engine)
    for row_id, seconds in [(4001, -1), (4002, 0), (4003, 3600), (4004, 7200)]:
        add_log_row(engine, household_id, id=row_id, occurred_at=LATER + timedelta(seconds=seconds))

    # LATER is 12:00 UTC: 07:00 at -05:00, and 14:00 is 19:30 at +05:30. `since` is included
    # and `until` is not.
    found = page(
        signed_in,
        household_id,
        since="2090-01-01T07:00:00-05:00",
        until="2090-01-01T19:30:00+05:30",
    )

    assert found == ([4003, 4002], None)
    assert page(signed_in, household_id, since="2090-01-01T14:00:00Z")[0] == [4004]
    assert page(signed_in, household_id, until="2090-01-01T12:00:00Z")[0][0] == 4001


@pytest.mark.parametrize(
    "params",
    [
        {"since": "2090-01-01T00:00:00"},
        {"until": "2090-01-01"},
        {"since": "yesterday"},
        {"since": "2090-01-02T00:00:00Z", "until": "2090-01-01T00:00:00Z"},
        {"since": "2090-01-01T00:00:00Z", "until": "2089-12-31T19:00:00-05:00"},
    ],
)
def test_bad_date_ranges_are_rejected(signed_in, engine, params):
    response = signed_in.get(history(add_household(engine)), params=params)

    assert response.status_code == 422


def test_the_widest_dates_are_accepted(signed_in, engine):
    # An offset can put these outside years 1 to 9999 in UTC, which must not be a 500.
    household_id = add_household(engine)

    found = entries(
        signed_in,
        household_id,
        since="0001-01-01T00:00:00+14:00",
        until="9999-12-31T23:59:59-14:00",
    )

    assert len(found) == 1


# Subjects


def add_event(engine, name="Wedding") -> int:
    with Session(engine) as session:
        gathering = Event(name=name, starts_at=LATER, rsvp_enabled=True)
        session.add(gathering)
        session.commit()
        return gathering.id


def invite_and_answer(engine, guest_id, event_id) -> None:
    with Session(engine) as session:
        session.add(EventInvitee(guest_id=guest_id, event_id=event_id))
        session.add(RsvpResponse(guest_id=guest_id, event_id=event_id, status="yes"))
        session.commit()


def subjects(client, household_id) -> set[tuple[str, str | None]]:
    return {(e["table"], e["subject"]) for e in entries(client, household_id, limit=100)}


def test_each_entry_names_who_or_what_it_is_about(signed_in, engine):
    household_id = add_household(engine)
    guest_id = add_guest(engine, household_id)
    invite_and_answer(engine, guest_id, add_event(engine))
    claim_and_undo(engine, household_id, add_item(engine))
    with Session(engine) as session:
        photo = Photo(
            household_id=household_id,
            r2_key="fake/photo-1.jpg",
            content_type="image/jpeg",
            size_bytes=1234,
        )
        session.add(photo)
        session.commit()
        photo_id = photo.id
        # An update stores no names, so this one is read from the guest.
        session.get(Guest, guest_id).dietary_notes = "No nuts"
        session.commit()
    at(REVEAL_AT)

    assert subjects(signed_in, household_id) == {
        ("household", None),
        ("guest", "Jane Doe"),
        ("event_invitee", "Jane Doe \u00b7 Wedding"),
        ("rsvp_response", "Jane Doe \u00b7 Wedding"),
        ("registry_claim", "Dutch oven"),
        ("photo", f"Photo #{photo_id}"),
    }


def test_removed_guests_events_and_gifts_keep_their_names(signed_in, engine):
    household_id = add_household(engine)
    guest_id = add_guest(engine, household_id)
    event_id = add_event(engine)
    item_id = add_item(engine)
    invite_and_answer(engine, guest_id, event_id)
    claim_and_undo(engine, household_id, item_id)
    with Session(engine) as session:
        for model, row_id in [(Guest, guest_id), (Event, event_id), (RegistryItem, item_id)]:
            session.get(model, row_id).deleted_at = LATER
        session.commit()
    at(REVEAL_AT)

    found = subjects(signed_in, household_id)

    assert ("rsvp_response", "Jane Doe \u00b7 Wedding") in found
    assert ("registry_claim", "Dutch oven") in found


def test_permanently_deleted_rows_fall_back_to_the_log_or_a_number(signed_in, engine):
    household_id = add_household(engine)
    guest_id = add_guest(engine, household_id)
    event_id = add_event(engine)
    item_id = add_item(engine)
    invite_and_answer(engine, guest_id, event_id)
    claim_and_undo(engine, household_id, item_id)
    with Session(engine) as session:
        session.get(Guest, guest_id).nickname = "Janie"
        session.commit()
        for model, row_id in [(Guest, guest_id), (Event, event_id), (RegistryItem, item_id)]:
            session.delete(session.get(model, row_id))
            session.commit()
    at(REVEAL_AT)

    found = entries(signed_in, household_id, limit=100)

    named = {(e["table"], e["action"], e["subject"]) for e in found}
    # The insert and delete rows hold the whole guest, so their names survive. Others don't.
    assert ("guest", "insert", "Jane Doe") in named
    assert ("guest", "delete", "Jane Doe") in named
    assert ("guest", "update", f"Guest #{guest_id}") in named
    assert ("rsvp_response", "insert", f"Guest #{guest_id} \u00b7 Event #{event_id}") in named
    assert ("registry_claim", "insert", f"Gift #{item_id}") in named


def test_names_are_looked_up_in_batches(signed_in, engine):
    def queries(household_id) -> int:
        statements = []

        def record(conn, cursor, statement, *args):
            statements.append(statement)

        event.listen(get_engine(), "before_cursor_execute", record)
        try:
            entries(signed_in, household_id, limit=100)
        finally:
            event.remove(get_engine(), "before_cursor_execute", record)
        return len(statements)

    def household_with(count, token) -> int:
        household_id = add_household(engine, token=token)
        for _ in range(count):
            invite_and_answer(engine, add_guest(engine, household_id), add_event(engine))
            claim_and_undo(engine, household_id, add_item(engine))
        return household_id

    at(REVEAL_AT)
    one = household_with(1, "fake-link-token-000000001")
    five = household_with(5, "fake-link-token-000000002")

    assert queries(five) == queries(one)


def test_a_change_of_the_maybe_flag_is_listed(signed_in, engine):
    household_id = add_household(engine)
    guest_id = add_guest(engine, household_id)
    with Session(engine) as session:
        session.get(Guest, guest_id).maybe = True
        session.commit()

    assert changes(entries(signed_in, household_id)[0]) == {"maybe": (False, True, False)}
