# Wedding Website: Project Handoff

Context for a Claude Project. It summarizes the decisions made so far so new conversations start from the same place. The source of truth for day-to-day conventions is `CLAUDE.md` in the repo.

- **Repo:** https://github.com/CSJarvis43/wedding_website (public; contains no PII by design)
- **Status (2026-12-18):** The project is scaffolded (#16): `backend/` (FastAPI, settings, `/api/health`, Alembic), `frontend/` (Vite, Router, Query, Tailwind, shadcn), and a Docker Compose dev stack. The guest lookup and email decisions are made (D8, D9), and the core data model is designed (`docs/data-model.md`, D10) and built (#26): SQLModel models for all eight tables, the first Alembic migration, a required `RSVP_DEADLINE` setting, and a dev seed command with fake data. An audit log (D15, #33) records every change to the guest-data tables, with values. The visual design is decided (D12): a committed style guide (`docs/design/STYLE_GUIDE.md`) with tokens, fonts, restyled base components and a lint rule wired into the frontend (#28). The Python version is pinned in `backend/.python-version` so uv, CI and Docker agree, with a test that fails on drift (D14, #34), and each worktree runs its tests in its own database so parallel sessions don't wipe each other (D16, #38). The admin side has started (epic #41): the two admins log in with server-side sessions and login rate limits (D17, #45) and can reset a password from the CLI, which logs that admin out everywhere (#46), see the household list, and can import the guest list from a spreadsheet with an upload → preview → confirm flow (D18, #48); the Postable address import (#44) is the epic's last piece. Guest pages now share a three-column layout with drifting photo collages on desktop (D19, #50), showing placeholder tiles until the couple's photos are served from R2 (#54). Hosting is being set up (#49, which also closes #32): `render.yaml` defines production and a free-tier dev site (D20, D21), and the domain is the one piece still to choose. Open follow-ups: rejecting unknown `APP_ENV` values (#51), and an admin view of the audit log (#37). Next: address collection, and the first guest-facing pages built on the style guide.

## What we're building

A wedding website for guests and for the couple:

1. **Info pages:** our story, schedule, venue and travel, accommodations, FAQ.
2. **Address collection (first, before invitations are mailed):** each household gets a personal link (also available as a QR code), sent by hand by the couple, where guests submit their mailing address.
3. **RSVP with guest lookup:** a guest arrives by their link/QR or finds their household by name, then answers for everyone in it on one form: yes/no (or maybe, where an event allows it) per person per event, any allowed plus-ones by name, and optional dietary notes. No meal choices (buffet). Answers can be changed until one site-wide deadline, about a month out.
4. **Registry.**
5. **Photo uploads after the wedding:** guests upload photos they took. Each photo needs the couple's approval, and the gallery is only for recognized households.
6. **Admin dashboard:** the couple logs in to manage households, guests, and events, copy each household's link or QR, see who has sent an address, approve photos, view and export RSVPs, and see or restore anything removed. **Built so far:** login and the household list (#45), a CLI password reset (#46), and the guest list spreadsheet import (#48). **Open:** the Postable address import (#44), the audit-log view (#37).
7. **Announcements:** email to guests sent from the app.

**Guest page layout (built, #50):** on desktop every guest page sits between two 20% photo-collage panes of the couple that drift slowly in opposite directions, with a pause toggle; phones and admin pages get one column. Unknown URLs show a not-found page inside the layout. The panes show placeholders until the photos are served from a separate public R2 bucket (#54).

**Core data model (designed in #23; see `docs/data-model.md`):**
- **Tables:** `household`, `guest`, `event`, `event_invitee`, `rsvp_response`, `photo`, `admin_user`, `admin_session`, plus an `RSVP_DEADLINE` setting (a timezone-aware datetime, required at startup). Implemented in #26 as one Alembic migration.
- **Enums are CHECK constraints (D13):** `audience`, RSVP `status` and photo `status` are text columns limited by a named `CHECK`, not Postgres enums, so adding a value is a one-line migration. The database also enforces the unique link token (22+ URL-safe characters) and R2 key, the state and ZIP formats, an all-or-nothing household address, a non-negative plus-one allowance, positive photo sizes with image content types, lowercase admin emails, and the cascade/`SET NULL` deletes. A trigger checks each RSVP answer when it is written: the event takes RSVPs, an invited-only event lists the guest, and "maybe" is allowed. Other app-level rules (plus-one limits, the deadline, soft-delete filtering) are enforced by the API.
- **Seed:** `python -m wedding.seed` fills a local database with fake households, guests, events and answers. It runs only when `APP_ENV` is development or test, against a local database, and is safe to re-run.
- **Household:** the unit that's invited, with one invitation and one RSVP. It holds the display name (also the envelope line), a US mailing address, a never-expiring resettable link token, and a plus-one allowance.
- **Guest:** first and last name, an optional search-only nickname, optional dietary notes, and a flag for plus-ones the household added.
- **Events:** the welcome party, rehearsal (invited-only, no RSVP), wedding (no "maybe"), and after party. Each event says who's invited (everyone, or a per-guest list), whether it takes RSVPs, and whether "maybe" is allowed.
- **Answers:** stored per guest per event and overwritten on change. The old and new answers are kept in the audit log.
- **Audit log (D15):** a polymorphic `audit_log` table, written by SQLAlchemy session callbacks, records every insert, update, and delete made through the ORM on households, guests, events, invites, answers, and photos (including rows a delete cascades to), with the values (the full row, or `[old, new]` per changed field), who made the change (`system`, `admin:<id>` or `household:<id>`, never a name), and the household it belongs to. Bulk statements and raw SQL aren't logged, and neither is `photo.reviewed_by` being cleared when an admin is deleted. Admins read it by query for now. Rows are kept until an erasure request, which purges them along with the household.
- **Removing things:** households, guests, and events are soft deleted. A permanent delete is only for erasure requests.

## Tech stack (decided)

| Area | Choice |
|---|---|
| Frontend | React + TypeScript single-page app, built with Vite |
| Frontend routing / data | React Router, TanStack Query |
| Frontend tooling | pnpm, Node 24 LTS, ESLint, Prettier, Vitest + React Testing Library |
| Backend | Python 3.13 + FastAPI, managed with `uv`; the version is pinned in `backend/.python-version` (uv only reads it from there), and a test fails if it drifts from the Dockerfile, `mise.toml` or the root `.python-version` (D14) |
| Backend data | SQLModel + Alembic, Postgres |
| Admin auth | Server-side session cookie for the two admin accounts: created and reset by a CLI (no sign-up; a reset ends all that admin's sessions), argon2id passwords, a hashed 14-day session token in a strict `/api`-only cookie, and in-memory login rate limits counting failures (D17) |
| Admin imports | Upload → preview → confirm, with nothing stored between the steps; CSV or XLSX up to 1 MB and 1,000 rows, kept in memory; imports only add, matching names the same way as the guest lookup (D18) |
| Backend tooling | ruff (lint + format), pytest. Database tests run against a real Postgres (a disposable `*_test` database on Compose locally, one per worktree so parallel runs don't collide (D16), and a `postgres:17` service in CI), never SQLite. |
| Styling | Tailwind CSS + shadcn/ui; shadcn components are built on Base UI (the `base-nova` style, D11) |
| Visual design | "Sage, Lilac and Autumn" (D12): a light page, square corners, no shadows, no dark mode. Bodoni Moda for headings and Jost for text, self-hosted. The guide's color tokens in `index.css` drive shadcn's variables; hard-coded colors fail lint. Guest pages use a three-column desktop layout with drifting photo collages, the only motion besides fades (D19). |
| Hosting | Render: static site + web service + Postgres, defined in `render.yaml` (about $13–30/mo for production; confirm on render.com/pricing). Two stacks: production, which deploys only on a manual click, and a free-tier dev site (fake data only, `noindex`) that follows `main` (D21). Each static site proxies `/api/*` to its own backend, so the browser sees one origin (D20). |
| Photo storage | Cloudflare R2, private bucket, presigned uploads for guest photos (D5). The couple's collage photos go in a separate public bucket on a custom domain, listed by a committed manifest of file names (#54, planned) |
| Guest lookup | Two ways in, same result: a personal household link/QR, or name lookup (last name must match, first name forgiving); both set a signed household cookie |
| Data model conventions | Soft deletes, name matching in Python, link tokens stored as is, integer IDs (D10); enums as text + CHECK constraints (D13); an audit log written by SQLAlchemy callbacks, with values (D15) |
| Email | Resend for app-sent email (announcements, maybe RSVP confirmations) |
| CI | GitHub Actions: gitleaks secret scan, backend checks, frontend checks |
| Planning | Spec Kit v1.0.11 for large features; a plan template for small tasks |
| Local dev | Docker Compose (Postgres 17, backend with auto-reload, Vite on :3000); toolchains pinned in `mise.toml`, with the Python version also in `backend/.python-version` and the Dockerfile (D14) |

**Why a React + Vite SPA:** the couple is comfortable with React. The site mixes static info pages with app-like features (RSVP flow, admin dashboard, uploads). A static SPA keeps all server logic in Python and is the simplest thing to host and test. SEO doesn't matter for a wedding site, and link-preview meta tags can live in the static `index.html`.

**Rejected alternatives:**
- **Next.js:** it brings its own Node server, which would duplicate the Python backend.
- **Astro with React islands:** too much of the site is interactive, so it would mean two rendering models in one project.

**Why FastAPI:** the admin side is a **custom React dashboard**, so Django's built-in admin would go unused. FastAPI is lean and typed, and its OpenAPI schema can drive typed frontend clients. Rejected: Django + Ninja, Litestar.

**Why Render:** one platform, the simplest setup, predictable fixed plans, and infrastructure as code reviewed in PRs. Rejected: Railway (usage billing), Cloudflare Pages + Fly + Neon (three services to wire), a VPS (we'd own ops).

**Why R2:** no egress fees for a gallery guests browse repeatedly, and it's S3-compatible. Photos are PII, so access rules belong in the photo feature's spec.

**Why one origin and a separate dev site (D20, D21):** the frontend already calls relative `/api` paths and the admin cookie is `Secure`, `SameSite=Strict`, `Path=/api`, so a Render rewrite from the static site to the backend needs no CORS or cookie-domain settings. Rejected: an `api.` subdomain (needs CORS and a looser cookie). The dev site is on Render's free tier with its own database, so it costs nothing and can't touch real guest data. The catch is that its web service sleeps and its free Postgres expires, so it holds only fake data. Production is deployed by hand so a merge can't change the live site by accident. Unconfirmed: whether the static site's proxy passes the real client IP through to the login rate limit (D17).

**Why these admin sessions (D17):** server-side sessions can be revoked on logout, unlike JWTs or signed cookies, and storing only the token's hash means a leaked database can't be replayed as a login. With one web instance and two accounts, an in-memory limiter needs no new dependency; it counts failures only (5 per email, 20 per IP per 15 minutes). Argon2 runs at OWASP's 19 MiB profile with at most 6 checks at once, after a security review showed the default could exhaust a small instance. Unknown emails and wrong passwords get the same answer in the same time. Rejected: JWTs, a sign-up or invite flow, an email allowlist setting, `slowapi`.

**Why upload → preview → confirm imports (D18):** a preview catches a wrong file before anything reaches the site, so nothing needs undoing. The confirm sends the approved rows back and the server re-validates and re-plans them in one transaction, so no guest data is stored between steps and re-running a file never duplicates. Files are read from the raw request body in memory (multipart would spool them to disk) and never logged. Rejected: keeping the upload on the server, re-uploading on confirm, editing rows in the browser, free-form column mapping.

**Why Tailwind + shadcn/ui:** a custom guest-facing look plus accessible forms and tables for the admin, with no library theme to fight. Rejected: Mantine, plain CSS Modules. The components use Base UI primitives, not Radix as first written, because that's what the scaffold's `base-nova` style already sets up and switching later would mean reinstalling every component (D11).

**Why this visual design (D12):** one written style guide before any UI feature keeps every page consistent. The look is light and softly romantic (sage and lilac) with autumn accents (terracotta, marigold, fig), and a fig footer as the only dark band. The guide's tokens are the source in `frontend/src/index.css`, and shadcn's semantic variables point at them, so added components stay on-palette with little editing. Fonts are self-hosted so guests' IP addresses aren't sent to Google. The admin dashboard uses the same tokens with a denser layout. Rejected: replacing shadcn's variables outright (hand-editing every added component), the Google Fonts CDN, a dark theme, and a separate admin look.

**Why the collage layout (D19):** the couple wanted their photos around every page, not just a hero image. Slow 90s loops in opposite directions make each page feel like theirs without competing with the text, and sticky panes keep them in view. Motion that starts on its own needs a pause control (WCAG 2.2.2), and it stands still under reduced motion. The layout decides desktop vs phone in JS, so phones never download the photos. The home hero dropped its framed portrait, since the collages already carry the photos. Rejected: pause on hover, a collage on phones, hiding the panes with CSS only, committing photos to the repo.

**Why Docker Compose + mise for local dev:** one command runs the full stack against a real Postgres, and pinned toolchain versions keep laptops, containers, and CI in step. Rejected: Postgres-only Compose (three terminals), tests only in containers (slow, awkward for editors), unpinned Homebrew toolchains. The Python version needed its own `backend/.python-version` because uv only looks in the project directory, so it had been ignoring the root pin and running 3.14 locally and in CI (D14). Test databases are named per worktree (base name, worktree folder, short path hash) because every worktree shares one `TEST_DATABASE_URL` and a test run wipes its database, so two parallel runs destroyed each other's schema (D16). Rejected: a random database per run (needs cleanup) and `pytest-xdist` (solves a different problem).

**Postgres reconfirmed over SQLite:** SQLite would handle the load, but on Render it needs a disk attached to the web service (deploy downtime) and self-run backups. About $6/mo of managed Postgres with backups protects the RSVP data.

**Why this guest lookup:** guests come twice. The address request goes out digitally, so a personal link needs no typing. The RSVP comes after a paper invitation, where a printed code is awkward, especially for guests who aren't comfortable with tech. Name lookup needs the last name to match someone in the household (ignoring case and accents; either part of a hyphenated name counts) and is forgiving on the first name (typos, "Rob" for Robert, a stored nickname). Nothing is shown until both names match, so typing a surname never lists guests. Address forms accept a submission and never show a stored address back. Rejected: printed invite codes, one generic address link (manual matching, duplicates), strict exact names, loose partial-match lists (exposes names).

**Why Resend:** a simple API with a Python SDK, and a free tier that covers a wedding's volume. The first address requests are sent by hand from the couple's own accounts, which reach inboxes better. It needs a sending domain with SPF/DKIM/DMARC and a `RESEND_API_KEY`, both added with the first email feature. Rejected: Postmark (tiny free tier), Amazon SES (fiddly setup), Brevo (marketing-oriented), texts sent from the app (US 10DLC registration).

**Why these data model conventions (D10):** soft deletes mean nobody silently drops off the guest list. Matching names in Python is instant at this scale and keeps the rules easy to test. Link tokens are stored as is because a hashed token could only be shown once, which rules out copying links and printing QR codes at any time; anyone who could read the token could already read the addresses beside it. Rejected: hard deletes by default, Postgres `unaccent`/`pg_trgm`, stored cleaned-up name columns, hashed link tokens, UUID keys. Enums are CHECK constraints rather than Postgres enums (D13) because adding a value later is a one-line constraint change, where `ALTER TYPE` is awkward in a migration and to downgrade.

**Why an audit log written by SQLAlchemy callbacks (D15):** the logic stays in Python, where the actor and household are easy to get. The callbacks also log the rows Postgres deletes by cascade, so the answer history stays complete. It stores values because the point is to see what an answer or address was before. Erasing a household purges its audit rows, and those of any guest it ever had, in the same transaction as the delete. Accepted gap: bulk statements and raw SQL aren't logged. Rejected: a Postgres trigger (built first, then replaced to keep the logic in Python), logging only field names, leaving cascades unlogged, auditing the admin tables, and a history table per tracked table.

## Still to decide

- **Domain:** name, registrar, and where DNS lives (#49). Needed for the live site, the collage photo domain (#54), and email sending (D9).
- **Photo rules:** size limits, file types, and storage rules for guest uploads (decide in the photo-uploads spec). Approval and gallery access are decided.
- **Collage photos (#54):** how many, and whether the two panes share one set.
- **Lookup rate limits:** the numbers (decide in the RSVP API work).
- **"Maybe" on the welcome party and after party:** a per-event switch, flippable any time.
- **Registry:** links to external registries or a built-in fund.

## Conventions

- **No PII or secrets in the repo, ever.** That covers guest names, emails, phones, addresses, dietary notes, RSVP data, photos, API keys, and DB credentials. Real values live in a git-ignored `.env` / `secrets/`. A committed `.env.example` lists keys with placeholders only. Tests use obviously fake data (`guest@example.com`). The app fails loudly if required config is missing.
- **Workflow:** issue → worktree → plan → test-first implementation → PR → green CI → squash merge, driven by project skills in `.claude/skills/`:
  - `create-issue`: file the issue every piece of work starts from, using structured feature and bug templates (who it's for, area, priority, dependencies, config/PII impact, decisions relied on, testing notes). It asks about gaps, then shows the exact issue and waits for an explicit File. Labels: a type label (`bug` or `enhancement`) plus area labels (`backend`, `frontend`, `infra`, `documentation`).
  - `create-worktree <#>`: one git worktree per issue at `.worktrees/<#>-<slug>`, on branch `<type>/<#>-<slug>`.
  - `plan-task <#>`: sizes the work. Small → a plan comment on the issue (first line `<!-- issue-plan -->`, from `docs/templates/plan.md`), ticked in place and not committed. Large → an epic: a Spec Kit spec (`specs/<#>-<slug>/`) merged first, then sub-issues that each go through the small path.
  - `start-work <#>`: implements the approved plan red → green → refactor, one commit per step.
  - `create-pr`: runs checks, a PII scan, and a code review, asking at each decision point (PII hits, history rewrites, review findings). It shows the exact PR title and body and waits for an explicit Open before pushing, then opens the PR from the template. The body says `Closes #N`, so GitHub links the PR to its issue and closes it on merge.
  - `/finish-work <#>`: manual only. Confirms, squash-merges, and cleans up the worktree.
  - `update-handoff`: refreshes this document.
- **`main` is protected:** PRs only, required checks (gitleaks, backend, frontend), no force pushes. Conventional Commits.
- **Testing:** TDD for logic (backend, API endpoints, non-trivial frontend behavior). Pure styling is exempt. Bug fixes start with a failing test.
- **Frontend style guide:** `docs/design/STYLE_GUIDE.md` is the source of truth for UI. Colors come from its tokens only, fonts are Bodoni Moda and Jost, and everything is light, square and flat. New shadcn components are restyled to it when added, every text/background pairing must be in its contrast table, and UI PRs carry its checklist.
- **Layout:** `backend/` (Python API, package `wedding`), `frontend/` (React app), `docker-compose.yml` + `mise.toml` at the root, `docs/` (decisions log, style guide in `docs/design/`, templates, handoffs), `specs/` (Spec Kit), `.worktrees/` (git-ignored).
- **Claude Code guardrails:** hooks block file edits outside a worktree, commits/pushes to `main`, force pushes, and any access to `.env*` / `secrets/`. Python and TypeScript files are auto-formatted after edits. A SessionStart hook puts mise's shims on PATH, so Claude's non-interactive shell uses the pinned toolchain versions.
- **Spec Kit constitution** (`.specify/memory/constitution.md`) mirrors `CLAUDE.md`, and the two change together. Principles: no PII/secrets (non-negotiable), test-first (non-negotiable), Python owns the server, small reviewable changes, simplicity.
