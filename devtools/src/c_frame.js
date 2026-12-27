
// ================================================================ framework
const ICON = '<svg viewBox="0 0 14 14"><path d="M8.5 1.5h4v4M5.5 12.5h-4v-4M12.5 1.5L8 6M1.5 12.5L6 8"/></svg>';
const SH = {}, SHEET_ORDER = [];
const SKEY = id => id === 'stint' ? 0 : id === 'race' ? 9 : SHEET_ORDER.indexOf(id) + 1;   // summary 1 … channels 8, race 9, stint 0
const BASIC = ['summary', 'driver', 'corners', 'braking'];   // always shown; the rest behind More
// o.redraw: events on which the sheet simply redraws ('pair' You/Ref changed, 'corner' selected corner changed, 'open' sheet opened)
function defSheet(id, name, html, o = {}) {
  const s = Object.assign({id, name, html, built: false}, o);
  for (const ev of s.redraw || []) {
    const k = 'on' + ev[0].toUpperCase() + ev.slice(1);
    if (!s[k]) s[k] = ev === 'open' ? function () { this.draw(); } : function () { if (this.built) this.draw(); };
  }
  SH[id] = s; SHEET_ORDER.push(id);
}
// ---------------------------------------------------------------- "how to read this" help per panel (? in the header)
const HELP = {
  traces: ['All charts share one horizontal axis: metres along the lap. The white line is the cursor; hover or click to move it.',
    '<b>Δ time</b> (top) is your lap minus the reference, in seconds, at each point of the lap. Rising = you are losing time there, falling = gaining. The <b>slope</b> matters, not the height: a steep climb is where the time goes, a flat line means you are as fast as the reference there.',
    'Then read straight down at that spot: speed (who is faster), brake and throttle (who brakes earlier, who is back on power sooner), steering (how much lock, any corrections).',
    '<b>Gear</b>: you on top, the reference below, one block per gear. Bright blocks are where the two are in different gears. "Normal lap" shows the typical (median) gear over all clean laps of each session, so one odd lap does not mislead; click "Gears" to see only the two chosen laps.',
    'Red dashed lines on an optimal (virtual) reference mark where two pieces from different laps were joined; the reference is not reliable right at those points.',
    '<b>What to do:</b> find the steepest climb in Δ, then click that corner in the corner list to zoom in.'],
  map: ['Track map of your lap. <b>Gain/loss</b> colours your line by where time changes: red = you lose time here, green = you gain.',
    '<b>Lines</b> shows both driven lines; <b>Speed</b> colours your line by speed. The rings are the cursor positions of you and the reference.'],
  vals: ['Values of you and the reference at the cursor. Δ is you minus reference; green means better for you (e.g. more speed), red worse. Small differences (a few km/h, a few %) are normal lap-to-lap noise.'],
  corn: ['Every corner with the time you lose (red) or gain (green) against the reference, biggest loss first. A corner segment runs from its brake point to the next corner\'s brake point, so it includes the straight after it: all rows add up to the lap delta.',
    'Differences under about 0.05 s are within noise. "What changed" names the biggest difference in that corner. Click a row to zoom traces and map to it.'],
  dside: ['<b>Laps</b>: every lap of this session. Sector colours: purple = your best sector, green = close to it, yellow = slower. <b>out / slow</b> marks laps more than 5 % off your best; they are left out of averages and focus corners.',
    '<b>Reference</b> is the lap you are compared against (orange everywhere). Pick one with <b>R</b> or the reference list. Real laps (your best, a teammate\'s best, the record in your class) are honest targets. An <b>optimal</b> lap is virtual: your best piece of every corner glued together, so it is faster than anything you drove.',
    'Laps from a different car class are marked and are for interest only.',
    '"early" / "late" = upshifts more than 300 rpm below / above the best upshift rpm measured from your own full-throttle data (shift light only where there is not enough data), "moments" = slides or spins.',
    '<b>Moments</b> are short slides or rotations above a threshold (body slip over 10°, spins, off-tracks). They are often corrections, not mistakes: look at the ones that repeat in the same corner. A slide caught quickly without losing time is usually fine.'],
  clist: ['Corners ranked by time lost against the reference.',
    '<b>focus</b> marks a corner where your typical clean lap is clearly slower than your own best piece of it (by more than your normal lap-to-lap spread), in at least 2 of your last 3 sessions. With fewer sessions it is shown as a <b>hint</b>. Out laps and slow laps are not counted.',
    '<b>What to do:</b> take the top focus corner, read its entry / exit split on the right, and change one thing next session.'],
  cmap: ['Zoomed view of the selected corner. Only this corner is in colour: blue = you, orange = reference. Faint grey lines are the rest of the lap passing through the frame.',
    'Markers per lap: circle = brake point, diamond = apex (lowest speed), triangle = back to full throttle.',
    'Braking later only helps if the apex speed stays the same or gets higher, and earlier full throttle only helps without wheelspin. Compare the markers <b>together</b>, not one at a time.',
    'Grey numbers are metres from start/finish; grid squares are 25 m. White track edges and the dotted geometric line appear when edge data is available.'],
  cmet: ['The corner\'s time split into <b>entry</b> (brake point → apex), <b>exit</b> (apex → full throttle) and the <b>straight after</b> (carried exit speed). Read it top to bottom: a loss that shows up later is often caused earlier. A late or too-fast entry costs apex and exit speed, so fix the earliest cause first.',
    'Below: key numbers you vs reference, and a target from your best-ever piece of this corner.',
    '<b>Input quality</b>: steering smoothness (lower = calmer hands), corrections (how often you had to catch the wheel), brake release (seconds to come off the brake), trail depth (average brake still applied between turn-in and apex), throttle ramp (seconds from first throttle to full) and coasting (time on neither pedal). These are clues, not scores: compare them with the apex speed and the corner time.'],
  ctr: ['The traces of just this corner. Dotted lines mark brake point, apex and full throttle of both laps. Read it like the main traces: where Δ climbs, look at what differs in brake, throttle and steering just before.'],
  bclist: ['Each corner\'s brake point against the reference: "earlier" = you brake sooner, "later" = you brake later, "same" = within 3 m (noise).',
    'Brake point shows <b>where</b> you start braking, not how well. Braking later only helps if you still reach the same or a higher apex speed. Judge it together with entry speed and apex speed, so it is shown in neutral grey, not as good or bad.'],
  btr: ['Brake traces of the selected corner, aligned on each lap\'s own brake point (time since braking started). This compares the shape: how fast the pressure builds, how long the peak holds, and how smoothly you release it while turning in (trail braking).',
    'A good trace rises quickly to the peak and then tapers smoothly into the corner. A flat block that ends abruptly means you release before turning. Peak deceleration (g) says more about how hard you really braked than peak pedal %.'],
  bmap: ['The brake zone of the selected corner on the map, with both laps\' brake points and any lock-ups (✕).'],
  btab: ['All corners in one table, you / reference.',
    '<b>Brake point</b>: metres from start/finish where braking starts. <b>Speed at brake</b>: entry speed. <b>Peak brake %</b> and <b>Peak decel g</b>: how hard you pressed and how hard the car actually slowed. <b>Brake time</b>: seconds on the brake. <b>Brake left at apex %</b>: pedal still applied at the apex (trail braking). <b>Peak → release s</b>: time from peak to fully off.',
    '<b>ABS %</b>: share of braking with ABS working. Some ABS in the first part of a hard stop means you are at the limit; a lot of ABS late in the zone means too much pressure for too long. <b>Lock-ups</b> are only reliable on cars without ABS.'],
  biq: ['Input quality per corner, you / reference. Steering smoothness and corrections: lower = calmer hands. Brake release: seconds to come off the brake. Trail depth: brake still applied between turn-in and apex. Throttle ramp: seconds from first throttle to full.',
    'Only steering and coasting are coloured (green = better). Trail depth, release and throttle ramp are shown neutral: more trail braking is not better by itself (too much makes the front push), and a quicker throttle ramp only helps without wheelspin. Compare them with the apex speed in the same corner.'],
  klaps: ['Which laps are drawn in the consistency charts. <b>Clean</b> (default) = valid laps within 5 % of your best; out laps and slow laps would otherwise dominate every number. <b>All</b>, <b>Valid</b> and <b>None</b> select quickly; tick single laps to fine-tune. You and Ref are always drawn highlighted.'],
  ktr: ['All selected laps on top of each other. Top: speed. Where the lines spread apart, you drive that part differently from lap to lap.',
    'Bottom: Δ to the fastest selected lap. This builds up along the lap, so the spread always grows towards the finish; look at <b>where it widens</b>, not how wide it is at the end.'],
  kscat: ['One dot per selected lap for the selected corner, for example brake point vs apex speed. A tight cluster = you repeat yourself. Dot colour = corner time (darker = faster).',
    'With only a handful of laps, don\'t read a trend into it; use it to spot the odd lap out.'],
  kstd: ['How much each sector or corner changes from lap to lap over the selected laps (<b>spread</b> = how much the time changes from lap to lap). <b>n</b> is the number of laps; with fewer than about 6 laps, differences under 0.1 s are noise.',
    '<b>%</b> is the scatter relative to the corner time, so long and short corners can be compared; the colour uses it with fixed bands (under 1 % = no colour, 1–2 % light, over 3 % strong). Brake-point scatter only counts laps where you actually braked.',
    '<b>What to do:</b> start with the corner with the biggest % scatter; make your brake point and apex speed repeatable there before chasing pace.'],
  kph: ['Share of time spent at full throttle (≥ 98 %), part throttle, coasting (neither pedal, under 5 %), braking (≥ 2 %) and on both pedals at once. Follows the selected range (S1, a corner, a zoom).',
    'Coasting is usually wasted time. A very short brake-to-throttle overlap during the handover is normal; a long one means you are fighting yourself and heating the brakes. Part throttle is right on slow-corner exits when the rear has no grip left.'],
  kgg: ['The friction circle: each dot is one moment of the lap. Down = braking, up = accelerating, left/right = cornering. The further from the centre, the more grip you are using. The dotted ring is the grip limit (the highest g both laps reach most of the time).',
    'Look at the <b>lower half</b>: braking → turning in → apex. Dots that sweep round along the ring mean you blend the brake into the turn (trail braking). A sharp "V" with an empty corner between "braking" and "turning" means you let go of the brake before you turn.',
    'The top half is always smaller and flatter, because the engine, not the tyres, limits acceleration, so do not expect a full circle. Points crossing the middle are normal: they are the quick moves between braking and cornering. Downforce makes the shape larger at high speed.'],
  kst: ['Steering angle vs lateral g, coloured by speed. Normally more steering gives more g.',
    'If steering keeps rising while g stops rising, the front is pushing (understeer). If you have to take steering off while g stays high, the rear is moving (oversteer). Compare dots of the same colour (speed), because downforce changes the slope, and a wider line changes it too.'],
  chbr: ['Every channel iRacing recorded, grouped by category. Click a channel to add it to the workbench. Derived channels (combined g, body slip, understeer estimate) are calculated by the tool.'],
  chmain: ['Your own stack of channels on the shared cursor, plus X-Y plots (any channel against any other, coloured by a third) and histograms. Layouts are saved in your browser.'],
  tyres: ['Each bar is the average temperature across the tread: inner / middle / outer, all four tyres on one scale (the bars start at the temperature printed under them).',
    'On a GT car the inside edge is normally 3–12 °C hotter than the outside: much more suggests too much negative camber (or toe), less suggests too little. If the middle is hotter than both edges the tyre may be over-inflated; if it is cooler, under-inflated.',
    'This is a hint from one lap average: compare 3+ laps at similar temperature and change one thing at a time.'],
  chas: ['Ride height is the gap between the car floor and the track at each corner of the car, in mm. Drops on the straights are downforce pushing the car down; spikes are kerbs and bumps.',
    'A line that sits near its lowest value through fast corners means the car may be bottoming out: raise the car or soften the aero. Shock deflection is only shown when the car logs it.'],
  shf: ['Engine RPM at every upshift. The amber band is the car\'s shift light, a guide only. "Early" = at 90 % throttle or more, over 300 rpm below the best upshift rpm measured from your own full-throttle data (Technique sheet); "late" = over 300 rpm above it. On a gear whose lower gear still pulls harder at the limiter, nothing is late.',
    'Gears without enough measured data fall back to the shift light (early: over 200 rpm below it; late: at the redline). Short-shifting for traction, or touching the limiter just before a braking zone, can be deliberate.'],
  eng: ['Per lap: fuel used, kerb and off-track metres, force-feedback clipping, max water/oil temperature, incidents and shifts.',
    '<b>FFB clipping</b>: the wheel force hit its maximum, so you lose feel. Under about 2 % is fine; above about 5 %, lower the wheel strength. <b>Kerb m</b>: distance with a tyre on a kerb; a few hundred metres or more usually means you use the kerbs for time or run wide.',
    '<b>Early upshifts</b>: at 90 % throttle or more, more than 300 rpm below the best upshift rpm measured from your own full-throttle data (Technique sheet).'],
  setup: ['Settings of this session next to another session. Changed values are highlighted; "Change" is this session minus the other.',
    'Rows under "Last run readings" are tyre temperatures and tread left from your previous run, not settings, and are not counted as differences. Fuel load is shown but also not counted.'],
  setab: ['How fast you were through each corner in this session vs another session of the same car. Setup is only one reason it can change: fuel weight, tyre age, track temperature and traffic matter just as much, so check the fuel, track temperature and tyre lines next to the chart.',
    'Trust "best segment" more than "median" unless both sessions had a similar number of push laps.'],
  rpos: ['Race position of every car per lap; your line is highlighted.'],
  rgap: ['Gap to the leader per lap, and the gap to the cars directly ahead and behind you: a shrinking gap ahead means you are catching.'],
  rlap: ['Lap times of every driver in the race. Purple = fastest lap overall, green = each driver\'s personal best.'],
  cside: ['Lock-ups and wheelspin events on this lap. One event can involve two wheels. Wheel slip while the ABS is working is not counted as a lock-up; it is shown separately as "ABS active".'],
  rres: ['Official result table of the race. Lapped cars are marked.'],
  stlap: ['Lap times raw and corrected to a fixed fuel load (default: the fuel at the start of your first clean lap), so laps on a full and a nearly empty tank can be compared. Each litre costs roughly 0.03 s per lap; you can edit that and the reference load.',
    'The trend is how much slower each lap gets as the tyres wear (and the track changes). It is only shown for 6+ consecutive clean laps; grey means it is not clearly different from zero.'],
  stfuel: ['Fuel used per lap and fuel on board. Use the average for race planning; the maximum tells you how much margin to keep.'],
  stcalc: ['Enter the race length; it calculates the fuel you need, the number of stops and the pit window from this session\'s fuel use. It is a fuel plan only: time lost in the pit lane is not included.'],
};
// help box with a fixed hierarchy: What you see (1st paragraph) -> How to read it (bullets) -> What to do (paragraph starting "What to do")
function helpHTML(ps) {
  const todo = ps.filter(t => /^<b>What to do/i.test(t)), rest = ps.filter(t => !todo.includes(t));
  const sec = (h, body) => `<div class="hsec"><h5>${h}</h5>${body}</div>`;
  let h = sec('What you see', `<p>${rest[0] || ''}</p>`);
  if (rest.length > 1) h += sec('How to read it', `<ul>${rest.slice(1).map(t => `<li>${t}</li>`).join('')}</ul>`);
  if (todo.length) h += sec('What to do', todo.map(t => `<p class="todo">${t.replace(/^<b>What to do:?<\/b>:?\s*/i, '')}</p>`).join(''));
  return h;
}
const PNL = (id, area, title, o = {}) => `<div class="panel ${o.cls || ''}" id="p-${id}" data-p="${id}" data-a style="--ga:${area}"><div class="ph"><h3 title="${String(title).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}">${title}</h3><span class="pl" id="pl-${id}">${o.pl || ''}</span>${HELP[id] ? `<button class="hb" type="button" data-help="${id}" title="How to read this panel" aria-label="How to read this panel">?</button>` : ''}<button class="fb" type="button" title="Focus this panel (F or double-click header) · Esc to go back" aria-label="Focus panel">${ICON}</button></div><div class="pb ${o.pb || ''}" id="pb-${id}">${HELP[id] ? `<div class="helpbox" id="help-${id}" hidden><button class="hx" type="button" aria-label="Close help">×</button>${helpHTML(HELP[id])}</div>` : ''}${o.body || ''}</div></div>`;
document.addEventListener('click', e => {
  const hb = e.target.closest('.hb'); if (hb) { const b = document.getElementById('help-' + hb.dataset.help); if (b) { b.hidden = !b.hidden; hb.classList.toggle('on', !b.hidden); } e.stopPropagation(); return; }
  const hx = e.target.closest('.hx'); if (hx) { const b = hx.parentElement; b.hidden = true; const btn = document.querySelector(`.hb[data-help="${b.id.slice(5)}"]`); if (btn) btn.classList.remove('on'); }
});
// Ref then You line for one stacked row (You drawn on top)
const pairLines = (ss, yaxis, shape = 'linear') => [[ss[1], CB], [ss[0], CA]].filter(([q]) => q).map(([q, color]) => ({x: q.x, y: q.y, yaxis, mode: 'lines', line: {color, width: 1.35, shape}, connectgaps: false, hoverinfo: 'skip'}));
const CHW = (id, cur) => `<div class="cw"><div class="gd" id="${id}"></div>${cur ? '<div class="cur"></div>' : ''}</div>`;

