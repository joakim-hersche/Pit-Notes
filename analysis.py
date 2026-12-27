"""Driver-analysis extras computed per lap: shifts, moments (spins / slides / off-tracks / incidents),
input quality per corner, and stint / fuel data.

Tick-level (need the IBT):   lap_shifts(), lap_moments()
Series-level (need corners): input_quality()
Session-level:               stint()

series.shifts  = [{m, from, to, rpm, thr}]   one per gear change (neutral/reverse ignored); rpm = engine RPM on the
                 last tick before the change, thr = throttle % there.
lap.shift_summary = {up_rpm_median, up_early, up_late, down_rpm_median, up_count, down_count}
    up_early: upshifts at >= 90 % throttle with rpm < shift-light shift RPM - 200   (None without a shift RPM)
    up_late : upshifts with rpm >= redline or rpm > the shift light's blink RPM
series.moments = [{m, t, type, severity, max_beta_deg, max_yaw_err, pre:{from_m,to_m}}]
    type 'spin' (|body slip| >= 30 deg), 'moment' (|body slip| >= 10 deg or yaw-rate error >= 0.30 rad/s for >= 0.1 s),
    'offtrack' (PlayerTrackSurface == 0 for >= 0.2 s, m = where it starts), 'incident' (incident count went up).
    severity 1..3.  yaw error = YawRate - k * LatAccel / v with k the lap's median gain (sign/scale convention free).
    pre = the 3 s before the event started, as distances along the lap.
series.iq = [{n, steer_smooth, brake_release_s, trail_depth, thr_ramp_s, coast_s, corrections}] per template corner
"""
from __future__ import annotations

import numpy as np

SPIN_BETA = 30.0
MOMENT_BETA = 10.0      # body slip (deg) that counts as a moment (was 7: routine in GT3 slow-corner exits)
MOMENT_YAW_ERR = 0.30
YAW_CONFIRM_BETA = 3.0     # a yaw-rate error alone is not a moment: body slip must be at least this large too
MOMENT_MIN_S = 0.10
MERGE_GAP_S = 0.5
PRE_S = 3.0
OFFTRACK_MIN_S = 0.20
EARLY_MARGIN_RPM = 200.0
EARLY_MIN_THR = 90.0


