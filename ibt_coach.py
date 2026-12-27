"""Pit Notes coach: run this in the background while you drive.

    python ibt_coach.py                 # watches TELEMETRY_FOLDERS from ibt_report.py
    python ibt_coach.py D:\\some\\folder   # other folders / files instead (same as ibt_report.py)

What it does
  * builds the workbook once, then watches the telemetry folders. iRacing writes one .ibt per "enter car" and finishes it
    when you leave the car; as soon as a new file stops growing, the workbook is rebuilt (only the new session).
  * serves the reports on http://localhost:<PORT>. Open pages reload themselves (index) or show a "new data" bar (workbook)
    after a rebuild, and the workbook can save goals (Corners sheet -> "Set as goal") to goals.json next to this script.
  * live (Windows + iRacing): detects the session, car and track by itself, measures your goal corner on every lap and
    shows the in-car overlay (practice / testing only by default). Toggle: Ctrl+Shift+O, the tray icon or the workbook.
  * test without iRacing:  python ibt_coach.py --replay "some session.ibt" --speed 4

Needs pyirsdk (live) and, for the overlay, PySide6 on top of ibt_report.py's packages:  pip install pyirsdk PySide6
Without them it still rebuilds and serves the workbook.  Some parts are files that may be missing from a copy (see features.py:
overlay.py, race_planner.html + planner.py, others.py, results.py); the coach then runs without them.
Stop it with "Quit coach" in the Coach menu of the workbook, in the tray menu, or Ctrl+C in a console.

Console or not: started with pythonw.exe (what the installed "Pit Notes" icon does) there is no console window and
everything is written to <reports>/coach.log; started with python.exe it also prints to the console. Either way the
Coach menu shows / copies that log ("Show log", "Copy log").
"""
from __future__ import annotations

import contextlib
import faulthandler
import json
import os
import platform
import queue
import socket
import sys
import threading
import time
import uuid
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import bests
import corners as corner_mod
import features as FT
import ibt_report as R
import live as LV
import telfolders

PL = None                 # the race planner (planner.py + race_planner.html): not in every copy; without it /race and its /api paths do not exist
if FT.has("planner"):
    import planner as PL

TEAM = None               # the Update button (teamsync.py + team.json): not in every copy
if FT.has("team"):
    import teamsync as TEAM

# ============================================================================= settings
PORT = 8765
POLL_S = 3.0                                # how often the telemetry folders are scanned
STABLE_S = 6.0                              # a file must be unchanged this long before it is built (you have left the car)
GOALS_FILE = R.SCRIPT_DIR / "goals.json"    # goals set in the workbook; also read by the live overlay (later)
OPEN_BROWSER = True                         # open the session list on start
GOAL_LOG = R.SCRIPT_DIR / "goal_log.jsonl"  # every lap measured live at the goal corner (read by the workbook's goal history)
OVERLAY_SETTINGS = R.SCRIPT_DIR / "coach_settings.json"   # overlay on/off, position, scale, hotkey, practice-only
RACE_PLAN = R.SCRIPT_DIR / "race_plan.json"  # stint plans from the race planner (http://localhost:8765/race); the live fuel tracker reads it if it exists
NAMES_DIR = R.SCRIPT_DIR / "tracks_names"   # corner labels / names per track (workbook "Rename", corners.load_names)
BUILD_LOG = "coach.log"                     # in the reports folder: everything the coach prints (also without a console) + the builder's detail lines
BUILD_LOG_MAX = 2_000_000                   # bytes; a bigger log is moved to coach.log.old at start
LOG_SHOW_LINES = 500                        # "Show log" / "Copy log": the last lines
ME_FILE = R.SCRIPT_DIR / "my_name.txt"      # your iRacing name (first-run step in the workbook, Coach menu -> iRacing name)
NAME_MAX = 60                               # characters of an iRacing name
QUIT_WAIT_S = 60.0                          # "Quit coach" waits this long for a running build to finish writing its pages
QUIT_FORCE_S = 8.0                          # ... and ends the process this long after that if something still hangs
LIVE = True                                 # read iRacing live (needs: pip install pyirsdk; Windows with iRacing)
OVERLAY = True                              # in-car overlay window (needs: pip install PySide6)
# =============================================================================

ENGINE = None
OVSET = None
OVERLAY_WHY = ""          # why there is no overlay (shown in the Coach menu)
OV_ANCHORS = ("top-left", "top-center", "top-right", "middle-left", "middle-right", "bottom-left", "bottom-center", "bottom-right")
STATE = {"version": 0, "built_at": None, "building": False, "last": "", "new": []}
CLIENTS: list[queue.Queue] = []
LOCK = threading.Lock()          # one build at a time
GLOCK = threading.Lock()         # goals.json


_CONSOLE = sys.stdout   # where log() prints: the real console, later the _LogTee; a build redirects sys.stdout / sys.stderr into coach.log for a while
QUIT = threading.Event()        # "Quit coach" was asked for (workbook, tray)
QUIT_DONE = threading.Event()   # ... and a running build has finished: the main thread may leave


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, file=_CONSOLE or sys.stdout, flush=True)


class _LogTee:
    """stdout / stderr of the coach: the console (if there is one) and coach.log.  Why: started without a console
    (pythonw.exe) there is no stdout at all, and a traceback or a message must still land in a file a driver can send
    to us.  Opened in append mode like the build's own handle on the same file."""

    encoding = "utf-8"

    def __init__(self, console, path: Path):
        self.console, self.path, self.lock = console, path, threading.Lock()
        self.f = open(path, "a", encoding="utf-8", errors="replace", buffering=1)  # noqa: SIM115 (kept open for the whole run)

    def write(self, s: str) -> int:
        with self.lock:
            if self.console is not None:
                with contextlib.suppress(Exception):     # e.g. a console that can't show a character
                    self.console.write(s)
            with contextlib.suppress(Exception):
                self.f.write(s)
        return len(s)

    def flush(self) -> None:
        with contextlib.suppress(Exception):
            if self.console is not None:
                self.console.flush()
            self.f.flush()

    def isatty(self) -> bool:
        return False


