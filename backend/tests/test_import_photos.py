"""`python -m wedding.import_photos <folder>` (#119), with a fake bucket and generated images."""

import hashlib
import json
import re
from pathlib import Path

import pytest
from botocore.exceptions import ClientError, EndpointConnectionError
from PIL import Image

from wedding import import_photos

REAL_LIST_PATH = import_photos.LIST_PATH

FAKE = {
    "R2_ACCOUNT_ID": "fakeaccount0001",
    "R2_ACCESS_KEY_ID": "fake-key-id-0001",
    "R2_SECRET_ACCESS_KEY": "fake-secret-0001",
    "R2_PUBLIC_BUCKET": "fake-bucket",
}
OLD_KEY = "collage/0000000000000000.webp"


class FakeBucket:
    def __init__(self):
        self.objects: dict[str, tuple[bytes, str, str]] = {}
        self.puts: list[str] = []
        self.opened = 0
        self.fail_after: int | None = None

    def exists(self, key):
        return key in self.objects

    def put(self, key, body, content_type, cache_control):
        if self.fail_after is not None and len(self.puts) >= self.fail_after:
            raise EndpointConnectionError(endpoint_url=f"https://{FAKE['R2_ACCOUNT_ID']}.example")
        self.puts.append(key)
        self.objects[key] = (body, content_type, cache_control)


@pytest.fixture(autouse=True)
def bucket(monkeypatch):
    fake = FakeBucket()

    def open_fake(_settings):
        fake.opened += 1
        return fake

    monkeypatch.setattr(import_photos, "open_public_bucket", open_fake)
    for name, value in FAKE.items():
        monkeypatch.setenv(name, value)
    return fake


@pytest.fixture(autouse=True)
def list_path(monkeypatch, tmp_path) -> Path:
    """Stands in for the repo's photo list, which no test may touch."""
    path = tmp_path / "content" / "collagePhotos.json"
    path.parent.mkdir()
    monkeypatch.setattr(import_photos, "LIST_PATH", path)
    return path


@pytest.fixture
def folder(tmp_path) -> Path:
    path = tmp_path / "photos"
    path.mkdir()
    return path


def add_photo(folder: Path, name: str, shade: int = 0) -> Path:
    path = folder / name
    Image.new("RGB", (40, 30), (shade, 80, 160)).save(path, "PNG")
    return path


def run(folder: Path, *flags: str) -> int:
    try:
        import_photos.main([str(folder), *flags])
    except SystemExit as stop:
        return stop.code
    return 0


def listed(list_path: Path) -> list[str]:
    return json.loads(list_path.read_text())


def key_of(body: bytes) -> str:
    return f"collage/{hashlib.sha256(body).hexdigest()[:16]}.webp"


def test_the_list_is_the_frontends():
    repo = Path(__file__).resolve().parents[2]

    assert repo / "frontend/src/content/collagePhotos.json" == REAL_LIST_PATH


def test_uploads_each_photo_under_a_hash_of_the_processed_bytes(folder, bucket, list_path):
    add_photo(folder, "a.png", 1)
    add_photo(folder, "b.png", 2)

    assert run(folder) == 0

    assert len(bucket.objects) == 2
    for key, (body, content_type, cache_control) in bucket.objects.items():
        assert re.fullmatch(r"collage/[0-9a-f]{16}\.webp", key)
        assert key == key_of(body)
        assert content_type == "image/webp"
        assert cache_control == "public, max-age=31536000, immutable"
    # Created, in file name order.
    assert listed(list_path) == bucket.puts


def test_new_keys_go_after_the_existing_ones(folder, bucket, list_path):
    list_path.write_text(json.dumps([OLD_KEY]))
    add_photo(folder, "a.png")

    run(folder)

    assert listed(list_path) == [OLD_KEY, *bucket.puts]


def test_a_second_run_uploads_nothing_and_leaves_the_list_as_it_was(folder, bucket, list_path):
    add_photo(folder, "a.png", 1)
    add_photo(folder, "b.png", 2)
    run(folder)
    written = list_path.read_bytes()

    assert run(folder) == 0

    assert len(bucket.puts) == 2
    assert list_path.read_bytes() == written


def test_identical_photos_give_one_key(folder, bucket, list_path):
    add_photo(folder, "a.png")
    add_photo(folder, "copy of a.png")

    run(folder)

    assert len(bucket.puts) == 1
    assert listed(list_path) == bucket.puts


def test_a_key_already_in_the_bucket_is_listed_without_uploading(folder, bucket, list_path):
    add_photo(folder, "a.png")
    run(folder)
    [key] = bucket.puts
    bucket.puts.clear()
    list_path.unlink()

    run(folder)

    assert bucket.puts == []
    assert listed(list_path) == [key]


def test_a_bad_file_is_reported_and_the_others_are_imported(folder, bucket, list_path, capsys):
    add_photo(folder, "a.png", 1)
    (folder / "b.txt").write_text("not a photo")
    add_photo(folder, "c.png", 2)

    assert run(folder) == 1

    assert len(listed(list_path)) == 2
    assert "b.txt" in capsys.readouterr().err


