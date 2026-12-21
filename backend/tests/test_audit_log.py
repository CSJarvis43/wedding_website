"""The audit log: changes made through ORM objects are recorded by the session callbacks."""

from datetime import UTC, datetime

import pytest
from pg_helpers import add_household
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session

from wedding.db import get_session  # noqa: F401  (importing wedding.db registers the callbacks)
from wedding.models import (
    AdminSession,
    AdminUser,
    Audience,
    Event,
    EventInvitee,
    Guest,
    Household,
    Photo,
    RegistryClaim,
    RegistryItem,
    RsvpResponse,
    RsvpStatus,
)

_tokens = iter(range(1, 10_000))


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine):
    with Session(engine) as session:
        yield session
        session.commit()


def new_household(session) -> Household:
    household = Household(
        display_name="Jane Doe & John Smith", link_token=f"fake-token-{next(_tokens):012d}"
    )
    session.add(household)
    session.flush()
    return household


def new_guest(session, household: Household | None = None) -> Guest:
    household = household or new_household(session)
    guest = Guest(household_id=household.id, first_name="Jane", last_name="Doe")
    session.add(guest)
    session.flush()
    return guest


def new_event(session, **fields) -> Event:
    event = Event(
        name="Wedding", starts_at=datetime(2027, 11, 20, 21, tzinfo=UTC), rsvp_enabled=True
    )
    for key, value in fields.items():
        setattr(event, key, value)
    session.add(event)
    session.flush()
    return event


def new_invitee(session) -> EventInvitee:
    invitee = EventInvitee(
        event_id=new_event(session, audience=Audience.invited).id, guest_id=new_guest(session).id
    )
    session.add(invitee)
    session.flush()
    return invitee


def new_rsvp(session) -> RsvpResponse:
    answer = RsvpResponse(
        guest_id=new_guest(session).id, event_id=new_event(session).id, status=RsvpStatus.yes
    )
    session.add(answer)
    session.flush()
    return answer


def new_photo(session) -> Photo:
    photo = Photo(
        household_id=new_household(session).id,
        r2_key=f"fake/photo-{next(_tokens)}.jpg",
        content_type="image/jpeg",
        size_bytes=1234,
    )
    session.add(photo)
    session.flush()
    return photo


def new_registry_item(session, **fields) -> RegistryItem:
    item = RegistryItem(
        name="Fake Gift",
        store_url=f"https://example.com/gift-{next(_tokens)}",
        quantity_desired=2,
        **fields,
    )
    session.add(item)
    session.flush()
    return item


def new_registry_claim(
    session, item: RegistryItem | None = None, household_id=...
) -> RegistryClaim:
    """A claim by a new household, unless `household_id` is given (None is an admin's mark)."""
    item = item or new_registry_item(session)
    if household_id is ...:
        household_id = new_household(session).id
    claim = RegistryClaim(item_id=item.id, household_id=household_id, quantity=1)
    session.add(claim)
    session.flush()
    return claim


TRACKED = {
    "household": new_household,
    "guest": new_guest,
    "event": new_event,
    "event_invitee": new_invitee,
    "rsvp_response": new_rsvp,
    "photo": new_photo,
    "registry_item": new_registry_item,
    "registry_claim": new_registry_claim,
}


def primary_key(obj) -> dict:
    state = inspect(obj)
    return dict(
        zip([column.name for column in state.mapper.primary_key], state.identity, strict=True)
    )


def audit_rows(session, table: str) -> list:
    return session.execute(
        text(
            "select action, row_pk, actor, household_id, changes from audit_log "
            "where table_name = :t order by id"
        ),
        {"t": table},
    ).all()


def column_names(obj) -> set[str]:
    return {column.name for column in type(obj).__table__.columns}


def test_an_unknown_action_is_rejected(conn):
    with pytest.raises(IntegrityError):
        conn.execute(
            text(
                "insert into audit_log (table_name, row_pk, action, actor, changes) "
                "values ('guest', '{\"id\": 1}', 'upsert', 'system', '{}')"
            )
        )


@pytest.mark.parametrize("table", TRACKED)
def test_an_insert_is_logged_with_the_full_row(session, table):
    obj = TRACKED[table](session)

    [row] = audit_rows(session, table)
    assert row.action == "insert"
    assert row.row_pk == primary_key(obj)
    assert set(row.changes) == column_names(obj)


