"""Guest access (D22): a household is recognized by its personal link token.

The token in the link is the household's only credential. Opening the link stores it in an
HTTP-only cookie, and `require_household` looks the household up by it on every request, so
resetting the token (#66) ends every old link and cookie at once.
"""

import re
from datetime import timedelta

from sqlmodel import Session, col, select

from wedding.models import Household
from wedding.models.household import LINK_TOKEN_PATTERN

GUEST_COOKIE = "guest_link"
# The longest a browser (Chrome) will keep a cookie. Opening the link again renews it.
COOKIE_LIFETIME = timedelta(days=400)

# Longer than any token we hand out, so an over-long value is rejected before it can reach the
# database or a log.
MAX_TOKEN_LENGTH = 200

_TOKEN_FORMAT = re.compile(LINK_TOKEN_PATTERN)


def household_for_token(session: Session, token: str) -> Household | None:
    """The active household that owns this link token, or None.

    A token that isn't shaped like ours is rejected without a query.
    """
    if len(token) > MAX_TOKEN_LENGTH or not _TOKEN_FORMAT.fullmatch(token):
        return None
    return session.exec(
        select(Household).where(Household.link_token == token, col(Household.deleted_at).is_(None))
    ).first()
