"""Corner detection and the per-track corner template.

A *template* is made once per track (from the fastest valid lap the first time the track is seen,
stored as library/tracks/<track_id>.json) and then reused for every session, car and driver, so
"T4" is the same piece of road everywhere.

Template corner fields (all distances in metres along the lap, 0 = start/finish line):
    n            1-based index; label is "T<n>"
    apex_m       distance of the minimum speed (or, for a kink, the lowest speed in the kink)
    seg_start_m  brake/lift point before the apex minus ~10 m
    seg_end_m    next corner's seg_start_m; the last corner ends at the track length
    brake_m      the template lap's brake/lift point (informational)
    kind         "corner" (speed minimum) or "kink" (fast kink: throttle lift / high lateral g, no speed dip)
    name         optional official name from tracks_names/<TrackName>.json
    auto_label   automatic turn number counting flat-out bends too (ensure_auto_labels); labels only, see apply_names

Segments partition the lap [0, track_len]: T1's segment starts at 0 (not at its own brake point).
The piece of straight between the last corner's exit and T1's braking zone therefore belongs to T1
("lead-in") instead of wrapping around the S/F line.  Consequently  sum(per-corner deltas) == lap delta
exactly, see corner_times().

Only numpy is needed.
"""
from __future__ import annotations

import json
import os
import re
import time
from collections import Counter
from pathlib import Path

import numpy as np

# detection parameters
MIN_PROM_KMH = 10.0      # minimum speed prominence of a corner
MIN_GAP_M = 60.0         # minimum spacing between two corners
SMOOTH_M = 12.0          # speed smoothing window
FULL_THR = 90.0          # "full throttle" for the brake-point search (%)
BRAKE_ON = 5.0           # brake application (%)
LEAD_M = 10.0            # segment starts this far before the brake point
KINK_LATG = 1.2
KINK_MIN_LEN_M = 20.0
APEX_WINDOW_M = 120.0    # per-lap apex = min speed within this distance of the template apex
TEMPLATE_VERSION = 1
LEN_TOL = 0.01           # track length change that invalidates a template
REPLACE_TRIES = 20       # attempts to swap a written file into place
REPLACE_WAIT_S = 0.05    # pause between attempts (s): 20 x 0.05 s = up to 1 s


def replace_file(tmp: Path, path: Path):
    """os.replace with retries. On Windows the rename fails (WinError 32) while another thread or program has the
    target open, e.g. the live engine re-reading a corner template while the build writes it. Readers hold the file
    for milliseconds, so a short retry is enough; the last attempt raises as before."""
    for i in range(REPLACE_TRIES):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == REPLACE_TRIES - 1:
                raise
            time.sleep(REPLACE_WAIT_S)


def _a(ser, key):
    return np.asarray(ser[key], dtype=float)


