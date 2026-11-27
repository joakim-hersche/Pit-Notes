"""Full channel export, derived channels, per-lap summaries, race data and conditions.

Everything works on an IBT object (ibt_reader) plus the lap list from ibt_report.find_laps
(dicts with start/end tick indices, lap number, time).  Only numpy is needed.

Channel file (sessions/<slug>.channels.js, refs/track-<id>.channels.js):
    window.__CH=window.__CH||{}; window.__CH["<key>"]={
        meta:[{name,unit,desc,category,kind:'float'|'int'|'bool'|'bitfield'[,step]}],
        constant:{name:value},       # scalar channels that never change in the session (not exported per lap)
        step:5,                      # metres; a meta entry with its own `step` (20) is decimated
        laps:{"<lap#>":{name:[...]}} # refs file: keyed by ref id
    }
Floats carry 4 significant digits, int/bool/bitfield channels are step-held.

Derived channels (category "Derived"), defaults documented here:
    DerivedCombinedG      sqrt(lat^2 + long^2) in g
    DerivedBodySlip       body slip angle, deg = atan2(VelocityY, VelocityX) (0 below 5 m/s)
    DerivedUndersteer     deg.  road-wheel angle - wheelbase * YawRate / v, signed with the direction of the turn
                          so that positive = understeer (car turns less than the steering asks), negative = oversteer.
                          Road-wheel angle = SteeringWheelAngle / STEER_RATIO.  STEER_RATIO = 14, WHEELBASE = 2.8 m
                          are generic GT defaults (not per car); read it as an indicator, not a calibrated number.
    DerivedKerb<W>        1 while Tire<W>_RumblePitch > 0 (per wheel, only if the car logs rumble pitch)
    DerivedKerb           1 on any kerb: any wheel rumble > 0 or PlayerTrackSurfaceMaterial in 11..14 (rumble strips)
    DerivedFFBClip        1 when SteeringWheelPctTorque >= 0.98 or SteeringWheelLimiter > 0
    DerivedFuelPerKm      fuel used since the start of the lap divided by distance driven, L/km (from 200 m on)
"""
from __future__ import annotations

import math
import re

import numpy as np

import chassis

G = 9.80665
STEER_RATIO = 14.0
WHEELBASE_M = 2.8
CH_STEP = 5.0
SLOW_STEP = 20.0
MAX_FILE_BYTES = 3_000_000
KERB_MATERIALS = (11, 12, 13, 14)  # irsdk TrkSurf rumble_1..4

CATEGORIES = ["Inputs", "Vehicle dynamics", "Engine & powertrain", "Tyres", "Suspension & aero",
              "Brakes & driver aids", "Hybrid & ERS", "Force feedback", "Weather & track",
              "Timing & delta", "Session & flags", "Pit", "System", "Derived"]
SLOW_CATS = ("System", "Session & flags", "Weather & track", "Pit", "Timing & delta")

