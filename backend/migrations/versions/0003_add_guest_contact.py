"""add guest contact

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-21 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("guest", sa.Column("email", sa.Text(), nullable=True))
    op.add_column("guest", sa.Column("phone", sa.Text(), nullable=True))
    op.create_check_constraint(op.f("ck_guest_email_lowercase"), "guest", "email = lower(email)")
    op.create_check_constraint(
        op.f("ck_guest_email_length"), "guest", "char_length(email) BETWEEN 3 AND 254"
    )
    op.create_check_constraint(
        op.f("ck_guest_phone_e164"), "guest", "phone ~ '^\\+[1-9][0-9]{6,14}$'"
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f("ck_guest_phone_e164"), "guest", type_="check")
    op.drop_constraint(op.f("ck_guest_email_length"), "guest", type_="check")
    op.drop_constraint(op.f("ck_guest_email_lowercase"), "guest", type_="check")
    op.drop_column("guest", "phone")
    op.drop_column("guest", "email")
