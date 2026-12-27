
// ================================================================ channels worksheet (lazy full-rate channel files)
const CHD = {meta: [], loading: null, ok: false, refOk: false};
function loadScript(src) { return new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = () => res(true); s.onerror = () => { s.remove(); res(false); }; document.head.appendChild(s); }); }
function chEnsure() {
  if (CHD.loading) return CHD.loading;
  return CHD.loading = (async () => {
    // only request files that exist: meta.has_channels (session file) and TRACK_REFS.has_channels (reference laps) are written by the backend
    CHD.ok = M.has_channels === false ? false : await loadScript(`../sessions/${D.slug}.channels.js`);
    CHD.refOk = TREF.has_channels === false || !REFS.length ? false : await loadScript(`../refs/track-${M.track_id}.channels.js`);
    const g = window.__CH || {}, own = g[D.slug], rf = g['track-' + M.track_id], seen = new Set();
    CHD.meta = []; CHD.step = {};
    for (const src of [own, rf]) for (const m of ((src && src.meta) || [])) if (!seen.has(m.name)) { seen.add(m.name); CHD.meta.push(m); if (m.step) CHD.step[m.name] = m.step; }
    CHD.constant = (own && own.constant) || {};
    CHD.loaded = true;
  })();
}
const CORE = [
  ['v', 'Speed', 'km/h', 'Car speed over the ground.'],
  ['thr', 'Throttle', '%', 'Throttle pedal position: 0 = off, 100 = flat out.'],
  ['brk', 'Brake', '%', 'Brake pedal position: 0 = off, 100 = full pressure.'],
  ['str', 'Steering angle', '°', 'Steering wheel angle in degrees. The sign shows the turning direction (iRacing convention); 0 = straight ahead.'],
  ['gear', 'Gear', '', 'Selected gear (0 = neutral, -1 = reverse).'],
  ['rpm', 'RPM', 'rpm', 'Engine speed in revolutions per minute.'],
  ['latg', 'Lateral acceleration', 'g', 'Sideways acceleration in g; the sign shows the side (compare with the steering trace). 1 g = the car pulling sideways as hard as gravity pulls down.'],
  ['longg', 'Longitudinal acceleration', 'g', 'Acceleration along the car in g: positive = accelerating, negative = braking.'],
  ['gcomb', 'Combined g', 'g', 'Total g-force in the horizontal plane (lateral and longitudinal combined): how hard the tyres are working.'],
  ['slip', 'Body slip (car drift angle)', '°', 'Angle between where the car points and where it is actually travelling. Near 0 = gripping; a few degrees = sliding; large = spinning. This is the whole car, not the tyre slip angle.'],
  ['under', 'Understeer indicator', '°', 'Degrees the front wheels are turned beyond what the car actually turned. Positive = understeer (front pushes wide), negative = oversteer. A rough estimate (steering ratio and wheelbase are generic unless the setup has them): compare corners, not absolute numbers.'],
  ['kerb', 'Kerb contact (0/1)', '', '1 while a tyre is on a kerb.'],
  ['ffb', 'FFB clipping (0/1)', '', '1 while the force feedback is at its maximum and fine detail is lost.']]
  .filter(([k]) => S.some(s => s[k])).map(([k, d, u, ds]) => ({name: 'main:' + k, label: d, unit: u, desc: ds, category: 'Core', kind: ['gear', 'kerb', 'ffb'].includes(k) ? 'int' : 'float'}));
