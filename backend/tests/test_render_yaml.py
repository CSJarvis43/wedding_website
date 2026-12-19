"""Guards on render.yaml, the Render Blueprint, so a bad deploy config fails in CI, not on Render.

The Blueprint describes two stacks: production and a dev site. The two are told apart by what
they do (APP_ENV), not by their names, so renaming a service doesn't break these tests.
"""

import re
from pathlib import Path
from urllib.parse import urlparse

import pytest
import yaml

from wedding.settings import Settings

REPO_ROOT = Path(__file__).resolve().parents[2]
BLUEPRINT = REPO_ROOT / "render.yaml"


@pytest.fixture(scope="module")
def blueprint() -> dict:
    return yaml.safe_load(BLUEPRINT.read_text())


def _services(blueprint: dict, runtime: str) -> list[dict]:
    return [s for s in blueprint["services"] if s.get("runtime") == runtime]


def _env(service: dict) -> dict[str, dict]:
    return {var["key"]: var for var in service.get("envVars", [])}


@pytest.fixture(scope="module")
def backends(blueprint) -> list[dict]:
    found = _services(blueprint, "python")
    assert len(found) == 2, "expected one production and one dev backend"
    return found


@pytest.fixture(scope="module")
def production_backend(backends) -> dict:
    found = [b for b in backends if _env(b)["APP_ENV"].get("value") == "production"]
    assert len(found) == 1, "exactly one backend must run with APP_ENV=production"
    return found[0]


@pytest.fixture(scope="module")
def dev_backend(backends, production_backend) -> dict:
    return next(b for b in backends if b is not production_backend)


def _frontend_for(blueprint: dict, backend: dict) -> dict:
    """The static site whose /api/* rewrite points at this backend."""
    for site in _services(blueprint, "static"):
        for route in site.get("routes", []):
            host = urlparse(route["destination"]).hostname
            if route["source"] == "/api/*" and host == f"{backend['name']}.onrender.com":
                return site
    raise AssertionError(f"no static site proxies /api/* to {backend['name']}")


def test_every_required_setting_is_set_on_each_backend(backends):
    required = {name.upper() for name, f in Settings.model_fields.items() if f.is_required()}
    for backend in backends:
        missing = required - set(_env(backend))
        assert not missing, f"{backend['name']} doesn't set {sorted(missing)}"


def test_database_url_comes_from_the_database_not_a_literal(blueprint, backends):
    database_names = {db["name"] for db in blueprint["databases"]}
    for backend in backends:
        source = _env(backend)["DATABASE_URL"]["fromDatabase"]
        assert source["property"] == "connectionString"
        assert source["name"] in database_names


def test_no_env_var_holds_a_credentialed_url(blueprint):
    for service in blueprint["services"]:
        for key, var in _env(service).items():
            assert not re.search(r"://[^/\s]+:[^@\s]+@", str(var.get("value", ""))), key


def test_dev_backend_does_not_run_as_production(dev_backend):
    # Production hides /docs. Dev keeps them, and the seed refuses to run outside dev and test.
    assert _env(dev_backend)["APP_ENV"]["value"] == "staging"


def test_backends_start_uvicorn_with_proxy_header_flags(backends):
    # Only checks the flags are present. It does not prove the login rate limit (D17) sees the
    # real client IP: with a wildcard, a caller can send their own X-Forwarded-For. See D18.
    for backend in backends:
        assert "--proxy-headers" in backend["startCommand"], backend["name"]
        assert "--forwarded-allow-ips" in backend["startCommand"], backend["name"]


MIGRATE = "alembic upgrade head"


def test_paid_backend_migrates_in_a_pre_deploy_command(production_backend):
    # A failed migration then stops the deploy and the old version keeps serving.
    assert MIGRATE in production_backend["preDeployCommand"]
    assert MIGRATE not in production_backend["startCommand"]


def test_free_backend_migrates_in_its_start_command(dev_backend):
    # A pre-deploy command is paid-only, so the free dev service migrates as it starts.
    assert "preDeployCommand" not in dev_backend
    command = dev_backend["startCommand"]
    assert MIGRATE in command
    assert command.index(MIGRATE) < command.index("uvicorn")


def test_backends_pin_the_same_python_as_the_repo(backends):
    pin = (REPO_ROOT / "backend" / ".python-version").read_text().strip()
    for backend in backends:
        assert _env(backend)["PYTHON_VERSION"]["value"] == pin, backend["name"]


def test_backends_report_health_on_the_api_health_route(backends):
    for backend in backends:
        assert backend["healthCheckPath"] == "/api/health", backend["name"]


def test_each_static_site_proxies_api_then_falls_back_to_the_spa(blueprint, backends):
    for backend in backends:
        site = _frontend_for(blueprint, backend)
        routes = [(r["type"], r["source"], r["destination"]) for r in site["routes"]]
        destination = f"https://{backend['name']}.onrender.com/api/*"
        # Order matters: the /api rule must come first, or the catch-all swallows it.
        assert routes == [
            ("rewrite", "/api/*", destination),
            ("rewrite", "/*", "/index.html"),
        ], site["name"]


def test_only_the_dev_site_asks_search_engines_to_stay_away(
    blueprint, production_backend, dev_backend
):
    def robots(site: dict) -> list[str]:
        return [h["value"] for h in site.get("headers", []) if h["name"] == "X-Robots-Tag"]

    assert robots(_frontend_for(blueprint, dev_backend)) == ["noindex, nofollow"]
    assert robots(_frontend_for(blueprint, production_backend)) == []


def test_production_deploys_only_when_asked_and_dev_follows_main(
    blueprint, production_backend, dev_backend
):
    assert production_backend["autoDeployTrigger"] == "off"
    assert _frontend_for(blueprint, production_backend)["autoDeployTrigger"] == "off"
    assert dev_backend["autoDeployTrigger"] == "checksPass"
    assert _frontend_for(blueprint, dev_backend)["autoDeployTrigger"] == "checksPass"


def test_only_the_dev_database_is_on_the_free_tier(blueprint, production_backend, dev_backend):
    plans = {db["name"]: db["plan"] for db in blueprint["databases"]}
    prod_db = _env(production_backend)["DATABASE_URL"]["fromDatabase"]["name"]
    dev_db = _env(dev_backend)["DATABASE_URL"]["fromDatabase"]["name"]

    assert prod_db != dev_db, "dev must not share the production database"
    # Free databases expire and have no backups, so they can't hold real guest data.
    assert plans[prod_db] != "free"
    assert plans[dev_db] == "free"
    assert production_backend["plan"] != "free"
    assert dev_backend["plan"] == "free"
