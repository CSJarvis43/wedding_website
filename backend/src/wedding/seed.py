"""Fill the local database with obviously fake data: `python -m wedding.seed`.

Development only. Every name, address and token below is a placeholder. The command runs only
when APP_ENV is development or test and the database host is local. It is safe to re-run: each
row is looked up first and only created if missing.
"""

from datetime import UTC, datetime, timedelta, timezone

from sqlalchemy.engine import make_url
from sqlmodel import Session, select

from wedding.db import get_engine
from wedding.models import (
    Audience,
    Event,
    EventInvitee,
    Guest,
    Household,
    RegistryItem,
    RsvpResponse,
    RsvpStatus,
)
from wedding.settings import get_settings

# The seed writes rows, so it runs only in these environments and only against a local database.
# "db" is the Postgres service name inside the Docker Compose network.
SAFE_ENVIRONMENTS = {"development", "test"}
LOCAL_HOSTS = {None, "localhost", "127.0.0.1", "::1", "db"}

EST = timezone(timedelta(hours=-5))
SEEDED_AT = datetime(2027, 1, 1, tzinfo=UTC)
ADDRESS = {
    "address_line1": "123 Example St",
    "city": "Anytown",
    "state": "NY",
    "zip": "12345",
    "address_submitted_at": SEEDED_AT,
}


def get_or_create_household(session: Session, number: int, display_name: str, **fields):
    token = f"seed-household-{number:08d}"  # 22+ characters, as the schema requires
    household = session.exec(select(Household).where(Household.link_token == token)).first()
    if household is None:
        household = Household(display_name=display_name, link_token=token, **fields)
        session.add(household)
        session.flush()
    return household


def get_or_create_guest(session: Session, household: Household, name: str, **fields):
    first_name, last_name = name.split(" ", 1)
    guest = session.exec(
        select(Guest).where(
            Guest.household_id == household.id,
            Guest.first_name == first_name,
            Guest.last_name == last_name,
        )
    ).first()
    if guest is None:
        guest = Guest(
            household_id=household.id, first_name=first_name, last_name=last_name, **fields
        )
        session.add(guest)
        session.flush()
    return guest


def get_or_create_event(session: Session, name: str, **fields) -> Event:
    event = session.exec(select(Event).where(Event.name == name)).first()
    if event is None:
        event = Event(name=name, location="Fake Venue, Anytown", **fields)
        session.add(event)
        session.flush()
    return event


ITEMS = [
    # (name, note, price in cents, desired, store path, picture)
    ("Dutch oven", "Any colour", 35000, 1, "dutch-oven", None),
    ("Dinner place settings", "Plates, bowls and mugs", 2500, 8, "place-settings", None),
    ("Stand mixer", None, 40000, 1, "stand-mixer", "https://img.example.com/stand-mixer.jpg"),
    ("Bath towels", "White or grey", 3000, 4, "bath-towels", None),
    ("Chef's knife", None, 12000, 1, "chefs-knife", None),
    ("Picnic blanket", None, 6000, 1, "picnic-blanket", None),
    ("Cheese board", "Wood, with a knife set", 4500, 1, "cheese-board", None),
]


def get_or_create_item(session: Session, name: str, position: int, **fields) -> RegistryItem:
    # Matched by name including removed items, so re-seeding never brings one back.
    item = session.exec(select(RegistryItem).where(RegistryItem.name == name)).first()
    if item is None:
        item = RegistryItem(name=name, position=position, **fields)
        session.add(item)
        session.flush()
    return item


def invite(session: Session, event: Event, guest: Guest) -> None:
    if session.get(EventInvitee, (event.id, guest.id)) is None:
        session.add(EventInvitee(event_id=event.id, guest_id=guest.id))


def answer(session: Session, guest: Guest, event: Event, status: RsvpStatus) -> None:
    if session.get(RsvpResponse, (guest.id, event.id)) is None:
        session.add(RsvpResponse(guest_id=guest.id, event_id=event.id, status=status))