const CATS = ['Core', 'Inputs', 'Vehicle dynamics', 'Engine & powertrain', 'Tyres', 'Suspension & aero', 'Brakes & driver aids', 'Hybrid & ERS', 'Force feedback', 'Weather & track', 'Timing & delta', 'Session & flags', 'Pit', 'System', 'Derived'];
const allMeta = () => CORE.concat((CHD.meta || []).map(m => Object.assign({label: m.name}, m)));
const metaOf = name => allMeta().find(m => m.name === name);
const isStepKind = m => !!m && ['bitfield', 'bool', 'enum', 'int'].includes(m.kind);
// channel files of OTHER sessions (laps picked from the lap browser) load lazily, one per session, and only if the session has one
const chXs = {};
function chEnsureXs(slug) {
  if (chXs[slug]) return chXs[slug];
  const si = (TREF.sessions || []).find(q => q.slug === slug);
  return chXs[slug] = (!si || si.has_channels === false ? Promise.resolve(false) : loadScript(`../sessions/${slug}.channels.js`)).then(ok => {
    const d = (window.__CH || {})[slug];
    if (ok && d) { const seen = new Set((CHD.meta || []).map(m => m.name)); for (const m of d.meta || []) if (!seen.has(m.name)) { seen.add(m.name); CHD.meta.push(m); if (m.step && CHD.step) CHD.step[m.name] = m.step; } }
    return !!(ok && d);
  });
}
function chPairLoad() {   // after You / Ref changed: make sure the channel files of the sessions involved are loaded, then redraw the channel charts
  const slugs = [...new Set([A, B].filter(i => INFO[i].src === 'xs').map(i => INFO[i].slug))].filter(sl => !chXs[sl]);
  if (!slugs.length || (!CHD.loading && !SH.channels.built)) return;
  Promise.all([chEnsure()].concat(slugs.map(chEnsureXs))).then(() => { dirty(c => c.sheet === 'channels' || c.id === 'traces'); if (SH.channels.built) { SH.channels.browser(); SH.channels.controls(); } flush(); });
}
function chLapNote() {   // why a lap has no channel data
  const out = [];
  for (const [who, i] of [['You', A], ['Ref', B]]) {
    const l = INFO[i];
    if (l.virtual) out.push(`${who}: ${vlabel(i)} is a virtual lap (joined from segments): only the core channels exist.`);
    else if (l.src === 'norm') out.push(`${who}: a normal lap has only the core channels.`);
    else if (l.src === 'xs' && !chLap(i)) out.push(`${who}: channels not available for this lap (${chXs[l.slug] ? 'the session has no channel file' : 'loading the session’s channel file…'}).`);
    else if (l.src === 'ref' && CHD.loaded && !chLap(i)) out.push(`${who}: channels not available for this lap.`);
  }
  return out.length ? `<div style="color:var(--warn);margin-top:6px">${out.map(esc).join('<br>')}</div>` : '';
}
function chLap(i) {
  const g = window.__CH || {}, inf = INFO[i];
  if (inf.src === 'session') { const d = g[D.slug]; return d && d.laps && d.laps[String(inf.lap)] ? {step: d.step || 5, cols: d.laps[String(inf.lap)]} : null; }
  if (inf.src === 'xs') { const d = g[inf.slug]; return d && d.laps && d.laps[String(inf.lap)] ? {step: d.step || 5, cols: d.laps[String(inf.lap)]} : null; }
  const d = g['track-' + M.track_id]; if (!d || !d.laps) return null;   // reference laps: laps[<ref id>] = {channel: [...]}; virtual laps have no channel data
  const lp = d.laps[inf.id]; return lp ? {step: d.step || 5, cols: lp} : null;
}
function chGet(i, name) {
  if (name.startsWith('main:')) { const a = S[i][name.slice(5)]; return a ? {y: a, step: STEP} : null; }
  const l = chLap(i); if (!l) return null;
  if (l.cols[name]) return {y: l.cols[name], step: (CHD.step && CHD.step[name]) || l.step};
  const own = INFO[i].src === 'xs' ? (window.__CH || {})[INFO[i].slug] : INFO[i].src === 'session' ? (window.__CH || {})[D.slug] : null;
  const cv = own && own.constant ? own.constant[name] : undefined;   // channels that never change in the session are stored once
  if (typeof cv === 'number' && isFinite(cv)) return {y: new Array(Math.ceil(L / l.step) + 1).fill(cv), step: l.step};
  return null;
}
function chSeries(i, names) {
  const l = chLap(i); if (!l) return null; const low = names.map(n => n.toLowerCase()), out = [];
  for (const k of Object.keys(l.cols)) if (low.includes(k.toLowerCase())) { const st = (CHD.step && CHD.step[k]) || l.step; out.push({name: k, x: l.cols[k].map((_, q) => q * st), y: l.cols[k]}); }
  return out;
}
const shortLbl = m => { const s = (m.label || m.name) + (m.unit ? ` (${m.unit})` : ''); return s.length > 24 ? s.slice(0, 23) + '…' : s; };
const CHS = {mode: 'strip', strips: [], xy: {x: 'main:v', y: 'main:latg', c: 'main:thr', ref: true}, hist: {ch: 'main:v', tf: 'raw', bins: 30}, drv: []};
{
  const first = ['main:v', 'main:brk', 'main:latg'].filter(n => CORE.some(c => c.name === n)); CHS.strips = first.slice(0, 2);
  try { const sv = JSON.parse(localStorage.getItem('ibt-ch-last') || 'null'); if (sv && sv.strips) Object.assign(CHS, sv); } catch (e) {}
}
const persistCH = () => { try { localStorage.setItem('ibt-ch-last', JSON.stringify(CHS)); } catch (e) {} };
function layoutsGet() { try { return JSON.parse(localStorage.getItem('ibt-ch-layouts-v1') || '{}') || {}; } catch (e) { return {}; } }
function layoutsSet(o) { try { localStorage.setItem('ibt-ch-layouts-v1', JSON.stringify(o)); } catch (e) {} }
function chRow(name) {
  const m = metaOf(name) || {name, label: name}, a = chGet(A, name), b = chGet(B, name); if (!a && !b) return null;
  const mk = g => g ? {x: g.y.map((_, k) => k * g.step), y: g.y, step: g.step} : null;
  return {key: 'ch:' + name, label: shortLbl(m), h: 1, step: isStepKind(m), get: () => [mk(a), mk(b)]};
}
HOOK.extraRows = () => CHS.drv.map(chRow).filter(Boolean);
const optHTML = (sel, none) => (none ? `<option value="">${none}</option>` : '') + CATS.map(c => { const ms = allMeta().filter(m => (m.category || 'Other') === c); return ms.length ? `<optgroup label="${esc(c)}">${ms.map(m => `<option value="${esc(m.name)}" ${m.name === sel ? 'selected' : ''}>${esc(m.label || m.name)}${m.unit ? ' (' + esc(m.unit) + ')' : ''}</option>`).join('')}</optgroup>` : ''; }).join('') + (() => { const ms = allMeta().filter(m => m.category && !CATS.includes(m.category)); return ms.length ? `<optgroup label="Other">${ms.map(m => `<option value="${esc(m.name)}" ${m.name === sel ? 'selected' : ''}>${esc(m.label || m.name)}</option>`).join('')}</optgroup>` : ''; })();

