"""The admin Postable import API: preview, resolve and confirm."""

import logging
import tempfile
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlmodel import Session, col, func, select
from test_postable_import import (
    SENTINELS,
    export_csv,
    export_xlsx,
    postable_row,
)

from wedding import postable_import
from wedding.addresses import AddressIn, apply_address
from wedding.auth import hash_token
from wedding.main import app
from wedding.models import AdminSession, AdminUser, AuditLog, Guest, Household
from wedding.spreadsheets import MAX_BYTES, MAX_ROWS

BASE = "/api/admin/imports/postable"
PREVIEW = f"{BASE}/preview"
RESOLVE = f"{BASE}/resolve"


@pytest.fixture
def engine(migrated_database):
    engine = create_engine(migrated_database)
    yield engine
    engine.dispose()


@pytest.fixture
def admin(engine) -> AdminUser:
    with Session(engine) as session:
        admin = AdminUser(email="admin@example.com", password_hash="not-used-here")
        session.add(admin)
        session.commit()
        session.refresh(admin)
        return admin


@pytest.fixture
def client(migrated_database):
    with TestClient(app, base_url="https://testserver") as client:
        yield client


@pytest.fixture
def admin_client(client, engine, admin):
    """A client with a live admin session cookie."""
    token = "test-session-token"
    with Session(engine) as session:
        session.add(
            AdminSession(
                id=hash_token(token),
                admin_user_id=admin.id,
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
        session.commit()
    client.cookies.set("admin_session", token)
    return client


def seed_household(engine, name="The Does", guests=(("Jane", "Doe"),), deleted=False) -> int:
    with Session(engine) as session:
        household = Household(
            display_name=name,
            link_token=f"{abs(hash(name)) % 10**22:022d}",
            deleted_at=datetime.now(UTC) if deleted else None,
        )
        session.add(household)
        session.flush()
        for first, last in guests:
            session.add(Guest(household_id=household.id, first_name=first, last_name=last))
        session.commit()
        return household.id


def counts(engine) -> tuple[int, int, int]:
    with Session(engine) as session:
        return tuple(
            session.exec(select(func.count()).select_from(table)).one()
            for table in (Household, Guest, AuditLog)
        )


def preview(client, fmt, content):
    return client.post(PREVIEW, params={"format": fmt}, content=content)


# Preview


@pytest.mark.parametrize("url", [PREVIEW, RESOLVE])
def test_preview_and_resolve_require_an_admin_session(client, url):
    response = client.post(url, params={"format": "csv"}, content=b"")

    assert response.status_code == 401


def test_a_csv_and_an_xlsx_give_the_same_plan(admin_client, engine):
    seed_household(engine)
    rows = [postable_row(), postable_row(**{"First Name": "Mary", "Last Name": "Roe"})]

    from_csv = preview(admin_client, "csv", export_csv(rows))
    from_xlsx = preview(admin_client, "xlsx", export_xlsx(rows))

    assert from_csv.status_code == from_xlsx.status_code == 200
    assert from_csv.json() == from_xlsx.json()
    body = from_csv.json()
    assert (body["rows_total"], body["households_matched"]) == (2, 1)
    assert body["rows"][0]["match"]["kind"] == "full_name"
    assert body["rows"][1]["match"]["kind"] == "none"


def test_the_preview_is_not_cached(admin_client):
    response = preview(admin_client, "csv", export_csv([postable_row()]))

    assert response.headers["cache-control"] == "no-store"


def test_an_upload_over_the_size_limit_is_413(admin_client):
    response = preview(admin_client, "csv", b"a" * (MAX_BYTES + 1))

    assert response.status_code == 413
    assert "1 MB" in response.json()["detail"]


@pytest.mark.parametrize(
    ("fmt", "content", "message"),
    [
        ("pdf", b"%PDF-1.7", "CSV or XLSX"),
        ("csv", b"First Name,Last Name\nJane,Doe\n", "Postal Code"),
        ("csv", export_csv([postable_row()] * (MAX_ROWS + 1)), str(MAX_ROWS)),
    ],
    ids=["not-a-spreadsheet", "missing-column", "too-many-rows"],
)
def test_an_unusable_file_is_422_with_a_message(admin_client, engine, fmt, content, message):
    before = counts(engine)

    response = preview(admin_client, fmt, content)

    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert counts(engine) == before


def test_a_bad_phone_with_a_good_address_previews_as_apply(admin_client, engine, caplog):
    seed_household(engine)
    row = postable_row(**{"Main Phone": "555-0100"})

    with caplog.at_level(logging.DEBUG):
        response = preview(admin_client, "csv", export_csv([row]))

    plan = response.json()["rows"][0]
    assert plan["default_action"] == "apply"
    assert plan["people"][0]["phone"]["errors"][0]["field"] == "phone"
    for sentinel in SENTINELS:
        assert sentinel not in response.text
    for secret in (*SENTINELS, "guest@example.com", "123 Example St", "555-0100"):
        assert secret not in caplog.text


LONG = "Z" * 1001


@pytest.mark.parametrize(
    "column",
    ["Address1", "Email", "Main Phone", "First Name", "Names Together", "Postal Code"],
)
def test_a_cell_over_1000_characters_is_dropped_not_a_500_and_never_echoed(
    admin_client, engine, caplog, column
):
    seed_household(engine)
    client = TestClient(app, base_url="https://testserver", raise_server_exceptions=False)
    client.cookies.set("admin_session", admin_client.cookies["admin_session"])

    with caplog.at_level(logging.DEBUG):
        response = preview(client, "csv", export_csv([postable_row(**{column: LONG})]))

    assert response.status_code == 200
    assert "ZZZZZ" not in response.text
    assert "ZZZZZ" not in caplog.text
    plan = response.json()["rows"][0]
    if column == "Address1":
        assert plan["address"]["errors"]
        assert any("address" in flag for flag in plan["flags"])
    if column == "Email":
        assert plan["people"][0]["email"]["errors"]
    assert any(column in flag and "too long" in flag for flag in plan["flags"])


def test_an_oversized_confirm_value_is_422_and_never_echoed(admin_client, engine, caplog):
    home = seed_household(engine)
    ids = guest_ids(engine, home)
    before = counts(engine)
    cases = [
        confirm_row(home, address={**ADDRESS, "line1": LONG}),
        confirm_row(home, names_together=LONG),
        confirm_row(home, people=[person(ids["Jane"], email=LONG)]),
        confirm_row(home, people=[person(ids["Jane"], phone=LONG)]),
    ]

    for row in cases:
        with caplog.at_level(logging.DEBUG):
            response = confirm(admin_client, row)
        assert response.status_code == 422
        assert "ZZZZZ" not in response.text
    assert "ZZZZZ" not in caplog.text
    assert counts(engine) == before


def test_confirming_only_the_default_apply_rows_of_a_repeated_household_succeeds(
    admin_client, engine
):
    home = seed_household(engine)
    rows = [postable_row(), postable_row(**{"Email": "other@example.com"})]

    plans = preview(admin_client, "csv", export_csv(rows)).json()["rows"]

    assert [p["default_action"] for p in plans] == ["apply", "skip"]
    chosen = [
        confirm_row(p["household"]["id"], n=p["row"])
        for p in plans
        if p["default_action"] == "apply"
    ]
    assert confirm(admin_client, *chosen).status_code == 200
    assert load(engine, Household, home).address_line1 == "123 Example St"
    # The server's own check still refuses both rows together.
    assert confirm(admin_client, *[confirm_row(home, n=n) for n in (2, 3)]).status_code == 422


def test_a_ticked_invalid_name_is_still_a_422_on_confirm(admin_client, engine):
    home = seed_household(engine)
    before = counts(engine)

    response = confirm(
        admin_client, confirm_row(home, use_postable_name=True, names_together="Jane\u200bDoe")
    )

    assert response.status_code == 422
    assert counts(engine) == before


def test_the_preview_saves_nothing_and_writes_no_file(admin_client, engine, monkeypatch, tmp_path):
    seed_household(engine)
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    before = counts(engine)

    response = preview(admin_client, "xlsx", export_xlsx([postable_row()]))

    assert response.status_code == 200
    assert counts(engine) == before
    assert list(tmp_path.iterdir()) == []


# Resolve


def source_of(admin_client, row=None):
    response = preview(admin_client, "csv", export_csv([row or postable_row()]))
    return response.json()["rows"][0]["source"]


def test_resolve_replans_the_row_against_the_chosen_household(admin_client, engine):
    seed_household(engine)
    other = seed_household(engine, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    source = source_of(admin_client)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": other})

    assert response.status_code == 200
    plan = response.json()
    assert plan["match"] == {
        "kind": "chosen",
        "household_id": other,
        "candidates": [],
        "message": None,
    }
    assert plan["household"]["id"] == other
    assert [p["guest_id"] is not None for p in plan["people"]] == [True, True]
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("which", ["unknown", "removed"])
def test_resolve_404s_for_an_unknown_or_removed_household(admin_client, engine, which):
    source = source_of(admin_client)
    household_id = 999_999 if which == "unknown" else seed_household(engine, deleted=True)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": household_id})

    assert response.status_code == 404


def test_a_resolve_validation_error_does_not_echo_the_input(admin_client):
    source = source_of(admin_client)

    response = admin_client.post(RESOLVE, json={"row": source, "household_id": "SECRET-VALUE"})

    assert response.status_code == 422
    assert "SECRET-VALUE" not in response.text
    assert "guest@example.com" not in response.text


# Confirm

ADDRESS = {
    "line1": "123 Example St",
    "line2": "",
    "city": "Springfield",
    "state": "CO",
    "zip": "80513",
    "country": "",
}


def guest_ids(engine, household_id) -> dict[str, int]:
    with Session(engine) as session:
        guests = session.exec(select(Guest).where(Guest.household_id == household_id)).all()
        return {g.first_name: g.id for g in guests}


def update(engine, model, pk, **values):
    with Session(engine) as session:
        obj = session.get(model, pk)
        for name, value in values.items():
            setattr(obj, name, value)
        session.add(obj)
        session.commit()


def give_address(engine, household_id, **overrides):
    with Session(engine) as session:
        household = session.get(Household, household_id)
        address = {**ADDRESS, **overrides}
        apply_address(household, AddressIn(**{k: v for k, v in address.items() if k != "country"}))
        session.add(household)
        session.commit()


def load(engine, model, pk):
    with Session(engine) as session:
        obj = session.get(model, pk)
        session.expunge(obj)
        return obj


def person(guest_id, email=None, phone=None, use_new_email=False, use_new_phone=False):
    return {
        "guest_id": guest_id,
        "email": email,
        "phone": phone,
        "use_new_email": use_new_email,
        "use_new_phone": use_new_phone,
    }


def confirm_row(household_id, n=2, address=ADDRESS, people=(), **extra):
    return {
        "row": n,
        "household_id": household_id,
        "address": address,
        "use_new_address": False,
        "use_postable_name": False,
        "names_together": "",
        "people": list(people),
        **extra,
    }


def confirm(client, *rows):
    return client.post(BASE, json={"rows": list(rows)})


def audit_rows(engine, table=None):
    with Session(engine) as session:
        query = select(AuditLog).order_by(col(AuditLog.id))
        if table:
            query = query.where(AuditLog.table_name == table)
        rows = session.exec(query).all()
        for r in rows:
            session.expunge(r)
        return rows


def test_confirm_requires_an_admin_session(client):
    assert confirm(client).status_code == 401


def test_a_household_without_an_address_gets_it(admin_client, engine):
    home = seed_household(engine)

    response = confirm(admin_client, confirm_row(home))

    assert response.status_code == 200
    assert response.json() == {
        "addresses_saved": 1,
        "names_changed": 0,
        "contacts_saved": 0,
        "rows_applied": 1,
    }
    household = load(engine, Household, home)
    assert (household.address_line1, household.city, household.state, household.zip) == (
        "123 Example St",
        "Springfield",
        "CO",
        "80513",
    )
    assert household.address_submitted_at is not None
    listing = admin_client.get("/api/admin/households").json()
    assert [h["has_address"] for h in listing] == [True]


def test_a_state_name_and_a_short_zip_are_converted(admin_client, engine):
    home = seed_household(engine)

    response = confirm(
        admin_client, confirm_row(home, address={**ADDRESS, "state": "Colorado", "zip": "2134"})
    )

    assert response.status_code == 200
    household = load(engine, Household, home)
    assert (household.state, household.zip) == ("CO", "02134")


def test_an_existing_address_is_kept_unless_the_new_one_is_picked(admin_client, engine):
    home = seed_household(engine)
    give_address(engine, home, line1="9 Example Rd")

    kept = confirm(admin_client, confirm_row(home, seen_address=seen(line1="9 Example Rd")))
    assert kept.json()["addresses_saved"] == 0
    assert load(engine, Household, home).address_line1 == "9 Example Rd"

    replaced = confirm(
        admin_client,
        confirm_row(home, use_new_address=True, seen_address=seen(line1="9 Example Rd")),
    )
    assert replaced.json()["addresses_saved"] == 1
    assert load(engine, Household, home).address_line1 == "123 Example St"


def test_the_same_address_is_untouched(admin_client, engine):
    home = seed_household(engine)
    give_address(engine, home)
    before = load(engine, Household, home)
    audit_before = len(audit_rows(engine))

    response = confirm(admin_client, confirm_row(home, use_new_address=True))

    assert response.json() == {
        "addresses_saved": 0,
        "names_changed": 0,
        "contacts_saved": 0,
        "rows_applied": 0,
    }
    assert load(engine, Household, home).address_submitted_at == before.address_submitted_at
    assert len(audit_rows(engine)) == audit_before


def test_a_guest_without_contacts_gets_both(admin_client, engine):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]

    response = confirm(
        admin_client,
        confirm_row(
            home, address=None, people=[person(jane, "Jane@Example.com", "(202) 555-0100")]
        ),
    )

    assert response.json()["contacts_saved"] == 1
    guest = load(engine, Guest, jane)
    assert (guest.email, guest.phone) == ("jane@example.com", "+12025550100")


def test_existing_contacts_are_kept_unless_the_new_ones_are_picked_one_by_one(admin_client, engine):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]
    update(engine, Guest, jane, email="old@example.com", phone="+12025550101")

    confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            people=[
                {
                    **person(jane, "new@example.com", "+12025550102", use_new_email=True),
                    "seen_email": "old@example.com",
                    "seen_phone": "+12025550101",
                }
            ],
        ),
    )
    guest = load(engine, Guest, jane)
    assert (guest.email, guest.phone) == ("new@example.com", "+12025550101")

    confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            people=[
                {
                    **person(jane, "other@example.com", "+12025550102", use_new_phone=True),
                    "seen_email": "new@example.com",
                    "seen_phone": "+12025550101",
                }
            ],
        ),
    )
    guest = load(engine, Guest, jane)
    assert (guest.email, guest.phone) == ("new@example.com", "+12025550102")