def _smooth(x, n):
    if n < 2:
        return x
    k = np.ones(n) / n
    return np.convolve(np.pad(x, (n // 2, n - 1 - n // 2), mode="edge"), k, mode="valid")


def _runs(mask, gap):
    """(first, last) index pairs of True runs, runs closer than `gap` ticks are merged."""
    idx = np.flatnonzero(mask)
    if not idx.size:
        return []
    out = []
    for g in np.split(idx, np.flatnonzero(np.diff(idx) > gap) + 1):
        out.append((int(g[0]), int(g[-1])))
    return out


# ------------------------------------------------------------------ shifts
def lap_shifts(gear, rpm, thr, d, shift_rpm=None, redline=None, blink=None):
    """gear/rpm/thr: tick arrays of one lap (thr in %), d: distance (m) per tick.
    Returns (shifts list, shift_summary dict)."""
    g = np.asarray(gear, dtype=float).copy()
    # neutral (0) between gears must not hide a shift: carry the last real gear forward
    last = None
    for i in range(len(g)):
        if g[i] >= 1:
            last = g[i]
        elif last is not None:
            g[i] = last
    shifts = []
    for i in np.flatnonzero(np.diff(g) != 0):
        fr, to = int(g[i]), int(g[i + 1])
        if fr < 1 or to < 1:
            continue
        lo = max(0, i - 2)
        shifts.append({"m": round(float(d[i]), 1), "from": fr, "to": to,
                       "rpm": int(round(float(np.max(rpm[lo:i + 1])))), "thr": int(round(float(thr[i])))})
    ups = [s for s in shifts if s["to"] > s["from"]]
    downs = [s for s in shifts if s["to"] < s["from"]]
    summ = {"up_rpm_median": int(round(float(np.median([s["rpm"] for s in ups])))) if ups else None,
            "up_early": None, "up_late": None,
            "down_rpm_median": int(round(float(np.median([s["rpm"] for s in downs])))) if downs else None,
            "up_count": len(ups), "down_count": len(downs)}
    if shift_rpm:
        summ["up_early"] = sum(1 for s in ups if s["thr"] >= EARLY_MIN_THR and s["rpm"] < shift_rpm - EARLY_MARGIN_RPM)
    if redline or blink:
        lim = [x for x in (blink,) if x]
        summ["up_late"] = sum(1 for s in ups if (redline and s["rpm"] >= redline) or (lim and s["rpm"] > lim[0]))
    return shifts, summ


# ------------------------------------------------------------------ moments
def lap_moments(t, d, spd, beta_deg, yaw, lat_acc, surface, incidents, rate=60.0):
    """All inputs are tick arrays of one lap (t = seconds since lap start, d = metres, spd m/s, beta deg,
    yaw rad/s, lat_acc m/s^2, surface = PlayerTrackSurface or None, incidents = cumulative count or None)."""
    n = len(t)
    if n < 10:
        return []
    k = max(1, int(round(rate / 20)))
    spd_s = np.maximum(spd, 1.0)
    beta_abs = np.abs(_smooth(beta_deg, k)) if beta_deg is not None else np.zeros(n)
    yerr = np.zeros(n)
    if yaw is not None and lat_acc is not None:
        e = lat_acc / spd_s
        ok = (spd > 15) & (np.abs(e) > 0.05)
        gain = float(np.median(yaw[ok] / e[ok])) if ok.sum() > 50 else 1.0
        if not np.isfinite(gain) or abs(gain) < 0.3:
            gain = 1.0 if gain >= 0 else -1.0
        yerr = np.abs(_smooth(yaw - gain * e, k))
    fast = spd > 8.0
    beta_abs = np.where(fast, beta_abs, 0.0)
    yerr = np.where(fast, yerr, 0.0)

    def pre_window(i0):
        t0 = t[i0] - PRE_S
        j = int(np.searchsorted(t, t0))
        return {"from_m": round(float(d[min(j, i0)]), 1), "to_m": round(float(d[i0]), 1)}

    def peaks(i0, i1):
        w = slice(max(0, i0 - int(rate)), min(n, i1 + int(rate) + 1))
        return round(float(beta_abs[w].max()), 1), round(float(yerr[w].max()), 2)

    out = []
    slide = (beta_abs >= MOMENT_BETA) | ((yerr >= MOMENT_YAW_ERR) & (beta_abs >= YAW_CONFIRM_BETA))
    for i0, i1 in _runs(slide, int(MERGE_GAP_S * rate)):
        if (i1 - i0 + 1) / rate < MOMENT_MIN_S:
            continue
        sc = beta_abs[i0:i1 + 1] / MOMENT_BETA + yerr[i0:i1 + 1] / MOMENT_YAW_ERR
        ip = i0 + int(np.argmax(sc))
        mb, my = float(beta_abs[i0:i1 + 1].max()), float(yerr[i0:i1 + 1].max())
        if mb >= SPIN_BETA:
            typ, sev = "spin", 3
        else:
            typ, sev = "moment", 1 if mb < 10 else (2 if mb < 16 else 3)
        out.append({"m": round(float(d[ip]), 1), "t": round(float(t[ip]), 2), "type": typ, "severity": sev,
                    "max_beta_deg": round(mb, 1), "max_yaw_err": round(my, 2), "pre": pre_window(i0)})
    if surface is not None:
        for i0, i1 in _runs(surface == 0, int(0.3 * rate)):
            if (i1 - i0 + 1) / rate < OFFTRACK_MIN_S:
                continue
            metres = float(np.sum(spd[i0:i1 + 1]) / rate)
            sev = 1 if metres < 20 else (2 if metres < 60 else 3)
            mb, my = peaks(i0, i1)
            out.append({"m": round(float(d[i0]), 1), "t": round(float(t[i0]), 2), "type": "offtrack", "severity": sev,
                        "max_beta_deg": mb, "max_yaw_err": my, "pre": pre_window(i0)})
    if incidents is not None and n > 1:
        inc = np.asarray(incidents, dtype=float)
        shift = len(inc) - n   # the caller may pass one extra leading tick (an increment right at the line)
        for i in np.flatnonzero(np.diff(inc) > 0):
            i0 = min(max(int(i) + 1 - shift, 0), n - 1)
            mb, my = peaks(i0, i0)
            out.append({"m": round(float(d[i0]), 1), "t": round(float(t[i0]), 2), "type": "incident",
                        "severity": int(min(3, max(1, inc[i + 1] - inc[i]))), "max_beta_deg": mb, "max_yaw_err": my,
                        "pre": pre_window(i0)})
    out.sort(key=lambda e: e["m"])
    return out


# ------------------------------------------------------------------ input quality
def _reversals(x, hyst):
    """Number of direction reversals of x larger than `hyst` (zig-zag filter)."""
    if len(x) < 2:
        return 0
    ext, direction, n = x[0], 0, 0
    for v in x[1:]:
        if direction == 0:
            if v - ext > hyst:
                direction, ext = 1, v
            elif ext - v > hyst:
                direction, ext = -1, v
            continue
        if direction == 1:
            if v > ext:
                ext = v
            elif ext - v > hyst:
                direction, ext, n = -1, v, n + 1
        else:
            if v < ext:
                ext = v
            elif v - ext > hyst:
                direction, ext, n = 1, v, n + 1
    return n


def input_quality(ser: dict, corners: list[dict]) -> list[dict]:
    """Per template corner input-quality numbers for one lap series (needs ser['kp'])."""
    step = float(ser["step"])
    t = np.asarray(ser["t"], float)
    strw = np.asarray(ser["str"], float)
    thr = np.asarray(ser["thr"], float)
    brk = np.asarray(ser["brk"], float)
    n = len(t)
    kps = ser.get("kp") or []
    out = []
    for i, c in enumerate(corners):
        row = {"n": c["n"], "steer_smooth": None, "brake_release_s": None, "trail_depth": None,
               "thr_ramp_s": None, "coast_s": None, "corrections": None}
        out.append(row)
        s0 = int(np.ceil(c["seg_start_m"] / step - 1e-9))
        s1 = min(int(np.ceil(c["seg_end_m"] / step - 1e-9)), n)
        if s1 - s0 < 4:
            continue
        kp = kps[i] if i < len(kps) and kps[i] else [None] * 5
        ia = int(round(kp[1] / step)) if kp[1] is not None else (s0 + s1) // 2
        ia = min(max(ia, s0), s1 - 1)
        s = strw[s0:s1]
        d2 = np.diff(s, 2) / (step * step)
        row["steer_smooth"] = round(float(np.sqrt(np.mean(d2 ** 2))), 3)
        # brake release: peak -> below 10 %
        bseg = brk[s0:s1]
        ip = s0 + int(np.argmax(bseg))
        if brk[ip] >= 20:
            j = ip
            while j < s1 and brk[j] >= 10:
                j += 1
            if j < s1:
                row["brake_release_s"] = round(float(t[j] - t[ip]), 2)
        # trail braking: mean brake while steering is on, from turn-in to the apex
        ib = int(round(kp[0] / step)) if kp[0] is not None else s0
        ib = min(max(ib, s0), ia)
        amax = float(np.max(np.abs(s)))
        if amax > 1.0:
            on = np.flatnonzero(np.abs(strw[ib:ia + 1]) > 0.15 * amax)
            if on.size:
                ti = ib + int(on[0])
                w = np.abs(strw[ti:ia + 1]) > 0.15 * amax
                row["trail_depth"] = round(float(brk[ti:ia + 1][w].mean()), 1)
            else:
                row["trail_depth"] = 0.0
        # throttle ramp after the apex
        j0 = next((j for j in range(ia, s1) if thr[j] > 5), None)
        if j0 is not None:
            j1 = next((j for j in range(j0, s1) if thr[j] >= 98), None)
            if j1 is not None:
                row["thr_ramp_s"] = round(float(t[j1] - t[j0]), 2)
        # coasting
        dt = np.diff(t[s0:s1 + 1]) if s1 < n else np.diff(t[s0:s1])
        m = min(len(dt), s1 - s0)
        co = (thr[s0:s0 + m] < 5) & (brk[s0:s0 + m] < 5)
        row["coast_s"] = round(float(dt[:m][co].sum()), 2)
        # steering corrections: reversals beyond the one natural peak, from turn-in to the throttle point
        ie = int(round(kp[2] / step)) if kp[2] is not None else s1 - 1
        ie = min(max(ie, ib + 1), s1 - 1)
        w = strw[ib:ie + 1] * np.sign(strw[ia] if abs(strw[ia]) > 1 else 1.0)
        if len(w) > 2 and amax > 3:
            row["corrections"] = max(0, _reversals(w, 3.0) - 1)
        else:
            row["corrections"] = 0
    return out


# ------------------------------------------------------------------ stint
def add_fuel_start(laps: list[dict], stint_: dict | None) -> None:
    """Fuel on board at the start of each lap (l), from the stint table, so two laps can be compared by fuel load.  Works on a
    teammate's shared sessions too: their stint table was always in the file, so nothing has to be uploaded again."""
    fs = {r.get("lap"): r.get("fuel_start_l") for r in (stint_ or {}).get("laps") or []}
    for lp in laps:
        lp["fuel_start"] = fs.get(lp["lap"])


def stint(laps: list[dict], fuel_start: list, tank_l, fuel_effect: float) -> dict:
    """laps = the session's complete laps (lap, time, valid, fuel_used); fuel_start[i] = FuelLevel at the start of
    lap i (L or None)."""
    rows, clean = [], []
    for lp, fs in zip(laps, fuel_start):
        fu = lp.get("fuel_used")
        mean_fuel = None if fs is None else fs - (fu or 0.0) / 2
        corr = lp["time"] if mean_fuel is None else lp["time"] - fuel_effect * mean_fuel
        rows.append({"lap": lp["lap"], "time": round(lp["time"], 3),
                     "fuel_start_l": None if fs is None else round(float(fs), 2),
                     "corrected_time": round(float(corr), 3), "valid": bool(lp["valid"])})
        if lp["valid"] and fu is not None and 0.05 < fu < (tank_l or 1e9) / 2:
            clean.append(fu)
    out = {"fuel_per_lap_l": round(float(np.median(clean)), 3) if clean else None,
           "fuel_per_lap_max_l": round(float(max(clean)), 3) if clean else None,
           "tank_l": None if tank_l is None else round(float(tank_l), 2),
           "fuel_effect_s_per_l": fuel_effect, "laps": rows, "deg_s_per_lap": None, "deg_r2": None}
    vr = [r for r in rows if r["valid"]]
    if len(vr) >= 4:
        x = np.array([r["lap"] for r in vr], float)
        y = np.array([r["corrected_time"] for r in vr], float)
        if np.ptp(x) > 0:
            slope, icpt = np.polyfit(x, y, 1)
            ss = float(np.sum((y - y.mean()) ** 2))
            out["deg_s_per_lap"] = round(float(slope), 4)
            out["deg_r2"] = round(float(1 - np.sum((y - (slope * x + icpt)) ** 2) / ss), 3) if ss > 0 else None
    return out


# ------------------------------------------------------------------ driving technique per corner
TURNIN_FRAC = 0.30       # turn-in = steering above this share of the corner's max steering (brake point to apex)
BRAKE_ON_PCT = 2.0       # brake above this (%) counts as "on the brake" for trail braking and release
COAST_THR_PCT = 5.0      # throttle below this (%) with no brake counts as coasting
THR_PICKUP_PCT = 20.0    # throttle above this (%) counts as "back on the throttle"
ABS_ON = 0.5             # BrakeABSactive on the 2 m grid is interpolated 0..1


def _idx(m, step, n):
    return None if m is None else min(max(int(round(m / step)), 0), n - 1)


def technique(ser: dict, corners: list[dict]) -> list[dict | None]:
    """Per template corner, how the corner was driven: brake point and entry speed, peak brake, ABS share,
    brake at turn-in, trail-braking time, brake release before the apex, coasting, last downshift, apex gear / rpm /
    throttle / steering and the distance from the apex to throttle pick-up and to full throttle.

    Uses the lap's key points (ser['kp'], corners.key_points) so brake point, apex and full-throttle point are the same
    ones every other sheet and the live coach use. Distances in m, times in s, pedals in %, steering in degrees."""
    step = float(ser["step"])
    t = np.asarray(ser["t"], float)
    v, thr, brk = (np.asarray(ser[k], float) for k in ("v", "thr", "brk"))
    st = np.abs(np.asarray(ser["str"], float))
    gear = np.asarray(ser["gear"], float) if ser.get("gear") is not None else None
    rpm = np.asarray(ser["rpm"], float) if ser.get("rpm") is not None else None
    absa = np.asarray(ser["abs"], float) if ser.get("abs") is not None else None
    n = len(t)
    dt = np.diff(t, append=t[-1])
    kps = ser.get("kp") or []
    out = []
    for i in range(len(corners)):
        kp = kps[i] if i < len(kps) else None
        if not kp or kp[1] is None:
            out.append(None)
            continue
        ka = _idx(kp[1], step, n)
        r = {"apex_m": round(ka * step), "min_kmh": round(float(v[ka]), 1),
             "gear": None if gear is None else int(gear[ka]), "rpm": None if rpm is None else int(round(rpm[ka])),
             "thr_apex": round(float(thr[ka])), "steer_apex": round(float(st[ka]))}
        ub = _idx(corners[i + 1]["apex_m"], step, n) if i + 1 < len(corners) else n - 1
        kt = _idx(kp[2], step, n)
        r["full_m"] = None if kt is None else round((kt - ka) * step)
        j = next((j for j in range(ka, ub + 1) if thr[j] > THR_PICKUP_PCT), None)
        r["thr20_m"] = None if j is None else round((j - ka) * step)
        kb = _idx(kp[0], step, n)
        if kb is not None and kb < ka:
            w = np.arange(kb, ka + 1)
            smax = max(float(st[w].max()), 1.0)
            steer_on = st[w] > TURNIN_FRAC * smax
            on = brk[w] > BRAKE_ON_PCT
            ti = w[steer_on][0] if steer_on.any() else None
            rel = int(w[on][-1]) if on.any() else kb
            r.update(brake_m=round(kb * step), entry_kmh=round(float(v[kb]), 1), peak_brk=round(float(brk[w].max())),
                     abs_pct=None if absa is None or not on.any() else round(float((absa[w][on] > ABS_ON).mean() * 100)),
                     brk_turnin=None if ti is None else round(float(brk[ti])),
                     trail_s=round(float(dt[w][on & steer_on].sum()), 2),
                     release_m=round((ka - rel) * step))
            # coasting: from the brake release to throttle pick-up, time with no brake and (almost) no throttle
            jp = next((j for j in range(rel, ub + 1) if thr[j] > THR_PICKUP_PCT), None)
            if jp is not None and jp > rel:
                q = np.arange(rel, jp)
                r["coast_s"] = round(float(dt[q][(thr[q] < COAST_THR_PCT) & (brk[q] < BRAKE_ON_PCT)].sum()), 2)
            else:
                r["coast_s"] = 0.0 if jp is not None else None
            if gear is not None:
                ds = np.flatnonzero(np.diff(gear[kb:ka + 1]) < 0)
                r["down_m"] = round((ka - (kb + int(ds[-1]) + 1)) * step) if ds.size else None
        out.append(r)
    return out


# ------------------------------------------------------------------ optimal upshift from full-throttle data
SHIFT_BIN_KMH = 5.0       # speed bin (km/h) for acceleration vs speed per gear
SHIFT_MIN_N = 8           # grid points per bin and gear before a bin counts
SHIFT_ACC_PCT = 80        # percentile of long. acceleration in a bin (a clean pull, not traffic or kerbs)
SHIFT_MAX_STEER_DEG = 20  # straight-ish only (deg): cornering eats grip, not engine force
SHIFT_TIE_G = 0.02        # band around the optimum where both gears pull within this (g) of each other: no real loss
SHIFT_MARGIN_RPM = 300    # an upshift this far (rpm) below / above that band is early / late


def shift_curve(series: list[dict]) -> dict:
    """Acceleration vs speed per gear from one session's full-throttle running (all complete laps).
    {gear: {"r": rpm per km/h, "rmax": highest rpm seen, "acc": {bin_kmh: [g at SHIFT_ACC_PCT, n]}}}.
    Stored in the session meta (and so in the library) so the optimum can pool every session of the car."""
    rows = []
    for s in series:
        try:
            v, thr, brk, g, rpm, lon = (np.asarray(s[k], float) for k in ("v", "thr", "brk", "gear", "rpm", "longg"))
            st = np.abs(np.asarray(s["str"], float))
        except (KeyError, TypeError, ValueError):
            continue
        m = (thr >= 98) & (brk < BRAKE_ON_PCT) & (v > 40) & (st < SHIFT_MAX_STEER_DEG) & (g >= 1)
        for k in np.flatnonzero(np.diff(g) != 0):   # drop the points around a gear change (ignition cut, clutch)
            m[max(0, k - 2):k + 6] = False
        rows.append(np.c_[v[m], g[m], rpm[m], lon[m]])
    if not rows:
        return {}
    a = np.vstack(rows)
    out = {}
    for gi in sorted({int(x) for x in a[:, 1]}):
        s = a[a[:, 1] == gi]
        if len(s) < 3 * SHIFT_MIN_N:
            continue
        acc = {}
        for lo in np.arange(np.floor(s[:, 0].min() / SHIFT_BIN_KMH) * SHIFT_BIN_KMH, s[:, 0].max(), SHIFT_BIN_KMH):
            q = s[(s[:, 0] >= lo) & (s[:, 0] < lo + SHIFT_BIN_KMH), 3]
            if len(q) >= SHIFT_MIN_N:
                acc[str(int(lo))] = [round(float(np.percentile(q, SHIFT_ACC_PCT)), 4), int(len(q))]
        out[str(gi)] = {"r": round(float(np.median(s[:, 2] / s[:, 0])), 3), "rmax": int(np.percentile(s[:, 2], 99)), "acc": acc}
    return out


def upshift_optimum(curves: list[dict], redline: float | None = None) -> dict:
    """Best upshift rpm per gear from pooled shift curves of one car: shift where the next gear's acceleration at the
    same speed overtakes the current gear's. If the current gear still pulls harder at the top of the measured overlap,
    the best is as late as possible (the limiter). {"gears": {"2": {"rpm", "kind": "cross" | "limiter", "kmh", "lo", "hi"}},
    lo / hi = the rpm band where both gears pull within SHIFT_TIE_G of each other (shifting anywhere in it costs ~nothing),
    "sessions": n}; gears without overlapping data are left out (the shift-light rule applies to them)."""
    pool: dict = {}
    used = 0
    for c in curves:
        if not c:
            continue
        used += 1
        for g, e in c.items():
            p = pool.setdefault(g, {"r": [], "rmax": 0, "acc": {}})
            p["r"].append(e["r"])
            p["rmax"] = max(p["rmax"], e["rmax"])
            for b, (val, nn) in e["acc"].items():
                s = p["acc"].setdefault(int(b), [0.0, 0])
                s[0] += val * nn
                s[1] += nn
    gears = {}
    for g in sorted(pool, key=int):
        nx = str(int(g) + 1)
        if nx not in pool:
            continue
        a1 = {b: s[0] / s[1] for b, s in pool[g]["acc"].items()}
        a2 = {b: s[0] / s[1] for b, s in pool[nx]["acc"].items()}
        common = sorted(set(a1) & set(a2))
        if not common:
            continue
        r = float(np.median(pool[g]["r"]))
        diff = [a1[b] - a2[b] for b in common]   # > 0: the current gear pulls harder

        def at(level, diff=diff, common=common):
            """Speed (km/h) where diff first falls to `level`, interpolated between bin centres; None if never."""
            k = next((k for k, x in enumerate(diff) if x <= level), None)
            if k is None:
                return None
            if k == 0:
                return common[0] + SHIFT_BIN_KMH / 2
            x0, x1 = diff[k - 1] - level, diff[k] - level
            return common[k - 1] + SHIFT_BIN_KMH / 2 + (common[k] - common[k - 1]) * x0 / (x0 - x1)

        lim = max(pool[g]["rmax"], redline or 0)
        best, lo, hi = at(0.0), at(SHIFT_TIE_G), at(-SHIFT_TIE_G)
        if best is None:   # the lower gear still pulls harder at the fastest common speed: use all of it
            gears[g] = {"rpm": int(round(lim, -1)), "kind": "limiter", "kmh": int(common[-1] + SHIFT_BIN_KMH),
                        "lo": int(round(lo * r, -1)) if lo else None, "hi": int(round(lim, -1))}
            continue
        gears[g] = {"rpm": int(round(best * r, -1)), "kind": "cross", "kmh": int(round(best)),
                    "lo": int(round((lo or best) * r, -1)), "hi": int(round(min(hi * r, lim) if hi else lim, -1))}
    return {"gears": gears, "sessions": used}


def rate_upshifts(shifts: list[dict], opt: dict | None, shift_rpm=None, redline=None, blink=None) -> dict:
    """Marks every upshift 'early' / 'late' / '' (shift['cls']) against the measured optimum of its gear and returns
    {up_early, up_late, rule}. Early / late = more than SHIFT_MARGIN_RPM outside the no-loss band (lo..hi). Gears without a measured optimum keep the old shift-light rule (early: at >= 90 %
    throttle more than 200 rpm under the shift light; late: at the redline or over the blink rpm), because the light
    alone flagged correct shifts at the limiter as late. With a 'limiter' optimum no upshift is late."""
    gears = (opt or {}).get("gears") or {}
    early = late = 0
    measured = False
    for s in shifts:
        if s["to"] <= s["from"]:
            continue
        o = gears.get(str(s["from"]))
        cls = ""
        if o:
            measured = True
            if s["thr"] >= EARLY_MIN_THR and s["rpm"] < (o.get("lo") or o["rpm"]) - SHIFT_MARGIN_RPM:
                cls = "early"
            elif o["kind"] == "cross" and s["rpm"] > (o.get("hi") or o["rpm"]) + SHIFT_MARGIN_RPM:
                cls = "late"
        elif shift_rpm and s["thr"] >= EARLY_MIN_THR and s["rpm"] < shift_rpm - EARLY_MARGIN_RPM:
            cls = "early"
        elif (redline and s["rpm"] >= redline) or (blink and s["rpm"] > blink):
            cls = "late"
        s["cls"] = cls
        early += cls == "early"
        late += cls == "late"
    return {"up_early": early, "up_late": late, "rule": "measured" if measured else "shift light"}


# ------------------------------------------------------------------ gear choice across laps and sessions
GEAR_MIN_LAPS = 2        # clean laps per gear before a gear is compared
GEAR_MIN_GAIN_S = 0.05   # median corner-time difference (s) worth a suggestion
GEAR_TIE_S = 0.02        # a gear within this many seconds of the fastest median counts as "not slower" (lap-to-lap noise)


def robust_gear(best_gear, choice: dict | None):
    """Target gear for a practice plan. The single best segment may have happened in a gear the driver almost never uses
    (VIR T1: one best piece in 1st, 102 clean laps in 2nd, 2nd faster by median), so its gear counts only if it has
    GEAR_MIN_LAPS clean laps and is not slower by median than the fastest gear (GEAR_TIE_S tolerance). Otherwise: the
    gear with the fastest median among those with enough laps (more laps wins a tie), else the most used gear.
    `choice` = one entry of gear_choice(); without history the best segment's gear stays."""
    gears = (choice or {}).get("gears") or []
    if not gears:
        return best_gear
    enough = [g for g in gears if g["laps"] >= GEAR_MIN_LAPS]
    if not enough:
        return max(gears, key=lambda g: g["laps"])["gear"]
    fast = min(enough, key=lambda g: (round(g["t"] / GEAR_TIE_S), -g["laps"]))
    own = next((g for g in enough if g["gear"] == best_gear), None)
    if own is not None and own["t"] <= min(g["t"] for g in enough) + GEAR_TIE_S:
        return best_gear
    return fast["gear"]


def gear_choice(sessions: list[dict], corners: list[dict], sig) -> list[dict | None]:
    """Per corner: the apex gears the driver used on clean laps across the given sessions (library session records of
    one track, car and driver with the same corner template), each with laps, median corner time and median distance
    from the apex to full throttle, plus the better gear when one is clearly faster. Corner time is the segment time
    (brake point to the next brake point), so a better exit counts. Medians across sessions mix pace, so this is a
    hint from the driver's own history, not a controlled test."""
    per = [{} for _ in corners]
    for m in sessions:
        ct = m.get("ct") or {}
        if ct.get("sig") != sig:
            continue
        for row in ct.get("laps") or []:
            if not row.get("clean"):
                continue
            for i, kp in enumerate(row.get("kp") or []):
                if i >= len(per) or i >= len(row["t"]) or not kp or kp[4] is None:
                    continue
                e = per[i].setdefault(int(kp[4]), {"t": [], "full": []})
                e["t"].append(row["t"][i])
                if kp[2] is not None and kp[1] is not None:
                    e["full"].append(kp[2] - kp[1])
    out = []
    for e in per:
        if not e:
            out.append(None)
            continue
        gears = [{"gear": g, "laps": len(x["t"]), "t": round(float(np.median(x["t"])), 3),
                  "full_m": None if not x["full"] else round(float(np.median(x["full"])))} for g, x in sorted(e.items())]
        ok = sorted((g for g in gears if g["laps"] >= GEAR_MIN_LAPS), key=lambda g: g["t"])
        best = None
        if len(ok) >= 2 and ok[1]["t"] - ok[0]["t"] >= GEAR_MIN_GAIN_S:
            best = {"gear": ok[0]["gear"], "vs": ok[1]["gear"], "gain_s": round(ok[1]["t"] - ok[0]["t"], 3)}
        out.append({"gears": gears, "best": best})
    return out
