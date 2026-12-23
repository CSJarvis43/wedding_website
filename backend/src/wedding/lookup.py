"""Name lookup: find the households a guest's typed name could belong to (docs/data-model.md).

Typed names are PII. Nothing here logs or returns them.
"""

from sqlmodel import Session, col, select

from wedding.models import Guest, Household
from wedding.names import clean_name
from wedding.visibility import guest_visible

MIN_PREFIX_LETTERS = 3
SHORT_NAME_LETTERS = 5


def levenshtein(a: str, b: str) -> int:
    """Edit distance between two strings, counting an adjacent swap ("jonh" for "john") as one.

    This is the optimal string alignment distance: insertions, deletions, substitutions and
    adjacent transpositions each cost 1.
    """
    rows = [list(range(len(b) + 1))]
    for i, ca in enumerate(a, start=1):
        row = [i]
        for j, cb in enumerate(b, start=1):
            cost = min(
                rows[i - 1][j] + 1,
                row[j - 1] + 1,
                rows[i - 1][j - 1] + (ca != cb),
            )
            if i > 1 and j > 1 and ca == b[j - 2] and a[i - 2] == cb:
                cost = min(cost, rows[i - 2][j - 2] + 1)
            row.append(cost)
        rows.append(row)
    return rows[-1][-1]


def _last_name_matches(typed: str, stored: str) -> bool:
    """Whether the whole typed last name equals the whole stored one, or one hyphen-part of it.

    The typed name is never split: this grants access, so "Jones-Brown" must not find "Smith-Jones".
    """
    if typed == clean_name(stored):
        return True
    return any(typed == part for part in map(clean_name, stored.split("-")) if part)


def _first_name_matches(typed: str, stored: str | None) -> bool:
    """Whether the typed first name is the stored name or close enough to it.

    Close means a prefix of at least three letters, or a small edit distance (1 for a stored name
    of up to five letters, 2 for a longer one). A stored name that cleans to nothing never matches.
    """
    candidate = clean_name(stored) if stored is not None else ""
    if not candidate:
        return False
    if typed == candidate:
        return True
    if len(typed) >= MIN_PREFIX_LETTERS and candidate.startswith(typed):
        return True
    if len(typed) < 2:
        return False
    allowed = 1 if len(candidate) <= SHORT_NAME_LETTERS else 2
    return levenshtein(typed, candidate) <= allowed


def match_households(session: Session, first_name: str, last_name: str) -> list[Household]:
    """The active households with a guest whose names match the typed ones, ordered by id.

    Maybe guests, guests added by a household and removed guests or households are never matched.
    """
    first = clean_name(first_name)
    last = clean_name(last_name)
    if not first or not last:
        return []
    rows = session.exec(
        select(Guest, Household)
        .join(Household, col(Guest.household_id) == col(Household.id))
        .where(
            guest_visible(),
            col(Household.deleted_at).is_(None),
            col(Guest.added_by_household).is_(False),
        )
        .order_by(col(Household.id))
    ).all()
    found: dict[int, Household] = {}
    for guest, household in rows:
        if household.id in found or not _last_name_matches(last, guest.last_name):
            continue
        if _first_name_matches(first, guest.first_name) or _first_name_matches(
            first, guest.nickname
        ):
            found[household.id] = household
    return list(found.values())
