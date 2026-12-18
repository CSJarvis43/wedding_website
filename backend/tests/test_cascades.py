from pg_helpers import add_guest, add_household
from sqlalchemy import text


def count(conn, table: str) -> int:
    return conn.execute(text(f"select count(*) from {table}")).scalar_one()


def test_deleting_a_household_deletes_its_guests(conn):
    household_id = add_household(conn)
    other_household_id = add_household(conn)
    add_guest(conn, household_id)
    add_guest(conn, household_id, first_name="John", last_name="Smith")
    add_guest(conn, other_household_id)

    conn.execute(text("delete from household where id = :id"), {"id": household_id})

    assert count(conn, "guest") == 1
