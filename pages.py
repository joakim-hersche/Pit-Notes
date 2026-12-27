"""Static pages built from the library: printable practice plans (plans/) and head-to-head pages (h2h/).

Both read lib._analysis[track_id] (filled by Library.write_refs_js) so they always agree with refs/track-<id>.js.
"""
from __future__ import annotations

import html
import re
from datetime import datetime
from pathlib import Path

import bests
import typical
from style import CSS, coach_loader, fmt_date, tabs

PALETTE = ["#3d9bff", "#ff8a3d", "#2fd27c", "#b98cff", "#ffd23d", "#ff4d5e"]

PAGE_CSS = """
.printonly{display:none}.pl .meta{color:var(--mut);margin-bottom:14px}
h2.sec{font:600 calc(var(--fs) - 1px) var(--lab);letter-spacing:.12em;text-transform:uppercase;color:var(--fg);margin:26px 0 8px;border-bottom:1px solid var(--line2);padding-bottom:5px}
.plain{max-width:1100px}
"""

PLAN_CSS = PAGE_CSS + """
.focus{margin:0 0 22px;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:10px 40px}
.focus li{background:none;border:0;border-top:1px solid var(--line);padding:8px 0;color:var(--fg);break-inside:avoid}
.focus li b{color:var(--fg);font:600 calc(var(--fs) + 2px) var(--lab);letter-spacing:.03em}.focus .loss{color:var(--loss);font-weight:600}.focus .tg,.startwith .tg{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 6px}
.focus .tg span,.startwith .tg span{padding:0 18px 0 0;color:var(--fg)}.focus .tg span i,.startwith .tg span i{font:600 var(--fl) var(--lab);font-style:normal;color:var(--dim);margin-right:6px;text-transform:uppercase;letter-spacing:.08em}
.focus p{margin:0;font-size:var(--fs)}
.guide td.hl{color:var(--loss)}.guide .star{color:var(--warn)}
.noprint{display:inline}
.startwith{margin:0 0 24px}.startwith small{display:block;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.12em;color:var(--mut)}
.startwith .swh{font:600 calc(var(--fs) * 1.7) var(--num);margin:4px 0 6px}.startwith p{margin:4px 0;font-size:var(--fs)}
details.more{margin:16px 0}details.more>summary{cursor:pointer;display:inline-block;color:var(--mut);font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.1em;border-bottom:1px solid var(--line2);padding-bottom:2px;list-style:none}
details.more>summary::-webkit-details-marker{display:none}details.more[open]>summary{color:var(--fg)}details.more>*:not(summary){margin-top:10px}
.words{margin:30px 0 8px;color:var(--mut);font-size:var(--fs);line-height:1.5}.words b{color:var(--fg)}.words>span{display:inline-block;margin:0 24px 4px 0}.words .wh{display:block;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.12em;margin-bottom:4px}
@media print{
  :root{--bg:#fff;--panel:#fff;--panel2:#f1f1f1;--line:#bbb;--fg:#000;--mut:#444;--loss:#b00020;--you:#000;--gain:#006d2c}
  body{background:#fff;color:#000;font-size:10.5pt}
  main{max-width:none;padding:0}
  .pmeta a,nav,.noprint{display:none!important}.printonly{display:block}
  table{background:#fff}th{background:#eee;color:#000}
  th,td{border-bottom:1px solid #999;padding:3px 7px}
  .focus{grid-template-columns:1fr 1fr}.focus li{border-top:1px solid #999;background:#fff}
  .tile{border-color:#999}
  .guide td.hl{background:#fde8ea}.guide .star{color:#000}
  .wrap{border:0;overflow:visible}
  a{color:#000;text-decoration:none}
  tr{break-inside:avoid}
  @page{margin:12mm}
}
"""

H2H_CSS = PAGE_CSS + """
.diffcar{color:var(--warn);margin-top:22px}.win{color:var(--gain);font-weight:600}.lose{color:var(--mut)}
.drv{display:inline-block;width:10px;height:10px;margin-right:6px}
svg text{fill:var(--mut);font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px 40px;margin:10px 0 18px}
.card{background:none;border:0;border-top:1px solid var(--line);padding:8px 0;break-inside:avoid}
.card .big{font:600 calc(var(--fs) * 1.75) var(--num);letter-spacing:-.01em}.card .k{color:var(--mut);font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.1em}
.chart{border-top:1px solid var(--line);padding:6px 0;overflow-x:auto;break-inside:avoid}.chart svg{display:block;width:100%;height:auto;max-height:420px}
h2.cls{font-size:calc(var(--fs) + 3px);margin:30px 0 8px}h3{font:600 var(--fl) var(--lab);letter-spacing:.1em;text-transform:uppercase;color:var(--fg);margin:20px 0 6px}
@media print{
  :root{--bg:#fff;--panel:#fff;--panel2:#f1f1f1;--line:#bbb;--fg:#000;--mut:#444;--you:#000;--gain:#006d2c}
  body{background:#fff;color:#000;font-size:10.5pt}main{max-width:none;padding:0}
  .pmeta a,nav{display:none!important}table{background:#fff}th{background:#eee;color:#000}th,td{border-bottom:1px solid #999;padding:3px 7px}
  .card,.chart{border-color:#999}.wrap{border:0;overflow:visible}a{color:#000;text-decoration:none}tr{break-inside:avoid}svg text{fill:#333}
  .win{color:#006d2c}@page{margin:12mm}
}
"""


