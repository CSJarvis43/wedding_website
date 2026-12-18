from alembic import command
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
}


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


def test_models_match_the_migration(migrated_database, alembic_config):
    # Raises if autogenerate would produce any change, i.e. models and migration disagree.
    command.check(alembic_config)