defSheet('channels', 'Channels', () =>
  PNL('chbr', 'chbr', 'Channel browser', {cls: 'side', body: '<div class="chb"><input type="search" id="chq" placeholder="Search name, unit, description…"><div id="chnote" class="hint" style="padding:6px 0"></div><div id="chlist"></div></div>'}) +
  PNL('chmain', 'chmain', 'Channel workbench', {pl: '<select class="inp" id="chlay" style="width:130px;padding:2px 6px"></select><input class="inp" id="chlayn" placeholder="layout name" style="width:110px;padding:2px 6px"><button class="pill" id="chsave">Save</button><button class="pill" id="chdel">Delete</button>', pb: 'nopad',
    body: `<div style="display:flex;flex-direction:column;height:100%"><div class="chtab" id="chmodes"><button class="pill" data-m="strip">Strips · you vs ref</button><button class="pill" data-m="xy">X-Y scatter</button><button class="pill" data-m="hist">Histogram</button></div><div class="chtab" id="chctl" style="min-height:36px"></div><div id="chviews" style="flex:1;min-height:0;position:relative;overflow:auto"><div id="chv-strip" class="cw" style="height:100%">${'<div class="gd" id="chstrip"></div><div class="cur"></div>'}</div><div id="chv-xy" class="cw" style="display:none"><div class="gd" id="chxy"></div></div><div id="chv-hist" class="cw" style="display:none"><div class="gd" id="chhist"></div></div></div></div>`}),
  {
    init() {
      $('chq').addEventListener('input', () => this.browser());
      $('chlist').addEventListener('click', e => {
        const d = e.target.closest('[data-d]'); if (d) { if (!CHS.drv.includes(d.dataset.d)) CHS.drv.push(d.dataset.d); persistCH(); this.controls(); CH.traces.dirty = true; return; }
        const it = e.target.closest('.chi'); if (!it) return; const n = it.dataset.n;
        if (CHS.mode === 'xy') { CHS.xy.y = n; } else if (CHS.mode === 'hist') { CHS.hist.ch = n; } else { if (!CHS.strips.includes(n)) CHS.strips.push(n); }
        persistCH(); this.controls(); dirty(c => c.id.startsWith('ch') && c.sheet === 'channels'); flush();
      });
      $('chmodes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { CHS.mode = b.dataset.m; persistCH(); this.mode(); } });
      $('chctl').addEventListener('click', e => {
        const b = e.target.closest('button[data-act]'); if (!b) return; const i = +b.dataset.i, act = b.dataset.act, arr = b.dataset.l === 'drv' ? CHS.drv : CHS.strips;
        if (act === 'rm') arr.splice(i, 1); else if (act === 'l' && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; else if (act === 'r' && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
        persistCH(); this.controls(); dirty(c => c.id === 'chstrip' || c.id === 'traces'); flush();
      });
      $('chctl').addEventListener('change', e => {
        const t = e.target, k = t.dataset.k; if (!k) return;
        if (k === 'x') CHS.xy.x = t.value; else if (k === 'y') CHS.xy.y = t.value; else if (k === 'c') CHS.xy.c = t.value; else if (k === 'ref') CHS.xy.ref = t.checked; else if (k === 'hch') CHS.hist.ch = t.value; else if (k === 'htf') CHS.hist.tf = t.value; else if (k === 'hb') CHS.hist.bins = clamp(+t.value || 30, 5, 120);
        persistCH(); dirty(c => c.id === 'chxy' || c.id === 'chhist'); flush();
      });
      $('chsave').onclick = () => { const n = $('chlayn').value.trim(); if (!n) return; const o = layoutsGet(); o[n] = JSON.parse(JSON.stringify(CHS)); layoutsSet(o); this.layouts(n); };
      $('chdel').onclick = () => { const n = $('chlay').value; if (!n) return; const o = layoutsGet(); delete o[n]; layoutsSet(o); this.layouts(''); };
      $('chlay').onchange = () => { const n = $('chlay').value, o = layoutsGet(); if (n && o[n]) { Object.assign(CHS, JSON.parse(JSON.stringify(o[n]))); persistCH(); $('chlayn').value = n; this.controls(); this.mode(); CH.traces.dirty = true; } };
      this.layouts(''); this.browser(); this.mode();
    },
    layouts(sel) { const o = layoutsGet(); $('chlay').innerHTML = '<option value="">Layouts…</option>' + Object.keys(o).map(k => `<option ${k === sel ? 'selected' : ''}>${esc(k)}</option>`).join(''); },
    onPair() { if (this.built) { this.controls(); } },
    onOpen() { chPairLoad(); chEnsure().then(() => { if (!this.built) return; this.browser(); this.controls(); dirty(c => c.sheet === 'channels' || c.id === 'traces'); flush(); }); this.browser(); this.controls(); },
    mode() {
      $('chmodes').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === CHS.mode));
      for (const m of ['strip', 'xy', 'hist']) $('chv-' + m).style.display = m === CHS.mode ? '' : 'none';
      this.controls(); dirty(c => c.sheet === 'channels'); observeAll(); requestAnimationFrame(() => { flush(); afterResize(); });
    },
    browser() {
      if (!this.built) return;
      const q = ($('chq').value || '').toLowerCase().trim(), ms = allMeta().filter(m => !q || (m.name + ' ' + (m.label || '') + ' ' + (m.unit || '') + ' ' + (m.desc || '') + ' ' + (m.category || '')).toLowerCase().includes(q));
      $('chnote').innerHTML = esc(CHD.loaded ? (CHD.ok ? `${CHD.meta.length} full-rate channels from the channel file` : 'The detailed channel data for this session is missing, so only the main channels are shown.') : 'Loading full-rate channel file…') + chLapNote();
      const groups = CATS.concat([...new Set(ms.map(m => m.category).filter(c => c && !CATS.includes(c)))]);
      $('chlist').innerHTML = groups.map(c => { const g = ms.filter(m => (m.category || 'Other') === c); if (!g.length) return ''; return `<details ${q || c === 'Core' ? 'open' : ''}><summary>${esc(c)} · ${g.length}</summary>${g.map(m => `<div class="chi" data-n="${esc(m.name)}" title="${esc(m.desc || '')}"><span><b style="font-weight:550">${esc(m.label || m.name)}</b> <small>${esc(m.unit || '')}${m.kind && m.kind !== 'float' ? ' · ' + esc(m.kind) : ''}</small></span><button class="pill" data-d="${esc(m.name)}" title="Add to Driver worksheet › More channels" style="padding:0 6px">Driver</button>${m.desc ? `<em>${esc(m.desc)}</em>` : ''}</div>`).join('')}</details>`; }).join('');
    },
    controls() {
      if (!this.built) return;
      const nm = n => { const m = metaOf(n); return m ? shortLbl(m) : n; };
      const chips = (arr, l) => arr.map((n, i) => `<span>${esc(nm(n))}<button data-act="l" data-l="${l}" data-i="${i}" title="Move up">◀</button><button data-act="r" data-l="${l}" data-i="${i}" title="Move down">▶</button><button data-act="rm" data-l="${l}" data-i="${i}" title="Remove">✕</button></span>`).join('');
      let h = '';
      if (CHS.mode === 'strip') h = `<span class="hint" style="padding:0">Click channels in the browser to add strips. Shared cursor and zoom with the Driver worksheet.</span>${chLapNote()}<div class="stlist" style="padding:0">${chips(CHS.strips, 'st') || '<span class="mut">no strips yet</span>'}</div>` + (CHS.drv.length ? `<span class="hint" style="padding:0 0 0 12px">On Driver › More channels:</span><div class="stlist" style="padding:0">${chips(CHS.drv, 'drv')}</div>` : '');
      else if (CHS.mode === 'xy') h = `<label class="mut">X <select class="inp" data-k="x" style="width:170px">${optHTML(CHS.xy.x)}</select></label><label class="mut">Y <select class="inp" data-k="y" style="width:170px">${optHTML(CHS.xy.y)}</select></label><label class="mut">Colour <select class="inp" data-k="c" style="width:170px">${optHTML(CHS.xy.c, 'none')}</select></label><label class="mut"><input type="checkbox" data-k="ref" ${CHS.xy.ref ? 'checked' : ''}> include reference</label><span class="hint">Click a channel in the browser to set Y.</span>`;
      else h = `<label class="mut">Channel <select class="inp" data-k="hch" style="width:190px">${optHTML(CHS.hist.ch)}</select></label><label class="mut">Transform <select class="inp" data-k="htf" style="width:170px">${[['raw', 'raw value'], ['d', 'rate of change (per second)'], ['abs', 'absolute value']].map(([v, t]) => `<option value="${v}" ${CHS.hist.tf === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label class="mut">Bins <input class="inp" data-k="hb" type="number" min="5" max="120" value="${CHS.hist.bins}" style="width:64px"></label><span class="hint">e.g. shock deflection with “rate of change” = shock velocity histogram.</span>`;
      $('chctl').innerHTML = h;
    }
  });
function chPoints(i, name, tf) {
  const g = chGet(i, name); if (!g) return null;
  if (tf === 'abs') return {y: g.y.map(v => v == null ? null : Math.abs(v)), step: g.step};
  if (tf === 'd') { const t = S[i].t, tt = m => t[clamp(Math.round(m / STEP), 0, t.length - 1)], n = g.y.length, o = new Array(n).fill(null); for (let k = 1; k < n - 1; k++) { const dt = tt((k + 1) * g.step) - tt((k - 1) * g.step); if (dt > 0 && g.y[k + 1] != null && g.y[k - 1] != null) o[k] = (g.y[k + 1] - g.y[k - 1]) / dt; } return {y: o, step: g.step}; }
  return g;
}
const stripState = {};
reg('chstrip', 'channels', gd => {
  const rows = CHS.strips.map(chRow).filter(Boolean), cw = gd.parentNode, pb = $('chviews');
  if (!rows.length) { Plotly.purge(gd); gd.innerHTML = '<div class="empty"><h4>No strips</h4>Pick channels from the browser on the left to stack them here, you vs reference, with the same cursor and zoom as the Driver worksheet.' + chLapNote() + '</div>'; return; }
  if (gd.innerHTML.includes('empty')) gd.innerHTML = '';
  cw.style.height = Math.max(pb.clientHeight, rows.length * 92 + 70) + 'px';
  const tot = rows.length, gap = .012, use = 1 - gap * (tot - 1), h = use / tot, x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L;
  const lay = Object.assign({}, BASEL, {margin: {l: 74, r: 16, t: 12, b: 34}, hovermode: false, dragmode: MOBILE ? false : 'zoom', shapes: []});
  let yT = 1; rows.forEach((r, i) => { lay[i ? 'yaxis' + (i + 1) : 'yaxis'] = Object.assign({domain: [yT - h, yT], title: ttl(r.label, 8), fixedrange: true, nticks: 4}, AX); const yr = yRangeRow(r, x0, x1); if (yr) lay[i ? 'yaxis' + (i + 1) : 'yaxis'].range = yr; yT -= h + gap; });
  lay.xaxis = Object.assign({}, AX, {anchor: 'y' + (tot > 1 ? tot : ''), range: [x0, x1], title: ttl('Distance (m)', 4), fixedrange: MOBILE});
  const tr = []; stripState.rows = rows;
  rows.forEach((r, i) => tr.push(...pairLines(r.get(), i ? 'y' + (i + 1) : 'y', r.step ? 'hv' : 'linear')));
  P('chstrip', tr, lay);
}, {cur: true, redraw: [],
  bind(gd) { gd.on('plotly_relayout', ev => { let r = null; if (ev['xaxis.range']) r = ev['xaxis.range']; else if (ev['xaxis.range[0]'] !== undefined) r = [ev['xaxis.range[0]'], ev['xaxis.range[1]']]; if (ev['xaxis.autorange']) { if (xRange) { xRange = null; view = {t: 'lap'}; rangeApply(); } Plotly.relayout(gd, {'xaxis.range': [0, L]}); return; } if (!r) return; if (xRange && Math.abs(r[0] - xRange[0]) < .5 && Math.abs(r[1] - xRange[1]) < .5) return; xRange = [Math.max(0, r[0]), Math.min(L, r[1])]; view = {t: 'free'}; rangeApply(); }); },
  onRange(gd) { if (!gd._fullLayout || !gd.data) return; const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L, u = {'xaxis.range': [x0, x1]}; (stripState.rows || []).forEach((r, i) => { const yr = yRangeRow(r, x0, x1); if (yr) u[(i ? 'yaxis' + (i + 1) : 'yaxis') + '.range'] = yr; }); Plotly.relayout(gd, u); }});
reg('chxy', 'channels', gd => {
  const X = CHS.xy, names = [X.x, X.y, X.c].filter(Boolean);
  const mkPts = i => { const gs = names.map(n => chGet(i, n)); if (gs.some(g => !g)) return null; const x = [], y = [], c = [], m = []; for (let mm = 0; mm < L; mm += 5) { const v = gs.map(g => g.y[Math.round(mm / g.step)]); if (v.some(q => q == null || !isFinite(q))) continue; x.push(v[0]); y.push(v[1]); if (X.c) c.push(v[2]); m.push(mm); } return {x, y, c, m}; };
  const pa = mkPts(A), pb = X.ref ? mkPts(B) : null, mx = metaOf(X.x) || {name: X.x}, my = metaOf(X.y) || {name: X.y}, mc = X.c ? metaOf(X.c) : null;
  if (!pa) { Plotly.purge(gd); gd.innerHTML = '<div class="empty"><h4>Channel not available for this lap</h4>Choose other channels (the full-rate channel file may still be loading or not exist for this lap).</div>'; return; }
  if (gd.innerHTML.includes('empty')) gd.innerHTML = '';
  const cmin = X.c ? Math.min(...pa.c.concat(pb ? pb.c : [])) : 0, cmax = X.c ? Math.max(...pa.c.concat(pb ? pb.c : [])) : 1;
  const trace = (p, sym, col, who) => ({type: 'scatter', mode: 'markers', x: p.x, y: p.y, customdata: p.m, name: who, marker: Object.assign({size: 6, symbol: sym, opacity: .8}, X.c ? {color: p.c, cmin, cmax, colorscale: 'Viridis', showscale: who === 'You', colorbar: {thickness: 9, len: .7, title: {text: mc ? shortLbl(mc) : '', side: 'right'}, tickfont: {size: 10}}} : {color: col}), hovertemplate: `${who} · %{customdata} m<br>${esc(mx.label || mx.name)} %{x:.2f}<br>${esc(my.label || my.name)} %{y:.2f}<extra></extra>`});
  const tr = []; if (pb) tr.push(trace(pb, 'diamond', CB, 'Ref')); tr.push(trace(pa, 'circle', CA, 'You'));
  tr.push({type: 'scatter', mode: 'markers', x: [null], y: [null], marker: {size: 16, color: 'rgba(0,0,0,0)', line: {color: '#fff', width: 2}}, hoverinfo: 'skip'});
  gd._xy = {pa, X};
  P('chxy', tr, Object.assign({}, BASEL, {margin: {l: 70, r: 20, t: 14, b: 50}, hovermode: 'closest', dragmode: 'zoom', xaxis: Object.assign({}, AX, {title: ttl(`${mx.label || mx.name}${mx.unit ? ' (' + mx.unit + ')' : ''}`, 6)}), yaxis: Object.assign({}, AX, {title: ttl(`${my.label || my.name}${my.unit ? ' (' + my.unit + ')' : ''}`, 6)})}), CFGS);
}, {onCursor(gd) { const s = gd._xy; if (!s || !gd._fullLayout) return; let bk = 0, bd = 1e9; s.pa.m.forEach((m, q) => { const d = Math.abs(m - cursorD); if (d < bd) { bd = d; bk = q; } }); Plotly.restyle(gd, {x: [[s.pa.x[bk]]], y: [[s.pa.y[bk]]]}, [gd.data.length - 1]); }});
reg('chhist', 'channels', gd => {
  const H = CHS.hist, pa = chPoints(A, H.ch, H.tf), pb = chPoints(B, H.ch, H.tf), m = metaOf(H.ch) || {name: H.ch};
  if (!pa && !pb) { Plotly.purge(gd); gd.innerHTML = '<div class="empty"><h4>Channel not available for these laps</h4></div>'; return; }
  if (gd.innerHTML.includes('empty')) gd.innerHTML = '';
  const vals = p => p ? p.y.filter(v => v != null && isFinite(v)) : [], va = vals(pa), vb = vals(pb), all = va.concat(vb);
  let lo = Math.min(...all), hi = Math.max(...all); if (H.tf === 'd') { const q = quantile(all.map(Math.abs), .995); lo = -q; hi = q; } const sz = (hi - lo) / H.bins || 1;
  const t = (v, col, who) => ({type: 'histogram', x: v, name: who, histnorm: 'percent', marker: {color: col, opacity: .6}, xbins: {start: lo, end: hi + sz, size: sz}, hovertemplate: `${who} %{y:.1f}%<extra></extra>`});
  P('chhist', [t(vb, CB, 'Ref'), t(va, CA, 'You')], Object.assign({}, BASEL, {barmode: 'overlay', margin: {l: 60, r: 20, t: 14, b: 50}, dragmode: false, xaxis: Object.assign({}, AX, {title: ttl(`${m.label || m.name}${H.tf === 'd' ? ' · rate of change /s' : ''}${m.unit ? ' (' + m.unit + ')' : ''}`, 6), fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('% of samples'), fixedrange: true})}), CFGS);
});
