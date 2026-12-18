from enum import StrEnum

from sqlalchemy import CheckConstraint, Text
from sqlmodel import Field, SQLModel

from wedding.models.base import values_check


class RsvpStatus(StrEnum):
    yes = "yes"
    no = "no"
    maybe = "maybe"


class RsvpResponse(SQLModel, table=True):
    """One answer per guest per event. Changing an answer overwrites it."""

    __tablename__ = "rsvp_response"
    __table_args__ = (CheckConstraint(values_check("status", RsvpStatus), name="status_valid"),)

    guest_id: int = Field(foreign_key="guest.id", ondelete="CASCADE", primary_key=True)
    event_id: int = Field(foreign_key="event.id", ondelete="CASCADE", primary_key=True)
    # PII: it reveals who is coming.
    status: RsvpStatus = Field(sa_type=Text)
