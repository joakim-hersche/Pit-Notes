"""Live engine for the coach: iRacing telemetry (pyirsdk, 60 Hz) or an .ibt replayed as if it were live.

* Detects the session by itself: connects when iRacing runs, notices a new session / car / track / session number,
  loads the corner template of the track and the active goals for this track + car from goals.json (one per corner).
* Measures every goal corner on every lap with the SAME definitions as the workbook: the lap so far is put on the 2 m
  distance grid and corners.key_points() finds brake point, apex (minimum speed) and full-throttle point.
* Keeps a small state for the overlay and the browser (phase brief / result / idle, countdown to the brake point,
  last results). The overlay shows one goal at a time: the one just measured, else the next goal corner ahead.
  Every measured lap is appended to goal_log.jsonl.

Pure Python + numpy; pyirsdk only for live mode (Windows with iRacing running).
"""
from __future__ import annotations

import json
import threading
import time
from collections import deque
from pathlib import Path

import numpy as np

import bests as BESTS
import corners as CORN
import features
from ibt_reader import recording_driver

# Optional parts (left out of the public release): other cars' laps (others.py) and race results (results.py).  Without
# them the engine just skips recording other cars and race classifications; goal measurement is unaffected.
OTHERS = RESULTS = None
if features.has("others"):
    import others as OTHERS
if features.has("results"):
    import results as RESULTS

STEP = 2.0
BRIEF_M = 350.0             # show the brief this far before the brake target
BRAKE_LEAD_S = 0.3          # the countdown reaches 0 this long before the brake target (reaction + display delay; ~15 m at 180 km/h)
RESULT_S = 4.0              # show the result this long after the corner
QUICK_M = 40.0              # first verdict this far past the corner's apex (speed rising again): no waiting for the next corner
LAP_S = 3.5                 # show the lap card this long after the line
IN_CORNER_EXTRA_M = 80.0    # a goal stays current this far past its first-verdict point if no verdict came yet
NAMES_DIR = Path(__file__).resolve().parent / "tracks_names"   # official corner labels / names per track (see corners.load_names)
RESULT_YIELD_M = 200.0    # with several goals: a result gives way to the next goal's brief once that mark is this close
EVAL_AFTER_M = 30.0        # evaluate once this far past the next corner's apex (throttle point found), or at the line
SHOW_SESSIONS = ("practice", "testing", "warmup")   # session types where the coach overlay shows by default
FUEL_HIST = 5


def _num(v, d=None):
    try:
        return float(str(v).split()[0])
    except (TypeError, ValueError, IndexError):
        return d


