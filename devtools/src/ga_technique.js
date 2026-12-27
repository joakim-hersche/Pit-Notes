
// ================================================================ technique worksheet
// Per corner and lap (series.tq from analysis.technique, on the same key points as every other sheet): brake point,
// trail braking, release, coasting, gears, apex, throttle. You vs Ref turned into plain advice; the gear history and
// the measured upshift optimum come from refs/tech-<track>.js (window.TRACK_TECH, rewritten on every build).
BASIC.push('technique');   // a basic sheet: tab always shown
// assembled after the other sheets so keys 1-9 / 0 keep their sheets; this one opens with T
document.addEventListener('keydown', e => {
  if ((typeof LB !== 'undefined' && LB.open) || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (e.key === 't' || e.key === 'T') openSheet('technique');
});
setTimeout(() => { const k = document.querySelector('.tab[data-s="technique"] kbd'); if (k) k.textContent = 'T'; });
const TECH = window.TRACK_TECH || {};
const tqOf = (i, ci) => {
  const tq = S[i] && S[i].tq;
  if (tq && tq.length === NC) return tq[ci] || null;
  if (INFO[i] && INFO[i].virtual) { const j = stitchSrc(i, C[ci].n); if (j >= 0 && j !== i) return tqOf(j, ci); }   // optimal lap: the real lap this corner was cut from
  return null;
};
const HASTQ = S.some(s => s.tq && s.tq.length);
// metric: key, label, unit, decimals, words for (you - ref) > 0 / < 0, "same" below eps
const TQ_DEF = [
  {k: 'brake_m', lbl: 'Brake point (m from the start line)', u: 'm', dp: 0, w: ['you brake later', 'you brake earlier'], eps: 3},
  {k: 'entry_kmh', lbl: 'Speed at the brake point', u: 'km/h', dp: 0, w: ['faster', 'slower'], eps: 1.5},
  {k: 'peak_brk', lbl: 'Peak brake', u: '%', dp: 0, w: ['more', 'less'], eps: 4},
  {k: 'abs_pct', lbl: 'ABS active, share of braking', u: '%', dp: 0, w: ['more', 'less'], eps: 8},
  {k: 'brk_turnin', lbl: 'Brake at turn-in', u: '%', dp: 0, w: ['more', 'less'], eps: 8, tip: 'Brake pressure when the steering first passes 30 % of its maximum in this corner'},
  {k: 'trail_s', lbl: 'Trail braking (brake while steering)', u: 's', dp: 2, w: ['longer', 'shorter'], eps: 0.1},
  {k: 'release_m', lbl: 'Off the brake before the apex', u: 'm', dp: 0, w: ['sooner', 'later'], eps: 5, tip: 'Distance from the last brake input (over 2 %) to the apex: small = trail braking to the apex'},
  {k: 'coast_s', lbl: 'Coasting (no brake, throttle under 5 %)', u: 's', dp: 2, w: ['more', 'less'], eps: 0.1, tip: 'Between letting go of the brake and throttle over 20 %'},
  {k: 'down_m', lbl: 'Last downshift before the apex', u: 'm', dp: 0, w: ['sooner', 'later'], eps: 8},
  {k: 'apex_m', lbl: 'Apex (slowest point)', u: 'm', dp: 0, w: ['later', 'earlier'], eps: 4},
  {k: 'min_kmh', lbl: 'Minimum speed', u: 'km/h', dp: 1, w: ['faster', 'slower'], eps: 0.8},
  {k: 'gear', lbl: 'Gear at the apex', u: '', dp: 0, w: ['higher', 'lower'], eps: 0.5},
  {k: 'rpm', lbl: 'RPM at the apex', u: 'rpm', dp: 0, w: ['higher', 'lower'], eps: 150},
  {k: 'thr_apex', lbl: 'Throttle at the apex', u: '%', dp: 0, w: ['more', 'less'], eps: 8},
  {k: 'thr20_m', lbl: 'Apex to throttle over 20 %', u: 'm', dp: 0, w: ['later', 'sooner'], eps: 5},
  {k: 'full_m', lbl: 'Apex to full throttle', u: 'm', dp: 0, w: ['later', 'sooner'], eps: 6},
  {k: 'steer_apex', lbl: 'Steering at the apex', u: '°', dp: 0, w: ['more', 'less'], eps: 8, tip: 'Logged in-car steering angle; not comparable across a wheel-range change'},
];
const tqVal = (q, x) => x == null ? '–' : q.k === 'gear' ? '' + x : x.toFixed(q.dp) + (q.u ? (q.u === '°' ? '°' : ' ' + q.u) : '');
function tqDiff(q, a, b) {
  if (a == null || b == null) return '<span class="dim">–</span>';
  const d = a - b; if (Math.abs(d) < q.eps) return '<span class="dim">same</span>';
  if (q.k === 'gear') return `${d > 0 ? 'higher' : 'lower'} gear`;
  return `${Math.abs(d).toFixed(q.dp)}${q.u === '°' ? '°' : ' ' + q.u} ${q.w[d > 0 ? 0 : 1]}`;
}
// ---------------------------------------------------------------- advice: differences that matter, as short sentences
// each rule returns {s: weight for sorting, t: html}; thresholds are deliberately coarse (lap-to-lap noise is large)
const sameCar = () => INFO[A].car === INFO[B].car;
function tqAdvice(ci) {
  const a = tqOf(A, ci), b = tqOf(B, ci), out = [];
  if (!a) return out;
  const has = k => a[k] != null && b && b[k] != null;
  const hasB = () => has('brake_m') && has('peak_brk') && a.peak_brk >= 10 && b.peak_brk >= 10;   // a brake point under 10 % pedal is a lift: nothing to compare
  const hist = gearHistory(ci), histOk = !!(hist && hist.best && hist.best.gear === a.gear);   // your history already backs your gear
  const alone = !b && DV.cm[ci].sloss >= 0.05;   // no ref data (e.g. an optimal lap cut from unloaded laps): absolute tips only where time is lost
  if (a.brk_turnin != null && a.brk_turnin >= 80 && (has('brk_turnin') ? b.brk_turnin <= a.brk_turnin - 25 : alone))
    out.push({s: a.brk_turnin - (b && b.brk_turnin != null ? b.brk_turnin : 50), t: `Still <b>${a.brk_turnin} % brake at turn-in</b>${has('brk_turnin') ? ` (ref ${b.brk_turnin} %)` : ''}: release earlier, ease off as you start to turn.`});
  if (has('abs_pct') && a.abs_pct >= 50 && a.abs_pct >= b.abs_pct + 20)
    out.push({s: (a.abs_pct - b.abs_pct) * 0.6, t: `ABS on for <b>${a.abs_pct} % of the braking</b> (ref ${b.abs_pct} %): a little less pedal at the peak.`});
  if (has('release_m') && a.release_m >= 25 && a.release_m - b.release_m >= 20)
    out.push({s: a.release_m - b.release_m, t: `Off the brake <b>${a.release_m} m before the apex</b> (ref ${b.release_m} m): keep a little brake on while you turn in, easing off towards the apex.`});
  if (a.coast_s != null && a.coast_s >= 0.5 && (has('coast_s') ? a.coast_s - b.coast_s >= 0.3 : alone))
    out.push({s: (a.coast_s - (b && b.coast_s != null ? b.coast_s : 0)) * 60, t: `<b>Coasting ${a.coast_s.toFixed(1)} s</b> between brake and throttle${has('coast_s') ? ` (ref ${b.coast_s.toFixed(1)} s)` : ''}: brake later or pick up the throttle sooner.`});
  if (hasB() && b.brake_m - a.brake_m >= 15)
    out.push({s: (b.brake_m - a.brake_m) * 0.8, t: `Braking <b>${b.brake_m - a.brake_m} m earlier</b> than the ref: try a later brake point.`});
  if (hasB() && a.brake_m - b.brake_m >= 6 && has('min_kmh') && a.min_kmh < b.min_kmh - 2)
    out.push({s: (a.brake_m - b.brake_m), t: `Braking <b>${a.brake_m - b.brake_m} m later</b> but ${(b.min_kmh - a.min_kmh).toFixed(0)} km/h slower at the apex: the late brake costs the corner.`});
  if (has('gear') && a.gear !== b.gear && sameCar() && !histOk && has('full_m') && a.full_m - b.full_m >= 15)
    out.push({s: a.full_m - b.full_m, t: `<b>${ordinal(b.gear)} at the apex</b> (ref) gives full throttle ${a.full_m - b.full_m} m sooner here (${b.full_m} m vs your ${a.full_m} m after the apex in ${ordinal(a.gear)}).`});
  else if (has('full_m') && a.full_m - b.full_m >= 20)
    out.push({s: (a.full_m - b.full_m) * 0.7, t: `Full throttle <b>${a.full_m - b.full_m} m later</b> after the apex than the ref (${a.full_m} m vs ${b.full_m} m).`});
  if (has('gear') && a.gear !== b.gear && sameCar() && !histOk && DV.cm[ci].sloss >= 0.05 && !(has('full_m') && a.full_m - b.full_m >= 15))
    out.push({s: DV.cm[ci].sloss * 150, t: `The ref took <b>${ordinal(b.gear)} at the apex</b> (you ${ordinal(a.gear)}) and was ${DV.cm[ci].sloss.toFixed(2)} s faster through this corner: try ${ordinal(b.gear)}.`});
  const h = hist;
  if (h && h.best && a.gear != null && h.best.gear !== a.gear) {
    const g1 = h.gears.find(g => g.gear === h.best.gear), g0 = h.gears.find(g => g.gear === a.gear);
    out.push({s: h.best.gain_s * 150, t: `Your history: <b>${ordinal(h.best.gear)} at the apex is ${h.best.gain_s.toFixed(2)} s faster</b> here than ${ordinal(h.best.vs)}${g1 && g0 && g1.full_m != null && g0.full_m != null ? ` (full throttle ${g1.full_m} m vs ${g0.full_m} m after the apex)` : ''}.`});
  }
  return out.sort((p, q) => q.s - p.s);
}
const ordinal = g => g == null ? '–' : g + (g === 1 ? 'st' : g === 2 ? 'nd' : g === 3 ? 'rd' : 'th');
function gearHistory(ci) {
  const g = TECH.gear && TECH.gear[`${INFO[A].car}|${INFO[A].driver}`];
  return g && g.length === NC ? g[ci] : null;
}
// ---------------------------------------------------------------- upshift optimum
function upshiftOpt() {
  const u = (TECH.upshift && TECH.upshift[INFO[A].car]) || (INFO[A].car === M.car ? M.upshift : null);
  return u && u.gears && Object.keys(u.gears).length ? u : null;
}
function sessionUpshifts() {   // this session's clean laps: upshifts per gear (rpm list, early / late)
  const per = {};
  LAPS.forEach((l, i) => { if (!isClean(l)) return; for (const q of (S[i].shifts || [])) { if (!(q.to > q.from)) continue; const e = per[q.from] || (per[q.from] = {rpm: [], early: 0, late: 0}); e.rpm.push(q.rpm); const c = shiftClass(q); if (c) e[c]++; } });
  return per;
}
function shiftHTML() {
  const u = upshiftOpt(), per = sessionUpshifts(), gears = [...new Set([...Object.keys(u ? u.gears : {}), ...Object.keys(per)])].map(Number).sort((x, y) => x - y);
  if (!gears.length) return '<div class="hint">No upshifts on clean laps.</div>';
  let h = `<h3 class="sm tqh">Upshifts · best rpm measured from your full-throttle data</h3><table class="tbl"><thead><tr><th class="l">Gear</th><th>Best upshift</th><th>At</th><th>You, median</th><th>Early</th><th>Late</th></tr></thead><tbody>`;
  for (const g of gears) {
    const o = u && u.gears[g], e = per[g];
    h += `<tr><td class="l">${g} → ${g + 1}</td><td>${o ? (o.kind === 'limiter' ? `limiter (${o.rpm} rpm)` : o.rpm + ' rpm') + (o.lo && o.hi && o.hi > o.lo ? `<div class="dim">no real loss ${o.lo}–${o.hi} rpm</div>` : '') : '<span class="dim">shift light ' + (M.shift_rpm ? Math.round(M.shift_rpm) + ' rpm' : 'n/a') + '</span>'}</td><td>${o ? o.kmh + ' km/h' : '–'}</td><td>${e ? Math.round(median(e.rpm)) + ' rpm' : '–'}</td><td class="${e && e.early ? 'w' : ''}">${e ? e.early : '–'}</td><td class="${e && e.late ? 'w' : ''}">${e ? e.late : '–'}</td></tr>`;
  }
  h += '</tbody></table>';
  const n = u ? u.sessions : 0;
  h += `<div class="hint">${u ? `From ${n} session${n === 1 ? '' : 's'} of this car: shift where the next gear pulls harder at the same speed. "Limiter" means the lower gear still pulls harder at the top, so hold it to the limiter. ` : 'Not enough full-throttle data yet: early / late use the shift light. '}No real loss: both gears pull within 0.02 g of each other there. Early: at 90 % throttle or more, over 300 rpm below that band. Late: over 300 rpm above it.</div>`;
  return h;
}
// ---------------------------------------------------------------- panels
function tqAdvHTML() {
  if (NOREF) return fvtAdvHTML();
  if (!HASTQ) return '<div class="hint">No technique data in this file (rebuild the workbook).</div>';
  let h = C.some((_, ci) => tqOf(B, ci)) ? '' : (noPedals(B) ? '<div class="hint" style="padding:4px 0 8px">The reference is an opponent lap recorded live: speed, gear and steering only, no pedals, so there is no technique data for it. Pick one of your own laps in the orange box at the top for the full comparison; until then only corners where you lose time get tips.</div>' : '<div class="hint" style="padding:4px 0 8px">The reference is a made-up lap glued together from your best pieces, so it has no technique data. Pick a real lap in the orange box at the top for the full comparison; until then only corners where you lose time get tips.</div>'), quiet = [];
  const first = workOn().ci, order = (first >= 0 ? [first] : []).concat(RANK.filter(ci => ci !== first));   // the corner the Summary names comes first, then biggest loss first
  for (const ci of order) {
    const adv = tqAdvice(ci), m = DV.cm[ci], st = m.sloss > 0.02 ? cornerStory(ci) : null, ad = ci === first || st ? adviceFor(ci) : null;
    if (!adv.length && !st && !ad) { quiet.push(ci); continue; }
    const tips = adv.filter(x => !(ad && ad.cause && ad.cause.tip === x)).slice(0, st || ad ? 2 : 3);
    h += `<div class="tqc ${ci === selC ? 'on' : ''}" data-c="${ci}"><div class="tqt"><b>${esc(cLab(ci))}</b>${C[ci].name ? ` <span class="mut">${esc(C[ci].name)}</span>` : ''}${ci === first ? '<span class="stt">start here</span>' : ''}${focBadge(ci)}<span class="${m.sloss > 0.02 ? 'cl' : m.sloss < -0.02 ? 'cg' : 'dim'}">${vsRef(m.sloss, 2)}</span></div>`
      + (st ? `<div class="tqw">${st.where}.</div>` : '') + (ad ? (ad.do ? `<div class="tqd"><b>Change:</b> ${ad.do}.</div>` : `<div class="tqd">${ad.head}</div>`) + ad.evBlock : '')   // a plan corner has the plan's headline, not a lap-pair "do"
      + (tips.length ? `<ul class="dx">${tips.map(x => `<li>${x.t}</li>`).join('')}</ul>` : '') + '</div>';
  }
  if (quiet.length) h += `<div class="hint dx" style="padding:8px 0">No time lost and no technique difference: ${quiet.map(ci => `<a data-c="${ci}">${esc(C[ci].label)}</a>`).join(', ')}.</div>`;
  return h || '<div class="hint">No clear technique difference to the reference in any corner.</div>';
}
// 'All my laps': what your fastest lap did differently from your typical clean lap (median of the others), per corner
const typTq = (ci, k) => median(OTHERS.map(i => (tqOf(i, ci) || {})[k]).filter(finite));
function fvtDiffs(ci) {
  const f = tqOf(FASTEST, ci); if (!f || OTHERS.length < 2) return [];
  const out = [];
  for (const q of TQ_DEF) {
    if (q.k === 'apex_m' || q.k === 'rpm' || q.k === 'steer_apex') continue;
    const x = f[q.k], y = typTq(ci, q.k); if (!finite(x) || !finite(y) || Math.abs(x - y) < q.eps * 1.5) continue;
    out.push({s: Math.abs(x - y) / q.eps, t: `${esc(q.lbl.replace(/ \(.*\)/, '').toLowerCase())} <b>${tqDiff(q, x, y)}</b> (${tqVal(q, x)} vs ${tqVal(q, y)})`});
  }
  return out.sort((p, q) => q.s - p.s);
}
function fvtAdvHTML() {
  if (!HASTQ) return '<div class="hint">No technique data in this file (rebuild the workbook).</div>';
  if (OTHERS.length < 2) return '<div class="hint">Needs at least 3 clean laps to compare your fastest lap with the rest.</div>';
  let h = `<div class="hint" style="padding:2px 0 8px">Fastest lap <b style="color:var(--best)">${esc(INFO[FASTEST].lap)}</b> against your typical lap (median of the other ${OTHERS.length} clean laps). Biggest gain first; click a corner for every lap.</div>`;
  const cs = C.map((_, ci) => ci).filter(ci => finite(fastGain(ci))).sort((p, q) => fastGain(q) - fastGain(p));
  for (const ci of cs) {
    const g = fastGain(ci), d = fvtDiffs(ci).slice(0, 4);
    h += `<div class="tqc ${ci === selC ? 'on' : ''}" data-c="${ci}"><div class="tqt"><b>${esc(C[ci].label)}</b>${C[ci].name ? ` <span class="mut">${esc(C[ci].name)}</span>` : ''}${focBadge(ci)}<span class="${g > 0.02 ? 'cg' : g < -0.02 ? 'cl' : 'dim'}">${Math.abs(g) < 0.005 ? 'same' : `${Math.abs(g).toFixed(2)} s ${g > 0 ? 'faster' : 'slower'}`}</span></div>${d.length ? `<ul>${d.map(x => `<li>${x.t}</li>`).join('')}</ul>` : ''}</div>`;
  }
  return h;
}
const TQ_LAPS = ['brake_m', 'entry_kmh', 'brk_turnin', 'trail_s', 'coast_s', 'min_kmh', 'gear', 'full_m'];
function tqLapsHTML() {
  const cols = [{h: 'Corner time s', tip: 'Time from this corner\'s brake point to the next one', f: i => segTime(i, selC), dp: 2}]
    .concat(TQ_LAPS.map(k => TQ_DEF.find(q => q.k === k)).map(q => ({h: q.lbl.replace(/ \(.*\)/, '') + (q.u && q.k !== 'gear' ? ' ' + q.u : ''), tip: q.tip, f: i => (tqOf(i, selC) || {})[q.k], dp: q.k === 'gear' ? null : q.dp})));
  return lapsTableHTML(selC, cols);
}
function tqDetHTML() {
  if (NOREF) return tqLapsHTML();
  const a = tqOf(A, selC), b = tqOf(B, selC);
  if (!a && !b) return '<div class="hint">No technique data for this corner on these laps.</div>';
  let h = '<table class="tbl"><thead><tr><th class="l">Measure</th><th>You</th><th>Ref</th><th>You vs ref</th></tr></thead><tbody>';
  for (const q of TQ_DEF) {
    const x = a ? a[q.k] : null, y = b ? b[q.k] : null;
    if (q.k === 'brake_m') { const lx = a && a.peak_brk != null && a.peak_brk < 10, ly = b && b.peak_brk != null && b.peak_brk < 10; if (lx || ly) { h += `<tr><td class="l">${esc(q.lbl)}</td><td class="cy">${lx ? 'lift only' : tqVal(q, x)}</td><td class="cr">${ly ? 'lift only' : tqVal(q, y)}</td><td><span class="dim">–</span></td></tr>`; continue; } }
    if (x == null && y == null) continue;
    h += `<tr class="${TQ_ESS.includes(q.k) ? "" : "dx"}"><td class="l"${q.tip ? ` title="${esc(q.tip)}"` : ''}>${esc(q.lbl)}</td><td class="cy">${tqVal(q, x)}</td><td class="cr">${tqVal(q, y)}</td><td>${tqDiff(q, x, y)}</td></tr>`;
  }
  return h + '</tbody></table>' + (a && a.brake_m == null ? '<div class="hint">No braking zone (flat or a lift only).</div>' : '');
}
const TQ_ESS = ["brake_m", "apex_m", "min_kmh", "full_m", "coast_s", "trail_s"];   // rows of the corner table shown without "Show details"
const TQ_ALL = ['brk_turnin', 'abs_pct', 'trail_s', 'release_m', 'coast_s', 'gear', 'min_kmh', 'full_m'];
function tqAllHTML() {
  const defs = TQ_ALL.map(k => TQ_DEF.find(q => q.k === k));
  if (NOREF) {   // your fastest lap / your typical lap, per corner
    let t = '<table class="tbl"><thead><tr><th class="l">Corner</th>' + defs.map(q => `<th${q.tip ? ` title="${esc(q.tip)}"` : ''}>${esc(q.lbl.replace(/ \(.*\)/, ''))}${q.u && q.k !== 'gear' ? ' ' + q.u : ''}</th>`).join('') + '</tr></thead><tbody>';
    C.forEach((c, ci) => { const a = tqOf(FASTEST, ci), f = (q, v) => !finite(v) ? '–' : q.k === 'gear' ? '' + v : v.toFixed(q.dp);
      t += `<tr data-c="${ci}" class="${ci === selC ? 'sel' : ''}"><td class="l"><b>${esc(c.label)}</b></td>` + defs.map(q => `<td><span style="color:var(--best)">${f(q, a && a[q.k])}</span> <span class="dim">/</span> <span class="mut">${f(q, typTq(ci, q.k))}</span></td>`).join('') + '</tr>'; });
    return t + '</tbody></table>';
  }
  let h = '<table class="tbl"><thead><tr><th class="l">Corner</th>' + defs.map(q => `<th${q.tip ? ` title="${esc(q.tip)}"` : ''}>${esc(q.lbl.replace(/ \(.*\)/, ''))}${q.u && q.k !== 'gear' ? ' ' + q.u : ''}</th>`).join('') + '</tr></thead><tbody>';
  C.forEach((c, ci) => {
    const a = tqOf(A, ci), b = tqOf(B, ci), f = (q, v) => v == null ? '–' : q.k === 'gear' ? '' + v : v.toFixed(q.dp);
    h += `<tr data-c="${ci}" class="${ci === selC ? 'sel' : ''}"><td class="l"><b>${esc(c.label)}</b></td>` + defs.map(q => `<td><span class="cy">${f(q, a && a[q.k])}</span> <span class="dim">/</span> <span class="cr">${f(q, b && b[q.k])}</span></td>`).join('') + '</tr>';
  });
  return h + '</tbody></table>';
}
function tqGearHTML() {
  const a = tqOf(A, selC), b = tqOf(B, selC), hst = gearHistory(selC);
  const m = DV.cm[selC], at = gearAtK, nm = gearNorm(), ex = P => Math.min(DV.n - 1, P.ka + Math.round(100 / STEP));
  const who = gearWho(), w = who === 'Ref' ? 'The reference' : esc(who), row = (l, x, y, d) => `<tr><td class="l">${l}</td><td class="cy">${x}</td><td class="cr">${y}</td><td>${d}</td></tr>`;
  const gr = (l, x, y) => row(l, ordinal(x), ordinal(y), x == null || y == null ? '–' : x === y ? '<span class="dim">same</span>' : `<b>you ${Math.abs(x - y)} ${x > y ? 'higher' : 'lower'}</b>`);
  const ga = at(A, m.PA.ka), gb = at(B, m.PB.ka), fa = a && a.full_m, fb = b && b.full_m;
  let h = `<h3 class="sm tqh">${esc(C[selC].label)} · gears through the corner · ${nm ? 'normal lap' : 'this lap'}</h3>` + (ga == null || gb == null || SAMEPAIR() ? '' : `<p style="margin:0 0 8px">${ga === gb ? `Same gear at the apex: <b>${ordinal(ga)}</b>.` : `${w} takes this corner in <b>${ordinal(gb)}</b>, you in <b>${ordinal(ga)}</b>.`}</p>`) +
    `<table class="tbl"><thead><tr><th class="l">Where</th><th>You</th><th>${esc(who)}</th><th>Difference</th></tr></thead><tbody>` + gr('Brake point', at(A, m.PA.kb), at(B, m.PB.kb)) + gr('Apex', ga, gb) + gr('100 m after the apex', at(A, ex(m.PA)), at(B, ex(m.PB))) +
    row('Full throttle after the apex', fa == null ? '–' : fa + ' m', fb == null ? '–' : fb + ' m', fa == null || fb == null ? '–' : fa === fb ? '<span class="dim">same</span>' : `you ${Math.abs(fa - fb)} m ${fa > fb ? 'later' : 'sooner'}`) + '</tbody></table>' + `<div class="hint">${nm ? `Normal lap = the typical (median) gear over all clean laps (you ${normGear(A).n}${SAMEPAIR() ? '' : `, ${esc(who)} ${normGear(B).n}`}). Full throttle is from the two laps chosen at the top.` : `Only the two laps chosen at the top${GNORM ? ` (a normal lap needs ${GN_MIN} clean laps each of two different sessions, and a real lap as reference)` : ''}.`} Switch with "Gears" on the Driver sheet.</div>`;
  if (hst && hst.gears.length) {
    h += `<h3 class="sm tqh" style="margin-top:16px">What worked best for you here, all sessions</h3><table class="tbl"><thead><tr><th class="l">Your gear at the apex</th><th>Laps</th><th>Corner time, median</th><th>Apex to full throttle</th></tr></thead><tbody>` +
      hst.gears.map(g => `<tr class="${hst.best && hst.best.gear === g.gear ? 'hl' : ''}"><td class="l">${ordinal(g.gear)}</td><td>${g.laps}</td><td>${g.t.toFixed(2)} s</td><td>${g.full_m == null ? '–' : g.full_m + ' m'}</td></tr>`).join('') + '</tbody></table>';
    h += `<div class="hint">${hst.best ? `<b>${ordinal(hst.best.gear)}</b> is ${hst.best.gain_s.toFixed(2)} s faster here than ${ordinal(hst.best.vs)} (median corner time, brake point to the next brake point).` : hst.gears.length > 1 ? 'No gear is clearly faster yet (needs 2 clean laps per gear and 0.05 s).' : 'Only one gear used here so far.'} Medians mix sessions and pace: a hint, not a test.</div>`;
  } else h += '<div class="hint">No gear history for this corner yet.</div>';
  return h + shiftHTML();
}
HELP.tqadv = ['The corner marked "start here" is the one the Summary names as the next step; the others follow in order of time lost to the reference. Each card says where in the corner the time goes (entry, exit or the straight after), what to change, and the numbers that change comes from (you against the reference). "Show details" adds more tips from the measurements: brake at turn-in, ABS, brake release before the apex, coasting, gear and throttle.',
  'Tips compare You with the reference lap. The last kind ("Your history") comes from all your clean laps on this track with this car.',
  'Thresholds are coarse on purpose: a single lap has noise, so look for tips that come back on several laps.'];
HELP.tqdet = ['Every measurement of the selected corner for You and the reference, and the difference in words.',
  '<b>Turn-in</b> is where the steering first passes 30 % of its maximum in the corner. <b>Trail braking</b> is time with brake over 2 % while steering. <b>Coasting</b> is time with no brake and under 5 % throttle between letting go of the brake and throttle over 20 %.',
  'Brake point, apex and full throttle are the same key points as on the Corners sheet and in the live coach.'];
HELP.tqall = ['Main technique numbers of every corner: <span class="cy">you</span> / <span class="cr">ref</span>. Click a row to select the corner.'];
HELP.tqgear = ['Gear: the gear at the apex on this lap and the reference, and below it your history: every clean lap on this track and car grouped by apex gear, with the median corner time and the distance from the apex to full throttle.',
  'Upshifts: the best upshift rpm per gear, measured from your own full-throttle data (acceleration against speed in each gear). Shift where the next gear pulls harder at the same speed. Early and late upshifts on the Driver and Car sheets use this; without enough data they fall back to the shift light.'];
document.head.insertAdjacentHTML('beforeend', `<style>
#sh-technique{grid-template-columns:minmax(360px,24vw) minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);grid-template-areas:"tadv tall tall" "tadv tdet tgear"}
#p-tqall .pb{max-height:46vh}
.tqc{padding:7px 6px 6px;border-top:1px solid var(--line);cursor:pointer}.tqc:hover{background:#12161d}.tqc.on .tqt b{color:var(--loss)}
.tqt{display:flex;gap:8px;align-items:baseline;font-size:14px}.tqt>span:last-child{margin-left:auto;white-space:nowrap;font-size:14px}
.tqc ul{margin:4px 0 0;padding-left:16px;font-size:14px;color:#c9ced8}.tqc li{margin:2px 0}.tqc li b{color:var(--fg);font-weight:600}
#tqadvb .hint a{color:var(--you);cursor:pointer}.tqh{margin:6px 0 6px}#tqgearb td.w{color:var(--warn);font-weight:600}
@media (min-width:3000px){#sh-technique{grid-template-columns:minmax(420px,20vw) minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:"tadv tall tdet tgear"}#p-tqall .pb{max-height:none}}
@media (min-width:901px) and (max-width:1199px){#sh-technique{grid-template-columns:300px minmax(0,1fr);grid-template-rows:repeat(3,minmax(0,1fr));grid-template-areas:"tadv tdet" "tadv tgear" "tall tall"}}
@media (max-width:900px){#p-tqadv .pb,#p-tqdet .pb,#p-tqgear .pb{height:auto;max-height:none;overflow:visible}#p-tqall .pb{height:auto;max-height:460px;overflow:auto}}
</style>`);
defSheet('technique', 'Technique', () =>
  PNL('tqadv', 'tadv', '<span id="tqadvt">Advice · start here, then biggest loss</span>', {cls: 'side', body: '<div id="tqadvb"></div>'}) +
  PNL('tqdet', 'tdet', '<span id="tqdett">Corner</span>', {pl: '<span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--ref)"></i>Ref</span>', body: '<div id="tqdetb" style="padding:0 14px 8px"></div>'}) +
  PNL('tqgear', 'tgear', 'Gear choice and upshifts', {body: '<div id="tqgearb" style="padding:0 14px 10px"></div>'}) +
  PNL('tqall', 'tall', '<span id="tqallt">All corners · <span class="cy">you</span> / <span class="cr">ref</span> · click a row</span>', {body: '<div id="tqallb" style="padding:0 10px 8px"></div>'}),
  {
    init() {
      const pickC = e => { const r = e.target.closest('[data-c]'); if (r) selectCorner(+r.dataset.c, {zoom: false, cursor: false}); };
      for (const id of ['pb-tqadv', 'pb-tqall']) $(id).addEventListener('click', pickC);
      this.draw();
    },
    redraw: ['pair', 'corner', 'open'],
    draw() {
      if (!this.built) return;
      if (!DV || !NC) { $('tqadvb').innerHTML = '<div class="hint">No corners on this track yet.</div>'; return; }
      $('tqadvb').innerHTML = tqAdvHTML();
      $('tqdett').textContent = `${C[selC].label}${C[selC].name ? ' ' + C[selC].name : ''} · how it was driven`;
      $('tqdetb').innerHTML = tqDetHTML();
      $('tqgearb').innerHTML = tqGearHTML();
      $('tqallb').innerHTML = tqAllHTML();
      $('tqadvt').textContent = NOREF ? 'Fastest vs typical' : 'Advice · start here, then biggest loss';
      $('tqallt').innerHTML = NOREF ? 'All corners · <span style="color:var(--best)">fastest</span> / <span class="mut">typical</span> · click a row' : 'All corners · <span class="cy">you</span> / <span class="cr">ref</span> · click a row';
      $('tqdett').textContent = `${C[selC].label}${C[selC].name ? ' ' + C[selC].name : ''} · ${NOREF ? 'every lap' : 'how it was driven'}`;
    }
  });
