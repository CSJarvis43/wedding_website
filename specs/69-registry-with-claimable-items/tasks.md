---
description: "Tasks for #69, Registry with claimable items"
---

# Tasks: Registry with claimable items

**Input**: `specs/69-registry-with-claimable-items/` (spec.md, plan.md, research.md, data-model.md, contracts/api.md, quickstart.md)

**Tests**: Required. The constitution (II) makes logic test-first. Every "write failing tests" task comes first and must fail (red) before its implementation task.

**Organization**: Grouped by user story, then split into sub-issues (see the end). `start-work` implements tasks, not `speckit-implement`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- Paths are relative to the repo root (`backend/`, `frontend/`, `docs/`)

---

## Phase 1: Setup

- [ ] T001 Test first in `backend/tests/test_settings.py`: `REGISTRY_REVEAL_AT` missing fails, and a naive datetime fails. Then add `registry_reveal_at: AwareDatetime` (required) to `backend/src/wedding/settings.py`, and set it in the `isolated_settings` fixture in `backend/tests/conftest.py`.
- [ ] T002 Test first in `backend/tests/test_render_yaml.py`: both Blueprints declare `REGISTRY_REVEAL_AT`. Then add it to `render.yaml` and `render.production.yaml`, and add `REGISTRY_REVEAL_AT=2099-01-01T00:00:00+00:00` to `.env.example` (an obvious placeholder, far in the future, so local dev starts hidden). Comment: "When admins start seeing who claimed each gift. Set it to the wedding day." The real date comes from the couple. **Before merging** (research R13): confirm the dev Blueprint has synced the variable, or set it in the dashboard, and tell developers to add it to their `.env`.

## Phase 2: Foundational (blocks all registry stories)

- [ ] T003 Write failing model and constraint tests in `backend/tests/test_registry_models.py`, one per CHECK in data-model.md, verbatim: `name_length` (`length(trim(name)) between 1 and 200`), `note_length` (≤ 1000), `price_nonneg` (`price_cents >= 0`), `store_url_http` (`store_url ~ '^https?://'`, ≤ 2000), `image_url_http` (`image_url ~ '^https?://'`, ≤ 2000, nullable), `quantity_desired_positive` (`>= 1`), and claim `quantity_positive` (`>= 1`). Also: `registry_claim.household_id` is nullable, and deleting a household cascades its claims.
- [ ] T004 Create `RegistryItem` and `RegistryClaim` in `backend/src/wedding/models/registry.py` per data-model.md (`position` int default 0, `created_at` via `now_column()`, `deleted_at`, FKs with `ondelete="CASCADE"`, the indexes `(position, id) WHERE deleted_at IS NULL`, `(item_id)` and `(household_id)`), and export them from `backend/src/wedding/models/__init__.py`.
- [ ] T005 Write `backend/migrations/versions/0003_add_registry.py` (upgrade + downgrade), and make T003 and `backend/tests/test_migrations.py` (model and migration agree, downgrade works) pass.
- [ ] T006 Write failing audit tests in `backend/tests/test_audit_log.py`: create, update and delete of items and claims write audit rows with the actor. Claim rows carry `household_id`, and items and admin marks have none. Erasing a household logs, then purges, its cascaded claims. Update the existing `TRACKED` factory dict and `test_each_row_records_its_household` (it currently assumes only `event` rows have no household) for `registry_item` and admin marks.
- [ ] T007 In `backend/src/wedding/audit.py`: add `RegistryItem` and `RegistryClaim` to `TRACKED`, add `(RegistryClaim.__table__, "household_id")` to `CASCADES["household"]`, and add `CASCADES["registry_item"] = [(RegistryClaim.__table__, "item_id")]`, so T006 passes.
- [ ] T008 Write failing tests in `backend/tests/test_registry_claims.py` for `backend/src/wedding/registry.py`:
  - `totals(session, item_ids)` returns claimed per item.
  - `claim(session, item_id, household_id | None, quantity)` refuses removed or missing items (`ItemNotFound`) and quantities past remaining (`NotEnoughLeft(remaining)`).
  - `claims_revealed(now, reveal_at)` is False one microsecond before and True at the exact instant.
  - **Race test recipe:** session A calls `claim()` for the last unit and flushes without committing. Session B's `claim()` runs in a thread (with `SET lock_timeout = '5s'` so it can't hang). Sleep ~0.3 s, commit A, join B. Assert B raised `NotEnoughLeft` and the total equals desired. Confirm the test goes red when `with_for_update()` is removed.
