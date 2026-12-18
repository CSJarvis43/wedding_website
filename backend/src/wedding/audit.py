"""Helpers for the audit log that the `audit_row()` trigger writes (D15)."""

import re

from sqlalchemy import Connection, text
from sqlmodel import Session

# The trigger reads this setting; see migrations/versions/0002_add_audit_log.py.
ACTOR_SETTING = "wedding.audit_actor"

# A role and an ID, never a name, so no personal data lands in audit_log.actor.
ACTOR = re.compile(r"system|(admin|household):[1-9][0-9]*")


def set_audit_actor(session: Session | Connection, actor: str) -> None:
    """Record `actor` on every audited change for the rest of the current transaction.

    The setting is transaction-local, so it never leaks to the next request that reuses
    the pooled connection. Changes made with no actor set are recorded as `system`.
    """
    if not ACTOR.fullmatch(actor):
        raise ValueError("An audit actor must be 'system', 'admin:<id>' or 'household:<id>'.")
    session.execute(
        text("select set_config(:setting, :actor, true)"),
        {"setting": ACTOR_SETTING, "actor": actor},
    )


def erase_household(session: Session, household_id: int) -> None:
    """Permanently delete a household and every audit row about it, for an erasure request.

    The delete cascades to its guests, their answers and invites, and its photo rows, and the
    audit trigger logs each of those. The purge runs after, in the same transaction, so it
    removes those rows too. An answer or invite logged after its guest was gone has no
    household_id, so rows naming one of the household's guests are matched as well.

    Only the database: deleting the household's photos from R2 comes first, in the caller.
    Doesn't commit, so the caller decides.
    """
    guests = list(
        session.execute(
            text("select id from guest where household_id = :h"), {"h": household_id}
        ).scalars()
    )
    session.execute(text("delete from household where id = :h"), {"h": household_id})
    session.execute(
        text(
            "delete from audit_log where household_id = :h"
            " or (table_name = 'guest' and (row_pk ->> 'id')::int = any(:g))"
            " or (row_pk ->> 'guest_id')::int = any(:g)"
        ),
        {"h": household_id, "g": guests},
    )
