"""Create an admin account, or reset its password.

    python -m wedding.create_admin <email>            # create
    python -m wedding.create_admin <email> --reset    # new password, logs out everywhere

The password is prompted for twice, never passed as an argument, so it stays out of shell
history. Runs in any environment: production admins are managed the same way.
"""

import argparse
import sys
from getpass import getpass

from sqlmodel import Session, col, delete, select

from wedding.auth import hash_password, normalize_email
from wedding.db import get_engine
from wedding.models import AdminSession, AdminUser

MIN_PASSWORD_LENGTH = 12


def prompt_new_password() -> str:
    """Ask for a password twice. Exits if it's too short or the two don't match."""
    password = getpass("Password: ")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise SystemExit(f"The password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if getpass("Password again: ") != password:
        raise SystemExit("The passwords don't match.")
    return password


def create(session: Session, email: str) -> None:
    if session.exec(select(AdminUser).where(AdminUser.email == email)).first():
        raise SystemExit(
            f"An admin with email {email!r} already exists. Use --reset to change its password."
        )
    password = prompt_new_password()
    session.add(AdminUser(email=email, password_hash=hash_password(password)))
    session.commit()
    print(f"Created admin {email}.")


def reset(session: Session, email: str) -> None:
    admin = session.exec(select(AdminUser).where(AdminUser.email == email)).first()
    if admin is None:
        raise SystemExit(f"There's no admin with email {email!r}.")
    password = prompt_new_password()
    admin.password_hash = hash_password(password)
    # Log out everywhere, in the same transaction: a stolen session stops working too.
    ended = session.exec(delete(AdminSession).where(col(AdminSession.admin_user_id) == admin.id))
    session.commit()
    print(f"Reset the password for {email} and ended {ended.rowcount} sessions.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Create an admin account, or reset its password.")
    parser.add_argument("email", help="The admin's email address (stored lowercase).")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Set a new password for an existing admin and end all of their sessions.",
    )
    args = parser.parse_args(argv)
    email = normalize_email(args.email)

    with Session(get_engine()) as session:
        if args.reset:
            reset(session, email)
        else:
            create(session, email)


if __name__ == "__main__":
    main(sys.argv[1:])
