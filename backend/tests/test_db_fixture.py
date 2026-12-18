import pytest
from pg_helpers import assert_is_test_database
from sqlalchemy import create_engine, inspect


def test_fixture_yields_an_empty_database(test_database):
    engine = create_engine(test_database)

    assert inspect(engine).get_table_names() == []
    engine.dispose()


def test_fixture_resets_the_database_between_tests(test_database):
    engine = create_engine(test_database)
    with engine.begin() as connection:
        connection.exec_driver_sql("create table leftover (id int)")
    engine.dispose()


def test_fixture_does_not_see_the_previous_tests_tables(test_database):
    engine = create_engine(test_database)

    assert "leftover" not in inspect(engine).get_table_names()
    engine.dispose()


@pytest.mark.parametrize("name", ["wedding", "wedding_test_old", ""])
def test_refuses_a_database_not_named_for_tests(name):
    url = f"postgresql+psycopg://jane:pw@localhost:5432/{name}"

    with pytest.raises(ValueError, match="_test"):
        assert_is_test_database(url)


def test_accepts_a_database_named_for_tests():
    assert_is_test_database("postgresql+psycopg://jane:pw@localhost:5432/wedding_test")


def test_refusal_does_not_leak_the_password():
    with pytest.raises(ValueError) as error:
        assert_is_test_database("postgresql+psycopg://jane:s3cret@localhost:5432/wedding")

    assert "s3cret" not in str(error.value)
