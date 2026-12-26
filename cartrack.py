"""Car + track overview pages (reports/cartrack/<track>-<car>.html): every session of one car on one track together.

Answers, top to bottom: am I getting faster here, where do I stand in the field, am I racing clean, do I keep my pace
in races, which corners still cost time, where do my offs happen.  Built from the library (lap lists, corner times,
off-track places, the qualifying field of each race file) plus the race results the live coach records (results.py),
because the .ibt never contains the race classification.

Definitions (agreed with a driver and an analyst view, see CLAUDE.md):
- pace lap: clean (valid, within 105 % of the session best), no off-track / incident flag, not lap 1 of a race.
- typical = median of the pace laps; consistency = IQR (middle half) of the pace laps, robust to one bad lap.
- field position = percentile "faster than X % of the field", always shown with the field size.
- "vs fastest" = gap to the field's MEDIAN qualifying time (pole is shown second: one fast lap skews it).
- incidents / off-tracks per 10 laps are pooled (total / total laps), not averaged per session.
- percentages from fewer than MIN_RACES races are not shown; missing data is "–" with the reason, never 0.
"""
from __future__ import annotations

import html
import json
import re
import statistics as st
from pathlib import Path

import features
if features.has("results"):          # race results recorded live: not in the public release (no Finish column / Results tile)
    import results as RESULTS
else:
    RESULTS = None
from style import CSS, coach_loader, fmt_date, tabs

MIN_RACES = 3          # results tiles (wins, podiums, average finish) need this many recorded races
READY_LAST = 3         # "ready to race" looks at this many most recent sessions
READY_IQR_S = 0.6      # ... consistency: middle half of the pace laps within this many seconds
READY_INC10 = 4.0      # ... incidents per 10 laps at most
READY_GAP_PCT = 1.0    # ... typical lap within this % of the PB
TYPE_COL = {"Practice": "#8b939e", "Lone Qualify": "#b98cff", "Open Qualify": "#b98cff", "Qualify": "#b98cff", "Race": "#3d9bff"}

PAGE_CSS = """
.jump{position:sticky;top:0;z-index:5;background:var(--bg);display:flex;flex-wrap:wrap;gap:4px 28px;padding:10px 150px 10px 0;margin:0 0 10px;border-bottom:1px solid var(--line)}
.jump a{color:var(--mut);font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.1em}.jump a:hover,.jump a.on{color:var(--fg)}
section{scroll-margin-top:56px;min-width:0}
.cols{display:grid;grid-template-columns:minmax(0,1fr);gap:0 48px}
@media(min-width:1500px){.cols{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
.ready{display:flex;gap:16px;align-items:baseline;border-top:1px solid var(--line);padding:10px 0;margin:6px 0 4px;flex-wrap:wrap}
.ready b{font:600 calc(var(--fs) + 2px) var(--lab);text-transform:uppercase;letter-spacing:.1em}.ready span{color:var(--mut)}
h2 .sub{display:inline;margin-left:12px;text-transform:none;letter-spacing:0;font-family:var(--num)}
h2 select{margin-left:14px;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.08em}
td.c{text-align:center}td.num b{font-weight:600}
.heat td{text-align:center;font-family:var(--num);padding:4px 6px}.heat td:first-child{text-align:left;font-family:inherit}
.legend{display:flex;gap:16px;flex-wrap:wrap;color:var(--mut);font-size:var(--fl);margin:6px 0}
.daynote{margin:8px 0 0;color:var(--fg)}
"""


def _slug(text) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:60] or "x"


def page_file(track: str, config: str, car: str) -> str:
    """Same rule as the workbook's link (slugify(track + ' ' + config) + '-' + slugify(car)), so both point to one file."""
    tc = f"{track} {config or ''}"
    return f"{_slug(tc)}-{_slug(car)}.html"


def _dt(s, mode: str = "full") -> str:
    """Dates as dd.mmm ('27.Nov'; the year only when it is not this year, see style.fmt_date); modes 'full' and 'time' add the time."""
    return fmt_date(s, time=mode in ("full", "time"))


def _e(x) -> str:
    return html.escape(str(x if x is not None else ""))


def _fmt(t) -> str:
    if t is None:
        return "–"
    m, s = divmod(float(t), 60)
    return f"{int(m)}:{s:06.3f}"


def _med(a):
    a = [x for x in a if x is not None]
    return st.median(a) if a else None


def _iqr(a):
    a = sorted(x for x in a if x is not None)
    if len(a) < 4:
        return None
    q = st.quantiles(a, n=4)
    return q[2] - q[0]


def _is_race(m) -> bool:
    return "race" in str(m.get("session_type", "")).lower()


def pace_laps(m: dict) -> list[dict]:
    """Laps that show your pace: clean, no off-track / incident flag, not the first lap of a race."""
    laps = m.get("lap_list") or []
    first = min((lp["lap"] for lp in laps), default=None)
    return [lp for lp in laps if lp.get("clean") and not lp.get("flags") and not (_is_race(m) and lp["lap"] == first)]


def _incidents(m: dict) -> int | None:
    v = [lp.get("incidents") for lp in m.get("lap_list") or []]
    return sum(x or 0 for x in v) if any(x is not None for x in v) else None


def _laps_n(m: dict) -> int:
    return len(m.get("lap_list") or [])


def _offs(m: dict) -> int:
    return sum(1 for mo in m.get("moments") or [] if mo.get("type") == "offtrack")


def _faster_pct(pos, n):
    return None if not pos or not n or n < 2 else (n - pos) / (n - 1) * 100


# ----------------------------------------------------------------------------- one page
NO_QUALI_PCT = 10.0   # a qualifying "lap" this much slower than pole is not a real lap (iRacing still gives a position): shown as "no time"


def _quali_ok(q: dict) -> bool:
    """The race has a qualifying position from a real lap (not missing, not a lap far off the field)."""
    return bool(q.get("pos") and q.get("mine") and q.get("pole") and q["mine"] <= q["pole"] * (1 + NO_QUALI_PCT / 100))