def _slug(text) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:60] or "x"


def _fmt(t) -> str:
    if t is None:
        return "–"
    m, s = divmod(float(t), 60)
    return f"{int(m)}:{s:06.3f}"


def _e(x) -> str:
    return html.escape(str(x))


def driver_switch(drivers, me=None) -> str:
    """Segmented control 'All · <driver> · ...' (names escaped); the owner (ME_DRIVER) gets a small 'me' badge.  '' if < 2 drivers."""
    names = sorted({d for d in drivers if d})
    if len(names) < 2:
        return ""
    btn = lambda d, label, extra="": f"<button type=button data-d='{html.escape(d, quote=True)}'>{html.escape(label)}{extra}</button>"
    return "<div class=dsw id=dsw role=group aria-label='Driver'>" + btn("", "All") + "".join(
        btn(d, d, " <span class=me>me</span>" if me and d == me else "") for d in names) + "</div>"


def _track_info(lib, tid) -> dict:
    lp = next((lp for lp in lib.data["laps"] if lp["track_id"] == tid), {})
    return {"track": lp.get("track") or str(tid), "config": lp.get("track_config") or "", "len": lp.get("track_len_m")}


def track_slug(lib, tid) -> str:
    ti = _track_info(lib, tid)
    return _slug(f"{ti['track']} {ti['config']}")


def _top(lib, tid, title, sub, plan=False, h2h_link=True) -> str:
    """Tab bar, title and a line of links shared by the static pages one folder down (same look as the other pages)."""
    links = []
    h2h = h2h_links(lib).get(tid)
    if h2h and h2h_link:
        links.append(f"<a href='../{_e(h2h[1])}'>Head-to-head</a>")
    if plan:
        links.append("<a class=noprint href='#' onclick='window.print();return false'>Print</a>")
    return f"{tabs('cartrack', '../')}<h1>{_e(title)}</h1><p class=pmeta>{sub}{''.join(links)}</p>"


def plan_file(lib, tid, car, driver) -> str:
    return f"{track_slug(lib, tid)}-{_slug(car)}-{_slug(driver)}.html"


def plan_links(lib) -> dict:
    """{track_id: [(label, 'plans/<file>')]} for records.html."""
    out = {}
    for tid, an in lib._analysis.items():
        for (car, drv), e in sorted(an["keys"].items()):
            if e["plan"]:
                out.setdefault(tid, []).append((f"{drv}, {car}", f"plans/{plan_file(lib, tid, car, drv)}"))
    return out


def _h2h_classes(lib, tid) -> dict:
    """{car_class: {driver: {...}}} for one track."""
    an = lib._analysis.get(tid)
    if not an:
        return {}
    out: dict = {}
    for (car, drv), e in an["keys"].items():
        cls = e["doc"].get("car_class") or car
        out.setdefault(cls, {}).setdefault(drv, []).append((car, e))
    return out


def h2h_links(lib) -> dict:
    """{track_id: (track name, 'h2h/<file>')} for tracks with >= 2 drivers."""
    out = {}
    for tid in lib._analysis:
        drivers = {m["driver"] for m in lib.data["sessions"].values() if m.get("track_id") == tid}
        if len(drivers) >= 2 and _h2h_classes(lib, tid):
            out[tid] = (_track_info(lib, tid)["track"], f"h2h/{track_slug(lib, tid)}.html")
    return out


# ------------------------------------------------------------------ plans
def _r5(v):
    return int(5 * round(float(v) / 5))


def _brake_txt(t, short=False):
    """'about 40 m before the apex (marker 1020 m)' from the targets; speeds and distances rounded."""
    if t.get("brake_m") is None:
        return None
    d = t.get("apex_to_brake_m")
    if d is None or d <= 0:
        return f"brake at about {_r5(t['brake_m'])} m"
    return f"about {_r5(d)} m before the apex (marker {t['brake_m']:.0f} m)" if short else f"brake about {_r5(d)} m before the apex (marker {t['brake_m']:.0f} m)"


def _lab(c: dict, dup: set) -> str:
    """Corner label for text; two corners can share a turn number, so those get their apex position too."""
    return f"{c['label']} ({c['apex_m']} m)" if c.get("apex_m") is not None and c["label"] in dup else c["label"]


