# Decision log

Short records of project decisions: context, what was decided, why, and what was rejected. New entries go at the bottom. A changed decision gets a new entry that says which one it replaces. Don't edit the old entry.

---

## D1: Frontend: React + Vite + TypeScript SPA (2026-10-08)

**Context:** The site mixes static info pages with app-like features: an RSVP flow, an admin dashboard, and photo uploads. The couple is comfortable with React.

**Decision:** A static single-page app built with React, TypeScript, and Vite, using React Router and TanStack Query. All server logic lives in Python.

**Why:** It matches existing skills, keeps a single backend, and is the simplest thing to host and test. SEO doesn't matter for a wedding site, and link-preview meta tags can live in `index.html`.

**Rejected:** Next.js, because it brings its own Node server and would duplicate the Python backend. Astro with React islands, because too much of the site is interactive, so it would mean two rendering models.

---

## D2: Backend: FastAPI + SQLModel + Alembic (2026-10-08)

**Context:** The admin side (viewing and exporting RSVPs, managing the guest list) will be a **custom React dashboard**, not a generated admin.

**Decision:** FastAPI for the API, SQLModel (SQLAlchemy + Pydantic) for models, and Alembic for migrations. The two admin accounts log in with a server-side session cookie (HTTP-only, secure, same-site).

**Why:** With a custom dashboard, Django's main draw, its built-in admin, would go unused. FastAPI is lean and typed, and its generated OpenAPI schema can drive typed API clients in the frontend. SQLModel keeps one model definition for the database and the API. Session cookies are simpler and safer than tokens for a browser-only admin.

**Rejected:** Django (+ Django Ninja), which is excellent if the built-in admin is enough, and that was declined here. Litestar, which is capable but has a smaller ecosystem and fewer examples.

---

## D3: Database: Postgres (2026-10-08)

**Decision:** Postgres, managed by the hosting platform (D4).

**Why:** It's the standard choice for SQLModel and Alembic, it comes managed with backups on the chosen host, and it's plenty for a guest list in the hundreds.

**Rejected:** SQLite, which is fine at this scale but needs a persistent disk and separate backups on a PaaS.

---

## D4: Hosting: Render (2026-10-08)

**Context:** Priority is one platform with the simplest setup, over the lowest cost.

**Decision:** Render hosts the frontend as a static site, the FastAPI API as a web service, and Postgres. The infrastructure is defined in a committed `render.yaml` (Blueprint), so infra changes are reviewed in PRs like code.

**Why:** One dashboard and auto-deploys from GitHub, with predictable fixed plans.

**Cost (to confirm on render.com/pricing before provisioning):** static sites are free, an always-on Starter web service is about $7/mo, and a paid Postgres instance is about $6–20/mo depending on size. Render's free Postgres expires, so it isn't for production data.

**Rejected:**
- Railway: similar, but usage-based billing is harder to predict.
- Cloudflare Pages + Fly.io + Neon: cheapest, but three services to wire together.
- Single VPS: we'd own updates, backups, and TLS.

---

## D5: Photo storage: Cloudflare R2 (2026-10-08)

**Decision:** Guest photo uploads go to a Cloudflare R2 bucket through its S3-compatible API. The backend issues presigned upload URLs, and the bucket is private, never publicly listable.

**Why:** No egress fees, which matters for a gallery that guests browse repeatedly. It works with any S3 client library, and its free tier covers a wedding's worth of photos.

**Rejected:** AWS S3, because egress costs scale with gallery views. Storing photos on the web service's disk, because it doesn't survive redeploys and doesn't scale.

Photos are PII: access rules are decided in the photo-uploads feature spec.

---

## D6: Styling: Tailwind CSS + shadcn/ui (2026-10-08)

**Context:** The site needs a distinctive look for guest-facing pages, plus practical forms, dialogs, and data tables for the admin dashboard.

**Decision:** Tailwind CSS for styling. shadcn/ui components (copied into the repo, built on Radix) for forms, dialogs, and the admin data table.

**Why:** Full control over the visual design with no library theme to fight. Accessible primitives for interactive components. The components live in our code, so they can be restyled freely.

**Rejected:** Mantine, which is fastest for the admin side but needs heavy theming to make guest pages not look library-default. Plain CSS Modules, which would mean building every control and its accessibility by hand.

---

## D7: Local development: Docker Compose + mise (2026-10-17)

**Context:** Development needs a real Postgres (D3), the FastAPI backend, and the Vite frontend running together, with the same tool versions on every machine and in CI.

**Decision:** `docker compose up` runs the whole stack: Postgres 17, the backend (Alembic migrations on start, then uvicorn with auto-reload), and the Vite dev server on port 3000, with source bind-mounted for hot reload. The Dockerfiles are for local development only. Toolchains (Python, Node, uv, pnpm) are pinned to exact versions in a committed `mise.toml`, so native test, lint, and editor tooling match the containers. CI reads `backend/.python-version` (uv only looks in the project directory, not the repo root, so the backend carries its own copy) and `packageManager`. A backend test fails if the Python pins drift apart.

**Why:** One command gives a working stack with a real database, and nothing but Docker and mise has to be installed. Pinned versions stop a Homebrew upgrade from quietly drifting a laptop away from CI.

**Rejected:** Postgres-only Compose with the apps run natively, which means juggling three terminals. Running tests and lint only inside containers, which is slow and awkward for editor tooling. Homebrew-installed toolchains with versions listed in the README, which nothing enforces.

**Also reconfirmed:** Postgres (D3) over SQLite. SQLite would handle the load, but on Render it means a persistent disk attached to the web service (downtime on each deploy) and backups we'd have to run ourselves, for example with Litestream to R2. Managed Postgres with backups costs about $6/mo and protects the one dataset we can't lose, and Compose makes it cheap to run locally.

---

## D8: Guest lookup: household link + name lookup (2026-10-19)

**Context:** Guests come to the site twice. First, before invitations are mailed, the couple needs everyone's mailing address. A paper save-the-date has already gone out, and the address request goes out by text or email. Later, guests RSVP with a paper invitation in hand. The couple will have the full guest list, grouped by household, before any address request is sent. Some guests aren't comfortable with tech.

**Decision:** The household is the unit that's invited. It has one invitation and one RSVP.

- **Address collection:** each household gets a personal link carrying a private, unguessable token. The couple copies it from the admin dashboard and sends it by hand from personal email or phone. The page greets the household by name and only accepts an address. It never shows a stored address back. The dashboard shows which households have responded.
- **RSVP:** guests look themselves up by name. The last name must match some member of the household, ignoring case, extra whitespace, and accents, and either part of a hyphenated surname counts. The first name is forgiving: small typos, prefixes ("Rob" finds Robert), and an optional nickname the couple can store. Nothing is shown until both names match. If nothing matches, the page asks the guest to contact the couple. The personal household link also opens the RSVP.
- **RSVP shape:** whoever fills in the form marks each person in the household as attending or not. A household may be allowed a number of extra guests (default 0), and the form lets them add up to that many by name. Those guests are recorded as added by the household and aren't used for name lookup.

**Why:** A link sent digitally needs no typing at all, and nobody has to print a code on every invitation. A last-name match plus a loose first name lets guests who use a nickname or make a typo find themselves without listing anyone else's names. Recording attendance per person gives the headcount, meal choices, and seating that a household-level yes/no can't.

**Rejected:** Invite codes printed on the paper invitations, which are awkward to type and add a printing step. One generic address link where guests type their own names, which leaves the couple matching replies by hand and handling duplicates from the same household. Strict exact-name lookup, which strands anyone who goes by a nickname. Loose lookup that lists partial matches, which exposes guest names to anyone typing a common surname.

---

## D9: Email: Resend (2026-10-19)

**Context:** The app will need to send some email: announcements to guests, and maybe RSVP confirmations. The volume is small, a few hundred households over a few rounds.