def _session_rows(ss: list[dict], res: dict) -> list[dict]:
    """Per session: the numbers every section uses."""
    rows = []
    for m in ss:
        pl = [lp["time"] for lp in pace_laps(m)]
        f = m.get("field") or {}
        q = f.get("quali") or {}
        r = res.get((m.get("subsession_id"), m.get("session_num"))) if _is_race(m) else None
        me = RESULTS.mine(r) if r else None
        rows.append({"m": m, "best": m.get("best"), "typ": _med(pl), "iqr": _iqr(pl), "n_pace": len(pl),
                     "inc": _incidents(m), "laps": _laps_n(m), "offs": _offs(m), "field": f, "q": q,
                     "result": r, "me": me})
    return rows


def _races(rows: list[dict]) -> list[dict]:
    """One entry per race.  Files with the same subsession and session number are one race (the car was entered twice): they
    count once, with laps and incidents added up and the typical lap taken over all their pace laps."""
    groups: dict = {}
    for x in rows:
        if _is_race(x["m"]):
            m = x["m"]
            groups.setdefault((m.get("subsession_id"), m.get("session_num")) if m.get("subsession_id") else (m["slug"],), []).append(x)
    out = []
    for g in groups.values():
        rep = max(g, key=lambda x: x["laps"])
        incs = [x["inc"] for x in g if x["inc"] is not None]
        out.append(dict(rep, files=g, laps=sum(x["laps"] for x in g), inc=sum(incs) if incs else None,
                        typ=_med([lp["time"] for x in g for lp in pace_laps(x["m"])]), first=min(x["m"].get("sort_key") or "" for x in g)))
    return sorted(out, key=lambda x: x["first"])


def _tiles(rows, races, pb, pb_m, opt) -> str:
    tile = lambda lab, val, sub, cls="": f"<div class=tile><small>{lab}</small><b class='{cls}'>{val}</b><span>{sub}</span></div>"   # noqa: E731
    h = tile("Personal best", _fmt(pb), f"{_e(pb_m['session_type'])} · {_e(_dt(pb_m['date']))}" + (f" · optimal {_fmt(opt)}" if opt else ""), "p")
    recent = [x for x in rows[-5:] if x["typ"]]
    typ = _med([lp["time"] for x in recent for lp in pace_laps(x["m"])])
    h += tile("Typical lap · last 5 sessions", _fmt(typ), f"{typ - pb:+.2f} s ({(typ - pb) / pb * 100:+.2f} %) vs your PB · {sum(x['n_pace'] for x in recent)} laps" if typ and pb else "needs clean laps")
    qs = [x for x in races if _quali_ok(x["q"])]
    if qs:
        fp = st.mean(_faster_pct(x["q"]["pos"], x["q"]["n"]) for x in qs)
        h += tile("Qualifying vs the field", f"{fp:.0f} %", f"you qualify faster than {fp:.0f} % of the field on average · {len(qs)} race{'s' if len(qs) != 1 else ''}, field {min(x['q']['n'] for x in qs)} to {max(x['q']['n'] for x in qs)} cars")
    else:
        h += tile("Qualifying vs the field", "–", "no race with a qualifying time yet")
    rp = [(x["typ"] - x["q"]["mine"], (x["typ"] / x["q"]["mine"] - 1) * 100) for x in races if x["typ"] and _quali_ok(x["q"]) and _good_quali(x["q"], pb)]
    rps, rpp = _med([a for a, _ in rp]), _med([b for _, b in rp])
    h += tile("Race pace vs your qualifying lap", f"{rps:+.2f} s" if rp else "–", f"per lap ({rpp:+.2f} %) · typical race lap, median of {len(rp)} races" if rp else "needs races with a qualifying lap",
              "" if not rp else ("g" if rpp < 0.6 else "y" if rpp < 1.2 else "r"))
    laps = sum(x["laps"] for x in rows if x["inc"] is not None)
    inc = sum(x["inc"] for x in rows if x["inc"] is not None)
    offs = sum(x["offs"] for x in rows)
    tl = sum(x["laps"] for x in rows)
    h += tile("Incidents per 10 laps", f"{inc / laps * 10:.1f}" if laps else "–", f"{offs / tl * 10:.1f} off-tracks per 10 laps · {tl} laps" if tl else "", "" if not laps else ("g" if inc / laps * 10 < 2 else "y" if inc / laps * 10 < 4 else "r"))
    rec = [x for x in races if x["me"] and x["result"].get("official")]
    if not RESULTS:                              # no recorded race results in this copy: no Results tile
        pass
    elif len(rec) >= MIN_RACES:
        wins = sum(1 for x in rec if x["me"]["pos"] == 1)
        pod = sum(1 for x in rec if (x["me"]["pos"] or 99) <= 3)
        gain = [x["me"]["grid"] - x["me"]["pos"] for x in rec if x["me"].get("grid") and x["me"].get("pos")]
        h += tile("Results", f"{wins} {'win' if wins == 1 else 'wins'}", f"{pod} podium{'s' if pod != 1 else ''} · {len(rec)} recorded races" + (f" · {st.mean(gain):+.1f} places from the grid" if gain else ""), "g" if wins else "")
    else:
        h += tile("Results", "–", f"recorded live from your next races ({len(rec)} of {MIN_RACES} needed)")
    return f"<div class=tiles>{h}</div>"


def _ready(rows, pb) -> str:
    last = [x for x in rows[-READY_LAST:]]
    if not last or not pb:
        return ""
    iqr = _med([x["iqr"] for x in last])
    laps = sum(x["laps"] for x in last if x["inc"] is not None)
    inc10 = sum(x["inc"] for x in last if x["inc"] is not None) / laps * 10 if laps else None
    typ = _med([lp["time"] for x in last for lp in pace_laps(x["m"])])
    gap = (typ - pb) / pb * 100 if typ else None
    checks = [("consistent", iqr is not None and iqr <= READY_IQR_S, f"middle half of your laps within {iqr:.2f} s" if iqr is not None else "too few clean laps"),
              ("clean", inc10 is not None and inc10 <= READY_INC10, f"{inc10:.1f} incidents per 10 laps" if inc10 is not None else "no incident data"),
              ("on pace", gap is not None and gap <= READY_GAP_PCT, f"typical lap {gap:.2f} % off your PB" if gap is not None else "no typical lap")]
    ok = sum(c[1] for c in checks)
    word, cls = ("Ready to race", "g") if ok == 3 else ("Nearly ready", "y") if ok == 2 else ("Practise first", "r")
    why = " · ".join(f"{'✓' if c[1] else '✗'} {c[2]}" for c in checks)
    return f"<div class=ready><b class={cls}>{word}</b><span>last {len(last)} sessions: {_e(why)}</span></div>"


