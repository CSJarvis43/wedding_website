# Research: Registry with claimable items

Each entry: what was chosen, why, and what else was considered. Decisions already made in issue #69 and with the couple (on-site registry, claims as rows, `image_url` for now, Zola-style reveal, lookup signs in with link-level access, no RSVP shared word) aren't reopened here.

## R1. How a name-lookup session is carried

**Decision:** Exactly as D22 planned. A successful lookup sets the **same `guest_link` cookie** a personal link sets, holding the household's `link_token`, with the same attributes (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api`, 400 days). `require_household` is unchanged. A lookup session has the same access as a link session, including the address form, and later the RSVP.

**Why:** The couple decided that lookup grants exactly what the link grants, and that the RSVP form won't ask lookup guests for a shared word (it would be a hurdle for older guests). With no difference in access, there's nothing to tell apart. D22's note ("Name lookup … will put the household's link token in the same cookie, so passing name lookup is the same as holding the link") holds as written. No `SECRET_KEY`, no new cookie, no D22 amendment.

**Accepted:** A lookup guest's browser holds the link token, so a determined guest could read it in developer tools. That gives them nothing beyond what lookup already granted. The lookup rate limit (R4) is what stops strangers from guessing their way in by name.

**Alternatives considered:**
- *A separate signed `guest_lookup` cookie recording how the session was opened:* only needed if lookup granted less than the link (for example, an RSVP shared word). Dropped along with the word.
- *Lookup that recognizes a household per claim, without signing in:* rejected, because the couple wants lookup to also open the address form for guests who lost their link.

## R2. Name matching

**Decision:** A pure function, `match_households(guests, first, last) -> list[household_id]`, in a new `wedding/lookup.py`, over the active, non-`added_by_household` guests of active households. It implements `docs/data-model.md` steps 1–3 exactly, reusing `clean_name()`. Edit distance is a small Levenshtein function in the same module (names are short, a few hundred rows).

**Why:** The rules are already designed (D8, D10 rejected `pg_trgm` and `unaccent`). A pure function is easy to test exhaustively with fake names.

**Alternatives:** `rapidfuzz` or `python-Levenshtein`, a dependency for 15 lines of code. Rejected under the simplicity principle.

## R3. The lookup API and multiple matches

**Decision:** One endpoint, `POST /api/household/lookup`, with `{first_name, last_name, household_id?}`.
- No match: 404 `{"detail": "No match"}` with a generic message. The guest is told to contact the couple.
- One match: sets the `guest_link` cookie (R1), 204.
- Several matches and no `household_id`: 300-style answer as **200** `{"choices": [{"id", "display_name"}]}`. No cookie is set.
- Several matches and a `household_id` that's among them: sets the cookie, 204. Not among them: 404, the same as no match.

It's stateless: the second call repeats the names, and the backend re-runs the match, so only a household from the match is ever accepted.

**Why:** No server state, and it can't be used to confirm an arbitrary household id. Showing `display_name` only after both names match follows D8.

## R4. Lookup rate limit

**Decision:** Per client IP, **every** lookup attempt counts (success or not), **10 per 15 minutes**, then 429. It's in memory, in the style of D17's login limiter: `LookupRateLimiter.try_take(ip) -> bool` checks **and** counts under one lock, before any matching, so parallel requests can't all slip past the check.

**Why:** Unlike a 128-bit token, names are guessable, and a *success* is what reveals something (that a household exists, plus display names when there are several matches), and a success now signs the browser in as that household. So successes must count. Ten attempts covers a guest fumbling a nickname a few times, and the numbers go in the decision record. D20's caveat applies: `X-Forwarded-For` can be spoofed, so this slows guessing but isn't a security boundary.

**Alternatives:** Counting only failures, like links. Rejected, because successful probing is the risk.

## R5. Claim concurrency

**Decision:** Claim in one transaction: `SELECT … FROM registry_item WHERE id = :id AND deleted_at IS NULL FOR UPDATE` (`select(RegistryItem)…with_for_update()`), **then** sum that item's claims **in a separate query** (a sum folded into the locking statement would read the snapshot from before the wait and over-claim), check `claimed + quantity <= quantity_desired`, insert the claim, commit. Admin "mark covered" goes through the same function. Over-claim gets 409 `{"detail": "Only N left"}`.

**Why:** A row lock on the item serializes claims for that item only. It's simple, and it's testable with two connections.

**Alternatives:** A `claimed` counter column with a CHECK (rejected in brainstorming: drift, and it loses history). `SERIALIZABLE` isolation with retries: more code for no benefit at this size.

## R6. Reveal gating and the clock

**Decision:** A new required setting, `REGISTRY_REVEAL_AT` (`AwareDatetime`, like `RSVP_DEADLINE`). The admin registry endpoints get the current time from a small dependency, `get_now()`, which tests override. Before the reveal they serialize claims as counts plus an `admin_marks` list. On and after it they add a `claimers` list. The "revealed" decision lives in one function, `claims_revealed(now, reveal_at)`, and every `AdminItem` is built by one serializer, `admin_item(item, totals, claims, revealed)`, so no admin response can skip the gate, with tests on both sides of the boundary.

**Why:** Enforced on the server, with one place to audit. Tests move the clock without monkeypatching `datetime`.