- [ ] T009 Implement `totals`, `claim`, `claims_revealed` and their exceptions in `backend/src/wedding/registry.py`, so T008 passes. Lock with `select(RegistryItem).where(id, deleted_at is null).with_for_update()`, **then** sum claims in a separate query (research R5).
- [ ] T010 [P] Create `backend/src/wedding/registry_api.py` with a `get_now()` dependency (returns `datetime.now(UTC)`) and three routers (public `/api/registry`, household `/api/household/registry`, admin `/api/admin/registry`), and include them in `backend/src/wedding/main.py`.

**Checkpoint**: Tables, auditing and the claim rule exist and are tested.

---

## Phase 3: User Story 1, the couple builds the registry (P1) 🎯 MVP

**Independent test**: Admin API and page tests. Quickstart scenario 1.

- [ ] T011 [US1] Write failing tests in `backend/tests/test_registry_admin_api.py` for `GET/POST /api/admin/registry/items`, `PATCH/DELETE /api/admin/registry/items/{id}` and `PUT /api/admin/registry/order` per contracts/api.md:
  - 401 without an admin. 422 for non-http(s) URLs, `desired < 1` and over-long fields.
  - New items are appended. Delete is soft (hidden from the list, row and claims kept).
  - Order must be exactly the active ids. `over_claimed` is true after lowering `desired` below `claimed`.
  - Item changes, reorders and deletes each write audit rows with actor `admin:<id>`.
