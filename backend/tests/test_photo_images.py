"""Turning a source photo into the WebP that gets published (#119). Images are generated."""

from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image, ImageCms
from PIL.PngImagePlugin import PngInfo
from pillow_heif import register_heif_opener

from wedding.photo_images import PhotoError, process_photo

register_heif_opener()

FORMATS = [("JPEG", "jpg"), ("PNG", "png"), ("WEBP", "webp"), ("HEIF", "heic")]
ORIENTATION = 0x0112
MAKE = 0x010F
GPS_IFD = 0x8825
CAMERA = "Fake Camera Co"
XMP = b'<x:xmpmeta xmlns:x="adobe:ns:meta/">fake-xmp-marker</x:xmpmeta>'
COMMENT = "fake-comment-marker"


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


def metadata_for(image_format: str) -> dict:
    exif = Image.Exif()
    exif[MAKE] = CAMERA
    exif[GPS_IFD] = {1: "N", 2: (12.0, 34.0, 56.0)}
    if image_format == "PNG":
        text = PngInfo()
        text.add_itxt("XML:com.adobe.xmp", XMP.decode())
        text.add_text("Comment", COMMENT)
        return {"exif": exif, "pnginfo": text}
    extra = {"comment": COMMENT.encode()} if image_format == "JPEG" else {}
    return {"exif": exif, "xmp": XMP, **extra}


@pytest.mark.parametrize(("image_format", "suffix"), FORMATS)
def test_no_metadata_survives(tmp_path, image_format, suffix):
    source = make(tmp_path / f"photo.{suffix}", image_format, **metadata_for(image_format))
    with Image.open(source) as original:
        assert original.getexif()[MAKE] == CAMERA
        assert original.getexif().get_ifd(GPS_IFD)
        assert "xmp" in original.info
    markers = [CAMERA.encode(), b"fake-xmp-marker"]
    if image_format in ("JPEG", "PNG"):
        markers.append(COMMENT.encode())
    assert all(marker in source.read_bytes() for marker in markers)

    data = process_photo(source)

    output = opened(data)
    assert dict(output.getexif()) == {}
    assert not {"exif", "xmp", "icc_profile", "comment"} & output.info.keys()
    assert not any(marker in data for marker in markers)


def swapped_primaries_profile() -> bytes:
    """An sRGB profile with its red and green primaries swapped, so "red" means green."""
    data = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
    count = int.from_bytes(data[128:132])
    entries = {bytes(data[at : at + 4]): at for at in range(132, 132 + 12 * count, 12)}
    red, green = entries[b"rXYZ"] + 4, entries[b"gXYZ"] + 4
    data[red : red + 8], data[green : green + 8] = data[green : green + 8], data[red : red + 8]
    return bytes(data)


@pytest.mark.parametrize(("image_format", "suffix"), FORMATS)
def test_colours_are_converted_to_srgb(tmp_path, image_format, suffix):
    source = make(
        tmp_path / f"photo.{suffix}",
        image_format,
        color=(255, 0, 0),
        icc_profile=swapped_primaries_profile(),
    )

    red, green, blue = opened(process_photo(source)).convert("RGB").getpixel((20, 15))

    assert green > 200
    assert red < 60
    assert blue < 60


def test_transparency_is_kept_when_colours_are_converted(tmp_path):
    source = tmp_path / "photo.png"
    Image.new("RGBA", (10, 10), (255, 0, 0, 0)).save(
        source, icc_profile=swapped_primaries_profile()
    )

    assert opened(process_photo(source)).convert("RGBA").getpixel((0, 0))[3] == 0


@pytest.mark.parametrize("mode", ["P", "LA", "L"])
def test_other_colour_modes_are_accepted(tmp_path, mode):
    source = tmp_path / "photo.png"
    Image.new(mode, (10, 10)).save(source)

    assert opened(process_photo(source)).size == (10, 10)


def test_a_16_bit_grey_photo_keeps_its_brightness(tmp_path):
    # 20000 of 65535 is a dark grey, 78 of 255. Converting straight to RGB clips it to white.
    path = tmp_path / "scan.png"
    Image.new("I;16", (40, 30), 20000).save(path)
    assert Image.open(path).mode.startswith("I")

    output = opened(process_photo(path)).convert("RGB")

    assert all(abs(channel - 78) <= 3 for channel in output.getpixel((20, 15)))
