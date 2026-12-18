"""Every place that names a Python version must name the same one.

uv only reads `.python-version` from the project directory (backend/), not from the repo root,
so without `backend/.python-version` it picks the newest Python allowed by `requires-python`.
That is how tests once ran on 3.14 locally and in CI while the Docker image used 3.13.
"""

import re
import sys
import tomllib
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND.parent


IN_CONTAINER = Path("/.dockerenv").exists()


def pinned_version() -> str:
    pin_file = BACKEND / ".python-version"
    assert pin_file.exists(), (
        "backend/.python-version is missing. uv only reads .python-version from the project "
        "directory, so without it uv ignores the repo-root pin and picks the newest Python."
    )
    return pin_file.read_text().strip()


def test_interpreter_matches_the_backend_pin():
    running = ".".join(str(part) for part in sys.version_info[:3])

    assert running == pinned_version(), (
        f"Running Python {running}, but the pin is {pinned_version()}. "
        "Run `mise install`, then `rm -rf .venv && uv sync` in backend/."
    )


def test_dockerfile_base_image_matches_the_pin():
    dockerfile = (BACKEND / "Dockerfile").read_text()
    match = re.search(r"^FROM python:(\d+\.\d+\.\d+)", dockerfile, re.MULTILINE)

    assert match is not None, "Dockerfile has no FROM python:<x.y.z> line"
    assert match.group(1) == pinned_version()


# mise.toml and the root .python-version live outside backend/, so inside the backend
# container (where only backend/ is mounted) they are absent and these tests skip. Anywhere
# else a missing file is a failure, so the guard can't silently stop checking it.
@pytest.mark.skipif(IN_CONTAINER, reason="repo root is not mounted in the container")
def test_mise_matches_the_pin():
    mise_file = REPO_ROOT / "mise.toml"
    assert mise_file.exists(), "mise.toml is missing from the repo root"
    mise = tomllib.loads(mise_file.read_text())

    assert mise["tools"]["python"] == pinned_version()


@pytest.mark.skipif(IN_CONTAINER, reason="repo root is not mounted in the container")
def test_root_python_version_matches_the_pin():
    root_pin = REPO_ROOT / ".python-version"
    assert root_pin.exists(), ".python-version is missing from the repo root (mise reads it)"

    assert root_pin.read_text().strip() == pinned_version()
