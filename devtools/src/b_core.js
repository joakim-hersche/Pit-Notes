<script>
const D = __DATA__;
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const HAS_PLOTLY = typeof window.Plotly !== 'undefined';
const M = D.meta, LAPS = D.laps, S = D.series, STEP = D.step, L = M.track_len_m;
const MOBILE = window.matchMedia('(pointer:coarse)').matches || innerWidth <= 700;
if (!HAS_PLOTLY) $('plotlyerr').hidden = false;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- data prep
const CHANNELS = ['t', 'v', 'thr', 'brk', 'str', 'strpct', 'gear', 'rpm', 'latg', 'longg', 'abs', 'x', 'y', 'ioff', 'gcomb', 'slip', 'under', 'cg', 'beta', 'us', 'kerb', 'ffb'];
const KEEP = ['kp', 'tyre', 'chassis', 'events', 'setup', 'extra', 'shifts', 'moments', 'iq'];
// backend names -> names used by the page (cg = combined g, beta = body slip, us = understeer indicator)
function alias(s) { if (s.cg && !s.gcomb) s.gcomb = s.cg; if (s.beta && !s.slip) s.slip = s.beta; if (s.us && !s.under) s.under = s.us; return s; }
function resample(s) {
  const st = s.step || STEP;
  if (Math.abs(st - STEP) < 1e-9) return s;
  const src = s.t.length, n = Math.floor((src - 1) * st / STEP) + 1, out = {step: STEP};
  for (const key of CHANNELS) {
    const a = s[key]; if (!a) continue;
    const o = new Array(n);
    for (let k = 0; k < n; k++) {
      const p = Math.min(k * STEP / st, src - 1), i0 = Math.floor(p), i1 = Math.min(i0 + 1, src - 1), f = p - i0;
      if (key === 'gear') { o[k] = a[Math.round(p)]; continue; }
      const u = a[i0], w = a[i1];
      o[k] = (u == null || w == null) ? null : u + (w - u) * f;
    }
    out[key] = o;
  }
  for (const k of KEEP) if (s[k]) out[k] = s[k];
  return out;
}
for (let i = 0; i < S.length; i++) S[i] = alias(resample(S[i]));
const INFO = LAPS.map(l => Object.assign({src: 'session', car: M.car, car_class: M.car_class, driver: M.driver, session_type: M.session_type, date: M.date, flags: [], tags: []}, l));
const ALLREFS = ((window.TRACK_REFS && window.TRACK_REFS.refs) || []);
const REFS = ALLREFS.filter(r => r.session_slug !== D.slug && r.series && r.series.t);
for (const r of REFS) { INFO.push(Object.assign({src: 'ref', flags: [], tags: [], virtual: !!r.stitched}, r)); S.push(alias(resample(r.series))); }
let OPT_I = -1;   // the optimal lap of THIS session (virtual): D.optimal
if (D.optimal && D.optimal.series && D.optimal.series.t) { OPT_I = INFO.length; INFO.push(Object.assign({src: 'ref', flags: [], tags: [], virtual: true}, D.optimal, {series: undefined})); S.push(alias(resample(D.optimal.series))); }
const slugify = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
const TREF = window.TRACK_REFS || {}, trkSlug = slugify(`${M.track} ${M.track_config || ''}`);
const PLAN = (TREF.plans || {})[`${M.car}|${M.driver}`] || null;
const PLAN_URL = PLAN ? `../plans/${trkSlug}-${slugify(M.car)}-${slugify(M.driver)}.html` : null;
const H2H_URL = new Set((TREF.sessions || []).map(s => s.driver)).size >= 2 ? `../h2h/${trkSlug}.html` : null;
const NPT = S[0].t.length;
const dist = S[0].t.map((_, k) => k * STEP);
const NS = LAPS.length;
// clean laps = valid and within 5 % of the session best (backend field `clean` when present): out laps, cool-down and
// crash laps would otherwise dominate every average and spread
const CLEAN_PCT = 1.05, BESTV = Math.min(...LAPS.filter(l => l.valid && l.time > 0).map(l => l.time), Infinity);
const isClean = l => l.clean != null ? !!l.clean : !!(l.valid && l.time > 0 && l.time <= BESTV * CLEAN_PCT);
// time through corner ci on lap i; the closing segment ends at the exact lap time (the 2 m grid stops a hair short of the line)
const segTime = (i, ci) => { const c = C[ci], k0 = clamp(Math.round(c.seg_start_m / STEP), 0, NPT - 1), k1 = c.seg_end_m > c.seg_start_m ? Math.min(NPT - 1, Math.round(c.seg_end_m / STEP)) : NPT - 1;
  return (k1 >= NPT - 1 && INFO[i].time ? INFO[i].time + S[i].t[0] : S[i].t[k1]) - S[i].t[k0]; };

