"""Best segments per (track, car, driver), stitched laps, focus lists / practice plans, session tables.

Store: <reports>/library/segbest/<track>__<car>__<driver>.json
    {track_id, car, car_class, driver, sig, step, track_len_m, segments: {"<n>": {
        time, lap_id, session_slug, lap, date, sort_key, v0, v1, i0, i1, kp, targets, ch:{channel: slice}}}}
The slice of every channel covers the 2 m grid samples i0 <= k < i1 inside the corner segment; ch.t is relative to
the segment start.  `sig` is the corner template's fingerprint: a different template drops the store.

Everything derived (stitched lap, plans, theoretical best) is recomputed from the store on every run.
"""
from __future__ import annotations

import json
import math
import re
from datetime import datetime
from pathlib import Path

import numpy as np

import analysis
import corners as corner_mod

SLICE_CH = ("t", "v", "thr", "brk", "str", "gear", "rpm", "latg", "longg", "abs", "x", "y", "strpct", "cg", "beta", "us", "kerb", "ffb")
LOSS_MIN_S = 0.10        # a corner "loses" time in a session if the median clean-lap loss exceeds this ...
LOSS_SIGMA = 1.0         # ... and this many within-session SDs of that corner
LOSS_SESSIONS = 3        # ... looked at over the last 3 sessions of the car + driver
LOSS_NEED = 2            # ... in at least 2 of them
TOP_FOCUS = 3            # at most this many focus corners (plan page and workbook)


def _slug(text) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:80] or "x"


def key_name(tid, car, driver) -> str:
    return f"{_slug(tid)}__{_slug(car)}__{_slug(driver)}"


def plan_key(car, driver) -> str:
    return f"{car}|{driver}"


def atomic_write(path: Path, text: str):
    """Write to a temp file, then os.replace: a crash never leaves a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    corner_mod.replace_file(tmp, path)   # retries while a reader holds the file (Windows)


def _keep_faster(segs: dict, entries, corners) -> bool:
    """For every corner keep the fastest segment of segs and the laps in entries [(rec, series, corner times, key points)].
    Updates segs in place; True if anything changed."""
    changed = False
    for rec, ser, ct, kp in entries:
        for i, c in enumerate(corners):
            key = str(c["n"])
            cur = segs.get(key)
            if cur is not None and cur["time"] <= ct[i]:
                continue
            seg = make_segment(ser, c, (kp or [None] * len(corners))[i], ct[i], rec)
            if seg:
                segs[key] = seg
                changed = True
    return changed


def _interp_at(ser_x, ser_y, x):
    return float(np.interp(x, ser_x, ser_y))


# ------------------------------------------------------------------ segment slicing
def grid_range(c, step, n):
    i0 = int(math.ceil(c["seg_start_m"] / step - 1e-9))
    i1 = int(math.ceil(c["seg_end_m"] / step - 1e-9))
    return min(i0, n), min(i1, n)


def make_segment(ser: dict, c: dict, kp, seg_time, rec) -> dict | None:
    step = float(ser["step"])
    t = np.asarray(ser["t"], float)
    n = len(t)
    i0, i1 = grid_range(c, step, n)
    if i1 - i0 < 2:
        return None
    grid = np.arange(n) * step
    L = float(ser.get("track_len_m") or n * step)
    t0 = _interp_at(grid, t, c["seg_start_m"])
    v = np.asarray(ser["v"], float)
    vx = np.append(grid, L)
    vv = np.append(v, v[-1])
    ch = {}
    for name in SLICE_CH:
        a = ser.get(name)
        if a is None or len(a) != n:
            continue
        sl = a[i0:i1]
        if name == "t":
            sl = [round(float(x) - t0, 4) for x in sl]
        ch[name] = list(sl)
    kp = list(kp) if kp else [None] * 5
    seg = {
        "time": round(float(seg_time), 4), "lap_id": rec["id"], "session_slug": rec["session_slug"], "lap": rec["lap"],
        "date": rec["date"], "sort_key": rec["sort_key"],
        "v0": round(_interp_at(vx, vv, c["seg_start_m"]), 2), "v1": round(_interp_at(vx, vv, c["seg_end_m"]), 2),
        "i0": i0, "i1": i1, "kp": kp, "ch": ch,
    }
    seg["targets"] = targets_from(ser, c, kp, t, v, step)
    return seg


def targets_from(ser, c, kp, t, v, step) -> dict:
    """Key points of one lap's corner as practice targets."""
    n = len(t)
    grid = np.arange(n) * step
    bm, am, tm, ak = (kp + [None] * 5)[:4]
    gear = (kp + [None] * 5)[4]
    i0, i1 = grid_range(c, step, n)
    seg_v = v[i0:i1]
    out = {"brake_m": bm, "apex_kmh": ak, "gear": gear, "thr_after_apex_s": None,
           "entry_kmh": None, "exit_kmh": None, "min_kmh": round(float(seg_v.min()), 1) if len(seg_v) else None}
    if am is not None and tm is not None and tm >= am:
        out["thr_after_apex_s"] = round(_interp_at(grid, t, tm) - _interp_at(grid, t, am), 2)
    out["entry_kmh"] = round(_interp_at(grid, v, bm if bm is not None else c["seg_start_m"]), 1)
    out["exit_kmh"] = round(_interp_at(grid, v, tm if tm is not None else min(c["seg_end_m"], grid[-1])), 1)
    return out