def _pace_chart(rows, pb) -> tuple[str, dict]:
    xs = list(range(1, len(rows) + 1))
    lab = [f"{_dt(x['m']['date'], 'time')} {x['m']['session_type']}" for x in rows]
    tr = []
    for typ, col in TYPE_COL.items():
        idx = [i for i, x in enumerate(rows) if x["m"]["session_type"] == typ]
        if not idx:
            continue
        tr.append({"type": "scatter", "mode": "markers", "name": f"{typ} · typical", "x": [xs[i] for i in idx], "y": [rows[i]["typ"] - pb if rows[i]["typ"] else None for i in idx],
                   "marker": {"color": col, "size": 9}, "error_y": {"type": "data", "symmetric": True, "array": [(rows[i]["iqr"] or 0) / 2 for i in idx], "color": col, "thickness": 1, "width": 0},
                   "text": [f"{lab[i]}<br>typical {_fmt(rows[i]['typ'])} · {rows[i]['n_pace']} laps" for i in idx], "hoverinfo": "text"})
        tr.append({"type": "scatter", "mode": "markers", "name": f"{typ} · best", "x": [xs[i] for i in idx], "y": [rows[i]["best"] - pb if rows[i]["best"] else None for i in idx],
                   "marker": {"color": col, "size": 7, "symbol": "line-ew-open", "line": {"width": 2, "color": col}},
                   "text": [f"{lab[i]}<br>best {_fmt(rows[i]['best'])}" for i in idx], "hoverinfo": "text", "showlegend": False})
    run, pbs = None, []
    for i, x in enumerate(rows):
        if x["best"] and (run is None or x["best"] < run - 1e-6):
            run = x["best"]; pbs.append(i)
    tr.append({"type": "scatter", "mode": "markers", "name": "new PB", "x": [xs[i] for i in pbs], "y": [rows[i]["best"] - pb for i in pbs],
               "marker": {"color": "#b98cff", "size": 13, "symbol": "star"}, "text": [f"new PB {_fmt(rows[i]['best'])}" for i in pbs], "hoverinfo": "text"})
    days = [x["m"]["date"][:10] for x in rows]
    tops = [v for x in rows for v in (x["typ"], x["best"]) if v]
    ymax = min(3.0, max((v - pb for v in tops), default=1.0) + 0.2)   # slow first runs / spins would squash the chart: cap at 3 s
    lay = {"xaxis": {"tickvals": xs, "ticktext": [_dt(d, "short") if i == 0 or d != days[i - 1] else "" for i, d in enumerate(days)], "title": "sessions, oldest first (date at the first session of each day)"},
           "yaxis": {"title": "seconds slower than your PB", "range": [-0.15, ymax]}}
    return "pace", {"data": tr, "layout": lay}


def _good_quali(q: dict, pb) -> bool:
    """A qualifying lap that shows your pace (not a spin / cut-short run): within 3 % of your PB.  Never in team races: the
    car's qualifying lap may be the teammate's."""
    return bool(not q.get("team") and q.get("mine") and pb and q["mine"] <= pb * 1.03)


def _field_table(races, pb) -> str:
    if not races:
        return "<p class=note>No races on this car and track yet.</p>"
    body = ""
    for x in reversed(races):
        m, q, f, me = x["m"], x["q"], x["field"], x["me"]
        ok = _quali_ok(q)
        fp = _faster_pct(q.get("pos"), q.get("n")) if ok else None
        gm = (q["mine"] - q["median"]) / q["median"] * 100 if ok and q.get("median") else None
        gp = (q["mine"] - q["pole"]) / q["pole"] * 100 if ok and q.get("pole") else None
        rp = (x["typ"] - q["mine"]) if x["typ"] and ok and _good_quali(q, pb) else None
        start = f"started P{me['grid']}" if me and me.get("grid") else ""
        if ok:
            qcell = f"P{q['pos']} / {q['n']}"
        elif q.get("pos"):
            qcell = f"<span class=y title='Your qualifying lap was far off the field (or missing), so it is left out of the averages'>no time</span><span class=sub>{start}</span>"
        else:
            qcell = f"<span class=dim>–</span><span class=sub>{start}</span>"
        fin = (f"P{me['pos']} / {x['result']['n']}" + (f"<span class=sub>from P{me['grid']}</span>" if me.get("grid") else "")) if me else "<span class=dim title='Race results are recorded live by the coach; this race was before that'>not recorded</span>"
        href = f"../sessions/{_e(m['slug'])}.html"
        files = f"<span class=sub>{len(x['files'])} files · {x['laps']} laps</span>" if len(x["files"]) > 1 else ""
        body += (f"<tr data-href='{href}'><td><a href='{href}'>{_e(_dt(m['date']))}</a>{files}</td><td class=num>{f.get('n') or '–'}</td><td class=num>{f.get('sof') or '–'}</td>"
                 f"<td class=num>{qcell}</td><td class=num>{f'{fp:.0f} %' if fp is not None else '–'}</td>"
                 f"<td class=num>{'–' if gm is None else f'{gm:+.2f} %'}</td><td class=num>{'–' if gp is None else f'+{gp:.2f} %'}</td>"
                 f"<td class=num>{_fmt(x['typ'])}<span class=sub>{'' if rp is None else f'{rp:+.2f} s vs your quali lap'}</span></td>{f'<td class=num>{fin}</td>' if RESULTS else ''}"
                 f"<td class=num>{'–' if x['inc'] is None else x['inc']}</td></tr>")
    return ("<div class=wrap><table class=cards><thead><tr><th>Race</th><th class=num title='Cars in the race'>Field</th><th class=num title='Strength of field: average iRating'>SoF</th>"
            "<th class=num>Qualifying</th><th class=num title='Share of the field you out-qualified'>Faster than</th><th class=num title='Your qualifying lap against the median qualifying lap of the field'>vs field median</th>"
            "<th class=num title='Your qualifying lap against pole'>vs pole</th><th class=num>Typical race lap</th>" + ("<th class=num>Finish</th>" if RESULTS else "") + "<th class=num>Incidents</th></tr></thead><tbody>"
            + body + "</tbody></table></div>")


