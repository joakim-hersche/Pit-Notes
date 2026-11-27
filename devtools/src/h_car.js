// ================================================================ extras: kerbs, FFB clipping, off-track, setting changes, moments, shifts
const XK = {ffb: ['FFB clipping', '#f5d020', 'square'], kerb: ['Kerb strike', '#b98cff', 'triangle-up'], off: ['Off-track', '#ff4d5e', 'x'], set: ['Setting change', '#4dd0e1', 'star'], mom: ['Spin / moment / incident', '#ff8a95', 'diamond-open']};
const UPLATE = 'Upshifts more than 300 rpm above the band where the next gear pulls harder, measured from your full-throttle data (none on a gear whose lower gear still pulls harder at the limiter). Without enough data: at or above the redline / blink rpm.';
const SEVC = [null, '#f5d020', '#ff8a3d', '#ff4d5e'];
const momentsOf = i => (S[i] && S[i].moments) || [];
const shiftsOf = i => (S[i] && S[i].shifts) || [];
function runsOf(arr, merge) {
  const out = []; if (!arr) return out; let cur = null;
  for (let k = 0; k < arr.length; k++) if (arr[k]) { if (cur && k - cur[1] <= merge) cur[1] = k; else { if (cur) out.push(cur); cur = [k, k]; } }
  if (cur) out.push(cur);
  return out.map(([a, b]) => ({m0: a * STEP, m1: (b + 1) * STEP, m: (a + b + 1) / 2 * STEP}));
}
const EXC = {};
function chgTxt(q) {   // one setting change as plain text; brake bias gets the "+0.5 % (56 → 56.5 % front)" form
  const f = +q.from, t = +q.to;
  if (/brakebias/i.test(q.ch) && isFinite(f) && isFinite(t)) return `Brake bias ${sgn(t - f, 1)} % (${+f.toFixed(2)} → ${+t.toFixed(2)} % front)`;
  return `${q.ch}: ${q.from} → ${q.to}`;
}
function extraMarkers(i) {   // kerb / FFB come from the 0/1 grid arrays series.kerb / series.ffb
  if (EXC[i]) return EXC[i];
  const out = [], s = S[i], inf = INFO[i];
  for (const r of runsOf(s.kerb, 3)) out.push(Object.assign({kind: 'kerb'}, r));
  for (const r of runsOf(s.ffb, 3)) out.push(Object.assign({kind: 'ffb'}, r));
  momentsOf(i).filter(q => q.type === 'offtrack').forEach(q => out.push({m: q.m, kind: 'off'}));
  (inf.settings_changes || []).forEach(q => out.push({m: q.m, kind: 'set', label: chgTxt(q)}));
  return EXC[i] = out;
}
function extraTraces(i, mode) {
  const ms = extraMarkers(i), s = S[i], out = [];
  const at = (m, arr) => arr[clamp(Math.round(m / STEP), 0, arr.length - 1)];
  const mk = k => ({symbol: XK[k][2], size: k === 'ffb' ? 6 : 8, color: XK[k][1], line: {color: '#0a0c10', width: 1}});
  for (const k of Object.keys(XK)) {
    if (k === 'mom') continue;
    const q = ms.filter(m => m.kind === k); if (!q.length) continue;
    out.push(mode === 'map' ? {x: q.map(m => at(m.m, s.x)), y: q.map(m => at(m.m, s.y)), mode: 'markers', marker: mk(k), hoverinfo: 'skip'}
      : {x: q.map(m => m.m), y: q.map(m => at(m.m, s.v)), yaxis: 'y2', mode: 'markers', marker: mk(k), hoverinfo: 'skip'});
  }
  const mo = momentsOf(i).filter(q => q.type !== 'offtrack');
  if (mo.length) {
    const mkr = {symbol: mo.map(q => q.type === 'spin' ? 'x' : q.type === 'incident' ? 'star' : 'diamond-open'), size: mo.map(q => 8 + 2 * (q.severity || 1)), color: mo.map(q => SEVC[q.severity || 1]), line: {color: mo.map(q => SEVC[q.severity || 1]), width: 2}};
    out.push(mode === 'map' ? {x: mo.map(q => at(q.m, s.x)), y: mo.map(q => at(q.m, s.y)), mode: 'markers', marker: mkr, hoverinfo: 'skip'} : {x: mo.map(q => q.m), y: mo.map(q => at(q.m, s.v)), yaxis: 'y2', mode: 'markers', marker: mkr, hoverinfo: 'skip'});
  }
  return out;
}
// ---------------------------------------------------------------- moments (spins, slides, off-tracks, incidents)
let MOM = null;   // {i, k}: selected moment of lap i
const MOMN = {spin: 'Spin', moment: 'Moment (slide)', offtrack: 'Off-track', incident: 'Incident'};
function selectMoment(i, k) {
  const mo = momentsOf(i)[k]; if (!mo) return;
  MOM = {i, k};
  const pre = mo.pre || {from_m: Math.max(0, mo.m - 150), to_m: mo.m};
  let lo = Math.max(0, Math.min(pre.from_m, mo.m) - 25), hi = Math.min(L, Math.max(pre.to_m, mo.m) + 70);
  if (hi - lo < 160) { lo = Math.max(0, mo.m - 110); hi = Math.min(L, lo + 160); }
  if (SHEET !== 'driver') openSheet('driver');
  view = {t: 'free'}; xRange = [lo, hi]; cursorD = mo.m;
  dirty(c => c.id === 'traces' || c.id === 'map' || c.id === 'rmap');
  rangeApply(); setCursor(cursorD); if (SH.driver.built) SH.driver.syncAside(); flush();
}
function momentsHTML(i) {
  const ms = momentsOf(i);
  if (!ms.length) return '<div class="mut" style="font-size:12px">No spins, slides, off-tracks or incidents on this lap.</div>';
  return ms.map((q, k) => { const ci = cornerAt(q.m), on = MOM && MOM.i === i && MOM.k === k;
    return `<div class="mom ${on ? 'on' : ''}" data-mi="${i}" data-mk="${k}" title="Click: zoom to the 3 s before this moment and mark it"><span class="sev" style="background:${SEVC[q.severity || 1]}">${q.severity || 1}</span><span><b>${esc(MOMN[q.type] || q.type)}</b><em>${ci >= 0 ? esc(C[ci].label) + ' · ' : ''}${Math.round(q.m)} m · ${q.t != null ? q.t.toFixed(1) + ' s' : ''}</em></span><span class="mut">${q.max_beta_deg ? 'slip ' + q.max_beta_deg.toFixed(0) + '°' : ''}</span></div>`; }).join('');
}
const SKY = ['clear', 'partly cloudy', 'mostly cloudy', 'overcast'], WETN = ['', 'dry', 'mostly dry', 'very lightly wet', 'lightly wet', 'moderately wet', 'very wet', 'extremely wet'];
const compass = d => d == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
// ---------------------------------------------------------------- session summary strip (driver rail)
SH.driver.summary = function () {
  const el = $('dsum'); if (!el) return;
  const l = INFO[A], f = (v, d, u = '') => v == null ? '–' : (+v).toFixed(d) + u;
  const any = ['fuel_used', 'kerb_m', 'offtrack_m', 'ffb_clip_pct', 'max_water_c', 'max_oil_c', 'incidents'].some(k => l[k] != null);
  const mw = $('dmomw'); if (mw) mw.innerHTML = momentsOf(A).length ? `<h3 class="sm" style="margin-top:16px">Moments · ${l.src === 'session' ? 'lap ' + esc(l.lap) : 'You lap'}</h3>${momentsHTML(A)}` : '';
  let h = '';
  if (any) h += `<h3 class="sm" style="margin-top:16px">This lap · extras</h3><div class="cond"><span>Fuel used</span><b>${f(l.fuel_used, 2, ' l')}</b><span>Kerb contact</span><b>${f(l.kerb_m, 0, ' m')}</b><span>Off-track</span><b>${f(l.offtrack_m, 0, ' m')}</b><span>FFB clipping</span><b>${f(l.ffb_clip_pct, 1, ' %')}</b><span>Max water / oil</span><b>${f(l.max_water_c, 0)} / ${f(l.max_oil_c, 0)} °C</b><span>Incidents</span><b>${f(l.incidents, 0)}</b></div>`;
  const ss = l.shift_summary;
  if (ss) h += `<h3 class="sm" style="margin-top:16px">Shifts · this lap</h3><div class="cond"><span>Upshifts / downshifts</span><b>${ss.up_count} / ${ss.down_count}</b><span>Upshift RPM (median)</span><b>${f(ss.up_rpm_median, 0)}</b><span>Early upshifts</span><b class="${ss.up_early ? 'cl' : ''}" title="upshifts at 90 % throttle or more, more than 300 rpm below the best upshift rpm measured from your full-throttle data (Technique sheet); the shift light where there is not enough data">${ss.up_early == null ? '–' : ss.up_early}</b><span>Late / over-rev</span><b class="${ss.up_late ? 'cl' : ''}" title="${esc(UPLATE)}">${ss.up_late == null ? '–' : ss.up_late}</b><span>Shift light / redline</span><b>${f(M.shift_rpm, 0)} / ${f(M.redline_rpm, 0)}</b></div>`;
  const cd = M.conditions, arr = Array.isArray(cd) ? cd : (cd && Array.isArray(cd.laps) ? cd.laps : null);
  if (arr && arr.length) {
    const W = 232, H = 46, line = key => { const v = arr.map(r => r[key]), ok = v.filter(x => x != null); if (ok.length < 2) return ''; const lo = Math.min(...ok), hi = Math.max(...ok), sp = hi - lo || 1; return v.map((x, i) => x == null ? '' : `${i ? 'L' : 'M'}${(i / (arr.length - 1) * (W - 4) + 2).toFixed(1)},${(H - 4 - (x - lo) / sp * (H - 8)).toFixed(1)}`).join(' '); };
    const wet = arr.map((r, i) => { const w = r.wetness != null ? clamp((r.wetness - 1) / 6, 0, 1) : 0, p = r.precip_pct != null ? r.precip_pct : 0; return `<rect x="${(i / arr.length * W).toFixed(1)}" y="${H + 4}" width="${Math.max(2, W / arr.length - 1).toFixed(1)}" height="6" fill="rgba(77,184,255,${(0.12 + Math.max(w, p / 100) * .8).toFixed(2)})"><title>lap ${r.lap != null ? r.lap : i + 1}: track ${WETN[r.wetness] || '–'}${p ? ', precipitation ' + p + ' %' : ''}</title></rect>`; }).join('');
    const rg = key => { const v = arr.map(r => r[key]).filter(x => x != null); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
    const wn = rg('wind_ms'), hu = rg('humidity_pct'), wd = arr.find(r => r.wind_dir_deg != null), sk = arr.find(r => r.skies != null), tr = rg('track_c'), ar = rg('air_c');
    h += `<h3 class="sm" style="margin-top:16px">Conditions per lap</h3><svg width="${W}" height="${H + 14}" style="display:block"><path d="${line('track_c')}" stroke="#ff8a3d" fill="none" stroke-width="1.5"/><path d="${line('air_c')}" stroke="#8cc4ff" fill="none" stroke-width="1.5"/>${wet}</svg><div class="mut" style="font-size:11px">track <span style="color:#ff8a3d">━</span> ${tr ? tr[0].toFixed(0) + '–' + tr[1].toFixed(0) + '°' : ''} · air <span style="color:#8cc4ff">━</span> ${ar ? ar[0].toFixed(0) + '–' + ar[1].toFixed(0) + '°' : ''} · wetness strip</div>`
      + `<div class="cond" style="margin-top:6px"><span>Wind</span><b>${wn ? wn[0].toFixed(1) + '–' + wn[1].toFixed(1) + ' m/s' : '–'}${wd ? ' from ' + compass(wd.wind_dir_deg) : ''}</b><span>Humidity</span><b>${hu ? hu[0].toFixed(0) + (hu[1] !== hu[0] ? '–' + hu[1].toFixed(0) : '') + ' %' : '–'}</b><span>Skies</span><b>${sk && SKY[sk.skies] ? SKY[sk.skies] : '–'}</b></div>`;
  }
  el.innerHTML = h;
};

// ================================================================ car & tyres worksheet
const WH = ['LF', 'RF', 'LR', 'RR'], WN = {LF: 'Left front', RF: 'Right front', LR: 'Left rear', RR: 'Right rear'}, WC = {LF: '#4db8ff', RF: '#ffd24d', LR: '#4cd9a0', RR: '#ff7a59'};
const TC = {I: '#f2f4f7', M: '#9aa1ab', O: '#5c636d'};
const tyreMode = () => M.tyre_mode || (S[A].tyre && S[A].tyre.LF ? 'live' : (M.tyre_stints && M.tyre_stints.length ? 'pit' : 'none'));
const TYBAR = '#6f8aa8', TYBAND = [80, 100];   // neutral bar colour; typical GT surface window (°C), optional band
let TYSHOW = true, TYLO = 40, TYHI = 120;       // band on/off; common bar scale of the four tiles (set in draw)
function tyScale() {   // one temperature scale for all four tiles (bars and traces)
  const vals = []; for (const w of WH) for (const t of [S[A].tyre, S[B].tyre]) { const q = tyreIMO(t, w); if (q) for (const k of 'IMO') [].concat(q[k]).forEach(v => { if (v != null && isFinite(v)) vals.push(v); }); }
  if (vals.length) { TYLO = Math.floor((Math.min(...vals) - 5) / 10) * 10; TYHI = Math.ceil((Math.max(...vals) + 3) / 10) * 10; if (TYSHOW) { TYLO = Math.min(TYLO, 70); TYHI = Math.max(TYHI, 110); } }
}
const tfrac = t => clamp((t - TYLO) / (TYHI - TYLO), 0.02, 1);
const scal = v => Array.isArray(v) ? mean(v) : (v == null ? null : +v);
function tyreIMO(t, w) {   // inner/middle/outer from iRacing left/mid/right; the inner side faces the car centre
  const d = t && t[w]; if (!d) return null;
  const left = w === 'LF' || w === 'LR';
  return {I: left ? d.tR : d.tL, M: d.tM, O: left ? d.tL : d.tR, p: d.p, wear: d.wear};
}
const WSET = {LF: 'LeftFront', RF: 'RightFront', LR: 'LeftRear', RR: 'RightRear'};
function camberOf(w) {   // static camber (deg) from the setup of the You lap, or null
  const st = setupOf(A), v = st && st.Chassis && st.Chassis[WSET[w]] && st.Chassis[WSET[w]].Camber, m = v != null && String(v).match(/[+-]?\d+(\.\d+)?/);
  return m ? +m[0] : null;
}
function tyreHintX(I, Mi, O, w) {   // -> {t: text, bad: bool}; wording is a suggestion, not an instruction
  if (I == null || Mi == null || O == null) return {t: '', bad: false};
  const d = I - O, e = (I + O) / 2, mm = Mi - e, out = [], front = w === 'LF' || w === 'RF'; let bad = false;
  if (d > 12) { bad = true; out.push(front ? `inner ${d.toFixed(0)}° hotter than outer: check the front camber` : `inner ${d.toFixed(0)}° hotter than outer: suggests too much negative camber or toe`); }
  else if (d < 3) { bad = true; out.push(`inner only ${d.toFixed(0)}° hotter than outer: suggests too little negative camber`); }
  else out.push(`inner ${d.toFixed(0)}° hotter than outer: in the usual range (3–12 °C)`);
  if (mm > 4) { bad = true; out.push(`middle ${mm.toFixed(0)}° above the edges: suggests over-inflated`); } else if (mm < -4) { bad = true; out.push(`middle ${(-mm).toFixed(0)}° below the edges: suggests under-inflated`); } else out.push('pressure looks balanced');
  return {t: out.join(' · '), bad};
}
const tyreHint = (I, Mi, O, w) => tyreHintX(I, Mi, O, w).t;
const wearTxt = w => { const v = scal(w); return v == null ? '–' : v.toFixed(0) + ' % tread left'; };   // series.tyre.wear / tyre_stints wear: % of tread remaining (100 = new)
const pTxt = p => { const v = scal(p); return v == null ? '–' : v > 80 ? v.toFixed(0) + ' kPa (' + (v * 0.145038).toFixed(1) + ' psi)' : v.toFixed(1) + ' psi'; };   // hot pressure is logged in kPa
function stintRows() {   // meta.tyre_stints = [{lap_from, lap_to, LF:{tL,tM,tR,p,wear}, RF:..}] (tyre values read in the pits after each stint)
  const out = [];
  (M.tyre_stints || []).forEach((st, si) => {
    const lbl = st.lap_from != null ? (st.lap_from === st.lap_to ? `lap ${st.lap_from}` : `laps ${st.lap_from}–${st.lap_to}`) : `stint ${si + 1}`;
    for (const w of WH) { const d = st[w]; if (!d) continue; const left = w === 'LF' || w === 'LR', L_ = scal(d.tL), R_ = scal(d.tR); out.push({st: lbl, w, I: left ? R_ : L_, M: scal(d.tM), O: left ? L_ : R_, p: d.p, wear: d.wear}); }
  });
  return out;
}
defSheet('car', 'Car & tyres', () =>
  PNL('cside', 'cside', 'This lap pair', {cls: 'side', body: '<div id="cideb"></div>'}) +
  PNL('tyres', 'tyres', 'Tyres', {pl: '<span id="tyn"></span><label class="mut" style="font-size:11.5px"><input type="checkbox" id="tyband" checked> typical GT window 80–100 °C (other cars differ)</label>', pb: 'nopad', body: '<div id="tybody" style="height:100%"></div>'}) +
  PNL('chas', 'chas', '<span id="chast">Ride height &amp; shocks</span>', {body: CHW('chasg', true)}) +
  PNL('shf', 'shf', 'Upshift RPM · early and late', {pl: '<span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--ref)"></i>Ref</span><span style="color:var(--warn)">amber band = shift light (guide only)</span>', body: CHW('shfg')}) +
  PNL('eng', 'eng', 'Engine &amp; fluids · fuel · driver aids', {body: '<div id="engb" style="padding:0 14px 8px;display:flex;flex-direction:column;min-height:100%"></div>'}),
  {
    init() {
      const mode = tyreMode();
      if (mode === 'live') {
        $('tybody').innerHTML = '<div class="tyg">' + WH.map(w => `<div class="ty"><div class="th"><b>${w}</b><span class="mut">${WN[w]}</span></div><div class="tb" id="tb-${w}"></div><div class="tcw cw"><div class="gd" id="ty-${w}"></div><div class="cur"></div></div></div>`).join('') + '</div>';
        $('tyn').innerHTML = '<span style="color:' + TC.I + '">■ inner</span> <span style="color:' + TC.M + '">■ middle</span> <span style="color:' + TC.O + '">■ outer</span> · lines: solid = you, dashed = ref' + (M.tyre_src === 'carcass' ? ' · <span style="color:var(--warn)">carcass temperatures (no surface channels)</span>' : '');
        observeAll();
      }
      $('tyband').onchange = e => { TYSHOW = e.target.checked; this.draw(); dirty(c => c.id.startsWith('ty-')); flush(); };
      $('pb-cside').addEventListener('click', e => { const m = e.target.closest('.mom'); if (m) selectMoment(+m.dataset.mi, +m.dataset.mk); });
      this.draw();
    },
    redraw: ['pair'], onOpen() { this.draw(); if (!this._ld && typeof chEnsure === 'function') { this._ld = 1; chEnsure().then(() => { dirty(c => c.id === 'engg'); this.draw(); flush(); }); } },
    draw() {
      if (!this.built || !DV) return;
      const mode = tyreMode(), a = S[A], b = S[B];
      if (mode === 'live') {
        tyScale();
        for (const w of WH) {
          const x = tyreIMO(a.tyre, w), y = tyreIMO(b.tyre, w), el = $('tb-' + w); if (!el) continue;
          if (!x) { el.innerHTML = '<span class="mut">No tyre data for the You lap.</span>'; continue; }
          const av = (o, k) => o ? mean([].concat(o[k])) : null, band = TYSHOW ? `<s style="position:absolute;top:0;bottom:0;left:${tfrac(TYBAND[0]) * 100}%;width:${(tfrac(TYBAND[1]) - tfrac(TYBAND[0])) * 100}%;background:rgba(76,217,160,.16);border:0"></s>` : '';
          const bar = k => { const v = av(x, k), r = av(y, k); return `<div class="tbar"><span style="color:${TC[k]}">${k === 'I' ? 'In' : k === 'M' ? 'Mid' : 'Out'}</span><div style="background:#171b23;border-radius:2px;position:relative;height:9px">${band}<i style="width:${tfrac(v) * 100}%;background:${TYBAR};position:relative"></i>${r != null ? `<u style="position:absolute;top:-2px;bottom:-2px;left:${tfrac(r) * 100}%;border-left:2px solid #fff"></u>` : ''}</div><b style="color:var(--fg);font-weight:600">${v.toFixed(1)}°</b></div>`; };
          const hx = tyreHintX(av(x, 'I'), av(x, 'M'), av(x, 'O'), w), cam = camberOf(w), ctxt = cam != null ? `<span class="mut">static camber ${cam.toFixed(2)}° · </span>` : '';
          el.innerHTML = bar('I') + bar('M') + bar('O') + `<div class="mut">bars start at ${TYLO} °C · lap average · white tick = ref · pressure ${pTxt(x.p)} · wear ${wearTxt(x.wear)}</div><div style="font-size:11px;color:${hx.bad ? 'var(--warn)' : 'var(--mut)'}">${ctxt}${esc(hx.t)}</div>`;
        }
      } else if (mode === 'pit') {
        const rows = stintRows();
        $('tybody').innerHTML = rows.length ? `<div style="padding:4px 14px"><div class="hint" style="padding:0 0 6px">Tyre temperatures were only read in the pits for this car (after each stint). Reading: inner usually runs ~3–12 °C hotter than outer; much more suggests too much negative camber, less suggests too little; middle hotter than both edges suggests over-inflated, cooler suggests under-inflated. One reading is only a hint.</div><table class="tbl"><thead><tr><th class="l">Stint</th><th class="l">Tyre</th><th>Inner °C</th><th>Middle °C</th><th>Outer °C</th><th>Pressure</th><th>Wear</th><th class="l">Reading</th></tr></thead><tbody>${rows.map(r => `<tr><td class="l">${esc(r.st)}</td><td class="l"><b>${r.w}</b></td><td>${n1(r.I)}</td><td>${n1(r.M)}</td><td>${n1(r.O)}</td><td>${pTxt(r.p)}</td><td>${wearTxt(r.wear)}</td><td class="l ins" style="color:${tyreHintX(r.I, r.M, r.O, r.w).bad ? 'var(--warn)' : 'var(--mut)'}">${esc(tyreHint(r.I, r.M, r.O, r.w))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><h4>No pit-stop tyre readings</h4>This session has no stints with recorded tyre temperatures.</div>';
        $('tyn').textContent = 'pit-stop readings' + (M.tyre_src === 'carcass' ? ' · carcass temperatures' : '');
      } else {
        $('tybody').innerHTML = '<div class="empty"><h4>No tyre temperature data in this file</h4>This file has no tyre temperatures. iRacing records live tyre temperatures only for some cars; for the others the values are only updated in the pits, so a session without a stop has nothing to show. Drive a stint with a pit stop, or record a car that exposes live tyre temperatures.</div>';
      }
      // side summary + engine/extras
      let h = `<div class="cond"><span>Tyre data</span><b>${tyreMode() === 'live' ? 'live' : tyreMode() === 'pit' ? 'pit readings' : 'none'}</b><span>Chassis data</span><b>${a.chassis ? 'yes' : 'no'}</b><span title="Lock-ups and wheelspin on this lap. One event can involve two wheels; lock-like slips while the ABS is working are not counted.">Lock-ups / wheelspin (events)</span><b>${eventsOf(A).length}</b>${a.events_abs ? `<span title="Wheel slip while the ABS was active: normal ABS cycling, not lock-ups">ABS active (not counted)</span><b class="mut">${a.events_abs}</b>` : ''}</div>`;
      const sc = INFO[A].settings_changes || [];
      h += `<h3 class="sm" style="margin-top:16px">Driver-aid / setting changes</h3>` + (sc.length ? sc.map(s => /brakebias/i.test(s.ch) ? `<div class="cond" style="margin-bottom:3px"><span>${Math.round(s.m)} m</span><b>${esc(chgTxt(s))}</b></div>` : `<div class="cond" style="margin-bottom:3px"><span>${Math.round(s.m)} m · ${esc(s.ch)}</span><b>${esc(s.from)} → ${esc(s.to)}</b></div>`).join('') : '<div class="mut" style="font-size:12px">None recorded on this lap (brake bias, TC, ABS, ARB… changes appear here and as markers on the map and traces).</div>');
      h += `<h3 class="sm" style="margin-top:16px">Moments · You lap</h3>` + momentsHTML(A);
      h += '<h3 class="sm" style="margin-top:16px">Marker legend</h3>' + Object.keys(XK).map(k => `<div class="mut" style="font-size:12px"><span class="tickc" style="background:${XK[k][1]}"></span>${XK[k][0]}</div>`).join('');
      $('cideb').innerHTML = h;
      // engine table
      const f = (v, d) => v == null || (v === 0 && d === 2) ? '–' : (+v).toFixed(d), km = L / 1000;
      const cols0 = [['Fuel used l', l => f(l.fuel_used, 2)], ['Fuel l/km', l => !l.fuel_used ? '–' : f(l.fuel_used / km, 3)], ['Kerb m', l => f(l.kerb_m, 0), 'Metres of the lap with a tyre on a kerb. A few hundred metres or more usually means the kerbs are being used for time or the car runs wide.'], ['Off-track m', l => f(l.offtrack_m, 0)], ['FFB clip %', l => f(l.ffb_clip_pct, 1), 'Share of the lap where the force feedback hit its maximum and detail is lost. Under about 2 % is fine; above about 5 % consider lowering the FFB strength.'], ['Max water °C', l => f(l.max_water_c, 0)], ['Max oil °C', l => f(l.max_oil_c, 0)], ['Min volts', l => f(l.min_volts, 1)], ['Incidents', l => f(l.incidents, 0)],
        ['Shift RPM ↑', l => l.shift_summary ? f(l.shift_summary.up_rpm_median, 0) : '–'], ['Early upshifts', l => l.shift_summary ? f(l.shift_summary.up_early, 0) : '–', 'Upshifts at 90 % throttle or more, more than 300 rpm below the best upshift rpm measured from your full-throttle data (Technique sheet); the shift light where there is not enough data.'], ['Late upshifts', l => l.shift_summary ? f(l.shift_summary.up_late, 0) : '–', UPLATE]];
      const cols = cols0.filter(c => LAPS.some(l => c[1](l) !== '–')), anyd = cols.length > 0;
      $('engb').innerHTML = (anyd ? `<table class="tbl"><thead><tr><th class="l">Lap</th><th>Time</th>${cols.map(c => `<th${c[2] ? ` title="${esc(c[2])}" style="cursor:help"` : ''}>${c[0]}</th>`).join('')}</tr></thead><tbody>${LAPS.map((l, i) => `<tr class="${i === A ? 'sel' : ''}"><td class="l"><b>${esc(l.lap)}</b> ${i === A ? '<span class="cy">you</span>' : i === B ? '<span class="cr">ref</span>' : ''}</td><td>${fmt(l.time)}</td>${cols.map(c => `<td>${c[1](l)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<div class="hint">No per-lap fuel / kerb / off-track / FFB / engine-temperature statistics in this file.</div>') + '<div style="flex:1;min-height:170px;position:relative;margin-top:8px"><div class="cw" style="position:absolute;inset:0"><div class="gd" id="engg"></div><div class="cur"></div></div></div>';
      observeAll(); if (CH.engg) CH.engg.dirty = true;
    }
  });
// tyre temperature traces
for (const w of WH) reg('ty-' + w, 'car', gd => {
  tyScale(); const a = S[A].tyre, b = S[B].tyre, x = tyreIMO(a, w), y = tyreIMO(b, w); if (!x) { Plotly.purge(gd); return; }
  const tr = [];
  for (const [d, dash, ts, wdt] of [[y, 'dot', b && b.step || 10, 1], [x, 'solid', a.step || 10, 1.6]]) { if (!d) continue; for (const k of ['O', 'M', 'I']) { const arr = d[k]; if (Array.isArray(arr)) tr.push({x: arr.map((_, q) => q * ts), y: arr, mode: 'lines', line: {color: TC[k], width: wdt, dash}, hoverinfo: 'skip'}); } }
  const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L, sh = TYSHOW ? [{type: 'rect', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: TYBAND[0], y1: TYBAND[1], fillcolor: 'rgba(76,217,160,.10)', line: {width: 0}, layer: 'below'}] : [];
  P('ty-' + w, tr, Object.assign({}, BASEL, {margin: {l: 42, r: 8, t: 6, b: 26}, hovermode: false, dragmode: false, shapes: sh, xaxis: Object.assign({}, AX, {range: [x0, x1], fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('°C', 2), fixedrange: true, nticks: 4, range: [TYLO, TYHI]})}), CFG_STATIC);
}, {cur: true, onRange(gd) { if (gd._fullLayout) Plotly.relayout(gd, {'xaxis.range': [xRange ? xRange[0] : 0, xRange ? xRange[1] : L]}); }});
reg('chasg', 'car', gd => {
  const a = S[A].chassis, b = S[B].chassis;
  if (!a) { Plotly.purge(gd); gd.innerHTML = '<div class="empty"><h4>No chassis channels</h4>Ride height and shock deflection (LF/RF/LR/RR rideHeight, shockDefl) are not in this file.</div>'; return; }
  gd.innerHTML = gd.innerHTML.includes('empty') ? '' : gd.innerHTML;
  const sc = arr => { const m = Math.max(...arr.filter(v => v != null).map(Math.abs), 0); return m < 1 ? 1000 : 1; };
  const lay = Object.assign({}, BASEL, {margin: {l: 56, r: 12, t: 24, b: 36}, hovermode: false, dragmode: false, shapes: []});
  const hasD = !!((a.defl && Object.keys(a.defl).length) || (b && b.defl && Object.keys(b.defl).length)), ct = $('chast'); if (ct) ct.innerHTML = hasD ? 'Ride height &amp; shocks' : 'Ride height';
  lay.yaxis = Object.assign({domain: hasD ? [.54, 1] : [0, 1], title: ttl('Ride height mm'), fixedrange: true}, AX); if (hasD) lay.yaxis2 = Object.assign({domain: [0, .47], title: ttl('Shock defl. mm'), fixedrange: true}, AX);
  lay.xaxis = Object.assign({}, AX, {anchor: hasD ? 'y2' : 'y', range: [xRange ? xRange[0] : 0, xRange ? xRange[1] : L], title: ttl('Distance (m)', 4), fixedrange: true});
  const tr = [];
  for (const [src, dash, wd] of [[b, 'dot', 1], [a, 'solid', 1.5]]) { if (!src) continue; const st = src.step || 10; for (const [key, ya] of [['rh', 'y'], ['defl', 'y2']]) for (const w of WH) { const arr = src[key] && src[key][w]; if (!arr) continue; const f = sc(arr); tr.push({x: arr.map((_, k) => k * st), y: arr.map(v => v == null ? null : v * f), yaxis: ya, mode: 'lines', line: {color: WC[w], width: wd, dash}, name: w, hoverinfo: 'skip'}); } }
  lay.annotations = WH.map((w, i) => ({xref: 'paper', yref: 'paper', x: 1 - i * .06, y: 1, xanchor: 'right', yanchor: 'bottom', text: w, showarrow: false, font: {size: 10.5, color: WC[w]}}));
  if (!hasD) lay.annotations.push({xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom', text: 'Shock deflection not logged for this car', showarrow: false, font: {size: 10.5, color: MUT}});
  if (gd.data) { Plotly.purge(gd); gd._ib = 0; }   // react() between different trace counts trips a Plotly style error here
  P('chasg', tr, lay, CFG_STATIC);
}, {cur: true, onRange(gd) { if (gd._fullLayout && gd.data) Plotly.relayout(gd, {'xaxis.range': [xRange ? xRange[0] : 0, xRange ? xRange[1] : L]}); }});
reg('engg', 'car', gd => {
  const g = typeof chSeries === 'function' ? chSeries(A, ['WaterTemp', 'OilTemp', 'OilPress', 'FuelPress', 'Voltage']) : null;
  if (!g || !g.length) { Plotly.purge(gd); gd.innerHTML = '<div class="hint">Engine &amp; fluid traces (water / oil temperature, oil &amp; fuel pressure, voltage) come from the full-rate channel file: open the Channels worksheet once, or it loads automatically when the file exists.</div>'; return; }
  gd.innerHTML = '';
  const cols = {watertemp: '#ff7a59', oiltemp: '#ffd24d', oilpress: '#4db8ff', fuelpress: '#4cd9a0', voltage: '#b98cff'}, UN = {watertemp: ['Water temp', '°C'], oiltemp: ['Oil temp', '°C'], oilpress: ['Oil pressure', 'bar'], fuelpress: ['Fuel pressure', 'bar'], voltage: ['Voltage', 'V']};
  const meta = n => (typeof metaOf === 'function' && metaOf(n)) || {};
  const isT = k => k === 'watertemp' || k === 'oiltemp';
  P('engg', g.map(s => { const k = s.name.toLowerCase(), u = UN[k] || [s.name, meta(s.name).unit || '']; return {x: s.x, y: s.y, name: `${u[0]} (${meta(s.name).unit || u[1]})`, yaxis: isT(k) ? 'y' : 'y2', mode: 'lines', line: {color: cols[k] || '#8a92a3', width: 1.3}, hoverinfo: 'skip'}; }),
    Object.assign({}, BASEL, {margin: {l: 46, r: 46, t: 6, b: 26}, showlegend: true, legend: {orientation: 'h', y: 1.18, font: {size: 10}}, hovermode: false, dragmode: false, xaxis: Object.assign({}, AX, {range: [0, L], fixedrange: true}),
      yaxis: Object.assign({}, AX, {fixedrange: true, nticks: 4, title: ttl('Temperature °C', 2)}), yaxis2: Object.assign({}, AX, {overlaying: 'y', side: 'right', showgrid: false, fixedrange: true, nticks: 4, title: ttl('Pressure bar · voltage V', 2)})}), CFG_STATIC);
}, {cur: true});

reg('shfg', 'car', gd => {
  const ups = [[B, CB, 'Ref'], [A, CA, 'You']].map(([i, col, who]) => ({i, col, who, up: shiftsOf(i).filter(q => q.to > q.from)}));
  if (!ups.some(u => u.up.length)) { Plotly.purge(gd); gd.innerHTML = '<div class="empty"><h4>No shift data</h4>No gear shifts were recorded on these laps.</div>'; return; }
  gd.innerHTML = '';
  const all = ups.flatMap(u => u.up.map(q => q.rpm)), lo = Math.min(...all, M.shift_rpm || 1e9) - 400, hi = Math.max(...all, M.shift_blink_rpm || 0) + 500, sh = [], tr = [], showRed = M.redline_rpm && M.redline_rpm <= hi;
  if (M.shift_rpm) sh.push({type: 'rect', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: M.shift_rpm, y1: M.shift_blink_rpm || M.redline_rpm || M.shift_rpm + 500, fillcolor: 'rgba(245,208,32,.14)', line: {width: 0}, layer: 'below'});
  if (showRed) sh.push({type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: M.redline_rpm, y1: M.redline_rpm, line: {color: LOSS, width: 1, dash: 'dash'}});
  for (const u of ups) {
    if (!u.up.length) continue; const you = u.i === A, cls = u.up.map(shiftClass);
    tr.push({type: 'scatter', mode: 'markers', x: u.up.map(q => q.m), y: u.up.map(q => q.rpm), customdata: u.up.map((q, k) => [q.from, q.to, q.thr, cls[k]]),
      marker: {symbol: you ? 'circle' : 'diamond-open', size: you ? 8 : 9, color: you ? cls.map(c => c === 'early' ? WARN : c === 'late' ? LOSS : CA) : 'rgba(0,0,0,0)', line: {color: you ? '#0a0c10' : CB, width: you ? 1 : 1.8}},
      hovertemplate: `${u.who} · %{x:.0f} m<br>gear %{customdata[0]}→%{customdata[1]} at %{y:.0f} rpm<br>throttle %{customdata[2]:.0f} %<extra>%{customdata[3]}</extra>`});
  }
  const lay = Object.assign({}, BASEL, {margin: {l: 56, r: 12, t: 10, b: 36}, hovermode: 'closest', dragmode: false, shapes: sh,
    xaxis: Object.assign({}, AX, {range: [0, L], title: ttl('Distance (m)', 4), fixedrange: true}), yaxis: Object.assign({}, AX, {range: [lo, hi], title: ttl('RPM at upshift'), fixedrange: true}),
    annotations: [M.shift_rpm ? {xref: 'paper', yref: 'y', x: 0.995, xanchor: 'right', y: M.shift_rpm, yanchor: 'top', text: 'shift light ' + Math.round(M.shift_rpm), showarrow: false, font: {size: 10, color: WARN}} : null, showRed ? {xref: 'paper', yref: 'y', x: 0.995, xanchor: 'right', y: M.redline_rpm, yanchor: 'bottom', text: 'redline ' + Math.round(M.redline_rpm), showarrow: false, font: {size: 10, color: LOSS}} : null].filter(Boolean)});
  P('shfg', tr, lay, CFGS);
});

// ================================================================ setup worksheet
function flatSetup(o, path, depth, out) {
  if (o == null) return out;
  if (typeof o !== 'object') { out.push({path: path.join(' › '), key: path[path.length - 1], depth, v: o}); return out; }
  if (Array.isArray(o)) { if (o.every(v => typeof v !== 'object')) out.push({path: path.join(' › '), key: path[path.length - 1], depth, v: o.join(', ')}); else o.forEach((v, i) => flatSetup(v, path.concat(String(i + 1)), depth, out)); return out; }
  for (const k of Object.keys(o)) { const v = o[k]; if (v != null && typeof v === 'object' && !Array.isArray(v)) { out.push({path: path.concat(k).join(' › '), key: k, depth: depth + 1, head: true}); flatSetup(v, path.concat(k), depth + 1, out); } else flatSetup(v, path.concat(k), depth + 1, out); }
  return out;
}
const setupOf = i => { const s = INFO[i].src === 'session' ? M.setup : INFO[i].setup; return s && typeof s === 'object' && Object.keys(s).length ? s : null; };
let SETDIFF = false;
const ST0 = M.stint || null;
const SESSIONS = (TREF.sessions || []);
const SESS_ME = SESSIONS.find(s => s.slug === D.slug) || null;
const SESS_OTHER = SESSIONS.filter(s => s.slug !== D.slug);
// default comparison: the closest other session with the same car (the one before this session if there is one)
let SETCMP = (() => {
  const same = SESS_OTHER.filter(s => s.car === M.car).sort((p, q) => String(p.date).localeCompare(String(q.date)));
  if (!same.length) return '';
  const before = same.filter(s => String(s.date) < String(M.date));
  return (before.length ? before[before.length - 1] : same[0]).slug;
})();
const sessOf = slug => SESS_OTHER.find(s => s.slug === slug) || null;
const sessLabel = s => `${dShort(s.date, true)} · ${s.session_type} · ${shortCar(s.car)}${s.driver !== M.driver ? ' · ' + s.driver : ''}${s.best != null ? ' · best ' + fmt(s.best) : ''}`;
// rows that are readings of the previous run or the fuel load, not settings: never counted as differences
const isRunRow = r => /^(Last|TreadRemaining$|UpdateCount$)/.test(r.key || '');
const isFuelRow = r => r.key === 'FuelLevel';
const NUMRE = /^[+-]?\d+(\.\d+)?/;
function setupDelta(va, vb) {   // numeric change this − other; lists ("89C, 96C, 101C") are diffed element by element, the largest is shown
  const parts = v => String(v).split(',').map(q => q.trim().match(NUMRE)), pa = parts(va), pb = parts(vb);
  if (pa.length !== pb.length) return null;
  let best = null, nd = 0;
  for (let i = 0; i < pa.length; i++) { if (!pa[i] || !pb[i]) return null; const d = +pa[i][0] - +pb[i][0]; if (Math.abs(d) > 1e-9) nd++; if (best == null || Math.abs(d) > Math.abs(best)) best = d; }
  return best == null ? null : {d: best, n: pa.length, nd};
}
const fuelTxt = v => { const m = String(v).match(/([+-]?\d+(\.\d+)?)\s*(kg|l|ltr|liter|litre)?/i); if (!m) return String(v); const x = +m[1], u = (m[3] || '').toLowerCase(); return u === 'kg' ? `${v} (≈ ${(x / 0.75).toFixed(1)} l)` : u ? `${v} (≈ ${(x * 0.75).toFixed(1)} kg)` : String(v); };
function setupTableHTML(sa, sb, na, nb, emptyB) {
  const fa = sa ? flatSetup(sa, [], 0, []) : [], fb = sb ? flatSetup(sb, [], 0, []) : [], mb = new Map(fb.filter(r => !r.head).map(r => [r.path, r])), ma = new Map(fa.filter(r => !r.head).map(r => [r.path, r]));
  const rows = fa.slice(); for (const r of fb) if (!r.head && !ma.has(r.path)) rows.push(Object.assign({}, r, {onlyB: true}));
  let nd = 0;
  const body = [], runs = [];
  for (const r of rows) {
    if (r.head) { body.push({head: r}); continue; }
    const o = mb.get(r.path), va = r.onlyB ? null : r.v, vb = o ? o.v : null, same = String(va) === String(vb), run = isRunRow(r), fuel = isFuelRow(r);
    if (!same && !run && !fuel) nd++;
    (run ? runs : body).push({r, va, vb, same, run, fuel});
  }
  const cnt = j => body[j] && !body[j].head;
  const keep = []; body.forEach((b, i) => { if (b.head) { let any = false; for (let j = i + 1; cnt(j); j++) if (!SETDIFF || (!body[j].same && !body[j].fuel)) any = true; if (any || !SETDIFF) keep.push(b); } else if (!SETDIFF || (!b.same && !b.fuel)) keep.push(b); });
  const row = (b, grey) => {
    const dd = !b.same && !b.fuel && !grey ? setupDelta(b.va, b.vb) : null, big = dd ? (Math.abs(dd.d) < 1 ? sgn(dd.d, 3) : sgn(dd.d, 1)) : '';
    const dl = dd ? `<span ${dd.n > 1 ? `title="largest of ${dd.n} values (${dd.nd} differ)"` : ''}>${big}${dd.n > 1 ? ' <span class="dim">max</span>' : ''}</span>` : '';
    const lab = grey ? esc(b.r.path.split(' › ').slice(-2).join(' › ')) : b.fuel ? `${esc(b.r.key)} <span class="dim" title="Fuel on board at the start of the session, not a setup setting. Litres ≈ kg / 0.75.">· fuel load, not counted</span>` : esc(b.r.key);
    const fv = v => v == null ? null : b.fuel ? fuelTxt(v) : v;
    return `<tr class="setrow ${b.same || grey || b.fuel ? '' : 'dif'}" style="--d:${b.r.depth - 1}${grey || b.fuel ? ';color:var(--mut)' : ''}"><td class="l">${lab}</td><td class="cy" style="font-weight:500">${esc(fv(b.va) == null ? '–' : fv(b.va))}</td><td class="cr" style="font-weight:500">${esc(fv(b.vb) == null ? (sb ? '–' : emptyB) : fv(b.vb))}</td><td>${dl}</td></tr>`;
  };
  const rk = SETDIFF ? [] : runs;
  const h = `<table class="tbl" style="table-layout:fixed"><colgroup><col style="width:34%"><col style="width:28%"><col style="width:28%"><col></colgroup><thead><tr><th class="l">Parameter</th><th class="cy" style="text-align:right">${esc(na)}</th><th class="cr" style="text-align:right">${esc(nb)}</th><th title="Value of this session (left) minus the other (right). Lists show the largest change.">Change (this − other)</th></tr></thead><tbody>` + keep.map(b => b.head ? `<tr class="setsec"><td colspan="4" style="padding-left:${9 + (b.head.depth - 1) * 14}px">${esc(b.head.key)}</td></tr>` : row(b, false)).join('')
    + (rk.length ? `<tr class="setsec"><td colspan="4" title="Readings left over from the previous run (last tyre temperatures and pressures, tread left). They are not settings and are not counted as differences.">Last run readings · not setup, not counted</td></tr>` + rk.map(b => row(b, true)).join('') : '') + '</tbody></table>';
  return {h, nd};
}
defSheet('setup', 'Setup', () => PNL('setup', 'setup', '<span id="setT">Setup</span>', {pl: '<label class="mut" style="font-size:11.5px">Compare with session <select class="inp" id="setcmp" style="width:300px;padding:2px 6px;margin-left:4px"></select></label><button class="pill" id="setdiff">Only differences</button>', body: '<div id="setb" style="padding:0 14px 12px"></div>'}) +
  PNL('setab', 'setab', '<span id="setabT">Corner times · setup A/B</span>', {pl: '<span class="dim">+ = this session slower</span>', body: '<div style="display:flex;flex-direction:column;height:100%"><div id="setabs" style="padding:4px 14px 0"></div><div class="cw" id="setabw" style="flex:1;min-height:260px;height:auto"><div class="gd" id="setabg"></div></div><div id="setabl" style="padding:0 14px 10px"></div></div>'}),
  {
    init() {
      const sel = $('setcmp'), same = SESS_OTHER.filter(s => s.car === M.car), other = SESS_OTHER.filter(s => s.car !== M.car), byDate = (a, b) => String(b.date).localeCompare(String(a.date));
      const opt = s => `<option value="${esc(s.slug)}" ${s.slug === SETCMP ? 'selected' : ''}>${esc(sessLabel(s))}</option>`;
      sel.innerHTML = `<option value="">Lap pair: You vs Reference</option>` + (same.length ? `<optgroup label="Same car · ${esc(shortCar(M.car))}">${same.sort(byDate).map(opt).join('')}</optgroup>` : '') + (other.length ? `<optgroup label="Other cars (setups not comparable)">${other.sort(byDate).map(opt).join('')}</optgroup>` : '');
      sel.onchange = () => { SETCMP = sel.value; this.draw(); CH.setabg.dirty = true; flush(); };
      $('setdiff').onclick = e => { SETDIFF = !SETDIFF; e.target.classList.toggle('on', SETDIFF); this.draw(); };
      this.draw();
    },
    onPair() { if (this.built && !SETCMP) this.draw(); }, onOpen() { this.draw(); },
    draw() {
      if (!this.built) return;
      const el = $('setb'), os = SETCMP ? sessOf(SETCMP) : null, ab = !!os;
      $('sh-setup').classList.toggle('noab', !ab);
      let sa, sb, na, nb;
      if (ab) { sa = M.setup && Object.keys(M.setup).length ? M.setup : null; sb = os.setup && Object.keys(os.setup).length ? os.setup : null; na = `This session · ${setupName || '–'}`; nb = `${String(os.date).slice(0, 10)} ${os.session_type} · ${os.setup_name || '–'}`; }
      else { sa = setupOf(A); sb = setupOf(B); const nm = i => INFO[i].src === 'session' ? `${lapShort(i)} · ${setupName || 'this session'}` : (INFO[i].virtual ? vlabel(i) + ' (no setup)' : (INFO[i].setup_name || lapShort(i) + ' · setup')); na = nm(A); nb = nm(B); }
      if (!sa && !sb) { el.innerHTML = `<div class="empty"><h4>No setup data</h4>${setupName ? `This session used <b>${esc(setupName)}</b>, but the setup values (the CarSetup block of the .ibt) were not read into the page.` : 'The telemetry file has no CarSetup block.'} When it is available, the full setup tree is shown here next to the compared setup, with the differences highlighted.</div>`; $('setT').textContent = 'Setup'; this.ab(os); return; }
      const {h, nd} = setupTableHTML(sa, sb, na, nb, ab ? 'no setup stored' : 'no setup');
      $('setT').textContent = `Setup · ${sb ? nd + ' difference' + (nd === 1 ? '' : 's') : 'compared setup has no data'}`; $('setT').title = `${na} vs ${nb}`;
      el.innerHTML = (ab && os.car !== M.car ? `<div class="hint" style="color:var(--warn);padding:6px 0">Different car: parameters and corner times are not comparable.</div>` : '') + h;
      this.ab(os);
    },
    ctx(os) {   // fuel at the start, track temperature and tyre info of both sessions, shown beside the A/B chart
      const get = (st, ...path) => path.reduce((o, k) => o && typeof o === 'object' ? o[k] : undefined, st);
      const useTel = !!(ST0 && ST0.laps && ST0.laps[0] && ST0.laps[0].fuel_start_l != null && os.fuel_start_l != null);
      const one = (sess, me) => {
        const st = me ? (M.setup && Object.keys(M.setup).length ? M.setup : null) : (sess.setup && Object.keys(sess.setup).length ? sess.setup : null), o = {};
        const fl = st && st.Chassis && st.Chassis.Rear && st.Chassis.Rear.FuelLevel, fm = fl != null && String(fl).match(/([\d.]+)\s*(kg|l)?/i);
        const l0 = !useTel ? null : me ? (ST0 && ST0.laps && ST0.laps[0] && ST0.laps[0].fuel_start_l) : sess.fuel_start_l;   // telemetry value only if both sessions have one, else the setup's fuel for both
        o.fuel = l0 != null ? `${(+l0).toFixed(0)} l` : fm ? `${/kg/i.test(fm[2] || '') ? (+fm[1] / 0.75).toFixed(0) : (+fm[1]).toFixed(0)} l <span class="dim">(setup)</span>` : '–';
        const tc = me ? M.track_c : sess.track_c; o.track = tc != null ? `${(+tc).toFixed(0)} °C` : '–';
        const comp = get(st, 'TiresAero', 'TireCompound', 'TireCompound'), pf = get(st, 'TiresAero', 'LeftFrontTire', 'StartingPressure'), pr = get(st, 'TiresAero', 'LeftRearTire', 'StartingPressure');
        o.tyre = comp || pf ? `${esc(comp || '')}${pf ? ` · F ${esc(pf)}${pr ? ' / R ' + esc(pr) : ''}` : ''}` : '–';
        return o;
      }, a = one({}, true), b = one(os, false);
      return `<div class="cond" style="grid-template-columns:auto 1fr 1fr;margin-top:6px"><span></span><b class="cy" style="font-weight:600">This session</b><b class="cr" style="font-weight:600">Other session</b><span>Fuel at start</span><b>${a.fuel}</b><b>${b.fuel}</b><span>Track temperature</span><b>${a.track}</b><b>${b.track}</b><span>Tyres (compound · start pressure)</span><b>${a.tyre}</b><b>${b.tyre}</b></div>`;
    },
    ab(os) {
      const s = $('setabs'), l = $('setabl'), w = $('setabw');
      if (!os) { w.style.display = 'none'; s.innerHTML = '<div class="hint" style="padding:6px 0">Pick another session in “Compare with session” to see, corner by corner, how your best and median segment times changed between the two sessions (e.g. after a setup change).</div>'; l.innerHTML = ''; return; }
      const cb = SESS_ME && SESS_ME.corner_best, cm = SESS_ME && SESS_ME.corner_median, ob = os.corner_best, om = os.corner_median;
      if (!cb || !ob || cb.length !== NC || ob.length !== NC) { w.style.display = 'none'; s.innerHTML = '<div class="hint" style="padding:6px 0;color:var(--warn)">Corner segment times are not available for one of the two sessions (they need the current corner template).</div>'; l.innerHTML = ''; return; }
      w.style.display = '';
      const db = cb.map((v, i) => v - ob[i]), dm = cm && om ? cm.map((v, i) => v - om[i]) : null, sum = a => a.reduce((t, v) => t + v, 0);
      const lapD = M.best != null && os.best != null ? M.best - os.best : null;
      const tone = v => Math.abs(v) < 0.0005 ? '' : v < 0 ? 'cg' : 'cl';
      const sd = $('setT').textContent.match(/(\d+) difference/), same = sd && +sd[1] === 0;
      s.innerHTML = (same ? '<div style="padding:2px 0 6px;color:var(--fg);font-size:12.5px">Same setup: the differences below come from driving, fuel or conditions.</div>' : '') + `<div class="cond" style="grid-template-columns:auto 1fr auto 1fr"><span>Best lap</span><b class="${lapD != null ? tone(lapD) : ''}">${lapD == null ? '–' : sgn(lapD) + ' s'}</b><span>Σ best segments</span><b class="${tone(sum(db))}">${sgn(sum(db))} s</b><span>Setup differences</span><b>${$('setT').textContent.match(/(\d+) difference/) ? $('setT').textContent.match(/(\d+) difference/)[1] : '–'}</b><span>Σ median segments</span><b class="${dm ? tone(sum(dm)) : ''}">${dm ? sgn(sum(dm)) + ' s' : '–'}</b></div>` + this.ctx(os);
      const idx = C.map((_, i) => i), imp = idx.filter(i => db[i] < -0.01).sort((p, q) => db[p] - db[q]), wor = idx.filter(i => db[i] > 0.01).sort((p, q) => db[q] - db[p]);
      l.innerHTML = `<div style="font-size:12px;line-height:1.7"><span class="cg">Improved</span> ${imp.length ? imp.map(i => `<b>${esc(C[i].label)}</b> ${sgn(db[i])}`).join(' · ') : '<span class="dim">none</span>'}<br><span class="cl">Slower</span> ${wor.length ? wor.map(i => `<b>${esc(C[i].label)}</b> ${sgn(db[i])}`).join(' · ') : '<span class="dim">none</span>'}<br><span class="dim">Best segment = fastest lap through the corner segment; median = typical lap. Compared with ${esc(sessLabel(os))}.</span></div>`;
      $('setabT').textContent = `Corner times · vs ${dShort(os.date)} ${os.session_type}`;
      this._d = {db, dm};
    }
  });
reg('setabg', 'setup', gd => {
  const os = SETCMP ? sessOf(SETCMP) : null, d = SH.setup._d; if (!os || !d) { Plotly.purge(gd); return; }
  const x = C.map(c => c.label), col = (v, a) => v < -0.0005 ? `rgba(47,210,124,${a})` : v > 0.0005 ? `rgba(255,77,94,${a})` : `rgba(138,146,163,${a})`;
  const tr = [{type: 'bar', name: 'Best segment', x, y: d.db, marker: {color: d.db.map(v => col(v, 0.95))}, hovertemplate: '%{x} best %{y:+.3f} s<extra></extra>'}];
  if (d.dm) tr.push({type: 'bar', name: 'Median segment', x, y: d.dm, marker: {color: d.dm.map(v => col(v, 0.35)), line: {color: d.dm.map(v => col(v, 0.9)), width: 1.2}}, hovertemplate: '%{x} median %{y:+.3f} s<extra></extra>'});
  P('setabg', tr, Object.assign({}, BASEL, {barmode: 'group', bargap: .22, margin: {l: 56, r: 14, t: 34, b: 34}, hovermode: 'closest', dragmode: false,
    xaxis: Object.assign({}, AX, {fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('Δ segment time s (+ = slower)'), zeroline: true, zerolinecolor: '#5d6575', fixedrange: true}),
    annotations: [{xref: 'paper', yref: 'paper', x: 0, y: 1, yanchor: 'bottom', xanchor: 'left', showarrow: false, text: 'solid = best segment · outlined = median segment · green = faster than the other session', font: {size: 10.5, color: MUT}}]}), CFGS);
}, {});