# ------------------------------------------------------------------ the store
class SegmentStore:
    def __init__(self, directory: Path):
        self.dir = Path(directory)

    def path(self, tid, car, driver) -> Path:
        return self.dir / f"{key_name(tid, car, driver)}.json"

    def load(self, tid, car, driver) -> dict | None:
        p = self.path(tid, car, driver)
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def docs(self):
        for p in sorted(self.dir.glob("*.json")):
            try:
                yield json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue

    def save(self, doc):
        atomic_write(self.path(doc["track_id"], doc["car"], doc["driver"]), json.dumps(doc, separators=(",", ":")))

    def drop_sessions(self, slugs):
        slugs = set(slugs)
        if not slugs or not self.dir.exists():
            return
        for p in list(self.dir.glob("*.json")):
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            segs = {k: s for k, s in doc["segments"].items() if s["session_slug"] not in slugs}
            if len(segs) != len(doc["segments"]):
                if segs:
                    doc["segments"] = segs
                    self.save(doc)
                else:
                    p.unlink(missing_ok=True)

    def update(self, meta: dict, corners: list[dict], entries: list):
        """entries = [(lap_rec, series, corner_times, kp)] of the session's clean valid laps."""
        if not corners or not entries:
            return
        tid, car, driver = meta["track_id"], meta["car"], meta["driver"]
        sig = corner_mod.template_sig(corners)
        doc = self.load(tid, car, driver)
        if doc is None or doc.get("sig") != sig or doc.get("step") != entries[0][1].get("step"):
            doc = {"track_id": tid, "car": car, "car_class": meta.get("car_class"), "driver": driver, "sig": sig,
                   "step": entries[0][1].get("step"), "track_len_m": meta.get("track_len_m"), "segments": {}}
        doc["car_class"] = meta.get("car_class")
        changed = _keep_faster(doc["segments"], entries, corners)
        if changed or not self.path(tid, car, driver).exists():
            self.save(doc)

    def theoretical(self, tid, car, driver, corners) -> float | None:
        doc = self.load(tid, car, driver)
        if not doc or not corners or doc.get("sig") != corner_mod.template_sig(corners):
            return None
        segs = doc["segments"]
        if any(str(c["n"]) not in segs for c in corners):
            return None
        return round(sum(segs[str(c["n"])]["time"] for c in corners), 3)


