// ================================================================ lap browser: any lap of any driver / session as You or Ref
// Data: TRACK_REFS.sessions[] (meta + laps list of every session on this track), TRACK_REFS.refs (PBs, all-time optimal, ultimate).
// A lap of another session is loaded on demand from sessions/<slug>.laps.js (dynamic <script>, cached), resampled to this page's step
// and appended to INFO / S like any other lap, so every worksheet treats it like a lap of this session.
const SESS = (TREF.sessions || []);
const sessMeta = slug => SESS.find(s => s.slug === slug) || null;
const XIDX = {}, XLOAD = {};   // 'slug|lap' / 'opt|slug' -> index in INFO / S;  slug -> Promise of the session's laps file
function loadSessLaps(slug) {
  if (XLOAD[slug]) return XLOAD[slug];
  const si = sessMeta(slug);
  if (!si || si.has_laps === false) return XLOAD[slug] = Promise.resolve(null);   // only request files that exist
  return XLOAD[slug] = loadScript(`../sessions/${slug}.laps.js`).then(ok => { const d = ok && window.__LAPS && window.__LAPS[slug]; if (!d) delete XLOAD[slug]; return d || null; });
}
const refIndex = r => (r.session_slug === D.slug && !r.stitched) ? LAPS.findIndex(l => l.lap === r.lap) : INFO.findIndex(l => l.src === 'ref' && l.id === r.id);
function peekIndex(sp) {   // index if the lap is already available, else -1
  if (sp.t === 'lap') return sp.slug === D.slug ? LAPS.findIndex(l => l.lap === sp.lap) : (XIDX[sp.slug + '|' + sp.lap] != null ? XIDX[sp.slug + '|' + sp.lap] : -1);
  if (sp.t === 'opt') return sp.slug === D.slug ? OPT_I : (XIDX['opt|' + sp.slug] != null ? XIDX['opt|' + sp.slug] : -1);
  return refIndex(sp.r);
}
async function lapIndexFor(sp) {
  const have = peekIndex(sp); if (have >= 0) return have;
  if (sp.t === 'lap') {
    const data = await loadSessLaps(sp.slug); if (!data) return -1;
    const k = data.laps.findIndex(l => l.lap === sp.lap); if (k < 0) return -1;
    const si = sessMeta(sp.slug) || {}, lap = data.laps[k], idx = INFO.length;
    INFO.push(Object.assign({src: 'xs', slug: sp.slug, id: `${sp.slug}-lap${lap.lap}`, flags: [], tags: [], car: data.car, car_class: data.car_class, driver: data.driver, session_type: data.session_type, date: data.date, setup: si.setup || {}, setup_name: si.setup_name || ''}, lap));
    S.push(alias(resample(data.series[k])));
    return XIDX[sp.slug + '|' + sp.lap] = idx;
  }
  if (sp.t === 'opt') {
    const data = await loadSessLaps(sp.slug), o = data && data.optimal; if (!o || !o.series) return -1;
    const idx = INFO.length;
    INFO.push(Object.assign({src: 'ref', flags: [], tags: [], virtual: true}, o, {series: undefined}));
    S.push(alias(resample(o.series)));
    return XIDX['opt|' + sp.slug] = idx;
  }
  return -1;
}