def seed(session: Session) -> None:
    welcome = get_or_create_event(
        session,
        "Welcome party",
        starts_at=datetime(2027, 11, 19, 19, 0, tzinfo=EST),
        audience=Audience.everyone,
        rsvp_enabled=True,
        allows_maybe=True,
    )
    rehearsal = get_or_create_event(
        session,
        "Rehearsal",
        starts_at=datetime(2027, 11, 19, 16, 0, tzinfo=EST),
        audience=Audience.invited,
        rsvp_enabled=False,
    )
    wedding = get_or_create_event(
        session,
        "Wedding",
        starts_at=datetime(2027, 11, 20, 16, 0, tzinfo=EST),
        audience=Audience.everyone,
        rsvp_enabled=True,
    )
    after_party = get_or_create_event(
        session,
        "After party",
        starts_at=datetime(2027, 11, 20, 21, 0, tzinfo=EST),
        audience=Audience.everyone,
        rsvp_enabled=True,
        allows_maybe=True,
    )

    # An address on file and answers for several events; Jane is on the rehearsal list.
    does = get_or_create_household(
        session,
        1,
        "Jane Doe & John Doe",
        **ADDRESS,
        rsvp_first_submitted_at=SEEDED_AT,
        rsvp_updated_at=SEEDED_AT,
    )
    jane = get_or_create_guest(session, does, "Jane Doe", nickname="Janey")
    john = get_or_create_guest(session, does, "John Doe")
    invite(session, rehearsal, jane)
    answer(session, jane, welcome, RsvpStatus.yes)
    answer(session, jane, wedding, RsvpStatus.yes)
    answer(session, jane, after_party, RsvpStatus.maybe)
    answer(session, john, wedding, RsvpStatus.no)

    # A plus-one allowance and no address or answers yet.
    roe = get_or_create_household(session, 2, "Richard Roe", plus_one_allowance=1)
    get_or_create_guest(session, roe, "Richard Roe", nickname="Rick")

    # Removed from the list (soft deleted).
    removed = get_or_create_household(session, 3, "Mary Major & Sam Sample", deleted_at=SEEDED_AT)
    get_or_create_guest(session, removed, "Mary Major")
    get_or_create_guest(session, removed, "Sam Sample")

    # A guest the household added itself with its plus-one allowance.
    examples = get_or_create_household(
        session,
        4,
        "Alex Example",
        plus_one_allowance=1,
        rsvp_first_submitted_at=SEEDED_AT,
        rsvp_updated_at=SEEDED_AT,
    )
    alex = get_or_create_guest(session, examples, "Alex Example")
    pat = get_or_create_guest(
        session,
        examples,
        "Pat Placeholder",
        added_by_household=True,
        dietary_notes="Fake note: vegetarian",
    )
    answer(session, alex, wedding, RsvpStatus.yes)
    answer(session, pat, wedding, RsvpStatus.yes)
    answer(session, alex, welcome, RsvpStatus.no)

    for position, (name, note, price_cents, desired, path, image_url) in enumerate(ITEMS):
        get_or_create_item(
            session,
            name,
            position,
            note=note,
            price_cents=price_cents,
            quantity_desired=desired,
            store_url=f"https://store.example.com/{path}",
            image_url=image_url,
        )


def is_local_host(host: str | None) -> bool:
    return host in LOCAL_HOSTS


def main() -> None:
    settings = get_settings()
    if settings.app_env not in SAFE_ENVIRONMENTS:
        raise SystemExit(
            f"Refusing to seed: APP_ENV is {settings.app_env!r}. "
            "The seed runs only when APP_ENV is development or test."
        )
    host = make_url(settings.database_url).host
    if not is_local_host(host):
        raise SystemExit(f"Refusing to seed a non-local database host ({host!r}).")
    with Session(get_engine()) as session:
        seed(session)
        session.commit()
    print("Seeded the database with fake data.")


if __name__ == "__main__":
    main()