# ------------------------------------------------------------------ stitching
def _stitch_picks(picks, corners, step, L, base: dict, track_meta: dict, pb_time=None):
    """picks = [(segment, driver)] in corner order -> a reference-lap dict of a virtual lap (series + segment sources).
    base supplies id, car, car_class, driver, session_type, tags, kind ...; the segment sources are listed in
    stitched.segments (with the driver of each) and the speed jump at every join in stitched.boundary_dv_kmh."""
    chs = [s for s, _ in picks]
    names = [n for n in SLICE_CH if all(n in s["ch"] for s in chs)]
    ser = {n: [] for n in names}
    off, details, dv = 0.0, [], []
    for c, (s, drv) in zip(corners, picks):
        if "t" not in names:
            break
        ser["t"] += [round(off + x, 3) for x in s["ch"]["t"]]
        for n in names:
            if n != "t":
                ser[n] += s["ch"][n]
        off += s["time"]
        details.append({"n": c["n"], "lap_id": s["lap_id"], "date": s["date"], "time": round(s["time"], 3),
                        "session_slug": s["session_slug"], "lap": s["lap"], "driver": drv})
    for j in range(len(chs)):
        dv.append(round(chs[(j + 1) % len(chs)]["v0"] - chs[j]["v1"], 1))
    total = round(sum(d["time"] for d in details), 3)   # exactly the sum of the listed (ms-rounded) segment times
    if pb_time is not None:                             # ms rounding must never put it above a real lap
        total = min(total, math.floor(pb_time * 1000) / 1000)
    ser.update({"step": step, "track_len_m": L})
    last = max(chs, key=lambda s: s["sort_key"])
    ref = {
        "lap": None, "time": total, "sectors": [], "flags": [], "complete": True, "valid": True,
        "track_id": base["track_id"], "track": track_meta.get("track"), "track_config": track_meta.get("track_config"),
        "track_len_m": L, "date": last["date"], "sort_key": last["sort_key"], "session_slug": None,
        "has_series": True, "top_speed": round(max(ser["v"]), 1), "min_speed": round(min(ser["v"]), 1),
        "stitched": {"segments": details, "boundary_dv_kmh": dv},
        "series": ser, "step": step, "setup": {}, "setup_name": "",
    }
    ref.update(base)
    try:   # key points / input quality of the joined lap itself (cut from real laps at the same distances)
        ser["kp"] = corner_mod.key_points(ser, corners)
        ser["iq"] = analysis.input_quality(ser, corners)
    except Exception:
        pass
    return ref


def stitch(doc: dict, corners: list[dict], track_meta: dict, pb_time: float | None = None) -> dict | None:
    """The all-time optimal lap of one (track, car, driver): best segment of every corner, or None if one is missing."""
    segs = doc["segments"]
    if not corners or any(str(c["n"]) not in segs for c in corners) or doc.get("sig") != corner_mod.template_sig(corners):
        return None
    picks = [(segs[str(c["n"])], doc["driver"]) for c in corners]
    base = {"id": f"stitched-{key_name(doc['track_id'], doc['car'], doc['driver'])}", "track_id": doc["track_id"],
            "car": doc["car"], "car_class": doc.get("car_class"), "driver": doc["driver"], "session_type": "Optimal",
            "kind": "alltime", "tags": ["Optimal · all-time", f"{doc['driver']}'s optimal"]}
    return _stitch_picks(picks, corners, doc["step"], doc["track_len_m"], base, track_meta, pb_time)


def session_optimal(meta: dict, slug: str, corners: list[dict], entries: list, track_meta: dict | None = None) -> dict | None:
    """Optimal lap of ONE session: the best segment of every corner among the session's clean valid laps
    (entries = [(lap_rec, series, corner_times, kp)]).  Needs at least two laps.  time = sum of the best segments."""
    if not corners or len(entries) < 2:
        return None
    segs: dict = {}
    _keep_faster(segs, entries, corners)
    if len(segs) != len(corners):
        return None
    pb = min(rec["time"] for rec, *_ in entries)
    picks = [(segs[str(c["n"])], meta["driver"]) for c in corners]
    base = {"id": f"optimal-{slug}", "track_id": meta["track_id"], "car": meta["car"], "car_class": meta.get("car_class"),
            "driver": meta["driver"], "session_type": "Optimal", "kind": "session", "session_slug": slug,
            "tags": ["Optimal · session"]}
    step = entries[0][1].get("step")
    return _stitch_picks(picks, corners, step, meta["track_len_m"], base, track_meta or {"track": meta.get("track"), "track_config": meta.get("track_config")}, pb)


def ultimate(docs: list[dict], corners: list[dict], track_meta: dict, pb_time: float | None = None) -> dict | None:
    """'Ultimate' lap of one car on one track: the best segment of every corner of ANY driver (docs = segbest docs of
    that car, one per driver).  Each segment keeps the driver it came from."""
    docs = [d for d in docs if corners and d.get("sig") == corner_mod.template_sig(corners)]
    if len({d["driver"] for d in docs}) < 2:
        return None
    picks = []
    for c in corners:
        cand = [(d["segments"][str(c["n"])], d["driver"]) for d in docs if str(c["n"]) in d["segments"]]
        if not cand:
            return None
        picks.append(min(cand, key=lambda q: q[0]["time"]))
    d0 = docs[0]
    base = {"id": f"ultimate-{key_name(d0['track_id'], d0['car'], 'all')}", "track_id": d0["track_id"], "car": d0["car"],
            "car_class": d0.get("car_class"), "driver": "All drivers", "session_type": "Ultimate", "kind": "ultimate",
            "ultimate": True, "tags": ["Ultimate · all drivers", f"{d0['car']} ultimate"]}
    return _stitch_picks(picks, corners, d0["step"], d0["track_len_m"], base, track_meta, pb_time)