// chart registry: lazy, dirty-flagged rendering ----------------------------------
const CH = {};
function reg(id, sheet, render, o = {}) { CH[id] = Object.assign({id, sheet, render, dirty: true, init: false}, o); }
const vis = el => !!el && el.offsetWidth > 24 && el.offsetHeight > 24;
function flush() {
  if (!HAS_PLOTLY) return;
  for (const id in CH) {
    const c = CH[id], gd = $(id);
    if (!c.dirty || !gd || !vis(gd)) continue;
    c.dirty = false;
    try { c.render(gd); c.init = true; } catch (e) { console.error('render ' + id, e); }
  }
}
function dirty(pred) { for (const id in CH) if (!pred || pred(CH[id])) CH[id].dirty = true; }
function P(id, data, layout, cfg) {
  const gd = $(id), c = CH[id];
  gd._cur = !!(c && c.cur);
  const p = Plotly.react(gd, data, layout, cfg || CFGS);
  if (!gd._ib) { gd._ib = 1; gd.on('plotly_afterplot', () => placeCur(gd)); if (c && c.cur) bindCursor(gd); if (c && c.bind) c.bind(gd); }
  placeCur(gd);
  return p;
}
const roState = new WeakMap();
let roT = 0;
const ro = HAS_PLOTLY ? new ResizeObserver(() => { cancelAnimationFrame(roT); roT = requestAnimationFrame(afterResize); }) : null;
function afterResize() {
  flush();
  for (const id in CH) {
    const c = CH[id], gd = $(id);
    if (!c.init || !vis(gd) || !gd._fullLayout) continue;
    const w = gd.clientWidth, h = gd.clientHeight;
    if (gd._lw === w && gd._lh === h) continue;
    gd._lw = w; gd._lh = h;
    Plotly.Plots.resize(gd).then(() => c.onResize && c.onResize(gd)).catch(() => {});
  }
}
function observeAll() { if (ro) document.querySelectorAll('.cw').forEach(el => { if (!roState.has(el)) { roState.set(el, 1); ro.observe(el); } }); }

