"""Build coach.ico (the Pit Notes icon): a page of notes as five bars, the last two in the app's colours (blue = you, orange = reference).

Dev tool, needs PySide6. Run from the project root:  python devtools/make_icon.py
The bars are drawn as shapes, so every size is sharp. From 64 px up they have the proportions of the 1024 px original. Smaller
sizes have their own bars on whole pixels (GRID), a bit larger in the tile: scaled down, the bars and gaps would blur together.
Also writes devtools/icon_ios_1024.png: full square without transparency, because iOS rounds the corners itself.
"""
from __future__ import annotations

import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BG, WHITE, GREY, DARK, BLUE, ORANGE = "#0b0c0e", "#eef0f3", "#4a505a", "#343a43", "#5c9fe0", "#e58d50"
CORNER = 230 / 1024     # corner radius of the tile, as a share of its size
# bars of the 1024 px original: x, y, width, height, corner radius, colour
BARS = ((212, 236, 360, 96, 28, WHITE), (212, 372, 600, 66, 22, GREY), (212, 470, 600, 66, 22, DARK),
        (212, 584, 600, 92, 28, BLUE), (212, 712, 468, 92, 28, ORANGE))
# the same for the small sizes, in real pixels (16 px has no room for the second grey bar)
GRID = {
    48: ((10, 9, 17, 5, 1.5, WHITE), (10, 16, 28, 3, 1, GREY), (10, 21, 28, 3, 1, DARK), (10, 26, 28, 5, 1.5, BLUE), (10, 33, 22, 5, 1.5, ORANGE)),
    32: ((6, 5, 12, 4, 1, WHITE), (6, 11, 20, 2, 0.5, GREY), (6, 15, 20, 2, 0.5, DARK), (6, 19, 20, 3, 1, BLUE), (6, 24, 16, 3, 1, ORANGE)),
    24: ((5, 4, 8, 3, 0.7, WHITE), (5, 8, 14, 2, 0.5, GREY), (5, 11, 14, 2, 0.5, DARK), (5, 14, 14, 3, 0.7, BLUE), (5, 18, 11, 3, 0.7, ORANGE)),
    16: ((3, 3, 6, 2, 0, WHITE), (3, 6, 10, 1, 0, GREY), (3, 8, 10, 2, 0, BLUE), (3, 11, 8, 2, 0, ORANGE)),
}
SIZES = (256, 128, 64, 48, 32, 24, 16)


def render(size: int, square: bool = False) -> bytes:
    """PNG bytes of one size: the bars on a rounded tile with transparent corners, or on a full square without transparency."""
    from PySide6.QtCore import QBuffer, QIODevice, QRectF, Qt
    from PySide6.QtGui import QColor, QImage, QPainter
    img = QImage(size, size, QImage.Format_RGB32 if square else QImage.Format_ARGB32)
    img.fill(QColor(BG) if square else Qt.transparent)
    p = QPainter(img)
    p.setRenderHint(QPainter.Antialiasing)
    p.setPen(Qt.NoPen)
    if not square:
        p.setBrush(QColor(BG))
        p.drawRoundedRect(QRectF(0, 0, size, size), size * CORNER, size * CORNER)
    bars, k = (GRID[size], 1) if size in GRID else (BARS, size / 1024)
    for x, y, w, h, r, colour in bars:
        p.setBrush(QColor(colour))
        p.drawRoundedRect(QRectF(x * k, y * k, w * k, h * k), r * k, r * k)
    p.end()
    buf = QBuffer()
    buf.open(QIODevice.WriteOnly)
    img.save(buf, "PNG")
    return bytes(buf.data())


def write_ico(path: Path, pngs: dict[int, bytes]) -> None:
    """An .ico with one PNG per size (PNG-in-ICO, read by Windows Vista and later)."""
    head = struct.pack("<HHH", 0, 1, len(pngs))
    off = 6 + 16 * len(pngs)
    entries, data = b"", b""
    for size, png in pngs.items():
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), off + len(data))
        data += png
    path.write_bytes(head + entries + data)


def main() -> int:
    from PySide6.QtGui import QGuiApplication
    app = QGuiApplication.instance() or QGuiApplication(sys.argv[:1] + ["-platform", "offscreen"])
    pngs = {s: render(s) for s in SIZES}
    write_ico(ROOT / "coach.ico", pngs)
    (ROOT / "devtools" / "icon_256.png").write_bytes(pngs[256])
    for s in (48, 32, 16):
        (ROOT / "devtools" / f"icon_{s}.png").write_bytes(pngs[s])
    (ROOT / "devtools" / "icon_ios_1024.png").write_bytes(render(1024, square=True))
    print(f"coach.ico written: sizes {', '.join(map(str, SIZES))}")
    del app
    return 0


if __name__ == "__main__":
    sys.exit(main())