WORDS = [
    ("Focus corner", "a corner where your typical lap is clearly slower than your own best piece of it, again and again over your recent sessions."),
    ("Typical lap vs your best", "how much slower your usual clean lap is through the corner than the best piece you ever drove there."),
    ("Clean lap", "a valid lap within 5 % of your best time, without a pit stop or crash."),
    ("Brake point", "where you start braking, in metres from the start/finish line."),
    ("Apex", "the slowest point of the corner, usually close to the inside edge."),
    ("Optimal lap", "a made-up lap that joins your best piece of every corner. You never drove it; expect to reach about half of the gap."),
    ("Entry speed", "your speed at the brake point."),
]


def _words_html() -> str:
    spans = "".join(f"<span><b>{_e(t)}</b> {_e(d)}</span>" for t, d in WORDS)
    return (f"<div class=words><b class=wh>Words on this page</b>{spans}"
            "<p>Colors: <span style='color:var(--you)'>blue</span> = you, <span style='color:var(--ref)'>orange</span> = reference, "
            "<span style='color:var(--best)'>purple</span> = your best, <span style='color:var(--loss)'>red</span> = slower (time lost), "
            "<span style='color:var(--gain)'>green</span> = faster (time gained). Slower and faster are always also written as words.</p></div>")


_LBLS: dict = {}   # corner number -> label (with the apex position where two corners share a number) of the plan being written


def headline(c: dict) -> str:
    """The plan's one headline for a focus corner (decided in bests.build_plan). The workbook's Next step prints the same string:
    ca_summary.js planHeadline() fills the same {cN} tokens with the corner labels."""
    return _fill(c.get("headline") or (c["label"] + ": no single change stands out"))


def _fill(text: str) -> str:
    import re
    return re.sub(r"\{c(\d+)\}", lambda m: _LBLS.get(int(m.group(1)), "?"), text)


def _title(c: dict, dup: set) -> str:
    return headline(c)


def _chips(c: dict) -> str:
    t = c["targets"]
    chip = lambda k, v: f"<span><i>{k}</i>{v}</span>"
    chips = []
    if c.get("kink"):
        chips.append(chip("brake", "flat-out kink, no braking"))
    elif t.get("brake_m") is not None:
        chips.append(chip("brake", _brake_txt(t, True)))
    else:
        chips.append(chip("brake", "no braking"))
    if t.get("entry_kmh") is not None:
        chips.append(chip("entry", f"{_r5(t['entry_kmh'])} km/h"))
    if t.get("apex_kmh") is not None:
        chips.append(chip("apex", f"{_r5(t['apex_kmh'])} km/h"))
    if t.get("gear"):
        chips.append(chip("gear", t["gear"]))
    if t.get("thr_after_apex_s") is not None:
        chips.append(chip("throttle", f"+{t['thr_after_apex_s']:.1f} s after apex"))
    if t.get("exit_kmh") is not None:
        chips.append(chip("exit", f"{_r5(t['exit_kmh'])} km/h"))
    return "".join(chips)


def _focus_item(c: dict, dup: set = frozenset()) -> str:
    rg = c.get("range3") or {}
    rng = ""
    if rg.get("n") and not c.get("kink"):
        bits = []
        if rg.get("apex_kmh"):
            bits.append(f"apex {rg['apex_kmh'][0]}-{rg['apex_kmh'][1]} km/h")
        if rg.get("brake_before_apex_m"):
            bits.append(f"braking {rg['brake_before_apex_m'][0]}-{rg['brake_before_apex_m'][1]} m before the apex")
        if bits:
            rng = f"<p class=dim>Your {rg['n']} best clean laps here: {' · '.join(bits)}.</p>"
    return (f"<li><b>{_e(_title(c, dup))}</b> "
            f"<span class=loss style='float:right'>{c['loss']:.2f} s <span class=dim>typical lap vs your best</span></span>"
            f"<div class=tg>{_chips(c)}</div><p>{_focus_sentence(c)}</p>{rng}</li>")


def _focus_sentence(c: dict) -> str:
    t = c["targets"]
    head = (f"<span class=loss>{c['loss']:.2f} s</span> slower than your best piece of this corner on a typical clean lap "
            f"(normal spread {c.get('sigma', 0):.2f} s), in {c['sessions_with_loss']} of {c.get('n_sessions', '?')} sessions.")
    if c.get("kink"):
        return head + f" {_e(_fill(c.get('evidence') or ''))}"
    bits = []
    bt = _brake_txt(t, True)
    if bt:
        bits.append("brake " + bt if bt.startswith("about") else bt)
        if t.get("entry_kmh") is not None:
            bits[-1] += f" from about {_r5(t['entry_kmh'])} km/h"
    if t.get("apex_kmh") is not None:
        g = f" in gear {t['gear']}" if t.get("gear") else ""
        bits.append(f"carry about {_r5(t['apex_kmh'])} km/h at the apex{g}")
    if t.get("thr_after_apex_s") is not None and t["thr_after_apex_s"] >= 0.1:
        bits.append(f"be back to full throttle about {t['thr_after_apex_s']:.1f} s after the apex")
    if t.get("exit_kmh") is not None:
        bits.append(f"leave at about {_r5(t['exit_kmh'])} km/h")
    tail = (", ".join(bits[:-1]) + ", and " + bits[-1]) if len(bits) > 1 else (bits[0] if bits else "match your best segment")
    return head + (f" {_e(_fill(c['evidence']))}" if c.get("evidence") else "") + f" Target: {tail}."