// cursor overlays ------------------------------------------------------------------
function placeCur(gd) {
  const el = gd.parentNode && gd.parentNode.querySelector(':scope>.cur');
  if (!el) return;
  const fl = gd._fullLayout, xa = fl && fl.xaxis;
  if (!gd._cur || !xa || xa._length == null || xa.type === 'category') { el.style.display = 'none'; return; }
  const r = xa.range, f = (cursorD - r[0]) / (r[1] - r[0]);
  if (!(f >= 0 && f <= 1)) { el.style.display = 'none'; return; }
  el.style.display = 'block'; el.style.left = (xa._offset + f * xa._length) + 'px'; el.style.top = fl._size.t + 'px'; el.style.height = fl._size.h + 'px';
}
function pxToD(gd, e) {
  const fl = gd._fullLayout, xa = fl && fl.xaxis; if (!xa) return null;
  const rect = gd.getBoundingClientRect(), f = (e.clientX - rect.left - xa._offset) / xa._length;
  if (f < 0 || f > 1) return null;
  return xa.range[0] + f * (xa.range[1] - xa.range[0]);
}
function bindCursor(gd) {
  gd.addEventListener('mousemove', e => { if (e.buttons) return; const d = pxToD(gd, e); if (d != null) setCursor(d); });
  gd.addEventListener('click', e => { const d = pxToD(gd, e); if (d != null) setCursor(d); });
}
let curPending = false;
function setCursor(d) {
  cursorD = clamp(d, 0, (NPT - 1) * STEP);
  if (!curPending) { curPending = true; requestAnimationFrame(cursorTick); }
}
function cursorTick() {
  curPending = false;
  if (!DV) return;
  for (const id in CH) { const c = CH[id], gd = $(id); if (!c.init || !vis(gd)) continue; if (c.cur) placeCur(gd); if (c.onCursor) c.onCursor(gd); }
  updateValues();
}

// ---------------------------------------------------------------- value-at-cursor
function valRow(name, a, b, unit, dp, inv, show = true) {
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return '';
  const d = a - b, cls = Math.abs(d) < 1e-9 ? '' : ((d > 0) !== !!inv ? 'cg' : 'cl');
  return `<tr><td>${name}</td><td class="cy">${a.toFixed(dp)}${unit}</td><td class="cr">${b.toFixed(dp)}${unit}</td><td class="${cls}">${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(dp)}${unit}</td></tr>`;
}
function gearRow(a, b) {   // words, no colors: a higher gear is neither better nor worse by itself
  if (!finite(a) || !finite(b)) return '';
  return `<tr><td>Gear</td><td class="cy">${ordinal(a)}</td><td class="cr">${ordinal(b)}</td><td>${a === b ? 'same' : `${Math.abs(a - b)} ${a > b ? 'higher' : 'lower'}`}</td></tr>`;
}
function valuesHTML() {
  const a = S[A], b = S[B], k = clamp(Math.round(cursorD / STEP), 0, DV.n - 1), dl = DV.delta[k], sp = steerPct(), sk = sp ? 'strpct' : 'str';
  let h = '<tr><th>CHANNEL</th><th class="hy">YOU</th><th class="hr">REF</th><th>VS REF</th></tr>';
  h += `<tr><td>Δ time</td><td colspan="3" style="text-align:right" class="${dl > 0.0005 ? 'cl' : dl < -0.0005 ? 'cg' : ''}">${sgn(dl)} s</td></tr>`;
  h += valRow('Speed', a.v[k], b.v[k], ' km/h', 1) + valRow('Throttle', a.thr[k], b.thr[k], ' %', 0) + valRow('Brake', a.brk[k], b.brk[k], ' %', 0, true)
    + gearRow(a.gear[k], b.gear[k]) + valRow(sp ? 'Steering %' : 'Steering', a[sk][k], b[sk][k], sp ? '%' : '°', 0)
    + valRow('Lateral g', a.latg[k], b.latg[k], '', 2) + valRow('Long. g', a.longg[k], b.longg[k], '', 2) + valRow('RPM', a.rpm[k], b.rpm[k], '', 0);
  return h;
}
function cursorTitle() {
  const ci = cornerAt(cursorD); let t = `At cursor · ${Math.round(cursorD)} m`;
  if (ci >= 0) t += ` · ${C[ci].label} ${cursorD < C[ci].apex_m ? 'entry' : 'exit'}`;
  return t;
}
function updateValues() {
  if (!DV) return;
  const t = cursorTitle();
  for (const [tb, hd] of [['vt', 'vh'], ['rvt', 'rvh']]) { const el = $(tb); if (el && el.offsetParent) { el.innerHTML = valuesHTML(); const h = $(hd); if (h) h.textContent = t; } }
}

// ---------------------------------------------------------------- focus mode
let FOCUS = {};
try { FOCUS = JSON.parse(localStorage.getItem('ibt-focus-v1') || '{}') || {}; } catch (e) { FOCUS = {}; }
const STRIPS = {corners: {cmap: 'ctr'}};
const COVER = {map: 'map', cmap: 'map', bmap: 'map', traces: 'delta', ctr: 'delta', ktr: 'delta', vals: 'val'};
function saveFocus() { try { localStorage.setItem('ibt-focus-v1', JSON.stringify(FOCUS)); } catch (e) {} }
function applyFocus(sheet, pid, save = true) {
  const el = $('sh-' + sheet); if (!el) return;
  FOCUS[sheet] = pid || null; if (save) saveFocus();
  el.classList.toggle('focusing', !!pid);
  const strip = pid && STRIPS[sheet] && STRIPS[sheet][pid];
  el.classList.toggle('hasstrip', !!strip);
  el.querySelectorAll(':scope>.panel').forEach(p => {
    const on = p.dataset.p === pid;
    p.classList.toggle('isfocus', on); p.classList.toggle('strip', !!strip && p.dataset.p === strip);
    const b = p.querySelector('.fb'); if (b) b.title = on ? 'Back to the full worksheet (Esc / F)' : 'Focus this panel (F or double-click header) · Esc to go back';
  });
  const rail = $('rail');
  if (pid) {
    el.appendChild(rail);
    const cv = COVER[pid];
    rail.classList.toggle('nomap', cv === 'map'); rail.classList.toggle('nodelta', cv === 'delta'); rail.classList.toggle('noval', cv === 'val');
    el.style.setProperty('--rail', 'var(--rail-w,300px)');
  }
  requestAnimationFrame(() => { observeAll(); flush(); afterResize(); updateValues(); setTimeout(() => { flush(); afterResize(); updateValues(); }, 60); });
}
function toggleFocus(sheet, pid) { applyFocus(sheet, FOCUS[sheet] === pid ? null : pid); }
let hoverPanel = null;
document.addEventListener('mousemove', e => { const p = e.target.closest && e.target.closest('.sheet.on>.panel'); hoverPanel = p ? p.dataset.p : null; }, {passive: true});
document.addEventListener('click', e => { const b = e.target.closest('.fb'); if (b) { const p = b.closest('.panel'); toggleFocus(p.closest('.sheet').id.slice(3), p.dataset.p); } });
document.addEventListener('dblclick', e => { const h = e.target.closest('.ph'); if (h && !e.target.closest('button,.pill,select,input')) { const p = h.closest('.panel'); toggleFocus(p.closest('.sheet').id.slice(3), p.dataset.p); } });

