#!/usr/bin/env python3
"""生成 Android 和 iOS App 图标资源。"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SOURCE_ICON = ROOT / "apps/website/assets/rcoding-logo.png"
ANDROID_RES = ROOT / "apps/mobile/android/app/src/main/res"
IOS_ICON_DIR = ROOT / "apps/mobile/ios/Runner/Assets.xcassets/AppIcon.appiconset"
OUTER_BG = (238, 243, 249, 255)
CARD_BG = (255, 255, 255, 255)
INK = (12, 23, 41, 255)
LANCZOS = getattr(Image, "Resampling", Image).LANCZOS


ANDROID_SIZES = {
    "mipmap-mdpi/ic_launcher.png": 48,
    "mipmap-hdpi/ic_launcher.png": 72,
    "mipmap-xhdpi/ic_launcher.png": 96,
    "mipmap-xxhdpi/ic_launcher.png": 144,
    "mipmap-xxxhdpi/ic_launcher.png": 192,
}


IOS_SIZES = {
    "Icon-App-20x20@1x.png": 20,
    "Icon-App-20x20@2x.png": 40,
    "Icon-App-20x20@3x.png": 60,
    "Icon-App-29x29@1x.png": 29,
    "Icon-App-29x29@2x.png": 58,
    "Icon-App-29x29@3x.png": 87,
    "Icon-App-40x40@1x.png": 40,
    "Icon-App-40x40@2x.png": 80,
    "Icon-App-40x40@3x.png": 120,
    "Icon-App-60x60@2x.png": 120,
    "Icon-App-60x60@3x.png": 180,
    "Icon-App-76x76@1x.png": 76,
    "Icon-App-76x76@2x.png": 152,
    "Icon-App-83.5x83.5@2x.png": 167,
    "Icon-App-1024x1024@1x.png": 1024,
}


@dataclass(frozen=True)
class IconMetrics:
    size: int
    card_margin: float = 0.15
    card_radius: float = 0.18
    mark_width: float = 0.68
    mark_height: float = 0.58


def transparent_mark(source: Path) -> Image.Image:
    image = Image.open(source).convert("RGBA")
    pixels = image.load()
    width, height = image.size
    for y in range(height):
        for x in range(width):
            r, g, b, a = pixels[x, y]
            # 当前源图白底不应进入内缩卡片；近白像素转透明后保留彩色主体和阴影。
            if a == 0 or (r > 248 and g > 248 and b > 248):
                pixels[x, y] = (255, 255, 255, 0)

    bbox = image.getbbox()
    if bbox is None:
        raise RuntimeError(f"无法从源图提取有效图形: {source}")
    return image.crop(bbox)


def render_icon(mark: Image.Image, metrics: IconMetrics) -> Image.Image:
    scale = 4
    size = metrics.size * scale
    canvas = Image.new("RGBA", (size, size), OUTER_BG)
    draw = ImageDraw.Draw(canvas)

    card_margin = int(round(size * metrics.card_margin))
    card_box = (card_margin, card_margin, size - card_margin, size - card_margin)
    card_radius = int(round(size * metrics.card_radius))

    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_offset = max(1, int(round(size * 0.015)))
    shadow_box = (
        card_box[0],
        card_box[1] + shadow_offset,
        card_box[2],
        card_box[3] + shadow_offset,
    )
    shadow_draw.rounded_rectangle(shadow_box, radius=card_radius, fill=(12, 23, 41, 40))
    shadow = shadow.filter(ImageFilter.GaussianBlur(max(1, int(round(size * 0.025)))))
    canvas.alpha_composite(shadow)
    draw.rounded_rectangle(card_box, radius=card_radius, fill=CARD_BG)

    card_size = card_box[2] - card_box[0]
    target_w = int(round(card_size * metrics.mark_width))
    target_h = int(round(card_size * metrics.mark_height))
    mark_ratio = min(target_w / mark.width, target_h / mark.height)
    mark_size = (max(1, int(round(mark.width * mark_ratio))), max(1, int(round(mark.height * mark_ratio))))
    mark_resized = mark.resize(mark_size, LANCZOS)
    mark_x = (size - mark_size[0]) // 2
    mark_y = (size - mark_size[1]) // 2
    canvas.alpha_composite(mark_resized, (mark_x, mark_y))

    return canvas.resize((metrics.size, metrics.size), LANCZOS).convert("RGB")


def write_android_xml() -> None:
    (ANDROID_RES / "drawable/ic_launcher_background.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#EEF3F9" />
</shape>
""",
        encoding="utf-8",
    )

    # Android adaptive icon 的前景层只负责内缩卡片和图形，外层安全区交给 background。
    (ANDROID_RES / "drawable/ic_launcher_foreground.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M30,16 L78,16 Q92,16 92,30 L92,78 Q92,92 78,92 L30,92 Q16,92 16,78 L16,30 Q16,16 30,16 Z" />
    <group
        android:pivotX="54"
        android:pivotY="54"
        android:scaleX="0.72"
        android:scaleY="0.72">
        <path
            android:fillColor="#2563EB"
            android:fillType="evenOdd"
            android:pathData="M36.7 53.37 L36.7 57.48 L37.34 61.59 L38.92 66.45 L40.92 70.35 L43.77 74.25 L47.14 77.62 L49.25 79.31 L51.47 80.79 L55.16 82.69 L58.85 83.95 L61.07 84.48 L63.91 84.9 L69.82 84.9 L73.62 84.27 L77.41 83.11 L81.84 81 L85.54 78.47 L88.38 75.94 L89.23 74.88 L89.23 74.04 L89.02 73.62 L82.27 67.18 L81.84 66.97 L81 67.08 L78.79 69.19 L76.04 71.09 L73.09 72.46 L70.56 73.2 L68.45 73.51 L64.86 73.51 L62.65 73.2 L58.96 72.04 L56.53 70.77 L54.21 69.08 L51.89 66.76 L50.2 64.44 L48.73 61.49 L47.88 58.96 L47.36 55.48 L47.46 52.31 L44.51 51.68 L41.66 51.68 L38.81 52.31 Z       M43.56 35.75 L46.3 36.07 L49.15 36.81 L51.36 37.65 L54.42 39.34 L55.48 38.5 L57.69 37.12 L61.49 35.65 L65.07 35.02 L69.19 35.12 L72.98 36.07 L76.15 37.55 L78.47 39.13 L81.11 41.66 L81.53 41.87 L82.16 41.87 L83.11 41.13 L89.02 35.44 L89.23 35.02 L89.23 34.07 L88.17 32.8 L84.8 29.95 L81.63 27.95 L77.62 26.16 L73.62 25 L69.19 24.36 L64.55 24.36 L61.38 24.79 L58.01 25.63 L55.16 26.68 L53.16 27.63 L50.52 29.21 L47.99 31.11 L44.93 34.07 Z" />
        <path
            android:fillColor="#0C1729"
            android:fillType="evenOdd"
            android:pathData="M54.21 39.23 L52.1 38.07 L50.1 37.23 L45.77 36.07 L43.14 35.75 L40.18 35.75 L37.34 36.07 L34.59 36.7 L32.7 37.34 L29.95 38.6 L27.42 40.18 L26.05 41.24 L23.1 44.19 L21.2 46.83 L19.72 49.57 L18.56 52.73 L17.93 56 L17.82 83 L18.25 83.53 L18.77 83.74 L28.37 83.74 L28.69 83.64 L29.21 83 L29.32 58.43 L29.74 56.32 L30.27 54.95 L31.96 52.21 L33.64 50.52 L35.65 49.15 L37.55 48.3 L39.66 47.78 L44.09 47.78 L46.3 48.41 L48.09 49.25 L48.83 46.83 L50.31 43.98 L52.21 41.45 L54.32 39.45 Z" />
    </group>
</vector>
""",
        encoding="utf-8",
    )


def write_pngs(mark: Image.Image) -> None:
    for relative_path, size in ANDROID_SIZES.items():
        target = ANDROID_RES / relative_path
        render_icon(mark, IconMetrics(size=size)).save(target)

    for filename, size in IOS_SIZES.items():
        target = IOS_ICON_DIR / filename
        render_icon(mark, IconMetrics(size=size)).save(target)


def verify_pngs() -> None:
    failures: list[str] = []
    for relative_path, size in ANDROID_SIZES.items():
        target = ANDROID_RES / relative_path
        verify_size(target, size, failures)
    for filename, size in IOS_SIZES.items():
        target = IOS_ICON_DIR / filename
        verify_size(target, size, failures)

    if failures:
        raise SystemExit("\n".join(failures))
    print("Android/iOS 图标尺寸校验通过")


def verify_size(target: Path, size: int, failures: list[str]) -> None:
    if not target.exists():
        failures.append(f"缺少图标: {target}")
        return
    actual = Image.open(target).size
    if actual != (size, size):
        failures.append(f"尺寸错误: {target} 实际 {actual}，期望 {(size, size)}")


def write_preview(mark: Image.Image, output: Path) -> None:
    previews = [
        ("Android xxxhdpi", render_icon(mark, IconMetrics(size=192))),
        (
            "iOS 1024 scaled",
            render_icon(mark, IconMetrics(size=1024)).resize((192, 192), LANCZOS),
        ),
    ]
    canvas = Image.new("RGBA", (510, 260), (244, 247, 251, 255))
    draw = ImageDraw.Draw(canvas)
    for index, (label, icon) in enumerate(previews):
        x = 40 + index * 250
        y = 24
        canvas.alpha_composite(icon.convert("RGBA"), (x, y))
        draw.text((x, y + 206), label, fill=INK)
    output.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(output)
    print(output)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="只校验图标尺寸")
    parser.add_argument("--preview", type=Path, help="生成临时预览图")
    args = parser.parse_args()

    if args.verify:
        verify_pngs()
        return

    mark = transparent_mark(SOURCE_ICON)
    write_android_xml()
    write_pngs(mark)
    verify_pngs()
    if args.preview:
        write_preview(mark, args.preview)
    print("Android/iOS App 图标已生成")


if __name__ == "__main__":
    main()
