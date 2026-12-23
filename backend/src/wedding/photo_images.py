"""Prepare one of the couple's photos for the public site: upright, small, sRGB WebP
with no metadata (#119)."""

from io import BytesIO
from pathlib import Path

from PIL import Image, ImageCms, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()

# Read from the file's content, whatever it's named. Some iPhone JPEGs open as MPO.
SUPPORTED_FORMATS = {"JPEG", "MPO", "PNG", "WEBP", "HEIF"}
MAX_SHORT_SIDE = 640
WEBP_QUALITY = 80
SRGB = ImageCms.createProfile("sRGB")


class PhotoError(Exception):
    """The file can't be published. The message says why."""


def process_photo(path: Path) -> bytes:
    """The WebP bytes to publish for the photo at `path`. Raises PhotoError."""
    try:
        with Image.open(path) as source:
            if source.format not in SUPPORTED_FORMATS:
                raise PhotoError(f"unsupported format: {source.format}")
            return _to_webp(source)
    except PhotoError:
        raise
    except Exception as error:
        # Image decoders raise many unrelated types on a damaged file, and one bad file must
        # not stop the others.
        raise PhotoError("can't be read as a photo") from error


def _to_webp(source: Image.Image) -> bytes:
    image = _shrink(_to_srgb(ImageOps.exif_transpose(source)))
    # EXIF (with GPS), XMP, the ICC profile and comments all travel in `info`.
    image.info.clear()
    output = BytesIO()
    image.save(output, "WEBP", quality=WEBP_QUALITY)
    return output.getvalue()


def _to_srgb(image: Image.Image) -> Image.Image:
    """RGB or RGBA in sRGB, which is what browsers assume for an image with no profile."""
    profile = image.info.get("icc_profile")
    if image.mode.startswith("I"):
        # 16-bit grey (some scans). Converting it as it is would clip nearly everything to white.
        image = image.point(lambda level: level * (1 / 256)).convert("L")
    alpha = image.convert("RGBA").getchannel("A") if image.has_transparency_data else None
    # A profile only applies to pixels of its own kind, so CMYK and grey stay as they are
    # until it has been applied.
    if image.mode not in ("RGB", "L", "CMYK"):
        image = image.convert("L" if image.mode == "LA" else "RGB")
    if profile:
        source_profile = ImageCms.ImageCmsProfile(BytesIO(profile))
        image = ImageCms.profileToProfile(image, source_profile, SRGB, outputMode="RGB")
    image = image.convert("RGB")
    if alpha:
        image.putalpha(alpha)
    return image


def _shrink(image: Image.Image) -> Image.Image:
    """Scale down so the short side is at most MAX_SHORT_SIDE. Never scales up."""
    short_side = min(image.size)
    if short_side <= MAX_SHORT_SIDE:
        return image
    size = tuple(round(side * MAX_SHORT_SIDE / short_side) for side in image.size)
    return image.resize(size, Image.Resampling.LANCZOS)
