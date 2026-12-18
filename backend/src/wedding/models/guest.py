from datetime import datetime

from sqlalchemy import Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, created_at_column


class Guest(SQLModel, table=True):
    """A person in a household. Name lookup matches against guests."""

    __tablename__ = "guest"

    id: int | None = Field(default=None, primary_key=True)
    household_id: int = Field(foreign_key="household.id", ondelete="CASCADE")
    # PII.
    first_name: str = Field(sa_type=Text)
    last_name: str = Field(sa_type=Text)
    nickname: str | None = Field(default=None, sa_type=Text)
    added_by_household: bool = Field(
        default=False, sa_column_kwargs={"server_default": text("false")}
    )
    dietary_notes: str | None = Field(default=None, sa_type=Text)
    created_at: datetime | None = Field(default=None, sa_column=created_at_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