// ---------------------------------------------------------------- range / corner / chip state
function rangeApply(zoomMap = true) {
  syncChips();
  for (const id in CH) if (CH[id].onRange || (CH[id].redraw && CH[id].redraw.includes('onRange'))) hook(id, 'onRange');
  if (typeof flush === 'function') flush();
}
function hook(id, name) {
  const c = CH[id], gd = $(id); if (!c) return;
  if (c.redraw && c.redraw.includes(name)) { c.dirty = true; return; }
  if (!c[name]) return;
  if (c.init && vis(gd)) c[name](gd); else c.dirty = true;
}
function setRange(r) { xRange = r; rangeApply(); }
// several corners in a row as one section (they flow together): GRP = [first, last] or null. selC stays the corner clicked last, for the
// sheets that explain a single corner. Shift-click a second corner, or press 'Several' and click the first and the last one.
let GRP = null, MULTI = false, ANCHOR = -1;
const inSel = ci => GRP ? ci >= GRP[0] && ci <= GRP[1] : ci === selC;
const grpList = () => { const o = []; if (GRP) for (let i = GRP[0]; i <= GRP[1]; i++) o.push(i); return o; };
const selLabel = () => GRP ? `${C[GRP[0]].label}–${C[GRP[1]].label}` : C[selC].label;
const selSeg = () => GRP ? [C[GRP[0]].seg_start_m, C[GRP[1]].seg_end_m] : [C[selC].seg_start_m, C[selC].seg_end_m];
const selK = () => GRP ? [DV.cm[GRP[0]].k0, DV.cm[GRP[1]].k1] : [DV.cm[selC].k0, DV.cm[selC].k1];
const selWin = () => GRP ? {win0: cornerWin(GRP[0]).win0, win1: cornerWin(GRP[1]).win1} : cornerWin(selC);
function clickCorner(ci, e, o) {   // a click on a corner anywhere: on its own, or extending the section
  const add = e && e.shiftKey; if (add) { const s = getSelection(); if (s) s.removeAllRanges(); }   // shift-click also marks text
  if (o && o.solo) { MULTI = false; selectCorner(ci, o); return; }
  if (add && ANCHOR < 0) ANCHOR = selC;
  if ((add || MULTI) && ANCHOR >= 0 && ANCHOR !== ci) { GRP = [Math.min(ANCHOR, ci), Math.max(ANCHOR, ci)]; selectCorner(ci, Object.assign({keep: true}, o)); return; }
  selectCorner(ci, o); ANCHOR = ci;
}
function setMulti(on) {
  MULTI = on; ANCHOR = -1;
  if (!on && GRP) selectCorner(selC, {zoom: !!xRange}); else syncChips();
}
function selectCorner(ci, o = {}) {
  ci = (ci + NC) % NC; selC = ci; if (!o.keep) { GRP = null; ANCHOR = -1; }
  const m = DV.cm[ci];
  if (o.zoom !== false) { const w = selWin(); xRange = [w.win0 * STEP, w.win1 * STEP]; view = {t: 'corner', i: ci}; }
  if (o.cursor !== false) cursorD = m.kc * STEP;
  syncChips();
  for (const id in CH) if (CH[id].onCorner || (CH[id].redraw && CH[id].redraw.includes('onCorner'))) hook(id, 'onCorner');
  if (SH[SHEET] && SH[SHEET].onCorner) SH[SHEET].onCorner();
  rangeApply();
  setCursor(cursorD);
  flush();
}
function setSector(i) { view = {t: 'sec', i}; xRange = SECS[i].r.slice(); rangeApply(); setCursor(clamp(cursorD, xRange[0], xRange[1])); }
function setLap() { view = {t: 'lap'}; xRange = null; rangeApply(); }
const FOC = new Map(((PLAN && PLAN.corners) || []).map(c => [c.n, c]));
const focBadge = ci => FOC.has(C[ci].n) ? (PLAN.is_hint ? ' <span class="focl" title="Hint: your typical clean lap loses clearly more than your normal spread here (only a few sessions of data, not yet a pattern)">hint</span>' : ' <span class="focl" title="Focus corner: your typical clean lap loses clearly more than your normal spread here in at least 2 of your last 3 sessions">focus</span>') : '';
const gearPair = m => { const a = gearAtK(A, m.PA.ka), b = gearAtK(B, m.PB.ka); return a == null && b == null ? '<span class="dim">–</span>' : a === b ? `<span class="dim">both ${ordinal(a)}</span>` : `<b><span class="cy">${ordinal(a)}</span> / <span class="cr">${ordinal(b)}</span></b>`; };
function buildChips() {
  let h = '<button class="cc whole" data-v="lap">Lap</button>';
  SECS.forEach((s, i) => h += `<button class="cc sec" data-v="s${i}">${s.label}</button>`);
  h += '<span class="sep"></span>';
  C.forEach((c, i) => h += `<button class="cc ${FOC.has(c.n) ? 'foc' : ''}" data-v="c${i}" title="${esc(c.label)} · apex ${Math.round(c.apex_m)} m${FOC.has(c.n) ? ' · ' + (PLAN.is_hint ? 'hint' : 'focus') + ' corner' : ''}">${esc(c.label)}</button>`);
  if (NC > 1) h += `<span class="sep"></span><button class="cc" data-v="multi" title="Several corners as one section, for corners that flow together: press this, then click the first and the last corner. Or hold Shift and click a second corner.">Several</button>`;
  $('cchips').innerHTML = h;
}
function syncChips() {
  document.querySelectorAll('#cchips .cc').forEach(b => {
    const v = b.dataset.v; let on = false;
    if (v === 'multi') { b.classList.toggle('on', MULTI); return; }
    if (v === 'lap') on = !xRange; else if (v[0] === 's') on = view.t === 'sec' && view.i === +v.slice(1) && !!xRange; else on = inSel(+v.slice(1)) && (SHEET !== 'driver' ? true : view.t === 'corner' && !!xRange);
    b.classList.toggle('on', on);
    if (v[0] === 'c' && DV) { const l = SAMEPAIR() ? 0 : DV.cm[+v.slice(1)].sloss; b.classList.toggle('cl', l > 0.05 && !on); b.classList.toggle('cg', l < -0.05 && !on);
      if (l > 0.05 && !on) b.dataset.m = '▲'; else if (l < -0.05 && !on) b.dataset.m = '▼'; else delete b.dataset.m;   // slower / faster by shape as well as colour
      const c = C[+v.slice(1)]; b.dataset.name = c.name || ''; b.title = `${cTitle(c)} · apex ${Math.round(c.apex_m)} m${FOC.has(c.n) ? ' · ' + (PLAN.is_hint ? 'hint' : 'focus') + ' corner' : ''}`; }   // the name shows beside the selected chip at wide widths (CSS)
  });
}
$('cchips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v;
  if (v === 'multi') setMulti(!MULTI);
  else if (v === 'lap') setLap(); else if (v[0] === 's') setSector(+v.slice(1)); else clickCorner(+v.slice(1), e);
});
function zoomBy(f) {
  const w = xRange ? xRange[1] - xRange[0] : L, nw = w * f;
  if (nw >= L - 1) { setLap(); return; }
  const lo = clamp(cursorD - (cursorD - (xRange ? xRange[0] : 0)) * f, 0, L - nw);
  view = {t: 'free'}; setRange([lo, lo + Math.max(nw, 40)]);
}

