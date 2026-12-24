"""Plan a guest list import: validate rows and compare them with the database.

Planning saves nothing. The preview shows the plan, and confirming plans the
same rows again before creating anything, so a household or guest added in
between is never duplicated.
"""

import secrets
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, Field
from sqlmodel import Session, col, select, text

from wedding.models import Guest, Household
from wedding.names import MAX_PLUS_ONES, clean_name, name_problem
from wedding.spreadsheets import Row

REQUIRED_COLUMNS = ("Household", "First name", "Last name")
OPTIONAL_COLUMNS = ("Nickname", "Plus-ones", "Maybe")

# What the Maybe column accepts, ignoring case. A blank cell, or no column, means invited.
_MAYBE_VALUES = {"": False, "no": False, "yes": True, "maybe": True}


# A loose bound on request size; the real limits are `_check`'s.
_LOOSE = 1000


class GuestRow(BaseModel):
    """One guest row as it came from the spreadsheet (trimmed text)."""

    row: int
    household: str = Field(max_length=_LOOSE)
    first_name: str = Field(max_length=_LOOSE)
    last_name: str = Field(max_length=_LOOSE)
    nickname: str = Field(default="", max_length=_LOOSE)
    plus_ones: str = Field(default="", max_length=_LOOSE)
    maybe: str = Field(default="", max_length=_LOOSE)


class PlannedGuest(BaseModel):
    first_name: str
    last_name: str
    nickname: str | None
    maybe: bool  # for a guest already there, what's stored
    status: Literal["new", "existing"]


class PlannedHousehold(BaseModel):
    id: int | None
    name: str
    status: Literal["new", "existing"]
    plus_one_allowance: int
    note: str | None
    guests: list[PlannedGuest]


class FlaggedRow(BaseModel):
    row: int
    message: str


class Counts(BaseModel):
    new_households: int
    existing_households: int
    new_guests: int  # invited ones
    new_maybe_guests: int
    existing_guests: int
    flagged_rows: int


class ImportPlan(BaseModel):
    households: list[PlannedHousehold]
    flagged: list[FlaggedRow]
    # The valid rows, for the confirm request.
    rows: list[GuestRow]
    counts: Counts


def rows_from_spreadsheet(rows: list[Row]) -> tuple[list[GuestRow], dict[int, str]]:
    """The rows, and a message for each row left out for a cell over `GuestRow`'s limit.

    Checked here so `GuestRow` never refuses one: its error quotes the cell, which would
    put guest data in the server log.
    """
    kept: list[GuestRow] = []
    flagged: dict[int, str] = {}
    for r in rows:
        too_long = [c for c in (*REQUIRED_COLUMNS, *OPTIONAL_COLUMNS) if _over(r, c)]
        if too_long:
            flagged[r.number] = " ".join(f"{column} is too long." for column in too_long)
            continue
        kept.append(
            GuestRow(
                row=r.number,
                household=r.values["Household"],
                first_name=r.values["First name"],
                last_name=r.values["Last name"],
                nickname=r.values.get("Nickname", ""),
                plus_ones=r.values.get("Plus-ones", ""),
                maybe=r.values.get("Maybe", ""),
            )
        )
    return kept, flagged


def _over(r: Row, column: str) -> bool:
    return len(r.values.get(column, "")) > _LOOSE


@dataclass
class _Group:
    """The valid rows that share a cleaned household name."""

    name: str
    rows: list[GuestRow] = field(default_factory=list)
    plus_ones: dict[int, int] = field(default_factory=dict)  # row -> value given