const CA = '#3d9bff', REFC = '#ff8a3d', GUIDE = '#b98cff';
let CB = REFC;   // reference colour; purple (= your best) in 'All my laps' mode, where the reference is your fastest lap
const LOSS = '#ff4d5e', GAIN = '#2fd27c', BEST = '#b98cff', WARN = '#f5d020', MUT = '#8a92a3', GRID = '#1a1f27';
const fmt = t => (t == null || !isFinite(t) || t <= 0) ? '–' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;
const n1 = v => v == null || !isFinite(v) ? '–' : v.toFixed(1);
const sgn = (v, d = 3) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
// time vs the reference in words: '0.170 s slower' / '0.009 s faster' / 'same' (unit optional for narrow lists)
const vsRef = (v, d = 3, unit = ' s') => NOREF && A === B ? '<span class="dim">–</span>' : Math.abs(v) < Math.pow(10, -d) / 2 ? 'same' : `${Math.abs(v).toFixed(d)}${unit} ${v > 0 ? 'slower' : 'faster'}`;
const shortCar = c => {
  let s = String(c || '').replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\b(19|20)\d\d\b/g, '').replace(/^Mercedes-/i, '')
    .replace(/^(BMW|Porsche|Audi|Ferrari|Lamborghini|McLaren|Ford|Chevrolet|Aston Martin|Acura|Mercedes|Toyota|Nissan|Honda|Hyundai|Cadillac|Dallara)\s+/i, '').replace(/\s+/g, ' ').trim();
  return s || String(c || '');
};
const firstName = n => String(n || '').split(' ')[0];
const VLAB = {alltime: 'Optimal · all-time', session: 'Optimal · session', ultimate: 'Ultimate · all drivers'};
const vlabel = i => VLAB[INFO[i].kind] || 'Optimal';
const noPedals = i => !!INFO[i] && INFO[i].kind === 'other';   // other drivers recorded live: no throttle / brake data
const initials = n => { const p = String(n || '?').trim().split(/\s+/).filter(Boolean); return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase(); };
const isMe = n => !!D.me && n === D.me;
const badge = n => `<span class="db" title="${esc(n)}${isMe(n) ? ' (me)' : ''}"><span class="di">${n === 'All drivers' ? 'ALL' : esc(initials(n))}</span>${esc(n)}${isMe(n) ? '<span class="me">me</span>' : ''}</span>`;
// dates as dd.mmm ("27.Nov"), with the year only when it is not the current one ("27.Nov.2025"); withTime adds " 13:41".
// Accepts "2026-11-27", "2026-11-27 13:41" and "2026-11-27T13:41:08".
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dShort(d, withTime) {
  const m = String(d || '').match(/^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d))?/); if (!m) return String(d || '');
  return `${m[3]}.${MON[+m[2] - 1] || m[2]}${+m[1] === new Date().getFullYear() ? '' : '.' + m[1]}${withTime && m[4] ? ' ' + m[4] : ''}`;
}
const lapName = i => { const l = INFO[i];
  if (l.virtual) return `${vlabel(i)}${l.kind === 'ultimate' ? '' : ' · ' + l.driver} · ${shortCar(l.car)} · ${fmt(l.time)}`;
  if (l.src === 'norm') return `Normal lap · ${l.driver}${l.stint ? ' · stint ' + l.stint : ''} · ${fmt(l.time)} · ${l.nlaps} clean laps`;
  if (l.src === 'session') return `Lap ${l.lap} · ${fmt(l.time)}`;
  if (l.src === 'xs') return `Lap ${l.lap} · ${fmt(l.time)} · ${l.driver} · ${dShort(l.date)} ${l.session_type}`;
  return `${tagOf(i)} · ${l.driver} · ${shortCar(l.car)} · ${fmt(l.time)}`; };