_RULES = [  # first match wins
    ("System", r"^(CpuUsage|GpuUsage|FrameRate|Chan|MemPage|MemSoft|PushToTalk|IsDiskLogging|DisplayUnits|IsReplay|ReplayFrame|ReplaySession|Camera|Radio|SessionTick$)"),
    ("Hybrid & ERS", r"MGU|ERS|Battery|Deploy|P2P|PushToPass|Boost"),
    ("Force feedback", r"^SteeringWheel(?!Angle)"),
    ("Inputs", r"^(SteeringWheelAngle|Throttle|Brake(?!ABS)|Clutch|Handbrake|ThrottleRaw|BrakeRaw|ClutchRaw|HandbrakeRaw)"),
    ("Tyres", r"^(LF|RF|LR|RR)(temp|pressure|coldPressure|wear|speed)|TiresUsed|TiresAvailable|TireSets|^Tire[LR][FR]_|PlayerTireCompound|^dp[LR][FR]TireColdPress|^PitSv[LR][FR]P|PitSvTireCompound"),
    ("Pit", r"^(Pit|PlayerCarPit|PlayerCarInPitStall|OnPitRoad|FastRepair|PlayerFastRepairs|dpTireChange|dpFastRepair|dpFuel|dpWindshield|PlayerCarTowTime|PlayerCarDryTireSetLimit)|Repair"),
    ("Brakes & driver aids", r"^(d[cp])|ABS|TractionControl|BrakeBias"),
    ("Suspension & aero", r"shock|rideHeight|RideHeight|^DRS|Wing|Aero"),
    ("Timing & delta", r"^Lap"),
    ("Weather & track", r"^(AirTemp|TrackTemp|Wind|RelativeHumidity|FogLevel|Precipitation|Skies|TrackWetness|SolarAltitude|SolarAzimuth|AirDensity|AirPressure|WeatherDeclaredWet)"),
    ("Engine & powertrain", r"^(RPM|Gear|Fuel|Water|Oil|Manifold|Voltage|EngineWarnings|Shift|Engine|PowerAdjust)|Torque"),
    ("Vehicle dynamics", r"^(Speed$|Velocity|Yaw|Pitch|Roll|LatAccel|LongAccel|VertAccel|Lat$|Lon$|Alt$|CFSR)"),
    ("Session & flags", r""),  # catch-all
]


def classify(name: str) -> str:
    for cat, pat in _RULES:
        if not pat or re.search(pat, name):
            return cat
    return "Session & flags"


def kind_of(var) -> str | None:
    return {1: "bool", 2: "int", 3: "bitfield", 4: "float", 5: "float"}.get(var.type)


# ------------------------------------------------------------------ helpers
def sig4(a):
    """Round to 4 significant digits (JSON-friendly floats); non-finite values become NaN."""
    a = np.asarray(a, dtype=float)
    with np.errstate(all="ignore"):
        e = np.floor(np.log10(np.abs(a)))
        e = np.where(np.isfinite(e), e, 0.0)
        dec = 3 - e
        pos = np.where(dec >= 0, dec, 0)
        neg = np.where(dec < 0, -dec, 0)
        r = np.where(dec >= 0, np.round(a * 10.0 ** pos) / 10.0 ** pos, np.round(a / 10.0 ** neg) * 10.0 ** neg)
    r = np.where(a == 0, 0.0, r)
    return r


def _tolist(a, kind):
    if kind == "float":
        a = sig4(a)
        bad = ~np.isfinite(a)
        out = a.tolist()
        return [None if b else v for v, b in zip(out, bad.tolist())] if bad.any() else out
    return np.asarray(np.round(a), dtype=np.int64).tolist()


_grid_interp = chassis._on_grid   # same resampling as the chassis channels


def _grid_hold(v, d, grid):
    idx = np.clip(np.searchsorted(d[1:-1], grid, side="right") - 1, 0, len(v) - 1)
    return v[idx]


def _ch(f, name):
    return chassis._chan(f, name)


def _live(f, name):
    return chassis.has_signal(f, name)


def _find_key(o, key):
    """First numeric value of a (case-insensitive) key anywhere in a nested dict/list, or None."""
    if isinstance(o, dict):
        for k, v in o.items():
            if str(k).lower() == key.lower():
                m = re.match(r"\s*([-+]?\d+(?:\.\d+)?)\s*(mm|m|cm)?", str(v))
                if m:
                    x = float(m.group(1))
                    return x * (0.001 if m.group(2) == "mm" else 0.01 if m.group(2) == "cm" else 1.0) if key.lower() == "wheelbase" else x
        for v in o.values():
            r = _find_key(v, key)
            if r is not None:
                return r
    elif isinstance(o, (list, tuple)):
        for v in o:
            r = _find_key(v, key)
            if r is not None:
                return r
    return None


