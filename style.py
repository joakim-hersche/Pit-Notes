"""Shared CSS, tab bar, date format and driver switch of the static pages (index, car + track, plans, head-to-head).

Why one place: every page shows the same tab bar, the same type scale and the same dates, so a change here reaches all of
them.  The race planner (race_planner.html, served by the coach) copies the tab bar markup from tabs() below.
"""
import re
from datetime import datetime

import features

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_DATE_RE = re.compile(r"(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?")


def fmt_date(s, time: bool = False) -> str:
    """'2026-11-27 13:41' (or an ISO stamp) -> '27.Nov', with time '27.Nov 13:41'.  The year ('27.Nov.2025') is added only
    when it is not the current year.  Anything that is not a date is returned unchanged."""
    s = str(s or "")
    m = _DATE_RE.match(s)
    if not m or not 1 <= int(m[2]) <= 12:
        return s
    y, mo, d, hh, mm = m.groups()
    out = f"{d}.{MONTHS[int(mo) - 1]}" + ("" if int(y) == datetime.now().year else f".{y}")
    return f"{out} {hh}:{mm}" if time and hh else out


def tabs(active: str, root: str = "") -> str:
    """The tab bar of every page: SESSIONS, CAR + TRACK, RACE PLANNER.  active = 'sessions' | 'cartrack' | 'race'; root = ''
    for pages in the report folder, '../' for pages one folder down.  RACE PLANNER (/race) only exists when the coach serves
    the page on http(s), so that tab stays hidden on plain files; a copy without race_planner.html (public release) has no
    such tab at all."""
    def a(key, href, label, extra=""):
        return f"<a{extra} href='{href}'{' class=on' if key == active else ''}>{label}</a>"
    planner = features.has("planner")
    return ("<nav class=tabs>" + a("sessions", root + "index.html", "Sessions") + a("cartrack", root + "overview.html", "Car + track")
            + (a("race", "/race", "Race planner", " id=tabrace hidden") if planner else "")
            + "</nav>" + ("<script>if(/^https?:$/.test(location.protocol))document.getElementById('tabrace').hidden=false</script>" if planner else ""))