# ============================================================================= sources
def read_library(lib_dir) -> dict:
    """library.json of the workbook output (sessions + laps), or {} when there is none yet."""
    try:
        return json.loads((Path(lib_dir) / "library.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def fuel_history(lib: dict, track_id, car: str) -> dict:
    """Fuel use at one track with one car, per session, from race-pace laps only (valid and within CLEAN_PCT of that
    session's best, so no out/in laps, cool-down or traffic laps). sessions: newest first, each with its per-lap litres.
    typical = median of all those laps pooled (long stints count more). plan = the thirstiest session with at least
    PLAN_MIN_LAPS race-pace laps, if that is above typical; else the 75th percentile of the pooled laps."""
    same = lambda m: str(m.get("track_id")) == str(track_id) and m.get("car") == car
    meta = {k: m for k, m in (lib.get("sessions") or {}).items() if same(m)}
    by: dict[str, list] = {}
    for l in lib.get("laps") or []:
        if same(l) and l.get("clean") and l.get("valid") and l.get("fuel_used") and 0.2 < l["fuel_used"] < 30:
            by.setdefault(l.get("session_slug"), []).append(l)
    sessions = []
    for slug, laps in by.items():
        m = next((v for k, v in meta.items() if v.get("slug") == slug or k == slug), {})
        f = [round(float(l["fuel_used"]), 3) for l in laps]
        sessions.append({"slug": slug, "date": laps[0].get("date"), "sort_key": laps[0].get("sort_key") or "", "driver": laps[0].get("driver"),
                         "session_type": laps[0].get("session_type"), "laps": len(f), "fuel": f,
                         "median": round(float(np.median(f)), 3), "max": max(f),
                         "lap_time": round(float(np.median([l["time"] for l in laps])), 3), "track_c": m.get("track_c"),
                         "tank_l": (m.get("stint") or {}).get("tank_l")})
    sessions.sort(key=lambda x: x["sort_key"], reverse=True)
    return {"sessions": sessions, **fuel_summary(sessions)}


PLAN_MIN_LAPS = 5


def fuel_summary(sessions: list) -> dict:
    pooled = [x for s in sessions for x in s["fuel"]]
    if not pooled:
        return {"typical": None, "plan": None, "plan_basis": None, "laps": 0}
    typical = float(np.median(pooled))
    long_ = [s for s in sessions if s["laps"] >= PLAN_MIN_LAPS]
    if long_:
        top = max(long_, key=lambda s: s["median"])
        plan, basis = max(typical, top["median"]), f"thirstiest stint: {top['date']} ({top['laps']} laps)"
    else:
        plan, basis = max(typical, float(np.percentile(pooled, 75))), "75 % of your laps use less (no stint with 5+ race-pace laps yet)"
    return {"typical": round(typical, 3), "plan": round(float(np.ceil(plan * 100 - 1e-6) / 100), 2), "plan_basis": basis, "laps": len(pooled)}


def _is_timed(sess: dict) -> bool:
    """A session that ends on time (laps unlimited), e.g. "unlimited" laps and "10800.0000 sec"."""
    laps, tm = str(sess.get("SessionLaps", "")).lower(), str(sess.get("SessionTime", "")).lower()
    return "unlimited" in laps and bool(tm) and "unlimited" not in tm


class ReplaySource:
    """Plays an .ibt back tick by tick, at `speed` times real time (0 = as fast as possible, every tick)."""
    VARS = ("SessionTime", "SessionNum", "SessionUniqueID", "SessionTimeRemain", "SessionLapsRemainEx", "Lap", "LapDistPct", "Speed", "Gear", "IsOnTrack", "OnPitRoad", "FuelLevel",
            "LapLastLapTime", "LapCurrentLapTime", "PlayerTrackSurface",
            "TireSetsUsed", "LFTiresUsed", "RFTiresUsed", "LRTiresUsed", "RRTiresUsed", "DCDriversSoFar")   # stop type: tyres, driver swap
    CAR_VARS = ("CarIdxLapCompleted", "CarIdxLapDistPct", "CarIdxPosition", "CarIdxOnPitRoad", "PlayerCarIdx", "SessionState")   # race end

    def __init__(self, path, speed: float = 1.0, loop: bool = False):
        from ibt_reader import read_ibt
        self.f = read_ibt(path)
        self.path = Path(path)
        self.speed, self.loop = speed, loop
        f = self.f
        self.ch = {k: np.asarray(f[k], dtype=float) for k in self.VARS if f.has(k)}
        self.arr = {k: np.asarray(f[k]) for k in self.CAR_VARS if f.has(k)}
        live = lambda k: f.has(k) and np.nanmax(np.abs(np.asarray(f[k], dtype=float))) > 0
        self.ch["Throttle"] = np.asarray(f["ThrottleRaw" if live("ThrottleRaw") else "Throttle"], dtype=float)
        self.ch["Brake"] = np.asarray(f["BrakeRaw" if live("BrakeRaw") else "Brake"], dtype=float)
        self.n = len(f)
        self.i, self.t0 = 0, None
        self.done = False

    def session_info(self):
        return self.f.session_info

    def poll(self):
        if self.done:
            return None
        if self.speed > 0:
            if self.t0 is None:
                self.t0 = time.time()
            self.i = int((time.time() - self.t0) * 60 * self.speed)
            time.sleep(1 / 60)
        else:
            self.i += 1
        if self.i >= self.n:
            if self.loop:
                self.i, self.t0 = 0, time.time()
            else:
                self.done = True
                return None
        tick = {k: float(v[self.i]) for k, v in self.ch.items()}
        tick.update({k: (v[self.i] if v.ndim > 1 else float(v[self.i])) for k, v in self.arr.items()})
        return tick


class IrsdkSource:
    """Live iRacing through pyirsdk (shared memory). poll() returns None while iRacing is not running."""
    VARS = ReplaySource.VARS
    CAR_VARS = ReplaySource.CAR_VARS

    def __init__(self):
        import irsdk
        self.ir = irsdk.IRSDK()
        self.raw = None

    def session_info(self):
        ir = self.ir
        return {k: ir[k] for k in ("WeekendInfo", "DriverInfo", "SessionInfo")}

    def poll(self):
        ir = self.ir
        if not ir.is_initialized and not ir.startup():
            time.sleep(1.0)
            return None
        if not ir.is_connected:
            ir.shutdown()
            time.sleep(1.0)
            return None
        ir.freeze_var_buffer_latest()        # waits for the next 60 Hz sample
        if self.raw is None:
            self.raw = ir["ThrottleRaw"] is not None
        tick = {k: ir[k] for k in self.VARS + self.CAR_VARS + (OTHERS.CAR_VARS if OTHERS else ())}
        tick["Throttle"] = ir["ThrottleRaw" if self.raw else "Throttle"]
        tick["Brake"] = ir["BrakeRaw" if self.raw else "Brake"]
        return {k: (float(v) if isinstance(v, (int, float, bool)) else v) for k, v in tick.items()}


# ============================================================================= fuel + stints
class RaceClock:
    """Timed races: when does the race end, and how many laps do I still drive? The race ends when the overall leader
    crosses the line after the clock hits zero; I finish the lap I'm on then. Leader pace = median of his last 5 clean laps,
    his remaining stops from his own stint length (laps between his stops) or, until he has stopped, from yours (same car)
    or your stint duration (other car). Pit loss = time lost on in- and out-lap, measured per car from the stops seen."""
    HIST = 5

    def __init__(self):
        self.reset(None, {})

    def reset(self, my_idx, car_of, class_of=None):
        self.me, self.car_of, self.class_of = my_idx, car_of or {}, class_of or car_of or {}
        self.prev_lc, self.t_cross, self.pitflag = None, None, None
        self.laps = {}                     # idx -> deque of clean lap times
        self.excess, self.losses = {}, {}  # idx -> pending pit-lap excess; idx -> [stop losses s]
        self.stop_laps = {}                # idx -> [laps completed when entering the pit lane]
        self.prev_pit = None
        self.leader, self.state = None, 0

    def update(self, t):
        lc, pct, pos, pit = (t.get(k) for k in ("CarIdxLapCompleted", "CarIdxLapDistPct", "CarIdxPosition", "CarIdxOnPitRoad"))
        if lc is None or pct is None:
            return
        lc, pct = np.asarray(lc, dtype=int), np.asarray(pct, dtype=float)
        pit = np.zeros(len(lc), bool) if pit is None else np.asarray(pit, dtype=bool)
        now = float(t.get("SessionTime") or 0)
        self.state = int(t.get("SessionState") or 0)
        if self.me is None and t.get("PlayerCarIdx") is not None:
            self.me = int(t["PlayerCarIdx"])
        if self.prev_lc is None or len(self.prev_lc) != len(lc):
            self.prev_lc, self.t_cross, self.pitflag, self.prev_pit = lc.copy(), np.full(len(lc), np.nan), pit.copy(), pit.copy()
        self.pitflag |= pit
        for i in np.nonzero(pit & ~self.prev_pit)[0]:              # pit lane entry: remember the lap for his stint length
            self.stop_laps.setdefault(int(i), []).append(int(lc[i]))
        self.prev_pit = pit.copy()
        for i in map(int, np.nonzero((lc > self.prev_lc) & (self.prev_lc >= 0))[0]):
            if not np.isnan(self.t_cross[i]) and lc[i] == self.prev_lc[i] + 1:
                lt = now - self.t_cross[i]
                q = self.laps.setdefault(i, deque(maxlen=self.HIST))
                med = float(np.median(q)) if q else None
                if self.pitflag[i]:                                # in- or out-lap: its excess is part of the stop's loss
                    if med:
                        self.excess[i] = self.excess.get(i, 0.0) + max(0.0, lt - med)
                elif lt > 20 and (med is None or lt < med * 1.07):  # clean lap (no pit, no big moment)
                    q.append(lt)
                    if self.excess.get(i):
                        self.losses.setdefault(i, []).append(self.excess.pop(i))
            self.t_cross[i] = now
            self.pitflag[i] = pit[i]
        self.prev_lc = lc.copy()
        if pos is not None:
            pos = np.asarray(pos, dtype=int)
            ld = np.nonzero(pos == 1)[0]
            self.leader = int(ld[0]) if len(ld) else None
        if self.leader is None:                                    # before positions exist: furthest around
            prog = np.where(lc >= 0, lc + np.clip(pct, 0, 1), -1)
            self.leader = int(np.argmax(prog)) if prog.max() >= 0 else None
        self.pct, self.lc = pct, lc

    def pace(self, i):
        q = self.laps.get(i)
        return float(np.median(q)) if q else None

    def pit_loss(self, i, default):
        own = self.losses.get(i)
        if own:
            return float(np.median(own))
        allv = [x for v in self.losses.values() for x in v]
        return float(np.median(allv)) if allv else default

    def leader_stops(self, laps_to_go, my_cap, my_pace, my_since):
        """Stops the leader still makes in laps_to_go laps."""
        L = self.leader
        sl = self.stop_laps.get(L) or []
        lead_pace = self.pace(L)
        if len(sl) >= 2:
            stint = sl[-1] - sl[-2]
        elif len(sl) == 1:
            stint = sl[0]
        elif my_cap:
            same = self.car_of.get(L) and self.car_of.get(L) == self.car_of.get(self.me)
            stint = my_cap if same or not (lead_pace and my_pace) else int(my_cap * my_pace / lead_pace)
        else:
            return None
        if not stint or stint < 3:
            return None
        since = int(self.lc[L]) - (sl[-1] if sl else 0)
        if since >= stint:                                         # past his usual window: stretching to the flag, or stopping soon
            if laps_to_go <= max(3, stint * 0.35):
                return 0
            stint = since + 1
        until = stint - since                                      # laps to his next stop
        return 0 if laps_to_go <= until else 1 + int((laps_to_go - until - 1) // stint)

    def my_laps(self, time_left, my_stops, my_pace, my_pit, frac, my_cap, my_since):
        """(laps I still complete after this one, info) or None when there is no leader data."""
        L = self.leader
        if L is None or self.prev_lc is None or self.me is None:
            return None
        if self.state >= 5:                                        # chequered flag is out: finish this lap
            return 0, {"leader_idx": L, "checkered": True}
        if self.me == L:                                           # I lead: my pace, my planned stops
            k = max(0, int(np.ceil((time_left - frac * my_pace - my_stops * my_pit) / my_pace - 1e-9)))
            return k, {"leader_idx": L, "leader_pace": my_pace, "leader_laps": k + 1, "leader_stops": my_stops, "leader_pit_loss": my_pit,
                       "leader_is_me": True, "race_end_s": frac * my_pace + k * my_pace + my_stops * my_pit, "pit_loss": my_pit}
        a_l = self.pace(L) or my_pace
        if not a_l or not my_pace:
            return None
        p_l = float(np.clip(self.pct[L], 0, 1))
        to_line = (1 - p_l) * a_l
        s_l, loss_l = 0, self.pit_loss(L, my_pit)
        for _ in range(3):                                         # his stops change his laps and his laps his stops
            k = max(0, int(np.ceil((time_left - to_line - s_l * loss_l) / a_l - 1e-9)))
            s_new = 0 if time_left <= 0 else self.leader_stops(k + 1, my_cap, my_pace, my_since)
            if s_new is None or s_new == s_l:
                break
            s_l = s_new
        t_end = to_line + k * a_l + s_l * loss_l                   # when the leader takes the flag (from now)
        j = max(0, int(np.ceil((t_end - frac * my_pace - my_stops * my_pit) / my_pace - 1e-9)))
        other = self.class_of.get(L) is not None and self.class_of.get(L) != self.class_of.get(self.me)
        return j, {"leader_idx": L, "leader_other_class": other, "leader_car": self.car_of.get(L), "leader_pace": a_l, "leader_laps": k + 1, "leader_stops": s_l, "leader_pit_loss": loss_l,
                   "leader_is_me": self.me == L, "race_end_s": t_end, "pit_loss": my_pit}


def _tyres_used(t):
    """Tyre changes so far (iRacing counts sets / tyres used); None when the sim doesn't send it."""
    if t.get("TireSetsUsed") is not None:
        return float(t["TireSetsUsed"])
    v = [t.get(k) for k in ("LFTiresUsed", "RFTiresUsed", "LRTiresUsed", "RRTiresUsed")]
    return float(sum(v)) if all(x is not None for x in v) else None


class FuelTracker:
    """Fuel per lap, laps of fuel, laps to go, when to box and what to add; stint number, driver and box lap from the
    race plan (race_plan.json, made in the browser planner) when there is one for this track + car.

    Live re-plan: the current stint boxes at its planned lap or earlier when the fuel runs out first. After every real stop
    (fuel went up in the pit lane; drive-throughs don't count) the remaining race is spread again over the remaining
    planned stints from the lap you actually stopped on, with your live fuel per lap; if one more stop is needed it is added."""
    HIST = 5
    REFUEL_L = 0.5               # fuel gained in the pit lane that makes it a stop (not a drive-through)

    def __init__(self, plan_file: Path):
        self.plan_file = Path(plan_file)
        self.clock = RaceClock()
        self.reset(None, None)

    def reset(self, session, defaults):
        self.session, self.defaults = session, defaults or {}
        self.clock.reset((session or {}).get("my_idx"), self.defaults.get("car_of"), self.defaults.get("class_of"))
        self.use, self.laps_t = deque(maxlen=self.HIST), deque(maxlen=self.HIST)
        self.lap_start_fuel, self.lap_clean = None, True
        self.stint, self.pit_prev, self.was_on_track, self.stint_start_lap, self.laps_done = 1, None, False, None, 0
        self.pit_min, self.pit_lap, self.stops, self.need_box, self.cur_box, self.cur_len = None, None, [], None, None, None
        self.hold_end = None
        self.pit_t0, self.pit_ty0, self.pit_dr0 = None, None, None   # at pit entry: time, tyres used, drivers so far         # race end frozen during in- and out-lap (the stop's time is being lost right then)
        self.plan, self.plan_mtime = None, None
        self._load_plan()

    def _load_plan(self):
        try:
            self.plan_mtime = self.plan_file.stat().st_mtime
            plans = json.loads(self.plan_file.read_text(encoding="utf-8")).get("plans", [])
        except (OSError, ValueError):
            plans = []
        s = self.session
        key = f"{s['track_id']}|{s['car']}" if s else None
        self.plan = next((p for p in plans if p.get("key") == key and p.get("active", True)), None)
        if self.stint == 1 and not self.stops:                     # first stint: the plan's box lap as planned
            st = (self.plan or {}).get("stints") or []
            self.cur_box = st[0].get("box_lap") if st else None
            self.cur_len = st[0].get("laps") if st else None

    def lap_done(self, lap_time, fuel_now, clean):
        if self.lap_start_fuel is not None and fuel_now is not None and clean:
            used = self.lap_start_fuel - fuel_now
            if 0.2 < used < 30:
                self.use.append(used)
        if clean and lap_time:
            self.laps_t.append(lap_time)
        self.laps_done += 1
        self.lap_start_fuel = fuel_now

    def tick(self, t, on_track, pct, lap):
        self.clock.update(t)
        pit, fuel = bool(t.get("OnPitRoad")), t.get("FuelLevel")
        if pit:
            if not self.pit_prev:
                self.pit_lap = lap                                 # the lap you boxed on
                self.pit_t0, self.pit_ty0, self.pit_dr0 = t.get("SessionTime"), _tyres_used(t), t.get("DCDriversSoFar")
            if fuel is not None:
                self.pit_min = fuel if self.pit_min is None else min(self.pit_min, fuel)
        elif self.pit_prev:                                        # pit exit
            added = (fuel or 0) - (self.pit_min if self.pit_min is not None else (fuel or 0))
            ty1, dr1 = _tyres_used(t), t.get("DCDriversSoFar")
            tyres = ty1 is not None and self.pit_ty0 is not None and ty1 > self.pit_ty0
            swap = dr1 is not None and self.pit_dr0 is not None and dr1 > self.pit_dr0
            if self.was_on_track and (added > self.REFUEL_L or tyres or swap):   # a real stop (fuel, tyres or a driver swap)
                t1 = t.get("SessionTime")
                self.stops.append({"stint": self.stint, "lap": self.pit_lap, "added": round(max(0.0, added), 1), "tyres": tyres, "swap": swap,
                                   "pit_s": None if t1 is None or self.pit_t0 is None else round(float(t1) - float(self.pit_t0), 1)})
                self.stint += 1
                self.stint_start_lap = lap
                self.need_box, self.cur_box, self.cur_len = self.pit_lap, None, None
                self.lap_start_fuel = fuel                        # the refuel is not fuel used
            self.pit_min = None
        if on_track and not pit:
            self.was_on_track = True
            if self.stint_start_lap is None:
                self.stint_start_lap = lap
        self.pit_prev = pit
        if self.lap_start_fuel is None:
            self.lap_start_fuel = fuel
        try:
            if self.plan_file.stat().st_mtime != self.plan_mtime:
                self._load_plan()
        except OSError:
            if self.plan:
                self.plan = None

    def _driver_for(self, i):
        """Driver of stint i (0-based): the plan's stint, else the plan's rotation continued."""
        plan = self.plan or {}
        st, drv = plan.get("stints") or [], plan.get("drivers") or []
        if i < len(st):
            return st[i].get("driver")
        if not drv:
            return st[-1].get("driver") if st else None
        return drv[(i // 2 if plan.get("order") == "double" else i) % len(drv)]

    def _spread(self, laps_total, first_idx, cap):
        """Laps per stint for the stints from index first_idx on, covering laps_total: planned lengths kept where possible,
        the difference spread over them, one more stint added while any stint would need more than a tank (cap)."""
        st = (self.plan or {}).get("stints") or []
        laps = [int(s.get("laps") or 0) for s in st[first_idx:]]
        if laps_total <= 0:
            return []
        laps = laps[:laps_total] or [0]
        need = int(np.ceil(laps_total / cap)) if cap else len(laps)
        if len(laps) < need:                                       # one more stop than planned: spread evenly
            laps = [laps_total // need + (1 if k < laps_total % need else 0) for k in range(need)]
        diff = laps_total - sum(laps)
        while diff > 0:
            i = int(np.argmin(laps)); laps[i] += 1; diff -= 1
        while diff < 0:
            i = int(np.argmax(laps)); laps[i] -= 1; diff += 1
        while cap and max(laps) > cap and min(laps) < cap:         # manual long stints: move laps to the shortest
            laps[int(np.argmax(laps))] -= 1
            laps[int(np.argmin(laps))] += 1
        return [n for n in laps if n > 0]

    def fields(self, t, pct, lap, last_lap_time):
        fuel = t.get("FuelLevel")
        plan = self.plan or {}
        st = plan.get("stints") or []
        fpl = float(np.mean(self.use)) if self.use else (plan.get("fuel_per_lap") or self.defaults.get("fuel_per_lap"))
        avg = float(np.mean(self.laps_t)) if self.laps_t else (self.clock.pace(self.clock.me) if self.clock.me is not None else None) \
            or plan.get("lap_time") or self.defaults.get("lap_time")
        margin = float(plan.get("margin_laps", 1) if plan else 1)
        tank = plan.get("tank_l") or self.defaults.get("tank_l")
        pit_loss = float(plan.get("pit_loss_s") or 0) if plan else 0.0
        model = plan.get("pit_lane_s") is not None                   # plan with lane time + refuel rate + tyre time

        def stop_s(add_l, tyres):
            """Time one stop costs: pit lane (drive-through) + service; fuel and tyres together or one after the other."""
            fuel_t = max(0.0, add_l or 0.0) / float(plan.get("refuel_lps") or 2.5)
            ty = float(plan.get("tyre_s") or 0) if tyres else 0.0
            return float(plan["pit_lane_s"]) + (max(fuel_t, ty) if plan.get("tyre_simul", True) else fuel_t + ty)
        frac = max(0.0, 1.0 - (pct or 0))                          # rest of the current lap
        tl, ll = t.get("SessionTimeRemain"), t.get("SessionLapsRemainEx")
        timed = bool((self.session or {}).get("timed"))
        time_left = float(tl) if tl is not None and 0 < tl < 500000 else (0.0 if timed and tl is not None and tl <= 0 else None)
        race = {}
        laps_fuel = fuel / fpl if fuel is not None and fpl else None
        eps = 1e-3                                                   # 39.9999 laps is 40 laps
        cap = int(np.floor(tank / fpl - margin + eps)) if tank and fpl and tank / fpl - margin >= 1 else None   # laps per full tank
        box_in = None if laps_fuel is None else int(np.floor(laps_fuel - frac - margin + eps))
        fuel_box = None if box_in is None else lap + box_in          # last lap the fuel reaches (with margin)

        def future_loss(stops, adds):
            """Seconds the next `stops` stops cost: per stop from the plan's lane / refuel / tyre times (fuel from the re-plan,
            tyres where the plan has them), else your measured stops, else the plan's one pit-loss number."""
            if stops <= 0:
                return 0.0
            if not model:
                return stops * self.clock.pit_loss(self.clock.me, pit_loss)
            full = min(tank, cap * fpl) if cap and fpl and tank else 0.0
            tot = 0.0
            for k in range(stops):
                idx = self.stint + k                                 # plan index of the stint after stop k
                ty = bool(st[idx].get("tyres")) if idx < len(st) else bool(plan.get("tyres_default"))
                tot += stop_s(adds[k] if adds and k < len(adds) else full, ty)
            return tot

        def rest(stops, adds=None):
            """Laps to go, last lap, this stint's box and the stints after it, if `stops` more stops are made."""
            race.clear()
            loss = future_loss(stops, adds)
            per = loss / stops if stops else (pit_loss if not model else 0.0)
            mine = self.clock.my_laps(time_left, stops, avg, per, frac, cap, None) \
                if time_left is not None and avg else None
            if ll is not None and 0 < ll < 30000:                    # lap race: iRacing's count
                laps_left = float(ll)
                race["src"] = "laps"
            elif mine is not None:                                   # timed race: until the leader takes the flag, then my lap
                laps_left = frac + mine[0]
                race.update(mine[1], src="leader")
            elif time_left is not None and avg:                      # timed race without other cars: my pace, minus my stops
                laps_left = max(0.0, time_left - loss) / avg + frac
                race["src"] = "time"
            elif plan.get("total_laps"):
                laps_left = max(0.0, plan["total_laps"] - self.laps_done - (1 - frac))
            else:
                laps_left = None
            end = None if laps_left is None else lap + max(0, int(np.ceil(laps_left - frac - 1e-6)))
            if self.hold_end is not None and race.get("src") in ("leader", "time"):
                end, laps_left = self.hold_end, self.hold_end - lap + frac
                race["held"] = True
            cur_box, cur_len = self.cur_box, self.cur_len
            if self.need_box is not None and end is not None:      # just stopped: this stint's box from the re-plan
                first = self._spread(end - self.need_box, self.stint - 1, cap)
                cur_box, cur_len = ((self.need_box + first[0]) if len(first) > 1 else None), (first[0] if first else None)
            box = min([b for b in (cur_box, fuel_box) if b is not None], default=None)
            if box is not None and end is not None and box >= end:
                box = None                                           # fuel and plan reach the finish
            sched, extra = [], 0
            if box is not None and end is not None:
                frm = box
                laps = self._spread(end - box, self.stint, cap)
                for k, n in enumerate(laps):
                    sched.append({"stint": self.stint + k + 1, "driver": self._driver_for(self.stint + k), "laps": n, "from_lap": frm + 1,
                                  "box_lap": frm + n if k < len(laps) - 1 else None})
                    frm += n
                extra = len(sched) - max(0, len(st) - self.stint) if plan else 0
                if len(sched) == 1 and fpl and fuel is not None and (not plan or extra > 0) \
                        and fuel - fpl * (end - lap + frac) > -self.REFUEL_L:   # a splash of nothing: run to the finish instead
                    sched, extra, box = [], 0, None
            adds_out = []
            if sched and fpl and fuel is not None and box is not None:
                left = max(0.0, fuel - fpl * max(0.0, box - lap + frac))
                for nxt in sched:
                    need = min(tank or 1e9, (nxt["laps"] + margin) * fpl)
                    adds_out.append(max(0.0, need - left)); left = margin * fpl
            return laps_left, end, cur_box, cur_len, box, sched, extra, adds_out

        stops, tried = (max(0, len(st) - self.stint) if plan else 0), {}

        def rest2(n):
            """rest() twice when the plan has per-stop times: the 2nd pass uses the re-plan's fuel to add at each stop."""
            r = rest(n)
            return rest(n, r[7]) if model and r[7] else r

        while stops not in tried:                                    # the stop count changes the laps a timed race has
            tried[stops] = rest2(stops)
            stops = len(tried[stops][5]) + (1 if tried[stops][4] is not None and not tried[stops][5] else 0)
        if len(tried) > 1 and stops not in (k for k in tried if len(tried[k][5]) == k):   # on the edge: take the safer, extra stop
            stops = max(tried, key=lambda k: len(tried[k][5]))
        laps_left, end, cur_box, cur_len, box, sched, extra, adds = rest2(stops)      # again, so `race` matches the chosen stop count
        if self.need_box is not None and end is not None:
            self.cur_box, self.cur_len, self.need_box = cur_box, cur_len, None
        in_pit_now = bool(t.get("OnPitRoad"))
        in_out = in_pit_now or (box is not None and box <= lap) or \
            (bool(self.stops) and self.stint_start_lap is not None and lap <= self.stint_start_lap)
        self.hold_end = (self.hold_end if self.hold_end is not None else end) if in_out else None
        to_finish = (laps_left + margin) * fpl if laps_left is not None and fpl else None
        short = None if cur_box is None or fuel_box is None or fuel_box >= cur_box else cur_box - fuel_box
        add = None
        if fpl and fuel is not None and box is not None:
            at_box = max(0.0, fuel - fpl * max(0.0, box - lap + frac))
            need = (sched[0]["laps"] + margin) * fpl if sched else to_finish
            if need is not None:
                add = max(0.0, min(need, tank or need) - at_box)
        stint_laps = None if self.stint_start_lap is None else max(0, lap - self.stint_start_lap)
        return {"fuel_left": fuel, "per_lap": fpl, "per_lap_src": "live" if self.use else ("plan" if plan.get("fuel_per_lap") else "history"),
                "laps_fuel": laps_fuel, "laps_left": laps_left, "time_left": time_left, "fuel_finish": to_finish, "end_lap": end,
                "fuel_add": add, "box_in": box_in, "box_lap": box,
                "laps_to_box": None if box is None or (in_pit_now and box < lap) else box - lap, "in_pit": in_pit_now,
                "plan_box": cur_box, "box_fuel_lap": fuel_box, "fuel_short_laps": short,
                "to_finish_on_fuel": box is None and end is not None and fuel_box is not None and fuel_box >= end,
                "stint": self.stint, "stints_total": self.stint + len(sched) if (sched or plan or box is not None) else None,
                "extra_stops": extra, "driver": self._driver_for(self.stint - 1) if plan else None,
                "next_driver": sched[0]["driver"] if sched else None, "stint_laps": stint_laps, "stint_plan_laps": cur_len,
                "sched": sched, "stops": list(self.stops), "lap": lap, "stop_s_next": (stop_s(adds[0], bool(st[self.stint].get("tyres")) if self.stint < len(st) else False)
                                                                        if model and adds else None),
                "last_lap": last_lap_time, "avg_lap": avg, "plan_name": plan.get("name"), "has_plan": bool(plan),
                "plan_key": plan.get("key"), "race": dict(race)}


# ============================================================================= engine
class Engine:
    def __init__(self, source, lib_dir: Path, goals_file: Path, log_file: Path, on_event=None, plan_file: Path | None = None):
        self.src, self.lib_dir, self.goals_file, self.log_file = source, Path(lib_dir), Path(goals_file), Path(log_file)
        self.on_event = on_event or (lambda ev: None)
        self.lock = threading.Lock()
        self.stop_flag = False
        self.session = None          # identity of the current session
        self.corners, self.L, self.goal, self.ci = [], None, None, -1   # goal / ci: the goal shown now (next or just measured)
        self.goals, self.gst = [], {}  # active goals here (track order) and per goal id: corner index + this lap's measuring state
        self.show_gid = None         # goal whose result is on screen
        self.goals_mtime = None
        self.buf = None              # current lap samples
        self.lap_no = None
        self.results = deque(maxlen=200)
        self.result_until = 0.0
        self.lap_until = 0.0
        self.fuel_start, self.fuel_laps = None, deque(maxlen=FUEL_HIST)
        self.state = {"connected": False, "session": None, "goal": None, "show": False, "phase": "off"}
        self.best_seg, self.pb = {}, None          # all-time best time per corner (library) and PB lap time for this car
        self.sess_best_seg, self.sess_best_lap = {}, None
        self.last_lap, self.pending_lap = None, None
        self.info_t = 0.0
        self.fuelt = FuelTracker(plan_file or Path(goals_file).with_name("race_plan.json"))
        self.others = OTHERS.OthersRecorder() if OTHERS else None   # laps of the other cars (same model), from the live per-car channels

    # ---------------------------------------------------------------- session + goal
    def _identity(self, tick):
        si = self.src.session_info() or {}
        wi, di = si.get("WeekendInfo") or {}, si.get("DriverInfo") or {}
        sessions = (si.get("SessionInfo") or {}).get("Sessions") or []
        sn = int(tick.get("SessionNum") or 0)
        stype = next((s.get("SessionType") for s in sessions if s.get("SessionNum") == sn), None) or f"Session {sn}"
        me = next((d for d in di.get("Drivers") or [] if d.get("CarIdx") == di.get("DriverCarIdx")), {})
        try:
            my_name = (Path(__file__).resolve().parent / "my_name.txt").read_text(encoding="utf-8-sig").strip()
        except OSError:
            my_name = ""
        tid = wi.get("TrackID")
        suid = tick.get("SessionUniqueID")
        return {"uid": f"{wi.get('SessionID')}-{wi.get('SubSessionID')}-{sn}-{int(suid) if suid is not None else 'x'}-{tid}-{me.get('CarScreenName')}",
                "suid": None if suid is None else int(suid),
                "track_id": tid, "track": wi.get("TrackDisplayName") or wi.get("TrackName") or "", "track_config": wi.get("TrackConfigName") or "",
                "track_name": wi.get("TrackName") or "",
                "car": me.get("CarScreenName") or "", "driver": recording_driver(si, None, my_name)[0], "session_type": stype, "session_num": sn,
                "track_len_m": (_num(wi.get("TrackLength"), 0) or 0) * 1000, "my_idx": di.get("DriverCarIdx"),
                "timed": _is_timed(next((s for s in sessions if s.get("SessionNum") == sn), {}))}

    def _load_goal(self):
        try:
            self.goals_mtime = self.goals_file.stat().st_mtime
            goals = json.loads(self.goals_file.read_text(encoding="utf-8")).get("goals", [])
        except (OSError, ValueError):
            goals = []
        s = self.session
        key = f"{s['track_id']}|{s['car']}" if s else None
        cidx = {c["n"]: i for i, c in enumerate(self.corners)}
        mine = [g for g in goals if g.get("key") == key and g.get("active")]
        self.goals = sorted(mine, key=lambda g: cidx.get(g.get("corner_n"), 1e9))
        self.gst = {g.get("id"): {"ci": cidx.get(g.get("corner_n"), -1)} for g in self.goals}
        for rt in self.gst.values():
            self._reset_goal_lap(rt)
        self.goal = self.goals[0] if self.goals else None
        self.ci = self.gst[self.goal.get("id")]["ci"] if self.goal else -1

    @staticmethod
    def _reset_goal_lap(rt):
        """A new lap: nothing measured yet at this goal's corner."""
        rt.update(evaluated=False, quick=None, quick_final=False, quick_k=0, vmin=None)

    def _measuring(self):
        """(goal, runtime) of every goal whose corner is in the corner template."""
        return [(g, self.gst[g.get("id")]) for g in self.goals if self.gst.get(g.get("id"), {}).get("ci", -1) >= 0]

    def _fuel_defaults(self, s):
        """Fuel per lap, lap time and tank from your earlier sessions with this car here (library), until live data exists."""
        lib = read_library(self.lib_dir)
        if not lib:
            return {}
        same = lambda m: str(m.get("track_id")) == str(s["track_id"]) and m.get("car") == s["car"]
        fh = fuel_history(lib, s["track_id"], s["car"])            # race-pace laps; the plan value is the safe side
        tank = [m["stint"]["tank_l"] for m in lib.get("sessions", {}).values() if same(m) and (m.get("stint") or {}).get("tank_l")]
        lt = [l["time"] for l in lib.get("laps", []) if same(l) and l.get("clean") and l.get("time")]
        return {"fuel_per_lap": fh["plan"], "tank_l": tank[-1] if tank else None,
                "lap_time": float(np.median(lt)) if lt else None}

    def _load_bests(self):
        """All-time best segment per corner (library/segbest, same corner template) and the PB lap for track + car + driver."""
        s, self.best_seg, self.pb = self.session, {}, None
        try:
            doc = BESTS.SegmentStore(self.lib_dir / "segbest").load(s["track_id"], s["car"], s["driver"])
            if doc and self.corners and doc.get("sig") == CORN.template_sig(self.corners):
                self.best_seg = {int(k): v.get("time") for k, v in (doc.get("segments") or {}).items() if v.get("time")}
        except Exception:
            pass
        try:
            laps = read_library(self.lib_dir).get("laps", [])
            ts = [l["time"] for l in laps if l.get("valid") and str(l.get("track_id")) == str(s["track_id"]) and l.get("car") == s["car"]
                  and l.get("driver") == s["driver"] and l.get("time")]
            self.pb = min(ts) if ts else None
        except (OSError, ValueError):
            pass
        self.bests_t = time.time()

    def _new_session(self, ident):
        self.session = ident
        tmpl = CORN.load_template(self.lib_dir, ident["track_id"])
        names = CORN.load_names(NAMES_DIR, ident.get("track_name"), ident.get("track"))    # official turn labels, as in the workbook
        self.corners = CORN.apply_names((tmpl or {}).get("corners") or [], names, (tmpl or {}).get("track_len_m"))
        self.L = (tmpl or {}).get("track_len_m") or ident["track_len_m"] or None
        self.results.clear()
        self.buf, self.lap_no, self.show_gid = None, None, None
        self.fuel_start, self.fuel_laps = None, deque(maxlen=FUEL_HIST)
        self._load_goal()
        self._load_bests()
        if self.others:
            self.others.start(ident, self.src.session_info() or {}, self.L)
        di = (self.src.session_info() or {}).get("DriverInfo") or {}
        drv = di.get("Drivers") or []
        self.fuelt.reset(ident, {**self._fuel_defaults(ident), "car_of": {d.get("CarIdx"): d.get("CarScreenName") for d in drv},
                                 "class_of": {d.get("CarIdx"): d.get("CarClassID", d.get("CarScreenName")) for d in drv}})
        self.sess_best_seg, self.sess_best_lap, self.last_lap, self.pending_lap = {}, None, None, None
        st = ident["session_type"].lower()
        self.allowed = any(k in st for k in SHOW_SESSIONS)
        self.on_event({"type": "live_session", "session": ident, "goal": self.goal, "goals": self.goals, "has_template": bool(self.corners),
                       "coach_allowed": self.allowed})

    # ---------------------------------------------------------------- per-lap measurement
    def _eval_point(self, ci):
        c = self.corners
        if ci < 0:
            return None
        return c[ci + 1]["apex_m"] + EVAL_AFTER_M if ci + 1 < len(c) else None   # None: at the line

    def _measure(self, ci):
        """Key points of goal corner ci from the lap so far, same code as the workbook."""
        b = self.buf
        if not b or len(b["d"]) < 10:
            return None
        d = np.maximum.accumulate(np.asarray(b["d"]))
        c = self.corners[ci]
        need = self.corners[ci - 1]["apex_m"] if ci else 25.0   # the brake search starts at the previous apex
        if b["d"][0] > need or b["pit"]:                                   # joined mid-lap / pit lane: not a real pass
            return None
        end = d[-1]
        grid = np.arange(0.0, min(end, self.L), STEP)
        if len(grid) < 3:
            return None
        ip = lambda k: np.interp(grid, d, np.asarray(b[k]))
        gear = np.asarray(b["gear"])[np.clip(np.searchsorted(d, grid, side="right") - 1, 0, len(d) - 1)]
        ser = {"step": STEP, "v": ip("v"), "thr": ip("thr"), "brk": ip("brk"), "gear": gear}
        kp = CORN.key_points(ser, self.corners)[ci]
        if kp[1] is None:
            return None
        tt = np.asarray(b["t"])
        seg = None
        if d[-1] >= c["seg_end_m"] - STEP:                                 # time through the corner segment, as in the workbook
            seg = float(np.interp(c["seg_end_m"], d, tt) - np.interp(c["seg_start_m"], d, tt))
        entry = None if kp[0] is None else float(np.interp(kp[0], grid, ser["v"]))
        return {"brake_m": kp[0], "apex_m": kp[1], "full_thr_m": kp[2], "min_kmh": kp[3], "gear": kp[4], "kink": kp[0] is None,
                "entry_kmh": None if entry is None else round(entry, 1), "seg_s": None if seg is None else round(seg, 3)}

    def _judge(self, g, ci, v, dist=None):
        """Each enabled check of goal g: ok True / False, or None = not decided yet (only while driving: dist given)."""
        t, u, parts = g.get("targets") or {}, g.get("use") or {}, []
        c, nxt = self.corners[ci], (self.corners[ci + 1]["apex_m"] if ci + 1 < len(self.corners) else self.L)
        tol = lambda k, d: t.get(k) if t.get(k) is not None else d
        if u.get("brake") and t.get("brake_m") is not None:
            dd = None if v["brake_m"] is None else v["brake_m"] - t["brake_m"]
            parts.append({"k": "brake", "val": v["brake_m"], "d": dd, "ok": dd is not None and abs(dd) <= tol("brake_tol", 5)})
        if u.get("min") and t.get("min_kmh") is not None:
            dd = v["min_kmh"] - t["min_kmh"]
            parts.append({"k": "min", "val": v["min_kmh"], "d": dd, "ok": dd >= -tol("min_tol", 3)})
        if u.get("thr") and t.get("full_thr_m") is not None:
            if v["full_thr_m"] is None:
                lim = t["full_thr_m"] + tol("thr_tol", 10)
                ok = None if dist is not None and dist < min(lim, nxt) else False           # not yet at full throttle: wait until it's too late
                parts.append({"k": "thr", "val": None, "d": None, "ok": ok})
            else:
                dd = v["full_thr_m"] - t["full_thr_m"]
                parts.append({"k": "thr", "val": v["full_thr_m"], "d": dd, "ok": dd <= tol("thr_tol", 10)})
        if u.get("entry") and t.get("entry_kmh") is not None:
            dd = None if v["entry_kmh"] is None else v["entry_kmh"] - t["entry_kmh"]
            parts.append({"k": "entry", "val": v["entry_kmh"], "d": dd, "ok": dd is not None and dd >= -tol("entry_tol", 3)})
        if u.get("gear") and t.get("gear") is not None:
            parts.append({"k": "gear", "val": v["gear"], "d": None if v["gear"] is None else v["gear"] - t["gear"], "ok": v["gear"] == int(t["gear"])})
        if u.get("seg") and t.get("seg_s") is not None:
            dd = None if v["seg_s"] is None else v["seg_s"] - t["seg_s"]
            ok = (dd <= tol("seg_tol", 0.05)) if dd is not None else (None if dist is not None and dist < c["seg_end_m"] else False)
            parts.append({"k": "seg", "val": v["seg_s"], "d": dd, "ok": ok})
        oks = [p["ok"] for p in parts]
        hit = False if (not parts or False in oks) else (None if None in oks else True)   # one miss is final at once
        return {"hit": hit, "parts": parts}

    def _rec(self, g, ci, v, r, lap):
        n = self.corners[ci]["n"]
        seg, best, sbest = v.get("seg_s"), self.best_seg.get(n), self.sess_best_seg.get(n)
        return {"t": time.strftime("%Y-%m-%d %H:%M:%S"), "session_uid": self.session["uid"], "key": g["key"],
                "goal_id": g.get("id"), "corner": g.get("corner_label"), "lap": lap,
                "session_type": self.session["session_type"], **{k: v[k] for k in ("brake_m", "min_kmh", "full_thr_m", "gear", "entry_kmh", "seg_s")},
                "best_seg": best, "session_best_seg": sbest, "d_best": None if seg is None or best is None else round(seg - best, 3),
                "d_session_best": None if seg is None or sbest is None else round(seg - sbest, 3),
                # to find this lap again after the session: same session (SessionUniqueID + number) and SessionTime
                "suid": self.session.get("suid"), "session_num": self.session.get("session_num"), "st": round(float(self.tick.get("SessionTime") or 0), 2),
                "ts": round(time.time(), 1), "goal_snap": {k: g.get(k) for k in ("id", "corner_n", "corner_label", "targets", "use", "rule", "note", "source")},
                **r}

    def _quick(self, g, rt, lap, dist):
        """Provisional verdict right after the corner (40 m past the apex, speed rising): shown at once, completed as the
        remaining checks (full throttle, corner time) become known. A failed check makes it a miss immediately."""
        v = self._measure(rt["ci"])
        if v is None:
            return
        r = self._judge(g, rt["ci"], v, dist)
        first = rt["quick"] is None
        rt["quick"] = self._rec(g, rt["ci"], v, r, lap)
        if first or (r["hit"] is not None and not rt["quick_final"]):
            self.result_until, self.show_gid = time.time() + RESULT_S, g.get("id")
        if r["hit"] is not None and not rt["quick_final"]:
            rt["quick_final"] = True
            self.on_event({"type": "live_quick", "result": rt["quick"]})

    def _evaluate(self, g, rt, lap):
        rt["evaluated"] = True
        v = self._measure(rt["ci"])
        if v is None:
            return
        r = self._judge(g, rt["ci"], v)
        n = self.corners[rt["ci"]]["n"]
        seg, sbest = v.get("seg_s"), self.sess_best_seg.get(n)
        rec = self._rec(g, rt["ci"], v, r, lap)
        if seg is not None and (sbest is None or seg < sbest):
            self.sess_best_seg[n] = seg
        self.results.append(rec)
        if rt["quick"] is None:                      # nothing shown yet (e.g. joined late): show it now
            self.result_until, self.show_gid = time.time() + RESULT_S, g.get("id")
        rt["quick"] = None
        try:
            with open(self.log_file, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec) + "\n")
        except OSError:
            pass
        self.on_event({"type": "live_result", "result": rec, "score": self.score()})

    def _lap_done(self, lap, t):
        """A complete lap on track (out / in laps are skipped): lap time vs PB and session best."""
        if not t or t < 10:
            return
        prev_sb = self.sess_best_lap
        self.last_lap = {"lap": lap, "time": round(t, 3), "pb": self.pb, "d_pb": None if self.pb is None else round(t - self.pb, 3),
                         "session_best": prev_sb, "d_session_best": None if prev_sb is None else round(t - prev_sb, 3)}
        if prev_sb is None or t < prev_sb:
            self.sess_best_lap = t
        if self.pb is not None and t < self.pb:
            self.last_lap["new_pb"] = True
        # ✓ = faster than every lap before it this session (or a new PB), ✗ = slower; no verdict on the first lap
        self.last_lap["ok"] = True if self.last_lap.get("new_pb") or (prev_sb is not None and t < prev_sb) else (False if prev_sb is not None else None)
        gl = []                                      # every goal corner of this lap, in track order
        for g, rt in self._measuring():
            gr = next((r for r in reversed(self.results) if r.get("lap") == lap and r.get("goal_id") == g.get("id")), None)
            if gr is None and rt["quick"] and rt["quick"].get("lap") == lap:
                gr = rt["quick"]
            if gr is not None:
                gl.append({"corner": gr.get("corner"), "hit": gr.get("hit")})
        self.last_lap["goals"] = gl
        self.last_lap["goal"] = gl[0] if gl else None
        self.lap_until = max(time.time(), self.result_until) + LAP_S
        self.on_event({"type": "live_lap", "lap": self.last_lap})

    def score(self, g=None):
        """Tally of goal g (default: the goal shown now) over this session's results."""
        g = g or self.goal
        if not g:
            return None
        n = g["rule"]["of"]
        sess = [r for r in self.results if r.get("goal_id") == g.get("id")]          # this session (results reset per session)
        last = sess[-n:]
        h = sum(1 for r in last if r["hit"])
        return {"hits": h, "of": len(last), "need": g["rule"]["hits"], "window": n, "pass": h >= g["rule"]["hits"],
                "laps": [{"lap": r["lap"], "hit": r["hit"]} for r in last],
                "session_hits": sum(1 for r in sess if r["hit"]), "session_laps": len(sess)}

    # ---------------------------------------------------------------- main loop
    def step(self, tick):
        now = time.time()
        self.tick = tick
        if self.session is None or now - self.info_t > 2.0 or (self.session and int(tick.get("SessionNum") or 0) != self.session["session_num"]):
            self.info_t = now
            ident = self._identity(tick)
            if not self.session or ident["uid"] != self.session["uid"]:
                self._new_session(ident)
            if "race" in str(ident.get("session_type", "")).lower():   # race classification: never in the .ibt, so record it live
                try:
                    snap = RESULTS.record(self.src.session_info() or {}, ident["session_num"]) if RESULTS else None   # None: results.py is not in this copy
                    if snap:
                        me = RESULTS.mine(snap) or {}
                        self.on_event({"type": "race_result", "session": ident, "official": snap["official"], "pos": me.get("pos"), "n": snap["n"]})
                except Exception as e:                   # optional feature: never stop the coach
                    self.on_event({"type": "live_error", "error": f"results: {e}"})
            else:
                try:
                    if self.goals_file.stat().st_mtime != self.goals_mtime:
                        self._load_goal()
                        self.on_event({"type": "live_goal", "goal": self.goal, "goals": self.goals})
                except OSError:
                    pass
        if self.session and now - getattr(self, "bests_t", now) > 30:     # a rebuild after the last stint may have new bests
            self._load_bests()
        if not self.L:
            return
        try:
            if self.others:
                self.others.tick(tick)
        except Exception as e:                       # optional feature: a bad sample must never stop the coach
            self.on_event({"type": "live_error", "error": f"others: {e}"})
        on = bool(tick.get("IsOnTrack")) and tick.get("LapDistPct", -1) >= 0
        pct = tick.get("LapDistPct", 0.0)
        dist = pct * self.L
        lap = int(tick.get("Lap") or 0)
        if on:
            wrapped = self.buf is not None and self.buf["d"] and (self.buf["d"][-1] - dist) > self.L * 0.5
            if self.buf is None or wrapped or lap != self.lap_no:
                if self.buf is not None and wrapped and self.buf["d"]:      # close the lap exactly at the line (interpolated crossing)
                    b0 = self.buf
                    dl, tl = b0["d"][-1], b0["t"][-1]
                    tx = tl + (self.L - dl) / max(1e-6, (self.L - dl) + dist) * ((tick.get("SessionTime") or tl) - tl)
                    for k, v in (("d", self.L), ("t", tx), ("v", b0["v"][-1]), ("thr", b0["thr"][-1]), ("brk", b0["brk"][-1]), ("gear", b0["gear"][-1])):
                        b0[k].append(v)
                    if not b0["pit"] and b0["d"][0] < 25:
                        self._lap_done(self.lap_no, tx - b0["t"][0])
                    self.fuelt.lap_done(tx - b0["t"][0] if b0["d"][0] < 25 else None, tick.get("FuelLevel"), not b0["pit"] and b0["d"][0] < 25)
                if self.buf is not None:
                    for g, rt in self._measuring():                      # goal corner is the last one: judge at the line
                        if not rt["evaluated"] and self._eval_point(rt["ci"]) is None:
                            self._evaluate(g, rt, self.lap_no)
                if self.buf is not None and wrapped and self.fuel_start is not None and tick.get("FuelLevel") is not None:
                    used = self.fuel_start - tick["FuelLevel"]
                    if 0 < used < 50 and not self.buf["pit"]:
                        self.fuel_laps.append(used)
                self.buf = {"d": [], "t": [], "v": [], "thr": [], "brk": [], "gear": [], "pit": False}
                self.lap_no = lap
                for rt in self.gst.values():
                    self._reset_goal_lap(rt)
                self.fuel_start = tick.get("FuelLevel")
            b = self.buf
            b["d"].append(dist); b["t"].append(tick.get("SessionTime") or 0.0); b["v"].append((tick.get("Speed") or 0) * 3.6); b["thr"].append((tick.get("Throttle") or 0) * 100)
            b["brk"].append((tick.get("Brake") or 0) * 100); b["gear"].append(tick.get("Gear") or 0)
            if tick.get("OnPitRoad"):
                b["pit"] = True
            for g, rt in self._measuring():
                q = rt["quick"]
                if not rt["evaluated"] and not (rt["quick_final"] and q and None not in [p_["ok"] for p_ in q["parts"]]):
                    c = self.corners[rt["ci"]]
                    if c["apex_m"] - 120 <= dist <= c["apex_m"] + 400:
                        rt["vmin"] = b["v"][-1] if rt["vmin"] is None else min(rt["vmin"], b["v"][-1])
                        rt["quick_k"] += 1
                        if dist >= c["apex_m"] + QUICK_M and b["v"][-1] >= rt["vmin"] + 2 and (q is None or rt["quick_k"] % 6 == 0):
                            self._quick(g, rt, lap, dist)
                ep = self._eval_point(rt["ci"])
                if not rt["evaluated"] and ep is not None and dist >= ep and dist - ep < 400:
                    self._evaluate(g, rt, lap)
        else:
            self.buf = None
        self.fuelt.tick(tick, on, pct, lap)
        self._update_state(tick, on, dist, now)

    def _mark(self, g, ci):
        """Where the brief counts down to: the brake target, or just after the segment start for a kink."""
        t = g.get("targets") or {}
        return t["brake_m"] if (g.get("use") or {}).get("brake") and t.get("brake_m") is not None else self.corners[ci]["seg_start_m"] + 10

    def _focus(self, dist, now):
        """(goal, runtime, metres to its mark) for the overlay: the goal whose result is on screen, else the next goal
        corner ahead. A result gives way early when the next goal corner is already close (RESULT_YIELD_M)."""
        meas = self._measuring()
        if not meas:
            return None, None, None
        for g, rt in meas:                           # in the corner: from its brake mark until its verdict is in
            mark, apex = self._mark(g, rt["ci"]), self.corners[rt["ci"]]["apex_m"]
            past = (dist - mark) % self.L
            if rt["quick"] is None and not rt["evaluated"] and past <= (apex - mark) % self.L + QUICK_M + IN_CORNER_EXTRA_M:
                return g, rt, -past                  # negative: metres past the mark
        nxt = min(((g, rt, (self._mark(g, rt["ci"]) - dist) % self.L) for g, rt in meas), key=lambda x: x[2])
        if now < self.result_until and self.show_gid is not None:
            shown = next(((g, rt, None) for g, rt in meas if g.get("id") == self.show_gid), None)
            if shown and not (nxt[0] is not shown[0] and nxt[2] <= RESULT_YIELD_M):
                return shown
        return nxt

    def _goal_row(self, x, focus, now):
        """One goal for the overlay's goals board: targets, this session's tally and its latest verdict (this lap's
        provisional one while it is being measured, else the last lap's)."""
        rt = self.gst.get(x.get("id")) or {}
        last = rt.get("quick") or next((r for r in reversed(self.results) if r.get("goal_id") == x.get("id")), None)
        return {"id": x.get("id"), "corner_label": x.get("corner_label"), "corner_n": x.get("corner_n"),
                "targets": x.get("targets"), "use": x.get("use"), "rule": x.get("rule"), "score": self.score(x),
                "focus": focus is not None and x.get("id") == focus.get("id"), "measurable": rt.get("ci", -1) >= 0,
                "last": None if last is None else {"hit": last.get("hit"), "lap": last.get("lap"),
                                                   "this_lap": last.get("lap") == self.lap_no,
                                                   "parts": [{"k": p["k"], "ok": p["ok"], "val": p.get("val"), "d": p.get("d")} for p in last.get("parts") or []]}}

    def _update_state(self, tick, on, dist, now):
        g, rt, ahead = self._focus(dist, now) if on else (None, None, None)
        if g is None:                                # off track / no measurable goal: keep showing the first goal
            g = self.goals[0] if self.goals else None
            rt = self.gst.get(g.get("id")) if g else None
        self.goal, self.ci = g, (rt or {}).get("ci", -1)
        phase, cd = "idle", None
        if g and self.ci >= 0 and on:
            if now < self.result_until and ahead is None:
                phase = "result"
            elif now < self.lap_until:
                phase = "lap"
            elif ahead is not None and ahead < 0:
                phase = "corner"                     # past the mark, verdict not in yet
            elif ahead is not None and ahead <= BRIEF_M and not tick.get("OnPitRoad"):
                lead = (tick.get("Speed") or 0) * BRAKE_LEAD_S          # react before the mark, not at it
                phase, cd = "brief", max(0.0, ahead - lead)
        lap = int(tick.get("Lap") or 0)
        fuel = self.fuelt.fields(tick, (dist / self.L) if self.L else 0, lap, (self.last_lap or {}).get("time"))
        st = {"connected": True, "session": self.session, "goal": g, "on_track": on, "in_pits": bool(tick.get("OnPitRoad")), "coach_allowed": getattr(self, "allowed", False),
              "phase": phase if on else "off", "countdown_m": cd, "speed_kmh": (tick.get("Speed") or 0) * 3.6,
              "last": (rt or {}).get("quick") or next((r for r in reversed(self.results) if g and r.get("goal_id") == g.get("id")), None),
              "score": self.score(), "fuel": fuel,
              "goals": [self._goal_row(x, g, now) for x in self.goals],
              "corner": self.corners[self.ci]["label"] if self.ci >= 0 and self.corners else None, "last_lap": self.last_lap,
              "best_seg": self.best_seg.get(self.corners[self.ci]["n"]) if self.ci >= 0 and self.corners else None, "pb": self.pb,
              "has_template": bool(self.corners)}
        with self.lock:
            self.state = st

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def run(self):
        while not self.stop_flag:
            tick = self.src.poll()
            if tick is None:
                if getattr(self.src, "done", False):
                    self.on_event({"type": "live_end"})
                    with self.lock:
                        self.state = {**self.state, "connected": False, "phase": "off"}
                    return
                if self.state.get("connected"):
                    with self.lock:
                        self.state = {"connected": False, "session": None, "goal": None, "phase": "off"}
                    self.session = None
                    self.on_event({"type": "live_disconnected"})
                continue
            try:
                self.step(tick)
            except Exception as e:           # never let one bad tick kill the engine
                self.on_event({"type": "live_error", "error": str(e)})
                time.sleep(0.5)