const lapShort = i => { const l = INFO[i];
  if (l.virtual) return vlabel(i);
  if (l.src === 'norm') return 'Normal lap';
  if (l.src === 'session' || l.src === 'xs') return `Lap ${l.lap}`;
  return l.car === M.car ? firstName(l.driver) : `${firstName(l.driver)} · ${shortCar(l.car)}`; };
function median(a) { if (!a.length) return null; a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
const mean = a => { a = a.filter(v => v != null && isFinite(v)); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
const stdev = a => { a = a.filter(v => v != null && isFinite(v)); if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
const TRK = D.track || {status: 'No track data.'};
const HAS_TRK = TRK.status === 'ok' && TRK.left && TRK.right;
const HAS_IDEAL = HAS_TRK && !!TRK.ideal;
const BASEL = {paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: {family: 'Inter, system-ui, sans-serif', color: '#c9ced8', size: 11}, showlegend: false};
const AX = {gridcolor: GRID, zeroline: false, tickfont: {size: 11, color: MUT}, linecolor: '#232934'};
const ttl = (text, standoff = 6) => ({text, font: {size: 10.5, color: '#7a8292'}, standoff});
const CFGS = {displaylogo: false, displayModeBar: false, scrollZoom: false, responsive: false, doubleClick: MOBILE ? false : 'reset+autosize'};
const CFG_STATIC = {displaylogo: false, displayModeBar: false, staticPlot: true, responsive: false};

// ---------------------------------------------------------------- selection state
const order = LAPS.map((l, i) => i).sort((i, j) => ((LAPS[j].valid ? 1 : 0) - (LAPS[i].valid ? 1 : 0)) || (LAPS[i].time - LAPS[j].time));
let A = order[0], B, REF_NOTE = '';
// 'All my laps' mode (NOREF): your fastest lap of this session is the reference (purple) and every other clean lap is
// shown next to it (faint lines in the traces, one row per lap in the corner tables, 'typical' = median of the others)
let NOREF = false; try { NOREF = localStorage.getItem('ibt-noref') === '1'; } catch (e) {}
const FASTEST = order[0];
const CLEANI = LAPS.map((_, i) => i).filter(i => isClean(LAPS[i]));
const OTHERS = CLEANI.filter(i => i !== FASTEST);
const SAMEPAIR = () => NOREF && A === B;   // looking at the fastest lap itself: no pair deltas, the per-lap views carry the comparison
const finite = v => v != null && isFinite(v);
const typSeg = ci => OTHERS.length ? median(OTHERS.map(i => segTime(i, ci)).filter(finite)) : null;
const fastGain = ci => { const t = typSeg(ci), f = segTime(FASTEST, ci); return finite(t) && finite(f) ? t - f : null; };   // + = your fastest lap is quicker here than your typical lap
const refIdx = INFO.map((l, i) => i).filter(i => INFO[i].src === 'ref');
// real laps only (this session's valid laps + other sessions' PBs); virtual laps (optimal / ultimate) have their own quick picks
const REAL = INFO.map((l, i) => i).filter(i => !INFO[i].virtual && INFO[i].valid !== false);
const bestOf = (pred, set = REAL) => { let b = -1; for (const i of set) if (pred(INFO[i]) && (b < 0 || INFO[i].time < INFO[b].time)) b = i; return b; };
const DRIVERS = [...new Set([M.driver].concat((TREF.sessions || []).map(s => s.driver)).filter(Boolean))].sort((p, q) => (p === M.driver ? -1 : q === M.driver ? 1 : p.localeCompare(q)));
let DRV = '';   // driver filter of the pickers and the lap browser ('' = all drivers)
// quick picks: [{k, label, tip, i}] in display order
const PICKS = (() => {
  const out = [], add = (k, label, tip, i) => { if (i != null && i >= 0) out.push({k, label, tip, i}); };
  const vi = (kind, drv) => refIdx.find(i => INFO[i].virtual && INFO[i].kind === kind && (drv == null || INFO[i].driver === drv) && INFO[i].car === M.car);
  const my = D.me && M.driver && !isMe(M.driver) ? firstName(M.driver) + '\'s' : 'My';   // a teammate's session: his name
  add('pb', my + ' PB', 'Your fastest valid lap with this car', bestOf(r => r.driver === M.driver && r.car === M.car));
  add('st', my + ' optimal', 'Optimal · all-time: your best segment of every corner over all sessions with this car (virtual lap, not driven)', vi('alltime', M.driver));
  add('so', 'Session optimal', 'Optimal · session: the best segment of every corner within this session only (virtual lap)', OPT_I);
  add('ult', 'Ultimate (car)', 'Ultimate · all drivers: the best segment of every corner by anyone in this car (virtual lap)', vi('ultimate'));
  for (const d of DRIVERS) if (d !== M.driver) add('pb:' + d, `${firstName(d)}'s PB`, `${d}'s fastest valid lap with this car (${M.car})`, bestOf(r => r.driver === d && r.car === M.car));
  for (const d of DRIVERS) if (d !== M.driver) add('st:' + d, `${firstName(d)}'s optimal`, `Optimal · all-time of ${d} with this car (virtual lap)`, vi('alltime', d));
  add('oth', 'Fastest opponent', 'Fastest lap of another car in your races in this car, recorded live by the coach: speed, gear, rpm and steering only, no brake or throttle', bestOf(r => r.kind === 'other' && r.car === M.car));
  add('car', 'Fastest in this car', 'Fastest saved lap of anyone with this car (your library, not an iRacing record)', bestOf(r => r.kind !== 'other' && r.car === M.car));
  add('cls', 'Fastest in this class', 'Fastest saved lap in this car class (your library, not an iRacing record)', bestOf(r => r.kind !== 'other' && r.car_class === M.car_class));
  add('trk', 'Fastest any car', 'Fastest saved lap of any car on this track (your library, not an iRacing record)', bestOf(r => r.kind !== 'other'));
  return out;
})();
const qpIdx = k => { const p = PICKS.find(q => q.k === k); return p ? p.i : -1; };
// picks shown under the driver filter: All = everything except other drivers' optimal laps; a driver = only laps of that driver (no ultimate)
const picksNow = excl => PICKS.filter(q => q.i !== excl && (DRV === '' ? !q.k.startsWith('st:') : (!INFO[q.i].ultimate && INFO[q.i].driver === DRV)));
{
  const pb = qpIdx('pb'), st = qpIdx('st'), second = order.length > 1 ? order[1] : -1;
  // an optimal lap that is (almost) this lap shows nothing: your best lap then holds every best corner, so pick a real, faster target
  const differs = i => i >= 0 && i !== A && Math.abs(INFO[i].time - INFO[A].time) > .02;
  const firstOk = (...c) => c.find(differs);
  const other = DRIVERS.filter(d => d !== M.driver).map(d => qpIdx('pb:' + d)).filter(i => i >= 0).sort((i, j) => INFO[i].time - INFO[j].time)[0];
  const pick = firstOk(pb, st, other, qpIdx('car'), qpIdx('cls'), qpIdx('so'), second);
  B = pick != null ? pick : second >= 0 ? second : order[0];
  if (NOREF) B = FASTEST;
  REF_NOTE = !NOREF && st >= 0 && !differs(st) && B !== st ? `Your best lap holds every one of your best corners, so your optimal equals this lap. Reference set to ${INFO[B].time < INFO[A].time ? 'a faster real lap' : 'your next-best lap'} instead.` : '';
}
let xRange = null, cursorD = 0, moreCh = false, SHEET = 'driver', selC = 0, view = {t: 'lap'};
const steerPct = () => INFO[A].car !== INFO[B].car && S[A].strpct && S[B].strpct;

// ---------------------------------------------------------------- corners (backend or detected)
function keyPoints(s, apex_m) {
  const kA = Math.round(apex_m / STEP);
  let ka = Math.min(kA, s.v.length - 1);
  for (let k = Math.max(0, kA - Math.round(150 / STEP)); k <= Math.min(s.v.length - 1, kA + Math.round(150 / STEP)); k++) if (s.v[k] < s.v[ka]) ka = k;
  let k = ka; while (k > 0 && !(s.thr[k] >= 90 && s.brk[k] <= 5)) k--;
  let kb = k; while (kb < ka && s.brk[kb] <= 5) kb++;
  let kt = ka; while (kt < s.thr.length - 1 && s.thr[kt] < 98) kt++;
  return {kb, ka, kt};
}
function detectCorners(s) {
  const v = s.v, n = v.length, sm = new Array(n);
  for (let k = 0; k < n; k++) { let a = 0, c = 0; for (let j = -3; j <= 3; j++) { const q = v[k + j]; if (q != null) { a += q; c++; } } sm[k] = c ? a / c : 0; }
  const W = Math.round(60 / STEP), PW = Math.round(700 / STEP), mins = [];
  for (let k = W; k < n - W; k++) {
    let ok = true;
    for (let j = -W; j <= W && ok; j++) if (j && (j < 0 ? sm[k + j] < sm[k] : sm[k + j] <= sm[k])) ok = false;
    if (!ok) continue;
    let lm = 0, rm = 0;
    for (let j = Math.max(0, k - PW); j <= k; j++) lm = Math.max(lm, sm[j]);
    for (let j = k; j <= Math.min(n - 1, k + PW); j++) rm = Math.max(rm, sm[j]);
    if (Math.min(lm, rm) - sm[k] >= 18) mins.push(k);
  }
  const keep = [];
  for (const k of mins) { const last = keep[keep.length - 1]; if (last != null && (k - last) * STEP < 110) { if (sm[k] < sm[last]) keep[keep.length - 1] = k; } else keep.push(k); }
  const cs = keep.map((k, i) => { const apex = k * STEP, P = keyPoints(s, apex); return {n: i + 1, label: 'T' + (i + 1), apex_m: P.ka * STEP, seg_start_m: P.kb * STEP}; });
  cs.forEach((c, i) => { c.seg_end_m = i + 1 < cs.length ? cs[i + 1].seg_start_m : L; });
  return cs;
}
let CORNERS_SRC = 'backend';
let C = (D.corners && D.corners.length ? D.corners : (window.TRACK_REFS && window.TRACK_REFS.corners && window.TRACK_REFS.corners.length ? window.TRACK_REFS.corners : null));
if (!C) { C = detectCorners(S[order[0]]); CORNERS_SRC = 'detected'; }
C = C.map((c, i) => Object.assign({}, c, {n: c.n != null ? c.n : i + 1, label: c.label || ('T' + (c.n != null ? c.n : i + 1))}));
C.forEach((c, i) => { if (c.seg_start_m == null) c.seg_start_m = c.apex_m - 100; if (c.seg_end_m == null) c.seg_end_m = i + 1 < C.length ? C[i + 1].seg_start_m : L; });
const NC = C.length;
const KPC = {};
const lapIdxById = id => INFO.findIndex(l => (l.src === 'session' ? D.slug + '-lap' + l.lap : l.id) === id);
const stitchSrc = (i, n) => { const sg = ((INFO[i].stitched || {}).segments || []).find(q => q.n === n); const j = sg ? lapIdxById(sg.lap_id) : -1; return j >= 0 && j !== i && !INFO[j].virtual ? j : -1; };
function kpOf(i, ci) {
  const key = i + ':' + ci; if (KPC[key]) return KPC[key];
  if (INFO[i].virtual && !(S[i].kp && S[i].kp.length === NC)) { const j = stitchSrc(i, C[ci].n); if (j >= 0) return KPC[key] = kpOf(j, ci); }   // no key points of its own: a segment is cut from a real lap at the same distances (use that lap's)
  const s = S[i], kp = s.kp, nn = s.t.length - 1;
  let r;
  // kp[ci] = [brake_m, apex_m, throttle_m, apex_kmh, gear]; brake_m is null for kinks (no braking zone)
  if (kp && kp.length === NC && kp[ci] && kp[ci][1] != null) {
    const q = kp[ci], ka = clamp(Math.round(q[1] / STEP), 0, nn);
    r = {kb: q[0] != null ? clamp(Math.round(q[0] / STEP), 0, nn) : ka, ka, kt: q[2] != null ? clamp(Math.round(q[2] / STEP), 0, nn) : ka, kink: q[0] == null, gear: q[4], apexKmh: q[3]};
  } else { r = keyPoints(s, C[ci].apex_m); r.gear = s.gear ? s.gear[r.ka] : null; r.apexKmh = s.v[r.ka]; }
  return KPC[key] = r;
}

// ---------------------------------------------------------------- pair-derived data
function idealOffset(s) {
  const ix = TRK.ideal.x, iy = TRK.ideal.y, m = ix.length - 1, out = new Array(s.x.length);
  let j = 0, first = true;
  for (let k = 0; k < s.x.length; k++) {
    if (s.x[k] == null || s.y[k] == null) { out[k] = null; continue; }
    let best = Infinity, bj = j;
    const lo = first ? 0 : j - 40, hi = first ? m : j + 40;
    for (let q = lo; q <= hi; q++) { const qq = ((q % m) + m) % m, d = (ix[qq] - s.x[k]) ** 2 + (iy[qq] - s.y[k]) ** 2; if (d < best) { best = d; bj = qq; } }
    first = false; j = bj;
    const j0 = (j - 1 + m) % m, j1 = (j + 1) % m;
    let tx = ix[j1] - ix[j0], ty = iy[j1] - iy[j0]; const h = Math.hypot(tx, ty) || 1; tx /= h; ty /= h;
    out[k] = +(tx * (s.y[k] - iy[j]) - ty * (s.x[k] - ix[j])).toFixed(2);
  }
  return out;
}
// brake point you vs reference in words; opponent laps (no pedals) are estimates from their speed
// mode 0 "8 m earlier", 1 "you brake 8 m earlier", 2 adds where both brake points are (metres from the start line). A lap that only lifted has no brake point: nothing is compared.
const bdText = (m, thr, mode = 0) => m.bdNone ? '<span class="dim" title="The opponent lap has no brake data and no clear slowing before this corner">no data</span>'
  : !m.youB && !m.refB ? 'no braking' : !m.youB ? 'you did not brake' : !m.refB ? 'reference did not brake'
  : Math.abs(m.bd) < thr ? 'same' : `${mode ? 'you brake ' : ''}${noPedals(B) ? '≈' : ''}${Math.abs(m.bd).toFixed(0)} m ${m.bd > 0 ? 'earlier' : 'later'}${mode > 1 ? ` <span class="dim">(${Math.round(m.PA.kb * STEP)} m vs ${Math.round(m.PB.kb * STEP)} m from the start line)</span>` : ''}`;
let DV = null, RANK = [];
function derived() {
  const a = S[A], b = S[B], n = Math.min(a.t.length, b.t.length);
  const delta = new Array(n), off = new Array(n), slope = new Array(n);
  for (let k = 0; k < n; k++) {
    delta[k] = a.t[k] - b.t[k];
    const k0 = Math.max(0, k - 2), k1 = Math.min(n - 1, k + 2);
    if ([a.x[k], a.y[k], b.x[k], b.y[k], b.x[k0], b.x[k1], b.y[k0], b.y[k1]].some(v => v == null)) { off[k] = null; continue; }
    let hx = b.x[k1] - b.x[k0], hy = b.y[k1] - b.y[k0]; const hn = Math.hypot(hx, hy) || 1; hx /= hn; hy /= hn;
    off[k] = +((a.x[k] - b.x[k]) * (-hy) + (a.y[k] - b.y[k]) * hx).toFixed(2);
  }
  const W = 20;
  for (let k = 0; k < n; k++) { const k0 = Math.max(0, k - W), k1 = Math.min(n - 1, k + W); slope[k] = (delta[k1] - delta[k0]) / (((k1 - k0) * STEP) || 1) * 100; }
  const dv = {delta, off, slope, n};
  dv.cm = C.map((c, ci) => cornerMetric(ci, dv));
  return dv;
}
function cornerMetric(ci, dv) {
  const c = C[ci], a = S[A], b = S[B], n = dv.n, d = dv.delta;
  const PA = kpOf(A, ci), PB = kpOf(B, ci);
  const k0 = clamp(Math.round(c.seg_start_m / STEP), 0, n - 1);
  const k1 = c.seg_end_m > c.seg_start_m ? Math.min(n - 1, Math.round(c.seg_end_m / STEP)) : n - 1;
  const kaR = clamp(PB.ka, k0, k1);
  const kx = clamp((noPedals(B) ? PA.kt : Math.max(PA.kt, PB.kt)) + Math.round(60 / STEP), kaR, k1);
  const o = {PA, PB, k0, k1, kx, kaR};
  // the last grid point is a hair short of the line: the closing segment ends at the exact lap delta, so the corner deltas sum to it
  const dEnd = k1 >= n - 1 ? INFO[A].time - INFO[B].time : d[k1];
  o.entry = d[kaR] - d[k0]; o.exit = d[kx] - d[kaR]; o.straight = dEnd - d[kx]; o.sloss = dEnd - d[k0];
  o.bd = (PB.kb - PA.kb) * STEP;               // + = you brake earlier
  o.youB = !PA.kink && peakBrake(a, PA) >= 10; o.refB = !PB.kink && (noPedals(B) || peakBrake(b, PB) >= 10);   // real braking: 10 % pedal or more between brake point and apex
  o.bdNone = noPedals(B) && PB.kb >= PB.ka - Math.round(5 / STEP);   // opponent lap: no clear slowing found, so no brake point
  // a normal lap: the lowest speed of its corner (recipe: typical.py); its apex is only the middle position of many laps
  const low = (i, s, ka) => INFO[i].src === 'norm' ? Math.min(...s.v.slice(k0, k1).filter(finite)) : s.v[ka];
  o.minA = low(A, a, PA.ka); o.minB = low(B, b, PB.ka);
  const e = Math.round(100 / STEP);
  o.exA = a.v[Math.min(a.v.length - 1, PA.ka + e)]; o.exB = b.v[Math.min(b.v.length - 1, PB.ka + e)];
  o.thrA = a.t[PA.kt] - a.t[PA.ka]; o.thrB = noPedals(B) ? null : b.t[PB.kt] - b.t[PB.ka];
  let kc = k0, best = -1e9;
  for (let k = k0 + 5; k < k1 - 5; k++) { const g = d[k + 5] - d[k]; if (g > best) { best = g; kc = k; } }
  o.kc = kc;
  return o;
}
function recomputePair() {
  DV = derived();
  RANK = C.map((_, i) => i).sort((p, q) => DV.cm[q].sloss - DV.cm[p].sloss);
}
const cornerAt = d => { for (let i = 0; i < NC; i++) if (d >= C[i].seg_start_m && d < C[i].seg_end_m) return i; return -1; };
function cornerWin(ci) {
  const m = DV.cm[ci], k0 = Math.min(m.PA.kb, m.PB.kb), k1 = m.kx, n = DV.n;
  return {win0: Math.max(0, k0 - Math.round(60 / STEP)), win1: Math.min(n - 1, k1 + Math.round(60 / STEP))};
}
// ---------------------------------------------------------------- events helpers
const eventsOf = i => (S[i].events || []);
const SECS = (() => {
  const st = (M.sectors && M.sectors.length ? M.sectors : [0]).map(p => p * L), out = [];
  if (st.length > 1) st.forEach((s, i) => out.push({label: 'S' + (i + 1), r: [s, i + 1 < st.length ? st[i + 1] : L]}));
  return out;
})();
