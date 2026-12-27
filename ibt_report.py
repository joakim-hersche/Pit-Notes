#!/usr/bin/env python3
"""ibt_report — turn iRacing .ibt telemetry into interactive HTML lap-comparison reports.

Usage:
    python ibt_report.py                      # uses TELEMETRY_FOLDERS / OUTPUT_DIR set below
    python ibt_report.py <file.ibt | folder> [more ...] [-o reports] [--step 2] [--offline]

Output:
    reports/index.html                one row per session (track, car, type, best lap, ...)
    reports/sessions/<session>.html   track map + driven lines + stacked traces, two-lap compare

Dependencies: numpy, pyyaml (pip install numpy pyyaml; scipy for the ideal line). Plotly.js is
loaded from the CDN; with --offline it is copied once to <out>/lib/plotly.min.js instead
(requires `pip install plotly`).
"""
from __future__ import annotations

import argparse
import hashlib
import os
import html
import json
import math
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ibt_reader import IBT, read_ibt, recording_driver  # noqa: E402
from library import Library, car_class  # noqa: E402
import analysis  # noqa: E402
import channels as channels_mod  # noqa: E402
import chassis  # noqa: E402
import bests  # noqa: E402
import pages  # noqa: E402
import cartrack  # noqa: E402
import features  # noqa: E402
import telfolders  # noqa: E402
if features.has("results"):          # race results recorded live: not in the public release, then no Result column
    import results as RESULTS  # noqa: E402
else:
    RESULTS = None
import corners as corner_mod  # noqa: E402

try:
    import scipy  # noqa: F401,E402  (trackline needs it; without it the ideal line is skipped)
    import trackline  # noqa: E402
except ImportError:  # pragma: no cover
    trackline = None


# ============================================================================= SETTINGS
# Edit these. Running `python ibt_report.py` with no arguments uses them; command-line
# arguments override them.
SCRIPT_DIR = Path(__file__).resolve().parent


TELEMETRY_FOLDERS = telfolders.find() + [
    # Path(r"D:\Sim\Friend telemetry"),     # e.g. a friend's files
]
OUTPUT_DIR = SCRIPT_DIR / "reports"        # HTML reports + lap library
STEP_M = 2.0                               # distance resolution of the traces (m)
OFFLINE = False                            # True = copy plotly.js to <out>/lib/ instead of using the CDN
IDEAL_LINE = True                          # track edges + computed ideal line (needs scipy)
USE_OSM = True                             # tracks not in the bundled database: try OpenStreetMap track areas (needs internet once per track)
OPEN_BROWSER = True                        # open the session list when done
def _my_name() -> str:
    """Your iRacing name from my_name.txt next to this script (written by the coach: first-run step in the workbook, Coach menu -> iRacing name).
    Every build runs in its own process and reads it again here, so a changed name takes effect on the next build."""
    try:
        return (SCRIPT_DIR / "my_name.txt").read_text(encoding="utf-8-sig").strip()
    except OSError:
        return ""


ME_DRIVER = _my_name()                     # your iRacing name (as in the telemetry; my_name.txt, set in the workbook): marked "me" in driver lists
DRIVER_IDS: dict = {}                      # {iRacing account id: name}, learned from the recordings and kept in the library: names the driver of team stints
CLEAN_PCT = 1.05                           # a lap is "clean" (typical pace) if valid and time <= 105 % of the session's best valid lap; out/in laps are already invalid (pit flag).
                                           # Used for focus corners / practice plan and exported per lap as laps[].clean
FUEL_EFFECT_S_PER_L = 0.03                 # lap time gained per litre of fuel burned off (stint fuel correction)
# =============================================================================

PLOTLY_CDN = "https://cdn.plot.ly/plotly-2.35.2.min.js"
G = 9.80665

# Thresholds for the driving-phase breakdown (fractions of pedal travel)
FULL_THROTTLE = 0.98
PEDAL_ON = 0.05
BRAKE_ON = 0.02

# Lap validation
LEN_TOL = 0.05            # driven distance must be within 5 % of the track length
MIN_LAP_S = 10.0          # absolute minimum lap time
MIN_LAP_REL = 0.5         # ... and relative to the median lap of the file
MAX_DT = 0.5              # tick spacing above which the data has a gap
PCT_EPS = 1e-3            # LapDistPct may read slightly above 1.0 right before the line (float32): still a crossing
TIMING_TOL = 0.05         # allowed difference to iRacing's LapLastLapTime
LAPTIME_WAIT_S = 3.0      # how long after the line iRacing may take to update LapLastLapTime (seen: up to 2 s)
MINI_SECTORS = 25         # equal-distance segments for the theoretical best


# ----------------------------------------------------------------------------- helpers
def _num(text, default=None):
    """'4.32 km' -> 4.32 ; '23.89 C' -> 23.89"""
    if text is None:
        return default
    m = re.search(r"-?\d+(\.\d+)?", str(text))
    return float(m.group()) if m else default


def _chan(f: IBT, name: str, default=0.0) -> np.ndarray:
    """A channel as float64. Converted once per file and cached; treat the result as read-only."""
    key = (name, "nan" if isinstance(default, float) and math.isnan(default) else default)
    v = f.cache.get(key)
    if v is None:
        v = np.asarray(f[name], dtype=float) if f.has(name) else np.full(len(f), default, dtype=float)
        f.cache[key] = v
    return v


def _fmt_lap(t: float | None) -> str:
    if t is None or not math.isfinite(t) or t <= 0:
        return "–"
    m, s = divmod(t, 60)
    return f"{int(m)}:{s:06.3f}"


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:90]


def _round(a: np.ndarray, nd: int, nan=0) -> list:
    """Round to a JSON-ready list. Non-finite values become `nan` (0 by default, None -> JSON null)."""
    a = np.round(np.asarray(a, dtype=float), nd)
    bad = ~np.isfinite(a)
    if nan is None:
        out = a.tolist()
        return [None if b else v for v, b in zip(out, bad.tolist())] if bad.any() else out
    a[bad] = nan
    return a.tolist()


def _live(f: IBT, name: str) -> bool:
    """Channel exists and carries a signal (some cars/exports log it as constant 0)."""
    if not f.has(name):
        return False
    v = f.cache.get(("live", name))
    if v is None:
        a = _chan(f, name)
        v = f.cache[("live", name)] = bool(a.size and np.nanmax(a) > 0)
    return v


def _pedals(f: IBT) -> tuple[np.ndarray, np.ndarray]:
    """Raw pedal positions when logged (the filtered Throttle/Brake lag and are altered by ABS/TC)."""
    th = _chan(f, "ThrottleRaw") if _live(f, "ThrottleRaw") else _chan(f, "Throttle")
    br = _chan(f, "BrakeRaw") if _live(f, "BrakeRaw") else _chan(f, "Brake")
    return th, br


# ----------------------------------------------------------------------------- positions
def track_xy(f: IBT) -> tuple[np.ndarray, np.ndarray]:
    """Local East/North coordinates in metres. Uses GPS (Lat/Lon) when present, otherwise
    dead-reckons from Speed + YawNorth (shape is right, absolute drift possible)."""
    lat, lon = _chan(f, "Lat", np.nan), _chan(f, "Lon", np.nan)
    ok = np.isfinite(lat) & np.isfinite(lon) & (np.abs(lat) > 1e-6)
    if ok.sum() > 100:
        # A fixed origin per track (from the session YAML) keeps every file in the same frame,
        # so laps from different sessions, cars and drivers overlay exactly.
        wi = f.session_info.get("WeekendInfo", {}) or {}
        lat0, lon0 = _num(wi.get("TrackLatitude")), _num(wi.get("TrackLongitude"))
        if lat0 is None or lon0 is None or abs(lat0) < 1e-6:
            lat0, lon0 = np.nanmedian(lat[ok]), np.nanmedian(lon[ok])
        r = 6_371_000.0
        x = np.radians(lon - lon0) * r * math.cos(math.radians(lat0))
        y = np.radians(lat - lat0) * r
        x[~ok], y[~ok] = np.nan, np.nan
        return x, y
    v, yaw, t = _chan(f, "Speed"), _chan(f, "YawNorth"), _chan(f, "SessionTime")
    dt = np.clip(np.diff(t, prepend=t[0]), 0, 0.1)
    return np.cumsum(v * np.sin(yaw) * dt), np.cumsum(v * np.cos(yaw) * dt)


# ----------------------------------------------------------------------------- laps
def _crossings(f: IBT) -> dict:
    """Start/finish crossings, robust against jitter at the line.

    A crossing is LapDistPct wrapping from >0.9 to <0.1 between two consecutive ticks that are
    less than 0.5 s apart, in the same session, with the car in the world. A wrap in the other
    direction shortly after a crossing (rolling back over the line) cancels that crossing.
    Returns the tick index of the first tick after each crossing, the interpolated crossing
    times, and a cleaned LapDistPct in which the ticks between a cancelled crossing and the
    final one are pinned to 1.0 (so the lap stays monotonic)."""
    cached = f.cache.get("__cross")
    if cached is not None:
        return cached
    t, pct = _chan(f, "SessionTime"), _chan(f, "LapDistPct")
    n = len(t)
    empty = dict(wrap=np.zeros(0, int), t_cross=np.zeros(0), pct=pct, ghost=np.zeros(n, bool))
    if n < 10:
        f.cache["__cross"] = empty
        return empty
    dt = np.diff(t)
    p0, p1 = pct[:-1], pct[1:]
    ok = (dt > 0) & (dt < MAX_DT)
    if f.has("SessionNum"):
        sn = _chan(f, "SessionNum")
        ok &= sn[:-1] == sn[1:]
    if f.has("PlayerTrackSurface"):
        sf = _chan(f, "PlayerTrackSurface")
        ok &= (sf[:-1] >= 0) & (sf[1:] >= 0)
    top = 1.0 + PCT_EPS              # iRacing logs float32 values a hair over 1 at the line (e.g. 1.0000002)
    fwd = ok & (p0 > 0.9) & (p0 <= top) & (p1 >= 0) & (p1 < 0.1)
    back = ok & (p1 > 0.9) & (p1 <= top) & (p0 >= 0) & (p0 < 0.1)

    stack: list[int] = []
    cancelled: list[int] = []
    for i in np.flatnonzero(fwd | back):
        if fwd[i]:
            stack.append(int(i) + 1)
        elif stack and t[i] - t[stack[-1]] < 5.0:
            cancelled.append(stack.pop())
    wrap = np.array(stack, dtype=int)
    ghost = np.zeros(n, bool)
    for c in cancelled:
        j = np.searchsorted(wrap, c, side="right")
        ghost[c : (wrap[j] if j < len(wrap) else n)] = True
    clean = np.where(ghost, 1.0, pct) if ghost.any() else pct

    if len(wrap):
        q0, q1 = pct[wrap - 1], pct[wrap]
        frac = np.clip((1 - q0) / np.maximum((1 - q0) + q1, 1e-9), 0.0, 1.0)
        t_cross = t[wrap - 1] + frac * (t[wrap] - t[wrap - 1])
    else:
        t_cross = np.zeros(0)
    res = dict(wrap=wrap, t_cross=t_cross, pct=clean, ghost=ghost)
    f.cache["__cross"] = res
    return res


