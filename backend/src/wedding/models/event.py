from datetime import datetime
from enum import StrEnum

from sqlalchemy import CheckConstraint, Text, text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, created_at_column, values_check


class Audience(StrEnum):
    everyone = "everyone"
    invited = "invited"


class Event(SQLModel, table=True):
    """A gathering on the wedding weekend. Invited-only events list guests in `event_invitee`."""

    __tablename__ = "event"
    __table_args__ = (CheckConstraint(values_check("audience", Audience), name="audience_valid"),)

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(sa_type=Text)
    starts_at: datetime = Field(sa_type=TIMESTAMPTZ)
    location: str | None = Field(default=None, sa_type=Text)
    description: str | None = Field(default=None, sa_type=Text)
    audience: Audience = Field(
        default=Audience.everyone,
        sa_type=Text,
        sa_column_kwargs={"server_default": Audience.everyone.value},
    )
    rsvp_enabled: bool
    allows_maybe: bool = Field(default=False, sa_column_kwargs={"server_default": text("false")})
    created_at: datetime | None = Field(default=None, sa_column=created_at_column())
    deleted_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)


class EventInvitee(SQLModel, table=True):
    """Who is invited to an invited-only event. Per guest, not per household."""

    __tablename__ = "event_invitee"

    event_id: int = Field(foreign_key="event.id", ondelete="CASCADE", primary_key=True)
    guest_id: int = Field(foreign_key="guest.id", ondelete="CASCADE", primary_key=True)
