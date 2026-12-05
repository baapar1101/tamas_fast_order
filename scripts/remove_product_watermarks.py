#!/usr/bin/env python3
"""Find and remove the red Digikala watermark from product photos.

Install: python -m pip install opencv-python-headless pillow numpy
Preview: python scripts/remove_product_watermarks.py photos
Write:   python scripts/remove_product_watermarks.py photos --apply --output-dir cleaned

Only the supplied logo pattern is recognized. Files without a confident match
do not produce output. The source files are never modified.
"""

import argparse
from dataclasses import dataclass
from io import BytesIO
import json
from pathlib import Path
import sys

try:
    import cv2
    import numpy as np
    from PIL import Image, ImageOps
except ImportError as error:
    raise SystemExit("Install dependencies: python -m pip install opencv-python-headless pillow numpy") from error


FORMATS = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
TEMPLATE_PATH = Path(__file__).resolve().parent / "assets" / "digikala-watermark-mask.png"
MAX_SCAN_SIDE = 1440
MAX_FILE_PIXELS = 30_000_000
Image.MAX_IMAGE_PIXELS = MAX_FILE_PIXELS


@dataclass(frozen=True)
class Match:
    x: int
    y: int
    width: int
    height: int
    score: float


def red_support(rgb):
    r, g, b = np.moveaxis(rgb.astype(np.int16), -1, 0)
    return ((r >= 90) & (r - g >= 48) & (r - b >= 24) & (b >= g - 14)).astype(np.uint8)


def scan_widths(image_width):
    start = max(27, round(image_width * 0.04))
    stop = max(start, round(image_width * 0.48))
    while start <= stop:
        yield start
        start = max(start + 1, round(start * 1.045))


def matches_both_logo_parts(pattern, patch):
    """Reject solid red areas and matches on just the curve or the wordmark."""
    expected = pattern >= 0.46
    observed = patch > 0
    nearby = cv2.dilate(observed.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    split = round(expected.shape[1] * 0.43)
    for part in (slice(None, split), slice(split, None)):
        support = expected[:, part]
        if not support.any() or np.count_nonzero(support & nearby[:, part]) / support.sum() < 0.72:
            return False
    allowed = cv2.dilate(expected.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    return observed.any() and np.count_nonzero(observed & allowed) / observed.sum() >= 0.76


def find_watermark(rgb, template, min_score=0.74, search="bottom"):
    height, width = rgb.shape[:2]
    scale = min(1.0, MAX_SCAN_SIDE / max(height, width))
    scan_width, scan_height = max(1, round(width * scale)), max(1, round(height * scale))
    top = round(scan_height * 0.67) if search == "bottom" else 0
    scan = cv2.resize(rgb, (scan_width, scan_height), interpolation=cv2.INTER_AREA)
    signal = red_support(scan[top:]).astype(np.float32)
    if not signal.any():
        return None

    best = None
    for logo_width in scan_widths(scan_width):
        logo_height = max(5, round(logo_width * template.shape[0] / template.shape[1]))
        if logo_height > signal.shape[0] or logo_width > signal.shape[1]:
            continue
        pattern = cv2.resize(template, (logo_width, logo_height), interpolation=cv2.INTER_AREA)
        result = cv2.matchTemplate(signal, pattern, cv2.TM_CCOEFF_NORMED)
        _, score, _, (x, y) = cv2.minMaxLoc(result)
        if score < min_score or (best and score <= best.score):
            continue
        patch = signal[y:y + logo_height, x:x + logo_width]
        if not matches_both_logo_parts(pattern, patch):
            continue
        left = round(x * width / scan_width)
        upper = round((y + top) * height / scan_height)
        right = round((x + logo_width) * width / scan_width)
        lower = round((y + top + logo_height) * height / scan_height)
        best = Match(left, upper, right - left, lower - upper, float(score))
    return best


def remove_match(rgb, template, match):
    y, x = match.y, match.x
    image_patch = rgb[y:y + match.height, x:x + match.width]
    shape = (cv2.resize(template, (match.width, match.height), interpolation=cv2.INTER_LINEAR) >= 0.26).astype(np.uint8)
    radius = max(1, min(7, round(match.width / 125)))
    padding = radius * 3
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))
    # Include the detected colored outline within the logo's immediate vicinity.
    neighborhood = cv2.dilate(shape, kernel, iterations=2)
    mask_patch = shape | (neighborhood & red_support(image_patch))
    left, upper = max(0, x - padding), max(0, y - padding)
    right = min(rgb.shape[1], x + match.width + padding)
    lower = min(rgb.shape[0], y + match.height + padding)
    mask = np.zeros((lower - upper, right - left), np.uint8)
    mask[y - upper:y - upper + match.height, x - left:x - left + match.width] = mask_patch * 255
    mask = cv2.dilate(mask, kernel)
    cleaned = rgb.copy()
    cleaned[upper:lower, left:right] = cv2.inpaint(rgb[upper:lower, left:right], mask, radius + 1, cv2.INPAINT_TELEA)
    return cleaned


