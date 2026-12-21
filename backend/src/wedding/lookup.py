"""Name lookup: find the households a guest's typed name could belong to (docs/data-model.md).

Typed names are PII. Nothing here logs or returns them.
"""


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
