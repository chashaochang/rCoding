#!/usr/bin/env python3
"""Generate and verify Android and iOS launcher icon assets."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
SOURCE_ICON = ROOT / "design" / "rcoding-logo-redraw" / "rcoding-logo.png"
ANDROID_RES = ROOT / "apps/mobile/android/app/src/main/res"
IOS_ICONS = ROOT / "apps/mobile/ios/Runner/Assets.xcassets/AppIcon.appiconset"
LANCZOS = getattr(Image, "Resampling", Image).LANCZOS


def icon_sizes() -> dict[Path, int]:
    sizes = {
        ANDROID_RES / f"mipmap-{density}/ic_launcher.png": size
        for density, size in (
            ("mdpi", 48), ("hdpi", 72), ("xhdpi", 96),
            ("xxhdpi", 144), ("xxxhdpi", 192),
        )
    }
    manifest = json.loads((IOS_ICONS / "Contents.json").read_text(encoding="utf-8"))
    for icon in manifest["images"]:
        if "filename" in icon:
            points = float(icon["size"].split("x")[0])
            scale = int(icon["scale"].removesuffix("x"))
            sizes[IOS_ICONS / icon["filename"]] = round(points * scale)
    return sizes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()

    with Image.open(SOURCE_ICON) as source:
        if source.size != (1024, 1024) or source.mode != "RGB":
            raise SystemExit("Expected an opaque 1024 x 1024 RGB source icon")
        failures = []
        for target, size in icon_sizes().items():
            expected = source.resize((size, size), LANCZOS)
            if not args.verify:
                expected.save(target, optimize=True)
            if not target.is_file():
                failures.append(f"Missing icon: {target}")
                continue
            with Image.open(target) as actual:
                if (
                    actual.mode != "RGB"
                    or actual.size != expected.size
                    or ImageChops.difference(actual, expected).getbbox()
                ):
                    failures.append(f"Icon differs from source: {target}")

        if failures:
            raise SystemExit("\n".join(failures))
        if args.preview:
            preview = Image.new("RGB", (448, 244), "#eef2ef")
            icon = source.resize((192, 192), LANCZOS)
            draw = ImageDraw.Draw(preview)
            for x, label in ((20, "Android"), (236, "iOS")):
                preview.paste(icon, (x, 16))
                draw.text((x, 218), label, fill="#121c24")
            args.preview.parent.mkdir(parents=True, exist_ok=True)
            preview.save(args.preview)

    print("Android and iOS launcher PNGs match the source icon")


if __name__ == "__main__":
    main()