def write_plans(lib, out_dir: Path) -> list[Path]:
    d = Path(out_dir) / "plans"
    d.mkdir(parents=True, exist_ok=True)
    keep, written = set(), []
    for tid, an in lib._analysis.items():
        ti = _track_info(lib, tid)
        for (car, drv), e in sorted(an["keys"].items()):
            plan, st = e["plan"], e["stitched"]
            if not plan:
                continue
            name = plan_file(lib, tid, car, drv)
            keep.add(name)
            pb = min((lp["time"] for lp in lib.data["laps"] if lp["track_id"] == tid and lp["car"] == car and lp["driver"] == drv), default=None)
            focus = plan["corners"]
            _LBLS.clear()
            dup = {k for k in {g["label"] for g in plan["guide"]} if sum(1 for g in plan["guide"] if g["label"] == k) > 1}
            _LBLS.update({g["n"]: _lab(g, dup) for g in plan["guide"]})
            notes_html = "".join(f"<p>{_e(_fill(nt['text']))}</p>" for nt in plan.get("notes") or [])
            notes_html = f"<h2 class=sec>Not a driving loss</h2>{notes_html}" if notes_html else ""
            top = focus[:3]
            fset = {c["n"] for c in top}
            ns = plan["sessions_considered"]
            hint = plan.get("is_hint")
            h_title = (f"Hints (only {ns} session{'s' if ns > 1 else ''} of data, not yet a pattern)" if hint else "Focus corners · this week")
            basis = (f"<details class=more><summary>How these corners were chosen</summary><p class=sub style='display:block'>Based on {plan['clean_laps']} clean laps from {ns} session{'s' if ns > 1 else ''}. "
                     f"Excluded: {plan['excluded_laps']} lap{'s' if plan['excluded_laps'] != 1 else ''} "
                     f"({plan['excluded_slow']} slower than 105 % of the session best, {plan['excluded_invalid']} invalid or pit laps). "
                     f"A corner is listed when your typical clean lap is slower than your own best piece of it by more than 0.10 s and more than the normal lap-to-lap spread, "
                     f"{'in each of these sessions' if hint else 'in at least 2 of your last 3 sessions'}. Best piece = from your other sessions"
                     f"{' (here: your best in this session)' if ns < 2 else ''}.</p></details>")
            rule = "<p><b>Pick ONE corner and ONE change per session. Do 5 laps, then come back and check the same row.</b></p>"
            if top:
                first = next((c for c in top if c.get("headline")), None)
                items = "".join(_focus_item(c, dup) for c in top if c is not first)
                start = "<p>No single change stands out in the flagged corners yet: keep the laps clean and come back after the next session.</p>" if first is None else (f"<div class=startwith><small>Start with</small><div class=swh>{_e(_title(first, dup))}</div>"
                         f"<div class=tg>{_chips(first)}</div><p>{_focus_sentence(first)}</p><p class=dim>This is the corner the Next step in the workbook names, unless your lap times are too inconsistent or a goal is still open: those come first there.</p></div>")
                later = f"<h2 class=sec>Then, in later sessions</h2><ul class=focus>{items}</ul>" if items else ""
                focus_html = f"{start}{rule}{basis}{later}{notes_html}"
            else:
                focus_html = (f"{rule}<h2 class=sec>{h_title}</h2>{basis}<p>No corner passes that test: none is slower than your best piece by more than 0.10 s and more than your normal lap-to-lap spread "
                              f"{'in these sessions' if hint else 'in at least 2 of your last 3 sessions'}. Work on consistency: the optimal lap below shows what you already did piece by piece.</p>" + notes_html)
            rows = []
            for g in plan["guide"]:
                t = g["targets"]
                f = lambda v, p="{:.0f}": "–" if v is None else p.format(v)
                loss = plan["last_losses"].get(str(g["n"]), [])
                last = f"{loss[-1]:+.2f}" if loss else "–"
                cls = " class=hl" if g["n"] in fset else ""
                rows.append(
                    f"<tr><td{cls}><b>{_e(_lab(g, dup))}</b>{' <span class=sub style=display:inline;color:#f5d020>focus</span>' if g['n'] in fset else ''}{(' <span class=sub>' + _e(g['name']) + '</span>') if g.get('name') else ''}</td>"
                    f"<td class=num>{f(t.get('brake_m'))}</td><td class=num>{f(t.get('entry_kmh'))}</td>"
                    f"<td class=num>{f(t.get('apex_kmh'))}</td><td class=num>{f(t.get('gear'))}</td>"
                    f"<td class=num>{f(t.get('thr_after_apex_s'), '{:.1f}')}</td><td class=num>{f(t.get('exit_kmh'))}</td>"
                    f"<td class=num>{g['best_time']:.3f}</td><td class=num>{last}</td>"
                    f"<td><a href='../sessions/{_e(g['source']['session_slug'])}.html#corner-{g['n']}-lap-{g['source']['lap']}' title='Open that lap in the workbook, at this corner'>{_e(fmt_date(g['source']['date']))} · lap {g['source']['lap']}</a></td></tr>")
            to_find = (pb - st["time"]) if pb else None
            dvs = [abs(x) for x in (st.get("stitched", {}).get("boundary_dv_kmh") or [])[:-1]]
            jump = (f"<p class=sub style='display:block;color:var(--loss)'>Warning: the pieces of this lap join with speed jumps of up to {max(dvs):.0f} km/h, "
                    f"so the optimal time is even more optimistic.</p>") if dvs and max(dvs) > 3 else ""
            kpis = (f"<div class=tiles><div class=tile><small>Personal best</small><b>{_fmt(pb)}</b><span>{_e(car)}</span></div>"
                    f"<div class=tile><small>Optimal · all-time</small><b style='color:var(--best)'>{_fmt(st['time'])}</b><span>virtual lap: your best piece of every corner</span></div>"
                    f"<div class=tile><small>Time to find</small><b style='color:var(--gain)'>{('up to %.3f s' % to_find) if to_find is not None else '–'}</b><span>optimistic upper bound (best case: your best piece of every corner, usually about half is realistic)</span></div>"
                    f"<div class=tile><small>Based on</small><b>{plan['clean_laps']} clean laps</b><span>{plan['sessions_considered']} recent session(s) · updated {_e(fmt_date(plan['updated']))}</span></div></div>{jump}")
            page = (
                f"<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
                f"<title>Practice plan - {_e(ti['track'])} - {_e(car)} - {_e(drv)}</title><style>{CSS}{PLAN_CSS}</style></head><body><main class=pl>"
                + _top(lib, tid, f"Practice plan · {ti['track']}", f"{ti['config']}{' · ' if ti['config'] else ''}{_e(drv)} · {_e(car)}", plan=True)
                + f"<div class=printonly><h1>Practice plan: {_e(ti['track'])}</h1><div class=meta>{_e(drv)} · {_e(car)} · personal best {_fmt(pb)} · Optimal · all-time {_fmt(st['time'])}</div></div>"
                f"{kpis}{focus_html}<details class=more><summary>Show the track guide: targets for every corner</summary>"
                "<div class='wrap sc'><table class='guide'><thead><tr><th>Corner</th><th class=num>Brake (m)</th><th class=num>Entry km/h</th>"
                "<th class=num>Apex km/h</th><th class=num>Gear</th><th class=num>Full throttle after apex (s)</th><th class=num>Exit km/h</th>"
                "<th class=num>Best (s)</th><th class=num>Typical lap vs your best, last session (s)</th><th>Driven (opens the lap)</th></tr></thead><tbody>"
                + "".join(rows) +
                "</tbody></table></div><p style='margin-top:14px'>Table targets come from the fastest segment you ever drove in each corner "
                "(corner segments partition the lap; distances are metres from the start/finish line). Corners marked focus are this week's focus. "
                "Print this page for the garage: it switches to a light layout.</p></details>"
                + _words_html() +
                "<script>addEventListener('beforeprint',function(){document.querySelectorAll('details').forEach(function(d){d.open=true})})</script>"
                "</main>" + coach_loader(True) + "</body></html>")
            p = d / name
            p.write_text(page, encoding="utf-8")
            written.append(p)
    for old in d.glob("*.html"):
        if old.name not in keep:
            old.unlink(missing_ok=True)
    return written