def test_a_blank_value_never_clears_a_stored_one(admin_client, engine):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]
    update(engine, Guest, jane, email="old@example.com", phone="+12025550101")

    response = confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            people=[person(jane, "", None, use_new_email=True, use_new_phone=True)],
        ),
    )

    assert response.json()["contacts_saved"] == 0
    guest = load(engine, Guest, jane)
    assert (guest.email, guest.phone) == ("old@example.com", "+12025550101")


def test_a_partner_with_another_last_name_gets_their_contacts(admin_client, engine):
    home = seed_household(engine, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    ids = guest_ids(engine, home)

    response = confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            people=[
                person(ids["Jane"], "jane@example.com"),
                person(ids["John"], "john@example.com", "+12025550103"),
            ],
        ),
    )

    assert response.json()["contacts_saved"] == 2
    assert load(engine, Guest, ids["John"]).email == "john@example.com"
    assert load(engine, Guest, ids["John"]).phone == "+12025550103"


def test_the_display_name_changes_only_when_postables_is_picked(admin_client, engine):
    home = seed_household(engine, "Jane & John Doe")

    kept = confirm(
        admin_client, confirm_row(home, address=None, names_together="Jane and John Doe")
    )
    assert kept.json()["names_changed"] == 0
    assert load(engine, Household, home).display_name == "Jane & John Doe"

    changed = confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            names_together=" Jane and John Doe ",
            use_postable_name=True,
            seen_name="Jane & John Doe",
        ),
    )
    assert changed.json()["names_changed"] == 1
    assert load(engine, Household, home).display_name == "Jane and John Doe"


