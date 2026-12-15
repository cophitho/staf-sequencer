#!/usr/bin/env python3
"""Render build/icon.png/.ico/.icns from the STAF Sequencer mark without macOS tools.

Mirrors build/icon-source.svg geometry with PIL (supersampled 4x). Use on
Linux/Windows where rsvg-convert/sips/iconutil are unavailable:
    python3 scripts/render-icon.py
Requires Pillow. Keep geometry/colors in sync with build/icon-source.svg.
"""
from pathlib import Path
from PIL import Image, ImageDraw

S = 4  # supersample
W = 1024 * S
BUILD = Path(__file__).resolve().parent.parent / "build"


def c(hexstr):
    h = hexstr.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def draw():
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # tile with vertical gradient, clipped to rounded rect
    grad = Image.new("RGBA", (W, W))
    gd = ImageDraw.Draw(grad)
    top, bot = c("#262b32"), c("#16191d")
    for y in range(W):
        t = y / W
        gd.line([(0, y), (W, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(4)))
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle([56 * S, 56 * S, 968 * S, 968 * S], 208 * S, fill=255)
    img.paste(grad, (0, 0), mask)
    d.rounded_rectangle([56 * S, 56 * S, 968 * S, 968 * S], 208 * S, outline=c("#3a414b"), width=10 * S)
    d.rounded_rectangle([140 * S, 140 * S, 884 * S, 884 * S], 140 * S, fill=c("#1f2329"))
    # spine
    d.line([(320 * S, 312 * S), (320 * S, 712 * S)], fill=c("#454e59"), width=30 * S)
    # step bars (under nodes' right side)
    for y, x2, col in [(312, 788, "#c7ced6"), (512, 736, "#e6e9ec"), (712, 652, "#6b7480")]:
        d.line([(472 * S, y * S), (x2 * S, y * S)], fill=c(col), width=58 * S)
        for x in (472, x2):
            d.ellipse([(x - 29) * S, (y - 29) * S, (x + 29) * S, (y + 29) * S], fill=c(col))
    # done: green disc + check
    d.ellipse([(320 - 78) * S, (312 - 78) * S, (320 + 78) * S, (312 + 78) * S], fill=c("#5cb87a"))
    d.line([(282 * S, 314 * S), (310 * S, 342 * S), (362 * S, 282 * S)], fill=c("#14231a"), width=34 * S, joint="curve")
    # running: steel-blue disc + play
    d.ellipse([(320 - 88) * S, (512 - 88) * S, (320 + 88) * S, (512 + 88) * S], fill=c("#6ea8d8"))
    d.polygon([(292 * S, 458 * S), (292 * S, 566 * S), (386 * S, 512 * S)], fill=c("#12202e"))
    # pending: ring
    d.ellipse([(320 - 62) * S, (712 - 62) * S, (320 + 62) * S, (712 + 62) * S], fill=c("#22262c"), outline=c("#8b95a1"), width=28 * S)
    return img.resize((1024, 1024), Image.LANCZOS)


def main():
    master = draw()
    master.save(BUILD / "icon.png")
    master.save(BUILD / "icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    master.save(BUILD / "icon.icns")
    print("icons rendered: build/icon.png, build/icon.ico, build/icon.icns")


if __name__ == "__main__":
    main()
