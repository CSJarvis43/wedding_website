"""Editing, removing and restoring households and guests from the dashboard (#102)."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, select

from wedding.auth import SESSION_COOKIE, create_session
from wedding.guest_auth import household_for_token
from wedding.lookup import match_households
from wedding.main import app
from wedding.models import (
    AdminUser,
    AuditLog,
    Event,
    Guest,
    Household,
    RegistryItem,
    RsvpResponse,
    RsvpStatus,
)
from wedding.registry import claim, totals


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin_id(engine) -> int:
    with Session(engine) as session:
        admin = AdminUser(email="admin@example.com", password_hash="unused")
        session.add(admin)
        session.commit()
        return admin.id


@pytest.fixture
def anonymous(migrated_database):
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def client(anonymous, engine, admin_id):
    with Session(engine) as session:
        token = create_session(session, session.get(AdminUser, admin_id))
        session.commit()
    anonymous.cookies.set(SESSION_COOKIE, token)
    return anonymous


def add_household(engine, name="The Doe Family", guests=(("Jane", "Doe"),), **fields) -> int:
    with Session(engine) as session:
        fields.setdefault("link_token", f"token-{name.replace(' ', '-')}".ljust(22, "x"))
        household = Household(display_name=name, **fields)
        session.add(household)
        session.flush()
        for first, last in guests:
            session.add(Guest(household_id=household.id, first_name=first, last_name=last))
        session.commit()
        return household.id


def household(engine, household_id) -> Household:
    with Session(engine) as session:
        return session.get(Household, household_id)


def audit_actors(engine, table, action) -> list[str]:
    with Session(engine) as session:
        rows = session.exec(
            select(AuditLog).where(AuditLog.table_name == table, AuditLog.action == action)
        )
        return [row.actor for row in rows]


def edit(client, household_id, name="The Doe Family", allowance=0):
    return client.patch(
        f"/api/admin/households/{household_id}",
        json={"display_name": name, "plus_one_allowance": allowance},
    )


# Edit a household


def test_editing_a_household_requires_an_admin(anonymous, engine):
    household_id = add_household(engine)

    assert edit(anonymous, household_id, "Someone Else").status_code == 401
    assert household(engine, household_id).display_name == "The Doe Family"


def test_an_admin_edits_the_name_and_allowance(client, engine, admin_id):
    household_id = add_household(engine)

    response = edit(client, household_id, "  The Roe Family  ", 2)

    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"
    saved = household(engine, household_id)
    assert (saved.display_name, saved.plus_one_allowance) == ("The Roe Family", 2)
    assert audit_actors(engine, "household", "update") == [f"admin:{admin_id}"]


@pytest.mark.parametrize("household_id", [999, 0, 2**31])
def test_editing_an_unknown_household_is_a_404(client, household_id):
    assert edit(client, household_id).status_code == 404


def test_editing_a_removed_household_is_a_404(client, engine):
    household_id = add_household(engine, deleted_at="2027-01-01T00:00:00+00:00")

    assert edit(client, household_id, "The Roe Family").status_code == 404


@pytest.mark.parametrize(
    ("name", "allowance"),
    [("", 0), ("   ", 0), ("&&&", 0), ("x" * 201, 0), ("Doe\u200bFamily", 0),
     ("The Doe Family", -1), ("The Doe Family", 11), ("The Doe Family", "2")],
)  # fmt: skip
def test_a_bad_name_or_allowance_is_rejected_without_echoing_it(client, engine, name, allowance):
    household_id = add_household(engine)

    response = edit(client, household_id, name, allowance)

    assert response.status_code == 422
    assert all(set(error) == {"loc", "type"} for error in response.json()["detail"])
    assert household(engine, household_id).display_name == "The Doe Family"


def test_another_households_name_is_refused(client, engine):
    add_household(engine, "The Roe Family")
    household_id = add_household(engine)

    response = edit(client, household_id, "the roe-family")

    assert response.status_code == 409
    assert response.json() == {"detail": "Another household already has that name."}


def test_duplicates_that_already_exist_can_still_be_edited(client, engine):
    add_household(engine)
    household_id = add_household(engine, link_token="y" * 22)

    assert edit(client, household_id, "The Doe Family", 3).status_code == 204


def test_the_allowance_cannot_drop_below_the_plus_ones_already_added(client, engine):
    household_id = add_household(engine, plus_one_allowance=1)
    with Session(engine) as session:
        session.add(
            Guest(household_id=household_id, first_name="Sam", last_name="Sample",
                  added_by_household=True)
        )  # fmt: skip
        session.commit()

    response = edit(client, household_id, allowance=0)

    assert response.status_code == 409
    assert household(engine, household_id).plus_one_allowance == 1


# Add a household


def add(client, name="The Doe Family", allowance=0):
    return client.post(
        "/api/admin/households", json={"display_name": name, "plus_one_allowance": allowance}
    )


def test_adding_a_household_requires_an_admin(anonymous):
    assert add(anonymous).status_code == 401


def test_an_admin_adds_a_household_with_its_own_link_token(client, engine, admin_id):
    first = add(client, allowance=1)
    second = add(client, "The Roe Family")

    assert (first.status_code, second.status_code) == (201, 201)
    one = household(engine, first.json()["id"])
    two = household(engine, second.json()["id"])
    assert (one.display_name, one.plus_one_allowance) == ("The Doe Family", 1)
    assert len(one.link_token) >= 22
    assert one.link_token != two.link_token
    assert audit_actors(engine, "household", "insert") == [f"admin:{admin_id}"] * 2


def test_adding_a_name_that_is_in_use_is_refused(client, engine):
    add_household(engine)

    assert add(client, "the doe family").status_code == 409


def test_a_removed_households_name_can_be_used_again(client, engine):
    add_household(engine, deleted_at="2027-01-01T00:00:00+00:00")

    assert add(client).status_code == 201


# Add and edit guests


def guest_body(first="Jane", last="Doe", **fields):
    return {"first_name": first, "last_name": last, "nickname": None, "email": None,
            "phone": None, **fields}  # fmt: skip


def guests(engine, household_id) -> list[Guest]:
    with Session(engine) as session:
        statement = select(Guest).where(Guest.household_id == household_id).order_by(Guest.id)
        return list(session.exec(statement))


def add_guest(client, household_id, **fields):
    return client.post(f"/api/admin/households/{household_id}/guests", json=guest_body(**fields))


def edit_guest(client, household_id, guest_id, **fields):
    url = f"/api/admin/households/{household_id}/guests/{guest_id}"
    return client.patch(url, json=guest_body(**fields))


def test_guest_writes_require_an_admin(anonymous, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    assert add_guest(anonymous, household_id, first="John").status_code == 401
    assert edit_guest(anonymous, household_id, guest_id, first="John").status_code == 401
    assert [g.first_name for g in guests(engine, household_id)] == ["Jane"]


def test_an_admin_adds_a_guest(client, engine, admin_id):
    household_id = add_household(engine)

    response = add_guest(
        client, household_id, first=" John ", nickname=" Jack ",
        email=" Guest@Example.com ", phone="(202) 555-0100",
    )  # fmt: skip

    assert response.status_code == 201
    saved = guests(engine, household_id)[-1]
    assert saved.id == response.json()["id"]
    assert (saved.first_name, saved.last_name, saved.nickname) == ("John", "Doe", "Jack")
    assert (saved.email, saved.phone) == ("guest@example.com", "+12025550100")
    assert saved.added_by_household is False
    assert audit_actors(engine, "guest", "insert")[-1] == f"admin:{admin_id}"


def test_an_admin_edits_a_guest_and_clears_their_contacts(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id
    edit_guest(client, household_id, guest_id, nickname="JJ", email="guest@example.com")

    response = edit_guest(client, household_id, guest_id, first="Janet", nickname=" ", email="")

    assert response.status_code == 204
    saved = guests(engine, household_id)[0]
    assert (saved.first_name, saved.nickname, saved.email) == ("Janet", None, None)


@pytest.mark.parametrize(
    "fields",
    [{"first": " "}, {"last": "x" * 201}, {"nickname": "J\u200bJ"}, {"email": "not-an-email"},
     {"phone": "123"}],
)  # fmt: skip
def test_bad_guest_details_are_rejected_without_echoing_them(client, engine, fields):
    household_id = add_household(engine)

    response = add_guest(client, household_id, **{"first": "John", **fields})

    assert response.status_code == 422
    assert all(set(error) == {"loc", "type"} for error in response.json()["detail"])
    assert len(guests(engine, household_id)) == 1


def test_a_name_already_in_the_household_is_refused(client, engine):
    household_id = add_household(engine, guests=(("Jane", "Doe"), ("John", "Doe")))
    john = guests(engine, household_id)[1].id

    assert add_guest(client, household_id, first="jane").status_code == 409
    assert edit_guest(client, household_id, john, first="JANE").status_code == 409
    assert edit_guest(client, household_id, john, first="John", nickname="J").status_code == 204


def test_a_guest_of_another_household_is_a_404(client, engine):
    household_id = add_household(engine)
    other = add_household(engine, "The Roe Family", (("Richard", "Roe"),))
    richard = guests(engine, other)[0].id

    assert edit_guest(client, household_id, richard).status_code == 404
    assert edit_guest(client, household_id, 2**31).status_code == 404
    assert add_guest(client, 999).status_code == 404


def test_name_lookup_follows_a_changed_name(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    edit_guest(client, household_id, guest_id, first="Janet", last="Roe")

    with Session(engine) as session:
        assert match_households(session, "Jane", "Doe") == []
        assert [h.id for h in match_households(session, "Janet", "Roe")] == [household_id]


def test_the_household_detail_gives_each_guest_an_id(client, engine):
    household_id = add_household(engine)

    detail = client.get(f"/api/admin/households/{household_id}").json()

    assert [g["id"] for g in detail["guests"]] == [guests(engine, household_id)[0].id]


# Remove


def remove(client, household_id, guest_id=None):
    url = f"/api/admin/households/{household_id}"
    return client.delete(url if guest_id is None else f"{url}/guests/{guest_id}")


def test_removing_requires_an_admin(anonymous, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    assert remove(anonymous, household_id).status_code == 401
    assert remove(anonymous, household_id, guest_id).status_code == 401
    assert household(engine, household_id).deleted_at is None


def test_removing_a_household_hides_it_and_ends_its_access(client, engine, admin_id):
    household_id = add_household(engine)
    token = household(engine, household_id).link_token

    assert remove(client, household_id).status_code == 204

    assert household(engine, household_id).deleted_at is not None
    assert audit_actors(engine, "household", "update") == [f"admin:{admin_id}"]
    assert client.get("/api/admin/households").json() == []
    assert client.get(f"/api/admin/households/{household_id}").status_code == 404
    assert remove(client, household_id).status_code == 404
    with Session(engine) as session:
        assert household_for_token(session, token) is None
        assert match_households(session, "Jane", "Doe") == []


def test_removing_a_guest_hides_only_them(client, engine):
    household_id = add_household(engine, guests=(("Jane", "Doe"), ("John", "Roe")))
    jane = guests(engine, household_id)[0].id

    assert remove(client, household_id, jane).status_code == 204

    assert guests(engine, household_id)[0].deleted_at is not None
    detail = client.get(f"/api/admin/households/{household_id}").json()
    assert [g["first_name"] for g in detail["guests"]] == ["John"]
    assert client.get("/api/admin/households").json()[0]["guest_count"] == 1
    assert remove(client, household_id, jane).status_code == 404
    with Session(engine) as session:
        assert match_households(session, "Jane", "Doe") == []


def test_removing_a_household_keeps_its_gift_claims(client, engine):
    household_id = add_household(engine)
    with Session(engine) as session:
        item = RegistryItem(
            name="Dutch oven", store_url="https://example.com/oven", quantity_desired=1, position=0
        )
        session.add(item)
        session.flush()
        claim(session, item.id, household_id, 1)
        session.commit()
        item_id = item.id

    assert remove(client, household_id).status_code == 204

    with Session(engine) as session:
        assert totals(session, [item_id]) == {item_id: 1}


# Restore


def restore(client, household_id, guest_id=None):
    url = f"/api/admin/households/{household_id}"
    if guest_id is not None:
        url = f"{url}/guests/{guest_id}"
    return client.post(f"{url}/restore")


def test_the_removed_list_and_restore_require_an_admin(anonymous, engine):
    household_id = add_household(engine, deleted_at="2027-01-01T00:00:00+00:00")

    assert anonymous.get("/api/admin/households/removed").status_code == 401
    assert restore(anonymous, household_id).status_code == 401
    assert restore(anonymous, household_id, 1).status_code == 401


def test_the_removed_list_has_households_and_guests_of_active_households(client, engine):
    gone = add_household(engine, "The Roe Family", (("Richard", "Roe"), ("Mary", "Roe")))
    richard = guests(engine, gone)[0].id
    remove(client, gone, richard)
    remove(client, gone)
    kept = add_household(engine, guests=(("Jane", "Doe"), ("John", "Doe")))
    john = guests(engine, kept)[1].id
    remove(client, kept, john)

    response = client.get("/api/admin/households/removed")

    assert response.status_code == 200
    body = response.json()
    assert [(h["id"], h["display_name"], h["guest_count"]) for h in body["households"]] == [
        (gone, "The Roe Family", 1)
    ]
    # Richard is left out until their household is back.
    assert [(g["id"], g["household_id"], g["household_name"], g["first_name"], g["last_name"])
            for g in body["guests"]] == [(john, kept, "The Doe Family", "John", "Doe")]  # fmt: skip
    assert all(row["removed_at"] for row in body["households"] + body["guests"])


def test_restoring_a_household_brings_back_its_access(client, engine):
    household_id = add_household(engine)
    token = household(engine, household_id).link_token
    remove(client, household_id)

    assert restore(client, household_id).status_code == 204

    with Session(engine) as session:
        assert household_for_token(session, token).id == household_id
        assert [h.id for h in match_households(session, "Jane", "Doe")] == [household_id]
    assert restore(client, household_id).status_code == 404


def test_restoring_a_guest(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id
    remove(client, household_id, guest_id)

    assert restore(client, household_id, guest_id).status_code == 204

    assert guests(engine, household_id)[0].deleted_at is None
    assert restore(client, household_id, guest_id).status_code == 404


def test_restoring_is_refused_when_the_name_has_been_taken(client, engine):
    old = add_household(engine)
    jane = guests(engine, old)[0].id
    remove(client, old, jane)
    add_guest(client, old)
    assert restore(client, old, jane).status_code == 409

    remove(client, old)
    add(client)
    assert restore(client, old).status_code == 409
    assert household(engine, old).deleted_at is not None


def test_restoring_an_added_plus_one_respects_the_allowance(client, engine):
    household_id = add_household(engine, plus_one_allowance=1)
    with Session(engine) as session:
        session.add(
            Guest(household_id=household_id, first_name="Sam", last_name="Sample",
                  added_by_household=True)
        )  # fmt: skip
        session.commit()
    sam = guests(engine, household_id)[-1].id
    remove(client, household_id, sam)
    edit(client, household_id, allowance=0)

    assert restore(client, household_id, sam).status_code == 409


# An edit changes only the fields it names (#113), so a form opened before another change
# can't put the old values back.


def patch_guest(client, household_id, guest_id, body):
    return client.patch(f"/api/admin/households/{household_id}/guests/{guest_id}", json=body)


def test_a_guest_edit_changes_only_the_fields_it_sends(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id
    edit_guest(client, household_id, guest_id, email="guest@example.com", phone="(202) 555-0100")

    response = patch_guest(client, household_id, guest_id, {"nickname": "JJ"})

    assert response.status_code == 204
    saved = guests(engine, household_id)[0]
    assert (saved.first_name, saved.last_name, saved.nickname) == ("Jane", "Doe", "JJ")
    assert (saved.email, saved.phone) == ("guest@example.com", "+12025550100")


@pytest.mark.parametrize("field", ["nickname", "email", "phone"])
def test_a_guest_edit_with_a_null_field_clears_only_that_one(client, engine, field):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id
    full = {"nickname": "JJ", "email": "guest@example.com", "phone": "+12025550100"}
    edit_guest(client, household_id, guest_id, **full)

    response = patch_guest(client, household_id, guest_id, {field: None})

    assert response.status_code == 204
    saved = guests(engine, household_id)[0]
    assert {name: getattr(saved, name) for name in full} == {**full, field: None}


@pytest.mark.parametrize("field", ["first_name", "last_name"])
def test_a_guest_edit_cannot_clear_a_name(client, engine, field):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    assert patch_guest(client, household_id, guest_id, {field: None}).status_code == 422
    saved = guests(engine, household_id)[0]
    assert (saved.first_name, saved.last_name) == ("Jane", "Doe")


def test_a_new_name_is_checked_with_the_name_it_keeps(client, engine):
    household_id = add_household(engine, guests=(("Jane", "Doe"), ("John", "Doe")))
    john = guests(engine, household_id)[1].id

    assert patch_guest(client, household_id, john, {"first_name": "Jane"}).status_code == 409
    assert guests(engine, household_id)[1].first_name == "John"


def test_a_household_edit_changes_only_the_fields_it_sends(client, engine):
    household_id = add_household(engine, plus_one_allowance=2)
    url = f"/api/admin/households/{household_id}"

    assert client.patch(url, json={"display_name": "The Poe Family"}).status_code == 204
    saved = household(engine, household_id)
    assert (saved.display_name, saved.plus_one_allowance) == ("The Poe Family", 2)

    assert client.patch(url, json={"plus_one_allowance": 3}).status_code == 204
    saved = household(engine, household_id)
    assert (saved.display_name, saved.plus_one_allowance) == ("The Poe Family", 3)


@pytest.mark.parametrize("field", ["display_name", "plus_one_allowance"])
def test_a_household_edit_cannot_clear_a_field(client, engine, field):
    household_id = add_household(engine)
    url = f"/api/admin/households/{household_id}"

    assert client.patch(url, json={field: None}).status_code == 422


# Maybe guests (D31)


def test_an_admin_adds_a_maybe_guest(client, engine):
    household_id = add_household(engine)

    assert add_guest(client, household_id, first="John", maybe=True).status_code == 201

    assert [g.maybe for g in guests(engine, household_id)] == [False, True]
    detail = client.get(f"/api/admin/households/{household_id}").json()
    assert [g["maybe"] for g in detail["guests"]] == [False, True]


def test_an_admin_switches_a_guest_between_maybe_and_invited(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    assert patch_guest(client, household_id, guest_id, {"maybe": True}).status_code == 204
    assert guests(engine, household_id)[0].maybe is True

    assert patch_guest(client, household_id, guest_id, {"nickname": "JJ"}).status_code == 204
    assert guests(engine, household_id)[0].maybe is True  # an edit that leaves it out keeps it

    assert patch_guest(client, household_id, guest_id, {"maybe": False}).status_code == 204
    assert guests(engine, household_id)[0].maybe is False


@pytest.mark.parametrize("value", [None, "yes", 1])
def test_a_maybe_that_is_not_true_or_false_is_rejected(client, engine, value):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id

    assert patch_guest(client, household_id, guest_id, {"maybe": value}).status_code == 422
    assert guests(engine, household_id)[0].maybe is False


def test_a_guest_who_has_answered_cannot_become_a_maybe(client, engine):
    household_id = add_household(engine)
    guest_id = guests(engine, household_id)[0].id
    with Session(engine) as session:
        event = Event(name="Ceremony", starts_at=datetime(2027, 11, 1, tzinfo=UTC),
                      rsvp_enabled=True)  # fmt: skip
        session.add(event)
        session.flush()
        session.add(RsvpResponse(guest_id=guest_id, event_id=event.id, status=RsvpStatus.no))
        session.commit()

    response = patch_guest(client, household_id, guest_id, {"maybe": True})

    assert response.status_code == 409
    assert response.json() == {"detail": "This guest has already sent an RSVP."}
    assert guests(engine, household_id)[0].maybe is False


def test_a_plus_one_the_household_added_cannot_become_a_maybe(client, engine):
    household_id = add_household(engine, guests=(), plus_one_allowance=1)
    with Session(engine) as session:
        plus_one = Guest(household_id=household_id, first_name="John", last_name="Doe",
                         added_by_household=True)  # fmt: skip
        session.add(plus_one)
        session.commit()
        guest_id = plus_one.id

    response = patch_guest(client, household_id, guest_id, {"maybe": True})

    assert response.status_code == 409
    assert response.json() == {"detail": "The household added this guest, so they're invited."}
    assert guests(engine, household_id)[0].maybe is False