def test_nothing_is_created_or_deleted_and_no_guest_name_changes(admin_client, engine):
    home = seed_household(engine, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    ids = guest_ids(engine, home)
    before = counts(engine)[:2]

    confirm(
        admin_client,
        confirm_row(home, people=[person(ids["Jane"], "jane@example.com")], use_new_address=True),
    )

    assert counts(engine)[:2] == before
    jane = load(engine, Guest, ids["Jane"])
    assert (jane.first_name, jane.last_name, jane.nickname) == ("Jane", "Doe", None)


def test_every_change_is_audited_with_the_admin_and_old_and_new_values(admin_client, engine, admin):
    home = seed_household(engine, "Jane & John Doe")
    jane = guest_ids(engine, home)["Jane"]
    audit_before = len(audit_rows(engine))

    confirm(
        admin_client,
        confirm_row(
            home,
            people=[person(jane, "jane@example.com", "+12025550100")],
            names_together="Jane and John Doe",
            use_postable_name=True,
            seen_name="Jane & John Doe",
        ),
    )

    new = audit_rows(engine)[audit_before:]
    assert {r.actor for r in new} == {f"admin:{admin.id}"}
    by_table = {r.table_name: r for r in new}
    assert by_table["guest"].changes == {
        "email": [None, "jane@example.com"],
        "phone": [None, "+12025550100"],
    }
    changes = by_table["household"].changes
    assert changes["display_name"] == ["Jane & John Doe", "Jane and John Doe"]
    assert changes["address_line1"] == [None, "123 Example St"]
    assert changes["city"] == [None, "Springfield"]
    assert changes["state"] == [None, "CO"]
    assert changes["zip"] == [None, "80513"]


def test_the_response_counts_are_right(admin_client, engine):
    a = seed_household(engine, "Home A")
    b = seed_household(engine, "Home B", [("John", "Smith")])
    jane = guest_ids(engine, a)["Jane"]

    response = confirm(
        admin_client,
        confirm_row(a, n=2, people=[person(jane, "jane@example.com")]),
        confirm_row(
            b,
            n=3,
            address=None,
            names_together="Smith Home",
            use_postable_name=True,
            seen_name="Home B",
        ),
    )

    assert response.json() == {
        "addresses_saved": 1,
        "names_changed": 1,
        "contacts_saved": 1,
        "rows_applied": 2,
    }


def test_confirming_the_same_rows_again_changes_nothing(admin_client, engine):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]
    rows = [confirm_row(home, people=[person(jane, "jane@example.com", "+12025550100")])]
    confirm(admin_client, *rows)
    audit_before = len(audit_rows(engine))

    again = confirm(admin_client, *rows)

    assert again.json() == {
        "addresses_saved": 0,
        "names_changed": 0,
        "contacts_saved": 0,
        "rows_applied": 0,
    }
    assert len(audit_rows(engine)) == audit_before