def plan_import(
    session: Session,
    rows: list[GuestRow],
    *,
    lock: bool = False,
    flagged: dict[int, str] | None = None,
) -> ImportPlan:
    """Validate the rows and compare them with the database. Saves nothing.

    With `lock`, the matched households are locked until the transaction ends, so one
    removed while a confirm runs can't receive its new guests.
    """
    flagged = dict(flagged or {})
    groups: dict[str, _Group] = {}

    for r in rows:
        problems, plus_ones = _check(r)
        if problems:
            flagged[r.row] = " ".join(problems)
            continue
        group = groups.setdefault(clean_name(r.household), _Group(name=r.household))
        group.rows.append(r)
        if plus_ones is not None:
            group.plus_ones[r.row] = plus_ones

    for group in groups.values():
        # Repeats first, so a stale copy of a row can't make its household's plus-ones
        # look inconsistent.
        seen: dict[tuple[str, str], int] = {}
        kept = []
        for r in group.rows:
            key = (clean_name(r.first_name), clean_name(r.last_name))
            if key in seen:
                flagged[r.row] = f"Repeats row {seen[key]}."
                group.plus_ones.pop(r.row, None)
            else:
                seen[key] = r.row
                kept.append(r)
        group.rows = kept
        if len(set(group.plus_ones.values())) > 1:
            message = f"Plus-ones differ between the rows for “{group.name}”."
            for r in group.rows:
                flagged[r.row] = message
            group.rows = []

    existing = _existing_households(session, list(groups), lock=lock)
    known_guests = _existing_guests(session, [h.id for h in existing.values()])
    _flag_removed(session, groups, existing, known_guests, flagged)

    households: list[PlannedHousehold] = []
    valid_rows: list[GuestRow] = []
    for key, group in groups.items():
        if not group.rows:
            continue
        valid_rows.extend(group.rows)
        given = next(iter(group.plus_ones.values()), None)
        match = existing.get(key)
        guests_there = known_guests.get(match.id, {}) if match else {}
        guests: list[PlannedGuest] = []
        # An import only adds (D18), so say which of the file's nicknames won't be saved.
        kept_nicknames: list[str] = []
        kept_flags: list[str] = []
        for r in group.rows:
            name = (clean_name(r.first_name), clean_name(r.last_name))
            there = name in guests_there
            wanted = _MAYBE_VALUES[r.maybe.casefold()]
            nickname, maybe = guests_there[name] if there else (r.nickname or None, wanted)
            if there and r.maybe and wanted != maybe:
                kept_flag = "a maybe" if maybe else "invited"
                said = "maybe" if wanted else "invited"
                kept_flags.append(
                    f"{r.first_name} {r.last_name} stays {kept_flag}. The file says {said}."
                )
            if there and r.nickname and r.nickname != nickname:
                who = f"{r.first_name} {r.last_name}"
                kept = (
                    f"{who}’s nickname stays “{nickname}”."
                    if nickname
                    else (f"{who} gets no nickname.")
                )
                kept_nicknames.append(f"{kept} The file says “{r.nickname}”.")
            guests.append(
                PlannedGuest(
                    first_name=r.first_name,
                    last_name=r.last_name,
                    nickname=nickname,
                    maybe=maybe,
                    status="existing" if there else "new",
                )
            )
        if match:
            note = None
            if given is not None and given != match.plus_one_allowance:
                note = f"Plus-ones stays at {match.plus_one_allowance}. The file says {given}."
            note = " ".join(filter(None, [note, *kept_nicknames, *kept_flags])) or None
            households.append(
                PlannedHousehold(
                    id=match.id,
                    name=match.display_name,
                    status="existing",
                    plus_one_allowance=match.plus_one_allowance,
                    note=note,
                    guests=guests,
                )
            )
        else:
            households.append(
                PlannedHousehold(
                    id=None,
                    name=group.name,
                    status="new",
                    plus_one_allowance=given or 0,
                    note=None,
                    guests=guests,
                )
            )

    valid_rows.sort(key=lambda r: r.row)
    all_guests = [g for h in households for g in h.guests]
    return ImportPlan(
        households=households,
        flagged=[FlaggedRow(row=n, message=m) for n, m in sorted(flagged.items())],
        rows=valid_rows,
        counts=Counts(
            new_households=sum(h.status == "new" for h in households),
            existing_households=sum(h.status == "existing" for h in households),
            new_guests=sum(g.status == "new" and not g.maybe for g in all_guests),
            new_maybe_guests=sum(g.status == "new" and g.maybe for g in all_guests),
            existing_guests=sum(g.status == "existing" for g in all_guests),
            flagged_rows=len(flagged),
        ),
    )


def lock_imports(session: Session) -> None:
    """Hold an advisory lock until the transaction ends, so two confirms can't both create
    the same household (display names aren't unique in the database)."""
    session.exec(text("SELECT pg_advisory_xact_lock(hashtext('wedding.guest_import'))"))


def household_name_taken(session: Session, name: str, household_id: int | None) -> bool:
    """Whether another active household has this name, compared by cleaned name (D26)."""
    key = clean_name(name)
    others = session.exec(
        select(Household.id, Household.display_name).where(col(Household.deleted_at).is_(None))
    )
    return any(id_ != household_id and clean_name(other) == key for id_, other in others)


def apply_import(session: Session, plan: ImportPlan) -> tuple[int, int, int]:
    """Create the plan's new households and guests. Returns how many households, invited
    guests and maybe guests were created.

    Adds to the session without committing; the caller commits once.
    """
    households_created = guests_created = maybes_created = 0
    for planned in plan.households:
        new_guests = [g for g in planned.guests if g.status == "new"]
        if planned.status == "new":
            household = Household(
                display_name=planned.name,
                link_token=secrets.token_urlsafe(16),
                plus_one_allowance=planned.plus_one_allowance,
            )
            session.add(household)
            session.flush()
            households_created += 1
            household_id = household.id
        else:
            household_id = planned.id
        for guest in new_guests:
            session.add(
                Guest(
                    household_id=household_id,
                    first_name=guest.first_name,
                    last_name=guest.last_name,
                    nickname=guest.nickname,
                    maybe=guest.maybe,
                )
            )
            if guest.maybe:
                maybes_created += 1
            else:
                guests_created += 1
    session.flush()
    return households_created, guests_created, maybes_created