def test_an_inserted_row_is_logged_as_stored(session):
    guest = new_guest(session)

    [row] = audit_rows(session, "guest")
    assert row.changes["first_name"] == "Jane"
    assert row.changes["household_id"] == guest.household_id
    # A server default, filled in by Postgres.
    assert row.changes["created_at"] is not None


@pytest.mark.parametrize("table", TRACKED)
def test_a_delete_is_logged_with_the_old_row(session, table):
    obj = TRACKED[table](session)
    pk = primary_key(obj)

    session.delete(obj)
    session.flush()

    row = audit_rows(session, table)[-1]
    assert row.action == "delete"
    assert row.row_pk == pk
    assert set(row.changes) == column_names(obj)


def test_an_update_logs_only_the_changed_fields(session):
    answer = new_rsvp(session)

    answer.status = RsvpStatus.no
    session.flush()

    row = audit_rows(session, "rsvp_response")[-1]
    assert row.action == "update"
    assert row.row_pk == {"guest_id": answer.guest_id, "event_id": answer.event_id}
    assert row.changes == {"status": ["yes", "no"]}


def test_an_update_that_changes_nothing_is_not_logged(session):
    guest = new_guest(session)

    guest.first_name = "Jane"
    session.flush()

    assert [row.action for row in audit_rows(session, "guest")] == ["insert"]


def test_soft_delete_and_restore_are_logged_as_updates(session):
    guest = new_guest(session)

    guest.deleted_at = datetime(2027, 1, 1, tzinfo=UTC)
    session.flush()
    guest.deleted_at = None
    session.flush()

    removed, restored = audit_rows(session, "guest")[-2:]
    assert (removed.action, restored.action) == ("update", "update")
    assert removed.changes == {"deleted_at": [None, "2027-01-01T00:00:00+00:00"]}
    assert restored.changes == {"deleted_at": ["2027-01-01T00:00:00+00:00", None]}


def test_logged_timestamps_are_utc_whatever_the_session_time_zone(session):
    guest = new_guest(session)
    session.execute(text("set timezone = 'America/New_York'"))

    guest.deleted_at = datetime(2027, 1, 1, tzinfo=UTC)
    session.flush()

    assert audit_rows(session, "guest")[-1].changes == {
        "deleted_at": [None, "2027-01-01T00:00:00+00:00"]
    }


def test_admin_tables_are_not_logged(session):
    admin = AdminUser(email="admin@example.com", password_hash="fake-password-hash")
    session.add(admin)
    session.flush()
    session.add(
        AdminSession(
            id="fake-session-hash",
            admin_user_id=admin.id,
            expires_at=datetime(2027, 1, 1, tzinfo=UTC),
        )
    )
    session.flush()

    assert session.execute(text("select count(*) from audit_log")).scalar_one() == 0


def test_raw_sql_is_not_logged(session):
    # The documented gap (D15): only changes made through ORM objects are recorded.
    add_household(session.connection())

    assert session.execute(text("select count(*) from audit_log")).scalar_one() == 0


def owning_household(session, table: str, obj) -> int | None:
    if table == "household":
        return obj.id
    if table == "registry_claim":
        return obj.household_id
    if table in ("guest", "photo"):
        return obj.household_id
    if table in ("rsvp_response", "event_invitee"):
        return session.get(Guest, obj.guest_id).household_id
    return None


@pytest.mark.parametrize("table", TRACKED)
def test_each_row_records_its_household(session, table):
    obj = TRACKED[table](session)
    expected = owning_household(session, table, obj)
    assert (expected is None) == (table in ("event", "registry_item"))

    [row] = audit_rows(session, table)
    assert row.household_id == expected


def deletes(session) -> list[tuple[str, dict, int | None]]:
    rows = session.execute(
        text(
            "select table_name, row_pk, household_id from audit_log "
            "where action = 'delete' order by table_name, row_pk::text"
        )
    ).all()
    return [(row.table_name, row.row_pk, row.household_id) for row in rows]


