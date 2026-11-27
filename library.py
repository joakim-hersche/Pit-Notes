"""Persistent lap library: track records per car / class / driver across every file you process.

Lives in <reports>/library/:
  library.json        every valid lap (metadata only) + every session's metadata + processed files
                      (files are keyed by absolute path); library.json.bak = previous version
  laps/<lap_id>.json  resampled telemetry, kept only for each driver's best lap per track + car

Track, class and car records are always some driver's best lap for that car, so the
personal-best set is all that needs telemetry. Records survive even after you delete old
.ibt files, and a friend's (or your brother's) .ibt simply adds laps under their name.
"""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import sys
import time
from pathlib import Path

import bests
import corners as corner_mod
import features

if features.has("others"):           # other drivers' laps recorded live: not in the public release (no "Fastest opponent" reference)
    import others as others_mod
else:
    others_mod = None
import contextlib

LIB_VERSION = 2

# Offline/test sessions carry no class name, so classify by car name. First match wins.
CLASS_RULES = [
    (r"gt3 cup|cup \(992\)|cup \(991\)", "Porsche Cup"),
    (r"gt3", "GT3"),
    (r"gt4", "GT4"),
    (r"gtp|963|v-series\.r|m hybrid v8|arx-06|499p", "GTP"),
    (r"lmp2|p217", "LMP2"),
    (r"lmp3|js p320|p320", "LMP3"),
    (r"tcr", "TCR"),
    (r"gte|gtlm", "GTE"),
    (r"mx-5|mx5", "MX-5 Cup"),
    (r"radical", "Radical"),
]


def car_class(official: str | None, car: str) -> str:
    if official and str(official).strip() and str(official).strip().lower() not in ("none", "null"):
        return re.sub(r"\s*class$", "", str(official).strip(), flags=re.I)
    name = (car or "").lower()
    for pat, cls in CLASS_RULES:
        if re.search(pat, name):
            return cls
    return car or "Unknown"


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:120]


_atomic_write = bests.atomic_write


def _warn(msg: str):
    print(f"  ! library: {msg}", file=sys.stderr)


def _json_for_js(obj) -> str:
    return json.dumps(obj, separators=(",", ":")).replace("<", "\\u003c")