// ================================================================ normal laps: what a driver usually does, not his one best lap
// Same recipe as typical.py (head-to-head page) and the iPhone app: change it only in all three. Always from one event: the whole race (all stints of
// a team race) or session, or one stint of it. TRACK_REFS.sessions[].normal says which files and stints (bests.normal_sources).
// Appended to INFO / S as src 'norm' like any other lap, with its own key points, so every sheet can compare it.
const NIDX = {};   // 'driver|stint number' (0 = whole event) -> index in INFO / S
const NORMSRC = (SESS.find(s => s.slug === D.slug) || {}).normal || {};
const normDrivers = () => DRIVERS.filter(d => NORMSRC[d]);
const normPair = () => { const ds = normDrivers(), a = ds.includes(D.me) ? D.me : ds[0], b = ds.find(d => d !== a); return a && b ? [a, b] : null; };   // you first, on every page
const normWhole = d => { const m = sessMeta(NORMSRC[d].slugs[0]); return m && /race/i.test(m.session_type) ? 'Whole race' : 'Whole session'; };
const mostNull = a => a.filter(finite).length * 2 < a.length;
const medOr = a => mostNull(a) ? null : median(a.filter(finite));
function medianRows(rows, mids) {   // [{key: number}] of the same corner on every lap -> one row of medians
  const o = {};
  for (const k of new Set(rows.flatMap(r => Object.keys(r)))) { const v = rows.map(r => r[k]); if (v.some(q => typeof q === 'number')) o[k] = mids.includes(k) ? midGear(v) : medOr(v); }
  return o;
}
function buildNormal(laps) {   // laps = [{time, s}] -> {time, series}
  const n = Math.min(...laps.map(l => l.s.t.length)), s = {step: STEP, track_len_m: L}, time = median(laps.map(l => l.time));
  for (const ch of CHANNELS) {
    if (ch === 't' || ch === 'gear' || !laps.every(l => l.s[ch])) continue;
    const o = new Array(n); for (let k = 0; k < n; k++) o[k] = median(laps.map(l => l.s[ch][k]).filter(finite));
    s[ch] = o;
  }
  if (laps.every(l => l.s.gear)) s.gear = typGear(laps.map(l => l.s.gear));
  // clock: the median time of every 2 m piece added up, then scaled to end at the median lap time (the median of the running time would mix fast starts with slow ends)
  const clock = [0];
  for (let k = 1; k <= n; k++) clock.push(clock[k - 1] + (median(laps.map(l => (k < l.s.t.length ? l.s.t[k] : l.time) - l.s.t[k - 1]).filter(finite)) || 0));
  s.t = clock.slice(0, n).map(v => v * time / clock[n]);
  const kps = laps.map(l => l.s.kp).filter(k => k && k.length === NC);
  if (kps.length === laps.length) s.kp = C.map((_, ci) => [0, 1, 2, 3, 4].map(q => { const v = kps.map(k => k[ci][q]); return q === 4 ? midGear(v) : medOr(v); }));
  for (const [key, mids] of [['tq', ['gear']], ['iq', ['n']]]) {
    const rows = laps.map(l => l.s[key]).filter(r => r && r.length === NC);
    if (rows.length === laps.length) s[key] = C.map((_, ci) => medianRows(rows.map(r => r[ci] || {}), mids));
  }
  for (const ch of CHANNELS) if (s[ch]) s[ch] = s[ch].slice(0, NPT);
  return {time, series: s};
}
async function normIndexFor(driver, no = 0) {   // no = stint number, 0 = whole event
  const key = driver + '|' + no, src = NORMSRC[driver]; if (NIDX[key] != null) return NIDX[key];
  const st = no && src ? src.stints.find(q => q.no === no) : null; if (!src || (no && !st)) return -1;
  const slugs = st ? [st.slug] : src.slugs, laps = [];
  await Promise.all(slugs.filter(s => s !== D.slug).map(loadSessLaps));
  for (const slug of slugs) {
    const own = slug === D.slug, data = own ? null : await loadSessLaps(slug); if (!own && !data) return -1;   // half of the laps would be a different "normal"
    const ls = own ? LAPS : data.laps, best = Math.min(...ls.filter(l => l.valid && l.time > 0).map(l => l.time));
    ls.forEach((l, k) => { if (st && (l.lap < st.a || l.lap > st.b)) return; const s = own ? S[k] : data.series[k]; if ((l.clean != null ? l.clean : l.valid && l.time > 0 && l.time <= best * CLEAN_PCT) && s && s.t) laps.push({time: l.time, s: own ? s : alias(resample(s))}); });
  }
  if (NIDX[key] != null) return NIDX[key];   // built by a second click meanwhile
  if (laps.length < GN_MIN) return -1;
  const r = buildNormal(laps), si = sessMeta(slugs[slugs.length - 1]) || {}, idx = INFO.length;
  INFO.push({src: 'norm', id: 'normal-' + slugify(key), lap: null, flags: [], tags: [], valid: true, clean: true, time: r.time, driver, car: M.car, car_class: M.car_class,
    session_type: si.session_type || '', date: si.date || M.date, nlaps: laps.length, stint: no, from: `${st ? `stint ${no} · ` : ''}${si.session_type || ''} ${dShort(si.date || M.date)}`, span: st ? `laps ${st.a} to ${st.b}` : '', setup: si.setup || {}, setup_name: si.setup_name || ''});
  S.push(r.series);
  GN[idx] = {g: r.series.gear, n: laps.length, list: laps.map(l => l.s.gear)};
  return NIDX[key] = idx;
}
async function pickNormal(want, no = 0) {   // {A: driver, B: driver}: either or both
  const got = {}; for (const w in want) { got[w] = await normIndexFor(want[w], no); if (got[w] < 0) { REF_NOTE = `The normal lap of ${want[w]} could not be loaded.`; syncHeader(); return false; } }
  if (NOREF) applyNoref(false);
  if (got.A != null) A = got.A;
  pick(got.B != null ? 'B' : 'A', got.B != null ? got.B : got.A);
  return true;
}
const pickNormPair = () => { const p = normPair(); return p ? pickNormal({A: p[0], B: p[1]}) : Promise.resolve(false); };
const normWho = d => isMe(d) ? 'You' : firstName(d);
function normHTML(which) {   // block in the You / Compared with menus
  const ds = normDrivers(), p = normPair(); if (!ds.length) return '';
  const cur = which === 'A' ? A : B;
  const row = d => {
    const src = NORMSRC[d], si = sessMeta(src.slugs[0]) || {}, b = (no, t, tip) => `<button type="button" data-nd="${esc(d)}" data-no="${no}" class="${NIDX[d + '|' + no] === cur ? 'on' : ''}" title="${esc(tip)}">${t}</button>`;
    const away = si.ev !== (sessMeta(D.slug) || {}).ev;   // not in this event: a stand-in
    return `<div class="dim" style="padding:4px 9px 0;font-size:12px">${isMe(d) ? 'Your normal lap' : esc(firstName(d)) + "'s normal lap"}${away ? ` (${esc(si.session_type || '')} ${esc(dShort(si.date))}, the closest in time)` : ''}</div><div class="qp">`
      + b(0, normWhole(d), `The middle value of all clean laps ${isMe(d) ? 'you' : d} drove in this event, all stints together`)
      + (src.stints.length > 1 || src.slugs.length > 1 ? src.stints.map(s => b(s.no, `Stint ${s.no}`, `Laps ${s.a} to ${s.b}: the middle value of ${s.n} clean laps`)).join('') : '') + '</div>';
  };
  return `<h4>Normal laps <span class="dim" style="text-transform:none;letter-spacing:0">(what you usually do, not one best lap)</span></h4>`
    + (p ? `<button type="button" class="brw" data-np="1">${esc(normWho(p[0]))} vs ${esc(firstName(p[1]))} · both normal laps, ${normWhole(p[0]).toLowerCase()}</button>` : '')
    + ds.map(row).join('');
}

