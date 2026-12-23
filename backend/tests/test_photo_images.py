"""Turning a source photo into the WebP that gets published (#119). Images are generated."""

from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image
from pillow_heif import register_heif_opener

from wedding.photo_images import PhotoError, process_photo

register_heif_opener()

FORMATS = [("JPEG", "jpg"), ("PNG", "png"), ("WEBP", "webp"), ("HEIF", "heic")]
ORIENTATION = 0x0112


def make(path: Path, image_format: str, size=(40, 30), color=(120, 90, 160), **save) -> Path:
    Image.new("RGB", size, color).save(path, image_format, **save)
    return path


def opened(data: bytes) -> Image.Image:
    return Image.open(BytesIO(data))


@pytest.mark.parametrize(("image_format", "suffix"), FORMATS)
def test_each_supported_format_becomes_webp(tmp_path, image_format, suffix):
    source = make(tmp_path / f"photo.{suffix}", image_format)

    output = opened(process_photo(source))

    assert output.format == "WEBP"
    assert output.size == (40, 30)


def test_format_is_read_from_the_content_not_the_name(tmp_path):
    source = make(tmp_path / "photo.jpg", "PNG")

    assert opened(process_photo(source)).format == "WEBP"


@pytest.mark.parametrize(
    ("size", "expected"),
    [
        ((1600, 1200), (853, 640)),
        ((1200, 1600), (640, 853)),
        ((300, 200), (300, 200)),
        ((2000, 640), (2000, 640)),
    ],
)
def test_short_side_is_at_most_640_and_never_upscaled(tmp_path, size, expected):
    source = make(tmp_path / "photo.jpg", "JPEG", size=size)

    assert opened(process_photo(source)).size == expected


def test_exif_rotation_is_applied(tmp_path):
    exif = Image.Exif()
    exif[ORIENTATION] = 6  # turn 90 degrees
    source = make(tmp_path / "photo.jpg", "JPEG", size=(40, 30), exif=exif)

    assert opened(process_photo(source)).size == (30, 40)


def test_transparency_is_kept(tmp_path):
    source = tmp_path / "photo.png"
    Image.new("RGBA", (10, 10), (255, 0, 0, 0)).save(source)

    assert opened(process_photo(source)).convert("RGBA").getpixel((0, 0))[3] == 0


def test_a_text_file_is_rejected(tmp_path):
    source = tmp_path / "notes.jpg"
    source.write_text("not a photo")

    with pytest.raises(PhotoError):
        process_photo(source)


def test_an_unsupported_image_format_is_rejected(tmp_path):
    source = make(tmp_path / "photo.gif", "GIF")

    with pytest.raises(PhotoError, match="GIF"):
        process_photo(source)


def test_a_truncated_photo_is_rejected(tmp_path):
    source = make(tmp_path / "photo.jpg", "JPEG", size=(400, 300))
    source.write_bytes(source.read_bytes()[:400])

    with pytest.raises(PhotoError):
        process_photo(source)


def test_a_folder_is_rejected(tmp_path):
    with pytest.raises(PhotoError):
        process_photo(tmp_path)
