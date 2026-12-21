import pytest

from wedding.lookup import levenshtein


@pytest.mark.parametrize(
    ("a", "b", "distance"),
    [
        ("john", "jon", 1),
        ("john", "jonh", 1),
        ("", "abc", 3),
        ("same", "same", 0),
        ("kitten", "sitting", 3),
    ],
)
def test_levenshtein(a, b, distance):
    assert levenshtein(a, b) == distance
    assert levenshtein(b, a) == distance
