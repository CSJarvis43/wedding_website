"""Admin authentication helpers: password hashing."""

from wedding.auth import hash_password, verify_password


def test_hash_password_returns_an_argon2id_hash_not_the_password():
    hashed = hash_password("correct horse battery")

    assert hashed.startswith("$argon2id$")
    assert "correct horse battery" not in hashed


def test_verify_password_accepts_the_right_password():
    hashed = hash_password("correct horse battery")

    assert verify_password(hashed, "correct horse battery") is True


def test_verify_password_rejects_a_wrong_password():
    hashed = hash_password("correct horse battery")

    assert verify_password(hashed, "wrong horse battery") is False


def test_hashes_use_the_owasp_argon2id_profile():
    # m=19 MiB, t=2, p=1: a login holds 19 MiB, not the library's 64 MiB default.
    assert "$m=19456,t=2,p=1$" in hash_password("correct horse battery")