# ------------------------------------------------------------------ per-session tables, losses, plans
def _median(xs):
    xs = sorted(xs)
    n = len(xs)
    return None if not n else (xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2)


def session_corner_stats(rec: dict, sig: str, n_corners: int):
    """(corner_best, corner_median, per-lap list) of one library session record, or None if it has no matching data."""
    ct = rec.get("ct")
    if not ct or ct.get("sig") != sig:
        return None
    laps = [l["t"] for l in ct["laps"] if len(l["t"]) == n_corners]
    if not laps:
        return None
    cols = list(zip(*laps))
    return [round(min(c), 3) for c in cols], [round(_median(c), 3) for c in cols], laps


def _lap_rows(rec: dict, sig: str, n_corners: int):
    """Clean laps of one library session record: [(lap, [segment times], [kp per corner] or None)], plus counts
    {total, clean, slow, invalid}.  'Clean' = laps[].clean written by ibt_report (valid and <= CLEAN_PCT of the best)."""
    ct = rec.get("ct")
    if not ct or ct.get("sig") != sig:
        return None
    rows = [l for l in ct["laps"] if len(l["t"]) == n_corners]
    if not rows:
        return None
    best = min(sum(l["t"]) for l in rows)
    clean = []
    for l in rows:
        ok = l["clean"] if "clean" in l else sum(l["t"]) <= 1.05 * best
        if ok:
            clean.append((l["lap"], l["t"], l.get("kp")))
    ll = rec.get("lap_list") or []
    total = len(ll) or len(rows)
    invalid = sum(1 for x in ll if not x.get("valid"))
    return clean, {"total": total, "clean": len(clean), "invalid": invalid, "slow": max(0, total - invalid - len(clean))}


def _rng(vals, rnd):
    vals = [v for v in vals if v is not None]
    if not vals:
        return None
    lo, hi = min(vals), max(vals)
    return [rnd(lo), rnd(hi)]


# ---------------------------------------------------------------- one headline per focus corner (typical laps vs your best piece)
# Direction each metric must have (typical - best) for its headline to be true; _headline_ok() is the self-check.
_HL_DIR = {"brake_late": -1, "brake_early": 1, "apex": -1, "thr": 1, "flat": -1, "carry": -1, "exit_thr": 1, "exit_apex": -1}


def _r5(v: float) -> int:
    return max(5, int(5 * round(v / 5)))


def _typ(vals):
    vals = [v for v in vals if v is not None]
    return _median(vals) if vals else None


def _full(q):
    return q[2] - q[1] if q and q[1] is not None and q[2] is not None and q[2] >= q[1] else None


def _headline_ok(e: dict) -> bool:
    """The numbers printed under a headline must show the driver worse in exactly the thing it names (typical lap vs best piece)."""
    d = _HL_DIR.get(e.get("headline_kind"))
    t, b = e.get("typ"), e.get("best")
    return d is not None and t is not None and b is not None and (t - b) * d > 0