// ---------------------------------------------------------------- header, pickers
const tname = `${M.track}${M.track_config ? ' — ' + M.track_config : ''}`;
if (H2H_URL) { $('navH2H').href = H2H_URL; $('navH2H').hidden = false; }
if (PLAN_URL) { $('navPlan').href = PLAN_URL; $('navPlan').hidden = false; }
$('navOv').href = `../cartrack/${trkSlug}-${slugify(M.car)}.html`;   // cartrack.page_file: same slug rule
$('hTrack').textContent = M.track; $('hTrack').title = tname;
$('hTrackSub').textContent = [M.track_config, shortCar(M.car)].filter(Boolean).join(' · ');
$('hTrackSub').title = [M.track_config, `${(L / 1000).toFixed(3)} km`, M.country, M.car].filter(Boolean).join(' · ');
const setupName = M.setup_name || (typeof M.setup === 'string' ? M.setup : '');
$('hmeta').innerHTML = `<b>${esc(shortCar(M.car))}</b><br>${esc(M.session_type)} · ${esc(dShort(M.date))}`;
$('hmeta').title = `${M.car} · ${M.car_class || ''} · ${M.session_type}\n${M.driver} · ${dShort(M.date, true)}${M.air_c != null ? ` · Air ${M.air_c.toFixed(0)}° / Track ${M.track_c != null ? M.track_c.toFixed(0) : '–'}°` : ''}`;
function tagOf(i) {
  const q = PICKS.find(p => p.i === i); if (q) return q.label;
  const l = INFO[i];
  return l.virtual ? vlabel(i) : l.src === 'norm' ? (isMe(l.driver) ? 'My' : firstName(l.driver) + '\'s') + ' normal lap' : l.src === 'xs' ? 'Other session' : l.src === 'ref' ? 'Reference' : 'Session lap';
}
function refExplain(i) {   // one plain sentence: what the reference lap is
  const l = INFO[i], q = PICKS.find(p => p.i === i), k = q ? q.k : '';
  let t;
  if (l.kind === 'other') t = `Fastest lap of another car in your races (${esc(l.driver)}), recorded live. iRacing only shares speed, gear, rpm and steering of other cars: no pedals, so brake and throttle show "no data" and their brake points are estimated.`;
  else if (l.virtual) t = l.kind === 'ultimate' ? 'Not a real lap: the best piece of every corner by anyone in this car, joined together.' : 'Not a real lap: your best piece of every corner joined together. Expect to find about half of the gap.';
  else if (l.src === 'norm') t = `Not one single lap: what ${isMe(l.driver) ? 'you' : esc(l.driver)} usually ${isMe(l.driver) ? 'do' : 'does'}, the middle value of ${l.nlaps} clean laps (${esc(l.from)}${l.span ? ', ' + l.span : ''}).`;
  else if (k === 'pb') t = 'Your fastest lap in this car on this track.';
  else if (k.startsWith('pb:')) t = `${esc(l.driver)}'s fastest lap in this car on this track.`;
  else if (l.src === 'session') t = `Lap ${esc(l.lap)} of this session${i !== A && !refIdx.length ? ' (no other saved laps on this track yet)' : ''}.`;
  else t = `${esc(l.driver)} · ${esc(l.session_type || '')} ${esc(dShort(l.date))}.`;
  return t + ' Every "slower / faster" on this page is against this lap; change it in the orange box at the top (or press R).';
}
const sessionsOf = d => (TREF.sessions || []).filter(s => s.driver === d).sort((p, q) => String(q.date).localeCompare(String(p.date)));
function segHTML() {   // driver segmented control: All · <driver> · <driver>
  if (DRIVERS.length < 2) return '';
  return `<div class="seg" data-seg>` + [''].concat(DRIVERS).map(d => `<button type="button" data-drv="${esc(d)}" class="${d === DRV ? 'on' : ''}">${d ? esc(d) + (isMe(d) ? ' <span class="me">me</span>' : '') : 'All'}</button>`).join('') + '</div>';
}
function openSessHTML() {   // "Open <driver>'s sessions on this track"
  if (!DRV) return '';
  const ss = sessionsOf(DRV); if (!ss.length) return '';
  return `<h4>Open ${esc(DRV)}'s sessions on this track</h4><div class="sessl">` + ss.map(s => s.slug === D.slug
    ? `<span style="padding:3px 8px;color:var(--dim);font-size:14px">${esc(dShort(s.date))} · ${esc(s.session_type)} · ${esc(shortCar(s.car))} · this page</span>`
    : `<a href="../sessions/${esc(s.slug)}.html">${esc(dShort(s.date))} · ${esc(s.session_type)} · ${esc(shortCar(s.car))}${s.best != null ? ' <span>best ' + fmt(s.best) + '</span>' : ''}</a>`).join('') + '</div>';
}
const segSources = i => ((INFO[i].stitched || {}).segments || []).map(sg => { const c = C.find(q => q.n === sg.n); return `${c ? c.label : 'T' + sg.n} ${sg.driver || INFO[i].driver} · lap ${sg.lap} · ${sg.time.toFixed(3)}`; }).join('\n');
function ddHTML(which) {
  const cur = which === 'A' ? A : B, other = which === 'A' ? B : A;
  const it = i => `<button type="button" class="it ${i === cur ? 'pickd' : ''} ${INFO[i].valid === false ? 'inv' : ''}" data-i="${i}" title="${esc(INFO[i].virtual ? segSources(i) : '')}"><b>${esc(lapName(i))}</b><span class="mut">${INFO[i].valid === false ? 'invalid' : (INFO[i].src === 'session' && M.best ? (INFO[i].time === M.best ? 'best' : '+' + (INFO[i].time - M.best).toFixed(3)) : '')}</span>${INFO[i].src === 'ref' ? `<em>${INFO[i].virtual ? '<span class="vl">virtual lap</span> · ' : ''}${esc(INFO[i].session_type)} · ${esc(dShort(INFO[i].date, true))} · ${esc(INFO[i].car)}${fuelTag(i)}</em>` : ''}</button>`;
  let h = which === 'B' ? (NOREF ? `<div class="mut" style="font-size:14px;line-height:1.4;margin:0 2px 8px"><b style="color:var(--best)">All my laps:</b> your fastest lap of this session (lap ${esc(INFO[FASTEST].lap)}, ${fmt(INFO[FASTEST].time)}) in purple, every other clean lap next to it. Pick any lap below to compare two laps again.</div><button type="button" class="brw" data-noref="0">Back to comparing two laps</button>`
    : `<div class="mut" style="font-size:14px;line-height:1.4;margin:0 2px 8px"><b style="color:var(--ref)">Compared with:</b> ${refExplain(B)}</div><button type="button" class="brw" data-noref="1" title="Your fastest lap of this session against all your other laps: per-lap tables on Technique and Corners, every lap in the traces">All my laps · fastest highlighted</button>`) : '<div class="mut" style="font-size:14px;margin:0 2px 8px">The lap being analysed (blue everywhere).</div>';
  h += normHTML(which) + segHTML();
  const qs = picksNow(other);
  if (qs.length) h += `<h4>Quick picks</h4><div class="qp">${qs.map(q => `<button type="button" data-q="${esc(q.k)}" class="${q.i === cur ? 'on' : ''}" title="${esc(q.tip + ' · ' + lapName(q.i))}">${esc(q.label)}${INFO[q.i].virtual ? ' <span class="dim">(virtual)</span>' : ''}</button>`).join('')}</div>`;
  h += `<button type="button" class="brw" data-browse="${which}">Browse all laps… <kbd>L</kbd></button>`;
  h += openSessHTML();
  if (DRV === '' || DRV === M.driver) h += `<h4>This session <span class="dim" style="text-transform:none;letter-spacing:0">(gap to your best lap)</span></h4>` + LAPS.map((_, i) => it(i)).join('');
  const real = refIdx.filter(i => !INFO[i].virtual && (DRV === '' || INFO[i].driver === DRV)), virt = refIdx.filter(i => INFO[i].virtual && (DRV === '' || (INFO[i].driver === DRV && !INFO[i].ultimate)));
  if (real.length) h += `<h4>Track references (all sessions)</h4>` + real.map(it).join('');
  if (virt.length) h += `<h4>Virtual laps · optimal and ultimate, built from the best corner segments</h4>` + virt.map(it).join('');
  return h;
}
function closeDD() { $('ddA').hidden = true; $('ddB').hidden = true; }
for (const w of ['A', 'B']) {
  $('chip' + w).addEventListener('click', e => { e.stopPropagation(); const dd = $('dd' + w), open = dd.hidden; closeDD(); if (open) { dd.innerHTML = ddHTML(w); dd.hidden = false; } });
  $('dd' + w).addEventListener('click', e => {
    e.stopPropagation();
    const sg = e.target.closest('[data-drv]'); if (sg) { DRV = sg.dataset.drv; $('dd' + w).innerHTML = ddHTML(w); if (typeof lbSync === 'function') lbSync(); return; }
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.browse) { closeDD(); openBrowser(b.dataset.browse); return; }
    if (b.dataset.np || b.dataset.nd) { closeDD(); if (b.dataset.np) pickNormPair(); else pickNormal({[w]: b.dataset.nd}, +b.dataset.no); return; }
    if (b.dataset.noref) { closeDD(); setNoref(b.dataset.noref === '1'); return; }
    pick(w, b.dataset.q ? qpIdx(b.dataset.q) : +b.dataset.i); closeDD();
  });
}
document.addEventListener('click', closeDD);
// optimal / ultimate laps are virtual: where each corner segment comes from
const virtIdx = () => [A, B].filter(i => INFO[i].virtual);
function stitchedHTML(i, who) {
  const st = INFO[i].stitched, sess = {}; (TREF.sessions || []).forEach(s => { sess[s.slug] = s; });
  const multi = new Set((st.segments || []).map(sg => sg.driver)).size > 1;
  let h = `<h4>${who} · ${esc(vlabel(i))} · virtual lap · ${esc(fmt(INFO[i].time))}</h4><table>`;
  h += '<tr><th class="l" style="text-align:left;color:var(--dim)">Corner</th><th style="color:var(--dim)">Time s</th><th style="text-align:left;color:var(--dim)">From</th><th style="color:var(--dim)">Jump</th></tr>';
  (st.segments || []).forEach((sg, j) => {
    const c = C.find(q => q.n === sg.n), s = sess[sg.session_slug], dv = (st.boundary_dv_kmh || [])[j], cur = sg.session_slug === D.slug;
    const href = cur ? `#corner-${sg.n}-lap-${sg.lap}` : `../sessions/${sg.session_slug}.html#corner-${sg.n}-lap-${sg.lap}`;
    h += `<tr><td><b>${esc(c ? c.label : 'T' + sg.n)}</b></td><td style="text-align:right">${sg.time.toFixed(3)}</td><td>${multi || INFO[i].kind === 'ultimate' ? badge(sg.driver || INFO[i].driver) + ' ' : ''}<a href="${href}">${esc(s ? s.session_type : '')} ${esc(dShort(sg.date))} · lap ${sg.lap}</a></td><td style="text-align:right" class="${dv != null && Math.abs(dv) > 3 ? 'cl' : 'mut'}" title="speed jump where the next segment is joined">${dv == null ? '–' : sgn(dv, 1)}</td></tr>`;
  });
  return h + `</table>`;
}
const VNOTE = `<p class="nt">Not a lap anyone drove: the fastest segment of every corner (brake point to next brake point) joined together; its time is the sum of the segments. Segment boundaries are marked on the traces; a large speed jump means the join is not physically smooth, so treat that corner's delta as indicative.</p>`;
// ---- "Start here" + glossary (opens once by itself on the first visit; button in the header afterwards)
const GUIDE_STEPS = [
  ['Which laps count', 'Laps marked <b>slow</b> (more than 5 % off your best) and out laps are left out of averages. If your clean laps are more than about 1 s apart, work on consistency first (<a data-gs="consist">Consistency</a>).'],
  ['Where is the time', '<a data-gs="summary">Summary</a> gives the answer first: your best lap, the two corners costing the most and why, consistency and your goal. On <a data-gs="driver">Driver</a>, the Δ line climbs where you lose time; the corner list ranks the corners. Start against your own best or optimal, then against a faster real lap (a teammate, the fastest in your class).'],
  ['Why in that corner', 'On <a data-gs="corners">Corners</a>, read entry → apex → exit. Fix the earliest cause: a late or too-fast entry also costs the exit.'],
  ['Check the pedals', 'On <a data-gs="braking">Braking</a>: brake trace shape, release into the turn, ABS. Then throttle pick-up after the apex.'],
  ['Make it repeatable', 'Pick ONE corner and ONE change (the <b>Practice plan</b> suggests one). Drive 5 laps, then come back and check the same row. Car, tyres and setup come last.']];
