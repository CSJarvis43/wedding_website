# Wedding Website

Wedding site with a FastAPI backend (`backend/`) and a React + Vite frontend (`frontend/`). See `CLAUDE.md` for the stack and workflow, and `docs/decisions.md` for why things are the way they are.

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [mise](https://mise.jdx.dev/), which installs the pinned Python, Node, uv, and pnpm versions from `mise.toml`:
  ```bash
  brew install mise
  echo 'eval "$(mise activate zsh)"' >> ~/.zshrc   # then open a new terminal
  ```
  The Python version is pinned in four places that must match: `mise.toml`, `.python-version`, `backend/.python-version` (the one uv reads) and `backend/Dockerfile`. A backend test checks this when you bump it.

## First-time setup

```bash
mise trust && mise install        # toolchains
cp .env.example .env              # placeholder values work for local dev
(cd backend && uv sync)           # native deps, for tests and your editor
(cd frontend && pnpm install)
```

## Run the stack

```bash
docker compose up --build
```

- Site: http://localhost:3000
- API: http://localhost:8000/api/health (also proxied at http://localhost:3000/api/health)
- Postgres: `localhost:5432`, credentials from `.env`

Editing files under `backend/src/` or `frontend/src/` reloads automatically. On each start, the backend runs `alembic upgrade head` and the frontend runs `pnpm install`. Ports are bound to localhost only, so nothing is reachable from your network.

Stopping:

```bash
docker compose down               # stop (keeps the database)
docker compose down -v            # stop and delete the local database
```

If startup fails with "port is already allocated", something else on your machine is using 3000, 8000, or 5432. Stop it, or change the host side of the port in `docker-compose.yml`.

## Required settings

Every key in `.env.example` is required, and the app and Alembic refuse to start without them. The exception is `VITE_PHOTO_BASE_URL`, which only `pnpm build` requires. If you pulled a change that added a key (for example `RSVP_DEADLINE`, when guests can no longer change their RSVP, or `REGISTRY_REVEAL_AT`, when admins start seeing who claimed each gift), add it to your `.env` first, or `docker compose up` fails at the migration step.

## Tests, lint, format

Backend (from `backend/`):

```bash
uv run pytest
uv run ruff check .
uv run ruff format .
```

Database tests run against a real Postgres, so start the `db` service first (`docker compose up -d db`) and set `TEST_DATABASE_URL` in `.env` (see `.env.example`). Each worktree tests in its own database, named from the base name in `TEST_DATABASE_URL`, the worktree folder, and a short hash of its path (for example `wedding_36_per_worktree_db_a1b2c3_test`), so two worktrees can run tests at the same time. (Two runs from the same worktree still share one database, so don't overlap those.) The tests create that database themselves and wipe it before each test. They refuse any database whose name doesn't end in `_test`, so your dev data is never touched. Run them on your machine, not inside the backend container: the guard only accepts a local host, and `localhost` inside the container is not the `db` service.

The registry also has a manual end-to-end test plan: [specs/69-registry-with-claimable-items/quickstart.md](specs/69-registry-with-claimable-items/quickstart.md).

Removing a worktree leaves its test database behind. From the main checkout (its Compose project owns the `db` container), list the test databases, then drop the ones you no longer need (the old shared `wedding_test` can go too):

```bash
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d postgres -lqt' | cut -d '|' -f 1 | tr -d ' ' | grep '_test$'
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "drop database \"<name>_test\""'
```

Frontend (from `frontend/`):

```bash
pnpm test
pnpm lint
pnpm format
pnpm typecheck
```

## Migrations

```bash
docker compose exec backend alembic revision --autogenerate -m "describe change"
docker compose exec backend alembic upgrade head
```

## Seed data

To fill the local database with fake households, guests, events, and answers (development only, safe to re-run, runs only when `APP_ENV` is `development` or `test`, and only against a local database):

```bash
docker compose exec backend python -m wedding.seed
```

## Admin accounts

The admin dashboard is at `/admin` (locally, `http://localhost:3000/admin`). There is no sign-up page: each of the two admin accounts is created from the command line, which asks for the password twice (at least 12 characters) so it never lands in your shell history:

```bash
docker compose exec backend python -m wedding.create_admin admin@example.com
# or, running the backend natively, from backend/:
uv run python -m wedding.create_admin admin@example.com
```

Use your real email only against your own database. It works in any environment, including production on Render's shell. Sessions last 14 days, and failed logins are rate-limited (D17).

If a password is forgotten or may have leaked, set a new one with `--reset`. It asks for the new password twice and logs that admin out everywhere, so any stolen session stops working too. The other admin isn't affected:

```bash
docker compose exec backend python -m wedding.create_admin admin@example.com --reset
```

## Deploying

Render is defined by two separate Blueprint files (D4, D20, D21), each a static site, a Python API and Postgres: `render.yaml` is the free-tier dev site, and `render.production.yaml` is production, which costs money and isn't applied until we're ready. Don't put real guest data on the dev site.

**First deploy.** In the Render dashboard choose New > Blueprint, connect this repo, and apply `render.yaml` (the dev site). To go live later, make a second Blueprint with the path `render.production.yaml`. Nothing in either file is secret, so there is nothing to type in. Then open each API service's shell and create an admin (see Admin accounts above). Check `https://<site>/api/health` and sign in at `/admin`.

**Updating.** The dev site redeploys by itself when CI passes on `main`. Production does not: after a merge, open the production static site and API in the dashboard and click Deploy on each. Deploy the API first if the change adds a migration.

**Domain.** Add the custom domain to the production static site in the dashboard, then create the DNS records Render shows. HTTPS is issued automatically once the records resolve.

