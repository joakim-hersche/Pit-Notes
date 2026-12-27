"""The normal (typical) lap of one driver: what he usually does, from many clean laps instead of his one fastest lap.

The recipe is shared with the iPhone app and with the session page (buildNormal in devtools/src/l_browser.js), so all three show the same
numbers. Change it only in all of them:
  lap time   T = median of the lap times
  clock      for every 2 m piece the median of the time the laps need for it, added up, then scaled so the lap ends at T. The median of the
             running time itself would mix fast starts with slow ends (corner times were wrong by up to 0.22 s).
  channels   median at every point; gear: a shift (0) counts as the gear before it, median, rounded half up (page only)
  corners    time at seg_end_m minus time at seg_start_m on that clock, so corners add up to the lap; lowest speed = lowest v inside the corner
Clean laps only (lap["clean"]), and always from one event: a whole race or session (all stints of a team race), or one stint of it. Different
sessions are never mixed: tires, fuel, weather and traffic differ too much (user's decision, 2026-12-27).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

import bests

VERSION = 1            # raise after changing the recipe: stored results are then calculated again


def _nanmedian(a: np.ndarray) -> np.ndarray:
    """Median over the laps (axis 0), missing values left out; nan where every lap misses it."""
    out = np.full(a.shape[1], np.nan)
    ok = ~np.all(np.isnan(a), axis=0)
    out[ok] = np.nanmedian(a[:, ok], axis=0)
    return out


def _arr(xs, n: int) -> np.ndarray:
    a = np.full(n, np.nan)
    v = np.array([np.nan if x is None else x for x in xs[:n]], float)
    a[:len(v)] = v
    return a


def typical_lap(laps: list[tuple[float, dict]]) -> dict | None:
    """laps = [(lap time, series)] of clean laps on one track -> {time, n, scale, step, t, v}; None with too few laps."""
    laps = [(t, s) for t, s in laps if t and s and s.get("t")]
    if len(laps) < bests.NORMAL_MIN:
        return None
    n = min(len(s["t"]) for _, s in laps)
    total = float(np.median([t for t, _ in laps]))
    piece = np.full((len(laps), n), np.nan)
    for j, (time, s) in enumerate(laps):
        t = _arr(s["t"], n + 1)
        if len(s["t"]) <= n:
            t[n] = time                                    # no point after the last one: the lap time ends the piece
        piece[j] = np.diff(t)
    clock = np.append(0.0, np.cumsum(np.nan_to_num(_nanmedian(piece), nan=0.0)))
    scale = total / clock[n]
    return {"time": total, "n": len(laps), "scale": float(scale), "step": laps[0][1].get("step") or 2.0, "t": clock[:n] * scale,
            "v": _nanmedian(np.array([_arr(s["v"], n) for _, s in laps]))}


def corner_times(lap: dict, corners: list[dict], track_len_m: float) -> list[tuple[float, float | None]]:
    """[(time, lowest speed)] per corner of a typical lap."""
    n = len(lap["t"])
    d = np.append(np.arange(n) * lap["step"], track_len_m)
    t = np.append(lap["t"], lap["time"])
    out = []
    for c in corners:
        a, b = c["seg_start_m"], c["seg_end_m"]
        v = lap["v"][(d[:n] >= a) & (d[:n] < b)]
        v = v[~np.isnan(v)]
        out.append((float(np.interp(b, d, t) - np.interp(a, d, t)), float(v.min()) if len(v) else None))
    return out


def _read_laps(path: Path) -> dict:
    s = path.read_text(encoding="utf-8")
    return json.loads(s[s.index("]=") + 2:].rstrip().rstrip(";"))


def for_driver(out_dir: Path, name: str, slugs: list[str], corners: list[dict]) -> dict | None:
    """{time, n, slugs, corners: [[time, lowest speed]]} of one event (its files = slugs) from sessions/<slug>.laps.js; kept in library/normal.json
    under `name` until a file changes."""
    paths = [Path(out_dir) / "sessions" / f"{s}.laps.js" for s in slugs]
    if not paths or not all(p.exists() for p in paths):    # half of the laps would be a different "normal"
        return None
    key = json.dumps([VERSION, [(p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in paths], [(c["seg_start_m"], c["seg_end_m"]) for c in corners]])
    store = Path(out_dir) / "library" / "normal.json"
    try:
        cache = json.loads(store.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}
    if (cache.get(name) or {}).get("key") != key:
        laps, length = [], None
        for p in paths:
            d = _read_laps(p)
            length = length or d["track_len_m"]
            laps += [(lp["time"], s) for lp, s in zip(d["laps"], d["series"], strict=False) if lp.get("clean")]
        lap = typical_lap(laps)
        res = lap and {"time": lap["time"], "n": lap["n"], "slugs": slugs, "corners": corner_times(lap, corners, length)}
        cache[name] = {"key": key, "res": res}
        bests.atomic_write(store, json.dumps(cache))
    return cache[name]["res"]