def _clean_pct(f: IBT) -> np.ndarray:
    return _crossings(f)["pct"]


def _integrate_speed(t, spd, a, b, t0, t1) -> float:
    """Distance covered between t0 (just before tick a) and t1 (just after tick b-1)."""
    d = float(np.sum(spd[a : b - 1] * np.diff(t[a:b]))) if b - a > 1 else 0.0
    d += spd[a] * max(t[a] - t0, 0.0) + spd[b - 1] * max(t1 - t[b - 1], 0.0)
    return d


def estimate_length_from_speed(f: IBT) -> float | None:
    """Track length from the distance driven between S/F crossings (used only when neither
    the YAML nor LapDist gives it)."""
    c = _crossings(f)
    w, tc = c["wrap"], c["t_cross"]
    if len(w) < 2 or not f.has("Speed"):
        return None
    t, spd = _chan(f, "SessionTime"), _chan(f, "Speed")
    ds = [_integrate_speed(t, spd, w[k], w[k + 1], tc[k], tc[k + 1]) for k in range(len(w) - 1)]
    return float(np.median(ds)) if ds and np.median(ds) > 100 else None


def _unique_lap_numbers(laps: list[dict]) -> None:
    """Make lap numbers unique and increasing within each session, in place.

    iRacing's Lap channel can restart inside one session: Lone Qualify counts the warm-up lap as 1 and then starts again
    at 1 for the timed run. Laps are keyed by number everywhere (derived channels, channel export, lap lists in the
    workbook), so a repeat made one lap overwrite the other. A lap whose number is not above the previous one in its
    session continues from there; files without a restart keep iRacing's numbers."""
    prev: dict[int, int] = {}
    for lp in laps:
        s = lp["session_num"]
        if s in prev and lp["lap"] <= prev[s]:
            lp["lap"] = prev[s] + 1
        prev[s] = lp["lap"]


def find_laps(f: IBT, track_len: float, sector_pcts: list[float]) -> list[dict]:
    t = _chan(f, "SessionTime")
    n = len(t)
    cr = _crossings(f)
    wrap, t_cross, pct = cr["wrap"], cr["t_cross"], cr["pct"]
    if len(wrap) < 2:
        return []

    pit = _chan(f, "OnPitRoad") > 0.5
    surf = _chan(f, "PlayerTrackSurface", 3)
    inc = _chan(f, "PlayerCarMyIncidentCount")
    sess = _chan(f, "SessionNum").astype(int)
    lapno = _chan(f, "Lap").astype(int)
    thr, brk = _pedals(f)
    has_speed = f.has("Speed")
    spd = _chan(f, "Speed")
    gear = _chan(f, "Gear")
    fuel = _chan(f, "FuelLevel", np.nan)
    air = _chan(f, "AirTemp", np.nan)
    trk = _chan(f, "TrackTempCrew", np.nan)
    has_surface = f.has("PlayerTrackSurface")
    has_abs = f.has("BrakeABSactive")
    abs_on = (_chan(f, "BrakeABScutPct") > 0) if _live(f, "BrakeABScutPct") else (_chan(f, "BrakeABSactive") > 0.5)
    last_lap = _chan(f, "LapLastLapTime", -1.0) if f.has("LapLastLapTime") else None
    dt_all = np.diff(t)
    L = track_len

    def mean_or_none(a):
        a = a[np.isfinite(a)]
        return float(a.mean()) if a.size else None

    laps = []
    for k in range(len(wrap) - 1):
        a, b = int(wrap[k]), int(wrap[k + 1])  # ticks a..b-1 belong to this lap
        lap_time = float(t_cross[k + 1] - t_cross[k])
        seg_t, seg_p = t[a:b], pct[a:b]
        flags = []
        if np.any(np.abs(dt_all[a : b - 1]) > MAX_DT):
            flags.append("data gap")
        dp = np.diff(seg_p)
        jump_back = np.any(dp < -0.02)
        jump_fwd = False
        if has_speed and len(dp):
            sp = spd[a : b - 1]
            sp = np.maximum(sp, spd[a + 1 : b])
            jump_fwd = bool(np.any(dp * L > 3.0 * sp * np.maximum(dt_all[a : b - 1], 0) + 5.0))
        if jump_back or jump_fwd:
            flags.append("reset/tow")
        if pit[a - 1 : b + 1].any():
            flags.append("pit")
        if has_surface and np.any(surf[a:b] == 0):
            flags.append("off-track")
        d_inc = int(inc[b - 1] - inc[a - 1]) if b - 1 < n else 0
        if d_inc > 0:
            flags.append(f"incident +{d_inc}x")
        if len(set(sess[a:b])) > 1:
            flags.append("session change")

        dist_ok = True
        if has_speed:
            dist = _integrate_speed(t, spd, a, b, t_cross[k], t_cross[k + 1])
            dist_ok = abs(dist - L) <= LEN_TOL * L
        base_ok = dist_ok and not any(fl in flags for fl in ("data gap", "reset/tow", "session change"))

        # iRacing's own time for the lap: it updates 4 to 120+ ticks after the crossing, so wait for the value to change
        # (comparing at a fixed tick took the previous lap's time and flagged good laps, PBs included)
        if last_lap is not None and b < n:
            nxt = int(wrap[k + 2]) if k + 2 < len(wrap) else n
            before = last_lap[b - 1]
            lim = min(nxt, n, b + int(LAPTIME_WAIT_S * float(getattr(f, "tick_rate", 60) or 60)))
            upd = np.flatnonzero(np.abs(last_lap[b:lim] - before) > 1e-3)
            if len(upd):
                own = last_lap[b + int(upd[0])]
                if own > 0 and abs(own - lap_time) > TIMING_TOL:
                    flags.append("timing mismatch")

        # time in each driving phase (time-weighted, from raw ticks); the classes are exclusive
        dt = np.clip(np.diff(np.append(seg_t, t_cross[k + 1])), 0, 0.1)
        T = max(dt.sum(), 1e-9)
        th, br = thr[a:b], brk[a:b]
        braking = br >= BRAKE_ON
        on = th >= PEDAL_ON
        phases = {
            "full": float(dt[~braking & (th >= FULL_THROTTLE)].sum() / T * 100),
            "partial": float(dt[~braking & on & (th < FULL_THROTTLE)].sum() / T * 100),
            "coast": float(dt[~braking & ~on].sum() / T * 100),
            "brake": float(dt[braking & ~on].sum() / T * 100),
            "overlap": float(dt[braking & on].sum() / T * 100),
        }
        if has_abs:
            t_brake = dt[braking].sum()
            abs_pct = float(dt[braking & abs_on[a:b]].sum() / t_brake * 100) if t_brake > 0 else 0.0
        else:
            abs_pct = None

        # elapsed time vs distance, used for sector splits
        d_lap = np.maximum.accumulate(np.concatenate([[0.0], seg_p * L, [L]]))
        t_lap = np.concatenate([[0.0], seg_t - t_cross[k], [lap_time]])
        bounds = [0.0] + [np.interp(sp * L, d_lap, t_lap) for sp in sector_pcts if sp > 0] + [lap_time]
        sectors = [float(bounds[i + 1] - bounds[i]) for i in range(len(bounds) - 1)]

        g = gear[a:b]
        laps.append(
            dict(
                start=a, end=b, t0=float(t_cross[k]),
                session_num=int(sess[a]), lap=int(lapno[a]), time=lap_time,
                sectors=sectors, flags=flags, complete=bool(base_ok), base_ok=bool(base_ok),
                phases=phases,
                top_speed=float(spd[a:b].max() * 3.6),
                min_speed=float(spd[a:b].min() * 3.6),
                shifts=int(np.count_nonzero(np.diff(g) != 0)),
                abs_pct=abs_pct,
                fuel_used=float(fuel[a] - fuel[b - 1]) if np.isfinite(fuel[a]) and np.isfinite(fuel[b - 1]) else None,
                track_c=mean_or_none(trk[a:b]), air_c=mean_or_none(air[a:b]),
            )
        )

    _unique_lap_numbers(laps)

    # Plausibility against the file's own laps (needs the median of the sane ones)
    sane = [lp["time"] for lp in laps if lp["base_ok"] and lp["time"] > MIN_LAP_S]
    med = float(np.median(sane)) if sane else None
    for lp in laps:
        if not lp["base_ok"]:
            if "implausible distance" not in lp["flags"] and not any(
                    fl in lp["flags"] for fl in ("data gap", "reset/tow", "session change")):
                lp["flags"].append("implausible distance")
            lp["complete"] = False
        elif lp["time"] <= MIN_LAP_S or (med is not None and lp["time"] <= MIN_LAP_REL * med):
            lp["flags"].append("implausible time")
            lp["complete"] = False
        del lp["base_ok"]
        lp["valid"] = lap_valid(lp)
    return laps


