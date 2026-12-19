"""Name cleaning for matching (docs/data-model.md, Name lookup step 1)."""

import unicodedata


def clean_name(name: str) -> str:
    """Return a name reduced for comparison: no case, accents, punctuation or spaces.

    "O'Brien", "obrien" and "O Brien" all become "obrien"; "José" becomes "jose".
    """
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    return "".join(ch for ch in decomposed if ch.isalnum() and not unicodedata.combining(ch))