class Library:
    def __init__(self, out_dir: Path, names_dir: Path | None = None):
        self.names_dir = names_dir  # optional tracks_names/<TrackName>.json with official corner names
        self.dir = out_dir / "library"
        self.lap_dir = self.dir / "laps"
        self.path = self.dir / "library.json"
        self.bak = self.dir / "library.json.bak"
        self.segs = bests.SegmentStore(self.dir / "segbest")
        self._analysis: dict = {}
        self.data = self._empty()
        if self.path.exists():
            self._load()

    @staticmethod
    def _empty() -> dict:
        return {"version": LIB_VERSION, "files": {}, "sessions": {}, "laps": []}

    # ------------------------------------------------------------------ load / save
    def _read(self, p: Path):
        d = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(d, dict) or not all(k in d for k in ("files", "sessions", "laps")):
            raise ValueError("not a library file")
        return d

    def _migrate(self, d: dict) -> dict | None:
        """v1 -> v2. v1 keyed files by bare name; keep sessions/laps (records survive) and remember the
        old file entries under legacy_files so re-processing a file first removes what it made before."""
        if d.get("version") == LIB_VERSION:
            d.setdefault("legacy_files", {})
            return d
        if d.get("version") == 1:
            shutil.copy2(self.path, self.dir / "library.json.v1.bak") if self.path.exists() else None
            d["legacy_files"] = d.get("files", {})
            d["files"] = {}
            d["version"] = LIB_VERSION
            print("  library: upgraded v1 -> v2; every file will be re-processed once "
                  "(old copy kept as library.json.v1.bak)")
            return d
        return None

    @staticmethod
    def _aside(p: Path, tag: str):
        """Rename a bad file to <name>.<tag>-<timestamp> (never overwriting an earlier one)."""
        stamp, n = time.strftime("%Y%m%d-%H%M%S"), 0
        while True:
            dst = p.with_name(f"{p.name}.{tag}-{stamp}" + (f"-{n}" if n else ""))
            if not dst.exists():
                break
            n += 1
        try:
            os.replace(p, dst)
            return dst
        except OSError:
            return None

    def _load(self):
        err = None
        try:
            d = self._migrate(self._read(self.path))
            if d is not None:
                self.data = d
                return
            err = f"unsupported version {self._read(self.path).get('version')!r}"
        except (OSError, ValueError) as e:  # JSONDecodeError is a ValueError
            err = f"unreadable ({e})"
        # bad file: keep it for inspection, never silently start empty
        bad = self._aside(self.path, "corrupt")
        _warn(f"{self.path} is {err}; moved to {bad.name if bad else '(could not rename)'}")
        if self.bak.exists():
            try:
                d = self._migrate(self._read(self.bak))
                if d is not None:
                    self.data = d
                    _warn(f"restored the previous version from {self.bak.name}; files changed since will be re-processed")
                    return
            except (OSError, ValueError):
                pass
            self._aside(self.bak, "corrupt")
            _warn(f"{self.bak.name} is not usable either")
        _warn("starting with an EMPTY library; all files will be re-processed "
              "(records from deleted .ibt files are lost unless you restore the .corrupt file by hand)")

    def save(self):
        self.dir.mkdir(parents=True, exist_ok=True)
        if self.path.exists():
            with contextlib.suppress(OSError):
                shutil.copyfile(self.path, self.bak)
        _atomic_write(self.path, json.dumps(self.data, separators=(",", ":")))

    # ------------------------------------------------------------------ files
    @staticmethod
    def _key(path: Path) -> str:
        return str(Path(path).resolve())

    def is_current(self, path: Path) -> bool:
        st = path.stat()
        f = self.data["files"].get(self._key(path))
        return bool(f) and f["size"] == st.st_size and abs(f["mtime"] - st.st_mtime) < 1e-3

    def file_sessions(self, path: Path) -> list[str]:
        return list(self.data["files"].get(self._key(path), {}).get("sessions", []))

    def mark_file(self, path: Path, slugs: list[str], st=None):
        """`st` = os.stat_result taken BEFORE the file was read (so growth during reading is noticed)."""
        st = st or path.stat()
        self.data["files"][self._key(path)] = {"size": st.st_size, "mtime": st.st_mtime, "sessions": list(slugs)}

    def claim_slug(self, slug: str, path: Path) -> str:
        """Make the slug unique against sessions produced by other files."""
        key, n, cand = self._key(path), 1, slug
        owner = {sl: k for k, f in self.data["files"].items() for sl in f.get("sessions", [])}
        while cand in self.data["sessions"] and owner.get(cand, key) != key:
            n += 1
            cand = f"{slug}-{n}"
        return cand

    def remove_file(self, path: Path) -> list[str]:
        """Drop every session, lap and PB telemetry file this .ibt produced earlier. Returns the slugs."""
        key = self._key(path)
        slugs = list(self.data["files"].pop(key, {}).get("sessions", []))
        slugs += self.data.get("legacy_files", {}).pop(Path(path).name, {}).get("sessions", [])
        for slug in slugs:
            self.data["sessions"].pop(slug, None)
            self._drop_laps(lambda lp, s=slug: lp["session_slug"] == s)
        self.segs.drop_sessions(slugs)
        return slugs

    def _drop_laps(self, pred):
        keep, affected = [], set()
        for lp in self.data["laps"]:
            if pred(lp):
                affected.add(self._lap_key(lp))
                if lp.get("has_series"):
                    (self.lap_dir / f"{lp['id']}.json").unlink(missing_ok=True)
                    (self.lap_dir / f"{lp['id']}.ch.json").unlink(missing_ok=True)
            else:
                keep.append(lp)
        self.data["laps"] = keep
        # Only laps with stored telemetry can be references. If a PB went away, the key simply has no
        # reference until a lap is added again (we never keep telemetry for non-PB laps).
        for lp in keep:
            if lp.get("has_series") and not (self.lap_dir / f"{lp['id']}.json").exists():
                lp["has_series"] = False

    # ------------------------------------------------------------------ corner templates
    def reset_templates(self):
        """--rebuild: forget every corner template; each track gets a new one from the first session seen."""
        for p in (self.dir / "tracks").glob("*.json"):
            p.unlink(missing_ok=True)

    def load_corners(self, track_id, track_len=None, track_names=()):
        """(template, public corner list) or (None, [])."""
        t = corner_mod.load_template(self.dir, track_id, track_len)
        if t is None:
            return None, []
        names = corner_mod.load_names(self.names_dir, *track_names)
        return t, corner_mod.public_corners(t, names)

    def apply_template(self, sess: dict):
        """Set sess['corners'] and series[i]['kp'] from the track's template, creating the template from the
        session's fastest valid lap the first time the track is seen (or when the track length changed)."""
        m = sess["meta"]
        tid, L = m.get("track_id"), m["track_len_m"]
        t = corner_mod.load_template(self.dir, tid, L)
        if t is None:
            laps = [(lp["time"], i) for i, lp in enumerate(sess["laps"]) if lp.get("valid")] \
                or [(lp["time"], i) for i, lp in enumerate(sess["laps"])]
            if laps:
                _, i = min(laps)
                lp = sess["laps"][i]
                t = corner_mod.build_template(
                    tid, m["track"], sess["series"][i],
                    {"session": sess["slug"], "lap": lp["lap"], "time": round(lp["time"], 3), "driver": m["driver"], "car": m["car"]})
                if t:
                    corner_mod.save_template(self.dir, tid, t)
        if t is None:
            sess["corners"] = []
            return
        # automatic turn numbers (labels only): this session's valid laps vote, see corners.ensure_auto_labels
        valid = [ser for lp, ser in zip(sess["laps"], sess["series"]) if lp.get("valid")]
        if corner_mod.ensure_auto_labels(t, valid, sess["slug"]):
            corner_mod.save_template(self.dir, tid, t)
        names = corner_mod.load_names(self.names_dir, m.get("track_name"), m.get("track"))
        sess["corners"] = corner_mod.public_corners(t, names)
        for ser in sess["series"]:
            ser["kp"] = corner_mod.key_points(ser, t["corners"])

    # ------------------------------------------------------------------ sessions & laps
    def add_session(self, sess: dict, channels: dict | None = None):
        m, slug = sess["meta"], sess["slug"]
        # re-adding a session replaces its laps
        self._drop_laps(lambda lp: lp["session_slug"] == slug)
        corners = sess.get("corners") or []
        entries, ct_rows = [], []

        for lap, series in zip(sess["laps"], sess["series"]):
            # only complete, flag-free laps with a sane time can ever be a record
            if not lap.get("valid") or not lap.get("complete", True) or lap.get("flags"):
                continue
            if not (isinstance(lap.get("time"), (int, float)) and math.isfinite(lap["time"]) and lap["time"] > 0):
                continue
            rec = dict(
                lap,
                id=_slug(f"{slug}-lap{lap['lap']}"),
                track_id=m.get("track_id"), track=m["track"], track_config=m["track_config"],
                track_len_m=m["track_len_m"], car=m["car"], car_class=m["car_class"], driver=m["driver"],
                date=m["date"], sort_key=m["sort_key"], session_type=m["session_type"], session_slug=slug,
                has_series=False,
            )
            if rec.get("track_c") is None:
                rec["track_c"] = m.get("track_c")
            if rec.get("air_c") is None:
                rec["air_c"] = m.get("air_c")
            self.data["laps"].append(rec)
            self._maybe_personal_best(rec, series, self._lap_channels(channels, lap))
            if corners and series and series.get("t"):
                try:
                    ct = corner_mod.corner_times(series, corners, lap["time"])
                except Exception as e:  # never let optional analysis break the library
                    _warn(f"corner times of lap {lap['lap']} skipped: {e}")
                    continue
                ct_rows.append({"lap": lap["lap"], "t": [round(x, 4) for x in ct], "clean": bool(lap.get("clean", True)),
                                "kp": [[v if v is None else round(float(v), 1) for v in k] if k else None for k in (series.get("kp") or [])]})
                entries.append((rec, series, ct, series.get("kp")))

        sess["optimal"] = None
        m["theoretical_session"] = None
        if corners:
            try:   # optimal lap of this session alone (best segment of every corner among its clean valid laps)
                opt = bests.session_optimal(m, slug, corners, entries)
                sess["optimal"] = opt
                m["theoretical_session"] = opt["time"] if opt else None
            except Exception as e:
                _warn(f"session optimal lap skipped: {e}")
        rec_s = dict(m, slug=slug)
        rec_s["lap_list"] = [{"lap": lp["lap"], "time": round(lp["time"], 3), "valid": bool(lp.get("valid")), "clean": bool(lp.get("clean")), "flags": list(lp.get("flags") or []),
                              "incidents": lp.get("incidents"), "sectors": [round(x, 3) for x in (lp.get("sectors") or [])]} for lp in sess["laps"]]
        # off-tracks / spins / incidents with their place on the lap: the car + track page draws them on one map
        rec_s["moments"] = [{"lap": lp["lap"], "m": round(float(mo["m"]), 1), "type": mo.get("type"), "sev": mo.get("severity")}
                            for lp, ser in zip(sess["laps"], sess["series"]) for mo in (ser.get("moments") or [])
                            if mo.get("type") in ("offtrack", "spin", "incident") and mo.get("m") is not None]
        sx = next((ser for lp, ser in zip(sess["laps"], sess["series"]) if lp.get("valid") and ser.get("x")), None)
        if sx:   # a track outline (every 10 m) for that map
            rec_s["outline"] = [[sx["x"][k], sx["y"][k]] for k in range(0, len(sx["x"]), 5) if sx["x"][k] is not None]
        if corners:
            try:
                self.segs.update(m, corners, entries)
                m["theoretical_alltime"] = rec_s["theoretical_alltime"] = self.segs.theoretical(m["track_id"], m["car"], m["driver"], corners)
            except Exception as e:
                _warn(f"best segments skipped: {e}")
            rec_s["ct"] = {"sig": corner_mod.template_sig(corners), "laps": ct_rows}
        else:
            m["theoretical_alltime"] = rec_s["theoretical_alltime"] = None
        self.data["sessions"][slug] = rec_s

    def refresh_alltime(self, out_dir: Path) -> int:
        """meta.theoretical_alltime of every session = sum of the best segments of its car + driver as of NOW
        (a later session can improve it).  Patches the library and the already written session pages."""
        tmpls, n = {}, 0
        for slug, m in self.data["sessions"].items():
            tid = m.get("track_id")
            if tid not in tmpls:
                tmpls[tid] = self.load_corners(tid, m.get("track_len_m"), tuple(filter(None, (m.get("track_name"), m.get("track")))))[1]
            new = self.segs.theoretical(tid, m["car"], m["driver"], tmpls[tid]) if tmpls[tid] else None
            if new == m.get("theoretical_alltime"):
                continue
            m["theoretical_alltime"] = new
            n += 1
            page = Path(out_dir) / "sessions" / f"{slug}.html"
            if page.exists():
                txt = page.read_text(encoding="utf-8")
                txt2 = re.sub(r'"theoretical_alltime":(?:null|-?[0-9.eE+-]+)', lambda _: '"theoretical_alltime":' + json.dumps(new), txt, count=1)
                if txt2 != txt:
                    page.write_text(txt2, encoding="utf-8")
        return n

    @staticmethod
    def _lap_key(lp):
        return (lp["track_id"], lp["car"], lp["driver"])

    @staticmethod
    def _lap_channels(channels, lap):
        """{"meta": [...only this lap's channels], "chan": {name: [...]}} from a session channel file."""
        row = ((channels or {}).get("laps") or {}).get(str(lap["lap"]))
        if not row:
            return None
        return {"meta": [m for m in channels["meta"] if m["name"] in row], "chan": row}

    def _maybe_personal_best(self, rec: dict, series: dict, ch_lap: dict | None = None):
        if not rec.get("valid") or not series or not series.get("t"):
            return
        same = [lp for lp in self.data["laps"] if lp is not rec and lp.get("has_series") and self._lap_key(lp) == self._lap_key(rec)]
        if same and min(lp["time"] for lp in same) <= rec["time"]:
            return
        clean = {k: v for k, v in series.items() if k != "ioff"}  # offsets are recomputed per page
        clean.setdefault("step", None)
        _atomic_write(self.lap_dir / f"{rec['id']}.json", json.dumps(clean, separators=(",", ":")))
        if ch_lap:
            _atomic_write(self.lap_dir / f"{rec['id']}.ch.json", json.dumps(ch_lap, separators=(",", ":")))
        rec["has_series"] = True
        for lp in same:  # dethroned: delete only after the new PB is safely on disk
            lp["has_series"] = False
            if lp["id"] != rec["id"]:
                (self.lap_dir / f"{lp['id']}.json").unlink(missing_ok=True)
                (self.lap_dir / f"{lp['id']}.ch.json").unlink(missing_ok=True)

    # ------------------------------------------------------------------ records
    def tracks(self) -> list:
        return sorted({lp["track_id"] for lp in self.data["laps"]}, key=str)

    def _track_lap(self, track_id) -> dict:
        lp = next((lp for lp in self.data["laps"] if lp["track_id"] == track_id), {})
        sm = self.data["sessions"].get(lp.get("session_slug"), {})
        return {"track": lp.get("track"), "track_name": sm.get("track_name")}

    def references(self, track_id) -> list[dict]:
        """Reference laps for one track, each tagged with why it is a reference."""
        pbs = [lp for lp in self.data["laps"] if lp["track_id"] == track_id and lp.get("has_series") and lp.get("valid")]
        if not pbs:
            return []
        pbs.sort(key=lambda lp: lp["time"])
        tags = {lp["id"]: [] for lp in pbs}
        tags[pbs[0]["id"]].append("Track record")
        seen_cls, seen_car = set(), set()
        for lp in pbs:
            if lp["car_class"] not in seen_cls:
                seen_cls.add(lp["car_class"])
                tags[lp["id"]].append(f"{lp['car_class']} record")
            if lp["car"] not in seen_car:
                seen_car.add(lp["car"])
                tags[lp["id"]].append(f"{lp['car']} best")
            tags[lp["id"]].append(f"{lp['driver']}'s best")
        return [dict(lp, tags=tags[lp["id"]]) for lp in pbs]

    def write_refs_js(self, out_dir: Path):
        """refs/track-<id>.js — loaded by every session page of that track via <script src>,
        so pages pick up new records without being regenerated (works from file:// too)."""
        ref_dir = out_dir / "refs"
        ref_dir.mkdir(parents=True, exist_ok=True)
        written = set()
        for tid in self.tracks():
            refs = []
            for lp in self.references(tid):
                p = self.lap_dir / f"{lp['id']}.json"
                if not p.exists():
                    continue
                try:
                    series = json.loads(p.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                L = series.get("track_len_m") or lp.get("track_len_m")
                step = series.get("step")
                if not step and L and series.get("t"):  # series saved by an older version
                    step = round(L / len(series["t"]), 3)
                series["step"], series["track_len_m"] = step, L
                refs.append(dict(lp, series=series, step=step, track_len_m=L))
            tmpl, cs = self.load_corners(tid, None, tuple(
                filter(None, (lp0.get("track_name"), lp0.get("track"))) for lp0 in [self._track_lap(tid)])[0])
            sessions = self.data["sessions"]
            for r in refs:
                kp0 = r["series"].get("kp") or []
                if tmpl and (len(kp0) != len(cs) or any(k and len(k) != 5 for k in kp0)) and r["series"].get("t"):
                    r["series"]["kp"] = corner_mod.key_points(r["series"], tmpl["corners"])
                sm = sessions.get(r.get("session_slug"), {})
                r["setup"], r["setup_name"] = sm.get("setup") or {}, sm.get("setup_name") or ""
            lp0 = next((lp for lp in self.data["laps"] if lp["track_id"] == tid), {})
            if tmpl and others_mod:                  # the fastest other driver recorded live, one per car with laps here
                for car in sorted({r["car"] for r in refs}):
                    base = next((r["series"] for r in sorted(refs, key=lambda r: r["time"]) if r["car"] == car and r["series"].get("x")), None)
                    try:
                        o = others_mod.best_reference(tid, car, cs, base)
                    except Exception as e:           # optional feature: a broken file only drops this reference
                        print(f"  ! other drivers' laps skipped: {e}")
                        o = None
                    if o:
                        refs.append(o)
            an = bests.analyze_track(self, tid, cs, tmpl, {"track": lp0.get("track"), "track_config": lp0.get("track_config")})
            self._analysis[tid] = an
            stitched = [e["stitched"] for e in an["keys"].values() if e["stitched"]]
            stitched.sort(key=lambda r: r["time"])
            stitched += sorted(an.get("ultimate") or [], key=lambda r: r["time"])
            plans = {bests.plan_key(car, drv): {k: v for k, v in e["plan"].items()}
                     for (car, drv), e in an["keys"].items() if e["plan"]}
            name = f"track-{_slug(tid)}.js"
            written.add(name)
            has_ch = any((self.lap_dir / f"{r['id']}.ch.json").exists() for r in refs)  # the page requests refs/track-<id>.channels.js only if True
            payload = {"track_id": tid, "corners": cs, "refs": refs + stitched, "plans": plans, "sessions": an["sessions"], "has_channels": has_ch}
            _atomic_write(ref_dir / name, "window.TRACK_REFS=" + _json_for_js(payload) + ";")
            # channels of the reference laps (5 m), keyed by ref id; the page loads it lazily
            cname = f"track-{_slug(tid)}.channels.js"
            meta, laps_ch = {}, {}
            for r in refs:
                try:
                    c = json.loads((self.lap_dir / f"{r['id']}.ch.json").read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                for m in c["meta"]:
                    meta.setdefault(m["name"], m)
                laps_ch[r["id"]] = c["chan"]
            if laps_ch:
                body = {"meta": list(meta.values()), "step": 5, "laps": laps_ch}
                _atomic_write(ref_dir / cname, "window.__CH=window.__CH||{};window.__CH[" + json.dumps(f"track-{_slug(tid)}") + "]=" + _json_for_js(body) + ";")
                written.add(cname)
        for old in ref_dir.glob("track-*.js"):  # tracks that no longer have any lap
            if old.name not in written:
                old.unlink(missing_ok=True)