def resample_lap(f: IBT, lap: dict, track_len: float, step: float, x: np.ndarray, y: np.ndarray) -> dict:
    """Put one lap on a fixed distance grid so laps can be compared point by point."""
    a, b = lap["start"], lap["end"]
    t = _chan(f, "SessionTime")[a:b]
    pct = _clean_pct(f)[a:b]
    d = np.maximum.accumulate(np.concatenate([[0.0], pct * track_len, [track_len]]))
    grid = np.arange(0.0, track_len, step)
    th, br = _pedals(f)

    def ch(name, scale=1.0, default=0.0, arr=None):
        v = (arr if arr is not None else _chan(f, name, default))[a:b] * scale
        v = np.concatenate([[v[0]], v, [v[-1]]])
        return np.interp(grid, d, v)

    def step_ch(name):  # piecewise-constant channels (gear)
        v = _chan(f, name)[a:b]
        idx = np.clip(np.searchsorted(d[1:-1], grid, side="right") - 1, 0, len(v) - 1)
        return v[idx]

    t_el = np.interp(grid, d, np.concatenate([[0.0], t - lap["t0"], [lap["time"]]]))
    xs = np.concatenate([[x[a]], x[a:b], [x[b - 1]]])
    ys = np.concatenate([[y[a]], y[a:b], [y[b - 1]]])
    ser = {
        "step": step,
        "track_len_m": track_len,
        "t": _round(t_el, 3),
        "v": _round(ch("Speed", 3.6), 1),
        "thr": _round(ch(None, 100, arr=th), 1),
        "brk": _round(ch(None, 100, arr=br), 1),
        "str": _round(ch("SteeringWheelAngle", 180 / math.pi), 1),
        "gear": _round(step_ch("Gear"), 0),
        "rpm": _round(ch("RPM"), 0),
        "latg": _round(ch("LatAccel", 1 / G), 3),
        "longg": _round(ch("LongAccel", 1 / G), 3),
        "abs": _round(ch("BrakeABSactive"), 1),
        "x": _round(np.interp(grid, d, xs), 2, nan=None),   # GPS dropouts -> null, never a fake 0
        "y": _round(np.interp(grid, d, ys), 2, nan=None),
    }
    if _live(f, "SteeringWheelAngleMax"):
        mx = _chan(f, "SteeringWheelAngleMax")[a:b]
        mx = mx[np.isfinite(mx) & (mx > 0)]
        if mx.size:  # lock-to-lock range, radians: steering as a share of full lock
            ser["strpct"] = _round(ch("SteeringWheelAngle") / float(np.median(mx)) * 100, 1)
    return ser


def lap_valid(lp: dict) -> bool:
    """Complete and without any flag. A lap whose time disagrees with iRacing's ("timing mismatch") does not count either: which time is right is
    unknown (user's decision, 2026-12-27; same rule in the iPhone app). It stays in the lap list with its flag."""
    return bool(lp.get("complete", True) and not lp.get("flags"))


def score_laps(laps: list[dict], has_sectors: bool) -> dict:
    """Set laps[].clean from laps[].valid (shared "typical pace" definition, see CLEAN_PCT); returns the session's numbers made from the valid laps."""
    ok = [lp for lp in laps if lp["valid"]]
    best = min((lp["time"] for lp in ok), default=None)
    for lp in laps:
        lp["clean"] = bool(lp["valid"] and lp["time"] <= CLEAN_PCT * best)
    return {"laps_valid": len(ok), "best": best, "best_sectors": [min(col) for col in zip(*(lp["sectors"] for lp in ok))] if ok and has_sectors else None}


def rescore_shared(s: dict) -> None:
    """A teammate's file keeps the marks of the app version that made it: apply today's rule for valid and clean laps."""
    m, laps = s["meta"], s["laps"]
    if all(lp["valid"] == lap_valid(lp) for lp in laps):
        return
    for lp in laps:
        lp["valid"] = lap_valid(lp)
    m.update(score_laps(laps, bool(m.get("sectors"))))
    m["theoretical"] = mini_sector_best(laps, s["series"], m["track_len_m"])
    st = m.get("stint")
    if st:
        fuel = {r["lap"]: r.get("fuel_start_l") for r in st["laps"]}
        m["stint"] = analysis.stint(laps, [fuel.get(lp["lap"]) for lp in laps], st.get("tank_l"), st["fuel_effect_s_per_l"])


def mini_sector_best(laps: list[dict], series: list[dict], track_len: float, n: int = MINI_SECTORS):
    """Theoretical best: best time in each of n equal-distance segments, from valid laps."""
    rows = []
    for lp, ser in zip(laps, series):
        if not lp["valid"]:
            continue
        grid = np.arange(len(ser["t"])) * ser["step"]
        edges = np.linspace(0.0, track_len, n + 1)[1:-1]
        cum = np.concatenate([[0.0], np.interp(edges, grid, ser["t"]), [lp["time"]]])
        rows.append(np.diff(cum))
    if not rows:
        return None
    best = np.min(np.vstack(rows), axis=0)
    return float(best.sum())


# ----------------------------------------------------------------------------- sessions
def _name_parts(path: Path) -> tuple[str, str]:
    """'bmwm4gt3_spielberg gp 2026-11-20 19-02-11.ibt' -> ('bmwm4gt3', 'spielberg gp')"""
    stem = re.sub(r"\s*\d{4}-\d{2}-\d{2}[ _]\d{2}-\d{2}-\d{2}\s*$", "", path.stem)
    car, _, trk = stem.partition("_")
    return (car, trk) if trk else ("", stem)


def _setup_tree(cs) -> dict:
    """CarSetup from the session YAML as plain JSON-able dicts, without the UpdateCount counters."""
    def clean(o):
        if isinstance(o, dict):
            return {str(k): clean(v) for k, v in o.items() if k != "UpdateCount"}
        if isinstance(o, (list, tuple)):
            return [clean(v) for v in o]
        return o if isinstance(o, (str, int, float, bool)) or o is None else str(o)
    return clean(cs) if isinstance(cs, dict) else {}


def session_meta(f: IBT, session_num: int) -> dict:
    si = f.session_info
    wi = si.get("WeekendInfo", {}) or {}
    di = si.get("DriverInfo", {}) or {}
    sessions = (si.get("SessionInfo", {}) or {}).get("Sessions", []) or []
    stype = next((s.get("SessionType") for s in sessions if s.get("SessionNum") == session_num), None)
    me = next((d for d in di.get("Drivers", []) or [] if d.get("CarIdx") == di.get("DriverCarIdx")), {})

    when = utc = None
    if f.session_start_unix > 10**9:
        utc = datetime.fromtimestamp(f.session_start_unix, tz=timezone.utc)
        when = utc.astimezone()
    else:  # fall back to the file name: "car_track 2024-06-28 21-13-04.ibt"
        m = re.search(r"(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})-(\d{2})", f.path.name)
        if m:
            when = utc = datetime.strptime(f"{m.group(1)} {m.group(2)}:{m.group(3)}:{m.group(4)}", "%Y-%m-%d %H:%M:%S")

    driver, listed = recording_driver(si, DRIVER_IDS, ME_DRIVER)
    if listed and driver and di.get("DriverUserID"):
        DRIVER_IDS[str(di["DriverUserID"])] = driver

    name_car, name_track = _name_parts(f.path)
    track = wi.get("TrackDisplayName") or wi.get("TrackName") or name_track or "Unknown track"
    track_id = wi.get("TrackID")
    if track_id is None:  # no WeekendInfo: never let different tracks share one id
        track_id = "n-" + (_slug(wi.get("TrackName") or track) or "unknown")
    car = me.get("CarScreenName") or name_car or "Unknown car"

    air = _chan(f, "AirTemp", np.nan)
    trk = _chan(f, "TrackTempCrew", np.nan)
    return {
        "file": f.path.name,
        "track": track,
        "track_config": wi.get("TrackConfigName") or "",
        "track_id": track_id,
        "track_name": wi.get("TrackName") or "",
        "session_id": wi.get("SessionID") or None,
        "subsession_id": wi.get("SubSessionID") or None,   # matches the race results the live coach records (results.py)
        "track_len_km": _num(wi.get("TrackLength")),
        "country": wi.get("TrackCountry") or "",
        "car": car,
        "car_class": car_class(me.get("CarClassShortName"), car),
        "driver": driver,
        "driver_uid": di.get("DriverUserID") or None,
        "team": team_best(f, session_num) if wi.get("TeamRacing") else None,
        "session_type": stype or f"Session {session_num}",
        "event_type": wi.get("EventType") or "",
        "date": when.strftime("%Y-%m-%d %H:%M") if when else "",
        "start_utc": utc.strftime("%Y%m%d-%H%M%S") if utc else "",
        "sort_key": when.isoformat() if when else f.path.name,
        "setup": _setup_tree(si.get("CarSetup")),
        "setup_name": di.get("DriverSetupName") or "",
        "air_c": float(np.nanmean(air)) if np.isfinite(air).any() else None,
        "track_c": float(np.nanmean(trk)) if np.isfinite(trk).any() else None,
        "sectors": [s.get("SectorStartPct", 0) for s in (si.get("SplitTimeInfo", {}) or {}).get("Sectors", []) or []],
        "shift_rpm": _num(di.get("DriverCarSLShiftRPM")),
        "shift_blink_rpm": _num(di.get("DriverCarSLBlinkRPM")),
        "redline_rpm": _num(di.get("DriverCarRedLine")),
    }


def team_best(f: IBT, session_num: int) -> dict | None:
    """Team races: the car's fastest lap (any driver) by the end of this stint, as iRacing shows it: {"name", "best", "lap"}.
    The teammate's own laps are never in this PC's telemetry."""
    di = f.session_info.get("DriverInfo", {}) or {}
    car = next((d for d in di.get("Drivers", []) or [] if d.get("CarIdx") == di.get("DriverCarIdx")), {})
    if not (f.has("LapBestLapTime") and f.has("LapBestLap") and f.has("SessionNum")):
        return None
    t = _chan(f, "LapBestLapTime")
    k = np.flatnonzero((_chan(f, "SessionNum") == session_num) & np.isfinite(t) & (t > 0))
    if not k.size:
        return None
    return {"name": car.get("TeamName") or "", "best": round(float(t[k[-1]]), 3), "lap": int(_chan(f, "LapBestLap")[k[-1]])}


