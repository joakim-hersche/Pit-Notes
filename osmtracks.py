"""Track edges from OpenStreetMap, for tracks the bundled TUM database doesn't cover.

OSM maps circuits as `highway=raceway` lines (centrelines) and, for some circuits, also the
track surface as an area: `area:highway=raceway` (closed ways or multipolygon relations).
Only the area gives track width, so only circuits with that area mapped get edges.

How edges are built:
  1. Query the Overpass API around the track's position (WeekendInfo TrackLatitude/Longitude)
     for raceway areas. The raw response is cached in tracks/osm_cache/<TrackName>.json, so
     every track is fetched once (delete the file to refresh).
  2. Project the area outlines into the same local metre frame the telemetry GPS uses.
  3. Walk along your fastest lap; at each point cast a ray left and right (perpendicular to the
     direction of travel) to the nearest area outline -> left/right width.
  4. Write a TUM-format CSV (x_m, y_m, w_tr_right_m, w_tr_left_m: centre of the two edges plus
     half-widths) to tracks/osm/<TrackName>.csv. From there it is used exactly like a TUM track
     (alignment check, geometric line, ribbon on the maps).

Data © OpenStreetMap contributors, available under the Open Database Licence (ODbL).
Accuracy depends on how carefully the circuit was traced from aerial imagery (often 1-2 m).
"""
from __future__ import annotations

import json
import math
import re
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent / "tracks"
CACHE_DIR = ROOT / "osm_cache"
OUT_DIR = ROOT / "osm"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
SEARCH_RADIUS_M = 3000
MAX_RAY_M = 30.0          # an edge further than this from your line is treated as "not found"
MIN_COVERAGE = 0.85       # share of lap points that must find both edges
MIN_WIDTH_M, MAX_WIDTH_M = 6.0, 40.0
ATTRIBUTION = "OpenStreetMap contributors (ODbL)"
R_EARTH = 6_371_000.0


def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9 _.-]+", "_", name or "track").strip() or "track"


def osm_csv_path(track_name: str) -> Path:
    return OUT_DIR / f"{_safe(track_name)}.csv"


