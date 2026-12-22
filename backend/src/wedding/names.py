"""Name cleaning for matching (docs/data-model.md, Name lookup step 1)."""

import unicodedata

MAX_NAME_LENGTH = 200
MAX_PLUS_ONES = 10

# Control, format (zero-width, text-direction), private-use, surrogate and unassigned characters,
# and the line and paragraph separators: invisible or deceptive in a name or an address, and NUL
# breaks Postgres text.
_HIDDEN_CATEGORIES = {"Cc", "Cf", "Co", "Cs", "Cn", "Zl", "Zp"}


def has_hidden_characters(text: str) -> bool:
    """Whether the text holds a character that is invisible, or that doesn't belong in a line."""
    return any(unicodedata.category(ch) in _HIDDEN_CATEGORIES for ch in text)


def name_problem(value: str) -> str | None:
    """What's wrong with a name, to follow its label, or None. Says nothing about a blank one."""
    if len(value) > MAX_NAME_LENGTH:
        return f"is longer than {MAX_NAME_LENGTH} characters"
    if has_hidden_characters(value):
        return "contains characters that aren't allowed"
    return None


def clean_name(name: str) -> str:
    """Return a name reduced for comparison: no case, accents, punctuation or spaces.

    "O'Brien", "obrien" and "O Brien" all become "obrien"; "José" becomes "jose".
    """
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    return "".join(ch for ch in decomposed if ch.isalnum() and not unicodedata.combining(ch))