def make_headline(i, c, kink, kps, rows_prev, bkp, bprev, corners) -> dict | None:
    """Concrete, input-level headline for one focus corner, or None (no clear cause).  Floors are noise limits: 10 m brake point,
    3 km/h apex speed, 8 m throttle point (6 m / 2.5 km/h for the exit before a kink).  {cN} is the label of corner n, filled in by whoever
    shows it.  A kink whose gap is not explained by lifting / lower speed in it or by a worse exit of the corner before is a slipstream:
    returns {'slipstream': True} (not a driving loss)."""
    n = c["n"]
    typ_brake, typ_apex, typ_full = _typ([q[0] for q in kps]), _typ([q[3] for q in kps]), _typ([_full(q) for q in kps])
    bb, ba, bf = bkp[0], bkp[3], _full(bkp)
    if kink:
        prev = corners[i - 1] if i else corners[-1]
        slow = (ba - typ_apex) if (typ_apex is not None and ba is not None) else None
        nb = sum(1 for q in kps if q[0] is not None)
        if kps and slow is not None and nb * 2 >= len(kps) and slow >= 2:
            return {"headline": "Stay flat through {c%d}" % n, "headline_kind": "flat", "typ": round(typ_apex, 1), "best": ba,
                    "evidence": "On %d of %d recent clean laps you braked or lifted here: speed at the apex %.0f km/h on a typical lap, %.0f km/h on your best piece." % (nb, len(kps), typ_apex, ba)}
        if slow is not None and slow >= 3:
            return {"headline": "Carry more speed through {c%d}" % n, "headline_kind": "carry", "typ": round(typ_apex, 1), "best": ba,
                    "evidence": "Speed at the apex: %.0f km/h on a typical lap, %.0f km/h on your best piece." % (typ_apex, ba)}
        pf, pa = _typ([_full(q) for q in rows_prev]), _typ([q[3] for q in rows_prev])
        bpf = _full(bprev)
        if pf is not None and bpf is not None:
            if pf - bpf >= 6:
                return {"headline": "Get on full throttle about %d m sooner out of {c%d}, into the {c%d} kink" % (_r5(pf - bpf), prev["n"], n), "headline_kind": "exit_thr",
                        "prev_n": prev["n"], "typ": round(pf, 1), "best": round(bpf, 1),
                        "evidence": "Full throttle after the {c%d} apex: %.0f m on a typical lap, %.0f m on your best piece." % (prev["n"], pf, bpf)}
            if pa is not None and bprev[3] is not None and bprev[3] - pa >= 2.5:
                return {"headline": "Carry about %d km/h more through {c%d}, into the {c%d} kink" % (round(bprev[3] - pa), prev["n"], n), "headline_kind": "exit_apex",
                        "prev_n": prev["n"], "typ": round(pa, 1), "best": round(bprev[3], 1),
                        "evidence": "Speed at the {c%d} apex: %.0f km/h on a typical lap, %.0f km/h on your best piece." % (prev["n"], pa, bprev[3])}
            return {"slipstream": True, "prev_n": prev["n"]}
        return None
    cands = []
    if typ_brake is not None and bb is not None:
        d = typ_brake - bb
        if d <= -10:
            cands.append((-d / 10, {"headline": "Brake about %d m later at {c%d}" % (_r5(-d), n), "headline_kind": "brake_late", "typ": round(typ_brake), "best": round(bb),
                                    "evidence": "Brake point: %.0f m on a typical lap, %.0f m on your best piece (metres from the start line)." % (typ_brake, bb)}))
        elif d >= 10:
            cands.append((d / 10, {"headline": "Brake about %d m earlier at {c%d}" % (_r5(d), n), "headline_kind": "brake_early", "typ": round(typ_brake), "best": round(bb),
                                   "evidence": "Brake point: %.0f m on a typical lap, %.0f m on your best piece (metres from the start line)." % (typ_brake, bb)}))
    if typ_apex is not None and ba is not None and ba - typ_apex >= 3:
        cands.append(((ba - typ_apex) / 3, {"headline": "Carry about %d km/h more through {c%d}" % (round(ba - typ_apex), n), "headline_kind": "apex", "typ": round(typ_apex, 1), "best": ba,
                                           "evidence": "Speed at the apex: %.0f km/h on a typical lap, %.0f km/h on your best piece." % (typ_apex, ba)}))
    if typ_full is not None and bf is not None and typ_full - bf >= 8:
        cands.append(((typ_full - bf) / 8, {"headline": "Get on full throttle about %d m sooner after the {c%d} apex" % (_r5(typ_full - bf), n), "headline_kind": "thr", "typ": round(typ_full, 1), "best": round(bf, 1),
                                           "evidence": "Full throttle after the apex: %.0f m on a typical lap, %.0f m on your best piece." % (typ_full, bf)}))
    return max(cands, key=lambda x: x[0])[1] if cands else None


