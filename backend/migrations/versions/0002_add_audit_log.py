"""add audit log

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-18 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0002"
down_revision: str | Sequence[str] | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# Hand-written: Alembic autogenerate doesn't see functions or triggers. If this file is ever
# regenerated, re-add the op.execute() calls in upgrade() and downgrade().
# One generic function, attached to each tracked table by an AFTER row trigger whose
# arguments name that table's primary-key columns, e.g. audit_row('guest_id', 'event_id').
AUDIT_ROW_FUNCTION = """
CREATE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql
-- to_jsonb() formats timestamps in the session's time zone; pin it so the log is in UTC.
SET timezone = 'UTC'
AS $$
DECLARE
    old_row jsonb := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
    new_row jsonb := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END;
    pk jsonb := '{}';
    pk_column text;
    diff jsonb;
    row_data jsonb := coalesce(new_row, old_row);
    household integer;
    -- Set per transaction by wedding.audit.set_audit_actor(); unset means a system change.
    actor text := coalesce(nullif(current_setting('wedding.audit_actor', true), ''), 'system');
BEGIN
    -- The household the change belongs to, so an erasure can purge it. Null for events,
    -- and for an answer or invite whose guest a cascade has already removed.
    IF TG_TABLE_NAME = 'household' THEN
        household := (row_data ->> 'id')::integer;
    ELSIF row_data ? 'household_id' THEN
        household := (row_data ->> 'household_id')::integer;
    ELSIF row_data ? 'guest_id' THEN
        SELECT g.household_id INTO household FROM guest g
        WHERE g.id = (row_data ->> 'guest_id')::integer;
    END IF;

    FOREACH pk_column IN ARRAY TG_ARGV LOOP
        pk := pk || jsonb_build_object(pk_column, row_data -> pk_column);
    END LOOP;

    IF TG_OP = 'INSERT' THEN
        diff := new_row;
    ELSIF TG_OP = 'DELETE' THEN
        diff := old_row;
    ELSE
        -- {field: [old, new]} for the fields that changed; nothing is logged if none did.
        SELECT jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value))
        INTO diff
        FROM jsonb_each(new_row) n
        JOIN jsonb_each(old_row) o USING (key)
        WHERE n.value IS DISTINCT FROM o.value;
        IF diff IS NULL THEN
            RETURN NULL;
        END IF;
    END IF;

    INSERT INTO audit_log (table_name, row_pk, action, actor, household_id, changes)
    VALUES (TG_TABLE_NAME, pk, lower(TG_OP), actor, household, diff);
    RETURN NULL;
END
$$
"""

# Table -> its primary-key columns.
TRACKED_TABLES = {
    "household": ("id",),
    "guest": ("id",),
    "event": ("id",),
    "event_invitee": ("event_id", "guest_id"),
    "rsvp_response": ("guest_id", "event_id"),
    "photo": ("id",),
}


def audit_trigger(table: str, pk_columns: tuple[str, ...]) -> str:
    arguments = ", ".join(f"'{column}'" for column in pk_columns)
    return (
        f"CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON {table} "
        f"FOR EACH ROW EXECUTE FUNCTION audit_row({arguments})"
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "audit_log",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("table_name", sa.Text(), nullable=False),
        sa.Column("row_pk", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("actor", sa.Text(), nullable=False),
        sa.Column("household_id", sa.Integer(), nullable=True),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint(
            "action IN ('insert', 'update', 'delete')", name=op.f("ck_audit_log_action_valid")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_log")),
    )
    op.create_index(op.f("ix_audit_log_household_id"), "audit_log", ["household_id"], unique=False)
    op.execute(AUDIT_ROW_FUNCTION)
    for table, pk_columns in TRACKED_TABLES.items():
        op.execute(audit_trigger(table, pk_columns))


def downgrade() -> None:
    """Downgrade schema."""
    for table in TRACKED_TABLES:
        op.execute(f"DROP TRIGGER audit_row ON {table}")
    op.execute("DROP FUNCTION audit_row()")
    op.drop_index(op.f("ix_audit_log_household_id"), table_name="audit_log")
    op.drop_table("audit_log")