# ------------------------------------------------------------------ head to head
TIE_S = 0.10   # margins below this are a tie (one 60 Hz tick is 0.017 s; lap-to-lap spread is larger)
DASHES = ["", "6 3", "2 3", "8 3 2 3"]


def _timeline_svg(series: dict, colors: dict) -> str:
    """series = {(driver, car): [(datetime, best_lap_s, label)]}; one line per driver and car (the line breaks at car changes)."""
    pts = [p for v in series.values() for p in v]
    if not pts:
        return ""
    W, H, ml, mr, mt, mb = 1100, 300, 84, 24, 14, 40
    t0, t1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    pad = max((y1 - y0) * 0.15, 0.3)
    y0, y1 = y0 - pad, y1 + pad
    span = (t1 - t0).total_seconds() or 1.0

    def X(t):
        return ml + ((t - t0).total_seconds() / span if span > 1 else 0.5) * (W - ml - mr)

    def Y(v):  # faster (smaller) at the top
        return mt + (v - y0) / (y1 - y0) * (H - mt - mb)

    g = [f"<text transform='translate(12 {mt + (H - mt - mb) / 2:.0f}) rotate(-90)' text-anchor=middle>Best lap of the session (lower = faster)</text>"]
    for i in range(5):
        v = y0 + (y1 - y0) * i / 4
        g.append(f"<line x1={ml} x2={W - mr} y1={Y(v):.1f} y2={Y(v):.1f} stroke='#1e232c'/>"
                 f"<text x={ml - 8} y={Y(v) + 4:.1f} text-anchor=end>{_fmt(v)}</text>")
    if span > 1:
        g.append(f"<text x={ml} y={H - 10} text-anchor=start>{fmt_date(t0.isoformat())}</text><text x={W - mr} y={H - 10} text-anchor=end>{fmt_date(t1.isoformat())}</text>")
    else:
        g.append(f"<text x={(ml + W - mr) / 2:.0f} y={H - 10} text-anchor=middle>{fmt_date(t0.isoformat())}</text>")
    cars = sorted({k[1] for k in series})
    for (drv, car), pts in series.items():
        v = sorted(pts)
        col = colors[drv]
        dash = DASHES[cars.index(car) % len(DASHES)]
        if len(v) > 1:
            g.append(f"<polyline fill=none stroke='{col}' stroke-width=2{(' stroke-dasharray=' + chr(39) + dash + chr(39)) if dash else ''} points='" + " ".join(f"{X(a):.1f},{Y(b):.1f}" for a, b, _ in v) + "'/>")
        for a, b, lab in v:
            g.append(f"<circle cx={X(a):.1f} cy={Y(b):.1f} r=4 fill='{col}'><title>{_e(drv)} {_e(lab)}: {_fmt(b)}</title></circle>")
    return f"<svg viewBox='0 0 {W} {H}' width='100%' style='max-width:1500px' role=img aria-label='Best lap per session'>{''.join(g)}</svg>"