const LB = {open: false, focus: 'A', q: '', same: true, exp: new Set(['g1', 'g2', 'g3']), src: new Set(), msg: '', err: '', init: false};
const dBest = (() => { const o = {}; for (const s of SESS) for (const l of (s.laps || [])) if (l.valid) { const k = s.driver + '|' + s.car; if (o[k] == null || l.time < o[k]) o[k] = l.time; } return o; })();
const lbTerms = () => LB.q.toLowerCase().split(/\s+/).filter(Boolean);
const lbHit = (hay, terms) => terms.every(t => hay.includes(t));
const lbCar = () => INFO[A].car;
const specAttr = sp => sp.t === 'lap' ? `data-t="lap" data-slug="${esc(sp.slug)}" data-lap="${sp.lap}"` : sp.t === 'opt' ? `data-t="opt" data-slug="${esc(sp.slug)}"` : `data-t="ref" data-id="${esc(sp.r.id)}"`;
function lbBtns(sp, ok = true, why = '') {
  const t = ok ? '' : ` disabled title="${esc(why)}"`, p = w => LB.focus === w ? ' pri' : '';
  return `<span class="acts"><button type="button" class="bY${p('A')}" data-w="A" ${specAttr(sp)}${t}>Set as You</button><button type="button" class="bR${p('B')}" data-w="B" ${specAttr(sp)}${t}>Set as Ref</button></span>`;
}
const curCls = sp => { const i = peekIndex(sp); return i >= 0 ? (i === A ? ' you' : '') + (i === B ? ' ref' : '') : ''; };
function srcTable(st, driver, kind) {
  if (!st) return '<div class="lbsrc mut">Loading the segment sources…</div>';
  const multi = kind === 'ultimate';
  let h = '<div class="lbsrc"><table><tr><th>Corner</th><th>Time s</th><th>From</th><th title="speed mismatch where two best pieces are joined; big = less realistic">Jump km/h</th></tr>';
  (st.segments || []).forEach((sg, j) => {
    const c = C.find(q => q.n === sg.n), s = sessMeta(sg.session_slug), dv = (st.boundary_dv_kmh || [])[j];
    const href = sg.session_slug === D.slug ? `#corner-${sg.n}-lap-${sg.lap}` : `../sessions/${esc(sg.session_slug)}.html#corner-${sg.n}-lap-${sg.lap}`;
    h += `<tr><td><b>${esc(c ? c.label : 'T' + sg.n)}</b></td><td>${sg.time.toFixed(3)}</td><td>${multi ? badge(sg.driver || driver) + ' ' : ''}<a href="${href}">${esc(s ? s.session_type : '')} ${esc(dShort(sg.date))} · lap ${sg.lap}</a></td><td class="${dv != null && Math.abs(dv) > 3 ? 'cl' : 'mut'}">${dv == null ? '–' : sgn(dv, 1)}</td></tr>`;
  });
  return h + '</table></div>';
}
function vRow(label, sp, time, driver, car, sub, srcKey, srcSt, kind, ok = true, why = '') {
  const open = LB.src.has(srcKey);
  return `<div class="lbv${curCls(sp)}"><span><span class="vl">${esc(label)}</span><button type="button" class="pill" data-src="${esc(srcKey)}" ${specAttr(sp)} title="Where each corner segment comes from" style="margin-left:4px">sources ${open ? '▴' : '▾'}</button></span><span class="t">${fmt(time)}</span><span>${badge(driver)} <span class="mut">${esc(shortCar(car))}</span></span><span class="mut">${esc(sub)}</span>${lbBtns(sp, ok, why)}</div>${open ? srcTable(srcSt, driver, kind) : ''}`;
}
const grp = (key, title, count, body) => `<div class="lbg"><div class="lbgh" data-tg="${key}"><span class="car2">${LB.exp.has(key) ? '▾' : '▸'}</span><h3>${esc(title)}</h3><span class="mut">${count}</span></div>${LB.exp.has(key) ? `<div class="lbgc">${body}</div>` : ''}</div>`;