def field_info(f: IBT, session_num: int) -> dict | None:
    """The field of an online session from the file's session info: drivers, strength of field (mean iRating) and the
    qualifying classification (every car's best time), for the car + track page.  The race result itself is never in
    the .ibt (iRacing closes the file before it exists); the live coach records it (results.py).  None offline / alone."""
    si = f.session_info
    di = si.get("DriverInfo", {}) or {}
    me = di.get("DriverCarIdx")
    drivers = [d for d in di.get("Drivers", []) or [] if not d.get("CarIsPaceCar") and not d.get("IsSpectator")]
    if len(drivers) < 2:
        return None
    ir = [d.get("IRating") for d in drivers if (d.get("IRating") or 0) > 0]
    out = {"n": len(drivers), "sof": round(sum(ir) / len(ir)) if ir else None,
           "my_irating": next((d.get("IRating") for d in drivers if d.get("CarIdx") == me and recording_driver(si)[1]), None)}
    sessions = (si.get("SessionInfo", {}) or {}).get("Sessions", []) or []
    for s in sessions:   # the qualifying session before this one (lone qualify or open qualify)
        if "qualif" not in str(s.get("SessionType", "")).lower() or s.get("SessionNum", 0) >= session_num:
            continue
        times = {r.get("CarIdx"): r.get("FastestTime") for r in s.get("ResultsPositions") or [] if (r.get("FastestTime") or 0) > 0}
        if len(times) < 2:
            continue
        ranked = sorted(times.values())
        mine = times.get(me)
        out["quali"] = {"n": len(ranked), "pole": ranked[0], "median": ranked[len(ranked) // 2] if len(ranked) % 2 else (ranked[len(ranked) // 2 - 1] + ranked[len(ranked) // 2]) / 2,
                        "team": bool((si.get("WeekendInfo", {}) or {}).get("TeamRacing")),   # the car's lap: maybe the teammate's
                        "mine": mine, "pos": (sorted(times.values()).index(mine) + 1) if mine else None}
    for s in sessions:   # rarely present: a finished race in the same file (e.g. when you stayed in the car)
        if s.get("SessionNum") == session_num and s.get("ResultsPositions"):
            r = next((r for r in s["ResultsPositions"] if r.get("CarIdx") == me), None)
            if r and s.get("ResultsOfficial"):
                out["finish"] = {"pos": r.get("Position"), "n": len(s["ResultsPositions"]), "incidents": r.get("Incidents")}
    return out


def attempt_info(path: Path) -> dict | None:
    """A file without one complete lap (a long track, a crash, a tow): what was driven, so the car + track tab can still
    show the track ('no complete lap yet', the part you drove drawn in).  None if the car never moved."""
    f = read_ibt(path)
    m = session_meta(f, int(np.median(_chan(f, "SessionNum"))) if f.has("SessionNum") else 0)
    v = _chan(f, "Speed")
    moving = v > 2.0
    if moving.sum() < 60:
        return None
    prog = _chan(f, "Lap").astype(float) + _chan(f, "LapDistPct")
    span = float(np.nanmax(prog[moving]) - np.nanmin(prog[moving]))
    x, y = track_xy(f)
    idx = np.flatnonzero(moving & np.isfinite(x))
    step = max(1, len(idx) // 600)
    yl = _num((f.session_info.get("WeekendInfo", {}) or {}).get("TrackLength"))
    return {k: m.get(k) for k in ("track", "track_config", "track_id", "track_name", "car", "driver", "date", "sort_key", "session_type")} | {
        "file": path.name, "lap_frac": round(span, 3), "km": round(span * yl, 1) if yl else None,
        "drive_s": round(float(moving.sum()) / max(1.0, float(getattr(f, "tick_rate", 60) or 60))),
        "path": [[round(float(x[i]), 1), round(float(y[i]), 1)] for i in idx[::step]]}


def session_slug(meta: dict, path: Path, session_num: int) -> str:
    """Unique, stable, time-zone independent: descriptive part (truncated) + SessionNum + hash of the file name."""
    h = hashlib.sha1(path.name.encode("utf-8", "replace")).hexdigest()[:6]
    desc = _slug(f"{meta['start_utc']} {meta['track']} {meta['track_config']} {meta['car']} {meta['session_type']}")[:70].strip("-")
    return f"{desc}-s{session_num}-{h}"


def track_length(f: IBT, laps_hint_m: float | None) -> float:
    """Prefer the car's own LapDist at S/F (exact spline length); fall back to the YAML value,
    then to the distance actually driven."""
    if f.has("LapDist") and f.has("LapDistPct"):
        d, p = _chan(f, "LapDist"), _chan(f, "LapDistPct")
        m = (p > 0.2) & (p < 0.98) & (d > 100)
        if m.sum() > 500:
            est = np.median(d[m] / p[m])
            if laps_hint_m is None or abs(est - laps_hint_m) / laps_hint_m < 0.05:
                return float(est)
    if laps_hint_m:
        return float(laps_hint_m)
    return estimate_length_from_speed(f) or 4000.0


def ideal_line_for(meta: dict, f: IBT, laps: list[dict], x: np.ndarray, y: np.ndarray) -> dict:
    if trackline is None:
        return {"status": "Ideal line needs scipy (pip install scipy)."}
    good = sorted((lp for lp in laps if lp["valid"]), key=lambda lp: lp["time"])[:5]
    if not good:
        good = [min(laps, key=lambda lp: lp["time"])]
    # all of the best laps' GPS points: a denser, less noisy target for the track alignment
    px = np.concatenate([x[lp["start"] : lp["end"]] for lp in good])
    py = np.concatenate([y[lp["start"] : lp["end"]] for lp in good])
    ok = np.isfinite(px) & np.isfinite(py)
    if ok.sum() < 50:
        return {"status": "Ideal line skipped: no GPS data."}
    try:
        res = trackline.build_track(meta["track_name"], meta["track"], meta["track_len_m"], px[ok], py[ok], None)
        import osmtracks

        if res.get("status") != "ok" and USE_OSM and not osmtracks.osm_csv_path(meta["track_name"] or meta["track"]).exists():
            # no fitting bundled data (unknown track or a different layout): try OpenStreetMap
            wi = f.session_info.get("WeekendInfo", {}) or {}
            lat0, lon0 = _num(wi.get("TrackLatitude")), _num(wi.get("TrackLongitude"))
            b = good[0]
            path, why = osmtracks.ensure_track_csv(meta["track_name"] or meta["track"], lat0, lon0, x[b["start"]:b["end"]], y[b["start"]:b["end"]])
            if path is None:
                res = {"status": f"No track-edge data: not in the bundled database, and {why}."}
            else:
                res = trackline.build_track(meta["track_name"], meta["track"], meta["track_len_m"], px[ok], py[ok], None)
        return res
    except Exception as e:  # never let the optional map layer break a report
        return {"status": f"Ideal line failed: {e}"}


def process_file(path: Path, step: float, ideal: bool = True) -> list[dict]:
    path = Path(path)
    f = read_ibt(path)
    yaml_len = _num((f.session_info.get("WeekendInfo", {}) or {}).get("TrackLength"))
    L = track_length(f, yaml_len * 1000 if yaml_len else None)
    meta0 = session_meta(f, 0)
    laps = find_laps(f, L, meta0["sectors"])
    if not laps:
        return []
    x, y = track_xy(f)
    out = []
    for snum in sorted({lp["session_num"] for lp in laps}):
        s_laps = [lp for lp in laps if lp["session_num"] == snum and lp["complete"]]
        if not s_laps:
            continue
        meta = session_meta(f, snum)
        meta["track_len_m"] = L
        meta.update(score_laps(s_laps, bool(meta["sectors"])), laps_total=len(s_laps), best_any=min(lp["time"] for lp in s_laps), theoretical=None)
        track = ideal_line_for(meta, f, s_laps, x, y) if ideal else {"status": "Ideal line disabled (--no-ideal)."}
        series = [resample_lap(f, lp, L, step, x, y) for lp in s_laps]
        thr_all, brk_all = _pedals(f)
        pct_all = _clean_pct(f)
        for lp, ser in zip(s_laps, series):
            try:
                ser.update(chassis.lap_extras(f, lp["start"], lp["end"], pct_all, L, thr_all, brk_all, meta["car"]))
            except Exception as e:  # optional channels must never break a report
                print(f"  ! tyre/chassis channels skipped for lap {lp['lap']}: {e}", file=sys.stderr)
        grid_main = np.arange(0.0, L, step)
        derived_by_lap = {}
        for lp, ser in zip(s_laps, series):
            try:
                a_, b_ = lp["start"], lp["end"]
                d_ = chassis.lap_distance(pct_all[a_:b_], L)
                dv = channels_mod.derived_ticks(f, a_, b_)
                derived_by_lap[lp["lap"]] = dv
                ser.update(channels_mod.series_extras(dv, d_, grid_main))
                lp.update(channels_mod.lap_summary(f, lp, d_, dv))
            except Exception as e:
                print(f"  ! derived channels skipped for lap {lp['lap']}: {e}", file=sys.stderr)
            try:
                a_, b_ = lp["start"], lp["end"]
                d_ = chassis.lap_distance(pct_all[a_:b_], L)
                sh, summ = analysis.lap_shifts(_chan(f, "Gear")[a_:b_], _chan(f, "RPM")[a_:b_], thr_all[a_:b_] * 100, d_,
                                               meta["shift_rpm"], meta["redline_rpm"], meta["shift_blink_rpm"])
                ser["shifts"], lp["shift_summary"] = sh, summ
            except Exception as e:
                print(f"  ! shift analysis skipped for lap {lp['lap']}: {e}", file=sys.stderr)
            try:
                a_, b_ = lp["start"], lp["end"]
                d_ = chassis.lap_distance(pct_all[a_:b_], L)
                dv = derived_by_lap.get(lp["lap"], {})
                ser["moments"] = analysis.lap_moments(
                    _chan(f, "SessionTime")[a_:b_] - lp["t0"], d_, _chan(f, "Speed")[a_:b_],
                    dv["DerivedBodySlip"][0] if "DerivedBodySlip" in dv else None,
                    _chan(f, "YawRate")[a_:b_] if _live(f, "YawRate") else None,
                    _chan(f, "LatAccel")[a_:b_] if f.has("LatAccel") else None,
                    _chan(f, "PlayerTrackSurface")[a_:b_] if f.has("PlayerTrackSurface") else None,
                    _chan(f, "PlayerCarMyIncidentCount")[max(a_ - 1, 0):b_] if f.has("PlayerCarMyIncidentCount") else None,
                    rate=float(getattr(f, "tick_rate", 60) or 60))
                lp["moments_count"] = len(ser["moments"])
            except Exception as e:
                print(f"  ! moment detection skipped for lap {lp['lap']}: {e}", file=sys.stderr)
        try:   # acceleration vs speed per gear: pooled per car into the measured upshift optimum (technique_js)
            meta["shift_curve"] = analysis.shift_curve(series)
        except Exception as e:
            print(f"  ! shift curve skipped: {e}", file=sys.stderr)
        try:
            di_ = f.session_info.get("DriverInfo", {}) or {}
            tank = (_num(di_.get("DriverCarFuelMaxLtr")) or 0) * (_num(di_.get("DriverCarMaxFuelPct"), 1.0) or 1.0) or None
            fuel_all = _chan(f, "FuelLevel", np.nan)
            fs = [float(fuel_all[lp["start"]]) if np.isfinite(fuel_all[lp["start"]]) else None for lp in s_laps]
            meta["stint"] = analysis.stint(s_laps, fs, tank, FUEL_EFFECT_S_PER_L)
            analysis.add_fuel_start(s_laps, meta["stint"])
        except Exception as e:
            print(f"  ! stint data skipped: {e}", file=sys.stderr)
        meta["conditions"] = channels_mod.conditions(f, s_laps)
        try:
            meta["field"] = field_info(f, snum)
        except Exception as e:
            meta["field"], _ = None, print(f"  ! field info skipped: {e}", file=sys.stderr)
        try:
            race = channels_mod.race_data(f, snum, (min(lp["start"] for lp in s_laps), max(lp["end"] for lp in s_laps)))
        except Exception as e:
            race, _ = None, print(f"  ! race data skipped: {e}", file=sys.stderr)
        if race:
            meta["race"] = race
        try:
            ch_file = channels_mod.build_channels(f, s_laps, L, pct_all, derived_by_lap)
        except Exception as e:
            ch_file, _ = None, print(f"  ! channel export skipped: {e}", file=sys.stderr)
        meta["tyre_mode"] = chassis.tyre_mode(f, s_laps)
        meta["tyre_src"] = chassis.temp_source(f) if meta["tyre_mode"] != "none" else None
        if meta["tyre_mode"] == "pit":
            meta["tyre_stints"] = chassis.tyre_stints(f, s_laps, snum)
        meta["theoretical"] = mini_sector_best(s_laps, series, L)
        if track.get("status") == "ok":
            ix, iy = track.pop("_ideal_xy")
            for ser in series:
                off = trackline.signed_offset(np.asarray(ser["x"], dtype=float), np.asarray(ser["y"], dtype=float), ix, iy)
                ser["ioff"] = _round(off, 2)
        # identify this stint for the live coach's goal log: SessionUniqueID + session number + SessionTime range
        meta["session_num"] = snum
        meta["st_range"] = [round(min(lp["t0"] for lp in s_laps) - 5, 1), round(max(lp["t0"] + lp["time"] for lp in s_laps) + 5, 1)]
        if f.has("SessionUniqueID"):
            su = _chan(f, "SessionUniqueID")[s_laps[0]["start"]:s_laps[-1]["end"]]
            meta["session_unique_id"] = int(np.median(su)) if su.size else None
        meta["start_epoch"] = f.session_start_unix if f.session_start_unix > 10**9 else None
        for lp in s_laps:
            for k in ("start", "end", "t0", "session_num"):
                lp.pop(k)
        slug = session_slug(meta, path, snum)
        out.append({"meta": meta, "laps": s_laps, "series": series, "step": step, "slug": slug, "track": track, "_channels": ch_file})
    return out


# ----------------------------------------------------------------------------- HTML
def _json_for_html(obj) -> str:
    """JSON that is safe inside <script>: '<' is escaped so '</script>' and '<!--' cannot occur."""
    return json.dumps(obj, separators=(",", ":")).replace("<", "\\u003c")


def _plotly_tag(offline: bool, out_dir: Path | None = None) -> str:
    if offline and out_dir is not None:
        try:
            import plotly  # type: ignore

            src = Path(plotly.__file__).parent / "package_data" / "plotly.min.js"
            dst = out_dir / "lib" / "plotly.min.js"
            if not dst.exists() or dst.stat().st_size != src.stat().st_size:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
            return '<script src="../lib/plotly.min.js"></script>'
        except Exception:  # pragma: no cover
            print("  ! --offline needs `pip install plotly`; falling back to CDN", file=sys.stderr)
    return f'<script src="{PLOTLY_CDN}"></script>'


def write_channels_js(ch: dict | None, path: Path, key: str) -> int:
    """window.__CH[key] = {meta, constant, step, laps}; returns the file size (0 if there is no channel data)."""
    if not ch:
        path.unlink(missing_ok=True)
        return 0
    body = {k: v for k, v in ch.items() if k != "est_bytes"}
    path.write_text("window.__CH=window.__CH||{};window.__CH[" + json.dumps(key) + "]=" + _json_for_html(body) + ";", encoding="utf-8")
    return path.stat().st_size


def write_laps_js(sess: dict, path: Path) -> int:
    """sessions/<slug>.laps.js: window.__LAPS[slug] = every lap of the session (lap fields + the same series objects as the
    page's D.series, plus the session's optimal lap) so that ANY lap can be loaded as You / Ref on another page of the track."""
    m = sess["meta"]
    body = {"slug": sess["slug"], "driver": m["driver"], "car": m["car"], "car_class": m["car_class"], "session_type": m["session_type"],
            "date": m["date"], "step": sess["step"], "track_len_m": m["track_len_m"], "laps": sess["laps"], "series": sess["series"],
            "optimal": sess.get("optimal")}
    path.write_text("window.__LAPS=window.__LAPS||{};window.__LAPS[" + json.dumps(sess["slug"]) + "]=" + _json_for_html(body) + ";", encoding="utf-8")
    return path.stat().st_size


def write_session_html(sess: dict, out_dir: Path, offline: bool) -> Path:
    tpl = (Path(__file__).resolve().parent / "session_template.html").read_text(encoding="utf-8")
    m = sess["meta"]
    title = f"{m['track']} · {m['car']} · {m['session_type']} · {m['date']}"
    page = (
        tpl.replace("__TITLE__", html.escape(title))
        .replace("__PLOTLY__", _plotly_tag(offline, out_dir))
        .replace("__REFS__", f'<script src="../refs/track-{_slug(str(m.get("track_id")))}.js"></script>'
                             f'<script src="../refs/tech-{_slug(str(m.get("track_id")))}.js"></script>')
        .replace("__DATA__", _json_for_html(dict(sess, me=ME_DRIVER)))
    )
    p = out_dir / "sessions" / f"{sess['slug']}.html"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(page, encoding="utf-8")
    return p


from style import CSS as _CSS, SWITCH_JS, coach_loader, fmt_date, tabs  # noqa: E402
import contextlib

INDEX_TEMPLATE = """<!doctype html><html lang=en><head><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1"><title>Pit Notes · Sessions</title><style>""" + _CSS + """
.fbar{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;margin:8px 0}
.fbar+.fbar{margin-bottom:14px}
.fbar label{display:flex;align-items:center;gap:8px;color:var(--mut);font-size:var(--fl);white-space:nowrap}
.fbar select{max-width:260px}.fbar #q{flex:0 1 340px;margin:0}
.fbar button{background:none;color:var(--mut);border:0;padding:5px 0;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.08em;cursor:pointer}
.fbar button:hover{color:var(--fg)}
.fbar .cnt{margin-left:auto;color:var(--mut);font-size:var(--fl);white-space:nowrap}
th[data-k]{cursor:pointer;user-select:none}th[data-k]:hover{color:var(--fg)}th[data-k].asc::after{content:" ▲";font-size:9px}th[data-k].desc::after{content:" ▼";font-size:9px}
tr.day td{padding:22px 0 6px;border-bottom:1px solid var(--line2);font:600 calc(var(--fs) + 1px) var(--lab);letter-spacing:.1em;text-transform:uppercase;color:var(--fg)}
tr.day td span{color:var(--mut);letter-spacing:.04em;text-transform:none;font-weight:400;margin-left:6px}
tr.day:hover td{background:none}
#t:not(.grp) .dp{display:inline}.grp .dp{display:none}
tr.gn td{border-bottom-color:transparent}
tr.cont td{padding-top:0;padding-bottom:7px;color:var(--mut);font-size:var(--fl)}
tr.cont .chip{color:var(--mut)}tr.cont td.lk a,tr.cont td:nth-child(2),tr.cont td:nth-child(3),tr.cont:not(.mix) td:nth-child(4),tr.cont td.res{visibility:hidden}
tr.cont.mix td:nth-child(4){color:var(--fg)}
td:first-child a{text-decoration:none}
td.res{font-family:var(--num);font-weight:600}
.pbw{color:var(--best);font:600 var(--fl) var(--lab);letter-spacing:.08em;margin-left:6px}
td.lk a{color:var(--mut);text-decoration:none;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.08em}td.lk a:hover{color:var(--fg)}
.start{margin:0 0 6px}
@media(max-width:600px){.fbar label{flex-wrap:wrap;white-space:normal}.fbar select,.fbar input{max-width:100%;min-width:0}.fbar #q{flex:1 1 100%}.fbar .cnt{margin-left:0;flex:1 1 100%}table.cards tr.day{background:none;padding:14px 0 2px;margin:0}table.cards tr.day td{display:block;padding:0;border:0}table.cards td.lk{display:none}
table.cards tr.cont{margin-top:-10px}}
</style></head><body><main>
__TABS__
<h1>Sessions</h1><p class=start>__COUNT__ sessions. Open the newest one: its Practice plan button names the corners to work on.</p>__H2H____SWITCH__
<div class=fbar>
<input id=q placeholder="Search track, car, driver, session…" autocomplete=off>
<label>Track <select id=fTrack><option value="">All</option>__OPT_TRACK__</select></label>
<label>Car <select id=fCar><option value="">All</option>__OPT_CAR__</select></label>
<label>Class <select id=fClass><option value="">All</option>__OPT_CLASS__</select></label>
<label>Session <select id=fType><option value="">All</option>__OPT_TYPE__</select></label>
</div><div class=fbar>
<label>From <input type=date id=fFrom></label><label>To <input type=date id=fTo></label>
<button type=button data-days=7>7 days</button><button type=button data-days=30>30 days</button>
<label><input type=checkbox id=fEmpty> Show empty sessions (__NEMPTY__)</label>
<button type=button id=fReset>Reset</button><span class=cnt id=cnt></span>
</div>
<div class=wrap><table id=t class=cards><thead><tr><th data-k=date>Date</th><th data-k=track>Track</th><th data-k=car>Car</th><th data-k=driver>Driver</th><th data-k=type>Session</th><th class=num data-k=result>Result</th><th class=num data-k=valid>Valid laps</th><th class=num data-k=best>Best</th><th class=num data-k=theo title="Optimal · session: your best piece of each corner within this session, joined into one lap. Best case, not a prediction. Shown in grey: sum of the best of 25 equal slices (optimistic), used only if no corner-based value exists.">Optimal · session</th><th></th></tr></thead>
<tbody>__ROWS__<tr id=none style="display:none"><td class=empty colspan=10>No sessions match these filters.</td></tr></tbody></table></div></main>
<script>(function(){
var $=function(i){return document.getElementById(i)},KEY='ibt-index-filters-v2',ids=['q','fTrack','fCar','fClass','fType','fFrom','fTo'];
var tb=document.querySelector('#t tbody'),none=$('none'),rows=[].slice.call(tb.querySelectorAll('tr[data-s]')),total=rows.length,sortK='date',sortDir=-1;
function save(){var o={sortK:sortK,sortDir:sortDir,empty:$('fEmpty').checked};ids.forEach(function(i){o[i]=$(i).value});try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}}
function load(){try{var o=JSON.parse(localStorage.getItem(KEY)||'{}');ids.forEach(function(i){if(o[i]!=null){var el=$(i);if(el.tagName!=='SELECT'||[].some.call(el.options,function(op){return op.value===o[i]}))el.value=o[i]}});$('fEmpty').checked=!!o.empty;if(o.sortK){sortK=o.sortK;sortDir=o.sortDir||-1}}catch(e){}}
/* day headings + event grouping (a qualifying joined to its race) only while sorted by date, newest first */
window.f=function(){var q=$('q').value.toLowerCase().trim(),tr=$('fTrack').value,car=$('fCar').value,cl=$('fClass').value,ty=$('fType').value,fr=$('fFrom').value,to=$('fTo').value,em=$('fEmpty').checked,vis=[];
rows.forEach(function(r){var d=r.dataset,m=(!q||d.s.indexOf(q)>=0)&&(!tr||d.track===tr)&&(!car||d.car===car)&&(!cl||d.cls===cl)&&(!ty||d.type===ty)&&(!fr||d.date>=fr)&&(!to||d.date<=to)&&(em||+d.valid>0),show=m&&!r.classList.contains('dh');
r.style.display=show?'':'none';r.classList.remove('cont','gn','mix');if(show)vis.push(r)});
[].forEach.call(tb.querySelectorAll('tr.day'),function(h){h.remove()});
var grp=sortK==='date'&&sortDir<0;$('t').classList.toggle('grp',grp);
if(grp){var cur=null,head=null,n=0,prev=null;
function close(){if(head){head.firstChild.innerHTML=head.dataset.dl+'<span>'+n+' session'+(n===1?'':'s')+'</span>'}}
vis.forEach(function(r){if(r.dataset.date!==cur){close();cur=r.dataset.date;n=0;prev=null;head=document.createElement('tr');head.className='day';head.dataset.dl=r.dataset.dl;head.innerHTML='<td colspan=10></td>';tb.insertBefore(head,r)}
n++;if(prev&&r.dataset.ev&&prev.dataset.ev===r.dataset.ev){r.classList.add('cont');prev.classList.add('gn')}prev=r});close();
/* a team race: its stints have different drivers, so every row of the event names its driver */
var dr={};vis.forEach(function(r){var k=r.dataset.ev;if(k)(dr[k]=dr[k]||{})[r.dataset.driver]=1});
vis.forEach(function(r){var k=r.dataset.ev;if(k&&Object.keys(dr[k]).length>1)r.classList.add('mix')})}
none.style.display=vis.length?'none':'';$('cnt').textContent='Showing '+vis.length+' of '+total;save()};
function sortRows(){var num={valid:1,best:1,theo:1,result:1};
rows.sort(function(a,b){var x=a.dataset['k'+sortK]||'',y=b.dataset['k'+sortK]||'';if(num[sortK]){x=+x||1e9;y=+y||1e9;return (x-y)*sortDir}return x<y?-sortDir:x>y?sortDir:0});
rows.forEach(function(r){tb.insertBefore(r,none)});[].forEach.call(document.querySelectorAll('th[data-k]'),function(th){th.classList.toggle('asc',th.dataset.k===sortK&&sortDir>0);th.classList.toggle('desc',th.dataset.k===sortK&&sortDir<0)})}
document.querySelector('#t thead').addEventListener('click',function(e){var th=e.target.closest('th[data-k]');if(!th)return;var k=th.dataset.k;if(k===sortK)sortDir=-sortDir;else{sortK=k;sortDir=(k==='date'?-1:1)}sortRows();f()});
ids.forEach(function(i){$(i).addEventListener('input',f)});$('fEmpty').addEventListener('change',f);
[].forEach.call(document.querySelectorAll('.fbar button[data-days]'),function(b){b.addEventListener('click',function(){var d=new Date();d.setDate(d.getDate()-(+b.dataset.days));$('fFrom').value=d.toISOString().slice(0,10);$('fTo').value='';f()})});
$('fReset').addEventListener('click',function(){ids.forEach(function(i){$(i).value=''});$('fEmpty').checked=false;sortK='date';sortDir=-1;sortRows();f()});
load();sortRows();f();
document.addEventListener('click',function(e){var r=e.target.closest('tr[data-href]');if(r&&!e.target.closest('a'))location.href=r.dataset.href})})()</script>
__SWITCHJS____COACH__</body></html>"""


def _td(label: str, content: str, cls: str = "") -> str:
    return f"<td data-l='{html.escape(label)}'{f' class="{cls}"' if cls else ''}>{content}</td>"


QUALI_TYPES = ("lone qualify", "open qualify", "qualify")
EVENT_GAP_S = 30 * 60   # a qualifying and the race that starts within this long after it are one event (when the subsession is unknown)


def event_ids(sessions: list[dict]) -> dict:
    """{slug: event id} for every qualifying that leads into a race, and for that race (all its files).  The same subsession
    is the same event; otherwise a race on the same track + car + driver within EVENT_GAP_S after a qualifying is."""
    ev: dict = {}
    quals = [m for m in sessions if str(m.get("session_type", "")).lower() in QUALI_TYPES]
    for r in (m for m in sessions if "race" in str(m.get("session_type", "")).lower()):
        same = [q for q in quals if q.get("subsession_id") and q.get("subsession_id") == r.get("subsession_id")
                and (r.get("team") or q.get("driver") == r.get("driver"))]   # two drivers of the team can be rivals in one race
        if not same:
            same = [q for q in quals if (q.get("track_id"), q.get("car"), q.get("driver")) == (r.get("track_id"), r.get("car"), r.get("driver"))
                    and 0 <= (r.get("start_epoch") or 0) - (q.get("start_epoch") or 0) <= EVENT_GAP_S]
        if same:
            q = max(same, key=lambda q: q.get("sort_key") or "")
            ev[r["slug"]] = ev[q["slug"]] = f"ev-{q['slug']}"
    return ev


def pb_slugs(sessions: list[dict]) -> set:
    """Sessions whose best lap beat every earlier best lap of the same driver on the same track + car (the first session on a
    combination has nothing to beat, so it is not marked)."""
    out, run = set(), {}
    for m in sorted(sessions, key=lambda m: m.get("sort_key") or ""):
        if not m.get("best"):
            continue
        k = (m.get("driver"), m.get("track_id"), m.get("car"))
        if k in run and m["best"] < run[k] - 1e-6:
            out.add(m["slug"])
        run[k] = min(run.get(k, 1e9), m["best"])
    return out


def _stint_laps(m: dict) -> str:
    """Team race: which laps of the race this stint was."""
    n = [lp["lap"] for lp in m.get("lap_list") or [] if lp.get("lap") is not None]
    if not n or not m.get("team") or "race" not in str(m.get("session_type", "")).lower():
        return ""
    return f"<span class=sub>{f'laps {min(n)}–{max(n)}' if len(n) > 1 else f'lap {n[0]}'}</span>"


def write_index(sessions: list[dict], out_dir: Path, h2h: dict | None = None, overviews: dict | None = None) -> Path:
    rows = []
    ev, pbs, ov = event_ids(sessions), pb_slugs(sessions), overviews or {}
    res = RESULTS.load_all() if RESULTS else {}
    e = lambda v: html.escape(str(v or ""), quote=True)  # noqa: E731
    for m in sorted(sessions, key=lambda m: m["sort_key"], reverse=True):
        href = html.escape(f"sessions/{m['slug']}.html", quote=True)
        hay = " ".join(str(m.get(k) or "") for k in ("date", "track", "track_config", "car", "car_class", "driver", "session_type"))
        trk = f"{m['track']} — {m['track_config']}" if m.get("track_config") else m["track"]
        iso = (m.get("sort_key") or "")[:10] if re.match(r"\d{4}-\d{2}-\d{2}", m.get("sort_key") or "") else (m.get("date") or "")[:10]
        r = res.get((m.get("subsession_id"), m.get("session_num"))) if "race" in m["session_type"].lower() and not m.get("shared") else None   # recorded results are this PC's driver's
        me = RESULTS.mine(r) if r else None
        finish = f"P{me['pos']} / {r['n']}" if me and me.get("pos") else ""
        o = ov.get((m.get("track_id"), m.get("car")))
        attrs = (f"data-track='{e(trk)}' data-car='{e(m['car'])}' data-cls='{e(m.get('car_class'))}' data-type='{e(m['session_type'])}' "
                 f"data-date='{e(iso)}' data-dl='{e(fmt_date(iso))}' data-valid='{m['laps_valid']}' data-kdate='{e(m.get('sort_key'))}' data-ktrack='{e(trk.lower())}' "
                 f"data-kcar='{e(m['car'].lower())}' data-kdriver='{e((m.get('driver') or '').lower())}' data-ktype='{e(m['session_type'].lower())}' "
                 f"data-kvalid='{m['laps_valid']}' data-kbest='{m['best'] or ''}' data-ktheo='{m.get('theoretical_session') or m.get('theoretical') or ''}' "
                 f"data-kresult='{me['pos'] if me and me.get('pos') else ''}'" + (f" data-ev='{e(ev[m['slug']])}'" if m["slug"] in ev else ""))
        hm = (m.get("date") or "")[11:16]
        when = (f"<a href='{href}'><span class=dp>{html.escape(fmt_date(m.get('date')))} </span>{html.escape(hm)}</a>" if hm
                else f"<a href='{href}'>{html.escape(fmt_date(m.get('date')) or 'open')}</a>")
        pb = m["slug"] in pbs
        rows.append(
            f"<tr data-href='{href}' data-driver='{html.escape(m.get('driver') or '', quote=True)}' data-s='{html.escape(hay.lower(), quote=True)}' {attrs}>"
            + _td("Date", when)
            + _td("Track", f"{html.escape(m['track'])}<span class=sub>{html.escape(m['track_config'] or '')}</span>")
            + _td("Car", f"{html.escape(m['car'])}<span class=sub>{html.escape(m.get('car_class', ''))}</span>")
            + _td("Driver", html.escape(m.get("driver", "")) + (" <span class=me>me</span>" if ME_DRIVER and m.get("driver") == ME_DRIVER else ""))
            + _td("Session", html.escape(m["session_type"]) + _stint_laps(m))
            + _td("Result", f"{finish}<span class=sub>{('from P' + str(me['grid'])) if me.get('grid') else ''}</span>" if finish else "", "num res" + ("" if finish else " hm"))
            + _td("Valid laps", f"{m['laps_valid']}/{m['laps_total']}", "num hm")
            + _td("Best", f"<span class='chip {'best' if pb else 'you'}'>{_fmt_lap(m['best'])}</span>"
                  + ("<span class=pbw title='Personal best for this car and track at the time'>PB</span>" if pb else ""), "num")
            + _td("Optimal · session", (f"<span class='chip best' title='Optimal · session: best piece of every corner in this session. Optimistic: best case, not a prediction.'>{_fmt_lap(m['theoretical_session'])}</span>"
                                        if m.get("theoretical_session") else
                                        f"<span class=chip title='Sum of 25 best slices: best of 25 equal-distance slices over the valid laps. Optimistic.'>{_fmt_lap(m['theoretical'])}</span>"), "num hm")
            + _td("Car + track", f"<a href='{html.escape(o['href'], quote=True)}' title='Pace, field, races and corners of this car on this track'>Car + track</a>" if o else "", "lk")
            + "</tr>"
        )
    links = "".join(f"<a href='{html.escape(href, quote=True)}'>{html.escape(name)}</a>" for name, href in (h2h or {}).values())
    h2h_html = f"<p class=pmeta>Head-to-head:{links}</p>" if links else ""

    def opts(values):
        return "".join(f"<option value='{html.escape(v, quote=True)}'>{html.escape(v)}</option>" for v in sorted({v for v in values if v}, key=str.lower))
    page = (INDEX_TEMPLATE.replace("__ROWS__", "\n".join(rows)).replace("__COUNT__", str(len(sessions))).replace("__H2H__", h2h_html)
            .replace("__TABS__", tabs("sessions")).replace("__NEMPTY__", str(sum(1 for m in sessions if not m.get("laps_valid"))))
            .replace("__OPT_TRACK__", opts(f"{m['track']} — {m['track_config']}" if m.get("track_config") else m["track"] for m in sessions))
            .replace("__OPT_CAR__", opts(m["car"] for m in sessions))
            .replace("__OPT_CLASS__", opts(m.get("car_class") for m in sessions))
            .replace("__OPT_TYPE__", opts(m["session_type"] for m in sessions)))
    page = page.replace("__SWITCH__", pages.driver_switch([m.get("driver") for m in sessions], ME_DRIVER)).replace("__SWITCHJS__", SWITCH_JS).replace("__COACH__", coach_loader(True))
    if not RESULTS:                              # no recorded race results in this copy: the Result column would stay empty
        page = page.replace("</style>", "th[data-k=result],td.res{display:none}</style>", 1)
    p = out_dir / "index.html"
    p.write_text(page, encoding="utf-8")
    return p


EMPTY_INDEX_TEMPLATE = """<!doctype html><html lang=en><head><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1"><title>Pit Notes · Sessions</title><style>""" + _CSS + """</style></head><body><main>
__TABS__
<h1>Sessions</h1>
<style>.help{max-width:900px}.help p{color:var(--fg);margin:0 0 10px}.help p.dim{color:var(--mut)}.help b{font-weight:600}</style>
<div class=help>
<p class=start style="font-size:calc(var(--fs) + 2px)"><b>No sessions yet.</b> Nothing is wrong: Pit Notes is waiting for your first drive.</p>
<h2>What happens next</h2>
<p>1. In iRacing, drive 5 or more clean laps in any session. A clean lap is a full lap at your normal pace: not an in-lap or out-lap, and no big off or spin.</p>
<p>2. Get out of the car (back to the garage). iRacing then saves a telemetry file, its recording of your drive.</p>
<p>3. About a minute later the session appears on this page by itself. You do not need to click anything.</p>
<h2>Nothing after a few minutes?</h2>
<p>Two usual causes:</p>
<p><b>Recording is off.</b> Open the first folder below and look for files ending in .ibt with today's date. None there? Close iRacing completely, run Setup.exe again (it turns recording on), start iRacing and drive again. You can also press Alt+L in iRacing to record by hand.</p>
<p><b>Your files are somewhere else.</b> Pit Notes looks in these folders:</p>
<p class=dim style="margin-left:14px">__FOLDER__</p>
<p>If your .ibt files are in another folder, click Coach (top right), then "What to do next", and paste the path of that folder.</p>
<h2>Pit Notes is running</h2>
<p class=dim id=run>Checking ...</p>
</div>
<script>(function(){var e=document.getElementById('run');
function off(){e.textContent='This page is a saved file, so it does not update by itself. Start Pit Notes from the desktop icon (or Start menu, Pit Notes) to see new sessions appear here.'}
if(!/^https?:$/.test(location.protocol)){off();return}
fetch('/api/ping').then(function(r){return r.json()}).then(function(p){
if(p.coach)e.textContent='Pit Notes is running in the background; there is no window to close. To stop it, click Coach in the top right of this page, then Quit coach.';else off()}).catch(off)})()</script>
</main>__COACH__</body></html>"""


def _folders_txt(inputs) -> str:
    """The searched telemetry folders in one line, for the first-run page and console."""
    return ", ".join(str(p) for p in inputs) or r"none found (Documents\iRacing\telemetry)"


def write_empty_index(out_dir: Path, inputs) -> Path:
    """First launch, before any session: a page instead of a 404. It carries the coach loader, so a page served by
    the coach reloads itself when the first session is built (write_index then overwrites this file)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    page = EMPTY_INDEX_TEMPLATE.replace("__TABS__", tabs("sessions")).replace("__FOLDER__", "<br>".join(html.escape(str(p)) for p in inputs) or html.escape(_folders_txt(inputs))).replace("__COACH__", coach_loader(True))
    p = out_dir / "index.html"
    p.write_text(page, encoding="utf-8")
    return p


# ----------------------------------------------------------------------------- corner templates
PRESCAN_MAX_LAPS = 12      # laps per track entering the template consensus (fastest per car + driver)


def prescan_templates(lib: Library, files: list[Path], step: float, rebuild: bool):
    """Create the corner template of every track that has none yet (with --rebuild: of every track in `files`)
    from the fastest valid lap of the run's files.  Only lap times and one resampled lap per car + driver are
    needed, so this is cheap; kinks are kept only if most cars' laps show them (corners.build_consensus)."""
    need: dict = {}      # track_id -> bool (still without template)
    cands: dict = {}     # track_id -> {(car, driver): lap candidate}
    for p in files:
        try:
            f = read_ibt(p)
            yaml_len = _num((f.session_info.get("WeekendInfo", {}) or {}).get("TrackLength"))
            meta0 = session_meta(f, 0)
            tid = meta0["track_id"]
            if tid not in need:
                need[tid] = corner_mod.load_template(lib.dir, tid, yaml_len * 1000 if yaml_len else None) is None
            if not need[tid]:
                continue
            L = track_length(f, yaml_len * 1000 if yaml_len else None)
            laps = [lp for lp in find_laps(f, L, meta0["sectors"]) if lp["valid"]]
            if not laps:
                continue
            x = y = None
            for snum in sorted({lp["session_num"] for lp in laps}):
                best = min((lp for lp in laps if lp["session_num"] == snum), key=lambda lp: lp["time"])
                m = session_meta(f, snum)
                key = (m["car"], m["driver"])
                if key in cands.setdefault(tid, {}) and cands[tid][key]["time"] <= best["time"]:
                    continue
                if x is None:
                    x, y = track_xy(f)
                ser = resample_lap(f, best, L, step, x, y)
                cands[tid][key] = {"time": best["time"], "track": m["track"], "track_len_m": L,
                                   "ser": {k: ser[k] for k in ("step", "track_len_m", "t", "v", "thr", "brk", "latg")},
                                   "source": {"file": p.name, "lap": best["lap"], "driver": m["driver"], "car": m["car"]}}
        except Exception as e:
            print(f"  ! template pre-scan of {Path(p).name}: {e}", file=sys.stderr)
    for tid, by_key in cands.items():
        laps = sorted(by_key.values(), key=lambda c: c["time"])[:PRESCAN_MAX_LAPS]
        t = corner_mod.build_consensus(tid, laps[0]["track"], laps)
        if t:
            corner_mod.save_template(lib.dir, tid, t)
            cons = t["source"]["consensus"]
            print(f"  corner template {laps[0]['track']}: {len(t['corners'])} corners from the fastest valid lap "
                  f"({_fmt_lap(laps[0]['time'])}, {laps[0]['source']['driver']}, {laps[0]['source']['car']}); "
                  f"{cons['kinks_kept']} kink(s) kept, {cons['kinks_dropped']} dropped over {cons['laps']} lap(s)")


# ----------------------------------------------------------------------------- CLI
GOAL_LOG_FILE = SCRIPT_DIR / "goal_log.jsonl"   # written by the live coach (ibt_coach.py): one line per lap at the goal corner


def load_goal_log() -> list[dict]:
    try:
        lines = GOAL_LOG_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for ln in lines:
        with contextlib.suppress(ValueError):
            out.append(json.loads(ln))
    return out


def goal_live_for(meta: dict, log: list[dict]) -> dict | None:
    """The live coach's laps that belong to this stint: same track + car, and the same session (SessionUniqueID + session
    number) within this file's SessionTime range; without those ids, by wall-clock time. Each record carries a snapshot of
    the goal as it was when the lap was driven."""
    key = f"{meta.get('track_id')}|{meta.get('car')}"
    lo, hi = meta.get("st_range") or [None, None]
    suid, t0 = meta.get("session_unique_id"), meta.get("start_epoch")
    recs = []
    for r in log:
        if r.get("key") != key:
            continue
        if r.get("suid") and suid:                                  # 0 = not set (offline / synthetic files): use the clock instead
            ok = r["suid"] == suid and r.get("session_num") == meta.get("session_num") and lo is not None and lo <= (r.get("st") or -1) <= hi
        else:
            ok = t0 is not None and r.get("ts") is not None and lo is not None and t0 - 60 <= r["ts"] <= t0 + (hi - lo) + 600
        if ok:
            recs.append({k: r.get(k) for k in ("lap", "hit", "parts", "brake_m", "min_kmh", "full_thr_m", "gear", "entry_kmh", "seg_s",
                                                "d_best", "d_session_best", "goal_id", "corner", "goal_snap", "t",
                                                "session_type", "suid", "session_num", "session_uid")})
    if not recs:
        return None
    goals = {}
    for r in recs:
        goals[r.get("goal_id")] = r.get("goal_snap") or {"id": r.get("goal_id"), "corner_label": r.get("corner")}
    return {"records": recs, "goals": list(goals.values())}


def _car_curves(lib: Library, car: str, skip_slug: str | None = None) -> list[dict]:
    return [m.get("shift_curve") for sl, m in lib.data["sessions"].items() if m.get("car") == car and sl != skip_slug and m.get("shift_curve")]


def rate_session_shifts(lib: Library, sess: dict) -> None:
    """Rate this session's upshifts against the measured optimum of the car (every session of the car in the library
    plus this one), replacing the shift-light rule from lap_shifts; meta['upshift'] keeps the optimum used."""
    m = sess["meta"]
    try:
        opt = analysis.upshift_optimum(_car_curves(lib, m["car"], sess["slug"]) + [m.get("shift_curve") or {}], m.get("redline_rpm"))
        m["upshift"] = opt
        for lp, ser in zip(sess["laps"], sess["series"]):
            if lp.get("shift_summary") is not None and ser.get("shifts") is not None:
                lp["shift_summary"].update(analysis.rate_upshifts(ser["shifts"], opt, m.get("shift_rpm"), m.get("redline_rpm"), m.get("shift_blink_rpm")))
    except Exception as e:
        print(f"  ! upshift rating skipped: {e}", file=sys.stderr)


def write_technique_js(lib: Library, out_dir: Path) -> None:
    """refs/tech-<track>.js, rewritten on every run so older session pages also see the newest history:
    window.TRACK_TECH = {gear: {"car|driver": per-corner gear_choice}, upshift: {car: upshift_optimum}}."""
    by_track: dict = {}
    for m in lib.data["sessions"].values():
        by_track.setdefault(m.get("track_id"), []).append(m)
    ref_dir = out_dir / "refs"
    ref_dir.mkdir(parents=True, exist_ok=True)
    for tid, ms in by_track.items():
        try:
            _, cs = lib.load_corners(tid, None, tuple(x for x in (ms[0].get("track_name"), ms[0].get("track")) if x))
            sig = corner_mod.template_sig(cs) if cs else None
            gear, ups = {}, {}
            for car, drv in {(x.get("car"), x.get("driver")) for x in ms}:
                if cs:
                    gear[f"{car}|{drv}"] = analysis.gear_choice([x for x in ms if x.get("car") == car and x.get("driver") == drv], cs, sig)
                ups[car] = analysis.upshift_optimum(_car_curves(lib, car), next((x.get("redline_rpm") for x in ms if x.get("car") == car), None))
            body = json.dumps({"track_id": tid, "gear": gear, "upshift": ups}, separators=(",", ":"))
            bests.atomic_write(ref_dir / f"tech-{_slug(str(tid))}.js", "window.TRACK_TECH=" + body + ";")
        except Exception as e:   # optional: pages show the technique sheet without the cross-session history
            print(f"  ! technique history for track {tid} skipped: {e}", file=sys.stderr)


TEAM = None                                # teamsync.py (shared team laps): not in every copy
if features.has("team"):
    import teamsync as TEAM  # noqa: E402


def collect(paths: list) -> list[Path]:
    files: list[Path] = []
    seen = set()
    for p in map(Path, paths):
        if p.is_dir():
            found = sorted(p.rglob("*.ibt"))
        elif p.suffix.lower() == ".ibt" and p.exists():
            found = [p]
        else:
            print(f"  ! not found: {p}", file=sys.stderr)
            continue
        for f in found:
            if f.resolve() not in seen:
                seen.add(f.resolve())
                files.append(f)
    return files


def main(argv=None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows consoles / redirected output may not do "→"
        with contextlib.suppress(Exception):
            stream.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="*", help=".ibt files or folders (default: TELEMETRY_FOLDERS)")
    ap.add_argument("-o", "--out", type=Path, default=OUTPUT_DIR, help="output folder (default: OUTPUT_DIR)")
    ap.add_argument("--step", type=float, default=STEP_M, help=f"distance resolution in metres (default: {STEP_M})")
    ap.add_argument("--offline", action="store_true", default=OFFLINE, help="copy plotly.js to <out>/lib/ so reports work without internet")
    ap.add_argument("--no-ideal", action="store_true", default=not IDEAL_LINE, help="skip track edges and the computed ideal line")
    ap.add_argument("--rebuild", action="store_true", help="re-process files even if unchanged since the last run")
    ap.add_argument("--no-open", action="store_true", default=not OPEN_BROWSER, help="don't open the browser when done")
    args = ap.parse_args(argv)

    inputs = args.inputs or TELEMETRY_FOLDERS
    files = collect(inputs)
    if TEAM:
        files += TEAM.shared_files()   # teammates' stints from the team repository
    if not files:  # first launch: a waiting page instead of a 404 (folders: TELEMETRY_FOLDERS at the top of this file)
        idx = write_empty_index(args.out, inputs)
        print(f"No sessions yet: waiting for your first drive (folder: {_folders_txt(inputs)})")
        if not args.no_open:
            import webbrowser

            webbrowser.open(idx.resolve().as_uri())
        return 0
    out = args.out
    print(f"{len(files)} .ibt file(s) -> {out}")
    if trackline is None and not args.no_ideal:
        print("  ! scipy not installed: no ideal line (pip install scipy)", file=sys.stderr)
    lib = Library(out, SCRIPT_DIR / "tracks_names")
    DRIVER_IDS.update(lib.data.get("driver_ids") or {})
    if args.rebuild:
        lib.reset_templates()  # corner templates are re-created from the first session seen per track
    # a new version of the tool (template or analysis code changed): re-process every session once, keep corner templates
    import hashlib
    sig = hashlib.sha1(b"".join((SCRIPT_DIR / n).read_bytes() for n in ("session_template.html", "ibt_report.py", "analysis.py", "corners.py", "bests.py", "library.py", "pages.py", "channels.py", "chassis.py", "cartrack.py", "typical.py")
                                if (SCRIPT_DIR / n).exists())).hexdigest()[:16]
    sig_file = out / ".tool_sig"
    tool_changed = not args.rebuild and bool(lib.data.get("sessions")) and (sig_file.read_text().strip() if sig_file.exists() else "") != sig
    if tool_changed:
        print("  tool updated since the last run: re-processing all sessions once")

    def _stale(p: Path) -> bool:
        slugs = lib.file_sessions(p)
        return args.rebuild or tool_changed or not (lib.is_current(p) and all((out / "sessions" / f"{sl}.html").exists() and (out / "sessions" / f"{sl}.laps.js").exists() for sl in slugs))

    prescan_templates(lib, [p for p in files if _stale(p) and p.suffix.lower() == ".ibt"], args.step, args.rebuild)
    goal_log = load_goal_log()
    n_new = 0
    for p in files:
        if not _stale(p):
            continue  # unchanged since the last run
        try:
            st = p.stat()  # taken BEFORE reading: a file still being written is picked up next run
            found = process_file(p, args.step, ideal=not args.no_ideal) if p.suffix.lower() == ".ibt" else TEAM.load_shared(p)
        except Exception as e:  # keep going on corrupt / partial files; the library is left untouched
            print(f"  ! {p.name}: {e}", file=sys.stderr)
            continue
        removed = lib.remove_file(p)  # everything this file produced before
        if not found:
            print(f"  - {p.name}: no complete laps, skipped")
            try:   # still show the track on the car + track tab ("no complete lap yet")
                att = attempt_info(p)
                lib.data.setdefault("attempts", {}).pop(p.name, None)
                if att:
                    lib.data["attempts"][p.name] = att
            except Exception as e:
                print(f"  ! {p.name}: attempt info skipped: {e}", file=sys.stderr)
        new_slugs = []
        for s in found:
            if s["meta"].get("shared"):
                rescore_shared(s)
            s["slug"] = lib.claim_slug(s["slug"], p)
            lib.apply_template(s)
            for ser in s["series"]:
                try:
                    ser["iq"] = analysis.input_quality(ser, s["corners"]) if s["corners"] else []
                except Exception as e:
                    print(f"  ! input quality skipped: {e}", file=sys.stderr)
                try:
                    ser["tq"] = analysis.technique(ser, s["corners"]) if s["corners"] else []
                except Exception as e:
                    print(f"  ! technique skipped: {e}", file=sys.stderr)
            rate_session_shifts(lib, s)
            ch = s.pop("_channels", None)
            s["meta"]["has_channels"] = bool(ch)  # the page only requests the channel file when it exists
            lib.add_session(s, ch)  # also sets meta.theoretical_alltime
            s["meta"]["goal_live"] = None if s["meta"].get("shared") else goal_live_for(s["meta"], goal_log)   # my goal log says nothing about a teammate's session
            write_session_html(s, out, args.offline)
            ch_size = write_channels_js(ch, out / "sessions" / f"{s['slug']}.channels.js", s["slug"])
            laps_size = write_laps_js(s, out / "sessions" / f"{s['slug']}.laps.js")
            new_slugs.append(s["slug"])
            n_new += 1
            m = s["meta"]
            print(f"  + [{os.path.getsize(out / 'sessions' / (s['slug'] + '.html')) / 1e6:.2f} MB page, {ch_size / 1e6:.2f} MB channels, {laps_size / 1e6:.2f} MB laps] {m['track']} | {m['car']} ({m['car_class']}) | {m['driver']} | {m['session_type']} | "
                  f"{m['laps_valid']}/{m['laps_total']} valid | best {_fmt_lap(m['best'])}")
            tr = s["track"]
            if tr.get("status") == "ok":
                print(f"      geometric line: {tr['source']}; {tr.get('outside_pct', 0):.1f}% of driven points outside the edges")
            else:
                print(f"      geometric line: {tr.get('status')}")
        for old in removed:
            if old not in new_slugs:
                (out / "sessions" / f"{old}.html").unlink(missing_ok=True)
                (out / "sessions" / f"{old}.channels.js").unlink(missing_ok=True)
                (out / "sessions" / f"{old}.laps.js").unlink(missing_ok=True)
        lib.mark_file(p, new_slugs, st)
        lib.save()  # after every file: an interrupted run loses at most the file in progress
    lib.data["driver_ids"] = dict(DRIVER_IDS)
    lib.save()
    lib.refresh_alltime(out)  # later sessions may have improved earlier sessions' all-time theoretical
    lib.save()
    lib.write_refs_js(out)
    write_technique_js(lib, out)
    sessions = list(lib.data["sessions"].values())
    if sessions:
        pages.write_plans(lib, out)
        pages.write_h2h(lib, out, ME_DRIVER)
        ov = {}
        try:
            ov = cartrack.write_all(lib, out, ME_DRIVER, _plotly_tag(args.offline, out))   # one overview page per car + track
        except Exception as e:
            print(f"  ! car + track pages skipped: {e}", file=sys.stderr)
        idx = write_index(sessions, out, pages.h2h_links(lib), ov)
        (out / "records.html").unlink(missing_ok=True)   # replaced by the Car + track tab (overview.html)
        print(f"\n{n_new} new/updated session(s), {len(sessions)} in library. Open: {idx.resolve()}")
    else:  # .ibt files, but none with a complete lap yet: keep the waiting page
        idx = write_empty_index(out, inputs)
        print(f"No sessions yet: waiting for your first drive (folder: {_folders_txt(inputs)})")
    with contextlib.suppress(OSError):
        sig_file.write_text(sig)
    if not args.no_open:
        import webbrowser

        webbrowser.open(idx.resolve().as_uri())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