def _when(m) -> datetime:
    try:
        return datetime.fromisoformat(str(m.get("sort_key")).replace("Z", "")[:19])
    except ValueError:
        try:
            return datetime.strptime(m.get("date") or "", "%Y-%m-%d %H:%M")
        except ValueError:
            return datetime(2000, 1, 1)


def _cmp_table(drivers, cell, tmpl_cs, colors, same_car: bool, link=None) -> str:
    """link(corner n) = address of a comparison page, instead of the links to the winner's lap.  cell[driver][corner n] = best segment dict (with car, nlaps). Margins < TIE_S are ties and count as nobody's win."""
    rows, wins = [], {d: 0 for d in drivers}
    ties, gave = 0, {d: 0.0 for d in drivers}
    for c in tmpl_cs:
        n = str(c["n"])
        have = {k: cell[k][n] for k in drivers if n in cell.get(k, {})}
        if len(have) < 2:
            continue
        order = sorted(have, key=lambda k: have[k]["time"])
        w = order[0]
        margin = have[order[1]]["time"] - have[w]["time"]
        tie = margin < TIE_S
        if tie:
            ties += 1
        else:
            wins[w] += 1
            for k in have:
                gave[k] += have[k]["time"] - have[w]["time"]
        tds = "".join(
            (f"<td class='num {'win' if (k == w and not tie) else 'lose'}'>{have[k]['time']:.3f}"
             f"<span class=sub>{_e(have[k]['car'])} · {have[k]['nlaps']} lap{'s' if have[k]['nlaps'] != 1 else ''}</span></td>") if k in have else "<td class=num>–</td>"
            for k in drivers)
        ws = have[w]
        if link:
            links = f"<a href='{_e(link(c['n']))}'>Compare</a>"
        elif tie:
            links = ""
        else:
            steal = f"../sessions/{ws['session_slug']}.html#corner-{c['n']}-lap-{ws['lap']}"
            lbl = lambda k: (f"{_e(k)}: steal {_e(w)}'s line" if same_car or have[k]["car"] == ws["car"] else f"{_e(k)}: see line (different car)")
            links = " ".join(f"<a href='{_e(steal)}'>{lbl(k)}</a>" for k in drivers if k != w and k in have)
        who = "<span class=lose>tie</span>" if tie else f"<span class=win>{_e(w)}</span>"
        rows.append(f"<tr{' style=color:var(--mut)' if tie else ''}><td><b>{_e(c['label'])}</b>{(' <span class=sub>' + _e(c['name']) + '</span>') if c.get('name') else ''}</td>{tds}"
                    f"<td>{who}</td><td class=num>{margin:.3f}</td><td>{links}</td></tr>")
    if not rows:
        return ""
    head = "".join(f"<th class=num><span class=drv style='background:{colors[k]}'></span>{_e(k)} (s)</th>" for k in drivers)
    summary = " · ".join(f"{_e(k)} wins {wins[k]}" for k in drivers) + f" · {ties} tie{'s' if ties != 1 else ''} (margin under {TIE_S:.2f} s)"
    give = " · ".join(f"{_e(k)} {gave[k]:.3f} s" for k in drivers)
    return (f"<p>{summary}.</p><p><b>Total you give away (non-tie corners):</b> {give}.</p>"
            f"<div class='wrap sc'><table><thead><tr><th>Corner</th>{head}<th>Faster</th><th class=num>By (s)</th><th></th></tr></thead><tbody>"
            + "".join(rows) + "</tbody></table></div>")


