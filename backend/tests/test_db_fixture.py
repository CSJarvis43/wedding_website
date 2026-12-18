from pathlib import Path

import pytest
from pg_helpers import (
    BACKEND_DIR,
    PostgresTestSettings,
    assert_is_test_database,
    reset_schema,
    worktree_database_url,
)
from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import make_url


def table_names(url: str) -> set[str]:
    engine = create_engine(url)
    try:
        return set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


def test_fixture_yields_an_empty_database(test_database):
    assert table_names(test_database) == set()


def test_reset_schema_removes_existing_tables(test_database):
    engine = create_engine(test_database)
    with engine.begin() as connection:
        connection.exec_driver_sql("create table leftover (id int)")
    engine.dispose()
    assert "leftover" in table_names(test_database)

    reset_schema(test_database)

    assert table_names(test_database) == set()


@pytest.mark.parametrize(
    "name", ["wedding", "wedding_test_old", "", 'bad"name_test', "Wedding_test"]
)
def test_refuses_a_database_not_named_for_tests(name):
    url = f"postgresql+psycopg://jane:pw@localhost:5432/{name}"

    with pytest.raises(ValueError, match="_test"):
        assert_is_test_database(url)


def test_refuses_a_url_that_overrides_the_database_in_its_query():
    # The psycopg dialect applies ?dbname= after the URL's own database, so the name check
    # alone would pass this URL while it connects to the dev database.
    url = "postgresql+psycopg://jane:pw@localhost:5432/x_test?dbname=wedding"

    with pytest.raises(ValueError, match="query"):
        assert_is_test_database(url)


@pytest.mark.parametrize("host", ["db.example.com", "10.0.0.5", "wedding-prod.internal"])
def test_refuses_a_database_on_a_non_local_host(host):
    url = f"postgresql+psycopg://jane:pw@{host}:5432/wedding_test"

    with pytest.raises(ValueError, match="host"):
        assert_is_test_database(url)


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1"])
def test_accepts_a_local_database_named_for_tests(host):
    assert_is_test_database(f"postgresql+psycopg://jane:pw@{host}:5432/wedding_test")


def test_refusal_does_not_leak_the_password():
    for url in (
        "postgresql+psycopg://jane:s3cret@localhost:5432/wedding",
        "postgresql+psycopg://jane:s3cret@db.example.com:5432/wedding_test",
        "postgresql+psycopg://jane:s3cret@localhost:5432/x_test?dbname=wedding",
    ):
        with pytest.raises(ValueError) as error:
            assert_is_test_database(url)

        assert "s3cret" not in str(error.value)


# Every worktree reads the same TEST_DATABASE_URL, and a test run wipes its database, so two
# runs at once would destroy each other's schema. Each worktree gets its own database instead.
BASE_URL = "postgresql+psycopg://jane:s3cret@localhost:5432/wedding_test"
LONG_FOLDER = "x" * 200


def database_name(folder: str) -> str:
    return make_url(worktree_database_url(BASE_URL, Path("/work") / folder)).database


def test_the_same_folder_always_gets_the_same_database():
    assert database_name("36-per-worktree-db") == database_name("36-per-worktree-db")


def test_different_folders_get_different_databases():
    assert database_name("36-per-worktree-db") != database_name("37-audit-log")


def test_folders_that_look_alike_still_get_different_databases():
    # Both slug to "my_tree"; only the path hash tells them apart.
    first = make_url(worktree_database_url(BASE_URL, Path("/a/My Tree"))).database
    second = make_url(worktree_database_url(BASE_URL, Path("/b/my-tree"))).database

    assert first != second


@pytest.mark.parametrize(
    "folder",
    ["36-per-worktree-db", "My Worktree!", "UPPER_case", "ünïcode", "!!!", LONG_FOLDER],
)
def test_the_derived_database_passes_the_guard_and_fits_postgres(folder):
    url = worktree_database_url(BASE_URL, Path("/work") / folder)

    assert_is_test_database(url)
    assert make_url(url).database != "wedding_test"
    assert len(make_url(url).database) <= 63


def test_long_folders_keep_their_path_hash_so_they_stay_distinct():
    assert database_name(LONG_FOLDER) != database_name(LONG_FOLDER + "y")


def test_the_derived_url_keeps_the_connection_details():
    derived = make_url(worktree_database_url(BASE_URL, Path("/work/36-per-worktree-db")))

    assert (derived.drivername, derived.username, derived.password) == (
        "postgresql+psycopg",
        "jane",
        "s3cret",
    )
    assert (derived.host, derived.port) == ("localhost", 5432)


def test_the_fixture_database_is_private_to_this_worktree(test_database):
    configured = PostgresTestSettings().test_database_url
    expected = worktree_database_url(configured, BACKEND_DIR.parent)

    assert make_url(test_database).database == make_url(expected).database
    assert make_url(test_database).database != make_url(configured).database
