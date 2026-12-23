"""The photo import libraries are for the couple's computer only, not the deployed API (#119)."""

import subprocess
import sys
import tomllib

from pg_helpers import BACKEND_DIR

PHOTO_PACKAGES = {"boto3", "pillow", "pillow-heif"}


def names(requirements: list[str]) -> set[str]:
    return {requirement.split(">")[0].split("=")[0].split("[")[0] for requirement in requirements}


def test_photo_libraries_are_dev_dependencies_only():
    pyproject = tomllib.loads((BACKEND_DIR / "pyproject.toml").read_text())

    assert names(pyproject["dependency-groups"]["dev"]) >= PHOTO_PACKAGES
    assert not PHOTO_PACKAGES & names(pyproject["project"]["dependencies"])


def test_api_imports_without_the_photo_libraries():
    # A None entry in sys.modules makes the import fail, as it would with `uv sync --no-dev`.
    code = (
        "import sys\n"
        "for name in ('boto3', 'botocore', 'PIL', 'pillow_heif'):\n"
        "    sys.modules[name] = None\n"
        "import wedding.main\n"
    )

    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)

    assert result.returncode == 0, result.stderr
