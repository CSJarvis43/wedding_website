"""Guest access (D22): a household is recognized by its personal link token.

The token in the link is the household's only credential. Opening the link stores it in an
HTTP-only cookie, and `require_household` looks the household up by it on every request, so
resetting the token (#66) ends every old link and cookie at once.
"""

import re
from datetime import timedelta
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, status
from sqlmodel import Session, col, select

from wedding.audit import set_audit_actor
from wedding.db import get_session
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


def require_household(
    session: Annotated[Session, Depends(get_session)],
    token: Annotated[str | None, Cookie(alias=GUEST_COOKIE)] = None,
) -> Household:
    """FastAPI dependency: the household this request's link cookie belongs to, or 401.

    A cookie that is missing, malformed, or matches no active household (including after the
    link was reset or the household removed) is a 401. It also marks the request's database
    session with the household as the audit actor, so its changes are logged as `household:<id>`.
    """
    household = household_for_token(session, token) if token else None
    if household is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Open your personal link to continue")
    set_audit_actor(session, f"household:{household.id}")
    return household