CSS = """:root{--bg:#060708;--panel:#0b0d10;--panel2:#10131a;--line:#1a1d22;--line2:#262b33;--fg:#f2f4f7;--mut:#8b939e;--dim:#6b727d;--you:#3d9bff;--ref:#ff8a3d;--loss:#ff4d5e;--gain:#2fd27c;--best:#b98cff;--warn:#f5d020;
--num:"Bahnschrift","DIN Alternate",Inter,system-ui,-apple-system,"Segoe UI",sans-serif;--lab:"Bahnschrift SemiCondensed","Bahnschrift","Arial Narrow",Inter,system-ui,sans-serif;
--fs:14px;--fl:12px;--fh:21px}
@media(min-width:1500px){:root{--fs:15px;--fl:12.5px;--fh:23px}}
@media(min-width:1900px){:root{--fs:16px;--fl:13px;--fh:25px}}
*{box-sizing:border-box;border-radius:0!important;box-shadow:none!important}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:var(--fs)/1.45 var(--num);font-variant-numeric:tabular-nums}
main{max-width:1960px;margin:0 auto;padding:16px clamp(14px,2.2vw,44px) 48px}
h1{font:600 var(--fh)/1.2 var(--lab);letter-spacing:.04em;margin:0 0 4px}
h2{font:600 calc(var(--fs) - 1px)/1.3 var(--lab);text-transform:uppercase;letter-spacing:.12em;margin:30px 0 10px}
p{color:var(--mut);margin:0 0 14px}
a{color:var(--fg);text-decoration:none}td a{text-decoration:underline dotted;text-underline-offset:3px}
nav.tabs{display:flex;gap:30px;margin:0 0 20px;border-bottom:1px solid var(--line)}
nav.tabs a{color:var(--mut);font:600 calc(var(--fs) - 1px) var(--lab);text-transform:uppercase;letter-spacing:.1em;padding:10px 0;border-bottom:2px solid transparent;margin-bottom:-1px}
nav.tabs #coachBtn{order:9;margin-left:auto}#coachBtn i{border-radius:50%!important}
nav.tabs a:hover{color:var(--fg)}nav.tabs a.on{color:var(--fg);border-color:#fff}
.sub{display:block;color:var(--mut);font-size:var(--fl);font-weight:400}
.dim{color:var(--mut)}
.g{color:var(--gain)}.r{color:var(--loss)}.y{color:var(--warn)}.p{color:var(--best)}.bl{color:var(--you)}
input,select{background:var(--panel2);border:0;color:var(--fg);font:inherit;padding:6px 10px;min-height:32px;color-scheme:dark}
input:focus,select:focus{outline:0;background:#181c25}
input[type=checkbox]{min-height:0;width:auto;accent-color:var(--you)}
button{font:inherit}
table{width:100%;border-collapse:collapse;background:none;font-size:var(--fs)}
th,td{padding:6px 12px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.08em;color:var(--dim);border-bottom:1px solid var(--line2)}
tbody tr:last-child td{border-bottom:0}
td.num,th.num{text-align:right;font-family:var(--num)}td.empty{color:var(--mut);text-align:center;padding:22px}
tr:hover td{background:#0d1014}tr[data-href]{cursor:pointer}
.wrap,.wrap.sc{overflow-x:auto}
.chip{display:inline-block;min-width:62px;font-weight:600;text-align:right;font-family:var(--num)}
.chip.best{color:var(--best)}.chip.gain{color:var(--gain)}.chip.loss{color:var(--loss)}.chip.you{color:var(--you)}
.me{margin-left:5px;color:var(--mut);font-weight:400}.me::before{content:'('}.me::after{content:')'}
.dsw{display:flex;flex-wrap:wrap;gap:4px 22px;margin:0 0 12px}
.dsw button{font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.08em;color:var(--mut);background:none;border:0;border-bottom:2px solid transparent;padding:5px 0;cursor:pointer}
.dsw button:hover{color:var(--fg)}.dsw button.on{color:#fff;border-color:#fff}
.dh{display:none!important}
.pmeta{color:var(--mut);margin:0 0 16px}.pmeta a{color:var(--fg);text-decoration:underline dotted;text-underline-offset:3px;margin-left:14px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:4px 26px;margin:0 0 8px}
.tile{border-top:1px solid var(--line);padding:8px 0 6px}
.tile small{display:block;font:600 var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.1em;color:var(--dim)}
.tile b{display:block;font:600 calc(var(--fs) * 1.75)/1.15 var(--num);letter-spacing:-.01em}
.tile span{display:block;color:var(--mut);font-size:var(--fl)}
.chart{min-height:120px}
.note{color:var(--mut);font-size:var(--fl);margin:6px 0 0}
@media(max-width:600px){
:root{--fs:14px;--fl:12px;--fh:20px}
main{padding:12px 12px 36px}
nav.tabs{gap:20px}
.wrap{overflow:visible}.wrap.sc{overflow-x:auto}
table.cards,table.cards tbody{display:block;background:none}
table.cards thead{display:none}
table.cards tr{display:block;background:var(--panel);padding:8px 12px;margin-bottom:8px}
table.cards td{display:flex;justify-content:space-between;align-items:baseline;gap:14px;border:0;padding:3px 0;white-space:normal;text-align:right}
table.cards td::before{content:attr(data-l);color:var(--mut);font:var(--fl) var(--lab);text-transform:uppercase;letter-spacing:.06em;text-align:left;flex:none}
table.cards td.hm{display:none}
table.cards td.empty{display:block}table.cards td.empty::before{content:none}
table.cards tr:hover td{background:none}
.sub{display:inline;margin-left:6px}
}"""


# Segmented control "All · <driver> · <driver>" shared by index.html and records.html.  Rows carry data-driver="<name>";
# the choice is remembered in localStorage (ibt-driver-v1; try/catch: file:// pages may have no storage).
SWITCH_JS = """<script>(function(){var bar=document.getElementById('dsw');if(!bar)return;var KEY='ibt-driver-v1',cur='';try{cur=localStorage.getItem(KEY)||''}catch(e){}
var btns=[].slice.call(bar.querySelectorAll('button'));if(!btns.some(function(b){return b.dataset.d===cur}))cur='';
function apply(){btns.forEach(function(b){b.classList.toggle('on',b.dataset.d===cur)});
[].forEach.call(document.querySelectorAll('[data-driver]'),function(r){r.classList.toggle('dh',!!cur&&r.dataset.driver!==cur)});
[].forEach.call(document.querySelectorAll('section.trk'),function(s){s.classList.toggle('dh',!s.querySelector('tbody tr[data-driver]:not(.dh)'))});
if(window.f)window.f()}
bar.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;cur=b.dataset.d;try{localStorage.setItem(KEY,cur)}catch(x){}apply()});apply()})()</script>"""


def coach_loader(autoreload: bool = True) -> str:
    """Loads the Coach menu (coach_ui.js) only when the page is served by ibt_coach.py; harmless as a plain file."""
    return ("<script>if(/^https?:$/.test(location.protocol)){fetch('/api/ping').then(function(r){return r.json()}).then(function(p){"
            "if(!p.coach)return;window.COACH_AUTORELOAD=" + ("true" if autoreload else "false") + ";var s=document.createElement('script');"
            "s.src='/coach_ui.js';document.body.appendChild(s)}).catch(function(){})}</script>")
