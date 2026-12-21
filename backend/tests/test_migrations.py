import pytest
from alembic import command
from alembic.util.exc import CommandError
from sqlalchemy import create_engine, inspect

CORE_TABLES = {
    "household",
    "guest",
    "event",
    "event_invitee",
    "rsvp_response",
    "photo",
    "admin_user",
    "admin_session",
    "audit_log",
    "registry_item",
    "registry_claim",
}
REGISTRY_TABLES = {"registry_item", "registry_claim"}


def table_names(url: str) -> set[str]:
    engine = create_engine(url)
    try:
        return set(inspect(engine).get_table_names()) - {"alembic_version"}
    finally:
        engine.dispose()


def test_upgrade_head_creates_the_core_tables(migrated_database):
    assert table_names(migrated_database) == CORE_TABLES


def test_downgrade_base_removes_them(migrated_database, alembic_config):
    command.downgrade(alembic_config, "base")

    assert table_names(migrated_database) == set()


def function_names(url: str) -> set[str]:
    engine = create_engine(url)
    try:
        with engine.connect() as connection:
            rows = connection.exec_driver_sql(
                "select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace"
                " where n.nspname = 'public'"
            )
            return {row[0] for row in rows}
    finally:
        engine.dispose()


@pytest.mark.parametrize("function", ["rsvp_response_rules"])
def test_downgrade_base_also_removes_the_trigger_functions(
    migrated_database, alembic_config, function
):
    assert function in function_names(migrated_database)

    command.downgrade(alembic_config, "base")

    assert function not in function_names(migrated_database)


def test_models_match_the_migration(migrated_database, alembic_config):
    # Raises if autogenerate would produce any change, i.e. models and migration disagree.
    command.check(alembic_config)


def test_check_notices_a_changed_server_default(migrated_database, alembic_config):
    engine = create_engine(migrated_database)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "alter table household alter column plus_one_allowance set default 5"
        )
    engine.dispose()

    with pytest.raises(CommandError):
        command.check(alembic_config)


@pytest.mark.parametrize(
    ("table", "column"),
    [
        ("guest", "household_id"),
        ("photo", "household_id"),
        ("photo", "reviewed_by"),
        ("admin_session", "admin_user_id"),
        ("registry_claim", "item_id"),
        ("registry_claim", "household_id"),
    ],
)
def test_foreign_keys_that_cascade_are_indexed(migrated_database, table, column):
    engine = create_engine(migrated_database)
    try:
        indexes = inspect(engine).get_indexes(table)
    finally:
        engine.dispose()

    assert [column] in [index["column_names"] for index in indexes]


def test_downgrade_to_0001_removes_the_audit_log_and_registry(migrated_database, alembic_config):
    command.downgrade(alembic_config, "0001")

    assert table_names(migrated_database) == CORE_TABLES - {"audit_log"} - REGISTRY_TABLES


def test_downgrade_to_0002_removes_only_the_registry_tables(migrated_database, alembic_config):
    command.downgrade(alembic_config, "0002")

    assert table_names(migrated_database) == CORE_TABLES - REGISTRY_TABLES