**Decision:** App-sent email goes through Resend. The first address requests (D8) are sent by hand from the couple's own email and phone, not from the app. Sending needs a domain the couple controls, with SPF, DKIM, and DMARC records, and a Resend API key read from the environment. Both are added with the first feature that sends email.

**Why:** A simple API with a Python SDK, and a free tier that covers a wedding's volume. A personal note from the couple's own account lands in inboxes better than anything from a new sending domain, which is why the first requests go by hand.

**Rejected:** Postmark, which delivers well but has a very small free tier. Amazon SES, which is the cheapest at scale but fiddly to set up and get approved for sending. Brevo, which is geared toward marketing campaigns. Texts sent from the app, which in the US require registering a business sender (10DLC) before sending.

---

## D10: Data model conventions (2026-10-19)

**Context:** The core schema (`docs/data-model.md`) holds the guest list, addresses, RSVPs, and photos for a few hundred households. A few choices in it will shape every feature built on top of it, so they're recorded here as well as in the design.

**Decision:**
- **Soft delete.** Households, guests, and events are removed by setting `deleted_at`, never by deleting the row. Removed rows are hidden from the site, name lookup, links, headcounts, and exports, and the dashboard can show and restore them. A permanent, cascading delete exists only for erasure requests.
- **Name matching in Python.** Lookup cleans up names (case, accents, punctuation, spaces) and matches them in application code over the guest list. There are no stored copies of cleaned-up names and no Postgres extensions.
- **Link tokens stored as is.** Household link tokens are 128-bit random strings, stored unhashed so the dashboard can show the link and QR at any time. They never expire and can be reset. Admin session tokens are still stored hashed.
- **Integer IDs.** Primary keys are auto-increment integers. Guests reach their data only through a link token or the signed household cookie, never by ID.

**Why:** Soft deletes keep anyone from silently dropping off the list, which matters more here than tidy tables. At this scale, matching in Python is instant, and the rules stay ordinary functions that are easy to test and adjust. A hashed link token could only be shown once, which defeats copying links and printing QR codes, and anyone who could read the token could already read the addresses beside it.

**Rejected:** Hard deletes by default, which make a removed guest indistinguishable from one who was never added. Postgres `unaccent` and `pg_trgm` for lookup, which are harder to test and tune and need extensions installed. Stored cleaned-up name columns, which can fall out of sync with the real names. Hashed link tokens. UUID primary keys, which add nothing when IDs never reach guests.

---

## D11: Component primitives: Base UI (2026-12-17)

**Replaces:** the "built on Radix" detail in D6. The rest of D6 (Tailwind CSS + shadcn/ui) stands.