def _normal_html(lib, out_dir, tid, car, drivers, tmpl_cs, colors, me=None) -> str:
    """Normal lap against normal lap in one car (typical.py): each driver's clean laps of one race, the newest they shared if there is one, else of
    the events closest in time.  Same numbers as the session page it links to (#normal)."""
    recs = lib.data["sessions"]
    entries = [s for s in lib._analysis[tid]["sessions"] if s["car"] == car and sum(d in (s.get("normal") or {}) for d in drivers) >= 2]
    lead = me if me in drivers else drivers[0]
    own = [s for s in entries if s["slug"] in s["normal"].get(lead, {}).get("slugs", [])]      # the page's own laps count, not a stand-in for them
    if not own:
        return ""
    event = lambda s, d: bests._event_key(recs[s["normal"][d]["slugs"][0]]) if d in s["normal"] else None
    shared = [s for s in own if any(event(s, d) == event(s, lead) for d in drivers if d != lead)]
    page = (shared or own)[-1]                                                 # newest
    res = {d: r for d in drivers if d in page["normal"] and (r := typical.for_driver(out_dir, f"{tid}|{car}|{d}", page["normal"][d]["slugs"], tmpl_cs))}
    cell = {d: {str(c["n"]): {"time": t, "car": car, "nlaps": r["n"]} for c, (t, _) in zip(tmpl_cs, r["corners"], strict=True)} for d, r in res.items()}
    tb = _cmp_table(list(cell), cell, tmpl_cs, colors, True, link=lambda n: f"../sessions/{page['slug']}.html#normal-{n}") if len(res) >= 2 else ""
    if not tb:
        return ""
    order = sorted(res, key=lambda d: res[d]["time"])
    gap = res[order[1]]["time"] - res[order[0]]["time"]
    lead_txt = f"{_e(order[0])} is <b>{gap:.3f} s</b> a lap faster than {_e(order[1])}. " if len(order) == 2 else ""
    src = lambda d: (lambda m: f"{res[d]['n']} clean laps, {m['session_type']} {fmt_date(m['date'])}")(recs[res[d]["slugs"][-1]])
    laps = " · ".join(f"<b>{_e(d)} {_fmt(res[d]['time'])}</b> ({_e(src(d))})" for d in order)
    where = "Both from the same race, all stints together." if shared else "You have not driven the same event in this car, so tires, fuel and weather may differ."
    return (f"<h3>Normal laps: {_e(car)}</h3><p>What each driver usually does: the middle value of all his clean laps of one race, so one lucky or spoiled lap does not decide it. {where}</p>"
            f"<p>{laps}. {lead_txt}<a href='../sessions/{_e(page['slug'])}.html#normal'>Compare the two normal laps in detail, also stint by stint</a></p>{tb}")