def build_plan(sessions: list[dict], doc: dict, corners: list[dict], sig: str, kinds: list | None = None):
    """sessions = library session records of one (track, car, driver). Returns (plan dict or None, guide list).
    Focus rule (clean laps only): loss_c(session) = median(clean segment time) - best clean segment of the OTHER sessions
    (own best if there is only one session: a hint).  Flag if loss_c > max(LOSS_MIN_S, LOSS_SIGMA * sigma_c) in LOSS_NEED of the
    last LOSS_SESSIONS sessions (all of them if fewer); sigma_c = pooled within-session SD over clean laps.  Rank by loss / sigma."""
    segs = doc["segments"]
    nc = len(corners)
    kinds = kinds or ["corner"] * nc
    guide = []
    gc = analysis.gear_choice(sessions, corners, sig)   # the driver's gear history decides the target gear, not one lucky segment
    for i, c in enumerate(corners):
        sg = segs[str(c["n"])]
        tg = dict(sg["targets"])
        if tg.get("gear") is not None:
            tg["gear"] = analysis.robust_gear(tg["gear"], gc[i])
        guide.append({"n": c["n"], "label": c["label"], "name": c.get("name"), "apex_m": round(c["apex_m"]), "best_time": round(sg["time"], 3),
                      "source": {"session_slug": sg["session_slug"], "lap": sg["lap"], "date": sg["date"]},
                      "targets": tg})
    data = []
    for s in sorted(sessions, key=lambda r: r["sort_key"]):
        lr = _lap_rows(s, sig, nc)
        if lr and lr[0]:
            data.append((s, lr[0], lr[1]))
    if not data:
        return None, guide
    mats = [np.array([l[1] for l in d[1]], float) for d in data]
    # pooled within-session SD per corner
    num, den = np.zeros(nc), 0
    for m in mats:
        if len(m) >= 2:
            num += (len(m) - 1) * m.var(axis=0, ddof=1)
            den += len(m) - 1
    sigma = np.sqrt(num / den) if den else np.zeros(nc)
    loss_rows = []
    for k, m in enumerate(mats):
        others = [x for j, x in enumerate(mats) if j != k]
        ref = np.min(np.vstack(others), axis=0) if others else m.min(axis=0)
        loss_rows.append(np.median(m, axis=0) - ref)
    idx = list(range(len(data)))[-LOSS_SESSIONS:]
    last = [loss_rows[k] for k in idx]
    n_s = len(last)
    is_hint = n_s < LOSS_SESSIONS
    need = LOSS_NEED if n_s >= LOSS_SESSIONS else n_s
    # three best clean laps per corner (all sessions) for the target ranges
    allrows = [(l[1], l[2]) for d in data for l in d[1]]
    foc, notes, suppressed = [], [], 0
    lapkp = {(d[0].get("slug"), row[0]): row[2] for d in data for row in d[1] if row[2]}   # kp of every clean lap: the exit of the corner before a kink, read on the best-piece lap
    for i, c in enumerate(corners):
        thr = max(LOSS_MIN_S, LOSS_SIGMA * float(sigma[i]))
        losses = [float(r[i]) for r in last]
        n_loss = sum(1 for x in losses if x > thr)
        if n_loss < need:
            continue
        mean_loss = float(np.mean(losses))
        ratio = mean_loss / max(float(sigma[i]), 0.02)
        kink = kinds[i] == "kink"
        tg = dict(guide[i]["targets"])
        e = {"n": c["n"], "label": c["label"], "apex_m": round(c["apex_m"]), "mean_loss": round(mean_loss, 3), "loss": round(mean_loss, 3),
             "sessions_with_loss": n_loss, "n_sessions": n_s, "is_hint": is_hint, "sigma": round(float(sigma[i]), 3),
             "ratio": round(ratio, 2), "kink": kink}
        if c.get("name"):
            e["name"] = c["name"]
        if kink:   # flat-out kink: the loss sits on the straight after it, i.e. in the exit of the previous corner
            prev = corners[i - 1] if i else corners[-1]
            e["from_prev"] = prev["label"]
            for k_ in ("brake_m", "apex_kmh", "gear", "thr_after_apex_s"):
                tg[k_] = None
        else:
            best3 = sorted((r for r in allrows if r[1] and r[1][i] and r[1][i][3] is not None), key=lambda r: r[0][i])[:3]
            e["range3"] = {"n": len(best3),
                           "apex_kmh": _rng([r[1][i][3] for r in best3], lambda v: int(5 * round(v / 5))),
                           "brake_before_apex_m": _rng([(r[1][i][1] - r[1][i][0]) if r[1][i][0] is not None and r[1][i][1] is not None else None for r in best3],
                                                       lambda v: int(5 * round(v / 5)))}
            tg["apex_to_brake_m"] = (round(c["apex_m"] - tg["brake_m"], 0) if tg.get("brake_m") is not None else None)
        e["targets"] = tg
        # ONE headline per focus corner, decided from what repeats over the recent sessions; the plan page and the workbook's Next step print it verbatim
        kps = [row[2][i] for k in idx for row in data[k][1] if row[2] and row[2][i]]
        sgi = segs[str(c["n"])]
        bkp = (list(sgi.get("kp") or []) + [None] * 5)[:5]
        pi_ = (i - 1) % nc
        rows_prev = [row[2][pi_] for k in idx for row in data[k][1] if row[2] and row[2][pi_]]
        bl = lapkp.get((sgi.get("session_slug"), sgi.get("lap")))
        bprev = (list(bl[pi_]) + [None] * 5)[:5] if bl and bl[pi_] else [None] * 5
        hl = make_headline(i, c, kink, kps, rows_prev, bkp, bprev, corners)
        if hl and hl.get("slipstream"):
            notes.append({"n": c["n"], "label": c["label"], "apex_m": round(c["apex_m"]), "loss": round(mean_loss, 3),
                          "text": "{c%d}: %.2f s on the main straight, but your exit of {c%d} and your speed through the kink are as good as on your best lap there. "
                                  "Straight-line time like this usually comes from a slipstream in races. Nothing to change." % (c["n"], mean_loss, hl["prev_n"])})
            continue
        if hl and not _headline_ok(hl):
            suppressed += 1   # self-check: the numbers must show you worse in what the headline names, else "no clear cause"
            hl = None
        if hl:
            e.update(hl)
        else:
            e.update(headline=None, headline_kind="none", evidence="")
        foc.append(e)
    foc.sort(key=lambda r: (-r["ratio"], -r["loss"]))
    n_cand = len(foc)
    foc = foc[:TOP_FOCUS]
    cnt = {k: sum(d[2][k] for d in [data[j] for j in idx]) for k in ("total", "clean", "slow", "invalid")}
    plan = {"corners": foc, "guide": guide, "sessions_considered": n_s, "is_hint": is_hint, "updated": data[idx[-1]][0]["date"],
            "n_flagged": n_cand, "loss_min_s": LOSS_MIN_S, "clean_laps": cnt["clean"], "excluded_laps": cnt["total"] - cnt["clean"],
            "excluded_slow": cnt["slow"], "excluded_invalid": cnt["invalid"], "total_laps": cnt["total"],
            "last_losses": {str(c["n"]): [round(float(r[i]), 3) for r in last] for i, c in enumerate(corners)},
            "sigma": {str(c["n"]): round(float(sigma[i]), 3) for i, c in enumerate(corners)},
            "notes": notes, "headlines_suppressed": suppressed}
    return plan, guide


