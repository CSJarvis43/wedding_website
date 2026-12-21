from wedding.settings import get_settings

# The pages a household's personal link can open. #63 serves them; the RSVP page is added with
# the RSVP work.
HOUSEHOLD_PAGES = ("address",)


def household_link(token: str, page: str) -> str:
    """A household's personal link to one page: <PUBLIC_SITE_URL>/h/<token>/<page>.

    One token makes every link, so resetting it breaks them all at once.
    """
    if page not in HOUSEHOLD_PAGES:
        raise ValueError(f"unknown page {page!r}; expected one of {HOUSEHOLD_PAGES}")
    return f"{get_settings().public_site_url}/h/{token}/{page}"
