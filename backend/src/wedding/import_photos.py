"""Publish a folder of the couple's photos (#119). Run it on your own computer, from backend/:

    uv run python -m wedding.import_photos <folder> [--dry-run]

Each photo is shrunk and stripped of metadata, uploaded to the public R2 bucket, and added to
the list the site is built from. Running it again uploads only what's new. --dry-run only shows
what would happen: it needs no settings, contacts nothing and writes nothing. See docs/photos.md.
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

from botocore.exceptions import BotoCoreError, ClientError
from pydantic import ValidationError

from wedding.photo_images import PhotoError, process_photo
from wedding.r2 import R2Bucket, R2Settings, open_public_bucket

# backend/src/wedding/import_photos.py -> repo root (a worktree's own, when run from one).
LIST_PATH = Path(__file__).resolve().parents[3] / "frontend/src/content/collagePhotos.json"

CONTENT_TYPE = "image/webp"
# A key is a hash of the file's content, so what's at an address never changes.
CACHE_CONTROL = "public, max-age=31536000, immutable"
# Prettier's line width, which `pnpm format:check` holds the list to.
LINE_WIDTH = 80


def read_list(path: Path) -> list[str]:
    """The keys already listed. A list that doesn't exist yet is empty."""
    if not path.parent.is_dir():
        raise SystemExit(
            f"There's no folder {path.parent}. Run this natively from a copy of the repo, "
            "not in the backend container."
        )
    if not path.exists():
        return []
    try:
        keys = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        keys = None
    if not isinstance(keys, list) or not all(isinstance(key, str) for key in keys):
        raise SystemExit(f"{path} must hold a JSON list of photo keys. Fix it and run this again.")
    return keys


def write_list(path: Path, keys: list[str]) -> None:
    """Write the list the way Prettier lays it out: one line if it fits, else a key per line."""
    text = json.dumps(keys)
    if len(text) > LINE_WIDTH:
        text = json.dumps(keys, indent=2)
    # Replace the file in one step, so it's never half written.
    draft = path.with_name(f"{path.name}.tmp")
    draft.write_text(f"{text}\n", encoding="utf-8")
    draft.replace(path)


def open_bucket() -> R2Bucket:
    try:
        settings = R2Settings()
    except ValidationError as error:
        # Names only: the error itself can hold values.
        names = ", ".join(str(problem["loc"][0]).upper() for problem in error.errors())
        raise SystemExit(
            f"Missing or invalid settings: {names}. See docs/photos.md > Save the values."
        ) from None
    return open_public_bucket(settings)


def photo_files(folder: Path) -> list[Path]:
    if not folder.is_dir():
        raise SystemExit(f"{folder} isn't a folder.")
    return sorted(
        path for path in folder.iterdir() if path.is_file() and not path.name.startswith(".")
    )


def upload(bucket: R2Bucket, key: str, body: bytes) -> str:
    """Upload unless it's already there. Returns what happened, or exits if R2 fails."""
    try:
        if bucket.exists(key):
            return "already in the bucket"
        bucket.put(key, body, CONTENT_TYPE, CACHE_CONTROL)
    except (BotoCoreError, ClientError) as error:
        # Not the error's message: it can hold the address, and so the account id and bucket.
        reason = type(error).__name__
        if isinstance(error, ClientError):
            reason = f"{reason} {error.response['Error'].get('Code', '')}".strip()
        raise SystemExit(
            f"R2 request failed ({reason}). The photo list wasn't changed. "
            "Fix the problem and run this again to finish."
        ) from None
    return "uploaded"


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Publish a folder of photos to the site.")
    parser.add_argument("folder", type=Path, help="Folder of photos. Subfolders are skipped.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show each photo's key. Needs no R2 settings, uploads and writes nothing.",
    )
    args = parser.parse_args(argv)

    # Everything that can be wrong with the setup is checked before any photo is touched.
    files = photo_files(args.folder)
    listed = read_list(LIST_PATH)
    bucket = None if args.dry_run else open_bucket()

    new_keys: list[str] = []
    handled: set[str] = set()
    failed = 0
    for path in files:
        try:
            body = process_photo(path)
        except PhotoError as error:
            print(f"{path.name}: skipped, {error}", file=sys.stderr)
            failed += 1
            continue
        key = f"collage/{hashlib.sha256(body).hexdigest()[:16]}.webp"
        if key in handled:
            print(f"{path.name}: same picture as another file, {key}")
            continue
        handled.add(key)
        if bucket:
            outcome = upload(bucket, key, body)
        else:
            outcome = "already listed" if key in listed else "would be added"
        print(f"{path.name}: {outcome}, {key}")
        if key not in listed:
            new_keys.append(key)

    # Only now that every upload has worked, so the list never names a missing photo.
    if args.dry_run:
        print(f"Dry run: would add {len(new_keys)} to {LIST_PATH}. Nothing uploaded or written.")
    else:
        if new_keys or not LIST_PATH.exists():
            write_list(LIST_PATH, listed + new_keys)
        print(f"Added {len(new_keys)} to {LIST_PATH}")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main(sys.argv[1:])