def start_log(out: Path) -> None:
    """Log to <out>/coach.log from now on (see _LogTee).  The old log is moved aside once it is bigger than BUILD_LOG_MAX.
    If the file can't be opened the console stays as it is."""
    global _CONSOLE
    path = out / BUILD_LOG
    with contextlib.suppress(OSError):
        if path.stat().st_size > BUILD_LOG_MAX:
            path.replace(out / (BUILD_LOG + ".old"))
    try:
        out.mkdir(parents=True, exist_ok=True)
        tee = _LogTee(sys.stdout, path)
    except OSError:
        return
    if sys.stdout is not None:
        with contextlib.suppress(Exception):
            sys.stdout.reconfigure(errors="replace")
    sys.stdout = sys.stderr = _CONSOLE = tee
    with contextlib.suppress(Exception):         # a native crash (no Python traceback) still leaves a note in the log
        faulthandler.enable(file=tee.f)
    tee.write(f"\n==== {time.strftime('%Y-%m-%d %H:%M:%S')} Pit Notes start · Python {platform.python_version()} · {platform.platform()}"
              f" · {'console' if tee.console is not None else 'no console'}\n")


def log_tail(out: Path, n: int = LOG_SHOW_LINES) -> str:
    """The last n lines of coach.log with a short header, as plain text (workbook: Coach menu -> Show log / Copy log)."""
    head = f"Pit Notes log: last {n} lines · Python {platform.python_version()} · {platform.platform()}\n\n"
    try:
        with open(out / BUILD_LOG, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 600_000))
            lines = f.read().decode("utf-8", errors="replace").splitlines()[-n:]
    except OSError:
        return head + "(no log yet)\n"
    return head + "\n".join(lines) + "\n"


class _BuildOutput:
    """Stands in for stdout / stderr while ibt_report builds: every line goes to coach.log; the console only gets the
    lines that matter to the driver, in plain words (new session, unreadable file, no sessions yet). Channel /
    KeyError warnings ("! ...") stay in the log: they are normal for some cars and only confuse."""

    def __init__(self, f, log_path: Path):
        self.f, self.log_path, self.buf = f, log_path, ""

    def write(self, s: str) -> int:
        with contextlib.suppress(Exception):
            self.f.write(s)
        self.buf += s
        while "\n" in self.buf:
            line, self.buf = self.buf.split("\n", 1)
            self._echo(line.strip())
        return len(s)

    def _echo(self, st: str) -> None:
        if st.startswith("+ [") and "] " in st:                      # "+ [1.2 MB page, ...] Track | Car | ... | best 1:40.123"
            log("New session: " + st.split("] ", 1)[1])
        elif st.startswith("! ") and ".ibt:" in st:                  # a whole file could not be read: say so
            log(f"Could not read {st[2:].split('.ibt:', 1)[0]}.ibt (it is skipped; details in {self.log_path})")
        elif st.startswith("No sessions yet"):
            log(st)
        elif st.startswith("tool updated since the last run"):
            log("Rebuilding every session once (the app or your name changed; this takes a while) ...")

    def flush(self) -> None:
        with contextlib.suppress(Exception):
            self.f.flush()


@contextlib.contextmanager
def _build_output(out: Path, reason: str):
    """Redirects stdout / stderr into coach.log during a build. If the log can't be opened, output stays on the console."""
    path = out / BUILD_LOG
    with contextlib.ExitStack() as stack:
        try:
            out.mkdir(parents=True, exist_ok=True)
            f = stack.enter_context(open(path, "a", encoding="utf-8", errors="replace"))
        except OSError:
            f = None
        if f is None:
            yield None
            return
        f.write(f"\n==== {time.strftime('%Y-%m-%d %H:%M:%S')} build ({reason})\n")
        bo = _BuildOutput(f, path)
        with contextlib.redirect_stdout(bo), contextlib.redirect_stderr(bo):
            yield f


def broadcast(event: dict) -> None:
    for q in list(CLIENTS):
        with contextlib.suppress(queue.Full):
            q.put_nowait(event)


# ----------------------------------------------------------------------------- build + watch
def _python_exe() -> str:
    """python.exe next to the running interpreter: under pythonw.exe (no console) the builder's output pipe needs a
    normal python.exe; CREATE_NO_WINDOW below keeps it from opening a console of its own."""
    exe = Path(sys.executable)
    py = exe.with_name("python.exe")
    return str(py) if exe.name.lower() == "pythonw.exe" and py.is_file() else str(exe)


