from datetime import datetime
from enum import StrEnum

from sqlalchemy import BigInteger, CheckConstraint, Text
from sqlmodel import Field, SQLModel

from wedding.models.base import TIMESTAMPTZ, now_column, values_check


class PhotoStatus(StrEnum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"


class Photo(SQLModel, table=True):
    """A guest upload, stored in the private R2 bucket under `r2_key`."""

    __tablename__ = "photo"
    __table_args__ = (
        CheckConstraint(values_check("status", PhotoStatus), name="status_valid"),
        CheckConstraint("size_bytes > 0", name="size_positive"),
        CheckConstraint("left(content_type, 6) = 'image/'", name="content_type_image"),
    )

    id: int | None = Field(default=None, primary_key=True)
    # The uploader.
    household_id: int = Field(foreign_key="household.id", ondelete="CASCADE", index=True)
    # PII: it points to the photo.
    r2_key: str = Field(sa_type=Text, unique=True)
    content_type: str = Field(sa_type=Text)
    size_bytes: int = Field(sa_type=BigInteger)
    uploaded_at: datetime | None = Field(default=None, sa_column=now_column())
    status: PhotoStatus = Field(
        default=PhotoStatus.pending,
        sa_type=Text,
        sa_column_kwargs={"server_default": PhotoStatus.pending.value},
    )
    reviewed_at: datetime | None = Field(default=None, sa_type=TIMESTAMPTZ)
    reviewed_by: int | None = Field(
        default=None, foreign_key="admin_user.id", ondelete="SET NULL", index=True
    )
