"""Tyre, chassis and wheel-slip channels, per lap on a coarse (10 m) distance grid.

series.tyre    = {step:10, LF:{tL,tM,tR,p,wear}, RF:..., LR:..., RR:...}
                 tL/tM/tR  tyre temperature in C, left/middle/right of the tread (iRacing's own L/M/R
                           naming); surface temperature (<W>tempL/M/R), carcass (<W>tempCL/CM/CR) if the
                           surface channels are absent or all zero
                 p         hot pressure, kPa;  wear = mean tread remaining of L/M/R, % (100 = new)
series.chassis = {step:10, rh:{LF,RF,LR,RR} ride height mm, defl:{...} shock deflection mm (only when the
                 car logs <W>shockDefl)}
series.events  = [{m, w:'LF'|'LF+RF'|..., type:'lock'|'spin', dur_s}]  one event per incident (wheels merged within 0.2 s);
                 lock ticks while BrakeABSactive are excluded and counted in series.events_abs (int, only if > 0)

Keys whose channels are missing or all zero are omitted.  Only numpy is needed.
"""
from __future__ import annotations

import re

import numpy as np

WHEELS = ("LF", "RF", "LR", "RR")
COARSE_M = 10.0

# lock-up: braking and slip below -SLIP, wheelspin: throttle and slip above +SLIP, for >= MIN_TICKS ticks
SLIP = 0.08
MIN_TICKS = 3
BRAKE_MIN = 0.10          # fraction of pedal travel
THROTTLE_MIN = 0.20
MERGE_S = 0.2             # events of one type on different wheels within this time are one event
MIN_SPEED = 8.0           # m/s, slip is meaningless when crawling
# Rear wheels drive unless the car name looks front-wheel-drive.
FWD_CARS = re.compile(r"tcr|civic|clio|elantra|veloster|golf|gti|rs ?3|mini|cooper|megane|focus rs|fk[78]", re.I)
STD_TEMP = 0.5            # C: a tyre whose temperature moves this much within a lap is measured live


# ---------------------------------------------------------------- channel helpers
def _chan(f, name):
    key = ("chassis", name)
    v = f.cache.get(key)
    if v is None:
        v = f.cache[key] = np.asarray(f[name], dtype=float)
    return v


def has_signal(f, name) -> bool:
    """Channel exists and is not constant zero."""
    if not f.has(name):
        return False
    key = ("chassis-live", name)
    v = f.cache.get(key)
    if v is None:
        a = _chan(f, name)
        v = f.cache[key] = bool(a.size and np.any(np.isfinite(a) & (a != 0)))
    return v


def temp_channels(f, w):
    """('L','M','R') channel names for one wheel and which source they are from, or None."""
    for src, pre in (("surface", f"{w}temp"), ("carcass", f"{w}tempC")):
        names = [pre + s for s in "LMR"]
        if all(has_signal(f, n) for n in names):
            return names, src
    for src, pre in (("surface", f"{w}temp"), ("carcass", f"{w}tempC")):  # partly present
        names = [pre + s for s in "LMR"]
        if any(has_signal(f, n) for n in names):
            return [n if has_signal(f, n) else None for n in names], src
    return None, None


def temp_source(f) -> str | None:
    srcs = {temp_channels(f, w)[1] for w in WHEELS} - {None}
    return "surface" if "surface" in srcs else ("carcass" if srcs else None)


def _wear_scale(f, w):
    """iRacing logs tread remaining as a 0..1 fraction although the unit says %."""
    m = [float(np.nanmax(_chan(f, f"{w}wear{s}"))) for s in "LMR" if has_signal(f, f"{w}wear{s}")]
    return 100.0 if m and max(m) <= 1.5 else 1.0


def lap_distance(pct, track_len):
    """Distance of each tick of a lap, padded like ibt_report.resample_lap (start 0, end track_len)."""
    return np.maximum.accumulate(np.concatenate([[0.0], pct * track_len, [track_len]]))


def _on_grid(v, d, grid):
    """Per-sample values onto the distance grid (linear; the first / last value held at the ends)."""
    v = np.concatenate([[v[0]], v, [v[-1]]])
    return np.interp(grid, d, v)


def _r(a, nd=1):
    return np.round(a, nd).tolist()


