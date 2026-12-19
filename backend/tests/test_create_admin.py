"""`python -m wedding.create_admin <email>` creates one of the admin accounts."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, make_url, text
from sqlalchemy.exc import OperationalError
from sqlmodel import Session

from wedding import auth, create_admin
from wedding.auth import SESSION_COOKIE, hash_password, hash_token, verify_password
from wedding.db import get_engine
from wedding.main import app
from wedding.settings import get_settings

PASSWORD = "correct horse battery"


def answer_prompts(monkeypatch, *answers: str) -> None:
    replies = iter(answers)
    monkeypatch.setattr(create_admin, "getpass", lambda prompt="": next(replies))


def admins(conn) -> list[tuple[str, str]]:
    return [tuple(row) for row in conn.execute(text("select email, password_hash from admin_user"))]


def test_creates_an_admin_with_a_lowercase_email_and_a_hashed_password(conn, monkeypatch):
    answer_prompts(monkeypatch, PASSWORD, PASSWORD)

    create_admin.main(["Admin@Example.com"])

    [(email, password_hash)] = admins(conn)
    assert email == "admin@example.com"
    assert verify_password(password_hash, PASSWORD)


def test_refuses_a_duplicate_email(conn, monkeypatch):
    answer_prompts(monkeypatch, PASSWORD, PASSWORD, PASSWORD, PASSWORD)
    create_admin.main(["admin@example.com"])

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["ADMIN@example.com"])

    assert exit_info.value.code != 0
    assert len(admins(conn)) == 1


def test_refuses_passwords_that_do_not_match(conn, monkeypatch):
    answer_prompts(monkeypatch, PASSWORD, "something else entirely")

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["admin@example.com"])

    assert exit_info.value.code != 0
    assert admins(conn) == []


def test_refuses_a_password_shorter_than_12_characters(conn, monkeypatch):
    answer_prompts(monkeypatch, "short-pass1", "short-pass1")

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["admin@example.com"])

    assert exit_info.value.code != 0
    assert admins(conn) == []


# --reset

NEW_PASSWORD = "a brand new passphrase"
OTHER = "other@example.com"


def add_admin(conn, email: str, password: str = PASSWORD) -> int:
    return conn.execute(
        text("insert into admin_user (email, password_hash) values (:e, :h) returning id"),
        {"e": email, "h": hash_password(password)},
    ).scalar_one()


def add_session(conn, admin_id: int, token: str) -> None:
    conn.execute(
        text(
            "insert into admin_session (id, admin_user_id, expires_at)"
            " values (:id, :admin, now() + interval '1 day')"
        ),
        {"id": hash_token(token), "admin": admin_id},
    )


def password_hash(conn, email: str) -> str:
    return conn.execute(
        text("select password_hash from admin_user where email = :e"), {"e": email}
    ).scalar_one()


def session_owners(conn) -> list[int]:
    return sorted(conn.execute(text("select admin_user_id from admin_session")).scalars())


def test_reset_sets_a_new_password(conn, monkeypatch):
    add_admin(conn, "admin@example.com")
    answer_prompts(monkeypatch, NEW_PASSWORD, NEW_PASSWORD)

    create_admin.main(["ADMIN@example.com", "--reset"])

    stored = password_hash(conn, "admin@example.com")
    assert verify_password(stored, NEW_PASSWORD)
    assert not verify_password(stored, PASSWORD)


def test_reset_ends_only_that_admins_sessions(conn, monkeypatch, capsys):
    admin_id = add_admin(conn, "admin@example.com")
    other_id = add_admin(conn, OTHER)
    add_session(conn, admin_id, "admin-laptop")
    add_session(conn, admin_id, "admin-phone")
    add_session(conn, other_id, "other-laptop")
    answer_prompts(monkeypatch, NEW_PASSWORD, NEW_PASSWORD)

    create_admin.main(["admin@example.com", "--reset"])

    assert session_owners(conn) == [other_id]
    assert "ended 2 sessions" in capsys.readouterr().out


def test_after_a_reset_old_session_cookies_are_rejected(conn, monkeypatch):
    admin_id = add_admin(conn, "admin@example.com")
    other_id = add_admin(conn, OTHER)
    add_session(conn, admin_id, "admin-laptop")
    add_session(conn, other_id, "other-laptop")
    answer_prompts(monkeypatch, NEW_PASSWORD, NEW_PASSWORD)

    create_admin.main(["admin@example.com", "--reset"])

    with TestClient(app, base_url="https://testserver") as client:
        client.cookies.set(SESSION_COOKIE, "admin-laptop")
        assert client.get("/api/admin/me").status_code == 401
        client.cookies.set(SESSION_COOKIE, "other-laptop")
        assert client.get("/api/admin/me").status_code == 200


def test_reset_of_an_unknown_email_exits_without_prompting(conn, monkeypatch):
    other_id = add_admin(conn, OTHER)
    add_session(conn, other_id, "other-laptop")
    before = password_hash(conn, OTHER)

    def no_prompt(prompt=""):
        raise AssertionError("prompted for a password")

    monkeypatch.setattr(create_admin, "getpass", no_prompt)

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["nobody@example.com", "--reset"])

    assert exit_info.value.code != 0
    assert password_hash(conn, OTHER) == before
    assert session_owners(conn) == [other_id]


@pytest.mark.parametrize(
    "answers",
    [("short-pass1", "short-pass1"), (NEW_PASSWORD, "a different passphrase")],
    ids=["too-short", "mismatched"],
)
def test_a_rejected_new_password_changes_nothing(conn, monkeypatch, answers):
    admin_id = add_admin(conn, "admin@example.com")
    add_session(conn, admin_id, "admin-laptop")
    before = password_hash(conn, "admin@example.com")
    answer_prompts(monkeypatch, *answers)

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["admin@example.com", "--reset"])

    assert exit_info.value.code != 0
    assert password_hash(conn, "admin@example.com") == before
    assert session_owners(conn) == [admin_id]


def test_creating_an_existing_admin_points_to_reset(conn, monkeypatch):
    add_admin(conn, "admin@example.com")
    answer_prompts(monkeypatch, NEW_PASSWORD, NEW_PASSWORD)

    with pytest.raises(SystemExit) as exit_info:
        create_admin.main(["admin@example.com"])

    assert "--reset" in str(exit_info.value.code)
    assert verify_password(password_hash(conn, "admin@example.com"), PASSWORD)


# A reset racing a login


def test_a_login_fails_if_a_reset_lands_during_its_password_check(
    conn, migrated_database, monkeypatch
):
    add_admin(conn, "admin@example.com")
    real_verify = auth.verify_password

    def verify_then_reset(stored, password):
        result = real_verify(stored, password)
        # The reset commits while this login is still hashing the old password.
        conn.execute(
            text("update admin_user set password_hash = :h"), {"h": hash_password(NEW_PASSWORD)}
        )
        return result

    monkeypatch.setattr(auth, "verify_password", verify_then_reset)
    engine = create_engine(migrated_database)
    try:
        with Session(engine) as session:
            assert auth.authenticate(session, "admin@example.com", PASSWORD) is None
    finally:
        engine.dispose()
    assert verify_password(password_hash(conn, "admin@example.com"), NEW_PASSWORD)


def test_a_successful_login_holds_the_admin_row_until_it_commits(conn, migrated_database):
    add_admin(conn, "admin@example.com")
    engine = create_engine(migrated_database)
    try:
        with Session(engine) as session:
            assert auth.authenticate(session, "admin@example.com", PASSWORD) is not None
            # A reset would wait here, then end the session this login is about to create.
            with pytest.raises(OperationalError, match="could not obtain lock"):
                conn.execute(text("select id from admin_user for update nowait"))
            session.rollback()
    finally:
        engine.dispose()


def test_reset_waits_for_a_login_holding_the_admin_row(conn, migrated_database, monkeypatch):
    admin_id = add_admin(conn, "admin@example.com")
    add_session(conn, admin_id, "admin-laptop")
    before = password_hash(conn, "admin@example.com")
    url = make_url(migrated_database).update_query_dict({"options": "-c lock_timeout=200"})
    monkeypatch.setenv("DATABASE_URL", url.render_as_string(hide_password=False))
    get_settings.cache_clear()
    get_engine.cache_clear()
    answer_prompts(monkeypatch, NEW_PASSWORD, NEW_PASSWORD)
    holder = create_engine(migrated_database)
    try:
        with holder.connect() as login:
            login.execute(text("select id from admin_user for update"))

            with pytest.raises(OperationalError, match="lock timeout"):
                create_admin.main(["admin@example.com", "--reset"])

            login.rollback()
    finally:
        holder.dispose()
    assert password_hash(conn, "admin@example.com") == before
    assert session_owners(conn) == [admin_id]
