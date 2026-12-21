from datetime import datetime

from sqlalchemy import CheckConstraint, Index, Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, now_column


class RegistryItem(SQLModel, table=True):
    """A gift the couple wants. Public content. Soft-deleted with `deleted_at`."""

    __tablename__ = "registry_item"
    __table_args__ = (
        CheckConstraint("length(trim(name)) between 1 and 200", name="name_length"),
        CheckConstraint("note is null or length(note) <= 1000", name="note_length"),
        CheckConstraint("price_cents is null or price_cents >= 0", name="price_nonneg"),
        CheckConstraint(
            "store_url ~ '^https?://' and length(store_url) <= 2000", name="store_url_http"
        ),
        CheckConstraint(
            "image_url is null or (image_url ~ '^https?://' and length(image_url) <= 2000)",
            name="image_url_http",
        ),
        CheckConstraint("quantity_desired >= 1", name="quantity_desired_positive"),
        # The public list: active items in display order.
        Index(
            "ix_registry_item_position_id",
            "position",
            "id",
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(sa_type=Text)
    note: str | None = Field(default=None, sa_type=Text)
    # Display only, in US dollars.
    price_cents: int | None = Field(default=None)
    store_url: str = Field(sa_type=Text)
    image_url: str | None = Field(default=None, sa_type=Text)
    quantity_desired: int
    # Display order, ascending, then id.
    position: int = Field(default=0, sa_column_kwargs={"server_default": text("0")})
    created_at: datetime | None = Field(default=None, sa_column=now_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)


class RegistryClaim(SQLModel, table=True):
    """One household's (or an admin's) promise to give some units of an item.

    PII: it reveals who is giving what. A null `household_id` is an admin's "mark covered".
    What's claimed and left is always summed from these rows, never stored.
    """

    __tablename__ = "registry_claim"
    __table_args__ = (CheckConstraint("quantity >= 1", name="quantity_positive"),)

    id: int | None = Field(default=None, primary_key=True)
    item_id: int = Field(foreign_key="registry_item.id", ondelete="CASCADE", index=True)
    household_id: int | None = Field(
        default=None, foreign_key="household.id", ondelete="CASCADE", index=True
    )
    quantity: int
    created_at: datetime | None = Field(default=None, sa_column=now_column())
