import pytest
from pg_helpers import assert_is_test_database, reset_schema
from sqlalchemy import create_engine, inspect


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