function lbBody() {
  const terms = lbTerms(), car = lbCar(), searching = terms.length > 0;
  const carOk = c => !LB.same || c === car, drvOk = d => DRV === '' || d === DRV;
  const refOk = r => carOk(r.car) && drvOk(r.driver) && lbHit([r.driver, r.car, r.car_class, r.session_type, r.date, (r.tags || []).join(' '), fmt(r.time), r.kind ? VLAB[r.kind] : ''].join(' ').toLowerCase(), terms);
  let h = '';
  if (DRV !== '') {
    const ss = sessionsOf(DRV);
    h += `<div class="lbopen"><b style="color:var(--fg)">Open ${esc(DRV)}'s sessions on this track:</b> ` + (ss.length ? ss.map(s => s.slug === D.slug ? `<span class="dim" style="margin-right:12px">${esc(dShort(s.date))} ${esc(s.session_type)} (this page)</span>` : `<a href="../sessions/${esc(s.slug)}.html">${esc(dShort(s.date))} ${esc(s.session_type)} · ${esc(shortCar(s.car))}</a>`).join('') : '<span class="dim">none</span>') + '</div>';
  }
  // 1 · best laps
  const pbs = ALLREFS.filter(r => !r.stitched && refOk(r)).sort((a, b) => a.time - b.time);
  h += grp('g1', 'Best laps', `${pbs.length} · each driver's personal best per car on this track`, pbs.length ? pbs.map(r => {
    const sp = {t: 'ref', r}, tg = (r.tags || []).filter(t => !t.endsWith("'s best")).join(' · ');
    return `<div class="lbv${curCls(sp)}"><span><span class="tagc">${esc(tg || 'Personal best')}</span></span><span class="t">${fmt(r.time)}</span><span>${badge(r.driver)} <span class="mut">${esc(shortCar(r.car))}</span></span><span class="mut">${esc(dShort(r.date))} ${esc(r.session_type)} · lap ${esc(r.lap)}</span>${lbBtns(sp)}</div>`;
  }).join('') : '<div class="lbempty">No best laps match.</div>');
  // 2 · optimal laps
  const alltime = ALLREFS.filter(r => r.stitched && r.kind === 'alltime' && refOk(r)).sort((a, b) => a.time - b.time);
  const ults = DRV === '' ? ALLREFS.filter(r => r.stitched && r.kind === 'ultimate' && refOk(r)).sort((a, b) => a.time - b.time) : [];
  const sopt = SESS.filter(s => s.optimal != null && carOk(s.car) && drvOk(s.driver) && lbHit([s.driver, s.car, s.session_type, s.date, s.setup_name || '', 'optimal session', fmt(s.optimal)].join(' ').toLowerCase(), terms)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  let g2 = `<div class="lbs">Optimal · all-time · per driver and car · ${alltime.length}</div>` + (alltime.map(r => vRow(VLAB.alltime, {t: 'ref', r}, r.time, r.driver, r.car, `best corners of all sessions · ${dShort(r.date)}`, 'a:' + r.id, r.stitched, 'alltime')).join('') || '<div class="lbempty">none</div>');
  g2 += `<div class="lbs">Optimal · session · best corners within one session · ${sopt.length}</div>` + (sopt.map(s => {
    const sp = {t: 'opt', slug: s.slug}, data = XLOAD[s.slug] && window.__LAPS && window.__LAPS[s.slug];
    return vRow(VLAB.session, sp, s.optimal, s.driver, s.car, `${dShort(s.date)} ${s.session_type}${s.best != null ? ' · best lap ' + fmt(s.best) + ' (' + sgn(s.optimal - s.best) + ')' : ''}`, 's:' + s.slug, s.slug === D.slug ? D.optimal && D.optimal.stitched : (data && data.optimal ? data.optimal.stitched : null), 'session', s.has_laps !== false || s.slug === D.slug, 'no laps file for this session');
  }).join('') || '<div class="lbempty">none (needs at least two clean laps in a session)</div>');
  g2 += `<div class="lbs">Ultimate · all drivers · best corners of anyone in the car · ${ults.length}</div>` + (ults.map(r => vRow(VLAB.ultimate, {t: 'ref', r}, r.time, 'All drivers', r.car, 'best segment of every corner by any driver', 'u:' + r.id, r.stitched, 'ultimate')).join('') || `<div class="lbempty">${DRV !== '' ? 'hidden while a single driver is selected' : 'none (needs at least two drivers with this car)'}</div>`);
  h += grp('g2', 'Optimal laps', `${alltime.length + sopt.length + ults.length} · virtual laps built from the best corner segments (not driven)`, g2);
  // 3 · all laps: driver > session > lap
  let g3 = '', nl = 0;
  for (const d of DRIVERS.filter(drvOk)) {
    let sh = '', ns = 0;
    for (const s of sessionsOf(d)) {
      if (!carOk(s.car)) continue;
      const shay = [s.driver, s.car, s.session_type, s.date, s.setup_name || ''].join(' ').toLowerCase(), sHit = lbHit(shay, terms);
      const vs = (s.laps || []).filter(l => l.valid), mins = (s.laps || [])[0] && (s.laps[0].sectors || []).map((_, q) => Math.min(...vs.map(l => (l.sectors || [])[q]).filter(v => v != null)));
      const laps = (s.laps || []).filter(l => sHit || lbHit(`lap ${l.lap} ${fmt(l.time)} ${(l.flags || []).join(' ')} ${l.valid ? '' : 'invalid'}`.toLowerCase(), terms));
      if (!sHit && !laps.length) continue;
      ns++; nl += laps.length;
      const key = 's:' + s.slug + ':t', open = LB.exp.has(key) || searching, same = s.car === car;
      sh += `<div class="lbsh" data-tg="${key}"><span class="car2">${open ? '▾' : '▸'}</span><span class="tt">${esc(dShort(s.date))} · ${esc(s.session_type)}</span><span class="${same ? 'mut' : ''}" style="${same ? '' : 'color:var(--warn)'}">${esc(shortCar(s.car))}</span><span class="mut">best ${fmt(s.best)}${s.optimal != null ? ' · optimal ' + fmt(s.optimal) : ''}${s.setup_name ? ' · setup ' + esc(s.setup_name) : ''} · ${(s.laps || []).length} laps</span>${s.has_laps === false ? '<span class="cl">no laps file</span>' : ''}</div>`;
      if (open) sh += laps.map(l => {
        const sp = {t: 'lap', slug: s.slug, lap: l.lap}, db = dBest[s.driver + '|' + s.car], dl = db != null ? l.time - db : null, ok = s.has_laps !== false || s.slug === D.slug;
        return `<div class="lbl${l.valid ? '' : ' inv'}${curCls(sp)}"><span class="n">${esc(l.lap)}</span><span class="t">${fmt(l.time)}</span><span class="d">${dl == null ? '' : Math.abs(dl) < 5e-4 ? '<span class="cb">best</span>' : '+' + dl.toFixed(3)}</span><span class="sc">${(l.sectors || []).map((v, q) => `<span class="${mins && Math.abs(v - mins[q]) < 5e-4 && l.valid ? 'p' : ''}" title="S${q + 1}">${v.toFixed(3)}</span>`).join('')}</span><span class="fl">${(l.flags || []).length ? l.flags.map(esc).join(' · ') : '<span class="dim">valid</span>'}</span>${lbBtns(sp, ok, 'no laps file for this session')}</div>`;
      }).join('');
    }
    if (!ns) continue;
    const key = 'd:' + d, open = LB.exp.has(key) || searching, bests = Object.keys(dBest).filter(k => k.startsWith(d + '|') && (!LB.same || k === d + '|' + car));
    g3 += `<div class="lbd"><div class="lbdh" data-tg="${key}"><span class="car2">${open ? '▾' : '▸'}</span>${badge(d)}<span class="mut" style="font-weight:400">${ns} session${ns > 1 ? 's' : ''}${bests.length ? ' · best ' + fmt(Math.min(...bests.map(k => dBest[k]))) : ''}</span></div>${open ? sh : ''}</div>`;
  }
  h += grp('g3', 'All laps', `${nl} laps · driver › session › lap · Δ is to that driver's best with the same car`, g3 || '<div class="lbempty">No laps match.</div>');
  return h;
}
function lbCur() {
  const one = (w, i, cls) => `<span><span class="${cls}">${w}</span> ${badge(INFO[i].driver)} <b>${esc(lapShort(i))} · ${fmt(INFO[i].time)}</b> <span class="mut">${INFO[i].virtual ? 'virtual lap' : esc(INFO[i].session_type + ' ' + dShort(INFO[i].date))} · ${esc(shortCar(INFO[i].car))}</span></span>`;
  const g = INFO[A].time - INFO[B].time;
  return one('YOU', A, 'cy') + one('REF', B, 'cr') + `<span>Δ <b style="color:${g > 0.0005 ? 'var(--loss)' : g < -0.0005 ? 'var(--gain)' : 'var(--fg)'}">${Math.abs(g) < 5e-4 ? '0.000' : sgn(g)}</b>${INFO[A].car !== INFO[B].car ? ' <span style="color:var(--warn)">⚠ different cars</span>' : ''}</span>`;
}
function lbSync() {
  if (!LB.open) return;
  const b = $('lbb'), st = b ? b.scrollTop : 0;
  const sg = $('lbseg'); if (sg) sg.innerHTML = segHTML();
  const lbl = $('lbsamel'); if (lbl) lbl.textContent = `Same car as You (${shortCar(lbCar())})`;
  $('lbcur').innerHTML = lbCur();
  if (b) { b.innerHTML = lbBody(); b.scrollTop = st; }
  $('lbf').innerHTML = `<span>${LB.err ? `<span class="err2">${esc(LB.err)}</span>` : esc(LB.msg || 'Pick any lap as You or Ref: laps of other sessions load on demand.')}</span><span style="margin-left:auto"><kbd>Esc</kbd> close · <kbd>L</kbd> open</span>`;
}
function openBrowser(which) {
  LB.focus = which || 'A'; LB.open = true; LB.err = '';
  if (!LB.init) {   // default expansion: the drivers (and the current session) of You and Ref
    LB.init = true;
    for (const i of [A, B]) { if (INFO[i].src === 'session' || INFO[i].src === 'xs') { LB.exp.add('d:' + INFO[i].driver); LB.exp.add('s:' + (INFO[i].slug || D.slug) + ':t'); } else if (!INFO[i].virtual) LB.exp.add('d:' + INFO[i].driver); }
    LB.exp.add('d:' + INFO[A].driver); LB.exp.add('d:' + INFO[B].driver);
  }
  const el = $('lb');
  el.innerHTML = `<div class="lbp" role="dialog" aria-label="Browse all laps"><div class="lbh"><h2>Browse laps</h2><input class="inp" id="lbq" type="search" placeholder="Search driver, car, session, lap time…" value="${esc(LB.q)}"><span id="lbseg"></span><label class="lbtgl"><input type="checkbox" id="lbsame" ${LB.same ? 'checked' : ''}><span id="lbsamel"></span></label><button class="btn lbx" id="lbx" type="button" title="Close (Esc)">✕</button></div><div class="lbcur" id="lbcur"></div><div class="lbb" id="lbb"></div><div class="lbf" id="lbf"></div></div>`;
  el.hidden = false; closeDD();
  lbSync();
  $('lbq').focus();
}
function closeBrowser() { LB.open = false; $('lb').hidden = true; }
(function () {
  const el = $('lb');
  el.addEventListener('click', async e => {
    if (e.target === el || e.target.closest('#lbx')) { closeBrowser(); return; }
    const sg = e.target.closest('[data-drv]'); if (sg) { DRV = sg.dataset.drv; lbSync(); return; }
    const tg = e.target.closest('[data-tg]');
    if (tg) { const k = tg.dataset.tg; if (LB.exp.has(k)) LB.exp.delete(k); else LB.exp.add(k); lbSync(); return; }
    const sr = e.target.closest('[data-src]');
    if (sr) {
      const k = sr.dataset.src; if (LB.exp && LB.src.has(k)) LB.src.delete(k); else { LB.src.add(k); if (sr.dataset.t === 'opt') { lbSync(); await loadSessLaps(sr.dataset.slug); } }
      lbSync(); return;
    }
    const bt = e.target.closest('[data-w]'); if (!bt || bt.disabled) return;
    const sp = bt.dataset.t === 'lap' ? {t: 'lap', slug: bt.dataset.slug, lap: +bt.dataset.lap} : bt.dataset.t === 'opt' ? {t: 'opt', slug: bt.dataset.slug} : {t: 'ref', r: ALLREFS.find(r => r.id === bt.dataset.id)};
    LB.err = ''; LB.msg = 'Loading…'; lbSync();
    const i = await lapIndexFor(sp);
    if (i < 0) { LB.err = 'Could not load that lap (is the sessions/…laps.js file next to the page?).'; lbSync(); return; }
    LB.msg = `${bt.dataset.w === 'A' ? 'You' : 'Ref'} = ${lapName(i)}`;
    pick(bt.dataset.w, i);   // also refreshes this panel
  });
  el.addEventListener('input', e => { if (e.target.id === 'lbq') { LB.q = e.target.value; lbSync(); } });
  el.addEventListener('change', e => { if (e.target.id === 'lbsame') { LB.same = e.target.checked; lbSync(); } });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && LB.open) { closeBrowser(); e.preventDefault(); return; }
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'l' || e.key === 'L') && !LB.open) { openBrowser(e.shiftKey ? 'B' : 'A'); e.preventDefault(); }
  });
})();
