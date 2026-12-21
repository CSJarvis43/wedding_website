"""add registry

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-21 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "registry_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("price_cents", sa.Integer(), nullable=True),
        sa.Column("store_url", sa.Text(), nullable=False),
        sa.Column("image_url", sa.Text(), nullable=True),
        sa.Column("quantity_desired", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "length(trim(name)) between 1 and 200", name=op.f("ck_registry_item_name_length")
        ),
        sa.CheckConstraint(
            "note is null or length(note) <= 1000", name=op.f("ck_registry_item_note_length")
        ),
        sa.CheckConstraint(
            "price_cents is null or price_cents >= 0", name=op.f("ck_registry_item_price_nonneg")
        ),
        sa.CheckConstraint(
            "store_url ~ '^https?://' and length(store_url) <= 2000",
            name=op.f("ck_registry_item_store_url_http"),
        ),
        sa.CheckConstraint(
            "image_url is null or (image_url ~ '^https?://' and length(image_url) <= 2000)",
            name=op.f("ck_registry_item_image_url_http"),
        ),
        sa.CheckConstraint(
            "quantity_desired >= 1", name=op.f("ck_registry_item_quantity_desired_positive")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_registry_item")),
    )
    op.create_index(
        "ix_registry_item_position_id",
        "registry_item",
        ["position", "id"],
        unique=False,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_table(
        "registry_claim",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("household_id", sa.Integer(), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("quantity >= 1", name=op.f("ck_registry_claim_quantity_positive")),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["household.id"],
            name=op.f("fk_registry_claim_household_id_household"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["item_id"],
            ["registry_item.id"],
            name=op.f("fk_registry_claim_item_id_registry_item"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_registry_claim")),
    )
    op.create_index(
        op.f("ix_registry_claim_household_id"), "registry_claim", ["household_id"], unique=False
    )
    op.create_index(op.f("ix_registry_claim_item_id"), "registry_claim", ["item_id"], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f("ix_registry_claim_item_id"), table_name="registry_claim")
    op.drop_index(op.f("ix_registry_claim_household_id"), table_name="registry_claim")
    op.drop_table("registry_claim")
    op.drop_index(
        "ix_registry_item_position_id",
        table_name="registry_item",
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.drop_table("registry_item")
