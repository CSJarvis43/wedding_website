from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import BigInteger, CheckConstraint, Column, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from wedding.models.base import now_column, values_check


class AuditAction(StrEnum):
    insert = "insert"
    update = "update"
    delete = "delete"


class AuditLog(SQLModel, table=True):
    """One change to a tracked table, written by the session callbacks in `wedding.audit` (D15).

    Polymorphic: `table_name` and `row_pk` name the changed row, so there's no foreign key.
    `household_id` has none either, so the row outlives a household until an erasure purges it.
    """

    __tablename__ = "audit_log"
    __table_args__ = (CheckConstraint(values_check("action", AuditAction), name="action_valid"),)

    id: int | None = Field(default=None, sa_type=BigInteger, primary_key=True)
    occurred_at: datetime | None = Field(default=None, sa_column=now_column())
    table_name: str = Field(sa_type=Text)
    # The changed row's primary key, e.g. {"id": 3} or {"guest_id": 1, "event_id": 2}.
    row_pk: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    action: AuditAction = Field(sa_type=Text)
    # "system", "admin:<id>" or "household:<id>", never a name (see wedding.audit).
    actor: str = Field(sa_type=Text)
    household_id: int | None = Field(default=None, index=True)
    # PII: copies of the changed values. The full row for insert and delete,
    # {field: [old, new]} for update.
    changes: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