const GLOSS = [
  ['Reference (Ref)', 'The lap you are compared against, orange everywhere. Change it in the orange “Compared with” box at the top, or press R.'],
  ['Δ (delta)', 'Your time minus the reference, in seconds. Positive / red = slower, negative / green = faster.'],
  ['Optimal · session', 'A virtual lap: your best piece of every corner in this session glued together. Faster than anything you drove; an optimistic target (expect to realise about half of the gap).'],
  ['Optimal · all-time', 'The same over all your sessions with this car.'],
  ['Ultimate · all drivers', 'The same over everyone who drove this car here.'],
  ['Clean lap', 'A valid lap within 5 % of your best. Used for averages, spreads and focus corners.'],
  ['Focus corner', 'A corner where your typical clean lap is clearly slower than your own best piece of it, in at least 2 of your last 3 sessions. With less history it is a hint.'],
  ['Segment', 'A corner from its brake point to the next corner\'s brake point, so it includes the straight after it. All segments add up to the lap.'],
  ['Brake point', 'Metres from the start/finish line where you start braking. Later is only better if the apex speed holds.'],
  ['Apex', 'The slowest point of the corner (lowest speed), usually close to the inside.'],
  ['Trail braking', 'Staying partly on the brake while you turn in, then releasing smoothly towards the apex.'],
  ['Coasting', 'Neither pedal pressed. Usually wasted time.'],
  ['Spread', 'How much a number changes from lap to lap. Small = you repeat yourself.'],
  ['g', 'Acceleration in multiples of gravity. Cars like the MX-5 reach about 1.3–1.5 g, GT3 cars 2–3 g, braking and cornering.'],
  ['Friction circle (g-g)', 'Braking, cornering and accelerating share the tyre grip; the plot shows how much of it you use.'],
  ['ABS %', 'Share of braking with ABS working. Some at the start of a hard stop = at the limit.'],
  ['Lock-up / wheelspin', 'A wheel stopping while braking / spinning under power. Lock-ups only matter on cars without ABS.'],
  ['FFB clipping', 'The wheel force hit its maximum, so you lose feel. Above a few %, lower the wheel strength.']];