- [ ] T012 [US1] Implement those routes in `backend/src/wedding/registry_api.py`, with `reorder(session, ids)` in `registry.py` and **one** serializer `admin_item(item, totals, claims, revealed)` for every `AdminItem` (the gate itself lands in T039). Change positions and `deleted_at` through ORM objects, never bulk `update()`. T011 passes.
- [ ] T013 [P] [US1] Write failing tests in `frontend/src/lib/api.test.ts` for new `apiPatch` and `apiDelete` helpers (if #74 hasn't already added them, reuse its `apiPut` and error handling), and in `frontend/src/lib/registry.test.ts` for the registry API helpers.
- [ ] T014 [US1] Implement `apiPatch` and `apiDelete` in `frontend/src/lib/api.ts`, and the helpers in `frontend/src/lib/registry.ts`.
- [ ] T015 [P] [US1] Write failing tests in `frontend/src/pages/admin/RegistryAdminPage.test.tsx`: the list with "N of M claimed", add (validation: name required, http(s) store URL, desired ≥ 1), edit, remove with confirm, up/down calls the order API, and API errors shown.
- [ ] T016 [US1] Build `frontend/src/pages/admin/RegistryAdminPage.tsx` and add the `/admin/registry` route in `frontend/src/router.tsx` behind `RequireAdmin`. `AdminLayout` has no navigation today, so add a minimal nav to `frontend/src/pages/admin/AdminLayout.tsx` (Households, Registry). Use `components/ui` and style-guide tokens only.
- [ ] T017 [P] [US1] Test first in `backend/tests/test_seed.py`, then add 6–8 generic items (for example "Dutch oven", "Dinner place settings" ×8, "Stand mixer") to `backend/src/wedding/seed.py`, idempotent on re-run.

## Phase 4: User Story 2, anyone browses (P1)

**Independent test**: Public list and `RegistryPage` tests. Quickstart scenarios 2–3.

- [ ] T018 [US2] Write failing tests in `backend/tests/test_registry_api.py` for `GET /api/registry/items`:
  - No cookie needed. Order is `(position, id)`. Removed items are excluded.
  - `limit` defaults to 10. 0, 51 and negative offsets get 422. `next_offset` is correct, including null at the end.
  - `claimed` is clamped to `desired`.
  - No household fields even when claims exist (assert on the keys).
- [ ] T019 [US2] Implement the public list route in `backend/src/wedding/registry_api.py`, so T018 passes.
- [ ] T020 [P] [US2] Write failing tests in `frontend/src/pages/RegistryPage.test.tsx`:
  - Renders the first page, and loads the next both when the sentinel intersects (mock `IntersectionObserver`) and when "Show more" is clicked.
  - "N of M claimed" when M > 1. "Purchased" with claiming disabled when full.
  - A failed `<img>` becomes the placeholder. `loading="lazy"` on images.
- [ ] T021 [US2] Build `frontend/src/pages/RegistryPage.tsx` (`useInfiniteQuery`) and `frontend/src/components/registry/RegistryItemCard.tsx`. Add the `/registry` route under `GuestLayout` in `frontend/src/router.tsx`, a "Registry" entry in `frontend/src/content/guestNav.ts`, and `'registry'` to `GUEST_PAGES` in `frontend/src/lib/guestPages.ts` (update its comment). Style-guide tokens, lilac wash accent, square and flat.

## Phase 5: User Story 4, recognized by name: backend (P1)

Independent of the registry tables. It can start as soon as #74's 422 handler is on `main` (research R12).

- [ ] T022 [P] [US4] Write failing tests in `backend/tests/test_lookup.py` for `match_households` and `levenshtein` in `backend/src/wedding/lookup.py`, covering every rule in `docs/data-model.md` "Name lookup":
  - Accents and punctuation. Hyphenated last names split **before** cleaning, with empty parts ignored.
  - Nickname. A 3+ letter prefix matches and a 2-letter one doesn't.
  - Distance 1 for ≤ 5 letters, 2 for longer.
  - `added_by_household` guests and removed households or guests never match.
  - A last name alone, or a name that cleans to `""`, matches nothing.
  - Several households come back in a stable order.
  - Fake names only.
- [ ] T023 [US4] Implement `backend/src/wedding/lookup.py`, so T022 passes.
- [ ] T024 [US4] Write failing tests in `backend/tests/test_guest_auth.py` for `LookupRateLimiter.try_take(ip) -> bool` in `backend/src/wedding/guest_auth.py`, which checks and counts under one lock: 10 per 15 minutes per IP, every attempt counts, windows expire. Then implement it, alongside `LinkRateLimiter`.
- [ ] T025 [US4] Write failing tests in `backend/tests/test_lookup_api.py` (with an autouse fixture resetting the limiter, like `reset_link_limiter` in `test_guest_api.py`) per contracts/api.md:
  - One match: 204 and sets `guest_link` with the household's link token and the same attributes as `open_link`. Several: 200 `choices`, no cookie.
  - A valid `household_id`: 204. An id outside the match, or no match: the same 404 body. Blank names: 422 **whose body contains neither typed name**.
  - The 11th attempt gets 429, and successes count. 15 parallel requests give exactly 10 non-429 responses.
  - Typed names never appear in log records (`caplog`).
  - After a lookup, `GET /api/household/me` works, and a write (for example `PUT /api/household/address`, from #74) is audited as `household:<id>`.
- [ ] T026 [US4] Implement `POST /api/household/lookup` in `backend/src/wedding/guest_api.py`, sharing the cookie-setting code with `open_link`, so T025 passes.

## Phase 6: User Stories 3 and 5, claim and undo: backend (P1/P2)

- [ ] T027 [US3] Write failing tests in `backend/tests/test_registry_api.py` for `POST` and `GET /api/household/registry/claims`:
  - 401 without a household. 404 for a missing or removed item. 409 `"Only N left"` past remaining.
  - 201 returns the claim plus the updated item. GET lists only this household's claims.
  - The audit actor is `household:<id>`. No log record contains a claim's household id.
- [ ] T028 [US3] Implement both routes with `registry.claim` and `require_household`, so T027 passes.
- [ ] T029 [US5] Write failing tests for `DELETE /api/household/registry/claims/{id}`: 204 for own claim (count restored, audit row written). 404 for another household's claim, an admin mark or a missing id. 401 without a household.
- [ ] T030 [US5] Implement the undo route, so T029 passes.

## Phase 7: User Stories 3, 4 and 5: guest UI

- [ ] T031 [P] [US3] `shadcn add dialog` (Base UI, keep `"style": "base-nova"`) and restyle `frontend/src/components/ui/dialog.tsx` to the guide (square, flat, tokens). Test first in `dialog.test.tsx`: focus moves into the dialog, Escape closes it, and focus returns to the trigger.
- [ ] T032 [P] [US4] Write failing tests in `frontend/src/components/registry/NameLookupForm.test.tsx`: both fields are required. 204 → `onRecognized`. 200 choices → a radio list of display names, and choosing re-posts with `household_id`. 404 → "contact the couple". 429 → "Too many attempts, try again later".
- [ ] T033 [US4] Build `frontend/src/components/registry/NameLookupForm.tsx`.
- [ ] T034 [P] [US3] Write failing tests in `frontend/src/components/registry/ClaimDialog.test.tsx`:
  - The quantity picker shows only when remaining > 1 (max = remaining). The reveal notice text is shown.
  - When `/api/household/me` is 401, `NameLookupForm` shows first, and after recognition the same item continues to the confirm step.
  - Confirming posts the claim and invalidates the list and my-claims queries, then shows a prominent **"Go to store"** link (`<a target="_blank" rel="noopener noreferrer">`, check its href). No `window.open` after an await.
  - A 409 shows "Only N left".
- [ ] T035 [US3] Build `frontend/src/components/registry/ClaimDialog.tsx` on the new dialog, and wire "I'll get this" and "Yours (N)" markers (from my-claims) into `RegistryItemCard` and `RegistryPage`.
- [ ] T036 [P] [US5] Write failing tests in `RegistryPage.test.tsx`: "Yours (2)" shows an undo control. Undo confirms, calls DELETE and refreshes both queries.
- [ ] T037 [US5] Add the undo control to `RegistryItemCard.tsx`.

## Phase 8: User Story 6, coverage without spoilers (P2)

- [ ] T038 [US6] Write failing tests in `backend/tests/test_registry_admin_api.py` (overriding `get_now`, with a household claim created through `registry.claim`):
  - **Before the reveal, call every admin endpoint that returns an item** (list, create, patch, mark). Each body has no `claimers` key and no household id or display name anywhere (string search).
  - At and after the reveal, `claimers` lists household id, display name and quantity.
  - `POST /items/{id}/marks` respects remaining (409). `DELETE /marks/{id}` works for admin marks and 404s for household claims.
- [ ] T039 [US6] Implement the gate inside `admin_item(...)` and add the mark routes in `backend/src/wedding/registry_api.py`, so T038 passes.
- [ ] T040 [P] [US6] Write failing tests in `RegistryAdminPage.test.tsx`: shows "Who claimed what appears on <date>" before the reveal and the claimer list after. "Mark covered" with a quantity. Remove a mark. The over-claimed flag.
- [ ] T041 [US6] Add the reveal banner, claimer list, marks and over-claimed flag to `RegistryAdminPage.tsx`. Add the line "Opening this link signs you in as this household." near Copy link on `frontend/src/pages/admin/HouseholdPage.tsx` (research R6).

## Phase 8b: User Story 7, who am I signed in as (P2)

Task IDs T046–T052 were added after the first draft, so they're out of numeric order.

- [ ] T046 [US7] Write failing tests in `backend/tests/test_guest_api.py` for `POST /api/household/signout`: 204 with or without a cookie, and the response deletes `guest_link` with the same path and attributes it was set with.
- [ ] T047 [US7] Implement the sign-out route in `backend/src/wedding/guest_api.py`, so T046 passes.
- [ ] T048 [P] [US7] Write failing tests in `frontend/src/components/layout/SiteHeader.test.tsx` (or `layout.test.tsx`): with `/api/household/me` returning 200, the header shows "Signed in as <display name>" and "Not you? Sign out". Clicking it posts to sign-out, removes the household queries and hides the indicator. With 401 nothing is shown. It works at phone widths.
- [ ] T049 [US7] Add the indicator and sign-out link to `frontend/src/components/layout/SiteHeader.tsx` (a `useHousehold()` hook in `frontend/src/lib/` wrapping `/api/household/me`), using style-guide tokens and an existing contrast pairing.
- [ ] T050 [US7] Write failing tests in `backend/tests/test_registry_api.py`: with a valid `admin_session` cookie as well as `guest_link`, `GET /api/household/registry/claims` returns `{"claims": [], "hidden_for_admin": true}`, and `POST`/`DELETE` claims return 403 with the "Mark covered" message. An expired or invalid admin cookie changes nothing.
- [ ] T051 [US7] Implement `admin_present(session, request)` (uses `admin_for_token`) and apply it in the household claim routes in `backend/src/wedding/registry_api.py`, so T050 passes.
- [ ] T052 [P] [US7] Test first in `RegistryPage.test.tsx`: when `hidden_for_admin` is true the page shows "You're signed in to the admin dashboard, so claims are hidden here" and no "Yours" markers. Then implement it in `RegistryPage.tsx`.

## Phase 9: Polish and docs

- [ ] T042 [P] Add **D24: Registry** to `docs/decisions.md`:
  - The registry: on-site, claims as rows with a computed count, the per-item row lock, `REGISTRY_REVEAL_AT` enforced through one serializer, `image_url` until #73, and offset paging.
  - The safeguards against accidental spoilers (research R14): claims are hidden when an admin session is present, the "Signed in as" header with sign-out, and the note by Copy link. Plus the #37 caveat.
  - Name lookup: link-level access including the address, and the rate limit (10 attempts per 15 minutes per IP, successes count).
  - Lookup signs in with the D22 `guest_link` cookie, as D22's note planned, because lookup grants the same access as the link. The RSVP shared word was considered and dropped (a hurdle for older guests), so no signed cookie is needed.
  - Remove "Registry" from "Still open".
- [ ] T043 [P] Update `docs/data-model.md`: the two tables, a registry_claim row in "Personal data", a note in "How guests get in" that lookup sets the same cookie (pointing to D24), "Registry" removed from "Deferred", and the lookup rate-limit numbers.
- [ ] T044 Run `frontend-designer` to audit `RegistryPage`, `RegistryItemCard`, `ClaimDialog`, `NameLookupForm`, `dialog` and `RegistryAdminPage` against `docs/design/STYLE_GUIDE.md`. Add any new contrast pairings to the guide.
- [ ] T045 Write `quickstart.md` as a registry test plan (#77–#83) that someone with no context can run. A full-site test run executes it later, not this task.

---

## Dependencies

- A (T001–T010) → B, C, E1, F. D depends on nothing in A (it needs #74's 422 handler on `main`).
- E2 needs C, D and E1. F needs A and B (its tests make claims with `registry.claim`).
- Each PR writes its own part of D24 and the data model. F finalizes them.

## Parallel examples

- After A: B ∥ C ∥ E1. D can run alongside all of them.
- Within a PR, the [P] test tasks can be written together once the contracts are fixed (frontend tests mock `fetch`).

## Implementation strategy

MVP = A + B + C: the couple publishes a browsable registry. D, E1 and E2 add claiming, and F adds the reveal-gated admin view.

## Sub-issues (one PR each)

| # | Title | Tasks | Depends on |
|---|---|---|---|
| A | Registry tables, reveal setting and claim rules | T001–T010 | — |
| B | Admin registry management | T011–T017 | A |
| C | Public registry page | T018–T021 | A |
| D | Name lookup | T022–T026 | #74 on `main` |
| E1 | Claim and undo APIs, hidden for admins | T027–T030, T050–T051 | A |
| E2 | Claim, lookup and undo on the registry page | T031–T037, T052 | C, D, E1 |
| F | Reveal-gated admin view and marks | T038–T041 | A, B |
| G | "Signed in as" header and sign out | T046–T049 | — (can ship any time) |
| — | Docs and polish | T042–T045, as each PR lands. F finalizes D24 | — |