def answered_and_invited(session, guest: Guest) -> tuple[Event, Event]:
    event = new_event(session)
    rehearsal = new_event(session, name="Rehearsal", audience=Audience.invited)
    session.add(RsvpResponse(guest_id=guest.id, event_id=event.id, status=RsvpStatus.yes))
    session.add(EventInvitee(event_id=rehearsal.id, guest_id=guest.id))
    session.flush()
    return event, rehearsal


def test_deleting_a_guest_logs_their_answers_and_invites(session):
    guest = new_guest(session)
    household_id = guest.household_id
    event, rehearsal = answered_and_invited(session, guest)

    session.delete(guest)
    session.flush()

    assert deletes(session) == [
        ("event_invitee", {"event_id": rehearsal.id, "guest_id": guest.id}, household_id),
        ("guest", {"id": guest.id}, household_id),
        ("rsvp_response", {"guest_id": guest.id, "event_id": event.id}, household_id),
    ]


def test_deleting_a_household_logs_its_guests_their_rows_and_its_photos(session):
    household = new_household(session)
    guest = new_guest(session, household)
    event, rehearsal = answered_and_invited(session, guest)
    photo = Photo(
        household_id=household.id,
        r2_key="fake/photo-cascade.jpg",
        content_type="image/jpeg",
        size_bytes=1234,
    )
    session.add(photo)
    session.flush()

    session.delete(household)
    session.flush()

    assert deletes(session) == [
        ("event_invitee", {"event_id": rehearsal.id, "guest_id": guest.id}, household.id),
        ("guest", {"id": guest.id}, household.id),
        ("household", {"id": household.id}, household.id),
        ("photo", {"id": photo.id}, household.id),
        ("rsvp_response", {"guest_id": guest.id, "event_id": event.id}, household.id),
    ]


def test_deleting_an_event_logs_its_answers_and_invites(session):
    guest = new_guest(session)
    event, rehearsal = answered_and_invited(session, guest)

    session.delete(event)
    session.delete(rehearsal)
    session.flush()

    assert deletes(session) == [
        ("event", {"id": event.id}, None),
        ("event", {"id": rehearsal.id}, None),
        ("event_invitee", {"event_id": rehearsal.id, "guest_id": guest.id}, guest.household_id),
        ("rsvp_response", {"guest_id": guest.id, "event_id": event.id}, guest.household_id),
    ]


def test_a_row_deleted_both_directly_and_by_cascade_is_logged_once(session):
    guest = new_guest(session)
    household = session.get(Household, guest.household_id)

    session.delete(guest)
    session.delete(household)
    session.flush()

    assert [table for table, _, _ in deletes(session)] == ["guest", "household"]


# --- Code review fixes ---------------------------------------------------------------------------


def test_a_failed_flush_leaves_nothing_behind_for_the_next_one(session):
    guest = new_guest(session)
    guest_id = guest.id
    session.commit()

    session.delete(guest)
    session.add(Household(display_name="Jane Doe", link_token="fake-token-bad-zip-0000", zip="1"))
    with pytest.raises(IntegrityError):
        session.flush()
    session.rollback()
    new_household(session)
    session.flush()

    assert ("guest", {"id": guest_id}, guest.household_id) not in deletes(session)


def test_deleting_a_row_a_cascade_already_removed_does_not_fail(session):
    guest = new_guest(session)
    household = session.get(Household, guest.household_id)
    session.delete(household)
    session.flush()

    session.delete(guest)
    with pytest.warns(Warning):  # SQLAlchemy's own "0 rows matched" warning
        session.flush()

    assert [table for table, _, _ in deletes(session)] == ["guest", "household"]


def test_changing_a_key_is_logged_under_the_new_key(session):
    answer = new_rsvp(session)
    old_event_id = answer.event_id
    other_event_id = new_event(session, name="After party").id

    answer.event_id = other_event_id
    session.flush()

    row = audit_rows(session, "rsvp_response")[-1]
    assert row.action == "update"
    assert row.row_pk == {"guest_id": answer.guest_id, "event_id": other_event_id}
    assert row.changes == {"event_id": [old_event_id, other_event_id]}


def test_a_partial_flush_of_tracked_rows_is_refused(session):
    guest = new_guest(session)
    guest.first_name = "John"

    # SQLAlchemy has deprecated flushing a chosen subset of objects anyway.
    with pytest.warns(DeprecationWarning), pytest.raises(NotImplementedError):
        session.flush([guest])