def run_build(inputs: list[str], out: Path) -> None:
    """Run ibt_report in its own process.  Why: a build in this process would use the code loaded when the coach
    started, so after an update the running coach kept writing pages with the old code (and overwrote the new ones).
    A fresh process always reads the current files; the live part (overlays, results, server) keeps running.
    Its output goes through stdout, i.e. into coach.log while _build_output is active."""
    import subprocess
    cmd = [_python_exe(), "-u", str(R.SCRIPT_DIR / "ibt_report.py"), *inputs, "-o", str(out), "--no-open"]
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    p = subprocess.Popen(cmd, cwd=str(R.SCRIPT_DIR), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    for line in p.stdout:
        sys.stdout.write(line)
    if p.wait() != 0:
        raise RuntimeError(f"build exited with code {p.returncode}")


def build(inputs: list[str], out: Path, reason: str, new: list[str] | None = None) -> None:
    with LOCK:
        STATE["building"] = True
        broadcast({"type": "building", "reason": reason})
        log("Updating sessions ...")
        try:
            with _build_output(out, reason):
                run_build(inputs, out)
            STATE["last"] = "ok"
        except SystemExit:
            pass
        except Exception as e:                   # keep serving the old reports
            STATE["last"] = f"error: {e}"
            log(f"! Could not update the sessions ({e}). The pages from before still work; details in {out / BUILD_LOG}")
        STATE["building"] = False
        try:                                     # goal labels follow new automatic labels / names files
            sync_goal_labels()
        except Exception as e:                   # optional: goals keep their old label text
            log(f"! goal labels not updated: {e}")
        STATE["version"] += 1
        STATE["built_at"] = time.strftime("%H:%M:%S")
        STATE["new"] = new or []
        broadcast({"type": "rebuilt", "version": STATE["version"], "at": STATE["built_at"], "new": STATE["new"], "status": STATE["last"]})
        if STATE["last"] == "ok":
            log("Ready.")


def scan(inputs: list[str]) -> dict[Path, tuple[int, float]]:
    paths = [Path(p) for p in inputs] if inputs else list(R.TELEMETRY_FOLDERS)
    out = {}
    for p in paths:
        files = sorted(p.rglob("*.ibt")) if p.is_dir() else ([p] if p.suffix.lower() == ".ibt" and p.exists() else [])
        for f in files:
            try:
                st = f.stat()
                out[f] = (st.st_size, st.st_mtime)
            except OSError:
                pass
    return out


def watch(inputs: list[str], out: Path) -> None:
    seen = scan(inputs)                          # everything present at start was handled by the first build
    pending: dict[Path, tuple[int, float]] = {}
    while True:
        time.sleep(POLL_S)
        now = scan(inputs)
        for f, sig in now.items():
            if seen.get(f) != sig:
                pending[f] = sig                 # new or still growing
        ready = [f for f, sig in pending.items() if now.get(f) == sig and time.time() - sig[1] >= STABLE_S]
        if ready:
            for f in ready:
                seen[f] = pending.pop(f)
            names = [f.name for f in ready]
            log("You got out of the car: reading " + ", ".join(names))
            build(inputs, out, "new stint", names)
            start_team_sync(0, auto=True)


# ----------------------------------------------------------------------------- goals
def load_goals() -> list[dict]:
    try:
        return json.loads(GOALS_FILE.read_text(encoding="utf-8")).get("goals", [])
    except FileNotFoundError:
        return []
    except Exception as e:
        log(f"! goals.json unreadable ({e}); starting empty")
        return []


def save_goals(goals: list[dict]) -> None:
    bests.atomic_write(GOALS_FILE, json.dumps({"version": 1, "goals": goals}, indent=2, ensure_ascii=False))


def num(v):
    """A number from JSON / a form field; empty means unset."""
    return None if v in (None, "") else float(v)


def clean_goal(g: dict) -> dict:
    """Keep known fields only, with sane types (the browser is trusted, but goals.json is also hand-edited)."""
    t = g.get("targets") or {}
    use = g.get("use") or {}
    rule = g.get("rule") or {}
    return {
        "id": str(g.get("id") or uuid.uuid4().hex[:10]),
        "key": str(g["key"]), "track": str(g.get("track", "")), "track_config": str(g.get("track_config", "")),
        "car": str(g.get("car", "")), "corner_n": int(g["corner_n"]), "corner_label": str(g.get("corner_label", "")),
        "targets": {k: num(t.get(k)) for k in ("brake_m", "brake_tol", "min_kmh", "min_tol", "full_thr_m", "thr_tol",
                                                 "entry_kmh", "entry_tol", "gear", "seg_s", "seg_tol")},
        "use": {k: bool(use.get(k)) for k in ("brake", "min", "thr", "entry", "gear", "seg")},
        "rule": {"hits": max(1, int(rule.get("hits", 3))), "of": max(1, int(rule.get("of", 5)))},
        "source": str(g.get("source", "manual"))[:80], "note": str(g.get("note", ""))[:300],
        "active": bool(g.get("active", True)), "created": g.get("created") or time.strftime("%Y-%m-%d %H:%M"),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }


# ----------------------------------------------------------------------------- corner labels (tracks_names/<TrackName>.json)
LABEL_MAX = 12          # characters of a corner label ("T13", "T3a")
CNAME_MAX = 40          # characters of a corner name ("Virage du Camion")
NLOCK = threading.Lock()  # tracks_names files


def _line(v, n: int) -> str:
    """One line of plain text from a form field: control characters dropped, trimmed, at most n characters."""
    return "".join(ch for ch in str(v or "") if ch.isprintable()).strip()[:n]


def load_track_names(track_name: str) -> dict:
    """The names file of one track as stored ({"_note": ..., "3": {"label": "T5", "name": "Atwood"}}), {} if none."""
    p = corner_mod.names_path(NAMES_DIR, track_name)
    if not p.is_file():                              # a shared file for several layouts ("_match"): a rename starts from it
        for q in sorted(NAMES_DIR.glob("*.json")):
            try:
                dq = json.loads(q.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(dq, dict) and any(str(m).lower() in track_name.lower() for m in dq.get("_match") or []):
                return {k: v for k, v in dq.items() if k != "_match"}
        return {}
    d = json.loads(p.read_text(encoding="utf-8"))   # ValueError: hand-edited and broken; the caller reports it
    if not isinstance(d, dict):
        raise ValueError(f"{p.name} is not a JSON object")
    return d


def write_track_names(track_name: str, d: dict) -> None:
    """Notes first, then one corner per line in corner order, so the file stays easy to read and edit by hand."""
    notes = [k for k in d if k.startswith("_")]
    nums = sorted((k for k in d if not k.startswith("_")), key=lambda k: int(k))
    rows = [f"  {json.dumps(k)}: {json.dumps(d[k], ensure_ascii=False)}" for k in notes + nums]
    bests.atomic_write(corner_mod.names_path(NAMES_DIR, track_name), "{\n" + ",\n".join(rows) + "\n}\n")


def save_corner_name(body: dict) -> dict:
    """Rename one corner (workbook Corners sheet). Empty label and name = back to the automatic label. Returns
    {"names": file content, "labels": {n: label now}, "goals_updated": count}."""
    track_name = _line(body.get("track_name"), 80)
    if not track_name:
        raise ValueError("this session has no iRacing track name")
    tid, n = str(body.get("track_id", "")), int(body["corner_n"])
    if n < 1:
        raise ValueError("corner_n must be 1 or more")
    label, name = _line(body.get("label"), LABEL_MAX), _line(body.get("name"), CNAME_MAX)
    with NLOCK:
        d = load_track_names(track_name)
        if not d:
            d["_note"] = ("Corner labels set in the workbook (Corners sheet, Rename). Keys = our corner number; "
                          "label = turn number shown, name = corner name.")
        entry = {**({"label": label} if label else {}), **({"name": name} if name else {})}
        if entry:
            d[str(n)] = entry
        else:
            d.pop(str(n), None)
        write_track_names(track_name, d)
    log(f"corner renamed: {track_name} corner {n} -> {label or '(automatic)'} {name}")
    return {"names": resolved_track_names(track_name), "labels": corner_mod.track_labels(OUT / "library", NAMES_DIR, tid, track_name),
            "goals_updated": sync_goal_labels()}


def resolved_track_names(track_name: str) -> dict:
    """The names a served page applies at load: the names file plus, per corner number of this track's template, the
    label and name corners.apply_names gives now. Pages look names up by corner number, but names files are keyed by
    lap position ("_by_position"), so without this a served page fell back to automatic labels and showed other turn
    numbers than the same page opened as a file."""
    d = dict(load_track_names(track_name))
    sessions = (LV.read_library(OUT / "library").get("sessions") or {}).values()
    for tid in {m.get("track_id") for m in sessions if m.get("track_name") == track_name}:
        t = corner_mod.load_template(OUT / "library", tid)
        if not t:
            continue
        names = corner_mod.load_names(NAMES_DIR, track_name)
        for c in corner_mod.apply_names(t["corners"], names, t.get("track_len_m")):
            d[str(c["n"])] = {"label": c["label"], **({"name": c["name"]} if c.get("name") else {})}
    return d


def sync_goal_labels() -> int:
    """Goals store corner_n and the label shown when they were set. Bring corner_label in line with the labels now
    (renamed corners, a new or edited names file, new automatic labels) so the overlay and goal lists name the same
    turn as the workbook. Returns how many goals changed."""
    sessions = (LV.read_library(OUT / "library").get("sessions") or {}).values()
    names = {str(m.get("track_id")): (m.get("track_name"), m.get("track")) for m in sessions}
    changed = 0
    with GLOCK:
        goals = load_goals()
        cache: dict = {}
        for g in goals:
            tid = str(g.get("key", "")).partition("|")[0]
            if tid not in cache:
                cache[tid] = corner_mod.track_labels(OUT / "library", NAMES_DIR, tid, *names.get(tid, ()))
            lab = cache[tid].get(g.get("corner_n"))
            if lab and g.get("corner_label") != lab:
                log(f"goal label: {g.get('track')} corner {g.get('corner_n')} {g.get('corner_label')} -> {lab}")
                g["corner_label"] = lab
                changed += 1
        if changed:
            save_goals(goals)
    if changed:
        broadcast({"type": "goals"})
    return changed


def goal_history(key: str) -> dict:
    """Live-measured laps per session for one track + car, newest first: [{session_uid, date, session_type, goal_id,
    corner, laps, hits}]. Read from GOAL_LOG (one JSON line per lap)."""
    out: dict[str, dict] = {}
    try:
        lines = GOAL_LOG.read_text(encoding="utf-8").splitlines()
    except OSError:
        lines = []
    for ln in lines:
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if key and r.get("key") != key:
            continue
        k = f"{r.get('session_uid')}|{r.get('goal_id')}"
        e = out.setdefault(k, {"session_uid": r.get("session_uid"), "date": r.get("t", "")[:16], "session_type": r.get("session_type"),
                               "goal_id": r.get("goal_id"), "corner": r.get("corner"), "laps": 0, "hits": 0, "detail": []})
        e["laps"] += 1
        e["hits"] += 1 if r.get("hit") else 0
        e["detail"].append({"lap": r.get("lap"), "hit": r.get("hit"), "brake_m": r.get("brake_m"), "min_kmh": r.get("min_kmh")})
    return {"sessions": sorted(out.values(), key=lambda e: e["date"], reverse=True)}


def clean_overlay(body: dict, fuel: bool = False) -> dict:
    """Settings from the Coach menu, checked and clamped. Shared keys for both overlays; fields / sessions only for
    Fuel & stints, practice_only only for the coach."""
    out = {}
    for k, v in body.items():
        if k == "enabled" or (k == "practice_only" and not fuel):
            out[k] = bool(v)
        elif k == "scale":
            out[k] = max(0.6, min(2.0, float(v)))
        elif k == "opacity":
            out[k] = max(0.3, min(1.0, float(v)))
        elif k == "anchor" and v in ("custom",) + OV_ANCHORS:
            out.update(anchor=v, **({"dx": 0, "dy": 0} if v != "custom" else {}))
        elif k == "hotkey":
            out[k] = str(v)[:40].lower()
        elif fuel and k == "fields" and isinstance(v, list):
            out[k] = [str(x) for x in v][:20]
        elif fuel and k == "sessions" and isinstance(v, dict):
            out[k] = {kk: bool(vv) for kk, vv in v.items() if kk in ("practice", "qualify", "race")}
    return out


# ----------------------------------------------------------------------------- name, telemetry folders, quit
def add_telemetry_folder(text: str) -> str:
    """The folder typed in the first-run box: remember it and watch it right away (watch() reads INPUTS every time)."""
    p = str(telfolders.add_own(text))
    if p not in INPUTS:
        INPUTS.append(p)
    _TEL_CACHE["v"] = None
    log(f"Telemetry folder added: {p}")
    return p


_TEL_CACHE: dict = {"t": 0.0, "v": None}


def telemetry_status() -> dict:
    """What the first-run help needs: every watched folder, whether it exists, how many .ibt files it holds (cached 20 s)."""
    if _TEL_CACHE["v"] is not None and time.time() - _TEL_CACHE["t"] < 20:
        return _TEL_CACHE["v"]
    rows = []
    for p in [Path(x) for x in INPUTS] or list(R.TELEMETRY_FOLDERS):
        n = sum(1 for _ in p.rglob("*.ibt")) if p.is_dir() else (1 if p.suffix.lower() == ".ibt" and p.is_file() else 0)
        rows.append({"path": str(p), "exists": p.exists(), "files": n})
    v = {"folders": rows, "files": sum(r["files"] for r in rows)}
    _TEL_CACHE.update(t=time.time(), v=v)
    return v


def my_name() -> str:
    """Your iRacing name, read from my_name.txt every time (ibt_report reads it again in each build process)."""
    return R._my_name()


def known_drivers() -> list[dict]:
    """Driver names found in the sessions already processed, most sessions first: [{"name", "sessions"}]."""
    count: dict[str, int] = {}
    for m in (LV.read_library(OUT / "library").get("sessions") or {}).values():
        if m.get("driver"):
            count[m["driver"]] = count.get(m["driver"], 0) + 1
    return [{"name": k, "sessions": v} for k, v in sorted(count.items(), key=lambda kv: (-kv[1], kv[0]))]


def setup_info() -> dict:
    """First-run state for the workbook: your name, the driver names to pick from, the telemetry folder check, and which
    optional parts this copy has ("features": overlay, planner, others, results; the pages hide what is missing)."""
    return {"name": my_name(), "drivers": known_drivers(), "telemetry": telemetry_status(), "features": FT.available()}


def save_my_name(name: str) -> str:
    """Write my_name.txt and rebuild, so "me" markers and deep links follow.  Why .tool_sig is removed: session pages
    embed the name, and the incremental build only re-makes pages when the tool signature changed.  Corner templates,
    goals and the library are kept (this is not --rebuild)."""
    name = _line(name, NAME_MAX)
    if not name:
        raise ValueError("type your iRacing name")
    bests.atomic_write(ME_FILE, name)
    log(f"iRacing name set: {name}")
    with contextlib.suppress(OSError):
        (OUT / ".tool_sig").unlink()
    threading.Thread(target=build, args=(INPUTS, OUT, "name changed"), daemon=True).start()
    return name


BOOT = f"{time.time():.3f}"      # tells a waiting page that a NEW coach answers (after an update)
SYNC = {"running": False, "step": ""}
SYNC_LOCK = threading.Lock()


def team_info() -> dict:
    """State of the Update button: set up here?, running step, result of the last update."""
    if not TEAM or not TEAM.repo_url():
        return {"on": False}
    s = TEAM.state()
    return {"on": True, **SYNC, **{k: s.get(k) for k in ("updated", "error", "sent", "received", "version", "app", "auth", "account")}, "installed": TEAM._version(R.SCRIPT_DIR), "published": TEAM._version(TEAM.CLONE / "app")}


TEAM_POLL_S = 600.0          # how often a teammate's new sessions are looked for while iRacing is closed


def team_auto() -> None:
    """Share by itself: after each of my sessions (build() calls start_team_sync) and every TEAM_POLL_S.  Only once the button
    has worked (signed in), never with a window, and never replacing the app: that restarts the coach, so it stays a click."""
    while not QUIT.wait(TEAM_POLL_S):
        if not TEAM.iracing_running():
            start_team_sync(0, auto=True)


def start_team_sync(port: int, auto: bool = False) -> bool:
    if auto and not (TEAM and TEAM.repo_url() and TEAM.state().get("updated")):
        return False
    with SYNC_LOCK:
        if SYNC["running"] or QUIT.is_set():
            return False
        SYNC.update(running=True, step="Starting")
    threading.Thread(target=_team_sync, args=(port, auto), daemon=True).start()
    return True


def _team_sync(port: int, auto: bool = False) -> None:
    """Update button.  The work runs in its own process (current code, and git may wait for a sign-in); no build at the same
    time (LOCK).  A new app version is put in place by a helper process after this one has ended, which starts the coach again."""
    import subprocess
    res = {}
    if STATE["building"]:                            # LOCK below waits for it: say so, after an app update that takes minutes
        SYNC["step"] = "Waiting: your sessions are being read first (a few minutes after an app update)"
        broadcast({"type": "team"})
    try:
        with LOCK:
            p = subprocess.Popen([_python_exe(), "-u", str(R.SCRIPT_DIR / "teamsync.py"), "--sync", "--out", str(OUT), *(["--auto"] if auto else [])], cwd=str(R.SCRIPT_DIR),
                                 env=dict(os.environ, PYTHONIOENCODING="utf-8"), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                 encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            for line in p.stdout:
                kind, _, rest = line.rstrip().partition(" ")
                if kind == "STEP":
                    SYNC["step"] = rest
                    broadcast({"type": "team"})
                elif kind == "RESULT":
                    res = json.loads(rest)
                log("update: " + line.rstrip())
            if p.wait() and not auto and not TEAM.state().get("error"):
                TEAM.set_state(error="The update failed. Show log has the details.")
        if res.get("app") and not auto and res.get("iracing"):
            TEAM.set_state(error="Laps are up to date. A new app version is ready: close iRacing and press Update app again.")
        elif res.get("app") and not auto:
            SYNC["step"] = "Installing the new version"
            TEAM.start_detached([_python_exe(), str(R.SCRIPT_DIR / "teamsync.py"), "--apply", "--pid", str(os.getpid()), "--port", str(port)])
            broadcast({"type": "updating", "boot": BOOT})
            request_quit("update")
            return
        if res.get("received"):
            build(INPUTS, OUT, "team laps")
    except Exception as e:
        if not auto:
            TEAM.set_state(error=f"The update failed: {e}")
        log(f"! update failed: {e}")
    SYNC.update(running=False, step="")
    broadcast({"type": "team"})


def request_quit(reason: str) -> None:
    """Stop the coach cleanly: tell the open pages, let a running build finish writing, then leave the main loop (Qt's
    event loop when the overlay runs, else the wait in main()).  Used by the workbook's "Quit coach" and the tray menu."""
    if QUIT.is_set():
        return
    QUIT.set()
    log(f"Quitting ({reason}) ...")
    if reason != "update":                           # an update restarts the coach: the pages wait for it
        broadcast({"type": "quit"})
    threading.Thread(target=_finish_quit, daemon=True).start()


def _finish_quit() -> None:
    time.sleep(0.5)                                  # the browser gets its answer and the quit event first
    LOCK.acquire(timeout=QUIT_WAIT_S)                # a build in progress finishes first; no new one starts (the lock is kept)
    if OVSET:
        OVSET.rt["quit"] = True                      # the Qt timer in overlay.run_overlay sees this within 0.5 s
    QUIT_DONE.set()
    time.sleep(QUIT_FORCE_S)
    os._exit(0)                                      # something hangs (a thread, Qt): end the process anyway


class CoachServer(ThreadingHTTPServer):
    """One coach per port. With SO_REUSEADDR (the http.server default) Windows lets a second coach bind the same port
    silently; the browser then talks to whichever process answers, e.g. an old one with old code."""
    allow_reuse_address = False
    daemon_threads = True

    def handle_error(self, request, client_address):
        # the browser cancelled a download (page reload, tab closed, new data while loading): normal, not an error
        if isinstance(sys.exc_info()[1], (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):                       # Windows only
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def on_live(ev: dict) -> None:
    t = ev.get("type")
    if t == "live_session":
        s = ev["session"]
        gl = ", ".join(g.get("corner_label", "") for g in ev.get("goals") or []) or "none"
        log(f"live: {s['track']} · {s['car']} · {s['session_type']} · goals: {gl}"
            + ("" if ev.get("has_template") else " · New track: drive a few laps and get out once, then set a goal"))
    elif t == "live_result":
        r = ev["result"]
        log(f"lap {r['lap']} {r['corner']}: {'HIT' if r['hit'] else 'miss'}  brake {r['brake_m']}  min {r['min_kmh']}"
            + (f"  corner {r['seg_s']:.2f} s ({r['d_best']:+.2f} to best)" if r.get("seg_s") is not None and r.get("d_best") is not None else ""))
    elif t == "live_lap":
        l = ev["lap"]
        log(f"lap {l['lap']}: {int(l['time'] // 60)}:{l['time'] % 60:06.3f}" + (f"  ({l['d_pb']:+.3f} to PB)" if l.get("d_pb") is not None else ""))
    elif t == "race_result" and ev.get("official"):   # final classification: refresh the car + track pages
        log(f"race result recorded: P{ev.get('pos')} of {ev.get('n')}")
        threading.Thread(target=build, args=(INPUTS, OUT, "race result"), daemon=True).start()
    elif t in ("live_disconnected", "live_end", "live_error"):
        log(t.replace("_", " ") + (f": {ev.get('error')}" if ev.get("error") else ""))
    broadcast(ev)


def start_live(args, out: Path):
    """Live engine in a background thread (iRacing SDK, or --replay). Returns the engine or None."""
    global ENGINE
    if args.replay:
        src = LV.ReplaySource(args.replay, speed=args.speed, loop=args.loop)
        log(f"replay: {Path(args.replay).name} at {args.speed}x")
    else:
        try:
            src = LV.IrsdkSource()
        except ImportError:
            log("Live coach off: a part (pyirsdk) is missing: run Setup.exe again to repair")
            return None
        except Exception as e:                   # e.g. not on Windows
            log(f"live: not available here ({e})")
            return None
        log("Waiting for iRacing ...")
    ENGINE = LV.Engine(src, out / "library", GOALS_FILE, GOAL_LOG, on_event=on_live, plan_file=RACE_PLAN)
    threading.Thread(target=ENGINE.run, daemon=True).start()
    return ENGINE


# ----------------------------------------------------------------------------- http
STARTING_PAGE = """<!doctype html><html lang=en><head><meta charset=utf-8><meta http-equiv=refresh content=3>
<meta name=viewport content="width=device-width,initial-scale=1"><title>Pit Notes</title><style>
body{margin:0;background:#0b0d10;color:#f2f4f7;font:15px/1.5 Inter,system-ui,Segoe UI,sans-serif}
main{max-width:560px;margin:18vh auto 0;padding:0 24px}
.k{font:600 12px/1.2 "Bahnschrift SemiCondensed","Bahnschrift","Arial Narrow",sans-serif;text-transform:uppercase;letter-spacing:.1em;color:#8b939e}
h1{font:600 28px/1.2 "Bahnschrift","Arial Narrow",sans-serif;margin:8px 0 14px}p{color:#8b939e;margin:0 0 10px}
</style></head><body><main><div class=k>Pit Notes</div><h1>Reading your sessions ...</h1>
<p>The first start reads all your telemetry files. With many files this takes a few minutes.</p>
<p>This page opens your sessions by itself when they are ready.</p></main></body></html>"""

_LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, directory=None, **kw):
        super().__init__(*a, directory=str(OUT), **kw)

    def log_message(self, fmt, *args):           # quiet: only errors
        if args and str(args[1])[:1] in "45":
            sys.stderr.write("  http %s\n" % (fmt % args))

    def end_headers(self):
        if self.path.split("?")[0].endswith((".html", ".js", ".json")) or self.path.endswith("/"):
            self.send_header("Cache-Control", "no-store")   # a refresh always shows the newest build
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _local_only(self) -> bool:
        """True for requests from this PC's own pages: peer, Host and (if sent) Origin are all localhost.  Why: any web
        page you visit can make your browser POST to localhost; without this check it could quit the coach or change
        goals and your name."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower()
        origin = self.headers.get("Origin")
        return (self.client_address[0] in ("127.0.0.1", "::1") and host in _LOCAL_HOSTS
                and (origin is None or (urlparse(origin).hostname or "") in _LOCAL_HOSTS))

    def _text(self, text: str, code: int = 200):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in ("/", "/index.html") and not (OUT / "index.html").is_file():   # first start: the first build is still running
            body = STARTING_PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if u.path == "/api/team":
            return self._json(team_info())
        if u.path == "/api/setup":                         # first-run state: name, driver names, telemetry folder check
            return self._json(setup_info())
        if u.path == "/api/log":                           # the last lines of coach.log as plain text (Coach menu: Show log / Copy log)
            if not self._local_only():
                return self._json({"error": "forbidden"}, 403)
            return self._text(log_tail(OUT))
        if u.path == "/api/ping":
            return self._json({"ok": True, "coach": 1, "boot": BOOT, "features": FT.available(), **{k: STATE[k] for k in ("version", "built_at", "building", "last")}})
        if u.path == "/api/goals":
            with GLOCK:
                return self._json({"goals": load_goals()})
        if u.path == "/api/events":
            return self._events()
        if u.path == "/api/live":
            return self._json({"engine": ENGINE is not None, "state": ENGINE.snapshot() if ENGINE else None,
                               "overlay": OVSET.public() if OVSET else None})
        if u.path == "/api/overlay":
            return self._json({"overlay": OVSET.public() if OVSET else None, "why": OVERLAY_WHY})
        if u.path == "/coach_ui.js":                 # the Coach menu shared by every page (only loaded when served by the coach)
            body = (R.SCRIPT_DIR / "coach_ui.js").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if u.path == "/favicon.ico":                 # icon of the app window (browsers ask for it by themselves)
            ico = R.SCRIPT_DIR / "coach.ico"
            if not ico.is_file():
                return self.send_error(404)
            body = ico.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/x-icon")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if PL and u.path in ("/race", "/race/", "/race.html"):  # race planner (stints, drivers, fuel)
            body = (R.SCRIPT_DIR / "race_planner.html").read_text(encoding="utf-8").replace("</body>", '<script src="/coach_ui.js"></script></body>').encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if PL and u.path == "/api/race_plan":
            return self._json({"plans": PL.load_plans(RACE_PLAN)})
        if PL and u.path == "/api/planner_defaults":
            return self._json(PL.planner_defaults(OUT, ENGINE))
        if PL and u.path == "/api/fuel_history":                 # per-session fuel use at one track + car (race planner)
            tid, _, car = (parse_qs(u.query).get("key") or [""])[0].partition("|")
            return self._json(LV.fuel_history(LV.read_library(OUT / "library"), tid, car))
        if u.path == "/api/goal_log":
            return self._json(goal_history((parse_qs(u.query).get("key") or [""])[0]))
        if u.path == "/api/names":                         # corner labels of one track: ?track_name=<iRacing TrackName>
            try:
                with NLOCK:
                    return self._json({"names": resolved_track_names((parse_qs(u.query).get("track_name") or [""])[0])})
            except ValueError as e:
                return self._json({"error": f"names file unreadable: {e}"}, 500)
        return super().do_GET()

    def do_POST(self):
        u = urlparse(self.path)
        if not self._local_only():
            return self._json({"error": "forbidden"}, 403)
        if u.path == "/api/team":                          # the Update button
            if not team_info()["on"]:
                return self._json({"ok": False, "error": "no team repository on this PC"}, 404)
            try:                                           # optional {"account": <GitHub user name>}: sign in with another account
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                if body.get("account"):
                    TEAM.set_account(str(body["account"]))
            except (ValueError, AttributeError, TEAM.TeamError) as e:
                TEAM.set_state(error=str(e), auth=True)
                return self._json({"ok": False, "error": str(e)}, 400)
            return self._json({"ok": start_team_sync(self.server.server_address[1])})
        if u.path == "/api/quit":                          # Coach menu -> Quit coach: same as the tray's "Quit coach"
            self._json({"ok": True})
            request_quit("workbook")
            return None
        if u.path == "/api/telemetry":                     # "my files are somewhere else" (first-run box, Coach menu)
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                p = add_telemetry_folder(str(body.get("path", "")))
            except (ValueError, TypeError, AttributeError, OSError) as e:
                return self._json({"ok": False, "error": str(e)}, 400)
            return self._json({"ok": True, "path": p, "telemetry": telemetry_status()})
        if u.path == "/api/me":                            # your iRacing name (first-run step, Coach menu)
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                name = save_my_name(str(body.get("name", "")))
            except (ValueError, TypeError, AttributeError) as e:
                return self._json({"ok": False, "error": str(e)}, 400)
            return self._json({"ok": True, "name": name})
        if PL and u.path == "/api/race_plan":
            try:
                plans = PL.save_plan(RACE_PLAN, json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}"), num)
            except (ValueError, TypeError) as e:
                return self._json({"ok": False, "error": str(e)}, 400)
            broadcast({"type": "race_plan"})
            return self._json({"ok": True, "plans": plans})
        if u.path == "/api/overlay":
            if not OVSET:
                return self._json({"error": "no overlay running"}, 409)
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            except ValueError:
                body = {}
            act, target = body.pop("action", None), body.pop("target", None)
            cur = (OVSET.get("fuel") or {}) if target == "fuel" else OVSET.d
            clean = clean_overlay(body, fuel=target == "fuel")
            if act == "preview":
                OVSET.rt["preview_until"] = time.time() + 12
            elif act == "nudge":                                   # 10 px steps; a dragged position becomes the preset again
                clean.update(dx=int(cur.get("dx") or 0) + int(body.get("dx", 0)), dy=int(cur.get("dy") or 0) + int(body.get("dy", 0)),
                             **({"anchor": "top-right" if target == "fuel" else "top-center"} if cur.get("anchor") == "custom" else {}))
            elif act == "bind_button" and target != "fuel":
                OVSET.rt.update(joy_binding_until=time.time() + 10, joy_msg="press a button on your wheel or button box …")
            elif act == "clear_button" and target != "fuel":
                clean["joy"] = None
                OVSET.rt["joy_msg"] = ""
            if clean:
                OVSET.set(**({"fuel": clean} if target == "fuel" else clean))
            pub = OVSET.public()
            broadcast({"type": "overlay", "overlay": pub})
            return self._json({"ok": True, "overlay": pub})
        if u.path == "/api/names":                         # rename a corner (workbook Corners sheet)
            try:
                res = save_corner_name(json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}"))
            except (ValueError, TypeError, KeyError) as e:
                return self._json({"ok": False, "error": str(e)}, 400)
            broadcast({"type": "names"})
            return self._json({"ok": True, **res})
        if u.path != "/api/goals":
            return self._json({"error": "not found"}, 404)
        try:
            n = int(self.headers.get("Content-Length", 0))
            g = clean_goal(json.loads(self.rfile.read(n) or b"{}"))
        except Exception as e:
            return self._json({"error": f"bad goal: {e}"}, 400)
        with GLOCK:
            goals = [x for x in load_goals() if x.get("id") != g["id"]]
            if g["active"]:                      # several goals per track + car, but one active goal per corner
                for x in goals:
                    if x.get("key") == g["key"] and x.get("corner_n") == g["corner_n"]:
                        x["active"] = False
            goals.append(g)
            save_goals(goals)
        log(f"goal saved: {g['car']} · {g['track']} · {g['corner_label']}")
        broadcast({"type": "goals"})
        return self._json({"ok": True, "goal": g, "goals": goals})

    def do_DELETE(self):
        u = urlparse(self.path)
        if not self._local_only():
            return self._json({"error": "forbidden"}, 403)
        gid = (parse_qs(u.query).get("id") or [""])[0]
        if u.path != "/api/goals" or not gid:
            return self._json({"error": "not found"}, 404)
        with GLOCK:
            goals = [x for x in load_goals() if x.get("id") != gid]
            save_goals(goals)
        broadcast({"type": "goals"})
        return self._json({"ok": True, "goals": goals})

    def _events(self):                           # server-sent events: rebuilds and goal changes
        q: queue.Queue = queue.Queue(maxsize=50)
        CLIENTS.append(q)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(f"retry: 3000\ndata: {json.dumps({'type': 'hello', 'version': STATE['version']})}\n\n".encode())
            self.wfile.flush()
            while True:
                try:
                    ev = q.get(timeout=15)
                    self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            if q in CLIENTS:
                CLIENTS.remove(q)


def main(argv=None) -> int:
    global OUT
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="*", help=".ibt files or folders (default: TELEMETRY_FOLDERS in ibt_report.py)")
    ap.add_argument("-o", "--out", type=Path, default=R.OUTPUT_DIR)
    ap.add_argument("--port", type=int, default=PORT)
    ap.add_argument("--no-open", action="store_true", default=not OPEN_BROWSER)
    ap.add_argument("--no-watch", action="store_true", help="serve only, don't watch for new files")
    ap.add_argument("--no-live", action="store_true", default=not LIVE, help="don't read iRacing live")
    ap.add_argument("--no-overlay", action="store_true", default=not OVERLAY, help="no in-car overlay window")
    ap.add_argument("--replay", type=Path, help="play an .ibt as if it were live (testing without iRacing)")
    ap.add_argument("--speed", type=float, default=1.0, help="replay speed (1 = real time, 0 = as fast as possible)")
    ap.add_argument("--loop", action="store_true", help="replay in a loop")
    a = ap.parse_args(argv)
    OUT = a.out.resolve()
    INPUTS[:] = a.inputs or [str(p) for p in R.TELEMETRY_FOLDERS]
    inputs = INPUTS                              # the same list: a folder added while running is picked up
    start_log(OUT)
    try:                                         # bind first: a second coach stops here instead of rebuilding for nothing
        srv = CoachServer(("127.0.0.1", a.port), Handler)   # localhost only: not reachable from other machines
    except OSError as e:
        log(f"! Port {a.port} is not free ({e.strerror}). Either the coach is already open (look in the taskbar), "
            "or another program uses this port.")
        return 1
    threading.Thread(target=srv.serve_forever, daemon=True).start()   # before the first build: the window can open at once
    log("Pit Notes is running." + (" Leave this window open while you drive; close it to stop." if sys.__stdout__ is not None else
                                         " Stop it with Quit coach in the Coach menu of the workbook."))
    url = f"http://localhost:{a.port}/index.html"

    def open_window() -> None:
        if a.no_open:
            return
        try:                                     # own app window (Chrome, else Edge), no tabs / address bar
            import appwin
            appwin.open_app(url)
        except Exception:                        # never block the coach on this
            webbrowser.open(url)
    first_run = not (OUT / "index.html").is_file()
    if first_run:                                # nothing to show yet: the window opens on a "reading your sessions" page
        open_window()
    build(inputs, OUT, "start")
    log(f"Workbook: {url}  (opens in your browser)")
    if not a.no_watch:
        threading.Thread(target=watch, args=(inputs, OUT), daemon=True).start()
        log("Watching for new sessions in: " + ", ".join(inputs))
        if TEAM:
            start_team_sync(0, auto=True)
            threading.Thread(target=team_auto, daemon=True).start()
    if not first_run:
        open_window()
    global OVERLAY_WHY
    eng = start_live(a, OUT) if (a.replay or not a.no_live) else None
    want_overlay = eng is not None and not a.no_overlay
    OVERLAY_WHY = "" if want_overlay else ("started with --no-overlay" if a.no_overlay else "live coach off: a part is missing or this is not the iRacing PC. Run Setup.exe again to repair")
    if want_overlay and not FT.has("overlay"):   # overlay.py is not in this copy (public release): no overlay, no tray icon, nothing to repair
        want_overlay, OVERLAY_WHY = False, "not part of this version"
    if want_overlay:
        try:
            import overlay as OV
        except ImportError:
            log("In-car overlay off: a part (PySide6) is missing: run Setup.exe again to repair")
            want_overlay = False
            OVERLAY_WHY = "a part (PySide6) is missing: run Setup.exe again to repair"
    if want_overlay:                             # Qt must own the main thread: the web server moves to a thread
        global OVSET
        OVSET = OV.Settings(OVERLAY_SETTINGS)
        keys = (f"show / hide: {(OVSET.get('hotkey') or '').title()} (coach), {((OVSET.get('fuel') or {}).get('hotkey') or '').title()} (fuel)"
                if sys.platform.startswith("win") else "no global hotkey on this OS")
        log(f"Overlay ready · {keys} · settings: Coach button on any workbook page")
        with contextlib.suppress(KeyboardInterrupt):
            OV.run_overlay(eng, OVSET, open_url=url, quit_cb=lambda: request_quit("tray menu"))
        log("Stopped.")
        return 0
    try:                                         # no overlay: wait here (with a timeout, or Ctrl+C is not seen on Windows)
        while not QUIT_DONE.wait(0.5):
            pass
    except KeyboardInterrupt:
        pass
    log("Stopped.")
    return 0


OUT = R.OUTPUT_DIR
INPUTS: list = []   # telemetry folders of this run (main), reused by the rebuild after a race result
if __name__ == "__main__":
    sys.exit(main())
