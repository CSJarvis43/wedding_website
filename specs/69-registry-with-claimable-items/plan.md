# Implementation Plan: Registry with claimable items

**Branch**: `feat/69-registry-with-claimable-items` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/69-registry-with-claimable-items/spec.md`

## Summary

An on-site registry. Admins manage items. Anyone browses, paginated 10 at a time. A recognized household claims units of an item and can undo its own claims. Admins see claim counts, and see who claimed what only after `REGISTRY_REVEAL_AT`. It's built as two new tables (`registry_item`, `registry_claim`), both audited, with claims as rows and the claimed count always computed. Claims are serialized per item with a row lock.

The same work builds **name lookup** (D8) for guests without their link. A successful lookup signs the guest in with the existing D22 `guest_link` cookie, with the same access as the link, including the address form (research R1). No RSVP shared word.

## Technical Context

**Language/Version**: Python 3.13 (backend), TypeScript + React (frontend), Node 24

**Primary Dependencies**: FastAPI, SQLModel, Alembic, psycopg 3. React Router, TanStack Query, Tailwind, shadcn/ui (Base UI). No new dependencies: HMAC and Levenshtein use the standard library and a small local function.

**Storage**: Postgres, with one new migration (`0003_add_registry.py`)

**Testing**: pytest against a per-worktree Postgres (D16). Vitest + React Testing Library.

**Target Platform**: Render web service + static site (D4, D20)

**Project Type**: Web application (`backend/` + `frontend/`)

**Performance Goals**: The registry's first screen shows without waiting for pictures. Lists are a few dozen items, so totals are computed per request.

**Constraints**: No PII in the repo. Names typed into lookup are never logged. Claimers are hidden from admins until the reveal. No item can be over-claimed by guests, even under concurrency.

**Scale/Scope**: About 150 households and a few dozen items, with two admins.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. No PII or secrets | Fake data only in tests and seed (Jane Doe, "Dutch oven"). `REGISTRY_REVEAL_AT` gets a placeholder in `.env.example`. Lookup names are never logged. Claims are listed as personal data. | ✅ |
| II. Test-first | Every task with logic starts with a failing test: matching, the lookup API and its limit, the claim race, undo permissions, reveal gating, audit rows, pagination, and the frontend claim flow. | ✅ |
| III. Python owns the server | All rules live in FastAPI. The frontend only calls the API. | ✅ |
| IV. Small, reviewable changes | An epic with a spec PR, then 8 sub-issues (see tasks.md), each one PR. | ✅ |
| V. Simplicity | No new libraries, no new services, offset paging, positions rewritten on reorder. Name lookup reuses the D22 cookie. | ✅ |

Post-design re-check: still passes. The design adds no service and no new mechanism.

## Project Structure

### Documentation (this feature)

```text
specs/69-registry-with-claimable-items/
├── spec.md
├── plan.md            # this file
├── research.md        # R1–R12 decisions
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── checklists/requirements.md
└── tasks.md           # /speckit-tasks
```

### Source Code

```text
backend/
├── src/wedding/
│   ├── settings.py              # + registry_reveal_at, secret_key (validated)
│   ├── lookup.py                # NEW: match_households(), levenshtein()
│   ├── guest_auth.py            # + LookupRateLimiter
│   ├── guest_api.py             # + POST /lookup (sets the D22 cookie), POST /signout
│   ├── registry.py              # NEW: claim(), totals, claims_revealed(), reorder()
│   ├── registry_api.py          # NEW: public, household and admin registry routes
│   ├── main.py                  # include registry router
│   ├── audit.py                 # TRACKED + CASCADES
│   ├── seed.py                  # + generic items
│   └── models/registry.py       # NEW: RegistryItem, RegistryClaim
├── migrations/versions/0003_add_registry.py
└── tests/
    ├── test_lookup.py  test_lookup_api.py
    ├── test_registry_models.py  test_registry_claims.py
    ├── test_registry_api.py  test_registry_admin_api.py
    └── (extend) test_settings.py  test_audit_log.py  test_seed.py  test_migrations.py

frontend/src/
├── lib/registry.ts (+ .test.ts)        # API calls + query keys
├── lib/guestPages.ts                   # + 'registry'
├── pages/RegistryPage.tsx (+ .test.tsx)
├── components/registry/
│   ├── RegistryItemCard.tsx            # picture/placeholder, counts, buttons
│   ├── ClaimDialog.tsx (+ .test.tsx)   # quantity, reveal notice, inline lookup
│   └── NameLookupForm.tsx (+ .test.tsx)
├── pages/admin/RegistryAdminPage.tsx (+ .test.tsx)
├── router.tsx                          # /registry, /admin/registry
├── content/guestNav.ts                 # + Registry nav entry
├── components/layout/SiteHeader.tsx    # + "Signed in as …" + sign out
├── lib/useHousehold.ts                 # /api/household/me hook
├── lib/api.ts                          # + apiPatch, apiDelete
├── components/ui/dialog.tsx (+ test)   # shadcn add, restyled
├── pages/admin/AdminLayout.tsx         # + minimal nav
└── pages/admin/HouseholdPage.tsx       # + "signs you in" note by Copy link

docs/decisions.md      # D23 registry (incl. lookup sign-in, no RSVP word)
docs/data-model.md     # tables, personal data, How guests get in, Deferred
.env.example           # REGISTRY_REVEAL_AT
render.yaml, render.production.yaml   # REGISTRY_REVEAL_AT
```

**Structure Decision**: The existing web-app layout. Registry rules live in one module (`registry.py`) so the guest and admin routes share the claim function. Routes go in their own router file (`registry_api.py`), mounted on the same app as `guest_api` and `admin_api`.

## Complexity Tracking

None. The design adds no new service, dependency or mechanism.

## Open items for the reviewer

- The decision number: D22 is the latest. This uses **D23** for the registry, including the lookup sign-in. If #64 or another branch claims D23 first, renumber.
- The real `REGISTRY_REVEAL_AT` (the wedding day) is public content, but its exact value comes from the couple, for the Render Blueprints.