def _day_charts(rows, pb) -> dict:
    """Per day driven: best and typical lap of every session against the time of day, so you see whether the day went up or
    down.  {iso day: {label, data, layout, note}} for the picker on the page; same style as the "Am I getting faster" chart."""
    days: dict = {}
    for x in rows:
        if (x["best"] or x["typ"]) and len(x["m"].get("date") or "") >= 16:
            days.setdefault(x["m"]["date"][:10], []).append(x)
    out = {}
    for d, xs in days.items():
        t = [x["m"]["date"] for x in xs]
        hm = lambda x: x["m"]["date"][11:16]   # noqa: E731
        short = lambda x: {"Practice": "Practice", "Lone Qualify": "Qualify", "Open Qualify": "Qualify", "Race": "Race"}.get(x["m"]["session_type"], x["m"]["session_type"])   # noqa: E731
        tr = [{"type": "scatter", "mode": "lines+markers", "name": "typical lap", "x": t, "y": [x["typ"] - pb if x["typ"] else None for x in xs], "connectgaps": True,
               "line": {"color": "#3d9bff", "width": 2}, "marker": {"color": "#3d9bff", "size": 10},
               "error_y": {"type": "data", "symmetric": True, "array": [(x["iqr"] or 0) / 2 for x in xs], "color": "#3d9bff", "thickness": 1, "width": 0},
               "text": [f"{hm(x)} {short(x)}<br>typical {_fmt(x['typ'])} · {x['n_pace']} laps" for x in xs], "hoverinfo": "text"},
              {"type": "scatter", "mode": "lines+markers+text", "name": "best lap", "x": t, "y": [x["best"] - pb if x["best"] else None for x in xs], "connectgaps": True,
               "line": {"color": "#b98cff", "width": 1, "dash": "dot"}, "marker": {"color": "#b98cff", "size": 9, "symbol": "diamond"},
               "text": [short(x) for x in xs], "textposition": "bottom center", "textfont": {"color": "#8b939e", "size": 12},
               "hovertext": [f"{hm(x)} {short(x)}<br>best {_fmt(x['best'])}" for x in xs], "hoverinfo": "text"}]
        vals = [v for x in xs for v in (x["typ"], x["best"]) if v]
        lay = {"xaxis": {"type": "date", "tickformat": "%H:%M", "title": "time of day"},
               "yaxis": {"title": "seconds slower than your PB", "range": [min(-0.15, min(v - pb for v in vals) - 0.25), min(3.0, max(v - pb for v in vals) + 0.3)]}}
        typs = [x for x in xs if x["typ"]]
        if len(typs) >= 2:
            dv = typs[-1]["typ"] - typs[0]["typ"]
            word = ("<span class=g>faster</span>" if dv < -0.05 else "<span class=r>slower</span>") if abs(dv) >= 0.05 else "about the same"
            note = (f"Typical lap {abs(dv):.2f} s {word} at {_e(hm(typs[-1]))} than at {_e(hm(typs[0]))}." if abs(dv) >= 0.05 else f"Typical lap {word} at {_e(hm(typs[-1]))} as at {_e(hm(typs[0]))}.")
        else:
            note = "One session with a typical lap this day: nothing to compare yet."
        bx = min((x for x in xs if x["best"]), key=lambda x: x["best"], default=None)
        if bx:
            note += f" Best lap of the day {_fmt(bx['best'])} ({_e(hm(bx))} {_e(short(bx))})."
        out[d] = {"label": f"{_dt(d)} · {len(xs)} session{'s' if len(xs) != 1 else ''}", "data": tr, "layout": lay, "note": note}
    return dict(sorted(out.items(), reverse=True))


def _race_profile(rows) -> tuple[str, dict] | None:
    rs = [x for x in rows if _is_race(x["m"]) and len(x["m"].get("lap_list") or []) >= 3]
    if not rs:
        return None
    tr, per_lap = [], {}
    for x in rs:
        base = x["q"]["mine"] if _good_quali(x["q"], x["best"] and min(r["best"] for r in rows if r["best"])) else x["best"]
        laps = [lp for lp in x["m"]["lap_list"] if lp.get("time")]
        ys = [lp["time"] - base if lp["time"] - base < 8 else None for lp in laps]   # spins / stops off the chart
        for k, y in enumerate(ys, 1):
            if y is not None:
                per_lap.setdefault(k, []).append(y)
        tr.append({"type": "scatter", "mode": "lines", "x": list(range(1, len(ys) + 1)), "y": ys, "line": {"color": "rgba(150,158,172,.35)", "width": 1},
                   "hoverinfo": "text", "text": [f"{_dt(x['m']['date'], 'time')} · lap {k}" for k in range(1, len(ys) + 1)], "showlegend": False, "connectgaps": False})
    ks = sorted(per_lap)
    tr.append({"type": "scatter", "mode": "lines+markers", "name": "typical race", "x": ks, "y": [_med(per_lap[k]) for k in ks], "line": {"color": "#3d9bff", "width": 3}, "marker": {"size": 6}})
    lay = {"xaxis": {"title": "race lap (lap 1 includes the standing start)", "dtick": 1}, "yaxis": {"title": "s slower than your quali lap", "zeroline": True, "range": [-1, 3]}}
    return "prof", {"data": tr, "layout": lay}


