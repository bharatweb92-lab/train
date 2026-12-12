#!/usr/bin/env python3
"""Generate branded Android launcher/splash PNGs from the game's PWA icons.

Optional maintenance tool (the generated files are committed):
    python3 -m pip install Pillow
    python3 scripts/generate-android-resources.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "app" / "src" / "main" / "res"
BG = (10, 16, 32, 255)
ICON = Image.open(ROOT / "icons" / "icon-512.png").convert("RGBA")
MASKABLE = Image.open(ROOT / "icons" / "icon-maskable-512.png").convert("RGBA")

DENSITIES = {
    "mdpi": (48, 108, (480, 320), (320, 480)),
    "hdpi": (72, 162, (800, 480), (480, 800)),
    "xhdpi": (96, 216, (1280, 720), (720, 1280)),
    "xxhdpi": (144, 324, (1600, 960), (960, 1600)),
    "xxxhdpi": (192, 432, (1920, 1280), (1280, 1920)),
}


def resize(image, size):
    return image.resize((size, size), Image.Resampling.LANCZOS)


def circular(image):
    scale = 4
    flattened = Image.new("RGBA", image.size, BG)
    flattened.alpha_composite(image)
    large = flattened.resize((image.width * scale, image.height * scale), Image.Resampling.LANCZOS)
    mask = Image.new("L", large.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, large.width - 1, large.height - 1), fill=255)
    large.putalpha(mask)
    return large.resize(image.size, Image.Resampling.LANCZOS)


def rounded(image):
    scale = 4
    large = image.resize((image.width * scale, image.height * scale), Image.Resampling.LANCZOS)
    mask = Image.new("L", large.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, large.width - 1, large.height - 1), radius=round(large.width * 0.22), fill=255
    )
    large.putalpha(mask)
    return large.resize(image.size, Image.Resampling.LANCZOS)


def splash(size):
    width, height = size
    canvas = Image.new("RGBA", size, BG)
    logo_size = max(128, round(min(size) * 0.56))
    logo = resize(MASKABLE, logo_size)
    x = (width - logo_size) // 2
    y = round((height - logo_size) * 0.46)
    canvas.alpha_composite(logo, (x, y))
    return canvas


for density, (launcher_size, foreground_size, land, port) in DENSITIES.items():
    mipmap = RES / f"mipmap-{density}"
    mipmap.mkdir(parents=True, exist_ok=True)
    resize(rounded(MASKABLE), launcher_size).save(mipmap / "ic_launcher.png", optimize=True)
    resize(circular(ICON), launcher_size).save(mipmap / "ic_launcher_round.png", optimize=True)
    resize(MASKABLE, foreground_size).save(mipmap / "ic_launcher_foreground.png", optimize=True)

    for folder, dimensions in ((f"drawable-land-{density}", land), (f"drawable-port-{density}", port)):
        target = RES / folder
        target.mkdir(parents=True, exist_ok=True)
        splash(dimensions).convert("RGB").save(target / "splash.png", optimize=True)

(RES / "drawable").mkdir(parents=True, exist_ok=True)
splash((480, 800)).convert("RGB").save(RES / "drawable" / "splash.png", optimize=True)
resize(circular(ICON), 384).save(RES / "drawable" / "splash_icon.png", optimize=True)
print("Generated Bharat Rail 3D launcher and splash resources.")