def write_h2h(lib, out_dir: Path, me: str | None = None) -> list[Path]:
    d = Path(out_dir) / "h2h"
    d.mkdir(parents=True, exist_ok=True)
    keep, written = set(), []
    for tid in h2h_links(lib):
        an = lib._analysis[tid]
        tmpl_cs = an["corners"]
        ti = _track_info(lib, tid)
        body = []
        classes = _h2h_classes(lib, tid)
        for cls in sorted(classes):
            drivers = sorted(classes[cls])
            colors = {drv: PALETTE[i % len(PALETTE)] for i, drv in enumerate(drivers)}
            cards = []
            seg_car: dict = {}   # car -> driver -> {n: seg}
            seg_any: dict = {}   # driver -> {n: seg}  (best over cars)
            nlaps = lambda drv, car: sum(1 for lp in lib.data["laps"] if lp["track_id"] == tid and lp["driver"] == drv and lp["car"] == car)
            for drv in drivers:
                ents = classes[cls][drv]
                laps = [lp for lp in lib.data["laps"] if lp["track_id"] == tid and lp["driver"] == drv and lp["car_class"] == cls]
                pb = min(laps, key=lambda lp: lp["time"]) if laps else None
                st = min((e["stitched"] for _, e in ents if e["stitched"]), key=lambda r: r["time"], default=None)
                for car, e in ents:
                    for n, sg in e["doc"]["segments"].items():
                        sg2 = dict(sg, car=car, nlaps=nlaps(drv, car))
                        seg_car.setdefault(car, {}).setdefault(drv, {})[n] = sg2
                        cur = seg_any.setdefault(drv, {}).get(n)
                        if cur is None or sg["time"] < cur["time"]:
                            seg_any[drv][n] = sg2
                cars_txt = ", ".join(sorted({car for car, _ in ents}))
                cards.append(
                    f"<div class=card><div class=k><span class=drv style='background:{colors[drv]}'></span>{_e(drv)}</div>"
                    f"<div class=big>{_fmt(pb['time']) if pb else '–'}</div><div class=sub>best lap · {_e(pb['car']) if pb else ''}"
                    f"{(' · ' + _e(fmt_date(pb['date']))) if pb else ''} · cars: {_e(cars_txt)}</div>"
                    f"<div style='margin-top:8px'><b>{_fmt(st['time']) if st else '–'}</b> <span class=sub style='display:inline' title='Virtual lap: best piece of every corner. Optimistic best case.'>Optimal · all-time"
                    f"{(' (' + format(pb['time'] - st['time'], '.3f') + ' s under the best lap)') if pb and st else ''}</span></div></div>")
            sections = []
            if len(drivers) >= 2 and tmpl_cs:
                shared = sorted(c for c, per in seg_car.items() if len(per) >= 2)
                for car in shared:   # normal laps first: a single fastest lap can be an exception
                    nl = _normal_html(lib, out_dir, tid, car, sorted(seg_car[car]), tmpl_cs, colors, me)
                    if nl:
                        sections.append(nl)
                for car in shared:
                    tb = _cmp_table(sorted(seg_car[car]), seg_car[car], tmpl_cs, colors, True)
                    if tb:
                        sections.append(f"<h3>Best pieces: {_e(car)}</h3><p>Each driver's single fastest time in every corner in this car: what is possible, not what is usual. "
                                        f"The number under each time is the car and how many laps that driver has in it.</p>{tb}")
                cross_needed = len(seg_car) > 1
                tb = _cmp_table(drivers, seg_any, tmpl_cs, colors, False) if cross_needed else ""
                if tb:
                    sections.append(f"<h3 class=diffcar>Different cars: for ideas only, the gap is car + driver</h3>"
                                    f"<p>Each driver's best segment in any {_e(cls)} car. Brake points, speeds and gears may not carry over from one car to another.</p>{tb}")
                if not sections:
                    sections.append("<p>No corner data in common for these drivers.</p>")
            else:
                sections.append("<p>Only one driver in this class on this track, no corner comparison.</p>")
            # improvement timeline: one line per driver and car, so it breaks at car changes
            tl = {}
            for m in lib.data["sessions"].values():
                if m.get("track_id") == tid and m.get("car_class") == cls and m.get("best") is not None and m["driver"] in colors:
                    tl.setdefault((m["driver"], m["car"]), []).append((_when(m), m["best"], f"{m['session_type']} · {m['car']}"))
            legend = " ".join(f"<span class=drv style='background:{colors[k]}'></span>{_e(k)}" for k in drivers)
            cars_l = sorted({k[1] for k in tl})
            if len(cars_l) > 1:
                legend += " · line style per car: " + ", ".join(f"{_e(c)} ({'solid' if not DASHES[i % len(DASHES)] else 'dashed ' + str(i)})" for i, c in enumerate(cars_l))
            body.append(f"<h2 class=cls>{_e(cls)}</h2><div class=grid>{''.join(cards)}</div>{''.join(sections)}"
                        f"<h3>Improvement timeline</h3><p>Best valid lap of each session (lower = faster); a separate line per car. {legend}</p><div class=chart>{_timeline_svg(tl, colors)}</div>")
        page = (
            f"<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            f"<title>Head-to-head - {_e(ti['track'])}</title><style>{CSS}{H2H_CSS}</style></head><body><main>"
            + _top(lib, tid, f"Head-to-head · {ti['track']}", f"{ti['config']}{' · ' if ti['config'] else ''}{(ti["len"] or 0) / 1000:.3f} km", h2h_link=False)
            + "<p>Optimal · all-time = the fastest segment of every corner joined into one lap (optimistic best case). Normal laps come first, best pieces after that. "
              "Differences under 0.10 s are ties. The links open the winner's lap in the session workbook, at that corner.</p>"
            + "".join(body) + "</main>" + coach_loader(True) + "</body></html>")
        name = f"{track_slug(lib, tid)}.html"
        keep.add(name)
        p = d / name
        p.write_text(page, encoding="utf-8")
        written.append(p)
    for old in d.glob("*.html"):
        if old.name not in keep:
            old.unlink(missing_ok=True)
    return written