# Confirm re-checks everything and is all or nothing


def test_a_row_without_an_address_saves_the_email_and_leaves_the_address(admin_client, engine):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]

    response = confirm(
        admin_client, confirm_row(home, address=None, people=[person(jane, "jane@example.com")])
    )

    assert response.status_code == 200
    assert load(engine, Household, home).address_line1 is None
    assert load(engine, Guest, jane).email == "jane@example.com"


def rejected_cases(engine):
    """Name -> (rows to send, text the message must contain, a value it must not contain)."""
    good = seed_household(engine, "Good Home")
    home = seed_household(engine, "The Does", [("Jane", "Doe")])
    other = seed_household(engine, "Other", [("John", "Smith")])
    gone = seed_household(engine, "Gone", deleted=True)
    jane = guest_ids(engine, home)["Jane"]
    john = guest_ids(engine, other)["John"]
    removed_guest = guest_ids(engine, seed_household(engine, "Third", [("Zed", "Zee")]))["Zed"]
    update(engine, Guest, removed_guest, deleted_at=datetime.now(UTC))

    def bad_address(**cells):
        return [confirm_row(home, n=3, address={**ADDRESS, **cells})]

    return good, {
        "same-household": ([confirm_row(home, n=3), confirm_row(home, n=4)], "Rows 3 and 4", ""),
        "non-us-country": (bad_address(country="SECRETLAND"), "Row 3: address country", "SECRET"),
        "unknown-state": (bad_address(state="SECRETLAND"), "Row 3: address state", "SECRET"),
        "bad-zip": (bad_address(zip="ZZSECRET"), "Row 3: address zip", "ZZSECRET"),
        "bad-email": (
            [confirm_row(home, n=3, people=[person(jane, "secret-bad")])],
            "Row 3: email",
            "secret-bad",
        ),
        "bad-phone": (
            [confirm_row(home, n=3, people=[person(jane, None, "999-SECRET")])],
            "Row 3: phone",
            "999-SECRET",
        ),
        "guest-of-another-household": (
            [confirm_row(home, n=3, people=[person(john, "john@example.com")])],
            "Row 3: guest",
            "john@example.com",
        ),
        "removed-guest": (
            [confirm_row(home, n=3, people=[person(removed_guest, "zed@example.com")])],
            "Row 3: guest",
            "zed@example.com",
        ),
        "removed-household": ([confirm_row(gone, n=3)], "Row 3: household", ""),
        "unknown-household": ([confirm_row(999_999, n=3)], "Row 3: household", ""),
        "blank-name": (
            [confirm_row(home, n=3, use_postable_name=True, names_together="  ")],
            "Row 3: name",
            "",
        ),
        "hidden-name": (
            [confirm_row(home, n=3, use_postable_name=True, names_together="Jane\u200bSECRET")],
            "Row 3: name",
            "SECRET",
        ),
        "long-name": (
            [confirm_row(home, n=3, use_postable_name=True, names_together="SECRET" * 40)],
            "Row 3: name",
            "SECRET",
        ),
        "same-guest-twice": (
            [confirm_row(home, n=3, people=[person(jane, "a@example.com"), person(jane)])],
            "Row 3: guest",
            "a@example.com",
        ),
    }