function guideHTML() {
  return `<button class="gx" type="button" aria-label="Close">×</button><div><h4>Start here: five steps</h4><ol>${GUIDE_STEPS.map(([t, d]) => `<li><b>${t}.</b> ${d}</li>`).join('')}</ol>`
    + (PLAN_URL ? `<p style="margin:10px 0 0"><a href="${PLAN_URL}">Open your practice plan →</a></p>` : '')
    + `<p class="dim" style="margin:10px 0 0">Every panel has a <b>?</b> button that explains how to read it.</p></div><div><h4>Glossary</h4><dl>${GLOSS.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl></div>`;
}
$('navGuide').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); const g = $('guide'); if (g.hidden || g.dataset.k !== 'guide') { g.innerHTML = guideHTML(); g.dataset.k = 'guide'; g.hidden = false; } else g.hidden = true; });
$('guide').addEventListener('click', e => { e.stopPropagation(); if (e.target.closest('.gx')) { $('guide').hidden = true; return; } const a = e.target.closest('[data-gs]'); if (a) { $('guide').hidden = true; openSheet(a.dataset.gs); } });
document.addEventListener('click', () => { const g = $('guide'); if (g && !g.hidden) g.hidden = true; });
$('stbtn').addEventListener('click', e => { e.stopPropagation(); const p = $('stpop'), vs = virtIdx(); if (!vs.length) return; p.innerHTML = vs.map(i => stitchedHTML(i, i === A && i === B ? 'You and Ref' : i === A ? 'You' : 'Ref')).join('') + VNOTE; p.hidden = !p.hidden; });
document.addEventListener('click', e => { if (!e.target.closest('#stpop')) $('stpop').hidden = true; });
// fuel on board at the start of a lap (l); null for virtual laps, opponents and recordings without it
const fuelOf = i => INFO[i] && !INFO[i].virtual && finite(INFO[i].fuel_start) ? INFO[i].fuel_start : null;
const fuelTag = i => fuelOf(i) == null ? '' : ` · fuel ${fuelOf(i).toFixed(0)} l`;
function fuelNote() {   // one sentence: both loads and what the difference is roughly worth (only between two laps in the same car)
  const a = fuelOf(A), b = fuelOf(B); if (SAMEPAIR() || a == null || b == null || !sameCar()) return '';
  const d = a - b, e = (M.stint && M.stint.fuel_effect_s_per_l) || 0.03, who = INFO[B].driver !== INFO[A].driver ? esc(firstName(INFO[B].driver)) : 'reference';
  return `<b>Fuel at the start of the lap:</b> <span class="cy">you ${a.toFixed(1)} l</span>, <span class="cr">${who} ${b.toFixed(1)} l</span>. ` +
    (Math.abs(d) < 1 ? 'About the same load.' : `You carried ${Math.abs(d).toFixed(0)} l ${d > 0 ? 'more' : 'less'}: worth roughly ${(Math.abs(d) * e).toFixed(1)} s per lap ${d > 0 ? 'against you' : 'in your favor'} <span class="dim">(rule of thumb, ${e} s per liter)</span>.`);
}
function chipSub(i) {
  const l = INFO[i];
  if (l.virtual) return l.kind === 'ultimate' ? 'virtual · best segments of all drivers' : l.kind === 'session' ? `virtual · session ${esc(dShort(l.date))}` : 'virtual · all sessions';
  if (l.src === 'norm') return `${l.nlaps} clean laps · ${esc(l.from)}`;
  return `${esc(l.session_type)} ${esc(dShort(l.date))}${fuelTag(i)}`;
}
function syncHeader() {
  const a = INFO[A], b = INFO[B], g = a.time - b.time, diff = !NOREF && a.car !== b.car;
  $('cYw').textContent = D.me && a.driver && !isMe(a.driver) && a.driver !== 'All drivers' ? a.driver.toUpperCase() : 'YOU';   // a teammate's session: his name, not "you"
  $('cY').textContent = `${lapShort(A)} · ${fmt(a.time)}`; $('cYd').innerHTML = badge(a.driver); $('cYs').innerHTML = chipSub(A);
  $('cRl').textContent = 'COMPARED WITH · ' + tagOf(B); $('cRd').innerHTML = badge(b.driver);
  $('cR').textContent = `${lapShort(B)} · ${fmt(b.time)}`;
  $('cRs').innerHTML = chipSub(B) + (diff ? ' <span class="car">⚠ other car</span>' : '');
  if (NOREF) { $('cRl').textContent = 'ALL MY LAPS · FASTEST'; $('cRd').innerHTML = ''; $('cR').textContent = `Lap ${INFO[FASTEST].lap} · ${fmt(INFO[FASTEST].time)}`; $('cRs').innerHTML = `vs ${OTHERS.length} other clean lap${OTHERS.length === 1 ? '' : 's'}`; }
  document.body.classList.toggle('nosame', SAMEPAIR());
  if (SAMEPAIR() && typeof MAPMODE !== 'undefined' && MAPMODE === 'delta') { MAPMODE = 'speed'; const pl = $('pl-map'); if (pl) pl.querySelectorAll('[data-mm]').forEach(x => x.classList.toggle('on', x.dataset.mm === 'speed')); }
  const dt = $('dT'); dt.textContent = SAMEPAIR() ? '–' : Math.abs(g) < 0.0005 ? '0.000 s' : sgn(g) + ' s'; $('dTl').textContent = SAMEPAIR() ? 'all my laps: no reference' : Math.abs(g) < 0.0005 ? 'same as the reference' : g > 0 ? 'you are slower than the reference' : 'you are faster than the reference'; dt.style.color = b.virtual || SAMEPAIR() ? 'var(--fg)' : g > 0.0005 ? 'var(--loss)' : g < -0.0005 ? 'var(--gain)' : 'var(--fg)';   // vs a virtual optimal you are always slower by construction: no alarm colour
  dt.parentElement.title = 'Your lap time minus the reference lap time: + = you are slower'; dt.title = b.virtual ? 'Gap to a virtual lap built from best corners: an optimistic target, usually about half of it is realistic' : '';
  const w = $('carwarn'); w.hidden = !diff && !REF_NOTE; w.textContent = diff ? `different car: steering/gears not comparable (${shortCar(a.car)} vs ${shortCar(b.car)})` : REF_NOTE;
  $('chipA').title = ($('cYw').textContent === 'YOU' ? 'You: ' : a.driver + ': ') + lapName(A) + (a.virtual ? '\n' + segSources(A) : '') + '\n(click to change)';
  $('chipB').title = 'Reference: ' + lapName(B) + (b.virtual ? '\n' + segSources(B) : '') + '\n(click to change · R cycles the quick picks)';
  const sb = $('stbtn'); if (sb) { const v = a.virtual || b.virtual; sb.hidden = !v; if (v) sb.title = 'Where the segments of this virtual lap come from'; if (!v) $('stpop').hidden = true; const sl = $('stleg'); if (sl) sl.hidden = !v; }
}
// You or Ref changed: recompute the comparison and tell every chart and sheet
function refreshPair(draw = true) {
  recomputePair();
  syncHeader(); if (SH.driver.syncAside) SH.driver.syncAside();
  for (const id in CH) { CH[id].dirty = true; if (CH[id].pairReset) CH[id].pairReset(); }
  buildChips(); syncChips();
  for (const s of SHEET_ORDER) if (SH[s].onPair) SH[s].onPair();
  if (draw) flush();
}
function pick(which, i) {
  REF_NOTE = '';
  if (i == null || i < 0) return;
  if (which === 'A') { A = i; if (NOREF) B = FASTEST; } else { B = i; if (NOREF) applyNoref(false); }
  if (MOM && MOM.i !== A) MOM = null;
  refreshPair();
  if (typeof chPairLoad === 'function') chPairLoad();
  if (typeof lbSync === 'function') lbSync();
}
function applyNoref(on) {   // state + colours only; setNoref also redraws
  NOREF = on; CB = on ? GUIDE : REFC;
  try { localStorage.setItem('ibt-noref', on ? '1' : '0'); } catch (e) {}
  document.body.classList.toggle('noref', on);
}
// 'All my laps': one row per lap for one corner, your fastest lap highlighted, 'typical' = median of the other clean laps.
// cols: [{h, tip, f: lap index -> number|null, dp, u}]. Click a row = make that lap You.
function lapsTableHTML(ci, cols) {
  const laps = LAPS.map((_, i) => i).filter(i => LAPS[i].valid).sort((p, q) => LAPS[p].lap - LAPS[q].lap);
  const fv = (c, v) => finite(v) ? (c.dp == null ? '' + v : v.toFixed(c.dp)) : '–';
  let h = '<table class="tbl lapt"><thead><tr><th class="l">Lap</th><th>Lap time</th>' + cols.map(c => `<th${c.tip ? ` title="${esc(c.tip)}"` : ''}>${esc(c.h)}</th>`).join('') + '</tr></thead><tbody>';
  for (const i of laps) {
    const cls = [i === FASTEST ? 'fst' : '', i === A ? 'you' : '', isClean(LAPS[i]) ? '' : 'nc'].join(' ');
    h += `<tr data-pa="${i}" class="${cls}" title="Click: show this lap as You"><td class="l"><b>${esc(LAPS[i].lap)}</b>${i === FASTEST ? ' <span class="fstt">fastest</span>' : isClean(LAPS[i]) ? '' : ' <span class="dim">slow</span>'}</td><td>${fmt(LAPS[i].time)}</td>` + cols.map(c => `<td>${fv(c, c.f(i))}</td>`).join('') + '</tr>';
  }
  if (OTHERS.length >= 2) h += `<tr class="typ"><td class="l" title="Median of your other clean laps">typical</td><td>${fmt(median(OTHERS.map(i => LAPS[i].time)))}</td>` + cols.map(c => `<td>${fv(c, median(OTHERS.map(c.f).filter(finite)))}</td>`).join('') + '</tr>';
  return h + '</tbody></table>';
}
document.addEventListener('click', e => { const r = e.target.closest('[data-pa]'); if (r) { e.stopPropagation(); pick('A', +r.dataset.pa); } });
function setNoref(on) {
  REF_NOTE = '';
  applyNoref(on);
  if (on) B = FASTEST;
  refreshPair();
  if (typeof chPairLoad === 'function') chPairLoad();
  if (typeof lbSync === 'function') lbSync();
}
function cycleRef() {
  const list = [...new Set(picksNow(A).map(q => q.i))];
  if (!list.length) return;
  const p = list.indexOf(B); pick('B', list[(p + 1) % list.length]);
}

// ---------------------------------------------------------------- worksheets, tabs, keys
function buildShell() {
  const st = $('stage');
  st.innerHTML = SHEET_ORDER.map(id => `<section class="sheet" id="sh-${id}" aria-label="${esc(SH[id].name)}"></section>`).join('') +
    `<div class="rail" id="rail"><div class="rs" id="rs-map"><h3>Track map</h3><div class="cw" id="rmapw"><div class="gd" id="rmap"></div></div></div>
    <div class="rs" id="rs-delta"><h3>Δ time · you vs ref</h3><div class="cw" id="rdeltaw"><div class="gd" id="rdelta"></div><div class="cur"></div></div></div>
    <div class="rs" id="rs-val"><h3 id="rvh">At cursor</h3><div class="vals"><table id="rvt"></table></div></div></div>`;
  const tab = id => `<button class="tab ${BASIC.includes(id) ? '' : 'adv'}" data-s="${id}" type="button">${esc(SH[id].name)}<kbd>${SKEY(id)}</kbd></button>`, adv = SHEET_ORDER.filter(id => !BASIC.includes(id));
  $('tabs').innerHTML = SHEET_ORDER.filter(id => BASIC.includes(id)).map(tab).join('') + adv.map(tab).join('') +
    (adv.length ? `<button class="tab more" id="tabMore" type="button" title="Show or hide the detail sheets (keys 1–9 and 0 always work)"></button>` : '');
  let all = false; try { all = localStorage.getItem('ibt-more-tabs') === '1'; } catch (e) {}
  setMoreTabs(all, adv.length);
}
function setMoreTabs(on, n) {
  const t = $('tabs'), b = $('tabMore'); t.classList.toggle('all', on); if (b) b.textContent = on ? 'Fewer ◂' : `More sheets (${n != null ? n : t.querySelectorAll('.tab.adv').length}) ▸`;
  try { localStorage.setItem('ibt-more-tabs', on ? '1' : '0'); } catch (e) {}
}
// ---------------------------------------------------------------- Essentials / details, words, legend
// Every main sheet opens with its essential panels only (fewer columns, fewer rows). "Show details" (per sheet, remembered, key D) adds the
// other panels and every element marked class "dx". ESS lists the panels that stay; the layouts of the two modes are in the CSS (#sh-x:not(.det)).
const ESS = {summary: ['stiles', 'slap'], driver: ['dside', 'traces', 'corn'], corners: ['clist', 'cmap', 'cmet'], braking: ['bclist', 'btr', 'bmap'],
  technique: ['tqadv'], consist: ['klaps', 'ktr', 'kstd'], car: ['cside', 'tyres', 'chas']};