def test_updating_a_row_that_a_delete_in_the_same_flush_cascades_away(session):
    guest = new_guest(session)
    guest_id, household_id = guest.id, guest.household_id
    session.commit()

    household = session.get(Household, household_id)  # before the change: get() autoflushes
    guest.dietary_notes = "Vegetarian"
    session.delete(household)
    session.flush()

    assert ("guest", {"id": guest_id}, household_id) in deletes(session)
    assert [row.action for row in audit_rows(session, "guest")] == ["insert", "delete"]


def test_inserting_into_a_household_deleted_in_the_same_flush(session):
    household = new_household(session)
    session.commit()

    session.add(Guest(household_id=household.id, first_name="Jane", last_name="Doe"))
    session.delete(household)
    session.flush()

    assert ("household", {"id": household.id}, household.id) in deletes(session)


# --- Registry ------------------------------------------------------------------------------------


def test_an_admin_mark_is_logged_without_a_household(session):
    claim = new_registry_claim(session, household_id=None)

    [row] = audit_rows(session, "registry_claim")
    assert row.action == "insert"
    assert row.row_pk == {"id": claim.id}
    assert row.household_id is None


def test_deleting_an_item_logs_its_claims_each_under_its_own_household(session):
    item = new_registry_item(session)
    first = new_registry_claim(session, item)
    second = new_registry_claim(session, item)
    mark = new_registry_claim(session, item, household_id=None)

    session.delete(item)
    session.flush()

    assert deletes(session) == [
        ("registry_claim", {"id": first.id}, first.household_id),
        ("registry_claim", {"id": second.id}, second.household_id),
        ("registry_claim", {"id": mark.id}, None),
        ("registry_item", {"id": item.id}, None),
    ]


def test_deleting_a_household_logs_its_claims_and_leaves_the_item(session):
    claim = new_registry_claim(session)
    household = session.get(Household, claim.household_id)

    session.delete(household)
    session.flush()

    assert ("registry_claim", {"id": claim.id}, household.id) in deletes(session)
    assert not [d for d in deletes(session) if d[0] == "registry_item"]


# Guest email and phone (D23) are ordinary guest columns, so they are logged like the rest.


def test_a_guest_inserted_with_contact_details_logs_them_as_stored(session):
    household = new_household(session)
    session.add(
        Guest(
            household_id=household.id,
            first_name="Jane",
            last_name="Doe",
            email="jane@example.com",
            phone="+12025550100",
        )
    )
    session.flush()

    [row] = audit_rows(session, "guest")
    assert row.action == "insert"
    assert row.changes["email"] == "jane@example.com"
    assert row.changes["phone"] == "+12025550100"


def test_setting_a_guests_email_and_phone_logs_old_and_new_values(session):
    guest = new_guest(session)

    guest.email = "jane@example.com"
    guest.phone = "+12025550100"
    session.flush()

    row = audit_rows(session, "guest")[-1]
    assert row.action == "update"
    assert row.changes == {
        "email": [None, "jane@example.com"],
        "phone": [None, "+12025550100"],
    }


def test_changing_only_the_phone_logs_only_the_phone(session):
    guest = new_guest(session)
    guest.email = "jane@example.com"
    guest.phone = "+12025550100"
    session.flush()

    guest.phone = "+442079460958"
    session.flush()

    assert audit_rows(session, "guest")[-1].changes == {"phone": ["+12025550100", "+442079460958"]}


def test_clearing_a_guests_email_logs_the_old_value_and_none(session):
    guest = new_guest(session)
    guest.email = "jane@example.com"
    session.flush()

    guest.email = None
    session.flush()

    assert audit_rows(session, "guest")[-1].changes == {"email": ["jane@example.com", None]}


def test_setting_the_same_email_and_phone_again_logs_nothing(session):
    guest = new_guest(session)
    guest.email = "jane@example.com"
    guest.phone = "+12025550100"
    session.flush()
    logged = len(audit_rows(session, "guest"))

    guest.email = "jane@example.com"
    guest.phone = "+12025550100"
    session.flush()

    assert len(audit_rows(session, "guest")) == logged