@pytest.mark.parametrize(
    "case",
    [
        "same-household",
        "non-us-country",
        "unknown-state",
        "bad-zip",
        "bad-email",
        "bad-phone",
        "guest-of-another-household",
        "removed-guest",
        "removed-household",
        "unknown-household",
        "blank-name",
        "hidden-name",
        "long-name",
        "same-guest-twice",
    ],
)
def test_a_bad_row_is_422_and_saves_nothing_even_from_the_valid_rows(
    admin_client, engine, caplog, case
):
    good, cases = rejected_cases(engine)
    rows, expected, secret = cases[case]
    valid = confirm_row(good, n=2)
    before = (counts(engine), load(engine, Household, good).address_line1)

    with caplog.at_level(logging.DEBUG):
        response = confirm(admin_client, valid, *rows)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail.startswith("Nothing was imported.")
    assert expected in detail
    assert "Row 2" not in detail
    if secret:
        assert secret not in response.text
        assert secret not in caplog.text
    assert (counts(engine), load(engine, Household, good).address_line1) == before
    assert before[1] is None


def test_more_than_1000_rows_is_422_and_saves_nothing(admin_client, engine):
    home = seed_household(engine)

    response = confirm(admin_client, *([confirm_row(home)] * (MAX_ROWS + 1)))

    assert response.status_code == 422
    assert load(engine, Household, home).address_line1 is None