def _check(r: GuestRow) -> tuple[list[str], int | None]:
    """Return the row's problems and its plus-ones value (None when blank)."""
    problems = []
    for label, value, required in (
        ("Household", r.household, True),
        ("First name", r.first_name, True),
        ("Last name", r.last_name, True),
        ("Nickname", r.nickname, False),
    ):
        if not value:
            if required:
                problems.append(f"{label} is missing.")
        elif problem := name_problem(value):
            problems.append(f"{label} {problem}.")
        elif label == "Household" and not clean_name(value):
            problems.append("Household needs a letter or number.")

    if r.maybe.casefold() not in _MAYBE_VALUES:
        problems.append("Maybe must be “yes”, “maybe”, “no” or blank.")

    plus_ones = None
    if r.plus_ones:
        if r.plus_ones.isascii() and r.plus_ones.isdigit() and int(r.plus_ones) <= MAX_PLUS_ONES:
            plus_ones = int(r.plus_ones)
        else:
            problems.append(f"Plus-ones must be a whole number from 0 to {MAX_PLUS_ONES}.")
    return problems, plus_ones


def _existing_households(
    session: Session, keys: list[str], *, lock: bool = False
) -> dict[str, Household]:
    """Non-removed households by cleaned name, for the names in the file."""
    if not keys:
        return {}
    wanted = set(keys)
    found: dict[str, Household] = {}
    households = session.exec(
        select(Household).where(col(Household.deleted_at).is_(None)).order_by(Household.id)
    )
    for household in households:
        key = clean_name(household.display_name)
        if key in wanted and key not in found:
            found[key] = household
    if lock and found:
        # FOR UPDATE waits for a concurrent change and re-checks the WHERE clause, so a
        # household removed in the meantime drops out here.
        still_there = set(
            session.exec(
                select(Household.id)
                .where(
                    col(Household.id).in_([h.id for h in found.values()]),
                    col(Household.deleted_at).is_(None),
                )
                .with_for_update()
            )
        )
        found = {key: h for key, h in found.items() if h.id in still_there}
    return found


def _flag_removed(
    session: Session,
    groups: dict[str, _Group],
    existing: dict[str, Household],
    known_guests: dict[int, dict[tuple[str, str], tuple[str | None, bool]]],
    flagged: dict[int, str],
) -> None:
    """Flag and drop the rows of removed households and guests, so a re-import can't add them
    again. An active household or guest with the same name wins over a removed one.
    """
    removed_households = {
        clean_name(name)
        for name in session.exec(
            select(Household.display_name).where(col(Household.deleted_at).is_not(None))
        )
    }
    same_named: dict[str, list[int]] = {}
    for id_, name in session.exec(
        select(Household.id, Household.display_name).where(col(Household.deleted_at).is_(None))
    ):
        same_named.setdefault(clean_name(name), []).append(id_)
    removed_guests = _existing_guests(
        session, [id_ for key in existing for id_ in same_named[key]], removed=True
    )
    for key, group in groups.items():
        match = existing.get(key)
        if match is None:
            if key in removed_households:
                for r in group.rows:
                    flagged[r.row] = "This household was removed. Restore it to import this row."
                group.rows = []
            continue
        # Every active household with this name, since duplicates made earlier still exist.
        gone = {
            guest for id_ in same_named[key] for guest in removed_guests.get(id_, set())
        } - known_guests.get(match.id, {}).keys()
        kept = []
        for r in group.rows:
            if (clean_name(r.first_name), clean_name(r.last_name)) in gone:
                flagged[r.row] = "This guest was removed. Restore them to import this row."
            else:
                kept.append(r)
        group.rows = kept


def _existing_guests(
    session: Session, household_ids: list[int], *, removed: bool = False
) -> dict[int, dict[tuple[str, str], tuple[str | None, bool]]]:
    """Active (or removed) guests by household: cleaned (first, last) name to stored nickname
    and maybe flag."""
    if not household_ids:
        return {}
    deleted = col(Guest.deleted_at)
    guests = session.exec(
        select(Guest)
        .where(col(Guest.household_id).in_(household_ids))
        .where(deleted.is_not(None) if removed else deleted.is_(None))
    )
    found: dict[int, dict[tuple[str, str], tuple[str | None, bool]]] = {}
    for guest in guests:
        key = (clean_name(guest.first_name), clean_name(guest.last_name))
        found.setdefault(guest.household_id, {})[key] = (guest.nickname, guest.maybe)
    return found
