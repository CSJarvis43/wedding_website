"""`python -m wedding.create_admin <email>` creates one of the admin accounts."""

import pytest
from sqlalchemy import text

from wedding import create_admin
from wedding.auth import verify_password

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