def process_image(path, template, min_score, search, destination):
    with Image.open(path) as original:
        if original.width * original.height > MAX_FILE_PIXELS:
            return {"status": "skipped", "reason": "image_too_large"}
        if getattr(original, "is_animated", False):
            return {"status": "skipped", "reason": "animated_image"}
        image = ImageOps.exif_transpose(original)
        rgb = np.array(image.convert("RGB"))
        match = find_watermark(rgb, template, min_score, search)
        if match is None:
            return {"status": "no_confident_match"}
        result = {"status": "detected", "score": round(match.score, 3),
                  "box": [match.x, match.y, match.width, match.height]}
        if destination is None:
            return result

        if destination.exists():
            return {**result, "status": "skipped", "reason": "output_exists"}
        edited = Image.fromarray(remove_match(rgb, template, match))
        image_format = FORMATS[path.suffix.lower()]
        if image_format != "JPEG" and ("A" in image.getbands() or "transparency" in image.info):
            edited.putalpha(image.convert("RGBA").getchannel("A"))
        options = {"icc_profile": image.info["icc_profile"]} if image.info.get("icc_profile") else {}
        if image_format == "JPEG":
            options.update(quality=95, subsampling=0)
        elif image_format == "WEBP":
            options["lossless"] = True
        encoded = BytesIO()
        edited.save(encoded, format=image_format, **options)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("xb") as output:
            output.write(encoded.getbuffer())
        return {**result, "status": "written", "output": str(destination)}


def load_template():
    with Image.open(TEMPLATE_PATH) as mask:
        return np.asarray(mask.convert("L"), dtype=np.float32) / 255


def clean_stream(check=False):
    cv2.setNumThreads(1)
    template = load_template()
    if check:
        height, width = template.shape
        rgb = np.full((height * 6, width * 4, 3), 255, np.uint8)
        rgb[-height * 2:-height, width:width * 2][template >= 0.46] = (239, 18, 76)
        match = find_watermark(rgb, template)
        if not match or find_watermark(remove_match(rgb, template, match), template):
            raise RuntimeError("Watermark engine self-test failed")
        return 0

    with Image.open(BytesIO(sys.stdin.buffer.read(9 * 1024 * 1024 + 1))) as image:
        rgb = np.array(image.convert("RGB"))
        match = find_watermark(rgb, template)
        if match is None:
            return 3
        edited = Image.fromarray(remove_match(rgb, template, match))
        if "A" in image.getbands():
            edited.putalpha(image.getchannel("A"))
        edited.save(sys.stdout.buffer, format="PNG", compress_level=1)
    return 0


def main():
    if sys.argv[1:] == ["--pipe"]:
        return clean_stream()
    if sys.argv[1:] == ["--self-test"]:
        return clean_stream(check=True)
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input", type=Path, help="A JPG, PNG, WebP, or a directory searched recursively")
    parser.add_argument("--apply", action="store_true", help="Write edited copies; the default only reports matches")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--search", choices=("bottom", "all"), default="bottom",
                        help="Search the bottom third (default) or the entire photo")
    parser.add_argument("--confidence", type=float, default=0.74, help="Minimum similarity, from 0.65 through 1.0")
    args = parser.parse_args()
    if not 0.65 <= args.confidence <= 1:
        parser.error("--confidence must be between 0.65 and 1.0")
    if args.apply and args.output_dir is None:
        parser.error("--apply requires --output-dir")
    root = args.input.resolve()
    if not root.exists():
        parser.error("input not found")
    target = args.output_dir.resolve() if args.apply else None
    if target and root.is_dir() and target.is_relative_to(root):
        parser.error("output directory must be outside the input directory")
    base = root if root.is_dir() else root.parent
    paths = sorted(root.rglob("*")) if root.is_dir() else [root]
    paths = [path for path in paths if path.suffix.lower() in FORMATS and path.is_file()]
    if not paths:
        parser.error("no supported images found")

    template = load_template()
    failures = 0
    for path in paths:
        try:
            destination = target / path.relative_to(base) if target else None
            info = process_image(path, template, args.confidence, args.search, destination)
        except FileExistsError:
            info = {"status": "skipped", "reason": "output_exists"}
        except (OSError, ValueError, cv2.error, Image.DecompressionBombError) as error:
            failures += 1
            info = {"status": "error", "error": str(error)}
        print(json.dumps({"file": str(path), **info}, ensure_ascii=False))
    return int(failures > 0)


if __name__ == "__main__":
    sys.exit(main())