def car_geometry(f):
    """(steering ratio, wheelbase m, exact) for the understeer indicator.  Read from the setup (SteeringRatio / Wheelbase)
    when the car's setup has them, else the generic defaults (exact=False, the indicator is then an estimate)."""
    key = ("geometry",)
    v = f.cache.get(key)
    if v is None:
        cs = (getattr(f, "session_info", {}) or {}).get("CarSetup") or {}
        r, wb = _find_key(cs, "SteeringRatio"), _find_key(cs, "Wheelbase")
        r = r if r and 5 <= r <= 30 else None
        wb = wb if wb and 1.8 <= wb <= 3.5 else None
        v = f.cache[key] = (r or STEER_RATIO, wb or WHEELBASE_M, bool(r and wb))
    return v


# ------------------------------------------------------------------ derived (tick level, one lap)
def derived_ticks(f, a, b) -> dict:
    """name -> (array over ticks a..b-1, unit, desc)."""
    out = {}
    sl = slice(a, b)
    if f.has("LatAccel") and f.has("LongAccel"):
        out["DerivedCombinedG"] = (np.hypot(_ch(f, "LatAccel")[sl], _ch(f, "LongAccel")[sl]) / G, "g", "Combined lateral + longitudinal acceleration")
    spd = _ch(f, "Speed")[sl] if f.has("Speed") else None
    if spd is not None and _live(f, "VelocityX") and _live(f, "VelocityY"):
        vx, vy = _ch(f, "VelocityX")[sl], _ch(f, "VelocityY")[sl]
        beta = np.degrees(np.arctan2(vy, np.where(np.abs(vx) < 1e-6, 1e-6, vx)))
        out["DerivedBodySlip"] = (np.where(spd > 5.0, beta, 0.0), "deg", "Body slip (car drift angle): angle between where the car points and where it travels, atan2(VelocityY, VelocityX). Not the tyre slip angle")
    if spd is not None and f.has("SteeringWheelAngle") and _live(f, "YawRate"):
        ratio, wb, exact = car_geometry(f)
        delta = _ch(f, "SteeringWheelAngle")[sl] / ratio
        yaw = _ch(f, "YawRate")[sl]
        u = np.degrees(delta - wb * yaw / np.maximum(spd, 1.0)) * np.sign(yaw)
        out["DerivedUndersteer"] = (np.where(spd > 10.0, u, 0.0), "deg",
                                    "Degrees the front wheels are turned beyond what the car actually turned: + = understeer (front pushes wide), "
                                    "- = oversteer. Rough kinematic estimate (steering ratio %g, wheelbase %g m, %s); compare corners, not absolute numbers"
                                    % (ratio, wb, "from the setup" if exact else "generic defaults, estimate"))
    kerb_any = np.zeros(b - a, bool)
    for w in chassis.WHEELS:
        n = f"Tire{w}_RumblePitch"
        if _live(f, n):
            k = _ch(f, n)[sl] > 0
            out[f"DerivedKerb{w}"] = (k.astype(float), "", f"{w} tyre on a kerb (rumble pitch > 0)")
            kerb_any |= k
    if _live(f, "PlayerTrackSurfaceMaterial") or f.has("PlayerTrackSurfaceMaterial"):
        mat = _ch(f, "PlayerTrackSurfaceMaterial")[sl]
        kerb_any |= np.isin(mat, KERB_MATERIALS)
    if any(_live(f, f"Tire{w}_RumblePitch") for w in chassis.WHEELS) or _live(f, "PlayerTrackSurfaceMaterial"):
        out["DerivedKerb"] = (kerb_any.astype(float), "", "Any kerb contact")
    clip = _ffb_clip(f, sl)
    if clip is not None:
        out["DerivedFFBClip"] = (clip.astype(float), "", "Force feedback clipping (torque >= 98 % or limiter active)")
    if f.has("FuelLevel") and spd is not None and f.has("SessionTime"):
        fuel = _ch(f, "FuelLevel")[sl]
        dist = np.cumsum(spd * np.diff(np.concatenate([[0.0], _ch(f, "SessionTime")[sl]])).clip(0, 0.1))
        used = fuel[0] - fuel
        with np.errstate(all="ignore"):
            fpk = np.where(dist > 200, used / (dist / 1000.0), np.nan)
        if np.isfinite(fpk).any() and np.nanmax(np.abs(fpk)) > 0:
            out["DerivedFuelPerKm"] = (fpk, "L/km", "Fuel used since the start of the lap per km driven")
    return out