# ----------------------------------------------------------------------------- fetch
def fetch(track_name: str, lat: float, lon: float, timeout: float = 60.0) -> dict:
    """Overpass response (cached). Raises on network errors when nothing is cached."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / f"{_safe(track_name)}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    q = (f"[out:json][timeout:{int(timeout)}];("
         f'way(around:{SEARCH_RADIUS_M},{lat},{lon})["area:highway"="raceway"];'
         f'relation(around:{SEARCH_RADIUS_M},{lat},{lon})["area:highway"="raceway"];'
         f'way(around:{SEARCH_RADIUS_M},{lat},{lon})["highway"="raceway"]["area"="yes"];'
         ");out geom;")
    req = urllib.request.Request(OVERPASS_URL, data=urllib.parse.urlencode({"data": q}).encode(),
                                 headers={"User-Agent": "Pit Notes (personal iRacing telemetry tool)"})
    with urllib.request.urlopen(req, timeout=timeout + 10) as r:
        data = json.loads(r.read().decode("utf-8"))
    cache.write_text(json.dumps(data), encoding="utf-8")
    return data


# ----------------------------------------------------------------------------- geometry
def _outlines(data: dict, lat0: float, lon0: float) -> list[np.ndarray]:
    """All area outlines (outer and inner rings) as Nx2 arrays in local metres."""
    kx = math.radians(1) * R_EARTH * math.cos(math.radians(lat0))
    ky = math.radians(1) * R_EARTH
    proj = lambda g: np.array([[(p["lon"] - lon0) * kx, (p["lat"] - lat0) * ky] for p in g if p])  # noqa: E731
    rings = []
    for el in data.get("elements", []):
        if el.get("type") == "way" and el.get("geometry"):
            rings.append(proj(el["geometry"]))
        elif el.get("type") == "relation":
            for m in el.get("members", []):
                if m.get("type") == "way" and m.get("geometry"):
                    rings.append(proj(m["geometry"]))
    return [r for r in rings if len(r) >= 2]


def _segments(rings: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
    a = np.vstack([r[:-1] for r in rings])
    b = np.vstack([r[1:] for r in rings])
    return a, b


def _ray_hits(p: np.ndarray, d: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
    """Distance along ray p + t*d (t > 0) to the nearest segment a-b, or inf."""
    e = b - a
    denom = d[0] * e[:, 1] - d[1] * e[:, 0]
    ok = np.abs(denom) > 1e-9
    ap = a - p
    t = np.where(ok, (ap[:, 0] * e[:, 1] - ap[:, 1] * e[:, 0]) / np.where(ok, denom, 1), np.inf)
    u = np.where(ok, (ap[:, 0] * d[1] - ap[:, 1] * d[0]) / np.where(ok, denom, 1), -1)
    hit = ok & (t > 0.05) & (u >= 0) & (u <= 1)
    return float(t[hit].min()) if hit.any() else math.inf


def _smooth(a: np.ndarray, w: int) -> np.ndarray:
    k = np.hanning(2 * w + 1)
    k /= k.sum()
    return np.convolve(np.concatenate([a[-w:], a, a[:w]]), k, mode="valid")


def edges_from_outlines(rings: list[np.ndarray], lap_x: np.ndarray, lap_y: np.ndarray, step: float = 4.0):
    """Left/right widths along the driven lap. Returns (cx, cy, w_right, w_left, coverage)."""
    ok = np.isfinite(lap_x) & np.isfinite(lap_y)
    x, y = lap_x[ok], lap_y[ok]
    seg = np.hypot(np.diff(x), np.diff(y))
    s = np.concatenate([[0], np.cumsum(seg)])
    grid = np.arange(0, s[-1], step)
    x, y = np.interp(grid, s, x), np.interp(grid, s, y)
    tx, ty = np.gradient(x), np.gradient(y)
    h = np.hypot(tx, ty) + 1e-12
    nx, ny = -ty / h, tx / h                         # left normal
    a, b = _segments(rings)
    # only test outline segments near the lap (speed)
    from scipy.spatial import cKDTree

    tree = cKDTree(np.column_stack([x, y]))
    near = tree.query((a + b) / 2, distance_upper_bound=MAX_RAY_M + 20)[0] < np.inf
    a, b = a[near], b[near]
    if len(a) == 0:
        return None
    wl = np.array([_ray_hits(np.array([x[i], y[i]]), np.array([nx[i], ny[i]]), a, b) for i in range(len(x))])
    wr = np.array([_ray_hits(np.array([x[i], y[i]]), np.array([-nx[i], -ny[i]]), a, b) for i in range(len(x))])
    good = (wl < MAX_RAY_M) & (wr < MAX_RAY_M) & ((wl + wr) >= MIN_WIDTH_M) & ((wl + wr) <= MAX_WIDTH_M)
    coverage = float(good.mean())
    if good.sum() < 10:
        return None
    idx = np.arange(len(x))
    wl = np.interp(idx, idx[good], wl[good], period=len(x))
    wr = np.interp(idx, idx[good], wr[good], period=len(x))
    wl, wr = _smooth(wl, 3), _smooth(wr, 3)
    # centre of the two edges (the CSV convention), half-widths either side
    lx, ly = x + wl * nx, y + wl * ny
    rx, ry = x - wr * nx, y - wr * ny
    cx, cy = (lx + rx) / 2, (ly + ry) / 2
    half = (wl + wr) / 2
    return cx, cy, half, half, coverage


# ----------------------------------------------------------------------------- entry point
def ensure_track_csv(track_name: str, lat0: float, lon0: float, lap_x, lap_y, fetcher=fetch) -> tuple[Path | None, str]:
    """Create tracks/osm/<TrackName>.csv if possible. Returns (path or None, status text)."""
    out = osm_csv_path(track_name)
    if out.exists():
        return out, "cached"
    if lat0 is None or lon0 is None:
        return None, "no track position in the telemetry"
    try:
        data = fetcher(track_name, lat0, lon0)
    except Exception as e:  # offline, Overpass busy, ...
        return None, f"OpenStreetMap lookup failed ({type(e).__name__}); will retry next run"
    rings = _outlines(data, lat0, lon0)
    if not rings:
        return None, "OpenStreetMap has no track-surface area for this circuit (only areas give track width)"
    res = edges_from_outlines(rings, np.asarray(lap_x, float), np.asarray(lap_y, float))
    if res is None:
        return None, "OpenStreetMap track area doesn't match your driven line"
    cx, cy, wr, wl, cov = res
    if cov < MIN_COVERAGE:
        return None, f"OpenStreetMap track area covers only {cov * 100:.0f}% of the lap"
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as fh:
        fh.write(f"# x_m,y_m,w_tr_right_m,w_tr_left_m  | source: {ATTRIBUTION}; frame: local metres around "
                 f"lat {lat0:.6f}, lon {lon0:.6f}; edge coverage {cov * 100:.0f}%\n")
        for row in zip(cx, cy, wr, wl):
            fh.write(",".join(f"{v:.3f}" for v in row) + "\n")
    return out, f"built from OpenStreetMap ({cov * 100:.0f}% of the lap had both edges)"