def test_a_failure_midway_rolls_everything_back(admin_client, engine, monkeypatch):
    home = seed_household(engine, "Doe and Smith", [("Jane", "Doe"), ("John", "Smith")])
    ids = guest_ids(engine, home)
    real = postable_import.apply_contact
    calls = []

    def flaky(guest, contact):
        calls.append(guest.id)
        if len(calls) == 2:
            raise RuntimeError("boom")
        real(guest, contact)

    monkeypatch.setattr(postable_import, "apply_contact", flaky)
    client = TestClient(app, base_url="https://testserver", raise_server_exceptions=False)
    client.cookies.set("admin_session", admin_client.cookies["admin_session"])
    before = counts(engine)

    response = confirm(
        client,
        confirm_row(
            home,
            people=[
                person(ids["Jane"], "jane@example.com"),
                person(ids["John"], "john@example.com"),
            ],
        ),
    )

    assert response.status_code == 500
    assert len(calls) == 2
    assert load(engine, Household, home).address_line1 is None
    assert load(engine, Guest, ids["Jane"]).email is None
    assert counts(engine) == before


@pytest.mark.parametrize("big", [2**31, 10**15])
def test_an_id_too_big_for_the_database_is_422_not_a_crash(admin_client, engine, big):
    home = seed_household(engine)
    client = TestClient(app, base_url="https://testserver", raise_server_exceptions=False)
    client.cookies.set("admin_session", admin_client.cookies["admin_session"])
    source = source_of(admin_client)

    as_household = confirm(client, confirm_row(big))
    as_guest = confirm(client, confirm_row(home, people=[person(big, "a@example.com")]))
    resolved = client.post(RESOLVE, json={"row": source, "household_id": big})

    assert as_household.status_code == as_guest.status_code == 422
    assert resolved.status_code in (404, 422)