def _ffb_clip(f, sl):
    if not (_live(f, "SteeringWheelPctTorque") or _live(f, "SteeringWheelLimiter")):
        return None
    clip = np.zeros(len(_ch(f, "Speed")[sl]) if f.has("Speed") else 0, bool)
    if _live(f, "SteeringWheelPctTorque"):
        tq = _ch(f, "SteeringWheelPctTorque")
        scale = 100.0 if np.nanmax(tq) > 1.5 else 1.0  # logged as 0..1 although the unit says %
        clip |= tq[sl] / scale >= 0.98
    if _live(f, "SteeringWheelLimiter"):
        clip |= _ch(f, "SteeringWheelLimiter")[sl] > 0
    return clip


# ------------------------------------------------------------------ per-lap summary
def _dc_channels(f):
    key = ("dcnames",)
    v = f.cache.get(key)
    if v is None:
        v = f.cache[key] = [n for n in f.vars if re.match(r"^d[cp]", n) and f.vars[n].count == 1 and f.vars[n].type in (1, 2, 3, 4, 5)]
    return v


def settings_changes(f, a, b, d):
    """Every driver-adjustable (dc*/dp*) change during a lap: [{m, ch, from, to}].  A knob being turned for a
    while is one change from the first to the last value."""
    out = []
    gap = int(0.5 * float(getattr(f, "tick_rate", 60) or 60))
    for n in _dc_channels(f):
        x = _ch(f, n)[a:b]
        if len(x) < 2:
            continue
        ch = np.flatnonzero(np.abs(np.diff(x)) > 1e-6)
        if not ch.size:
            continue
        for g in np.split(ch, np.flatnonzero(np.diff(ch) > gap) + 1):
            i0, i1 = int(g[0]), int(g[-1]) + 1
            fr, to = float(x[i0]), float(x[i1])
            if abs(to - fr) > 1e-6:
                out.append({"m": round(float(d[i0 + 1]), 1), "ch": n, "from": round(fr, 4), "to": round(to, 4)})
    out.sort(key=lambda e: e["m"])
    return out


def lap_summary(f, lp, d, derived) -> dict:
    a, b = lp["start"], lp["end"]
    out = {}
    spd = _ch(f, "Speed")[a:b] if f.has("Speed") else None
    step_m = spd * np.diff(np.append(_ch(f, "SessionTime")[a:b], lp["t0"] + lp["time"])).clip(0, 0.1) if spd is not None else None
    if "DerivedKerb" in derived and step_m is not None:
        out["kerb_m"] = round(float((step_m * derived["DerivedKerb"][0]).sum()), 1)
    else:
        out["kerb_m"] = None
    if f.has("PlayerTrackSurface") and step_m is not None:
        out["offtrack_m"] = round(float((step_m * (_ch(f, "PlayerTrackSurface")[a:b] == 0)).sum()), 1)
    else:
        out["offtrack_m"] = None
    clip = derived.get("DerivedFFBClip")
    out["ffb_clip_pct"] = round(float(clip[0].mean() * 100), 1) if clip is not None else None
    for key, ch in (("max_water_c", "WaterTemp"), ("max_oil_c", "OilTemp")):
        out[key] = round(float(_ch(f, ch)[a:b].max()), 1) if _live(f, ch) else None
    if f.has("PlayerCarMyIncidentCount"):
        inc = _ch(f, "PlayerCarMyIncidentCount")
        out["incidents"] = int(inc[min(b - 1, len(inc) - 1)] - inc[max(a - 1, 0)])
    else:
        out["incidents"] = None
    out["settings_changes"] = settings_changes(f, a, b, d)
    return out


