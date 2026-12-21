# Quickstart: validating the registry

How to check the feature end to end once it's built. Implementation details are in `tasks.md`.

## Prerequisites

- The worktree is set up (`.env` linked, `mise trust`), with `REGISTRY_REVEAL_AT` set in `.env`. The user sets these; Claude can't edit `.env`.
- `docker compose up --build` from the repo root (Postgres, the API on :8000, the site on :3000).
- `uv run python -m wedding.seed` from `backend/` loads fake households, guests and a few generic registry items.

## Automated checks

```bash
cd backend && uv run pytest && uv run ruff check . && uv run ruff format --check .
cd frontend && pnpm test && pnpm lint && pnpm typecheck && pnpm format:check
```

## Manual scenarios

| # | Do | Expect |
|---|---|---|
| 1 | Sign in at `/admin/login`, open the registry admin page, add 12 items, move one to the top with its up button | They appear in the new order on `/registry` |
| 2 | Open `/registry` in a private window | 10 items, then the rest load on scroll. No "mine" markers |
| 3 | Give one item a bad picture URL | A placeholder tile appears |
| 4 | Copy a seeded household's link from `/admin/households/<id>`, open `<link>/registry`, claim 2 of an item wanting 4 | "2 of 4 claimed", marked as yours, and the store opens |
| 5 | In a private window, "I'll get this" → type a seeded guest's nickname + last name with one typo | Recognized, and the claim completes |
| 6 | Type a surname alone, or a made-up name | "Please contact the couple". No names shown |
| 7 | Submit 11 lookups quickly from one browser | The 11th gets "Too many attempts" |
| 8 | As household B, try to undo household A's claim (from the API) | 404 |
| 9 | Admin page with `REGISTRY_REVEAL_AT` in the future | Counts and admin marks only, no households |
| 10 | Set `REGISTRY_REVEAL_AT` in the past, restart the API | Each item lists its claimers |
| 11 | Admin "mark 1 covered", then remove it | The guest count goes up, then back down |
| 12 | After scenario 5, open the address page | The lookup session can send the address, like a link session |
| 13 | Query `audit_log` | Rows for item changes, claims, undos and marks, with the actors |
| 14 | Open a household link | The header shows "Signed in as <household>". "Not you? Sign out" clears it |
| 15 | Sign into `/admin`, then open a household link in the same browser and go to `/registry` | No "Yours" markers. Claiming shows the "use Mark covered" message |
