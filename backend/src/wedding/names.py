"""Name cleaning for matching (docs/data-model.md, Name lookup step 1)."""

import unicodedata

# Control, format (zero-width, text-direction), private-use, surrogate and unassigned characters,
# and the line and paragraph separators: invisible or deceptive in a name or an address, and NUL
# breaks Postgres text.
_HIDDEN_CATEGORIES = {"Cc", "Cf", "Co", "Cs", "Cn", "Zl", "Zp"}


def has_hidden_characters(text: str) -> bool:
    """Whether the text holds a character that is invisible, or that doesn't belong in a line."""
    return any(unicodedata.category(ch) in _HIDDEN_CATEGORIES for ch in text)


def clean_name(name: str) -> str:
    """Return a name reduced for comparison: no case, accents, punctuation or spaces.

    "O'Brien", "obrien" and "O Brien" all become "obrien"; "José" becomes "jose".
    """
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    return "".join(ch for ch in decomposed if ch.isalnum() and not unicodedata.combining(ch))