**Context:** D6 said the shadcn/ui components would be built on Radix. The scaffold (#16) set up shadcn with the `base-nova` style in `frontend/components.json`, which builds components on Base UI primitives instead. No components had been added yet, so either library could still be picked cheaply.

**Decision:** Keep Base UI. shadcn/ui components are added with the configured `base-nova` style, so they're built on Base UI primitives.

**Why:** It's what is already set up, and switching later means reinstalling every component, so it's settled now, before the first one is added. Base UI and Radix are both unstyled, accessible primitive libraries, so D6's reasons still hold: full control over the look, and accessible forms and dialogs.

**Rejected:** Switching `components.json` to `radix-nova` to match D6's wording. It gives the same look and accessibility, but changes the setup only to match a detail nobody chose on purpose.

---

## D12: Visual design: Sage, Lilac and Autumn (2026-12-17)

**Context:** Before any UI feature is built, the site needs one look that every page follows. The design brief ("B2 Autumn" direction) was written as a standalone document, and shadcn/ui's defaults (rounded corners, shadows, a neutral palette, dark mode) don't match it.

**Decision:** The look is **Sage, Lilac and Autumn**, written up in `docs/design/STYLE_GUIDE.md`, which is the source of truth for UI. In code:

- The guide's color tokens live in `frontend/src/index.css` (Tailwind v4 `@theme`) with the guide's names. shadcn's semantic variables (`--primary`, `--background`, `--border`...) point at those tokens.
- Light mode only, square corners and no shadows. The radius and shadow scales are reset.
- Fonts are Bodoni Moda and Jost, self-hosted with `@fontsource`.
- Hard-coded colors in components fail `pnpm lint`.
- The admin dashboard uses the same tokens with a denser layout.

**Why:** One source of tokens keeps every page consistent and lets shadcn components work without per-component edits. Self-hosting the fonts means guests' IP addresses aren't sent to a third party, and it removes a blocking request. Doing this before the first feature avoids restyling pages later.

**Rejected:** Deleting shadcn's semantic variables and using only the guide's names, which would mean hand-editing every component added later. Loading fonts from the Google Fonts CDN, as the brief first suggested. A dark theme, which the design rules out. A separate look for the admin pages, which would make the site feel like two products.

---

## D13: Enums are text columns with CHECK constraints (2026-12-18)

**Context:** `docs/data-model.md` allows either Postgres enums or `CHECK` constraints for `event.audience`, `rsvp_response.status`, and `photo.status`. The first migration (#26) has to pick one.

**Decision:** Each is a `text` column limited to its values by a named `CHECK` constraint (`ck_<table>_<column>_valid`), mirrored by a Python `StrEnum` in the model.

**Why:** Adding a value later (a fourth RSVP answer, another photo status) is a one-line constraint change in a migration. Postgres enums need `ALTER TYPE`, which is awkward to run inside a migration transaction and to downgrade. The constraint is explicit in the migration, so there is no hidden type to keep in sync.

**Rejected:** Native Postgres enums (harder to alter and downgrade). SQLAlchemy's `Enum(native_enum=False, create_constraint=True)`, which made Alembic autogenerate emit each constraint twice.

---

## D14: Python version is pinned in backend/.python-version (2026-12-18)

**Context:** The Python version was pinned in `mise.toml`, a root `.python-version`, and the Dockerfile, but `uv` only reads `.python-version` from the project directory (`backend/`). It ignored the root file, and since `requires-python` is `>=3.13`, it picked 3.14 locally and in CI while the Docker image used 3.13.

**Decision:** The backend carries its own `backend/.python-version`. A backend test (`test_python_version.py`) fails if the running interpreter, the Dockerfile base image, `mise.toml`, or the root `.python-version` disagree with it.

**Why:** The pin is where uv looks, so local runs, CI and the image all use one version, and drift fails loudly instead of showing up as a deploy-only bug.

**Rejected:** Setting `UV_PYTHON` in CI and Compose (another place to keep in sync). An upper bound on `requires-python` (it is a compatibility range, not the pin, and still would not choose a patch version).

---

## D15: Audit log written by SQLAlchemy callbacks, with values (2026-12-18)

**Context:** An RSVP change overwrote the old answer, and nothing recorded who changed a household, guest, or event or what it was before. Soft delete (D10) shows whether a row is removed, but not who changed what or when. The couple wants that history, for example to see an answer switch from yes to no after the headcount went to the caterer (#33).

**Decision:**
- One polymorphic `audit_log` table records every insert, update, and delete on `household`, `guest`, `event`, `event_invitee`, `rsvp_response`, and `photo`, with the values: the full row for an insert or delete, and `{field: [old, new]}` for an update.
- SQLAlchemy session callbacks (`wedding.audit`) write it, in the same transaction as the change. Before a household, guest, or event is deleted, they also log the rows Postgres will remove by cascade.
- The backend names who made the change on the session (`set_audit_actor`), limited to `system`, `admin:<id>`, or `household:<id>`.
- Each row carries the `household_id` it belongs to, with no foreign key. An erasure request deletes the household through the ORM, then purges its audit rows, every row about its current guests (wherever they were logged), and ownerless rows about any guest it ever had (`erase_household`). A guest who moved out earlier keeps their history in their new household.
- Rows are kept until an erasure request. Admins read one household's history in the dashboard (below), and the rest by query.
- **Accepted gaps:** bulk `update()`/`delete()` statements, raw SQL, and manual fixes aren't logged. Code that changes guest data goes through ORM objects. Deleting an admin user clears `photo.reviewed_by` unlogged.
- Rows read for a delete are locked first (`SELECT … FOR UPDATE`), so an answer added concurrently can't be removed by the cascade unlogged. A partial flush (`Session.flush(objects)`, deprecated by SQLAlchemy) of audited rows is refused.

**Why:** The logic stays in Python, where it's readable and the actor and household are easy to get. Logging cascades explicitly keeps the answer history complete, which a plain callback would miss, since Postgres deletes those rows without the ORM seeing them. Reading old and new values from the database makes them exactly what was stored. Storing values is what makes the log useful, and it's admin-only. Keeping the actor to a role and an ID keeps names out of that column.

**The history view (#37).** The admin API serves one household's rows, redacted when read (`docs/data-model.md`, "The history view"):
- Gift claims are excluded in SQL until the reveal (D24), from the list and from the cursor lookup, so page sizes, cursors and filters can't hint at one.
- `link_token` and `r2_key` changes show that they happened, never a value. Fields are an allowlist per table.
- The actor is only a role: the two admins aren't told apart, and `photo.reviewed_by` is left out for the same reason.
- Paging is by cursor, not offset, so a save made while the page is open can't repeat rows.
- Not included: a global activity list, and changes to events or registry items, which belong to no household.
- Limits: a row's id comes from one sequence shared by the whole log, so gaps show that other rows exist, though not whose or what. A save that commits late can carry an earlier time than rows already paged past, and reloading shows it.

**Rejected:** A Postgres trigger (built first in #33), which records every write including raw SQL, but puts the logic in plpgsql and needs a per-transaction setting for the actor; its cascade rows could also lose their household, which code review caught as an erasure gap. Logging only the names of changed fields, which loses the history the couple wants. Leaving cascaded rows unlogged. Auditing the admin tables, which would bury real changes under logins. A history table per tracked table, which is more schema for the same result.

---

## D16: Each worktree tests in its own database (2026-12-18)

**Context:** Every worktree reads the same `TEST_DATABASE_URL` through the shared `.env`, and a test run wipes and rebuilds its database. Two runs at once (two worktrees, or two Claude sessions) destroyed each other's schema, failing dozens of tests with "duplicate key" errors.

**Decision:** The test fixture derives the database name from the configured one: `<base>_<worktree folder>_<6-character hash of its path>_test`, cut to Postgres's 63-character limit. The database is created on demand on the same server and still passes the `*_test` guard. Leftover databases from removed worktrees are listed and dropped by hand (see the README). Two runs from the same worktree still share one database, so they must not overlap.

**Why:** A stable name per worktree is recognisable in a database list, is reused between runs, and needs no coordination between sessions. The hash keeps folders that slug alike apart.

**Rejected:** A random database per run (every run needs cleanup, and a crashed run leaks one). `pytest-xdist` workers (a new dependency that solves parallelism inside one run, not across worktrees). Dropping the database in `finish-work` (automatic, but it changes a shared skill and is its own change).

---

## D17: Admin sessions and login rate limits (2026-12-18)

**Context:** D2 chose a server-side session cookie for the two admins. Building the login (#42) needed the details: how accounts are made, how sessions are stored and how long they last, and how to slow down password guessing.

**Decision:**
- **Accounts** are created with `python -m wedding.create_admin <email>`, which prompts for the password twice (12+ characters). There's no sign-up page. Passwords are hashed with argon2id using OWASP's profile (m=19 MiB, t=2, p=1) rather than `argon2-cffi`'s 64 MiB default. A hash made with older parameters is upgraded on the next successful login. `--reset` on the same command sets a new password and deletes all of that admin's sessions in one transaction (#46). A login re-reads the stored hash under a row lock after its password check and fails if it changed, so a login racing a reset can't keep the old password alive.
- **Sessions:** a 32-byte random token in the `admin_session` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api`). The database stores only its SHA-256. Sessions last 14 days, a constant rather than a setting. Logout deletes the row. A login ends the session the browser already had and clears that admin's expired ones.
- **One check for every admin endpoint:** the `require_admin` dependency returns 401 without a valid, unexpired session, and sets the audit actor to `admin:<id>` (D15), so every change an admin request makes is attributed.
- **Login errors:** an unknown email and a wrong password get the same 401 and take the same time (an unknown email is verified against a dummy hash).
- **Rate limit:** in memory, fixed 15-minute windows, counting failures only: 5 per email and 20 per client IP, then 429. Each attempt takes its slot under a lock before the password is checked and gets it back on success, so parallel requests can't slip past. A restart clears it.
- **Load limits:** at most 6 password checks run at once (about 115 MB of argon2 memory in total). A login that can't get a slot within 5 seconds gets a 503 and uses no rate-limit slot. Login fields are capped (email 254, password 1,024 characters) and the email must look like one, so oversized or malformed input is a 422.
- **Visibility:** every 401 and 429 logs a warning with a short hash of the email and the client IP. Admin responses are sent with `Cache-Control: no-store`. The generated API docs (`/docs`, `/openapi.json`) are not served when `APP_ENV` is production.

**Why:** Server-side sessions can be revoked on logout, unlike signed tokens. Hashing the token means a leaked database can't be replayed as a login. A strict, `/api`-only cookie is never sent on cross-site requests. With one web instance and two accounts, an in-memory limiter is enough and adds no dependency. Argon2's default memory cost, with no cap on concurrent logins, let a flood of logins exhaust a small instance (and the restart would reset the limiter), which a security review of #42 measured.

**Rejected:** JWTs or signed-cookie sessions (can't be revoked). A sign-up or invite flow (two fixed admins). An `ADMIN_EMAILS` allowlist (the CLI replaces it, so it was removed from `.env.example`). `slowapi` (counts every request, not failures, and is more than needed). A session-lifetime setting (nothing needs it to differ per environment).

**Follow-up:** behind Render's proxy the per-IP limit needs the real client IP, so Uvicorn must run with `--proxy-headers` and trusted forwarded IPs when `render.yaml` is written (#32).

---

## D18: Admin imports: upload, preview, then confirm (2026-12-18)

**Context:** The guest list lives in a spreadsheet (#43), and some addresses were collected through Postable (#44). Both need a bulk import into the admin, where a mistake would put wrong guest data on the site, and running the same file twice must not duplicate anything.

**Decision:**
- **Two steps, no server state.** Uploading a file returns a preview and saves nothing. The preview lists what would be created, what's already there and the rows to fix, with spreadsheet row numbers. Confirming sends back the valid rows as JSON. The server validates and plans them again from scratch, then creates everything in one transaction. Any invalid row rejects the whole confirm. An advisory lock stops two confirms from racing.
- **Uploads stay in memory.** The file is the raw request body, with only its type in the query (`?format=csv`; a filename in the URL would land in access logs), not multipart: Starlette spools multipart files over 1 MiB to a temporary file before any size check could run. The body is read from the stream and refused past 1 MB (413). Files are never written to disk or logged.
- **Limits:** CSV (UTF-8, with or without a BOM) or XLSX (first sheet only, read with `openpyxl` in read-only mode), 1 MB, 1,000 data rows. An XLSX that would unzip past 20 MB is refused, and reading stops after 5,000 rows or 100 columns, blank ones included.
- **Columns** match by header, ignoring case and order; other columns are ignored. Each import serves its own template (CSV and XLSX) with fake example rows.
- **"Already there"** compares names with `clean_name()` (casefold, strip accents, keep only letters and digits), the same rule as the name lookup. Imports only add: they never change or remove an existing row, and a differing value (such as plus-ones) is shown as a note instead. (D25 makes a deliberate exception for four fields.)
- **Shared pieces** for the next import: `wedding/spreadsheets.py` (parsing and limits), `wedding/names.py`, and the preview → confirm shape in `wedding/imports_api.py`.

**Why:** A preview catches a wrong file or a typo before it's on the site, and nothing needs to be undone. Sending the rows back instead of keeping the upload on the server means no stored guest data to clean up, and re-planning on confirm means a household added in between is skipped rather than duplicated. Adding only, by cleaned name, makes re-uploading an edited file safe.

**Rejected:** Keeping the parsed upload on the server between preview and confirm (stores guest data and needs cleanup). Re-uploading the file on confirm (what's saved could differ from the approved preview). Editing flagged rows in the browser (a much bigger page; fixing the spreadsheet and re-uploading is safe). Free-form column mapping (one template is simpler). Matching renamed households ("&" vs "and"): a rename creates a second household, visible in the list, to be fixed once households can be edited.

---

## D19: Page layout: content between drifting photo collages (2026-12-18)

**Context:** The couple wanted their photos around every guest page, not just in a hero image. That conflicts with two parts of D12: motion was "subtle fades only", and the home page had a two-column hero with a framed 600px portrait. The layout was worked out in a mockup (the PageLayout card in the claude.ai design system) before building it (#47).

**Decision:**
- **Desktop guest pages (1024px and up)** use three columns: a 20% side pane, the page, and another 20% pane. The header, signature stripe and fig footer stay full width. The panes are sticky, so they stay in view while the page scrolls.
- **Each pane is a collage of the couple's photos** that drifts slowly: the left pane up, the right pane down, one loop every 90s. The photo set is drawn twice, so the loop has no seam. The two panes start at different photos.
- **Motion rules:** a "Pause photos" toggle (`aria-pressed`) at the bottom of the left pane pauses both panes (WCAG 2.2.2). Hovering doesn't pause them. Under `prefers-reduced-motion` the panes stand still and the toggle isn't shown. Everything else on the site stays fades only.
- **Phones and admin pages** get a single column with no collage. The layout decides in JS (`useMediaQuery`), so phones never mount the panes or download the photos.
- **The home hero drops the framed portrait.** The names carry it, and the collages provide the photos.
- **Photos** are served from R2 under their own path, apart from guest uploads (D5), and never committed to this public repo. Until then the panes show placeholder tiles.

**Why:** The collage makes every page feel like the couple's without competing with the content, and 90s is slow enough to read beside. Pinning the panes keeps them in view on long pages. A pause control is required for motion that starts on its own and runs beside content. With collages on both sides, a framed portrait in the middle would be one photo too many, and would squeeze the names into the narrower middle column.

**Rejected:** Pausing on hover (the couple didn't want it, and it's no substitute for a toggle that works by keyboard). A collage on phones (20% of a 360px screen is too narrow for a photo). Keeping the framed portrait, side by side or stacked under the names. Hiding the panes with CSS alone (it can't be tested, and phones would still download the photos). Committing the photos to the repo.

---

## D20: One origin: the static site proxies /api to the backend (2026-12-18)

**Context:** D4 put the frontend and the API on separate Render services, so the browser could reach them on different hosts. The frontend already calls relative `/api/...` paths (`credentials: 'same-origin'`), and D17's admin cookie is `Secure`, `SameSite=Strict` and `Path=/api`.

**Decision:** Each static site has a Render rewrite rule that proxies `/api/*` to its own backend service, followed by a catch-all that serves `index.html` for the SPA's other routes (`render.yaml`). The browser only ever sees one origin, the site's own domain. The backend has no CORS settings and no cookie-domain setting.

**Why:** It's what the frontend and the cookie already assume, and it keeps `SameSite=Strict` meaningful. It adds no code and no settings.

**Rejected:** An `api.` subdomain: it needs CORS, `credentials: 'include'` and a cookie scoped to the parent domain, which loosens the cookie's protection for no benefit. Serving the frontend from the backend: it breaks the static-site split in D1 and the constitution's "no Node server" intent.

**Risks to check on the dev site:**
- Rewrite destinations are the backends' public `onrender.com` URLs. If Render adds a suffix because a name is taken, the URL in `render.yaml` must match it. `test_render_yaml.py` checks that each rewrite points at the backend named in the file, not that Render kept the name.
- D17's per-IP login limit needs the real client IP. Both backends start Uvicorn with `--proxy-headers --forwarded-allow-ips='10.0.0.0/8'`, which trusts only Render's internal network and takes the first untrusted `X-Forwarded-For` entry from the right. The first version used `*`, which trusts any caller and takes the leftmost entry. Measured on the dev site with failed logins: a caller's made-up `X-Forwarded-For` was what the limiter saw, both directly and through the static site's proxy, while a plain request through the proxy showed the real client IP.
- **Check after this deploys:** Render fronts services with Cloudflare. If a public Cloudflare address is the rightmost untrusted entry, every visitor shares a few IPs and 20 failed logins from anyone lock everyone out for 15 minutes. Send failed logins with fake credentials, directly to the API and through the static site, with and without a made-up `X-Forwarded-For`, and read the `ip=` values in the API log. Real client IP everywhere means it works. Otherwise add Cloudflare's ranges or revert to `*` and record the limitation here. The per-email limit (5 failures per 15 minutes) holds either way. `test_render_yaml.py` checks that the value is a list of networks, not `*`.
- Production migrates in a pre-deploy command, so a failed migration stops the deploy and the old version keeps serving. The free dev API can't use one (paid-only), so it runs `alembic upgrade head` in its start command.

---

## D21: A dev site on Render's free tier, with its own database (2026-12-18)

**Context:** We want somewhere to try deploys and changes before the live site, without touching real guest data.

**Decision:** Two Blueprint files define two stacks, applied separately in Render. **Production** (`render.production.yaml`) is a static site, a web service and a paid Postgres, and deploys only when someone clicks Deploy, so a merge can't change the live site by accident. The **dev site** (`render.yaml`) is the same shape on the free tier and redeploys when CI passes on `main`. Production isn't applied until we're ready to pay for it, which keeps the cost at $0 until then. Each file is self-contained, and a test checks that nothing in one refers to the other. It has its own database, `APP_ENV=staging` (so `/docs` stays on and the seed refuses to run), and an `X-Robots-Tag: noindex, nofollow` header. It is public by URL and holds fake data only. It starts empty, and an admin is created with `create_admin`.

**Why:** The dev stack costs nothing, and a separate database means it can't touch production data. Staying public by URL with `noindex` is enough for a site that holds only fake data.

**Costs (to confirm on render.com/pricing before provisioning):** the dev site is $0. Production is an always-on `0.5c-512mb` web service (about $7/mo) plus a `0.1c-256mb` Postgres (about $6/mo), so about $13/mo. A second always-on dev stack would roughly double that.

**Free-tier limits:** the dev web service sleeps when idle, so the first request after a gap is slow. Free Postgres expires (Render's docs and third-party sources disagree on 30 or 90 days), has no backups, and each workspace gets only one, so production can never be the free one. When it expires, dev needs a fresh database. If that gets tedious, move dev to a paid plan.

**Rejected:** Preview environments for every PR: more to configure, and nothing needs them yet. A password-gated dev site: it holds only fake data, so the extra setup isn't worth it.

---

## D22: Guest access: the link cookie holds the link token (2026-12-21)

**Context:** A guest taps a personal link, `/h/<token>/<page>`, and should be recognized as their household with nothing to type, on every later request, until the couple resets the link (#66). #63's first idea was a signed cookie holding the household id.

**Decision:** Opening the link posts the token to `POST /api/household/session`, which sets an `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api` cookie, `guest_link`, holding the household's `link_token` itself (400 days, renewed each time the link is opened). The dependency `require_household` looks the household up by that token on every request, and answers 401 if the cookie is missing, malformed, or matches no active household. It also records the household as the audit actor, `household:<id>` (D15).
- **One token, many links.** A household has one token and each guest page has its own link, `/h/<token>/<page>`: `address` first, `rsvp` later. Every link signs the guest in the same way and then goes to its page, and only pages in a fixed list are followed (anything else goes to `/welcome`). Resetting the token breaks every link at once.
- **A write names the household the page shows** (#113). Opening a second household's link changes the cookie under a tab still showing the first, so the address save, the claim and the undo (as a query parameter) send `household_id` (from `/me`) and get a 409 if it isn't the cookie's. The cookie still decides who the household is: the id can only refuse a write.
- **The SPA owns `/h/*`** (D20 proxies only `/api/*`). `OpenLinkPage` posts the token in the body, so it stays out of access logs, then replaces its history entry. Both Blueprints send `Referrer-Policy: no-referrer` on `/h/*`, so nothing that page loads can leak the token in `Referer`. Link previews in iMessage or Slack run no JavaScript, so they never set a cookie.
- **Failures are all one 404** (`Link not found`): unknown, malformed, over-long, or removed. They are logged with a short hash of the token, never the token, and counted per client IP (20 failures per 15 minutes, then 429, in memory like D17's).
- Responses under `/api/household` are never cached.

**Why:** The token is already the household's only credential, and it is already in the guest's text message, so a cookie holding it gives a thief of the cookie exactly what a signed cookie would: access until the link is reset. Reset also revokes it at once, since the old token no longer matches, with no fingerprint scheme. It needs no signing key, so there is none to rotate and nothing that logs every guest out, and no new table or write per visit.

**Rejected:** A signed cookie carrying the household id and a token fingerprint: the same security with more code and a new secret. Server-side guest sessions like D17: a table write on every link open, bots included, for a "log out" that guests don't need.

**Notes and limits:**
- A link in a browser's history or the static host's request log still holds the token. That is unavoidable for a link, and the link itself is the credential. Replacing the history entry only keeps it out of the Back stack.
- `SECRET_KEY` stays in `.env.example` but is reserved and unused, so nobody wires it in by mistake.
- Name lookup (D24) puts the household's link token in the same cookie, so passing name lookup is the same as holding the link. If lookup should ever grant less, that work moves to a signed or scoped cookie.
- The per-IP limit inherits D20's caveat that `X-Forwarded-For` can be spoofed, so nothing should rely on it as a security boundary.
- In-app browsers (Gmail, Messenger) keep their own cookies, so a guest may need to tap the link again in their main browser.
- A shared or borrowed device stays recognized for 400 days. The "Not you? Sign out" button that clears the cookie shipped in #83 (see D24).

---

## D23: Guest contact info: optional email and phone, admins only (2026-12-21)

**Context:** D9 wants email for announcements and reminders, and the couple wants a phone for day-of logistics. The Postable import (#44) needs somewhere to put what Postable has.

**Decision:** Optional, nullable `guest.email` and `guest.phone`, per person and not per household, shown only to logged-in admins (D8's rule for addresses) and never to guests. Email is trimmed, NFC, lowercase, at most 254 characters, and not unique. Phone is E.164 through the `phonenumbers` library, with US as the default region. Both are validated in `wedding/contacts.py`, which every writer uses, and backstopped by CHECK constraints (D13). The audit log records changes with their values (D15), and `erase_household` removes those copies.

**Why:** It keeps the admin's contacts in one place, and one validator serves every writer.

**Rejected:**
- US-digits-only phones: no international guests, ambiguous with extensions, and the dependency it saves doesn't matter.
- `EmailStr` / `email-validator`: a dependency with its own opinions about domains and a DNS knob to get wrong in tests. A small regex is enough for an admin reading addresses off a spreadsheet.
- Contacts per household: a couple has two phones.
- A unique email: couples share one.

**Notes and limits:**
- There is no browser edit UI yet. #44 is the first writer.
- Extensions in phone numbers are rejected rather than dropped.
- A syntactically valid email may still not exist (`jane@exmaple.test` passes).

---

## D24: Registry (2026-12-21)

**Context:** The registry is part of the site, not a list at a store. Guests claim gifts from the couple's registry, and the couple must not see who gave what until the wedding. Two guests can tap the last unit at the same moment.

**Decision:**
- **Claims are rows.** `registry_item` is the gift (public content, soft-deleted with `deleted_at`). `registry_claim` is one household's, or an admin's, promise to give some units: `household_id` is null for an admin's "mark covered". How many are claimed or left is always summed from the claims, never stored.
- **One function adds a claim:** `wedding.registry.claim()`. It locks the item's row (`SELECT … FOR UPDATE`, only if the item isn't removed), then sums its claims in a separate query, then inserts if `claimed + quantity <= quantity_desired`. Claims on one item queue up behind the lock, and other items aren't held. The sum is a separate query because one folded into the locking statement reads its snapshot from before the wait, and two guests could both take the last unit. A test with two real connections proves it: the second waits on the first's lock, then is refused.
- **`REGISTRY_REVEAL_AT`** is a required, timezone-aware setting like `RSVP_DEADLINE`. From that moment, `claims_revealed(now, reveal_at)` says admins may see who claimed what. The clock comes from the `get_now()` dependency, so tests move it. The dev Blueprint carries a far-future placeholder. The production Blueprint is `sync: false`, so the real date is typed into the dashboard and never lives in the repo.
- **Audited (D15).** Items and claims are tracked. Claims carry their household, so erasing a household purges its claims' rows. Deleting an item logs its claims, each under its own household.

**Rejected:** A `claimed` counter column on the item: it drifts and loses who claimed what. `SERIALIZABLE` isolation with retries: more code for no benefit at this size.

**Notes and limits:**
- `audit_log` rows for claims carry a `household_id`, so any view of the log must hide them until the reveal. The household history does (D15, #37). The database itself still shows them.
- The new required setting must be in every environment before the first deploy that includes it, or the app fails at startup.

### Name lookup (#79)

**Decision:** A guest who has lost their link types their first and last name to `POST /api/household/lookup`. One matching household signs them in with the same `guest_link` cookie the link sets (D22). Several matches return a list of `{id, display_name}` to choose from, and the choice is sent back as `household_id`, which must be one of the matches. No match, or a choice outside the matches, is one 404 with the same text. Matching rules are in `docs/data-model.md`, "Name lookup".
- **Same access as the link, including the address form.** Anyone who types a matching name pair holds the household's link-level access, and sees the household names in the choice list. The spec accepts that. If lookup should ever grant less, it moves to a scoped cookie.
- **10 attempts per 15 minutes per client IP**, in memory like D22's, and every attempt counts, including successes. Over the limit is a 429. Invalid requests (422) don't use an attempt. It inherits D20's caveat that `X-Forwarded-For` can be spoofed, and guests behind one shared NAT (the venue) share one limit.
- **Typed names are PII:** never logged, never echoed in a 422 or 404, never stored.

**Rejected:** A signed or scoped cookie for lookup (more code and a secret, for access the link already gives). A shared RSVP word as a second factor: considered and dropped.

### Signed-in indicator and sign-out (#83)

**Safeguards 2 and 3 (R14).** Every guest page's header shows "Signed in as <household name>" with a "Not you? Sign out" button whenever the browser holds a valid link cookie. It exists for a borrowed phone or a link someone is testing: the guest sees whose claims they would be making, and can leave.

- Sign-out is `POST /api/household/signout`. It always returns 204 (no cookie needed) and deletes the `guest_link` cookie with the same attributes it was set with. It is **local to this browser**: it does not reset the household's link, so the link still works on other devices. Resetting a link is #66.
- The browser clears the household's cached data on sign-out (and when a new link opens). **Every household query must use a `['household', ...]` key** (the header uses `['household', 'me']`), so one cancel + reset catches them all. Reset, not remove: removing drops the cache without telling mounted views, so a mounted page would keep showing the old household.
- Remaining staleness: `/me` is cached for 5 minutes, so a sign-out or link change in another tab corrects itself on the next window focus after that, not instantly.

### Public registry list (#78)

`/registry` is open to everyone, signed in or not, and lists the couple's active gifts 10 at a time.

- `GET /api/registry/items?offset&limit` (`limit` 1-50, default 10) is on the public router and reads no cookie and no household. Every item is built by the one serializer, `public_item`, which clamps `claimed` to `desired`, so claimers and over-claims can't leak. A test pins the exact key set.
- Order is `(position, id)`, matching the partial index. The query asks for `limit + 1` rows to know whether another page exists (`next_offset` is `null` on the last), so there is no count query.
- The page uses an infinite query with a "Show more" button as well as scroll loading: the button is the fallback for keyboards and browsers without `IntersectionObserver`. Offset paging can repeat an item if the list changes mid-scroll, so the page dedupes by id.
- The query key is `['registry', 'items']` (`REGISTRY_ITEMS_KEY`), deliberately **not** under `['household', ...]`: it holds nothing per household, so sign-out must not clear it. After a claim or undo, #81 invalidates this key so the counts refresh.
- Item pictures are lazy and decorative (`alt=""`, the name is beside them). A missing or broken picture shows a sage-wash "No picture" tile. Store links open in a new tab with `rel="noopener noreferrer"` and only render for http(s) URLs.
- The card leaves a marked slot for the claim action (#81). "Registry" is in the guest header nav, and `/h/<token>/registry` opens a personal link and lands on `/registry`.

### Claim and undo (#80)

**Decision:** Three routes under `/api/household/registry/claims`, all behind the link cookie (401 without it):
- `GET` lists the household's own claims (`id`, `item_id`, `quantity`, `created_at`, oldest first) with `hidden_for_admin`. Claims on items removed later stay in the list, and the frontend ignores them.
- `POST {item_id, quantity}` claims units and returns `201 {claim, item}`, where `item` is the public shape with the new `claimed` total. An unknown or removed item is 404, asking for more than is left is 409 `Only N left`. The household comes from the cookie only, never from the body.
- `DELETE /{claim_id}` undoes a claim with 204. Another household's claim, an admin's mark and a missing id are all the same 404, so the answer never reveals someone else's claim. Undo is allowed even after the item was removed. It takes no item lock: it only frees units, and the next claim sums again under its own lock.
- **One transaction.** The claim is flushed, the response is built, and only then committed, so the item's row lock from `claim()` is held until the response matches what was locked. Errors commit nothing.
- **Hidden for admins (R14 safeguard 1).** `admin_present(session, request)` is true when the browser also holds a valid admin session cookie. Then `GET` returns no claims with `hidden_for_admin: true`, and `POST` and `DELETE` are 403 ("Use Mark covered there instead"). An expired, unknown or malformed admin cookie counts as absent. It does not change the audit actor, so the household stays the actor. Order of checks: 401, then 422 for a bad body, then the admin 403.
- **Never logged, never returned.** The routes add no logging, and no response includes a household id, because Render's logs are visible to admins. A test guards the logs.
- Ids and quantities are strict integers from 1 to 2147483647 (a Postgres `integer`), so an absurd number is a 422, not a database error.

**Rejected:** `admin_present(session, request)` as a plain function and not a dependency: T051 names that signature. A 403 for someone else's claim: it would confirm the claim exists.

**Risks and limits:**
- Two simultaneous undos of one claim can both find it. Harmless: SQLAlchemy warns, and the second audit row is at worst a duplicate.
- The honor-system gap from R6 stays: anyone holding the link can claim as that household.
- The admin cookie is `Path=/api`, so it reaches these routes. If that path changes, the admin tests stop proving the safeguard.

### Claim on the page (#81)

**Decision:** Guests claim and undo on `/registry`, in one dialog owned by the page, so a refetch that re-renders or drops a card can't close it. Everyone gets the claim button. A guest who isn't signed in gives their name first ("Name lookup" above) in the same dialog, then confirms the same gift.
- **Who is signed in** comes from `['household', 'me']`. Its claims are `['household', 'claims']`, so sign-out clears both (`resetHousehold`). Nobody is signed in after a 401, also while `/me` is being asked again. Any other failure of `/me` shows loading or an error with "Try again", never the lookup: how it last answered is remembered, since a refetch clears the error. Opening the dialog asks again, to catch a changed link or a new admin session, and the confirm step says "Claiming as" the household.
- **Typed names stay out of caches.** The lookup form calls `apiPost` itself, not a mutation, so names never enter a TanStack cache. They, and the household names offered back, live in component state and the POST body only: no URL, query or mutation key, storage or log. The fields keep the browser's autofill (`given-name`, `family-name`).
- **The lookup stays put.** Once shown, it stays until `/me` says who is signed in, so asking `/me` again, or a different failure, can't throw away what was typed. A claim refused with a 401 leads to it too, and signing in there drops that refusal. A lookup that answers after the dialog closed still resets the household cache, and opens nothing.
- **A cookie that didn't stick.** If the lookup succeeds but `/me` still says 401, the dialog asks the guest to open their personal link instead of asking for the name again.
- **"Not you?"** on the confirm step signs this browser out and goes back to the lookup. It's off while any claim is on its way, and no claim can be sent while signing out. A failed sign-out says so and stays.
- **The server decides what's left.** No optimistic updates. A claim or undo refreshes the claims and the public counts before the dialog moves on. So does any failure except a 401, since a lost answer may still have saved the change. A 409's "Only N left" lowers the picker.
- **One request per click.** A ref guard covers two clicks before React re-renders, and the mutation keys `['claim', itemId]` and `['undo', itemId]` keep a reopened dialog disabled. Both mutations use `networkMode: 'always'`: offline they fail at once, instead of queueing and sending after the guest has moved on. The dialog can be closed while a request is out: the page still updates, and a late answer never reopens a dialog. A dialog reopened for the same gift and action follows the request still out (`useEarlierMutation`), so it can't be sent twice: success shows Done (or closes, for undo), and a failure is handled like its own. A dialog for anything else is left alone.
- **"Yours (N)"** sums the household's claims on that item. Undo deletes one claim, the newest, and says so when more stay.
- **Admin browser.** The page says claims are hidden and shows no tags or Undo. The claim button stays, and its dialog says at once to use Mark covered. An open undo dialog switches to the same message, without quantities, as soon as the claims come back hidden. Logging in as admin resets the household cache, so cached claims don't flash. Accepted: after signing in from another tab, this tab can show the household's claims until its next refetch answers.
- **Focus** moves to each step's title, and on closing to the card's next action, its heading, or the page title.
- **Reveal wording** is fixed ("…until the wedding day"): the public API doesn't send the reveal date, so `REGISTRY_REVEAL_AT` should be on or after the wedding.

**Rejected:** A dialog per card (lost on refetch). Optimistic updates. Hiding the claim button from an admin browser. Sending the reveal date to guests (a backend change).

### Admin item management (#77)

**Decision:** Admins add, edit, reorder and remove items through `/api/admin/registry` (`GET`/`POST /items`, `PATCH`/`DELETE /items/{id}`, `PUT /order`), all behind the admin session, so every change is audited as `admin:<id>` (D15).
- **Removing is a soft delete.** It sets `deleted_at` through the ORM object, so the claims stay in the database and the audit log gets a row. Removed gifts that a household claimed are listed apart (#114): the admin list returns them as `removed`, with claimers from the reveal on, and a household's own claims carry `removed_item_name`, so the guest still sees each one and can undo it. A removed item is a 404 to every route here that names an item, and can't be claimed. (A mark already on it can still be removed by its own id, which is harmless.) Re-seeding matches by name including removed items, so it never brings one back.
- **Order is positions 0..n-1.** `registry.reorder()` takes every active item's id exactly once, locks the items, and rewrites `position` through the objects, only where it changed. A create appends at max + 1. The lock serializes reorder against reorder, edit and remove, not against a concurrent create: that lands at the end and may tie a position, and ties sort by id until the next reorder.
- **One serializer builds every admin response:** `admin_items()` (one totals query, one marks query, and one for the claimers after the reveal) calls `admin_item(item, claimed, admin_marks)`, which extends the shared `public_item`. `claimed` is the real count, never clamped, with `over_claimed` and the admin's own marks (claims with no household, which hold no PII). Its signature differs from the spec's sketch (`admin_item(item, claimed, admin_marks)`). #82 added the reveal-gated `claimers` list in these two functions (below).
- **Limits:** `desired` is 1 to `MAX_DESIRED` (1000) so a typo can't make a nine-digit gift count. `price_cents` fits the 32-bit column. `image_url` is a plain http(s) link until picture uploads (#73). Lowering `desired` below what's claimed is allowed and shows as over-claimed; claims are never changed.

**Rejected:** A claimed counter or per-route serializers (#82 needs one place). A bulk `UPDATE` for reorder or remove (no audit rows).

### Admin view and marks (#82)

**Decision:** Admins see how much of each gift is covered, but not by whom until `REGISTRY_REVEAL_AT`. They can mark gifts covered and take a mark back.
- **One gate.** `admin_items(session, items, now)` calls `claims_revealed` itself, so no route passes a boolean. Claimers are queried only once revealed, so before that no household name is even loaded, and `claimers` is absent from every admin response. From then on each item has `claimers` (`claim_id`, `household_id`, `display_name`, `quantity`, `created_at`, by claim id), `[]` when there are none. Removed households are included, since their claims still count.
- **Marks** are claims with no household. `POST /items/{id}/marks {quantity}` goes through `registry.claim()`, so the item's row lock covers a mark racing a guest's claim (409 `Only N left`). `DELETE /marks/{claim_id}` removes only a mark: a household's claim gets the same 404 as a missing id, so it can't be used to probe.
- **On the page**, "Mark covered" asks inline in the gift's row, one question open at a time, and each mark is its own line with "Remove mark". The open question follows what's left if the list changes. A failure other than 401 refetches, since a lost answer may still have saved.
- **Removing a claimed gift** warns first that its claims are kept but the names can't be seen from here. It doesn't say who claimed.
- **Link reminder.** The household page says "Opening this link signs you in as this household.", another reminder against an accidental spoiler, beside hiding claims from an admin browser and the signed-in header.
- **Dates** in the reveal banner and the claimer list are shown in `America/Denver`, so they don't shift with the browser's zone. The repo records no time zone elsewhere. This one comes from the venue (Berthoud, Colorado).

**Rejected:** A dialog for marking (the row has room, and Remove already asks there). One "marked by you" total (a single mark couldn't be taken back).

**Limits:** As R6 says, the reveal keeps the surprise for a couple who doesn't go looking: opening a household's link in another browser, or reading the database, still shows claims.

---

## D25: Postable import: fill in existing households, with the admin's choice per value (2026-12-21)

**Context:** Many households already gave their address to Postable, so they shouldn't be asked again, and the couple wants those guests' emails and phones (#44). D18's imports only add, but this one has to write into rows that exist.

**Decision:** The Postable address book export (`.xlsx`, or `.csv`) is matched to existing households and fills in four fields: the household's address and `display_name`, and a guest's `email` and `phone`. It follows D18's upload, preview and confirm shape, in `wedding/postable_import.py` and `imports_api.py`, and adds one endpoint, `POST /api/admin/imports/postable/resolve`.
- **Only mapped columns are read.** The parser is asked for 15 named columns (names, Names Together, the address cells, country, emails, phones). Everything else in the export (birthdays, children, pets, notes) never enters a row, a response, a log or the database, and tests prove it with sentinel values. The file is parsed in memory and never written to disk.
- **Matching, in order, stopping at the first that finds anything** (names compared with `clean_name`, in Python over the active rows, D10): (1) each person's full name against active guests, where a hyphenated last name also matches on each part; (2) Names Together against a household's `display_name`, reading "&" and "+" as "and"; (3) last name only. Several households is never guessed at: `ambiguous` when one name fits several, `conflict` when the two people fit different households. Neither suggests a household. A last-name-only suggestion starts as skipped. When several rows suggest one household, all are flagged and only the first that would apply starts as applying. The preview says which kind of match it was.
- **Within a household,** each person is matched to a guest by full name (a partner may have another last name). A person who isn't found, who fits two guests, or whose guest is already taken has no email or phone saved, and the row says so. No nickname or fuzzy matching.
- **Existing values change only when the admin picks the new one.** A household with no address gets the proposed one. If it has a different one, the new one needs "use the new address". The same applies to each guest's email and phone, one by one, and to `display_name` ("use Postable's name"). A blank Postable cell never clears a stored value. A value equal to the stored one is skipped, so confirming again writes nothing.
- **An invalid value drops only itself, not its row.** The address is judged as a whole (it is all or nothing), and each person's email and phone on their own. A bad phone doesn't block a good address. The preview marks the dropped parts and the browser leaves them out of the confirm.
- **A cell over 1,000 characters is invalid, not an error.** It is blanked when the file is read (so it is never held, shown or logged) and its column is named in a flag. An over-long address cell drops the address, and an over-long email or phone drops just that value.
- **Names Together is checked in the preview too.** One that fails the display-name rules (hidden characters, over 200 characters, no letter or digit) comes with its errors and can't be ticked; the row's other values still apply. Confirm still refuses a ticked name that fails.
- **Cleaning before `AddressIn`:** a state name becomes its code (`US_STATE_NAMES` beside `US_STATE_CODES`, pinned to it by a test), a 4-digit ZIP gets its leading zero back (Excel stores `02134` as `2134`), and a 3-digit one only in Puerto Rico and the Virgin Islands (#114: shorter values are typos), and only US addresses are accepted (a blank country, United States, US or USA).
- **`/resolve`** re-plans one row against a household the admin picked, so the existing address and guests shown come from the server, and the matching code lives in one place.
- **Confirm** sends the reviewed rows, not the file: the household, the address to use, ticks for each replacement, the guests' ids and values, and Names Together only when "use Postable's name" is ticked. The server checks everything again from scratch (the same cleaning as the preview), refuses two rows for one household and a guest who isn't in the row's household, locks the households and guests, and writes through the ORM in one transaction, so the audit log (D15) records old and new values with actor `admin:<id>`. Any bad value is a 422 naming the row and field, never the value, and nothing is saved.
- **A value changed since the preview refuses the import** (#114). Confirm also carries what the preview showed as on file (`seen_address`, `seen_name`, `seen_email`, `seen_phone`). Under the row locks, any value the row would replace must still be that, or nothing is imported and the message says to preview again. So an address a guest sends during a review isn't overwritten.
- `address_submitted_at` is set to the import time by `apply_address`, because the table's CHECK requires it with an address. It also makes the household list show "has address". Nothing in the UI treats it as "the guest submitted it".
- Nothing is created or deleted, and no guest name changes.

**Why:** The couple reviews each household once and nothing is overwritten by accident. Judging every value on its own means one typo doesn't hide a good address. Re-validating on confirm means a stale or tampered request can't save what the preview would have refused.

**Rejected:**
- Editing D18 so imports can change rows: the add-only rule is right for the guest list, and this one needs its own, stricter rule.
- Overwriting by default, or never overwriting: Postable's data is sometimes older than what the couple has, and sometimes newer.
- Blocking a whole row on one invalid value (decided with the couple).
- Guessing between several matching households.
- Nickname and fuzzy matching: risks saving a contact on the wrong person. A person who isn't found loses their contacts and the row says so.
- Shipping every household's guests and contacts in the preview so the browser can switch households: hundreds of households of personal data in one response. `/resolve` fetches one at a time.
- Re-matching guests by name on confirm: the admin can't pick a different guest within a household, so the preview's guest ids are checked against the household instead.

**Notes and limits:**
- The column names come from the export's header row as described in #44. If a real export spells one differently, the constants in `postable_import.py` are the one place to fix. Only seven columns are required, so a variant doesn't reject the file for something unused.
- A CSV re-saved by Excel in Windows-1252 is refused (D18's UTF-8 rule). The `.xlsx` is what Postable exports.
- A numeric nine-digit ZIP+4 (`021341234`) isn't repaired and is flagged.
- The row's other people (children, pets) are ignored.

---

## D26: Editing and removing households and guests (2026-12-22)

**Context:** Households and guests could only be imported and viewed (#102). D18's imports only add, so a typo, a changed plus-one allowance or a guest who shouldn't be there needed a database edit.

**Decision:**
- Admins edit, add, remove and restore households and guests under `/api/admin/households`. Changes go through ORM objects, so the audit log (D15) records them. No migration.
- An edit changes only the fields it sends (#113, amending "the dialog sends every field"). The household and guest dialogs send what the admin edited, and a null clears a nickname, email or phone, so a form opened before another change doesn't put the old values back. Two edits of the same field still mean the last one wins.
- Removing is a soft delete (D10). A removed household keeps its registry claims, and they still count as covered.
- Among active rows, household names are unique, and so are guests' first and last names within a household, compared with `clean_name()`. Imports and name lookup rely on them. Adding, renaming or restoring into a name in use is refused. Duplicates that already exist can still be edited.
- The plus-one allowance is 0 to 10, and not below the number of guests the household has added.
- Writes take the guest import's advisory lock, so an edit can't race an import.
- The guest import flags rows for removed households and guests instead of adding them again. An active match wins over a removed one. This amends D18.

**Why:** Mistakes need fixing without database access, and a re-uploaded spreadsheet shouldn't undo a removal. Keeping claims means a restore loses nothing.

**Rejected:** Releasing claims on removal (a restore couldn't bring them back). Adding removed rows again on import. Moving guests between households and merging households (not needed yet).

**Limits:** If two households already shared a name and one is removed whole, re-importing adds its guests to the other. A renamed household or guest no longer matches its old spreadsheet row, so re-importing that file adds it again under the old name.

---

## D27: Admins can enter a household's address (2026-12-22)

**Context:** A guest who never uses their link can't be added to the address list, and a mistyped address can't be fixed (#67).

**Decision:** An admin enters or replaces an address from the household page, through `PUT /api/admin/households/{id}/address`, which shares `AddressIn` with the guest endpoint. It sets `address_submitted_at` and is audited as `admin:<id>` (D15). The form is pre-filled with the stored address. D8's "never shown back" is about guests: admins already see the address on that page. The last save wins. The form follows the stored address until the admin edits or saves. A saved address goes straight onto the page without waiting for a re-read, and as in D24 a lost answer may still have saved it: any failure but a 401 or 422 reads the household again, and until a read succeeds even an untouched form is sent. A form that was edited or submitted is always sent, even if it matches what the page shows.

**Why:** The couple gets addresses over the phone and in person, and small corrections shouldn't mean retyping the whole address.

**Rejected:** A blank form when replacing. Refusing a save when the address changed while the form was open: rare, and the audit log keeps both.

---

## D28: A first home page, and the address form without a link (2026-12-23)

**Context:** The home page was only a heading, and the address form could only be reached from a personal link, so the site couldn't be shared (#112).

**Decision:**
- The home page has the date, the names, the venue's address (linked to Google Maps), and a card each for the address form and the registry. The venue's street address is public.
- The guest nav links to the address form and the registry. There is no RSVP button until there is an RSVP page.
- A signed-out guest on `/address` gives their name first, with D24's lookup. It grants the same access as before: a stored address is still never shown (D8). The claim dialog and the address page share the sign-in logic (`useNameLookup`).
- The address form lasts only as long as one guest's sign-in. Once the name lookup shows, what was typed, its errors, the thanks and any late answer to a save are gone.
- D24's lookup limit (10 attempts per 15 minutes per IP, successes included) is unchanged, so guests on one shared network can still use it up.
- The photo panes (D19) are hidden while there are no photos, and the page is one centered column.

**Why:** Guests can use the site from one link sent to everybody. Clearing the form keeps one guest's address from the next person on a shared device. Placeholder tiles look unfinished to a guest.

**Rejected:** An address form open to anyone (nothing would tie the address to a household). Keeping what was typed for the same household only (a second rule, for a rare case).

---

## D29: Site photos: a public R2 bucket, listed by a committed file (2026-12-23)

**Context:** The collage panes (D19) need the couple's own photos, and photos are never committed to this public repo. D5's bucket is for guest uploads and stays private.

**Decision:** The site's own images go in a second, public R2 bucket, separate from guest uploads. Collage photos go under `collage/`, and `registry/` is reserved for #73. A committed JSON file lists the object keys. A local command imports photos with a token that can only read and write this bucket, so the deployed API holds no R2 credentials for them. They are served from a custom domain on Cloudflare, with a `noindex` header so they stay out of search results. The bucket's `r2.dev` address stays off.

**Why:** R2 public access is per bucket, so separate buckets keep guest photos private. A committed list needs no server code or extra request, and changes are reviewed like any other. The photos appear on pages anyone can open, so a private bucket would add signed links and server work without adding privacy. `noindex` isn't access control: anyone with an address can open the photo.

**Rejected:** A private bucket for these photos. Sharing the guest upload bucket (it would become public). Listing the bucket from the API (credentials on the server and a request on every page). Committing the photos (public repo, kept in history). An admin page now (more work than an occasional command). `r2.dev`, even for previews (a second public address, rate-limited and uncached, and not needed once the custom domain works).

---

## D30: The production site is public but not indexed (2026-12-23)

**Context:** Guests open the site from a link the couple sends. The home page needs no sign-in (D28), so by default search engines could list it, with the couple's names, the venue and their photos.

**Decision:** The production static site sends `X-Robots-Tag: noindex, nofollow` on every page, as the dev site does (D21). Responses from `/api`, which hold no pages, don't carry it. The photo address sends `noindex` too, set in Cloudflare (D29).

**Why:** Guests can still open the site with no extra step, and strangers are much less likely to come across it. It has to be in place before the first production deploy, because a page that is already indexed takes time to drop out.

This is a request that well-behaved search engines follow, not access control. Anyone with the link can open the site. Guest data stays behind the guest link or name lookup (D24) and the admin login.

**Rejected:** A site password (one more thing for guests to get wrong). A `robots.txt` that blocks crawling (Google has to fetch a page to see `noindex`). A `<meta name="robots">` tag (a second way to do the same thing).

---

## D31: Maybe guests are imported but hidden until invited (2026-12-23)

**Context:** The couple is undecided about some people. An import had no way to say so, and everyone imported was an invitee (#130).

**Decision:**
- `guest.maybe` marks one guest as not invited yet. Existing guests are invited.
- A maybe guest is invisible to guests. A household with a maybe and no invited guest behaves as if it isn't there: its link, cookie and name lookup answer exactly like unknown ones. The token doesn't change, so inviting someone brings the same link back.
- Guest-facing queries take these conditions from `wedding/visibility.py`. The RSVP, gallery and upload routes must use it when they're built.
- A guest who has an RSVP answer, or whom the household added as a plus-one, can't be marked maybe.
- The guest import takes an optional `Maybe` column: `yes` or `maybe` marks a maybe, `no` or blank means invited. It never changes an existing guest's flag (D18). Admins change it on the guest form.
- The Postable import still matches maybes. It's admin only.

**Why:** The whole list can be imported once. One shared rule makes a missed condition less likely.

**Rejected:** A flag on the household (an invited person can have an undecided partner). Leaving undecided people out of the import (they'd be added one at a time). Hiding answers already given when someone is un-invited (every RSVP count would have to skip them).

**Limits:** Guests see a household's display name, which the flag doesn't filter, so a name that mentions a maybe person shows them. A household that becomes hidden keeps its address and gift claims, which still count, and it can't change either until someone is invited. Refusing to hide a household with claims would tell an admin that it has claimed something, which D24 hides.

---

## Still open

- Domain: name, registrar and where DNS lives (#49). Recorded as its own entry when chosen.
