"""Build coach.ico (the Pit Notes icon): a chicane seen from above with the racing line and both apexes marked.

Dev tool, needs numpy, scipy and PySide6 (QtSvg). Run from the project root:  python devtools/make_icon.py
The track and the line are computed, not drawn by hand: the line is a smooth curve from the outside of the entry over
both inside kerbs to the outside of the exit, pulled part of the way back to the middle of the track (FOLLOW) so it
follows the bends instead of cutting straight across. Small sizes get their own, simpler drawing (no kerbs, thicker
line): a scaled-down 256 px drawing is unreadable at 32 px.
"""
from __future__ import annotations

import struct
import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline

ROOT = Path(__file__).resolve().parent.parent
W = 64.0            # track width in the 256 px drawing
SHIFT, SHARP = 56.0, 30.0   # how far the chicane jinks sideways (px) and how sharp the bends are
FOLLOW = 0.55       # 1 = straightest line through the chicane, 0 = the middle of the track
BG, ASPHALT, EDGE, KERB, WHITE, BLUE, PURPLE = "#0a0c0f", "#1d2228", "#e9edf2", "#e5484d", "#f4f6f8", "#3b9bff", "#b48cff"
SIZES = (256, 128, 64, 48, 32, 24, 16)


def _centre(x: np.ndarray) -> np.ndarray:
    """y of the middle of the track: low on the left, jinks up, high on the right."""
    return 128 + SHIFT * np.tanh((128 - x) / SHARP)


def _geometry() -> dict:
    x = np.linspace(-90, 346, 2401)
    mid = np.c_[x, _centre(x)]
    d = np.gradient(mid, axis=0)
    sp = np.hypot(*d.T)
    t = d / sp[:, None]
    right = np.c_[-t[:, 1], t[:, 0]]                    # right of travel (travel = left to right, y down)
    dd = np.gradient(d, axis=0)
    k = (d[:, 0] * dd[:, 1] - d[:, 1] * dd[:, 0]) / sp ** 3
    h = len(x) // 2
    i1, i2 = int(np.argmax(np.abs(k[:h]))), h + int(np.argmax(np.abs(k[h:])))
    a = W / 2 - 9
    # outside - inside kerb - inside kerb - outside (first bend turns left, second right)
    key = np.array([mid[0] + right[0] * a, mid[i1] - right[i1] * a, mid[i2] + right[i2] * a, mid[-1] - right[-1] * a])
    ch = np.r_[0, np.cumsum(np.hypot(*np.diff(key, axis=0).T))]
    line = CubicSpline(ch, key, bc_type=((1, (1.0, 0)), (1, (1.0, 0))))(np.linspace(0, ch[-1], 2401))
    yc = _centre(line[:, 0])
    line = np.c_[line[:, 0], yc + (line[:, 1] - yc) * FOLLOW]
    apex = [line[int(np.argmin(np.abs(line[:, 0] - key[q, 0])))] for q in (1, 2)]
    j1 = int(np.argmin(np.hypot(*(line - apex[0]).T)))
    return {"mid": mid, "right": right, "i": (i1, i2), "line": line, "apex": apex, "j1": j1}


def _path(p: np.ndarray, step: int = 30) -> str:
    return "M" + " L".join(f"{a:.1f} {b:.1f}" for a, b in p[::step])


def svg(size: int) -> str:
    """The drawing for one icon size, in a 256 px coordinate system, without the rounded tile (added when rendering)."""
    g = _geometry()
    big = size >= 64
    lw, dia, edge = (14, 26, 4) if big else (26, 44, 0) if size >= 32 else (36, 0, 0)
    mid = _path(g["mid"])
    o = f'<rect width="256" height="256" fill="{BG}"/>'
    if edge:
        o += f'<path d="{mid}" fill="none" stroke="{EDGE}" stroke-width="{W + 2 * edge}"/>'
    o += f'<path d="{mid}" fill="none" stroke="{ASPHALT}" stroke-width="{W if big else W + 14}"/>'
    if big:
        for i, side in zip(g["i"], (-1, 1)):
            s = slice(max(i - 260, 0), i + 260)
            kp = _path(g["mid"][s] + g["right"][s] * side * (W / 2 + 5), 8)
            o += f'<path d="{kp}" fill="none" stroke="{KERB}" stroke-width="13"/>'
            o += f'<path d="{kp}" fill="none" stroke="{WHITE}" stroke-width="13" stroke-dasharray="14 14"/>'
    o += f'<path d="{_path(g["line"][g["j1"]:])}" fill="none" stroke="{WHITE}" stroke-width="{lw}" stroke-linejoin="round"/>'
    o += f'<path d="{_path(g["line"][:g["j1"] + 1])}" fill="none" stroke="{BLUE}" stroke-width="{lw}" stroke-linejoin="round"/>'
    for p in g["apex"] if dia else []:
        o += (f'<rect x="{p[0] - dia / 2:.1f}" y="{p[1] - dia / 2:.1f}" width="{dia}" height="{dia}" '
              f'transform="rotate(45 {p[0]:.1f} {p[1]:.1f})" fill="{PURPLE}" stroke="{BG}" stroke-width="{5 if big else 7}"/>')
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">{o}</svg>'


def render(size: int) -> bytes:
    """PNG bytes of one size: the drawing clipped to a rounded tile on a transparent background."""
    from PySide6.QtCore import QBuffer, QByteArray, QIODevice, QRectF, Qt
    from PySide6.QtGui import QImage, QPainter, QPainterPath
    from PySide6.QtSvg import QSvgRenderer
    img = QImage(size, size, QImage.Format_ARGB32)
    img.fill(Qt.transparent)
    p = QPainter(img)
    p.setRenderHint(QPainter.Antialiasing)
    clip = QPainterPath()
    r = size * 58 / 256
    clip.addRoundedRect(QRectF(0, 0, size, size), r, r)
    p.setClipPath(clip)
    QSvgRenderer(QByteArray(svg(size).encode())).render(p, QRectF(0, 0, size, size))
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
    print(f"coach.ico written: sizes {', '.join(map(str, SIZES))}")
    del app
    return 0


if __name__ == "__main__":
    sys.exit(main())