let DET = {}; try { DET = JSON.parse(localStorage.getItem('ibt-details-v1') || '{}') || {}; } catch (e) { DET = {}; }
const detOn = id => !ESS[id] || !!DET[id];
function tagEss(id, el) { if (ESS[id]) el.querySelectorAll(':scope>.panel').forEach(p => { if (!ESS[id].includes(p.dataset.p)) p.classList.add('sx'); }); }
function syncDetails(id) {
  const el = $('sh-' + id), b = $('detBtn'), has = !!ESS[id], on = detOn(id);
  if (el) el.classList.toggle('det', on);
  if (b) { b.hidden = !has; b.textContent = on ? 'Essentials only' : 'Show details'; b.title = on ? 'Hide the secondary panels and the extra numbers on this sheet (key D)' : 'Show every panel and every number on this sheet (key D)'; }
  renderWords(id);
}
function toggleDetails(id) {
  if (!ESS[id]) return;
  DET[id] = !detOn(id); try { localStorage.setItem('ibt-details-v1', JSON.stringify(DET)); } catch (e) {}
  if (!detOn(id) && FOCUS[id] && !ESS[id].includes(FOCUS[id])) applyFocus(id, null);
  syncDetails(id); dirty(c => c.sheet === id); requestAnimationFrame(() => { observeAll(); flush(); afterResize(); updateValues(); setTimeout(() => { flush(); afterResize(); }, 80); });
}
document.addEventListener('click', e => { if (e.target.closest('#detBtn')) toggleDetails(SHEET); });
document.addEventListener('keydown', e => {
  if ((typeof LB !== 'undefined' && LB.open) || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (e.key === 'd' || e.key === 'D') toggleDetails(SHEET);
});
// "Words on this page": only the terms the open sheet uses, one plain sentence each, always visible under the sheet
const WORDS = {
  'Reference': 'the lap you compare with, shown in orange. Change it in the box at the top.',
  'Delta': 'your lap time minus the reference time. A plus sign means you are slower.',
  'Brake point': 'where you start braking, in metres from the start/finish line.',
  'Apex': 'the slowest point of a corner, usually close to the inside edge.',
  'Entry, exit, straight after': 'the corner split in three: brake point to apex, apex to full throttle, and the straight that follows.',
  'Corner (segment)': 'one corner measured from its brake point to the next corner\'s brake point, so it includes the straight after it.',
  'Clean lap': 'a valid lap within 5 % of your best time, without a pit stop or crash. Averages use clean laps only.',
  'Optimal · session, all-time': 'a made-up lap that joins your best piece of every corner, from this session only (session) or from all your sessions with this car (all-time). You never drove it.',
  'Optimal lap': 'a made-up lap that joins your best piece of every corner. You never drove it; expect to reach about half of the gap.',
  'Focus corner': 'a corner where you lose time again and again over your recent sessions.',
  'Pattern': 'something that shows up over several sessions, not only on one lap.',
  'Spread': 'how much a number changes from lap to lap. Small means you repeat yourself.',
  'Goal': 'one corner with a brake point, speed or throttle target that you try to hit lap after lap.',
  'Trail braking': 'keeping a little brake on while you turn in, then easing off towards the apex.',
  'Coasting': 'neither brake nor throttle pressed.',
  'Throttle pick-up': 'how long it takes from the first throttle after the apex to full throttle.',
  'Input quality': 'how calm and tidy your steering and pedals are in a corner.',
  'ABS': 'the anti-lock brakes pulsing when a wheel is about to lock.',
  'Upshift': 'changing up a gear. "7 early, 0 late" means 7 shifts well below the best rpm for that gear and none well above it.',
  'Limiter': 'the engine\'s rev limit, where it cannot rev any higher.',
  'g': 'a force in multiples of gravity; 1 g feels like your own weight.',
  'Friction circle': 'braking, cornering and accelerating share the tyres\' grip; the plot shows how much of it you use.',
  'Stint': 'a run between two pit stops.',
  'FFB clipping': 'the wheel force reached its maximum, so small details are lost.'};
const SHEET_WORDS = {   // [terms always shown, extra terms with "Show details"]
  summary: [['Reference', 'Apex', 'Brake point', 'Clean lap', 'Spread', 'Goal'], ['Entry, exit, straight after', 'Pattern', 'Optimal lap', 'Focus corner']],
  driver: [['Reference', 'Delta', 'Corner (segment)', 'Brake point', 'Clean lap'], ['Optimal · session, all-time', 'Upshift', 'Apex', 'Focus corner']],
  corners: [['Brake point', 'Apex', 'Reference'], ['Corner (segment)', 'Entry, exit, straight after', 'Goal', 'Focus corner', 'Input quality', 'Trail braking', 'Throttle pick-up', 'Coasting']],
  braking: [['Brake point', 'Apex', 'Reference'], ['Trail braking', 'ABS', 'Input quality', 'Throttle pick-up']],
  technique: [['Brake point', 'Apex', 'Reference'], ['Trail braking', 'Coasting', 'Upshift', 'Limiter', 'Throttle pick-up', 'ABS']],
  consist: [['Spread', 'Clean lap', 'Corner (segment)'], ['Delta', 'Friction circle', 'g', 'Coasting']],
  car: [['Reference', 'g'], ['Upshift', 'Limiter', 'FFB clipping']],
  setup: [['Reference'], []], channels: [['g'], []], stint: [['Stint', 'Clean lap'], []], race: [['Stint'], []]};
function renderWords(id) {
  const el = $('words'); if (!el) return;
  const sw = SHEET_WORDS[id] || [[], []], list = sw[0].concat(detOn(id) ? sw[1] : []);
  el.innerHTML = '<div class="wleg">' + LEGEND + '</div>' + (list.length ? '<b class="wh">Words on this page</b>' + list.map(t => `<span><b>${esc(t)}</b> ${esc(WORDS[t])}</span>`).join('') : '');
}
const LEGEND = '<span class="lgd"><i style="background:var(--you)"></i>You</span><span class="lgd"><i style="background:var(--ref)"></i>Reference</span><span class="lgd"><i style="background:var(--best)"></i>Your best</span><span class="lgd"><i style="background:var(--gain)"></i>Faster ▼</span><span class="lgd"><i style="background:var(--loss)"></i>Slower ▲</span>';
function openSheet(id) {
  if (!SH[id]) return;
  closeDD(); SHEET = id; document.body.dataset.sheet = id;
  const s = SH[id], el = $('sh-' + id);
  if (!s.built) { el.innerHTML = s.html(); s.built = true; tagEss(id, el); observeAll(); if (s.init) s.init(); }
  document.querySelectorAll('.sheet').forEach(x => x.classList.toggle('on', x === el));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.s === id));
  syncDetails(id);
  applyFocus(id, ESS[id] && !detOn(id) && !ESS[id].includes(FOCUS[id]) ? null : FOCUS[id] || null, false);
  syncChips();
  if (s.onOpen) s.onOpen();
  requestAnimationFrame(() => { flush(); afterResize(); updateValues(); });
}
$('tabs').addEventListener('click', e => { if (e.target.closest('#tabMore')) { setMoreTabs(!$('tabs').classList.contains('all')); return; } const b = e.target.closest('.tab'); if (b) openSheet(b.dataset.s); });
document.addEventListener('keydown', e => {
  if (typeof LB !== 'undefined' && LB.open) return;
  const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'Escape') { if (!$('ddA').hidden || !$('ddB').hidden) closeDD(); else if (FOCUS[SHEET]) applyFocus(SHEET, null); return; }
  if (/^[0-9]$/.test(k)) { const id = SHEET_ORDER.find(s => SKEY(s) === +k); if (id) openSheet(id); return; }
  const step = e.shiftKey ? 10 * STEP : STEP;
  if (k === 'ArrowRight') { setCursor(cursorD + step); e.preventDefault(); }
  else if (k === 'ArrowLeft') { setCursor(cursorD - step); e.preventDefault(); }
  else if (k === ']') zoomBy(1 / 1.5);
  else if (k === '[') zoomBy(1.5);
  else if (k === 'c' || k === 'C') { if (NC) selectCorner(selC + (e.shiftKey ? -1 : 1)); }
  else if (k === 'r' || k === 'R') cycleRef();
  else if (k === 'f' || k === 'F') { const s = SHEET, p = FOCUS[s] ? FOCUS[s] : hoverPanel; if (p) toggleFocus(s, p); }
  else if (k === 'g' || k === 'G') { if (HAS_IDEAL) { SHOWGEO = !SHOWGEO; dirty(c => c.geo); flush(); } }
});
let SHOWGEO = false;
$('status').innerHTML = LEGEND + `<span><kbd>D</kbd>details</span><span><kbd>←</kbd><kbd>→</kbd>cursor <kbd>Shift</kbd>10×</span><span><kbd>[</kbd><kbd>]</kbd>zoom</span><span><kbd>C</kbd>/<kbd>Shift C</kbd>corner</span><span><kbd>R</kbd>reference</span><span><kbd>L</kbd>browse laps</span><span><kbd>F</kbd>focus panel <kbd>Esc</kbd>back</span><span><kbd>1</kbd>–<kbd>9</kbd> <kbd>0</kbd>sheets</span><span><kbd>G</kbd>geometric line</span><span class="r">Pit Notes · ${esc(M.track)} · ${NS} laps · ${REFS.length} reference lap${REFS.length === 1 ? '' : 's'}</span>`;