# ------------------------------------------------------------------ main-series additions (2 m grid)
def series_extras(derived, d, grid) -> dict:
    """Key derived channels for the main per-lap series: cg, beta (deg), us (deg), kerb (0/1), ffb (0/1)."""
    out = {}
    for key, name, nd in (("cg", "DerivedCombinedG", 3), ("beta", "DerivedBodySlip", 2), ("us", "DerivedUndersteer", 2)):
        if name in derived:
            out[key] = np.round(_grid_interp(derived[name][0], d, grid), nd).tolist()
    for key, name in (("kerb", "DerivedKerb"), ("ffb", "DerivedFFBClip")):
        if name in derived:
            out[key] = np.round(_grid_interp(derived[name][0], d, grid)).astype(int).tolist()
    return out


# ------------------------------------------------------------------ full channel export
def _scalar_channels(f, lo, hi):
    """(varying, constant) channel names for ticks lo..hi."""
    varying, const = [], {}
    for name, var in f.vars.items():
        if var.count != 1 or kind_of(var) is None:
            continue
        a = _ch(f, name)[lo:hi]
        if not a.size:
            continue
        fin = a[np.isfinite(a)]
        if fin.size and fin.min() == fin.max():
            const[name] = float(fin[0]) if var.type >= 4 else int(fin[0])
        elif fin.size:
            varying.append(name)
    return varying, const


def build_channels(f, laps: list[dict], track_len: float, pct_all, derived_by_lap: dict) -> dict:
    """The channel file content for one session (see module docstring).  `laps` = complete laps with
    start/end ticks; derived_by_lap[lap number] = derived_ticks() of that lap."""
    lo, hi = min(lp["start"] for lp in laps), max(lp["end"] for lp in laps)
    varying, const = _scalar_channels(f, lo, hi)
    meta = []
    for n in varying:
        v = f.vars[n]
        meta.append({"name": n, "unit": v.unit, "desc": v.desc, "category": classify(n), "kind": kind_of(v)})
    dnames = {}
    for dl in derived_by_lap.values():
        for n, (_, unit, desc) in dl.items():
            dnames.setdefault(n, (unit, desc))
    for n, (unit, desc) in dnames.items():
        meta.append({"name": n, "unit": unit, "desc": desc, "category": "Derived", "kind": "float" if n not in ("DerivedKerb", "DerivedFFBClip") and not n.startswith("DerivedKerb") else "bool"})
    kinds = {m["name"]: m["kind"] for m in meta}
    grid = np.arange(0.0, track_len, CH_STEP)
    raw: dict[str, dict[str, np.ndarray]] = {}
    for lp in laps:
        a, b = lp["start"], lp["end"]
        d = chassis.lap_distance(pct_all[a:b], track_len)
        row = {}
        for n in varying:
            x = _ch(f, n)[a:b]
            row[n] = _grid_hold(x, d, grid) if kinds[n] != "float" else _grid_interp(x, d, grid)
        for n, (x, _, _) in derived_by_lap.get(lp["lap"], {}).items():
            row[n] = _grid_hold(x, d, grid) if kinds[n] == "bool" else _grid_interp(x, d, grid)
        raw[str(lp["lap"])] = row
    steps = {m["name"]: CH_STEP for m in meta}

    def est():  # approximate size of the JSON in bytes
        return sum((len(grid) * CH_STEP / steps[n]) * (7 if kinds[n] == "float" else 3) for n in steps) * len(raw)

    if est() > MAX_FILE_BYTES:
        for m in meta:
            if m["category"] == "System":
                steps[m["name"]] = SLOW_STEP
    if est() > MAX_FILE_BYTES:
        for m in meta:
            if m["category"] in SLOW_CATS:
                steps[m["name"]] = SLOW_STEP
    laps_out = {}
    for lap, row in raw.items():
        laps_out[lap] = {n: _tolist(x[::int(steps[n] / CH_STEP)], kinds[n]) for n, x in row.items()}
    for m in meta:
        if steps[m["name"]] != CH_STEP:
            m["step"] = steps[m["name"]]
    meta.sort(key=lambda m: (CATEGORIES.index(m["category"]), m["name"]))
    return {"meta": meta, "constant": const, "step": CH_STEP, "laps": laps_out, "est_bytes": est()}


