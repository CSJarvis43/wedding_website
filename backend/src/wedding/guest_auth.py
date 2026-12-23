"""Guest access (D22): a household is recognized by its personal link token.

The token in the link is the household's only credential. Opening the link stores it in an
HTTP-only cookie, and `require_household` looks the household up by it on every request, so
resetting the token (#66) ends every old link and cookie at once.
"""

import re
import threading
import time
from datetime import timedelta
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, Response, status
from pydantic import Field, StrictInt
from sqlmodel import Session, select

from wedding.audit import set_audit_actor
from wedding.db import get_session
from wedding.models import Household
from wedding.models.household import LINK_TOKEN_PATTERN
from wedding.visibility import household_visible

GUEST_COOKIE = "guest_link"
# The longest a browser (Chrome) will keep a cookie. Opening the link again renews it.
COOKIE_LIFETIME = timedelta(days=400)

# Longer than any token we hand out, so an over-long value is rejected before it can reach the
# database or a log.
MAX_TOKEN_LENGTH = 200

_TOKEN_FORMAT = re.compile(LINK_TOKEN_PATTERN)


def not_recognized() -> HTTPException:
    """The 401 for a request whose link cookie matches no visible household."""
    return HTTPException(status.HTTP_401_UNAUTHORIZED, "Open your personal link to continue")


def household_for_token(session: Session, token: str) -> Household | None:
    """The visible household that owns this link token, or None.

    A token that isn't shaped like ours is rejected without a query.
    """
    if len(token) > MAX_TOKEN_LENGTH or not _TOKEN_FORMAT.fullmatch(token):
        return None
    return session.exec(
        select(Household).where(Household.link_token == token, household_visible())
    ).first()


def set_guest_cookie(response: Response, household: Household) -> None:
    """Sign the household in by storing its link token in the guest cookie.

    Opening the link and finding oneself by name both end here, so they grant the same access.
    """
    response.set_cookie(
        GUEST_COOKIE,
        household.link_token,
        max_age=int(COOKIE_LIFETIME.total_seconds()),
        path="/api",
        secure=True,
        httponly=True,
        samesite="strict",
    )


def require_household(
    session: Annotated[Session, Depends(get_session)],
    token: Annotated[str | None, Cookie(alias=GUEST_COOKIE)] = None,
) -> Household:
    """FastAPI dependency: the household this request's link cookie belongs to, or 401.

    A cookie that is missing, malformed, or matches no visible household (including after the
    link was reset or the household removed) is a 401. It also marks the request's database
    session with the household as the audit actor, so its changes are logged as `household:<id>`.
    """
    household = household_for_token(session, token) if token else None
    if household is None:
        raise not_recognized()
    set_audit_actor(session, f"household:{household.id}")
    return household


# The household a guest's page is showing, sent with each write. Fits a Postgres integer.
ShownHouseholdId = Annotated[StrictInt, Field(ge=1, le=2_147_483_647)]


def check_shown_household(household: Household, shown_id: int) -> None:
    """409 unless the page that sent a write shows the household the cookie names.

    The cookie still decides who the household is. But opening another household's link in a
    second tab changes it under the first, which would save one household's answers to another.
    """
    if shown_id != household.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "You're now signed in as another household")


class LinkRateLimiter:
    """Limits failed link opens per client IP in fixed windows.

    In memory: right for a single web instance, and a restart clears it. Only failures count,
    and the check that decides a failure is a cheap indexed lookup, so there is no reserve step
    like the admin login's. Guessing a 128-bit token is hopeless anyway. This only stops a script
    from hammering the database and filling the logs. It trusts the client IP Uvicorn derives
    from X-Forwarded-For, so it inherits D20's caveat that the header can be spoofed.
    """

    WINDOW_SECONDS = 15 * 60
    MAX_FAILURES_PER_IP = 20

    def __init__(self) -> None:
        self.clock = time.monotonic
        self._lock = threading.Lock()
        self._windows: dict[str, tuple[float, int]] = {}  # ip -> (window start, failures)

    def __len__(self) -> int:
        return len(self._windows)

    def reset(self) -> None:
        with self._lock:
            self._windows.clear()

    def is_blocked(self, ip: str) -> bool:
        with self._lock:
            self._sweep()
            return self._windows.get(ip, (0.0, 0))[1] >= self.MAX_FAILURES_PER_IP

    def record_failure(self, ip: str) -> None:
        with self._lock:
            self._sweep()
            start, failures = self._windows.get(ip, (self.clock(), 0))
            self._windows[ip] = (start, failures + 1)

    def _sweep(self) -> None:
        # Drop expired windows, so failures from ever-new IPs can't grow memory forever.
        now = self.clock()
        for ip in [
            k for k, (start, _) in self._windows.items() if now - start >= self.WINDOW_SECONDS
        ]:
            del self._windows[ip]


link_limiter = LinkRateLimiter()


class LookupRateLimiter:
    """Limits name lookups per client IP in fixed windows.

    Unlike the link limiter, every attempt counts, successes included, because a name pair is a
    guessable credential and a script could otherwise walk a surname list. The check and the
    count happen under one lock, so parallel requests can't slip past the limit. In memory, with
    the same single-instance and X-Forwarded-For caveats as `LinkRateLimiter`.
    """

    WINDOW_SECONDS = 15 * 60
    MAX_ATTEMPTS_PER_IP = 10

    def __init__(self) -> None:
        self.clock = time.monotonic
        self._lock = threading.Lock()
        self._windows: dict[str, tuple[float, int]] = {}  # ip -> (window start, attempts)

    def __len__(self) -> int:
        return len(self._windows)

    def reset(self) -> None:
        with self._lock:
            self._windows.clear()

    def try_take(self, ip: str) -> bool:
        """Count an attempt from this IP, and say whether it is within the limit."""
        with self._lock:
            self._sweep()
            start, attempts = self._windows.get(ip, (self.clock(), 0))
            self._windows[ip] = (start, attempts + 1)
            return attempts + 1 <= self.MAX_ATTEMPTS_PER_IP

    def _sweep(self) -> None:
        now = self.clock()
        for ip in [
            k for k, (start, _) in self._windows.items() if now - start >= self.WINDOW_SECONDS
        ]:
            del self._windows[ip]


lookup_limiter = LookupRateLimiter()
