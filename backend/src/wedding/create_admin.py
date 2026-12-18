"""Create an admin account: `python -m wedding.create_admin <email>`.

The password is prompted for twice, never passed as an argument, so it stays out of shell
history. Runs in any environment: production admins are created the same way.
"""

import argparse
import sys
from getpass import getpass

from sqlmodel import Session, select

from wedding.auth import hash_password, normalize_email
from wedding.db import get_engine
from wedding.models import AdminUser

MIN_PASSWORD_LENGTH = 12


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Create an admin account.")
    parser.add_argument("email", help="The admin's email address (stored lowercase).")
    email = normalize_email(parser.parse_args(argv).email)

    with Session(get_engine()) as session:
        if session.exec(select(AdminUser).where(AdminUser.email == email)).first():
            raise SystemExit(f"An admin with email {email!r} already exists.")

        password = getpass("Password: ")
        if len(password) < MIN_PASSWORD_LENGTH:
            raise SystemExit(f"The password must be at least {MIN_PASSWORD_LENGTH} characters.")
        if getpass("Password again: ") != password:
            raise SystemExit("The passwords don't match.")

        session.add(AdminUser(email=email, password_hash=hash_password(password)))
        session.commit()
    print(f"Created admin {email}.")


if __name__ == "__main__":
    main(sys.argv[1:])