def _corner_heat(rows, cs) -> str:
    """Rows = corners, columns = sessions: typical corner time minus your best piece of that corner (all sessions)."""
    if not cs:
        return "<p class=note>No corner definitions for this track yet.</p>"
    nc = len(cs)
    use = [x for x in rows if (x["m"].get("ct") or {}).get("laps") and all(len(r["t"]) == nc for r in x["m"]["ct"]["laps"])]
    if not use:
        return "<p class=note>No corner times yet.</p>"
    best = [min((r["t"][c] for x in use for r in x["m"]["ct"]["laps"] if r.get("clean") and r["t"][c] is not None), default=None) for c in range(nc)]
    typ = []
    for x in use:
        ok = {lp["lap"] for lp in pace_laps(x["m"])}
        laps = [r for r in x["m"]["ct"]["laps"] if r["lap"] in ok]
        typ.append([_med([r["t"][c] for r in laps]) for c in range(nc)])
    show = use[-12:]
    tq = typ[-12:]
    loss_now = [(_med([t[c] for t in tq[-3:] if t[c] is not None]) or 0) - (best[c] or 0) for c in range(nc)]
    order = sorted(range(nc), key=lambda c: -loss_now[c])

    def cell(v):
        if v is None:
            return "<td class=dim>–</td>"
        a = max(0.0, min(1.0, v / 0.4))   # 0 s = green, 0.4 s or more = red
        col = f"rgba({int(47 + a * 208)},{int(210 - a * 133)},{int(124 - a * 30)},{0.18 + 0.5 * a:.2f})"
        return f"<td style='background:{col}' title='{v:.3f} s slower than your best piece'>{v:.2f}</td>"
    head = "".join(f"<th class=c title='{_e(_dt(x['m']['date']))} {_e(x['m']['session_type'])}'>{_e(_dt(x['m']['date'], 'short'))}<span class=sub>{_e(x['m']['session_type'][:4])}</span></th>" for x in show)
    body = ""
    for c in order:
        lab = cs[c].get("label") or f"T{cs[c].get('n')}"
        nm = cs[c].get("name") or ""
        first, last = next((t[c] for t in tq if t[c] is not None), None), next((t[c] for t in reversed(tq) if t[c] is not None), None)
        trend = "" if first is None or last is None or best[c] is None else (f"<span class=g> {first - last:.2f} s better</span>" if first - last > 0.03 else f"<span class=r> {last - first:.2f} s worse</span>" if last - first > 0.03 else "")
        body += f"<tr><td><b>{_e(lab)}</b> <span class=dim>{_e(nm)}</span>{trend}</td>" + "".join(cell(None if t[c] is None or best[c] is None else t[c] - best[c]) for t in tq) + "</tr>"
    return (f"<div class='wrap sc'><table class=heat><thead><tr><th>Corner · biggest loss now first</th>{head}</tr></thead><tbody>{body}</tbody></table></div>"
            "<p class=note>Each cell: your typical time for that corner (brake point to the next brake point) minus your best piece of it from any session. Green = close to your best, red = 0.4 s or more. Last 12 sessions.</p>")


def _incident_map(rows, cs) -> tuple[str, dict] | None:
    ol = next((x["m"].get("outline") for x in reversed(rows) if x["m"].get("outline")), None)
    mos = [(x["m"], mo) for x in rows for mo in x["m"].get("moments") or []]
    if not ol:
        return None
    xs, ys = [p[0] for p in ol], [p[1] for p in ol]
    at = lambda m: ol[min(len(ol) - 1, max(0, int(round(m / 10))))]   # noqa: E731  outline every 10 m
    tr = [{"type": "scatter", "mode": "lines", "x": xs + xs[:1], "y": ys + ys[:1], "line": {"color": "#2a303b", "width": 6}, "hoverinfo": "skip", "showlegend": False}]
    for typ, col, nm in (("offtrack", "#ff4d5e", "off-track"), ("spin", "#b98cff", "spin"), ("incident", "#f5d020", "incident")):
        pts = [(m, mo) for m, mo in mos if mo["type"] == typ]
        if pts:
            tr.append({"type": "scatter", "mode": "markers", "name": nm, "x": [at(mo["m"])[0] for _, mo in pts], "y": [at(mo["m"])[1] for _, mo in pts],
                       "marker": {"color": col, "size": 9, "opacity": .75, "symbol": "x" if typ == "offtrack" else "circle"},
                       "text": [f"{nm} at {mo['m']:.0f} m · {_dt(m['date'], 'time')} {m['session_type']} lap {mo['lap']}" for m, mo in pts], "hoverinfo": "text"})
    for c in cs:
        p = at(c["apex_m"])
        tr.append({"type": "scatter", "mode": "text", "x": [p[0]], "y": [p[1]], "text": [c.get("label") or ""], "textfont": {"color": "#8b939e", "size": 11}, "hoverinfo": "skip", "showlegend": False, "textposition": "top center"})
    lay = {"xaxis": {"visible": False}, "yaxis": {"visible": False, "scaleanchor": "x"}, "margin": {"l": 10, "r": 10, "t": 10, "b": 10}}
    return "imap", {"data": tr, "layout": lay}