**Known gap:** `audit_log` rows for claims carry `household_id`. The future admin audit-log view (#37) must hide registry-claim rows before the reveal. That's noted in #69 and the decision record. Admins reading the database directly aren't prevented, and aren't meant to be.

**Accepted gap (honor system, agreed with the couple):** any browser holding a household's cookie sees that household's own claims ("Yours" markers, `GET /api/household/registry/claims`). That includes an admin who opens a copied link to test it, or who types a guest's name into the lookup. Three things make it unlikely and easy to spot (R14). The reveal keeps the surprise for a couple who doesn't go looking. It isn't an access boundary. D23 says so, and the admin household page gets a line near Copy link: "Opening this link signs you in as this household." Claims with a household id are also never written to application logs, since Render's logs are visible to admins.

## R7. Public listing and "my claims"

**Decision:** `GET /api/registry/items?offset=0&limit=10` (public, no cookie read). It returns `{items: [...], next_offset: int | null}` with `claimed` (clamped to `desired`, so the public never sees "5 of 4") and `desired` per item and no household data. The household's own claims come from a separate `GET /api/household/registry/claims` (requires a household), and the frontend merges them.

**Why:** The public endpoint never needs to read a cookie, so it can't leak per-household data by mistake, and it stays cache-friendly. Offset paging is fine for a few dozen items. A reorder during a scroll might show an item twice, which is accepted.

**Frontend:** TanStack `useInfiniteQuery` plus an `IntersectionObserver` sentinel that also renders a visible "Show more" button (for keyboard and screen-reader users, and so the footer stays reachable), `loading="lazy"` on `<img>`, and an `onError` that swaps in the placeholder tile.

## R8. Ordering

**Decision:** `registry_item.position` (int, not unique). The admin reorders with `PUT /api/admin/registry/order {ids: [...]}`, which rewrites the positions of all active items in one transaction (rejected unless the ids are exactly the active set). New items go to the end. Positions and `deleted_at` are changed through ORM objects, never bulk `update()`, so the audit log records them (audit.py doesn't log bulk statements).

**Why:** A few dozen rows. Rewriting them all is simpler than fractional ranks, and each change is audited.

## R9. Auditing and erasure

**Decision:** Add `RegistryItem` and `RegistryClaim` to `TRACKED` in `wedding/audit.py`. Add `(RegistryClaim.__table__, "household_id")` to `CASCADES["household"]`, so claims Postgres deletes on erasure are logged before `erase_household` purges the household's audit rows. Claims have `household_id`, so `_household()` attributes them automatically. Items have none, so their rows log with no household.

Also add `CASCADES["registry_item"] = [(registry_claim, item_id)]`, so a future hard delete of an item logs its claims. The existing audit test that assumes only `event` rows have no household must learn that items and admin marks have none either.

Undo **deletes** the claim row (the audit row keeps its history). It isn't soft-deleted, so "claimed" stays a plain sum.

## R10. Admin "mark covered"

**Decision:** An admin mark is a `registry_claim` with `household_id = NULL`, made through the same claim function (so it respects the remaining quantity). Admins can delete only claims with a NULL household. The admin actor is recorded by the audit log as `admin:<id>`, so the claim needs no `created_by` column.

## R11. Personal links to the registry

**Decision:** Add `'registry'` to `GUEST_PAGES` in `frontend/src/lib/guestPages.ts`, so `/h/<token>/registry` signs a household in and lands on the registry. Add a "Registry" entry to the guest navigation in `frontend/src/content/guestNav.ts`. The home page has no Registry card today, so none is linked.

## R12. Coordination with in-flight work

#64 (the address form, PR #74) is being built in parallel and also edits `guest_api.py`, `guestPages.ts`, `router.tsx`, `main.py` (a 422 handler that stops echoing submitted values), `names.py` and `lib/api.ts` (`apiPut`, `fieldErrors`). Name lookup (sub-issue D) **must** start from a `main` that includes #74's 422 handler, or the default 422 would echo typed names. The sub-issues here should start from a `main` that includes #64 where possible, and expect small merge conflicts in those three files.

## R13. Rolling out the new required settings

The dev API deploys from `main` automatically. If `REGISTRY_REVEAL_AT` isn't in the service's environment when new code starts, `get_settings()` fails at startup. So the PR that adds it must confirm, before merging, that the dev Blueprint has synced it (or set it in the dashboard), and tell developers to add it to their `.env`. Production (manual deploys) gets the real reveal date before its first deploy.

## R14. Keeping the couple from seeing claims by accident

The couple asked for three safeguards instead of a "copy links, don't click them" rule:

1. **Claims are hidden when the browser is signed into the admin dashboard.** The admin session cookie (`admin_session`, `Path=/api`) is sent with household requests too. If it's valid:
   - `GET /api/household/registry/claims` returns `{"claims": [], "hidden_for_admin": true}`.
   - `POST` and `DELETE` on household claims return 403 ("You're signed in to the admin dashboard. Use Mark covered there instead.").
   - The registry page shows a short note instead of "Yours" markers.
   
   This covers the likeliest case: the couple testing a link on the laptop they manage the site from. It's implemented as one small helper, `admin_present(session, request)`, using the existing `admin_for_token`.
2. **A "Not you? Sign out" link.** `POST /api/household/signout` deletes `guest_link` (204, even with no cookie), and the frontend clears its household queries. It also serves guests on shared devices (the follow-up D22 left for later).
3. **A signed-in indicator in the guest header.** When `GET /api/household/me` succeeds, the header shows "Signed in as <display name>" with the sign-out link next to it, so anyone signed in as the wrong household (a borrowed phone, a tested link) can see it and fix it. It uses the existing `/me` endpoint and the `SiteHeader` layout. On phones it sits below the nav, and the style guide's text pairings apply.

**Alternatives:** relying on the couple remembering a rule (the couple rejected it); blocking guest sign-in entirely while an admin session exists (too surprising if they want to test the address form).
