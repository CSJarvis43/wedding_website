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


def pinned_version() -> str:
    return (BACKEND / ".python-version").read_text().strip()


def test_interpreter_matches_the_backend_pin():
    running = ".".join(str(part) for part in sys.version_info[:3])

    assert running == pinned_version()


def test_dockerfile_base_image_matches_the_pin():
    dockerfile = (BACKEND / "Dockerfile").read_text()
    match = re.search(r"^FROM python:(\d+\.\d+\.\d+)", dockerfile, re.MULTILINE)

    assert match is not None, "Dockerfile has no FROM python:<x.y.z> line"
    assert match.group(1) == pinned_version()


# The next two files live outside backend/, so they are absent when only backend/ is mounted
# (inside the backend container).
@pytest.mark.skipif(not (REPO_ROOT / "mise.toml").exists(), reason="repo root not available")
def test_mise_matches_the_pin():
    mise = tomllib.loads((REPO_ROOT / "mise.toml").read_text())

    assert mise["tools"]["python"] == pinned_version()


@pytest.mark.skipif(not (REPO_ROOT / ".python-version").exists(), reason="repo root not available")
def test_root_python_version_matches_the_pin():
    assert (REPO_ROOT / ".python-version").read_text().strip() == pinned_version()
