"""Helpers for the audit log that the `audit_row()` trigger writes (D14)."""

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
