"""Shared pieces for the table models: constraint naming and common column types."""

from enum import Enum as PyEnum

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


def now_column() -> Column:
    """A `timestamptz not null default now()` column, e.g. `created_at`."""
    return Column(TIMESTAMPTZ, nullable=False, server_default=text("now()"))


def values_check(column: str, enum_class: type[PyEnum]) -> str:
    """SQL for a CHECK limiting a text column to an enum's values (not a Postgres enum).

    Adding a value later is a one-line constraint change instead of `ALTER TYPE`.
    """
    values = ", ".join(f"'{member.value}'" for member in enum_class)
    return f"{column} IN ({values})"
