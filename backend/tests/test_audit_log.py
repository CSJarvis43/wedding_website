"""The audit_log table and the trigger that fills it, tested against the real schema."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError


def test_an_unknown_action_is_rejected(conn):
    with pytest.raises(IntegrityError):
        conn.execute(
            text(
                "insert into audit_log (table_name, row_pk, action, actor, changes) "
                "values ('guest', '{\"id\": 1}', 'upsert', 'system', '{}')"
            )
        )
