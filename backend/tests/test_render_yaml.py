"""Guards on the Render Blueprints, so a bad deploy config fails in CI, not on Render.

There are two Blueprint files, applied separately in Render: render.yaml is the dev site, and
render.production.yaml is production, which isn't applied until we're ready to pay for it.
Most checks run over both together. The two stacks are told apart by what they do (APP_ENV),
not by their names, so renaming a service doesn't break these tests.
"""

import re
from pathlib import Path
from urllib.parse import urlparse

import pytest
import yaml

from wedding.settings import Settings

REPO_ROOT = Path(__file__).resolve().parents[2]
DEV_BLUEPRINT = REPO_ROOT / "render.yaml"
PRODUCTION_BLUEPRINT = REPO_ROOT / "render.production.yaml"


def _load(path: Path) -> dict:
    return yaml.safe_load(path.read_text())


@pytest.fixture(scope="module")
def blueprint() -> dict:
    """Both files as one, for checks about the stacks as a whole."""
    dev, production = _load(DEV_BLUEPRINT), _load(PRODUCTION_BLUEPRINT)
    return {
        "services": dev["services"] + production["services"],
        "databases": dev["databases"] + production["databases"],
    }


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


@pytest.mark.parametrize("path", [DEV_BLUEPRINT, PRODUCTION_BLUEPRINT], ids=lambda p: p.name)
def test_each_blueprint_is_self_contained(path):
    # Each file is its own Blueprint in Render, so it can't refer to anything in the other.
    blueprint = _load(path)
    databases = {db["name"] for db in blueprint["databases"]}
    backends = {s["name"] for s in blueprint["services"] if s["runtime"] == "python"}
    for service in blueprint["services"]:
        for var in service.get("envVars", []):
            if "fromDatabase" in var:
                assert var["fromDatabase"]["name"] in databases, service["name"]
        for route in service.get("routes", []):
            host = urlparse(route["destination"]).hostname
            if host:
                assert host.removesuffix(".onrender.com") in backends, service["name"]


def test_the_dev_blueprint_holds_only_the_dev_stack():
    # Applying render.yaml must not create anything that costs money.
    blueprint = _load(DEV_BLUEPRINT)
    assert {s["plan"] for s in blueprint["services"] if "plan" in s} == {"free"}
    assert {db["plan"] for db in blueprint["databases"]} == {"free"}
    for service in blueprint["services"]:
        if service["runtime"] == "python":
            assert _env(service)["APP_ENV"]["value"] != "production", service["name"]


def test_the_production_blueprint_holds_only_production():
    blueprint = _load(PRODUCTION_BLUEPRINT)
    backends = [s for s in blueprint["services"] if s["runtime"] == "python"]
    assert [_env(b)["APP_ENV"]["value"] for b in backends] == ["production"]


def test_resource_names_are_unique_across_both_blueprints(blueprint):
    # Render names must be unique, and the onrender.com hostnames come from them.
    names = [r["name"] for r in blueprint["services"] + blueprint["databases"]]
    assert len(names) == len(set(names))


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
    # D17's login rate limit reads the client IP Uvicorn derives from X-Forwarded-For. A wildcard
    # trusts any caller's header, so the list must name networks (Render's), not "*". See D20.
    for backend in backends:
        command = backend["startCommand"]
        assert "--proxy-headers" in command, backend["name"]
        match = re.search(r"--forwarded-allow-ips[= ]'?([^'\s]+)'?", command)
        assert match, backend["name"]
        trusted = [item for item in match.group(1).split(",") if item]
        assert trusted, backend["name"]
        assert "*" not in trusted, backend["name"]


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


def test_both_sites_ask_search_engines_to_stay_away(blueprint, production_backend, dev_backend):
    # Dev holds fake data. Production is for people who were given the link (D30).
    for backend in (dev_backend, production_backend):
        site = _frontend_for(blueprint, backend)
        robots = [
            (h["path"], h["value"]) for h in site.get("headers", []) if h["name"] == "X-Robots-Tag"
        ]
        assert robots == [("/*", "noindex, nofollow")], site["name"]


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


def test_personal_link_pages_send_no_referrer_on_both_sites(blueprint, backends):
    # /h/<token>/<page> carries the household's credential in its URL. With this header no
    # request from that page (a font, an image, a link out) can leak it in Referer (D22).
    for backend in backends:
        site = _frontend_for(blueprint, backend)
        values = [
            h["value"]
            for h in site.get("headers", [])
            if h["name"] == "Referrer-Policy" and h["path"] == "/h/*"
        ]
        assert values == ["no-referrer"], site["name"]


def test_the_dev_site_never_shows_the_site_photos(blueprint, dev_backend):
    # D29: the dev site shows placeholders or nothing, never the couple's photos.
    site = _frontend_for(blueprint, dev_backend)
    assert _env(site)["VITE_PHOTO_BASE_URL"]["value"] == "none"


def test_production_photos_come_from_a_custom_domain_over_https(blueprint, production_backend):
    # r2.dev addresses are rate-limited and uncached. The frontend build rejects a path.
    url = urlparse(
        _env(_frontend_for(blueprint, production_backend))["VITE_PHOTO_BASE_URL"]["value"]
    )
    assert url.scheme == "https"
    assert url.hostname and not url.hostname.endswith("r2.dev")
    assert url.path == ""