NORMAL_MIN = 3        # clean laps needed to call something a driver's normal lap
STINT_FUEL_L = 0.5    # litres more than at the start of the lap before = refuelled
NORMAL_SLOW = 1.03    # sessions whose typical lap is over 3 % off that driver's best typical lap (rain, damage) don't stand for his normal pace


def _event_key(m: dict) -> str:
    """Files of one session belong together: the stints of a team race share subsession and session number."""
    return f"{m['subsession_id']}-{m.get('session_num')}" if m.get("subsession_id") else m["slug"]


def stints(m: dict) -> list[dict]:
    """Stints of one file: [{a, b: first / last lap, n: clean laps}]. One time in the car is one file; inside it a new stint starts where a lap begins
    with more fuel than the lap before (a stop, or a reset in practice)."""
    fuel = {r.get("lap"): r.get("fuel_start_l") for r in (m.get("stint") or {}).get("laps") or []}
    out, last = [], None
    for lp in m.get("lap_list") or []:
        f = fuel.get(lp["lap"])
        if not out or (f is not None and last is not None and f > last + STINT_FUEL_L):
            out.append({"a": lp["lap"], "b": lp["lap"], "n": 0})
        out[-1]["b"] = lp["lap"]
        out[-1]["n"] += bool(lp.get("clean"))
        last = f if f is not None else last
    return out