def test_hidden_files_and_subfolders_are_ignored(folder, bucket, list_path):
    (folder / ".DS_Store").write_text("junk")
    (folder / "album").mkdir()
    add_photo(folder / "album", "inside.png")

    assert run(folder) == 0

    assert bucket.puts == []


def test_a_failed_upload_leaves_the_list_as_it_was(folder, bucket, list_path, capsys):
    list_path.write_text(json.dumps([OLD_KEY]))
    add_photo(folder, "a.png", 1)
    add_photo(folder, "b.png", 2)
    bucket.fail_after = 1

    code = run(folder)

    assert code != 0
    assert listed(list_path) == [OLD_KEY]
    # botocore's message holds the address, which holds a setting's value.
    shown = str(code) + "".join(capsys.readouterr())
    assert "EndpointConnectionError" in shown
    assert not any(value in shown for value in FAKE.values())


def test_a_refused_token_stops_without_changing_the_list(
    folder, bucket, list_path, capsys, monkeypatch
):
    list_path.write_text(json.dumps([OLD_KEY]))
    add_photo(folder, "a.png")

    def refuse(*_args):
        response = {
            "Error": {"Code": "AccessDenied", "Message": FAKE["R2_ACCESS_KEY_ID"]},
            "ResponseMetadata": {"HTTPStatusCode": 403},
        }
        raise ClientError(response, "PutObject")

    monkeypatch.setattr(bucket, "put", refuse)

    with pytest.raises(SystemExit) as stop:
        import_photos.main([str(folder)])

    message = str(stop.value.code)
    assert "AccessDenied" in message
    output = capsys.readouterr()
    for value in FAKE.values():
        assert value not in message + output.out + output.err
    assert listed(list_path) == [OLD_KEY]


@pytest.mark.parametrize("content", ["not json", '{"key": "a"}', "[1, 2]"])
def test_a_malformed_list_stops_before_any_upload(folder, bucket, list_path, content):
    list_path.write_text(content)
    add_photo(folder, "a.png")

    assert "collagePhotos.json" in str(run(folder))

    assert bucket.puts == []
    assert list_path.read_text() == content


def test_a_missing_photo_folder_stops(tmp_path, bucket, list_path):
    assert "nowhere" in str(run(tmp_path / "nowhere"))

    assert bucket.puts == []
    assert not list_path.exists()


def test_a_missing_content_folder_stops_before_any_upload(folder, bucket, list_path):
    list_path.parent.rmdir()
    add_photo(folder, "a.png")

    assert "natively" in str(run(folder))

    assert bucket.puts == []
    assert not list_path.parent.exists()


def test_missing_settings_stop_with_their_names_and_no_values(
    folder, bucket, list_path, monkeypatch, capsys
):
    monkeypatch.delenv("R2_ACCOUNT_ID")
    monkeypatch.setenv("R2_PUBLIC_BUCKET", "")
    add_photo(folder, "a.png")

    shown = str(run(folder)) + "".join(capsys.readouterr())

    assert "R2_ACCOUNT_ID" in shown
    assert "R2_PUBLIC_BUCKET" in shown
    assert not any(value in shown for value in FAKE.values())
    assert bucket.opened == 0
    assert not list_path.exists()


A, B, C = (f"collage/{letter * 16}.webp" for letter in "abc")


@pytest.mark.parametrize(
    ("keys", "text"),
    [
        ([], "[]\n"),
        ([A], f'["{A}"]\n'),
        ([A, B], f'["{A}", "{B}"]\n'),
        ([A, B, C], f'[\n  "{A}",\n  "{B}",\n  "{C}"\n]\n'),
    ],
)
def test_the_list_is_written_as_prettier_would(list_path, keys, text):
    import_photos.write_list(list_path, keys)

    assert list_path.read_text() == text
    assert list(list_path.parent.iterdir()) == [list_path]


# Dry run


@pytest.fixture
def no_r2_settings(monkeypatch):
    for name in FAKE:
        monkeypatch.delenv(name)


def test_dry_run_needs_no_settings_and_changes_nothing(
    folder, bucket, list_path, no_r2_settings, capsys
):
    add_photo(folder, "a.png", 1)
    add_photo(folder, "b.png", 2)

    assert run(folder, "--dry-run") == 0

    out = capsys.readouterr().out
    keys = re.findall(r"collage/[0-9a-f]{16}\.webp", out)
    assert len(set(keys)) == 2
    assert str(list_path) in out
    assert bucket.opened == 0
    assert not list_path.exists()
    assert list(list_path.parent.iterdir()) == []


def test_dry_run_says_which_photos_are_already_listed(folder, list_path, capsys):
    add_photo(folder, "a.png", 1)
    run(folder)
    written = list_path.read_bytes()
    add_photo(folder, "b.png", 2)
    capsys.readouterr()

    run(folder, "--dry-run")

    lines = capsys.readouterr().out.splitlines()
    assert "already listed" in next(line for line in lines if line.startswith("a.png"))
    assert "would be added" in next(line for line in lines if line.startswith("b.png"))
    assert list_path.read_bytes() == written


def test_dry_run_exits_1_for_a_bad_file(folder, bucket, list_path, no_r2_settings, capsys):
    (folder / "b.txt").write_text("not a photo")

    assert run(folder, "--dry-run") == 1

    assert "b.txt" in capsys.readouterr().err
    assert not list_path.exists()
