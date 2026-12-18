"""Shared pieces for the table models: constraint naming and common column types."""

from sqlalchemy import Column, DateTime, text
from sqlmodel import SQLModel

# Stable constraint names, so Alembic autogenerate never churns on generated ones.
# CHECK constraints must be given an explicit name; it becomes ck_<table>_<name>.
SQLModel.metadata.naming_convention = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

# Timestamps are timestamptz, stored in UTC (docs/data-model.md, Conventions).
TIMESTAMPTZ = DateTime(timezone=True)


def created_at_column() -> Column:
    """`created_at timestamptz not null default now()`."""
    return Column(TIMESTAMPTZ, nullable=False, server_default=text("now()"))