def normal_sources(sessions: list[dict]) -> dict:
    """{slug: {driver: {slugs, stints: [{slug, a, b, n, no}]}}} for one track and car: the files whose clean laps make up each driver's normal lap on
    that session's page, never from more than one event. That driver's laps of the same event if there are enough, else of his event closest in
    time. stints = those with enough clean laps for a normal lap of their own, no = their number in that event; empty when the
    event is one stint only. Clean laps come from lap_list."""
    events: dict = {}
    for m in sessions:
        clean = [lp["time"] for lp in m.get("lap_list") or [] if lp.get("clean")]
        e = events.setdefault((m["driver"], _event_key(m)), {"slugs": [], "laps": [], "at": m.get("sort_key") or ""})
        if clean:
            e["slugs"].append(m["slug"])
            e["laps"] += clean
    own: dict = {}
    for (drv, key), e in events.items():
        if len(e["laps"]) >= NORMAL_MIN:
            own.setdefault(drv, {})[key] = dict(e, typ=_median(e["laps"]))
    recs = {m["slug"]: m for m in sessions}
    for evs in own.values():
        for e in evs.values():
            e["slugs"].sort(key=lambda s: recs[s].get("sort_key") or "")
            sts = [dict(st, slug=s) for s in e["slugs"] for st in stints(recs[s]) if st["n"]]
            e["stints"] = [dict(st, no=i) for i, st in enumerate(sts, 1) if st["n"] >= NORMAL_MIN and len(sts) > 1]
        top = min(e["typ"] for e in evs.values())
        for key in [k for k, e in evs.items() if e["typ"] > top * NORMAL_SLOW]:
            evs[key]["slow"] = True

    def at(s):
        try:
            return datetime.fromisoformat(s).timestamp()
        except ValueError:
            return 0.0
    out = {}
    for m in sessions:
        here = at(m.get("sort_key") or "")
        pick = {}
        for drv, evs in own.items():
            e = evs.get(_event_key(m)) or min((e for e in evs.values() if not e.get("slow")), key=lambda e: abs(at(e["at"]) - here))
            pick[drv] = {"slugs": e["slugs"], "stints": e["stints"]}
        out[m["slug"]] = pick
    return out


def analyze_track(lib, tid, cs: list[dict], tmpl, track_meta: dict) -> dict:
    """Everything refs / pages need for one track:
       {"keys": {(car, driver): {doc, stitched, plan, sessions}}, "sessions": [item-7 entries]}"""
    out = {"keys": {}, "sessions": [], "corners": cs, "ultimate": []}
    if not cs:
        return out
    sig = corner_mod.template_sig(cs)
    kinds = [c.get("kind", "corner") for c in (tmpl or {}).get("corners", [])]
    if len(kinds) != len(cs):
        kinds = ["corner"] * len(cs)
    sess_by_key = {}
    for slug, m in lib.data["sessions"].items():
        if m.get("track_id") != tid:
            continue
        sess_by_key.setdefault((m["car"], m["driver"]), []).append(m)
        st = session_corner_stats(m, sig, len(cs))
        out["sessions"].append({
            "slug": slug, "date": m.get("date"), "session_type": m.get("session_type"), "car": m.get("car"),
            "driver": m.get("driver"), "setup_name": m.get("setup_name") or "", "setup": m.get("setup") or {},
            "best": None if m.get("best") is None else round(m["best"], 3),
            "laps": m.get("lap_list"), "has_laps": bool(m.get("lap_list")), "has_channels": bool(m.get("has_channels")),
            "optimal": m.get("theoretical_session"), "car_class": m.get("car_class"),
            "track_c": m.get("track_c"), "fuel_start_l": m.get("fuel_start_l"),
            "corner_best": st[0] if st else None, "corner_median": st[1] if st else None,
            "sort_key": m.get("sort_key"), "ev": _event_key(m)})
    normal: dict = {}
    for car in {k[0] for k in sess_by_key}:
        normal.update(normal_sources([m for (c, _), ms in sess_by_key.items() if c == car for m in ms]))
    out["sessions"].sort(key=lambda r: r["sort_key"] or "")
    for r in out["sessions"]:
        r.pop("sort_key")
        r["normal"] = normal.get(r["slug"]) or {}
    for doc in lib.segs.docs():
        if doc.get("track_id") != tid or doc.get("sig") != sig:
            continue
        k = (doc["car"], doc["driver"])
        pb = min((lp["time"] for lp in lib.data["laps"] if lp["track_id"] == tid and lp["car"] == doc["car"] and lp["driver"] == doc["driver"]), default=None)
        entry = {"doc": doc, "stitched": stitch(doc, cs, track_meta, pb), "plan": None, "guide": None,
                 "sessions": sess_by_key.get(k, [])}
        if entry["stitched"]:
            entry["plan"], entry["guide"] = build_plan(entry["sessions"], doc, cs, sig, kinds)
        out["keys"][k] = entry
    by_car: dict = {}
    for (car, _drv), e in out["keys"].items():
        by_car.setdefault(car, []).append(e["doc"])
    for car, docs in sorted(by_car.items()):
        pb = min((lp["time"] for lp in lib.data["laps"] if lp["track_id"] == tid and lp["car"] == car), default=None)
        u = ultimate(docs, cs, track_meta, pb)
        if u:
            out["ultimate"].append(u)
    return out