def test_confirm_refuses_a_name_another_household_already_has(admin_client, engine):
    seed_household(engine, "The Does")
    roes = seed_household(engine, "The Roes", guests=(("Richard", "Roe"),))
    before = counts(engine)

    response = confirm(
        admin_client,
        confirm_row(
            roes,
            address=None,
            use_postable_name=True,
            names_together="the does",
            seen_name="The Roes",
        ),
    )

    assert response.status_code == 422
    assert "Row 2: name is already used by another household." in response.json()["detail"]
    assert load(engine, Household, roes).display_name == "The Roes"
    assert counts(engine) == before


def test_confirm_refuses_two_rows_that_take_the_same_new_name(admin_client, engine):
    does = seed_household(engine, "The Does")
    roes = seed_household(engine, "The Roes", guests=(("Richard", "Roe"),))

    response = confirm(
        admin_client,
        confirm_row(does, address=None, use_postable_name=True, names_together="Smith Home"),
        confirm_row(roes, n=3, address=None, use_postable_name=True, names_together="Smith Home"),
    )

    assert response.status_code == 422
    assert load(engine, Household, does).display_name == "The Does"


# A value changed after the preview (#114): the import is refused, never the newer value lost.

CHANGED = "changed since the preview. Preview the file again."


def seen(**overrides) -> dict:
    """The address on file as the preview showed it."""
    address = {k: v for k, v in {**ADDRESS, **overrides}.items() if k != "country"}
    return {"line2": "", **address}


def test_an_address_added_since_the_preview_is_not_replaced(admin_client, engine):
    home = seed_household(engine)
    give_address(engine, home, line1="9 Example Rd")

    response = confirm(admin_client, confirm_row(home, seen_address=None))

    assert response.status_code == 422
    assert response.json() == {"detail": f"Nothing was imported. Row 2: address {CHANGED}"}
    assert load(engine, Household, home).address_line1 == "9 Example Rd"


def test_an_address_changed_since_the_preview_is_not_replaced(admin_client, engine):
    home = seed_household(engine)
    give_address(engine, home, line1="10 Example Rd")

    response = confirm(
        admin_client,
        confirm_row(home, use_new_address=True, seen_address=seen(line1="9 Example Rd")),
    )

    assert response.status_code == 422
    assert "address changed" in response.json()["detail"]
    assert load(engine, Household, home).address_line1 == "10 Example Rd"


@pytest.mark.parametrize(
    ("field", "stored", "sent"),
    [
        ("email", "newer@example.com", "postable@example.com"),
        ("phone", "+12025550111", "+12025550122"),
    ],
)
def test_a_contact_changed_since_the_preview_is_not_replaced(
    admin_client, engine, field, stored, sent
):
    home = seed_household(engine)
    jane = guest_ids(engine, home)["Jane"]
    update(engine, Guest, jane, **{field: stored})
    one = {**person(jane, **{field: sent}), f"use_new_{field}": True, f"seen_{field}": None}

    response = confirm(admin_client, confirm_row(home, address=None, people=[one]))

    assert response.status_code == 422
    assert response.json() == {"detail": f"Nothing was imported. Row 2: {field} {CHANGED}"}
    assert getattr(load(engine, Guest, jane), field) == stored


def test_a_name_changed_since_the_preview_is_not_replaced(admin_client, engine):
    home = seed_household(engine, name="The Newer Does")

    response = confirm(
        admin_client,
        confirm_row(
            home,
            address=None,
            use_postable_name=True,
            names_together="Jane & John Doe",
            seen_name="The Does",
        ),
    )

    assert response.status_code == 422
    assert response.json() == {"detail": f"Nothing was imported. Row 2: name {CHANGED}"}
    assert load(engine, Household, home).display_name == "The Newer Does"


def test_a_change_to_a_value_the_row_does_not_write_is_fine(admin_client, engine):
    home = seed_household(engine, name="The Newer Does")
    jane = guest_ids(engine, home)["Jane"]
    update(engine, Guest, jane, phone="+12025550111")

    response = confirm(
        admin_client,
        confirm_row(home, people=[person(jane, email="jane@example.com")], seen_name="The Does"),
    )

    assert response.status_code == 200
    assert load(engine, Guest, jane).phone == "+12025550111"