# ------------------------------------------------------------------ conditions
def conditions(f, laps: list[dict]) -> list[dict]:
    """Per-lap air/track temperature, wind, wetness, precipitation, skies (only channels that carry a signal
    or are constant but present with a non-zero value)."""
    rows = []
    for lp in laps:
        a, b = lp["start"], lp["end"]
        r = {"lap": lp["lap"]}

        def mean(name):
            if not f.has(name):
                return None
            x = _ch(f, name)[a:b]
            x = x[np.isfinite(x)]
            return float(x.mean()) if x.size else None

        v = mean("AirTemp"); r["air_c"] = None if v is None else round(v, 1)
        v = mean("TrackTempCrew")
        if v is None or v == 0:
            v = mean("TrackTemp")
        r["track_c"] = None if v is None or v == 0 else round(v, 1)
        v = mean("WindVel"); r["wind_ms"] = None if v is None else round(v, 1)
        if f.has("WindDir"):
            wd = _ch(f, "WindDir")[a:b]
            r["wind_dir_deg"] = round(float(np.degrees(math.atan2(np.sin(wd).mean(), np.cos(wd).mean())) % 360), 0)
        else:
            r["wind_dir_deg"] = None
        for key, ch in (("wetness", "TrackWetness"), ("skies", "Skies")):
            r[key] = int(round(float(np.median(_ch(f, ch)[a:b])))) if f.has(ch) else None
        v = mean("Precipitation"); r["precip_pct"] = None if v is None else round(v * (100 if v <= 1 and f.has("Precipitation") and np.nanmax(_ch(f, "Precipitation")) <= 1 else 1), 1)
        v = mean("RelativeHumidity"); r["humidity_pct"] = None if v is None else round(v * (100 if v <= 1.0 else 1), 0)
        rows.append(r)
    keep = [k for k in ("air_c", "track_c", "wind_ms", "wind_dir_deg", "wetness", "skies", "precip_pct", "humidity_pct")
            if any(r.get(k) not in (None, 0) for r in rows)]
    return [dict({"lap": r["lap"]}, **{k: r[k] for k in keep}) for r in rows]