# ---------------------------------------------------------------- per lap series
def lap_extras(f, a: int, b: int, pct, track_len: float, thr, brk, car: str = "") -> dict:
    """tyre / chassis / events for ticks a..b-1 of one lap.  pct = cleaned LapDistPct (whole file),
    thr/brk = pedal fractions (0..1, whole file)."""
    d = lap_distance(pct[a:b], track_len)
    grid = np.arange(0.0, track_len, COARSE_M)
    out = {}

    tyre = {}
    for w in WHEELS:
        names, _src = temp_channels(f, w)
        e = {}
        if names:
            for key, n in zip(("tL", "tM", "tR"), names):
                if n:
                    e[key] = _r(_on_grid(_chan(f, n)[a:b], d, grid))
        if has_signal(f, f"{w}pressure"):
            e["p"] = _r(_on_grid(_chan(f, f"{w}pressure")[a:b], d, grid))
        wear = [f"{w}wear{s}" for s in "LMR" if has_signal(f, f"{w}wear{s}")]
        if wear:
            m = np.mean([_chan(f, n)[a:b] for n in wear], axis=0) * _wear_scale(f, w)
            e["wear"] = _r(_on_grid(m, d, grid))
        if e:
            tyre[w] = e
    if tyre:
        out["tyre"] = dict(step=int(COARSE_M), **tyre)

    chassis = {}
    for key, suffix in (("rh", "rideHeight"), ("defl", "shockDefl")):
        e = {w: _r(_on_grid(_chan(f, f"{w}{suffix}")[a:b] * 1000.0, d, grid)) for w in WHEELS if has_signal(f, f"{w}{suffix}")}
        if e:
            chassis[key] = e
    if chassis:
        out["chassis"] = dict(step=int(COARSE_M), **chassis)

    ev = wheel_events(f, a, b, d, thr, brk, car)
    if ev is not None:
        out["events"] = ev[0]
        if ev[1]:
            out["events_abs"] = ev[1]   # lock-like slips that happened while the ABS was active (not in events)
    return out


def _runs(mask, max_gap=1):
    """(start, end) tick ranges of True runs; runs separated by <= max_gap False ticks are merged."""
    idx = np.flatnonzero(mask)
    if not idx.size:
        return []
    cut = np.flatnonzero(np.diff(idx) > max_gap + 1) + 1
    return [(int(g[0]), int(g[-1])) for g in np.split(idx, cut)]


def driven_wheels(car: str):
    return ("LF", "RF") if FWD_CARS.search(car or "") else ("LR", "RR")


def wheel_events(f, a, b, d, thr, brk, car=""):
    """Lock-ups and wheelspin of one lap, or None when wheel speeds are not logged.
    Events of the same type on different wheels that start/end within MERGE_S of each other are ONE event
    (event['w'] is then e.g. 'LF+RF').  Lock ticks while the ABS is working are ignored (ABS cycling slips the
    wheel 10-15 %); they are counted per lap in extras['events_abs'] instead."""
    if not f.has("Speed") or not all(has_signal(f, f"{w}speed") for w in WHEELS):
        return None
    spd = _chan(f, "Speed")[a:b]
    th, br = thr[a:b], brk[a:b]
    moving = spd > MIN_SPEED
    driven = driven_wheels(car)
    rate = float(getattr(f, "tick_rate", 60) or 60)
    abs_on = (_chan(f, "BrakeABSactive")[a:b] > 0.5) if has_signal(f, "BrakeABSactive") else np.zeros(b - a, bool)
    if abs_on.any():  # a tick or two of margin: the wheel is still recovering just after the ABS releases
        abs_on = np.convolve(abs_on.astype(float), np.ones(5), "same") > 0
    raw, n_abs = [], 0
    for w in WHEELS:
        slip = np.where(moving, _chan(f, f"{w}speed")[a:b] / np.maximum(spd, 1e-3) - 1.0, 0.0)
        kinds = [("lock", (br > BRAKE_MIN) & (slip < -SLIP))]
        if w in driven:
            kinds.append(("spin", (th > THROTTLE_MIN) & (slip > SLIP)))
        for typ, mask in kinds:
            for s, e in _runs(mask):
                if e - s + 1 < MIN_TICKS:
                    continue
                if typ == "lock" and abs_on[s:e + 1].mean() > 0.5:
                    n_abs += 1
                    continue
                raw.append([s, e, typ, [w]])
    raw.sort(key=lambda r: r[0])
    gap = MERGE_S * rate
    merged = []
    for r in raw:  # same type, overlapping or <= MERGE_S apart -> one event
        cur = next((m for m in merged if m[2] == r[2] and r[0] - m[1] <= gap), None)
        if cur:
            cur[1] = max(cur[1], r[1])
            cur[3] += [w for w in r[3] if w not in cur[3]]
        else:
            merged.append(r)
    events = [{"m": round(float(d[s + 1]), 1), "w": "+".join(sorted(ws, key=WHEELS.index)), "type": typ, "dur_s": round((e - s + 1) / rate, 2)}
              for s, e, typ, ws in merged]
    events.sort(key=lambda x: x["m"])
    return events, n_abs