def _hotspots(rows, cs) -> str:
    offs = [mo["m"] for x in rows for mo in x["m"].get("moments") or [] if mo["type"] in ("offtrack", "spin")]
    if not offs:
        return "<p class=note>No off-tracks or spins recorded. Nice.</p>"
    bins: dict = {}
    for m in offs:
        bins.setdefault(int(m // 60), []).append(m)
    top = sorted(bins.values(), key=len, reverse=True)[:3]
    out = []
    for b in top:
        if len(b) < 2:
            continue
        mid = st.median(b)
        prev = max((c for c in cs if c["apex_m"] <= mid), key=lambda c: c["apex_m"], default=None)
        where = f" (after {prev.get('label')}{' ' + prev['name'] if prev.get('name') else ''})" if prev else ""
        out.append(f"<b>{len(b)}×</b> at {min(b):.0f}–{max(b):.0f} m{_e(where)}")
    return ("<p class=note>Spots where it happened more than once (likely your mistake, not traffic): " + " · ".join(out) + "</p>") if out else "<p class=note>No repeated spot: the offs were one-offs, often traffic.</p>"


def _h2h(sessions_all, tid, car, me, cs) -> str:
    others = sorted({m["driver"] for m in sessions_all if m.get("driver") and m["driver"] != me})
    if not others:
        return ""
    drivers = [me] + others
    h = "<h2>Driver vs driver<span class=sub>same car and track</span></h2>"
    nc = len(cs)
    best = {}
    for d in drivers:
        ms = [m for m in sessions_all if m.get("driver") == d]
        pb = min((m["best"] for m in ms if m.get("best")), default=None)
        opt = min((m.get("theoretical_alltime") for m in ms if m.get("theoretical_alltime")), default=None)
        seg = [min((r["t"][c] for m in ms for r in (m.get("ct") or {}).get("laps") or [] if r.get("clean") and len(r["t"]) == nc and r["t"][c] is not None), default=None) for c in range(nc)]
        best[d] = (pb, opt, seg, len(ms))
    rows = "".join(f"<tr><td>{_e(d)}{' <span class=me>me</span>' if d == me else ''}</td><td class=num>{best[d][3]}</td><td class=num><b>{_fmt(best[d][0])}</b></td><td class='num p'>{_fmt(best[d][1])}</td></tr>" for d in drivers)
    h += f"<div class=wrap><table><thead><tr><th>Driver</th><th class=num>Sessions</th><th class=num>PB</th><th class=num>Optimal · all-time</th></tr></thead><tbody>{rows}</tbody></table></div>"
    if nc:
        cells = ""
        for c in range(nc):
            vals = [(best[d][2][c], d) for d in drivers if best[d][2][c] is not None]
            if len(vals) < 2:
                continue
            vals.sort()
            cells += f"<tr><td><b>{_e(cs[c].get('label'))}</b></td><td>{_e(vals[0][1])}</td><td class=num>{vals[1][0] - vals[0][0]:.3f} s</td></tr>"
        if cells:
            h += f"<h2>Who owns which corner</h2><div class=wrap><table><thead><tr><th>Corner</th><th>Fastest piece</th><th class=num>Ahead by</th></tr></thead><tbody>{cells}</tbody></table></div>"
    return h


def _sessions_table(rows) -> str:
    body = ""
    for x in reversed(rows):
        m = x["m"]
        href = f"../sessions/{_e(m['slug'])}.html"
        body += (f"<tr data-href='{href}'><td><a href='{href}'>{_e(_dt(m['date']))}</a></td><td>{_e(m['session_type'])}</td><td class=num>{m.get('laps_valid')}/{m.get('laps_total')}</td>"
                 f"<td class=num><b>{_fmt(x['best'])}</b></td><td class=num>{_fmt(x['typ'])}</td><td class=num>{'–' if x['iqr'] is None else f"{x['iqr']:.2f} s"}</td>"
                 f"<td class=num>{'–' if x['inc'] is None else x['inc']}</td><td class=num>{x['offs']}</td></tr>")
    return ("<div class=wrap><table class=cards><thead><tr><th>Date</th><th>Session</th><th class=num>Valid laps</th><th class=num>Best</th><th class=num>Typical</th>"
            "<th class=num title='Middle half of your clean laps: smaller = more consistent'>Spread</th><th class=num>Incidents</th><th class=num>Off-tracks</th></tr></thead><tbody>" + body + "</tbody></table></div>")


PAGE_JS = """<script>(function(){var C=__CHARTS__,D=__DAYS__;
var base={paper_bgcolor:'rgba(0,0,0,0)',plot_bgcolor:'rgba(0,0,0,0)',font:{color:'#c9ced8',family:'Bahnschrift, Inter, system-ui',size:13},
margin:{l:64,r:16,t:10,b:48},legend:{orientation:'h',y:-0.22},hovermode:'closest'};var ax={gridcolor:'#1a1f27',zerolinecolor:'#3a414d',linecolor:'#232934'};
function draw(id,spec){var el=document.getElementById(id);if(!el)return;var L=Object.assign({},base,spec.layout);
L.xaxis=Object.assign({},ax,spec.layout.xaxis||{});L.yaxis=Object.assign({},ax,spec.layout.yaxis||{});if(spec.layout.margin)L.margin=spec.layout.margin;
Plotly.react(el,spec.data,L,{displayModeBar:false,responsive:true})}
function day(k){var d=D[k];if(!d)return;draw('day',d);document.getElementById('daynote').innerHTML=d.note}
if(window.Plotly){for(var id in C)draw(id,C[id]);var sel=document.getElementById('daysel');if(sel){day(sel.value);sel.addEventListener('change',function(){day(sel.value)})}}
function fit(){[].forEach.call(document.querySelectorAll('table.heat'),function(t){var w=t.parentNode,rows=[].slice.call(t.rows),n=rows[0].cells.length;
rows.forEach(function(r){[].forEach.call(r.cells,function(c){c.style.display=''})});
for(var k=1;k<n-3&&w.scrollWidth>w.clientWidth+1;k++)rows.forEach(function(r){r.cells[k].style.display='none'})})}
fit();window.addEventListener('resize',fit);
document.addEventListener('click',function(e){var r=e.target.closest('tr[data-href]');if(r&&!e.target.closest('a'))location.href=r.dataset.href})})()</script>"""


def write_page(lib, out_dir: Path, tid, car: str, me: str, plotly_tag: str, res: dict) -> dict | None:
    allm = [m for m in lib.data["sessions"].values() if m.get("track_id") == tid and m.get("car") == car]
    ss = sorted((m for m in allm if not me or m.get("driver") == me), key=lambda m: m.get("sort_key") or "")
    if not ss:
        return None
    m0 = ss[-1]
    _, cs = lib.load_corners(tid, None, tuple(filter(None, (m0.get("track_name"), m0.get("track")))))
    rows = _session_rows(ss, res)
    races = _races(rows)
    pbm = min((m for m in ss if m.get("best")), key=lambda m: m["best"], default=None)
    if not pbm:
        return None
    pb = pbm["best"]
    opt = min((m.get("theoretical_alltime") for m in ss if m.get("theoretical_alltime")), default=None)
    nrec = sum(1 for x in races if x["me"])
    cov = (f"{len(ss)} sessions · {len(races)} races{f' ({nrec} with a recorded result)' if RESULTS else ''} · {sum(x['laps'] for x in rows)} laps · "
           f"{_e(_dt(ss[0]['date']))} to {_e(_dt(m0['date']))}")
    charts = {}
    k, c = _pace_chart(rows, pb); charts[k] = c
    days = _day_charts(rows, pb)
    prof = _race_profile(rows)
    if prof:
        charts[prof[0]] = prof[1]
    imap = _incident_map(rows, cs)
    if imap:
        charts[imap[0]] = imap[1]
    title = f"{car} · {m0['track']}{' ' + m0['track_config'] if m0.get('track_config') else ''}"
    h2h = _h2h(allm, tid, car, me, cs)
    sess_sec = f"<section id=s-sessions><h2>Sessions</h2>{_sessions_table(rows)}</section>"
    pace = ("<h2>Am I getting faster<span class=sub>dot = typical lap (bar = middle half of your laps), dash = best lap, star = new PB</span></h2><div class=chart id=pace style='height:360px'></div>")
    if days:
        opts = "".join(f"<option value='{_e(d)}'>{_e(v['label'])}</option>" for d, v in days.items())
        dayh = (f"<h2>Progress over the day<select id=daysel aria-label='Day'>{opts}</select></h2><div class=chart id=day style='height:360px'></div>"
                "<p class=daynote id=daynote></p>")
    else:
        dayh = ""
    offs = (f"<section id=s-offs><h2>Where your offs happen<span class=sub>all sessions</span></h2><div class=chart id=imap style='height:460px'></div>{_hotspots(rows, cs)}</section>" if imap else "")
    body = (tabs("cartrack", "../") + f"<h1>{_e(title)}</h1><p class=pmeta>Car + track overview · {_e(me or 'all drivers')} · {cov}</p>"
            "<div class=jump><a href='#s-pace'>Pace</a><a href='#s-field'>Field</a>" + ("<a href='#s-race'>Race laps</a>" if prof else "") + "<a href='#s-corners'>Corners</a>"
            + ("<a href='#s-offs'>Offs</a>" if imap else "") + "<a href='#s-sessions'>Sessions</a></div>"
            + _tiles(rows, races, pb, pbm, opt) + _ready(rows, pb)
            + f"<section id=s-pace><div class=cols><div>{pace}</div><div>{dayh}</div></div></section>"
            + "<section id=s-field><h2>You vs the field<span class=sub>qualifying from each race file" + ("; finish positions are recorded live by the coach" if RESULTS else "") + "</span></h2>" + _field_table(races, pb) + "</section>"
            + "<div class=cols>"
            + ("<section id=s-race><h2>Race laps<span class=sub>each race lap minus your qualifying lap · grey = one race, blue = typical</span></h2><div class=chart id=prof style='height:340px'></div></section>" if prof else "")
            + "<section id=s-corners><h2>Corners over time<span class=sub>where the time still is</span></h2>" + _corner_heat(rows, cs) + "</section></div>"
            + (f"<div class=cols>{offs}<div>{h2h or sess_sec}</div></div>" if imap else (f"<section>{h2h}</section>" if h2h else ""))
            + (sess_sec if (h2h or not imap) else ""))
    page = (f"<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>{_e(title)}</title>"
            f"<style>{CSS}{PAGE_CSS}</style>{plotly_tag}</head><body><main>{body}</main>"
            + PAGE_JS.replace("__CHARTS__", json.dumps(charts).replace("<", "\\u003c")).replace("__DAYS__", json.dumps(days).replace("<", "\\u003c"))
            + f"{coach_loader(True)}</body></html>")
    fn = page_file(m0["track"], m0.get("track_config"), car)
    p = out_dir / "cartrack" / fn
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(page, encoding="utf-8")
    return {"href": f"cartrack/{fn}", "label": f"{car.replace('Mazda ', '')} · {m0['track']}{' ' + m0['track_config'] if m0.get('track_config') else ''}", "track_id": tid, "car": car,
            "car_short": car.replace("Mazda ", ""), "track": f"{m0['track']}{' ' + m0['track_config'] if m0.get('track_config') else ''}",
            "pb": pb, "n": len(ss), "last": m0.get("sort_key") or "", "last_date": (m0.get("date") or "")[:10],
            "outline": next((m.get("outline") for m in reversed(ss) if m.get("outline")), None),
            "races": len(races), "best_q": min(((x["q"]["pos"], x["q"]["n"]) for x in races if _quali_ok(x["q"])), default=None),
            "best_finish": min(((x["me"]["pos"], x["result"]["n"]) for x in races if x["me"] and x["me"].get("pos")), default=None),
            "wins": sum(1 for x in races if x["me"] and x["me"].get("pos") == 1),
            "rec": nrec, "laps": sum(x["laps"] for x in rows), "inc10": _inc10(rows), "opt": opt}


def _inc10(rows):
    n = sum(x["laps"] for x in rows if x["inc"] is not None)
    return sum(x["inc"] for x in rows if x["inc"] is not None) / n * 10 if n else None


def outline_svg(pts, w=260, h=150, open_path=False) -> str:
    """The track layout as a small SVG (north up), start / finish marked; open_path: a partial run (no closing, start + end marked)."""
    if not pts or len(pts) < 10:
        return f"<svg viewBox='0 0 {w} {h}'></svg>"
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    s = min((w - 16) / ((x1 - x0) or 1), (h - 16) / ((y1 - y0) or 1))
    ox, oy = (w - (x1 - x0) * s) / 2, (h - (y1 - y0) * s) / 2
    P = [(ox + (x - x0) * s, h - (oy + (y - y0) * s)) for x, y in pts]
    d = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in P) + ("" if open_path else " Z")
    sx, sy = P[0]
    if open_path:
        ex, ey = P[-1]
        return (f"<svg viewBox='0 0 {w} {h}' preserveAspectRatio='xMidYMid meet'><path d='{d}' fill='none' stroke='#2c323c' stroke-width='7' stroke-linejoin='round'/>"
                f"<path d='{d}' fill='none' stroke='#8b939e' stroke-width='1.6' stroke-dasharray='5 3' stroke-linejoin='round'/>"
                f"<circle cx='{sx:.1f}' cy='{sy:.1f}' r='4' fill='#3d9bff'/><circle cx='{ex:.1f}' cy='{ey:.1f}' r='4' fill='#ff4d5e'/></svg>")
    return (f"<svg viewBox='0 0 {w} {h}' preserveAspectRatio='xMidYMid meet'><path d='{d}' fill='none' stroke='#2c323c' stroke-width='7' stroke-linejoin='round'/>"
            f"<path d='{d}' fill='none' stroke='#c9ced8' stroke-width='1.6' stroke-linejoin='round'/><circle cx='{sx:.1f}' cy='{sy:.1f}' r='4' fill='#b98cff'/></svg>")


OV_CSS = """
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:22px 26px;margin:8px 0 30px}
.card{display:block;border-top:1px solid var(--line);padding:12px 0 6px;text-decoration:none!important;color:var(--fg)}.card:hover .tn{color:var(--you)}
.card small{display:block;font-family:var(--lab);text-transform:uppercase;letter-spacing:.12em;font-size:var(--fl);color:var(--dim)}
.card .tn{font-family:var(--lab);font-size:calc(var(--fs) + 5px);font-weight:600;letter-spacing:.03em;margin:2px 0 6px}
.card svg{display:block;width:100%;height:150px;margin:4px 0 10px}
.st{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 14px}.st div{border-top:1px solid var(--line);padding:5px 0 0}
.st b{display:block;font-family:var(--num);font-size:calc(var(--fs) + 5px);font-weight:600;line-height:1.2}.st span{color:var(--mut);font-size:var(--fl)}
.p{color:var(--best)}.g{color:var(--gain)}.y{color:#f5d020}.r{color:var(--loss)}
.card.att .tn{color:var(--mut)}.card .note{color:var(--mut);font-size:var(--fl);margin:8px 0 0}
"""


def _finish_cell(o) -> str:
    bf = o.get("best_finish")
    if not bf:
        return f"<b>–</b><span>best finish · {'no race yet' if not o.get('races') else 'not recorded yet'}</span>"
    wins = o.get("wins") or 0
    extra = f" · {wins} win{'s' if wins != 1 else ''}" if wins else ""
    return f"<b class='{'g' if bf[0] <= 3 else ''}'>P{bf[0]}</b><span>best finish of {bf[1]}{extra}</span>"


def _laps_cell(o) -> str:
    """Stand-in for the best-finish cell when race results are not recorded in this copy."""
    return f"<b>{o.get('laps') or 0}</b><span>laps driven</span>"


def _attempt_cards(attempts: list, ov: dict) -> str:
    """Car + track combinations with no complete lap yet (only attempts): one card each, the part you drove drawn in."""
    by: dict = {}
    for a in attempts or []:
        if (a.get("track_id"), a.get("car")) not in ov:
            by.setdefault((a.get("track_id"), a.get("car")), []).append(a)
    out = ""
    for (_tid, car), aa in sorted(by.items(), key=lambda kv: max(a.get("sort_key") or "" for a in kv[1]), reverse=True):
        best = max(aa, key=lambda a: a.get("lap_frac") or 0)
        trk = f"{best.get('track')}{' ' + best['track_config'] if best.get('track_config') else ''}"
        frac = min(1.0, best.get("lap_frac") or 0)
        last = max(a.get("date") or "" for a in aa)[:10]
        stats = (f"<div><b>–</b><span>no complete lap yet</span></div>"
                 f"<div><b>{frac * 100:.0f} %</b><span>furthest in one go{' · ' + str(best['km']) + ' km' if best.get('km') else ''}</span></div>"
                 f"<div><b>{len(aa)}</b><span>attempt{'s' if len(aa) != 1 else ''}</span></div>"
                 f"<div><b>{sum(a.get('drive_s') or 0 for a in aa) // 60} min</b><span>driven</span></div>"
                 f"<div><b>{_e(_dt(last, 'short'))}</b><span>last driven</span></div>")
        out += (f"<div class='card att'><small>{_e(car.replace('Mazda ', ''))}</small><div class=tn>{_e(trk)}</div>{outline_svg(best.get('path'), open_path=True)}"
                f"<div class=st>{stats}</div><p class=note>Drive one full lap (start / finish line to start / finish line) and this becomes a full overview.</p></div>")
    return out


def write_overview(out_dir: Path, ov: dict, attempts: list | None = None) -> Path:
    """reports/overview.html: the 'Car + track' tab, one card per car and track (most recently driven first)."""
    cards = ""
    for o in sorted(ov.values(), key=lambda o: o.get("last") or "", reverse=True):
        bq, inc = o.get("best_q"), o.get("inc10")
        icls = "" if inc is None else "g" if inc < 2 else "y" if inc < 4 else "r"
        stats = (f"<div><b class=p>{_fmt(o['pb'])}</b><span>personal best</span></div>"
                 f"<div>{_finish_cell(o) if RESULTS else _laps_cell(o)}</div>"
                 f"<div><b>{'P' + str(bq[0]) if bq else '–'}</b><span>best qualifying{' of ' + str(bq[1]) if bq else ''}</span></div>"
                 f"<div><b>{o['n']}</b><span>sessions · {o.get('races', 0)} race{'' if o.get('races') == 1 else 's'}</span></div>"
                 f"<div><b class='{icls}'>{'–' if inc is None else f'{inc:.1f}'}</b><span>incidents / 10 laps</span></div>"
                 f"<div><b>{_e(_dt(o.get('last_date', ''), 'short'))}</b><span>last driven</span></div>")
        cards += (f"<a class=card href='{_e(o['href'])}'><small>{_e(o.get('car_short') or o['car'])}</small><div class=tn>{_e(o.get('track') or o['label'])}</div>"
                  f"{outline_svg(o.get('outline'))}<div class=st>{stats}</div></a>")
    page = ("<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Pit Notes · Car + track</title>"
            f"<style>{CSS}{OV_CSS}</style></head><body><main>" + tabs('cartrack') +
            "<h1>Car + track</h1><p>Every car you drove on every track, newest first. Click a card for the full overview: pace trend, the field, races, corners and offs.</p>"
            f"<div class=cards>{(cards + _attempt_cards(attempts, ov)) or '<p>No sessions yet.</p>'}</div></main>{coach_loader(True)}</body></html>")
    p = out_dir / "overview.html"
    p.write_text(page, encoding="utf-8")
    return p


def write_all(lib, out_dir: Path, me: str = "", plotly_tag: str = "") -> dict:
    """One page per (track, car) you drove; returns {(track_id, car): {href, label, track_id, car}} for the index / records links."""
    res = RESULTS.load_all() if RESULTS else {}
    keys = sorted({(m.get("track_id"), m.get("car")) for m in lib.data["sessions"].values() if not me or m.get("driver") == me}, key=str)
    out = {}
    for tid, car in keys:
        r = write_page(lib, out_dir, tid, car, me, plotly_tag, res)
        if r:
            out[(tid, car)] = r
    write_overview(out_dir, out, [a for a in (lib.data.get("attempts") or {}).values() if not me or a.get("driver") == me])
    return out