# ------------------------------------------------------------------ race
def race_data(f, snum: int, tick_range: tuple[int, int]) -> dict | None:
    """Other cars: lap times, positions and gaps per lap, player gaps ahead/behind, final results."""
    if not (f.has("CarIdxLapCompleted") and f.has("CarIdxLapDistPct")):
        return None
    lo, hi = tick_range
    lc = np.asarray(f["CarIdxLapCompleted"][lo:hi], dtype=int)
    dp = np.asarray(f["CarIdxLapDistPct"][lo:hi], dtype=float)
    active = np.flatnonzero((dp >= 0).any(axis=0))
    di = f.session_info.get("DriverInfo", {}) or {}
    me = di.get("DriverCarIdx")
    if me is None and f.has("PlayerCarIdx"):
        me = int(np.median(_ch(f, "PlayerCarIdx")[lo:hi]))
    drivers = {d.get("CarIdx"): d for d in di.get("Drivers", []) or []}
    cars_idx = [int(i) for i in active if not (drivers.get(int(i), {}).get("CarIsPaceCar") or drivers.get(int(i), {}).get("IsSpectator"))]
    if len(cars_idx) < 2:
        return None
    last = np.asarray(f["CarIdxLastLapTime"][lo:hi], dtype=float) if f.has("CarIdxLastLapTime") else None
    pos = np.asarray(f["CarIdxPosition"][lo:hi], dtype=int) if f.has("CarIdxPosition") else None
    f2 = np.asarray(f["CarIdxF2Time"][lo:hi], dtype=float) if f.has("CarIdxF2Time") else None
    rate = int(float(getattr(f, "tick_rate", 60) or 60))
    cars, laps_t, laps_p, laps_g, cross = [], {}, {}, {}, {}
    for i in cars_idx:
        d = drivers.get(i, {})
        cars.append({"idx": i, "name": d.get("UserName") or f"Car {i}", "car": d.get("CarScreenName") or "",
                     "class": d.get("CarClassShortName") or str(d.get("CarClassID", "")), "number": str(d.get("CarNumber", "")),
                     "irating": d.get("IRating"), "player": i == me})
        c = lc[:, i]
        ticks = np.flatnonzero((np.diff(c) > 0) & (c[1:] > 0)) + 1
        lt, ps, gp, cr = {}, {}, {}, {}
        for t in ticks:
            k = int(c[t])
            j = min(t + rate // 6, len(c) - 1)
            cr[k] = int(t)
            if last is not None and last[j, i] > 0:
                lt[k] = round(float(last[j, i]), 3)
            if pos is not None:
                ps[k] = int(pos[t, i])
            if f2 is not None:
                gp[k] = round(float(f2[t, i]), 3)
        nlap = max(cr) if cr else 0
        laps_t[str(i)] = [lt.get(k) for k in range(1, nlap + 1)]
        laps_p[str(i)] = [ps.get(k) for k in range(1, nlap + 1)]
        laps_g[str(i)] = [gp.get(k) for k in range(1, nlap + 1)]
        cross[i] = cr
    out = {"cars": cars, "laps": laps_t, "pos": laps_p, "gap_to_leader": laps_g}
    if me in cross and f2 is not None and pos is not None:
        ahead, behind = [], []
        for k in range(1, max(cross[me]) + 1 if cross[me] else 1):
            t = cross[me].get(k)
            if t is None:
                ahead.append(None); behind.append(None); continue
            p = pos[t]
            others = {int(j): int(p[j]) for j in cars_idx}
            mine = others[me]
            a_i = next((j for j, q in others.items() if q == mine - 1), None)
            b_i = next((j for j, q in others.items() if q == mine + 1), None)
            ahead.append(None if a_i is None else round(float(f2[t, me] - f2[t, a_i]), 3))
            behind.append(None if b_i is None else round(float(f2[t, b_i] - f2[t, me]), 3))
        out["player_idx"] = me
        out["gap_ahead"], out["gap_behind"] = ahead, behind
    sess = next((s for s in (f.session_info.get("SessionInfo", {}) or {}).get("Sessions", []) or [] if s.get("SessionNum") == snum), None)
    res = []
    for r in (sess or {}).get("ResultsPositions") or []:
        res.append({"position": r.get("Position"), "class_position": r.get("ClassPosition"), "idx": r.get("CarIdx"),
                    "laps": r.get("LapsComplete"), "fastest_time": r.get("FastestTime"), "last_time": r.get("LastTime"),
                    "incidents": r.get("Incidents"), "reason_out": r.get("ReasonOutStr")})
    if res:
        out["results"] = res
        # The tick range ends at the finish line, so the last line crossing of a car (LapCompleted -> LapsComplete)
        # is often missing from the telemetry: complete the lap arrays from the classification.
        by = {r["idx"]: r for r in res}
        for c in cars:
            r, k = by.get(c["idx"]), str(c["idx"])
            n = len(laps_t[k])
            if not r or not isinstance(r.get("laps"), int) or not 0 < r["laps"] - n <= 2:
                continue
            for arr, last_v in ((laps_t[k], r.get("last_time") if (r.get("last_time") or 0) > 0 else None), (laps_p[k], r.get("position")), (laps_g[k], None)):
                arr.extend([None] * (r["laps"] - n - 1) + [last_v])
    return out