def _smooth(v, n):
    if n < 2:
        return v
    k = np.ones(n) / n
    pad = np.pad(v, (n // 2, n - 1 - n // 2), mode="edge")
    return np.convolve(pad, k, mode="valid")


def _brake_point(thr, brk, ka, lb):
    """Index of the last full-throttle point before ka (not before lb) and the first brake/lift after it.
    Returns (k_full, k_brake, found_full)."""
    k = ka
    while k > lb and not (thr[k] >= FULL_THR and brk[k] <= BRAKE_ON):
        k -= 1
    found = bool(thr[k] >= FULL_THR and brk[k] <= BRAKE_ON)
    return k, found


def _first_brake_or_lift(thr, brk, k, ka):
    kb = k
    while kb < ka and brk[kb] <= BRAKE_ON and thr[kb] >= FULL_THR:
        kb += 1
    return kb


# ------------------------------------------------------------------------------ detection
def _minima(v, w):
    """Indices that are the minimum of their +-w neighbourhood (first index of a plateau)."""
    n = len(v)
    out = []
    for i in range(n):
        if v[i] <= v[max(0, i - w):min(n, i + w + 1)].min() and not (i > 0 and v[i - 1] == v[i]):
            out.append(i)
    return out


def _prominence(v, i):
    n = len(v)
    j = i - 1
    while j >= 0 and v[j] >= v[i]:
        j -= 1
    left = v[j + 1:i + 1].max()
    j = i + 1
    while j < n and v[j] >= v[i]:
        j += 1
    right = v[i:j].max()
    return min(left, right) - v[i]


def detect(ser: dict, kinks: bool = True, force_kinks_m: list | None = None) -> list[dict]:
    """Corners of one lap series (dict with step, v, thr, brk, latg). Returns template-style dicts.
    kinks=True also detects fast kinks on this lap alone; force_kinks_m = apex positions (m) of kinks to add
    regardless (used by the multi-lap consensus, see build_consensus)."""
    step = float(ser["step"])
    v = _a(ser, "v")
    thr, brk, latg = _a(ser, "thr"), _a(ser, "brk"), _a(ser, "latg")
    n = len(v)
    L = float(ser.get("track_len_m") or n * step)
    vs = _smooth(v, int(round(SMOOTH_M / step)) | 1)
    w = max(2, int(round(MIN_GAP_M / 2 / step)))

    cand = [(i, _prominence(vs, i)) for i in _minima(vs, w)]
    cand = [(i, p) for i, p in cand if p >= MIN_PROM_KMH and 0 < i < n - 1]
    kept: list[int] = []
    for i, _p in sorted(cand, key=lambda c: -c[1]):
        if all(abs(i - j) * step >= MIN_GAP_M for j in kept):
            kept.append(i)
    kept.sort()
    kinds = {i: "corner" for i in kept}

    if kinks:
        # exclude the whole driven part of each real corner: last full throttle before .. full throttle after
        cover = np.zeros(n, bool)
        prev = 0
        for i in kept:
            k, _ = _brake_point(thr, brk, i, prev)
            e = i
            while e < n - 1 and thr[e] < 98:
                e += 1
            cover[max(0, k - int(30 / step)): e + int(30 / step) + 1] = True
            prev = i
        mask = ((thr < FULL_THR) | (np.abs(latg) > KINK_LATG)) & ~cover
        idx = np.flatnonzero(mask)
        if idx.size:
            groups = np.split(idx, np.flatnonzero(np.diff(idx) > int(30 / step)) + 1)
            for g in groups:
                if (g[-1] - g[0] + 1) * step < KINK_MIN_LEN_M or np.abs(latg[g]).max() < KINK_LATG:
                    continue  # a throttle lift alone (no real cornering load) is not a corner
                a = int(g[0] + np.argmin(vs[g[0]:g[-1] + 1]))
                if all(abs(a - j) * step >= MIN_GAP_M for j in kept):
                    kept.append(a)
                    kinds[a] = "kink"
        kept.sort()

    for pos in (force_kinks_m or []):
        c0 = int(round(pos / step))
        lo, hi = max(1, c0 - int(20 / step)), min(n - 1, c0 + int(20 / step) + 1)
        if hi <= lo:
            continue
        a = int(lo + np.argmin(vs[lo:hi]))
        if all(abs(a - j) * step >= MIN_GAP_M for j in kept):
            kept.append(a)
            kinds[a] = "kink"
    kept.sort()

    corners = []
    prev = 0
    for n_i, ka in enumerate(kept, 1):
        k, found = _brake_point(thr, brk, ka, prev)
        if not found:  # no full-throttle point since the previous corner: start at the fastest point between
            k = prev + int(np.argmax(vs[prev:ka + 1]))
        kb = _first_brake_or_lift(thr, brk, k, ka)
        start = max(kb * step - LEAD_M, (prev * step + step) if n_i > 1 else 0.0)
        corners.append({"n": n_i, "label": f"T{n_i}", "apex_m": round(ka * step, 1),
                        "seg_start_m": round(float(start), 1), "brake_m": round(kb * step, 1),
                        "kind": kinds[ka]})
        prev = ka
    _finish_segments(corners, L)
    return corners


def _finish_segments(corners, L):
    for i, c in enumerate(corners):
        c["seg_end_m"] = corners[i + 1]["seg_start_m"] if i + 1 < len(corners) else round(float(L), 1)
    if corners:
        corners[0]["seg_start_m"] = 0.0


# ------------------------------------------------------------------------------ per-lap key points
def key_points(ser: dict, corners: list[dict]) -> list[list]:
    """[[brake_m, apex_m, throttle_m, apex_kmh, gear], ...], one entry per template corner (None if not found).
    brake_m: first brake > 5 % (else first throttle lift < 90 %) after the last full-throttle point before the apex;
    apex: minimum speed within +-120 m of the template apex (and inside the segment);
    throttle_m: first throttle >= 98 % after the apex; gear: gear at the apex."""
    step = float(ser["step"])
    v, thr, brk = _a(ser, "v"), _a(ser, "thr"), _a(ser, "brk")
    gear = np.asarray(ser["gear"], dtype=float) if ser.get("gear") is not None else None
    n = len(v)
    out = []
    for i, c in enumerate(corners):
        ta = int(round(c["apex_m"] / step))
        lo = max(int(c["seg_start_m"] / step), ta - int(APEX_WINDOW_M / step), 0)
        hi = min(int(np.ceil(c["seg_end_m"] / step)) - 1, ta + int(APEX_WINDOW_M / step), n - 1)
        if hi < lo:
            out.append([None, None, None, None, None])
            continue
        ka = lo + int(np.argmin(v[lo:hi + 1]))
        lb = int(round(corners[i - 1]["apex_m"] / step)) if i else 0
        lb = min(lb, ka)
        k, found = _brake_point(thr, brk, ka, lb)
        if not found:
            k = lb + int(np.argmax(v[lb:ka + 1]))
        kb = None
        for j in range(k + (1 if found else 0), ka + 1):
            if brk[j] > BRAKE_ON:
                kb = j
                break
        if kb is None:
            for j in range(k + 1, ka + 1):
                if thr[j] < FULL_THR:
                    kb = j
                    break
        ub = int(round(corners[i + 1]["apex_m"] / step)) if i + 1 < len(corners) else n
        kt = None
        for j in range(ka, min(ub, n)):
            if thr[j] >= 98:
                kt = j
                break
        out.append([None if kb is None else round(kb * step, 1), round(ka * step, 1),
                    None if kt is None else round(kt * step, 1), round(float(v[ka]), 1),
                    None if gear is None else int(gear[ka])])
    return out


def corner_times(ser: dict, corners: list[dict], lap_time: float) -> list[float]:
    """Time spent in each corner segment of one lap (they sum to lap_time). Delta of corner i between two
    laps = corner_times(A)[i] - corner_times(B)[i]; the deltas sum to the lap delta."""
    step = float(ser["step"])
    t = _a(ser, "t")
    L = float(ser.get("track_len_m") or len(t) * step)
    xs = np.append(np.arange(len(t)) * step, L)
    ts = np.append(t, lap_time)
    bounds = [c["seg_start_m"] for c in corners] + [corners[-1]["seg_end_m"]]
    return np.diff(np.interp(bounds, xs, ts)).tolist()


# ------------------------------------------------------------------------------ template files
def template_path(lib_dir: Path, track_id) -> Path:
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", str(track_id)).strip("-") or "track"
    return Path(lib_dir) / "tracks" / f"{name}.json"


# ------------------------------------------------------------------------------ automatic turn numbers (labels only)
# Circuits number every bend, including flat-out ones the template skips, so "T<n>" runs behind the official numbers.
# auto_labels() numbers all bends of one lap (from lateral g / speed) merged with the template corners. Used only when
# a track has no tracks_names file; it never changes segments or key points.
AUTO_LABEL_VERSION = 1   # stored in the template; bump to drop every track's automatic-label votes and recount
BEND_SMOOTH_M = 30.0     # curvature smoothing window (m)
BEND_EDGE_K = 1 / 500    # a bend lasts while |curvature| stays above this (1/m, = 500 m radius)
BEND_PEAK_K = 1 / 300    # ... and its tightest point is under 300 m radius (1/m)
BEND_MIN_DEG = 30.0      # heading change a bend needs to get a number (deg); smaller flat kinks are not numbered
BEND_SPLIT = 0.6         # one same-direction bend splits at a curvature dip below this share of the smaller peak beside it
BEND_STEP = 0.7          # ... or where the mean curvature over BEND_STEP_M before vs after is below this ratio
BEND_STEP_M = 40.0       # window of that step test (m)
BEND_GAP_M = 15.0        # ... leaving out this much on each side of the split point (the transition itself)
BEND_FLAT = 0.2          # ... with both windows steady: std / mean of |curvature| at most this
BEND_MIN_KMH = 30.0      # speed floor in the curvature (km/h): lateral g / v² explodes at walking pace
BEND_CLAIM_M = 30.0      # bends with their apex this close to a template corner's apex belong to that corner (m)
G = 9.81                 # m/s²


def bends(ser: dict) -> list[dict]:
    """Every bend of one lap: [{start_m, end_m, apex_m, dir: "L" | "R", deg}], in lap order. Curvature = lateral g / v²
    (positive = left, like iRacing's LatAccel and SteeringWheelAngle), so it needs only the stored v and latg channels."""
    step = float(ser["step"])
    v = np.maximum(_a(ser, "v"), BEND_MIN_KMH) / 3.6
    k = _smooth(_a(ser, "latg") * G / v ** 2, int(round(BEND_SMOOTH_M / step)) | 1)
    out = []
    on = np.abs(k) > BEND_EDGE_K
    i, n = 0, len(k)
    while i < n:
        if not on[i]:
            i += 1
            continue
        j = i
        while j < n and on[j] and np.sign(k[j]) == np.sign(k[i]):
            j += 1
        out += _split_bend(k, i, j, step)
        i = j
    return out


def _split_bend(k, i: int, j: int, step: float) -> list[dict]:
    """One same-direction run k[i:j] as one or more bends. It splits where the curvature dips (two bends close together)
    or steps up or down sharply (a bend that tightens in stages, like a "triple" corner counted as three turns), as long
    as every part still has BEND_MIN_DEG and a peak under BEND_PEAK_K radius."""
    a = np.abs(k[i:j])
    deg = float(np.degrees(np.sum(k[i:j]) * step))
    if a.max() < BEND_PEAK_K or abs(deg) < BEND_MIN_DEG:
        return []
    w, g = max(1, int(round(BEND_STEP_M / step))), int(round(BEND_GAP_M / step))
    best = None
    for m in range(w + g, len(a) - w - g):
        lo, hi = a[:m].max(), a[m:].max()
        if min(lo, hi) < BEND_PEAK_K:
            continue
        dip = a[m] / min(lo, hi) if a[m] == a[m - w:m + w + 1].min() else 1.0
        wl, wr = a[m - g - w:m - g], a[m + g:m + g + w]
        flat = max(wl.std() / wl.mean(), wr.std() / wr.mean()) <= BEND_FLAT   # a stage, not the turn-in or exit ramp
        # only a bend that tightens again counts as a new turn; one that opens up in stages is the same turn's exit
        stp = wl.mean() / wr.mean() if flat and wr.mean() > wl.mean() and wl.mean() >= BEND_PEAK_K else 1.0
        score = min(dip / BEND_SPLIT, stp / BEND_STEP)
        if score < 1 and (best is None or score < best[0]) and                 min(abs(np.degrees(np.sum(k[i:i + m]) * step)), abs(np.degrees(np.sum(k[i + m:j]) * step))) >= BEND_MIN_DEG:
            best = (score, m)
    if best:
        return _split_bend(k, i, i + best[1], step) + _split_bend(k, i + best[1], j, step)
    return [{"start_m": round(i * step, 1), "end_m": round((j - 1) * step, 1), "apex_m": round((i + int(np.argmax(a))) * step, 1),
             "dir": "L" if deg > 0 else "R", "deg": round(abs(deg))}]


def auto_labels(corners: list[dict], ser: dict) -> dict:
    """{n: "T<k>"}: turn numbers counting every bend of the lap (bends()) plus every template corner. Each template corner
    takes the bend its apex lies in (else the nearest bend apex within MIN_GAP_M) and any bend whose apex is within
    BEND_CLAIM_M of its own; the other bends are flat out and only use up a number. A corner no bend matches still gets
    its own number."""
    bs = bends(ser)
    claimed = set()
    for c in corners:
        inside = [i for i, b in enumerate(bs) if b["start_m"] <= c["apex_m"] <= b["end_m"]]
        near = sorted((abs(b["apex_m"] - c["apex_m"]), i) for i, b in enumerate(bs) if abs(b["apex_m"] - c["apex_m"]) <= MIN_GAP_M)
        claimed.update(inside or [i for _, i in near][:1])
        claimed.update(i for d, i in near if d <= BEND_CLAIM_M)   # a stage right at the corner's apex is the same turn
    pos = [(c["apex_m"], c["n"]) for c in corners] + [(b["apex_m"], None) for i, b in enumerate(bs) if i not in claimed]
    pos.sort(key=lambda p: p[0])
    return {n: f"T{i}" for i, (_, n) in enumerate(pos, 1) if n is not None}


def ensure_auto_labels(tmpl: dict, sers: list[dict], key: str) -> bool:
    """Keep auto_label on each template corner up to date. Every valid lap votes for one labelling; votes are kept per
    session (key = session slug, so rebuilding a session replaces its votes) and the labelling with the most votes over
    all sessions wins (tie: the one numbering more bends), because one lap's line can split or merge a bend.
    Returns True when the template changed and should be saved. Segments and key points are untouched."""
    sers = [s for s in sers if s and s.get("latg") is not None and s.get("v") is not None]
    if tmpl.get("auto_label_version") != AUTO_LABEL_VERSION:
        tmpl["auto_label_version"], tmpl["auto_label_votes"] = AUTO_LABEL_VERSION, {}
    votes = tmpl.setdefault("auto_label_votes", {})
    mine = dict(Counter(" ".join(auto_labels(tmpl["corners"], s)[c["n"]] for c in tmpl["corners"]) for s in sers))
    if not mine or votes.get(key) == mine and all("auto_label" in c for c in tmpl["corners"]):
        return False
    votes[key] = mine
    total: Counter = Counter()
    for v in votes.values():
        total.update(v)
    best = max(total, key=lambda lab: (total[lab], int(lab.split()[-1][1:])))
    for c, lab in zip(tmpl["corners"], best.split()):
        c["auto_label"] = lab
    return True


_BAD_FILE_CHARS = re.compile(r'[\\/:*?"<>|]+')   # not allowed in a Windows file name


def names_path(names_dir: Path, track_name: str) -> Path:
    """tracks_names/<iRacing TrackName>.json (the name is the file name, so path separators are not allowed in it)."""
    return Path(names_dir) / f"{re.sub(r'[\\/:*?\"<>|]+', '-', str(track_name)).strip()}.json"


def _read_names(p: Path) -> dict:
    d = json.loads(p.read_text(encoding="utf-8"))
    out = {int(k): ({"name": v.get("name"), "label": v.get("label")} if isinstance(v, dict) else {"name": str(v), "label": None})
           for k, v in d.items() if not str(k).startswith("_")}
    pos = [e for e in d.get("_by_position") or [] if isinstance(e, dict) and e.get("pct") is not None]
    if pos:                                          # names by lap position, for tracks that were not driven when written
        out["_pos"] = sorted(pos, key=lambda e: float(e["pct"]))
        out["_tol"] = float(d.get("_tol_pct", 0.012))
    return out


def load_names(names_dir: Path | None, *track_names: str) -> dict:
    """tracks_names/<TrackName>.json, keyed by our corner number n: {"1": "Castrol Kurve"} (official name only) or
    {"3": {"label": "T5", "name": "Atwood"}} (official turn number too: flat-out turns are not detected, so our numbering
    can run behind the circuit's). A file can also name corners by lap position ("_by_position": [{"pct", "label", "name"}],
    matched to the nearest detected apex, see apply_names) and cover several iRacing layout names ("_match": substrings
    of the TrackName). Returns {n: {"name": str | None, "label": str | None}} (+ "_pos" / "_tol" for position names)."""
    if not names_dir:
        return {}
    names = [str(nm) for nm in track_names if nm]
    for nm in names:
        p = names_path(names_dir, nm)
        if p.is_file():
            try:
                return _read_names(p)
            except (OSError, ValueError, AttributeError, TypeError):
                return {}
    low = [nm.lower() for nm in names]
    for p in sorted(Path(names_dir).glob("*.json")) if Path(names_dir).is_dir() else []:
        try:
            m = json.loads(p.read_text(encoding="utf-8")).get("_match") or []
            if any(str(sub).lower() in nm for sub in m for nm in low):
                return _read_names(p)
        except (OSError, ValueError, AttributeError, TypeError):
            continue
    return {}


_TURN = re.compile(r"T(\d+)(?:-\d+)?([a-z]?)$")   # "T14", "T4a", "T1-2": a turn number the order checks understand


def _turn_key(label) -> tuple | None:
    """(number, letter) of an official-looking turn label, else None (a free-text label is never order-checked)."""
    m = _TURN.match(str(label or ""))
    return (int(m[1]), m[2]) if m else None


def _in_order(labels: dict[int, str], ns: list[int]) -> dict[int, str]:
    """Keep the largest set of labelled corners whose turn numbers rise along the lap and drop the rest. The lap is
    treated as a circle that starts at the lowest turn number, because some circuits put T1 before the start line."""
    ks = [(n, _turn_key(labels[n])) for n in ns if n in labels]
    ks = [(n, k) for n, k in ks if k]
    if len(ks) < 2:
        return labels
    r = min(range(len(ks)), key=lambda i: ks[i][1])
    ks = ks[r:] + ks[:r]
    best: list[list[int]] = []                      # longest strictly rising run ending at each corner (O(nÂ²), n < 30)
    for i, (_, k) in enumerate(ks):
        run = max((best[j] for j in range(i) if ks[j][1] < k), key=len, default=[])
        best.append(run + [i])
    keep = {ks[i][0] for i in max(best, key=len)}
    drop = {n for n, _ in ks} - keep
    return {n: lab for n, lab in labels.items() if n not in drop}


def apply_names(corners: list[dict], names: dict, track_len_m: float | None = None) -> list[dict]:
    """Copies of the template corners with their label: the tracks_names file's (load_names) if it has one for the corner,
    else a free turn of the circuit near it, else the automatic one (auto_label, see ensure_auto_labels), else "T<n>";
    plus the name if the file gives one. Position names ("_pos") go to the nearest detected apex within "_tol" of a lap,
    each name once, closest pairs first. Labels in one template are unique and rise along the lap: when two corners want
    the same turn the nearer one keeps it, a label that would run backwards is dropped, and a corner left without an
    official turn gets an unclaimed one close by, else its automatic number if that is free and in order, else the
    previous turn plus a letter ("T14a"). Corner numbers (n) never change. Template files stay as built. The live engine
    uses this too, so live and workbook labels agree."""
    byn = {k: v for k, v in names.items() if isinstance(k, int)}
    pos, tol = names.get("_pos") or [], names.get("_tol", 0.012)
    L = track_len_m or max((c.get("seg_end_m") or 0 for c in corners), default=0)
    order = [c["n"] for c in sorted(corners, key=lambda c: (c.get("apex_m") is None, c.get("apex_m") or 0))]
    taken = {e.get("label") for e in byn.values() if e.get("label")}   # turns the file's number keys already give out
    pairs = []                                       # (distance as share of the lap, corner n, position entry j)
    pj: dict[int, int] = {}                          # corner n -> the position entry it got
    if pos and L > 0:
        for c in corners:
            if c["n"] in byn or c.get("apex_m") is None:
                continue
            f = c["apex_m"] / L
            for j, e in enumerate(pos):
                d = abs(f - float(e["pct"]))
                d = min(d, 1 - d)
                if d <= tol and e.get("label") not in taken:
                    pairs.append((d, c["n"], j))
        used_c, used_e = set(), set()
        for _d, n, j in sorted(pairs):
            if n in used_c or j in used_e:
                continue
            used_c.add(n)
            used_e.add(j)
            pj[n] = j
            byn[n] = {"label": pos[j].get("label"), "name": pos[j].get("name")}
    official = _in_order({n: v["label"] for n, v in byn.items() if v.get("label")}, order)
    byn = {n: v for n, v in byn.items() if n in official or not v.get("label")}
    # second chance for corners without a turn: an unclaimed turn of the file within 2.5 x tol that fits between the
    # labelled corners on both sides, nearest first (a corner just outside the first tolerance, e.g. a different line)
    by_n = {c["n"]: c for c in corners}
    free = [j for j in range(len(pos)) if j not in {pj[n] for n in pj if n in official}
            and pos[j].get("label") not in official.values()]
    near = []
    for n in order if L > 0 else []:
        if n not in official and by_n[n].get("apex_m") is not None:
            for j in free:
                d = abs(by_n[n]["apex_m"] / L - float(pos[j]["pct"]))
                near.append((min(d, 1 - d), n, j))
    for d, n, j in sorted(near):
        lab = pos[j].get("label")
        if d > 2.5 * tol or n in official or lab in official.values():
            continue
        if len(_in_order({**official, n: lab}, order)) == len(official) + 1:
            official[n] = lab
            byn[n] = {"label": lab, "name": pos[j].get("name")}
    # corners still without a turn, in lap order: automatic number if free and in order, else previous turn + letter
    final: dict[int, str] = dict(official)
    used = set(final.values())
    for n in order:
        if n in final:
            continue
        c = by_n[n]
        auto = c.get("auto_label") or c.get("label")
        if auto and auto not in used and len(_in_order({**final, n: auto}, order)) == len(final) + 1:
            final[n] = auto
        else:                                        # letter after the nearest earlier labelled corner, else a plain number
            i = order.index(n)
            prev = next((final[m] for m in reversed(order[:i]) if m in final and _turn_key(final[m])), None)
            base = f"T{_turn_key(prev)[0]}" if prev else f"T{c['n']}"
            lab = next((cand for cand in (base, *(base + ch for ch in "abcdefghijklmnopqrstuvwxyz")) if cand not in used), base)
            final[n] = lab
        used.add(final[n])
    out = []
    for c in corners:
        nm = byn.get(c["n"]) or {}
        out.append({**c, "label": final.get(c["n"]) or f"T{c['n']}", **({"name": nm["name"]} if nm.get("name") else {})})
    return out


def load_template(lib_dir: Path, track_id, track_len_m: float | None = None) -> dict | None:
    p = template_path(lib_dir, track_id)
    if not p.exists():
        return None
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if d.get("version") != TEMPLATE_VERSION or not d.get("corners"):
        return None
    if track_len_m and abs(d.get("track_len_m", 0) - track_len_m) > LEN_TOL * track_len_m:
        return None
    return d


def save_template(lib_dir: Path, track_id, tmpl: dict):
    p = template_path(lib_dir, track_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(tmpl, indent=1), encoding="utf-8")
    replace_file(tmp, p)


def build_template(track_id, track, ser: dict, source: dict) -> dict | None:
    cs = detect(ser)
    if not cs:
        return None
    return {"version": TEMPLATE_VERSION, "track_id": track_id, "track": track,
            "track_len_m": float(ser.get("track_len_m") or len(ser["t"]) * ser["step"]),
            "source": source, "corners": cs}


KINK_MATCH_M = 40.0      # a kink counts as "present" on a lap if that lap has any corner/kink apex this close
KINK_MIN_SHARE = 2 / 3   # ... on at least this share of the track's laps


def build_consensus(track_id, track, laps: list[dict]) -> dict | None:
    """Template from several laps of one track (one per car/driver, any car).
    laps = [{"ser": series dict, "time": s, "source": {...}}, ...].
    Corners = speed minima of the FASTEST lap.  Fast kinks (lateral-g, no speed dip) are added only when they
    are detected on >= 2/3 of the laps (a corner or kink apex within 40 m counts), at their median position,
    so the numbering does not depend on which car or driver was processed."""
    laps = sorted((l for l in laps if l.get("ser")), key=lambda l: l["time"])
    if not laps:
        return None
    base = laps[0]
    cands, apexes = [], []
    for l in laps:
        cs = detect(l["ser"], kinks=True)
        apexes.append([c["apex_m"] for c in cs])
        cands += [c["apex_m"] for c in cs if c["kind"] == "kink"]
    cands.sort()
    groups: list[list[float]] = []
    for p in cands:
        if groups and p - groups[-1][-1] <= KINK_MATCH_M:
            groups[-1].append(p)
        else:
            groups.append([p])
    need = int(np.ceil(KINK_MIN_SHARE * len(laps) - 1e-9))
    keep, drop = [], 0
    for g in groups:
        centre = float(np.median(g))
        present = sum(1 for ap in apexes if any(abs(a - centre) <= KINK_MATCH_M for a in ap))
        if present >= need:
            keep.append(centre)
        else:
            drop += 1
    cs = detect(base["ser"], kinks=False, force_kinks_m=keep)
    if not cs:
        return None
    ser = base["ser"]
    t = {"version": TEMPLATE_VERSION, "track_id": track_id, "track": track,
         "track_len_m": float(ser.get("track_len_m") or len(ser["v"]) * ser["step"]),
         "source": dict(base.get("source") or {}, time=round(base["time"], 3),
                        consensus={"laps": len(laps), "kinks_kept": sum(1 for c in cs if c["kind"] == "kink"), "kinks_dropped": drop}),
         "corners": cs}
    return t


def template_sig(corners: list[dict]) -> str:
    """Short fingerprint of the segment layout; stored with data that depends on the template."""
    import hashlib
    return hashlib.md5(json.dumps([[c["seg_start_m"], c["seg_end_m"]] for c in corners]).encode()).hexdigest()[:8]


def public_corners(tmpl: dict, names: dict | None = None) -> list[dict]:
    """The corner list shipped to pages: {n, label, apex_m, seg_start_m, seg_end_m[, name][, auto_label]}. auto_label lets
    the workbook fall back to the automatic number when a renamed corner is reset."""
    return [{k: c[k] for k in ("n", "label", "apex_m", "seg_start_m", "seg_end_m", "name", "auto_label") if k in c}
            for c in apply_names(tmpl["corners"], names or {}, tmpl.get("track_len_m"))]


def track_labels(lib_dir: Path, names_dir: Path | None, track_id, *track_names: str) -> dict:
    """{n: label} as pages and the live engine show them now (names file, else automatic, else T<n>); {} without a
    template. Used to keep the corner_label stored with goals in step with renamed corners."""
    t = load_template(lib_dir, track_id)
    if not t:
        return {}
    return {c["n"]: c["label"] for c in apply_names(t["corners"], load_names(names_dir, *track_names), t.get("track_len_m"))}