# ---------------------------------------------------------------- session level
def _wheel_temp(f, w, sl):
    """Mean tread temperature (average of L/M/R) of one wheel over ticks `sl` (slice or index array)."""
    names, _ = temp_channels(f, w)
    if not names:
        return None
    return np.mean([_chan(f, n)[sl] for n in names if n], axis=0)


def tyre_mode(f, laps: list[dict]) -> str:
    """'live' if tyre temperatures move within laps on track, 'pit' if they only change between stints, 'none'."""
    wheels = [w for w in WHEELS if temp_channels(f, w)[0]]
    if not wheels or not laps:
        return "none"
    pit = _chan(f, "OnPitRoad") > 0.5 if f.has("OnPitRoad") else np.zeros(len(f), bool)
    moving = 0
    for lp in laps:
        a, b = lp["start"], lp["end"]
        on = ~pit[a:b]
        if on.sum() < 20:
            continue
        sd = np.mean([np.std(_wheel_temp(f, w, slice(a, b))[on]) for w in wheels])
        moving += bool(sd > STD_TEMP)
    return "live" if moving > len(laps) / 2 else "pit"


def _wheel_snapshot(f, w, i):
    e = {}
    names, _ = temp_channels(f, w)
    if names:
        for key, n in zip(("tL", "tM", "tR"), names):
            if n:
                e[key] = round(float(_chan(f, n)[i]), 1)
    if has_signal(f, f"{w}pressure"):
        e["p"] = round(float(_chan(f, f"{w}pressure")[i]), 1)
    wear = [f"{w}wear{s}" for s in "LMR" if has_signal(f, f"{w}wear{s}")]
    if wear:
        e["wear"] = round(float(np.mean([_chan(f, n)[i] for n in wear]) * _wear_scale(f, w)), 1)
    return e


def tyre_stints(f, laps: list[dict], session_num: int | None = None) -> list[dict]:
    """For 'pit' mode: tyre values sampled in the pit box, one entry per stint of laps.
    A pit visit is a run of OnPitRoad; its sample is the first tick the car is (nearly) stationary,
    else the middle of the visit.  A stint = the laps that start before that sample and after the
    previous one; stints without a later pit visit (the last one) have no sample and are omitted."""
    if not f.has("OnPitRoad") or not laps:
        return []
    pit = _chan(f, "OnPitRoad") > 0.5
    if session_num is not None and f.has("SessionNum"):
        pit = pit & (_chan(f, "SessionNum").astype(int) == session_num)
    spd = _chan(f, "Speed") if f.has("Speed") else np.full(len(f), 99.0)
    samples = []
    for s, e in _runs(pit, max_gap=0):
        still = np.flatnonzero(spd[s:e + 1] < 1.0)
        samples.append(s + int(still[0]) if still.size else (s + e) // 2)
    stints: dict[int, list] = {}
    for lp in sorted(laps, key=lambda lp: lp["start"]):
        j = next((k for k, t in enumerate(samples) if t >= lp["start"]), None)
        if j is not None:
            stints.setdefault(j, []).append(lp)
    out = []
    for j in sorted(stints):
        ls = stints[j]
        entry = {"lap_from": min(lp["lap"] for lp in ls), "lap_to": max(lp["lap"] for lp in ls)}
        for w in WHEELS:
            e = _wheel_snapshot(f, w, samples[j])
            if e:
                entry[w] = e
        out.append(entry)
    return out
