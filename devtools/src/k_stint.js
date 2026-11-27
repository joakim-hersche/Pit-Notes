// ================================================================ stint & race-prep worksheet (meta.stint) + fuel / pit calculator
// meta.stint = {fuel_per_lap_l, fuel_per_lap_max_l, tank_l, fuel_effect_s_per_l, laps:[{lap,time,fuel_start_l,corrected_time,valid}], deg_s_per_lap, deg_r2}
const ST = M.stint || null;
const parseTime = t => { t = String(t).trim().replace(',', '.'); if (!t) return NaN; if (t.includes(':')) { const [m, s] = t.split(':'); return (+m) * 60 + (+s); } return +t; };
const fmtDur = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min ${String(s % 60).padStart(2, '0')} s`; };
const FORM_FACTOR = 0.6;   // a formation / out lap burns about 60 % of a racing lap's fuel (slow, low load)
const MIN_TREND_LAPS = 6;
// clean lap = valid and within 5 % of the best valid lap (no out/in laps, no big traffic or off-track laps).
// Uses the backend's per-lap `clean` flag when it exists; otherwise computed here.
function stintClean(rows) {
  const best = Math.min(...rows.filter(r => r.valid).map(r => r.time));
  return rows.map(r => typeof r.clean === 'boolean' ? r.clean : !!(r.valid && r.time <= 1.05 * best));
}
const STC = Object.assign({sl: null, ref: null}, (() => { try { return JSON.parse(localStorage.getItem('ibt-stint-corr-v1') || '{}')[M.car] || {}; } catch (e) { return {}; } })());   // editable fuel correction: s per litre, reference load (l)
const saveSTC = () => { try { const o = JSON.parse(localStorage.getItem('ibt-stint-corr-v1') || '{}'); o[M.car] = STC; localStorage.setItem('ibt-stint-corr-v1', JSON.stringify(o)); } catch (e) {} };
function stintCorr() {   // per-lap fuel-corrected times, corrected to a reference fuel load (default: fuel at the start of the first clean lap)
  const rows = ST.laps, cl = stintClean(rows), sl = STC.sl != null && isFinite(STC.sl) ? +STC.sl : (ST.fuel_effect_s_per_l != null ? ST.fuel_effect_s_per_l : 0.03);
  const first = rows.find((r, i) => cl[i] && r.fuel_start_l != null), ref = STC.ref != null && isFinite(STC.ref) ? +STC.ref : (first ? first.fuel_start_l : null);
  const used = lap => { const l = LAPS.find(q => q.lap === lap); return l && l.fuel_used != null ? l.fuel_used : 0; };
  const corr = rows.map(r => r.fuel_start_l == null || ref == null ? r.time : r.time - sl * ((r.fuel_start_l - used(r.lap) / 2) - ref));
  return {rows, cl, sl, ref, corr};
}
function stintFit() {   // longest run of consecutive clean laps (>= 6) -> slope +- standard error of the corrected time
  const {rows, cl, corr} = stintCorr(); let best = [], cur = [];
  rows.forEach((r, i) => { if (!cl[i]) { cur = []; return; } if (cur.length && r.lap !== cur[cur.length - 1].lap + 1) cur = []; cur.push({lap: r.lap, y: corr[i]}); if (cur.length > best.length) best = cur.slice(); });
  const n = best.length, nClean = cl.filter(Boolean).length;
  if (n < MIN_TREND_LAPS) return {n, nClean};
  const mx = mean(best.map(r => r.lap)), my = mean(best.map(r => r.y));
  let sxy = 0, sxx = 0, syy = 0; for (const r of best) { sxy += (r.lap - mx) * (r.y - my); sxx += (r.lap - mx) ** 2; syy += (r.y - my) ** 2; }
  if (!sxx) return {n, nClean};
  const slope = sxy / sxx, icpt = my - slope * mx, sse = best.reduce((t, r) => t + (r.y - (slope * r.lap + icpt)) ** 2, 0), se = Math.sqrt(sse / (n - 2) / sxx), r2 = syy ? 1 - sse / syy : null;
  return {slope, icpt, se, r2, n, nClean, x0: best[0].lap, x1: best[n - 1].lap};
}
if (ST && ST.laps && ST.laps.length) {
  const fuelOf = lap => { const l = LAPS.find(q => q.lap === lap); return l ? l.fuel_used : null; };
  const defaults = () => {
    const cl = stintClean(ST.laps), vt = ST.laps.filter((r, i) => cl[i]).map(r => r.time);   // median of the clean laps
    return {mode: 'min', len: 60, lap: vt.length ? +median(vt).toFixed(1) : '', fuel: ST.fuel_per_lap_l != null ? ST.fuel_per_lap_l : '', tank: ST.tank_l != null ? ST.tank_l : '', form: 1, margin: 1};
  };
  let CALC = Object.assign(defaults(), (() => { try { return JSON.parse(localStorage.getItem('ibt-stint-calc-v1') || '{}')[M.car] || {}; } catch (e) { return {}; } })());
  const saveCalc = () => { try { const o = JSON.parse(localStorage.getItem('ibt-stint-calc-v1') || '{}'); o[M.car] = CALC; localStorage.setItem('ibt-stint-calc-v1', JSON.stringify(o)); } catch (e) {} };
  function calc() {   // -> {err:[...]} or the full plan
    const c = CALC, err = [], num = (v, lo, hi, nm, unit) => { const x = typeof v === 'string' ? (nm === 'lap time' ? parseTime(v) : +v.replace(',', '.')) : +v; if (v === '' || v == null || !isFinite(x)) { err.push(`${nm}: enter a number`); return null; } if (x < lo || x > hi) { err.push(`${nm}: ${lo}–${hi}${unit || ''}`); return null; } return x; };
    const len = num(c.len, 1, c.mode === 'min' ? 1440 : 2000, c.mode === 'min' ? 'race length' : 'race laps', c.mode === 'min' ? ' min' : ''), lap = num(c.lap, 20, 1200, 'lap time', ' s'), fpl = num(c.fuel, 0.05, 80, 'fuel per lap', ' l'), tank = num(c.tank, 1, 600, 'tank', ' l'), form = num(c.form, 0, 5, 'formation laps'), mar = num(c.margin, 0, 10, 'safety margin', ' laps');
    if (err.length) return {err};
    const N = c.mode === 'min' ? Math.floor(len * 60 / lap) + 1 : Math.round(len);   // timed race: the lap in progress when the clock hits zero is completed
    const formFuel = form * fpl * FORM_FACTOR, marFuel = mar * fpl, total = N * fpl + formFuel + marFuel;
    const R1 = Math.floor((tank - formFuel - marFuel) / fpl), R = Math.floor((tank - marFuel) / fpl);
    if (R < 1 || R1 < 1) return {err: [`The tank (${tank} l) cannot hold one lap of fuel plus the margin (${(fpl + marFuel).toFixed(1)} l).`]};
    const stops = Math.max(0, Math.ceil((N - R1) / R)), win = [];
    for (let k = 1; k <= stops; k++) { const latest = Math.min(N - 1, R1 + (k - 1) * R), earliest = Math.max(1, N - (stops - k + 1) * R); win.push({k, earliest, latest}); }
    const per = [], sl = N / (stops + 1); let lapNo = 0;
    for (let k = 0; k <= stops; k++) { const laps = Math.round(sl * (k + 1)) - lapNo; per.push({k: k + 1, from: lapNo + 1, to: lapNo + laps, laps, fuel: laps * fpl + marFuel + (k === 0 ? formFuel : 0)}); lapNo += laps; }
    return {N, len, lap, fpl, tank, form, mar, formFuel, marFuel, total, R1, R, stops, win, per, raceTime: N * lap};
  }
  const F2 = v => (+v).toFixed(2);
  defSheet('stint', 'Stint', () =>
    PNL('stlap', 'stlap', 'Lap time vs lap · raw and fuel-corrected', {pl: '<label class="mut" style="font-size:11.5px" title="Seconds of lap time per litre of fuel on board (default from the analyzer)">1 litre of fuel costs <input class="inp" id="stsl" style="width:58px;padding:1px 4px" inputmode="decimal"> s/lap</label><label class="mut" style="font-size:11.5px" title="Laps are corrected to this fuel load. Default: fuel at the start of the first clean lap">compare laps as if carrying <input class="inp" id="stref" style="width:54px;padding:1px 4px" inputmode="decimal"> l</label><span id="stfit"></span>', body: CHW('stlapg')}) +
    PNL('stfuel', 'stfuel', 'Fuel per lap · fuel on board', {pl: '<span id="stfk"></span>', body: CHW('stfuelg')}) +
    PNL('stcalc', 'stcalc', 'Fuel &amp; pit calculator', {cls: 'side auto', pb: 'pad', body: '<div id="stcb"></div>' + '<p class="hint stplan" style="padding:10px 0 0">Planning a team race with stints and driver changes? <a href="/race">Race planner →</a></p>'}),
    {
      init() {
        const el = $('stcb'), c = CALC, inp = (k, lbl, o = {}) => `<label class="cl2"><span>${lbl}</span><input class="inp" data-k="${k}" ${o.type ? `type="${o.type}"` : ''} ${o.attrs || ''} value="${esc(c[k])}" inputmode="decimal"></label>`;
        el.innerHTML = `<div class="hint" style="padding:0 0 8px">Plan a race from this session's pace and consumption. Edit any value; everything is checked as you type. Fuel plan only: pit-lane time is not included.</div>
          <div class="cgrid"><label class="cl2"><span>Race length by</span><select class="inp" data-k="mode"><option value="min">minutes</option><option value="laps">laps</option></select></label>${inp('len', 'Race length')}
          ${inp('lap', 'Average lap time (m:ss.s or s)')}${inp('fuel', 'Fuel per lap (l)')}${inp('tank', 'Tank capacity (l)')}${inp('form', 'Formation / out laps (about 60 % of a racing lap each)')}${inp('margin', 'Safety margin (laps of fuel)')}</div>
          <div class="qrow"><button class="pill" data-fp="med" type="button" title="Use the median fuel per clean lap of this session">Fuel: session median</button><button class="pill" data-fp="max" type="button" title="Use the highest fuel per lap of this session (safer)">Fuel: session max</button><button class="pill" data-fp="reset" type="button" title="Reset every field to this session's values">Reset all to this session</button></div>
          <div id="stcout"></div>`;
        el.querySelector('[data-k=mode]').value = c.mode;
        const upd = e => { const t = e.target, k = t.dataset.k; if (!k) return; CALC[k] = t.value; if (k === 'mode') { t.value = CALC.mode; $('stcb').querySelector('[data-k=len]').previousElementSibling.textContent = CALC.mode === 'min' ? 'Race length (min)' : 'Race length (laps)'; } saveCalc(); this.out(); };
        el.addEventListener('input', upd); el.addEventListener('change', upd);
        const corrIn = () => { const a = parseFloat(String($('stsl').value).replace(',', '.')), b = parseFloat(String($('stref').value).replace(',', '.')); STC.sl = isFinite(a) && a >= 0 && a < 1 ? a : null; STC.ref = isFinite(b) && b >= 0 ? b : null; saveSTC(); this.head(); dirty(c => c.id === 'stlapg'); flush(); };
        if (!this._cb) { this._cb = 1; $('stsl').addEventListener('change', corrIn); $('stref').addEventListener('change', corrIn); }
        el.addEventListener('click', e => { const b = e.target.closest('[data-fp]'); if (!b) return; const d = defaults(); if (b.dataset.fp === 'med') CALC.fuel = d.fuel; else if (b.dataset.fp === 'max') CALC.fuel = ST.fuel_per_lap_max_l != null ? ST.fuel_per_lap_max_l : d.fuel; else CALC = d; saveCalc(); this.init(); });
        el.querySelector('[data-k=len]').previousElementSibling.textContent = c.mode === 'min' ? 'Race length (min)' : 'Race length (laps)';
        this.head(); this.out();
      },
      onOpen() { this.head(); dirty(c => c.sheet === 'stint'); },
      head() {
        const fit = stintFit(), sl = $('stfit'), fk = $('stfk'); if (!sl) return;
        const sc = stintCorr(), si = $('stsl'), sr = $('stref'); if (si && document.activeElement !== si) si.value = (+sc.sl).toFixed(3); if (sr && document.activeElement !== sr) sr.value = sc.ref != null ? (+sc.ref).toFixed(1) : '';
        if (fit.slope == null) sl.innerHTML = `<span class="dim">Not enough similar laps for a tyre-wear trend (needs ${MIN_TREND_LAPS}+).</span>`;
        else { const sig = Math.abs(fit.slope) > 2 * fit.se, cls = sig && fit.slope > 0 ? 'cl' : 'dim';   // red only when clearly slower; never green
          sl.innerHTML = `<span class="${cls}" title="Slope of the fuel-corrected lap time over ${fit.n} consecutive clean laps (laps ${fit.x0}-${fit.x1}) ± one standard error. Grey = not clearly different from zero.">${sig ? `getting ${Math.abs(fit.slope).toFixed(2)} s ${fit.slope > 0 ? 'slower' : 'faster'} per lap` : 'no clear lap-time trend'}</span> <span class="dim">· ${fit.n} clean laps${sig ? (fit.slope > 0 ? ' · likely tyre wear' : ' · fuel burn-off / learning, not tyre wear') : ''}</span>`; }
        fk.innerHTML = `<span style="margin-right:10px">median <b>${ST.fuel_per_lap_l != null ? ST.fuel_per_lap_l.toFixed(2) : '–'} l/lap</b></span><span class="dim">max ${ST.fuel_per_lap_max_l != null ? ST.fuel_per_lap_max_l.toFixed(2) : '–'} · ${(ST.fuel_per_lap_l && L ? ST.fuel_per_lap_l / (L / 1000) : 0).toFixed(3)} l/km</span>`;
      },
      out() {
        const r = calc(), el = $('stcout');
        if (r.err) { el.innerHTML = `<div class="cerr">${r.err.map(esc).join('<br>')}</div>`; return; }
        const W = 380, H = 58, sx = v => (v / r.N * (W - 8) + 4).toFixed(1);
        let svg = `<svg width="100%" viewBox="0 0 ${W} ${H}" style="display:block;margin-top:6px"><rect x="4" y="22" width="${W - 8}" height="14" rx="3" fill="#1b2029"/>`;
        r.win.forEach(w => { svg += `<rect x="${sx(w.earliest - 1)}" y="18" width="${Math.max(3, (w.latest - w.earliest + 1) / r.N * (W - 8)).toFixed(1)}" height="22" rx="3" fill="rgba(245,208,32,.55)" stroke="#f5d020"><title>Stop ${w.k}: pit on lap ${w.earliest}–${w.latest}</title></rect><text x="${sx((w.earliest + w.latest) / 2 - 1)}" y="12" text-anchor="middle" fill="#f5d020" font-size="10">stop ${w.k}</text>`; });
        for (let q = 0; q <= r.N; q += Math.max(1, Math.round(r.N / 10))) svg += `<line x1="${sx(q)}" x2="${sx(q)}" y1="40" y2="44" stroke="#5d6575"/><text x="${sx(q)}" y="55" text-anchor="middle" fill="#8a92a3" font-size="9.5">${q}</text>`;
        svg += '</svg>';
        el.innerHTML = (ST.laps.some(q => q.fuel_start_l != null && q.fuel_start_l > r.tank + 0.5) ? `<div class="cerr">Tank capacity (${F2(r.tank)} l) is smaller than the fuel at the start of a lap in this session (${F2(Math.max(...ST.laps.map(q => q.fuel_start_l || 0)))} l): check the tank value.</div>` : '') + `<div class="cres"><div class="kpi"><small>Race</small><b>${r.N} laps</b><span>${fmtDur(r.raceTime)} at ${fmt(r.lap)}${CALC.mode === 'min' ? ' · incl. the lap in progress at the flag' : ''}</span></div>
          <div class="kpi"><small>Total fuel</small><b>${F2(r.total)} l</b><span>${F2(r.N * r.fpl)} race + ${F2(r.formFuel)} formation + ${F2(r.marFuel)} margin</span></div>
          <div class="kpi"><small>Stops needed</small><b>${r.stops}</b><span>${r.stops ? `${r.R1} laps on the first tank, ${r.R} on each refill` : `finishes on one tank (${r.R1} laps of range, ${r.N} needed)`}</span></div></div>
          <h3 class="sm" style="margin:10px 0 4px">Fuel per stint (balanced)</h3><table class="tbl"><thead><tr><th class="l">Stint</th><th>Laps</th><th>Fuel l</th><th>Margin left</th></tr></thead><tbody>${r.per.map(p => `<tr><td class="l">${p.k}</td><td>${p.from}–${p.to} <span class="dim">(${p.laps})</span></td><td>${F2(p.fuel)}</td><td class="${p.fuel > r.tank + 1e-6 ? 'cl' : 'cg'}">${p.fuel > r.tank + 1e-6 ? 'over tank' : F2(r.tank - p.fuel) + ' l'}</td></tr>`).join('')}</tbody></table>
          <h3 class="sm" style="margin:10px 0 4px">Pit window by lap</h3>${r.win.length ? `<table class="tbl"><thead><tr><th class="l">Stop</th><th>Earliest lap</th><th>Latest lap</th><th>Window</th></tr></thead><tbody>${r.win.map(w => `<tr><td class="l">${w.k}</td><td>${w.earliest}</td><td>${w.latest}</td><td>${w.latest - w.earliest + 1} laps${w.earliest > w.latest ? ' <span class="cl">none: add a stop</span>' : ''}</td></tr>`).join('')}</tbody></table>${svg}<div class="hint" style="padding:4px 0 0">Latest = last lap you can enter the pits with the safety margin still in the tank; earliest = the stop after which one more tank is enough to reach the flag.</div>` : '<div class="hint" style="padding:0">No stop needed. Spare fuel at the flag (tank − total, after the safety margin): ' + F2(r.tank - r.total) + ' l.</div>'}`;
      }
    });
  reg('stlapg', 'stint', gd => {
    const {rows, cl, sl, ref, corr} = stintCorr(), fit = stintFit(), x = rows.map(r => r.lap), vmask = rows.map(r => r.valid);
    const tr = [{x, y: rows.map(r => r.time), mode: 'lines+markers', name: 'raw', line: {color: '#6b7a90', width: 1.2, dash: 'dot'}, marker: {size: 7, color: vmask.map(v => v ? '#8a92a3' : 'rgba(0,0,0,0)'), line: {color: '#8a92a3', width: 1.5}}, hovertemplate: 'lap %{x}: %{y:.3f} s raw<extra></extra>'},
      {x, y: corr, mode: 'lines+markers', name: 'fuel-corrected', line: {color: CA, width: 2}, marker: {size: 8, color: cl.map(v => v ? CA : 'rgba(0,0,0,0)'), line: {color: CA, width: 2}}, hovertemplate: 'lap %{x}: %{y:.3f} s corrected<extra></extra>'}];
    if (fit.slope != null) { const xs = [fit.x0, fit.x1]; tr.push({x: xs, y: xs.map(v => fit.slope * v + fit.icpt), mode: 'lines', name: 'trend', line: {color: Math.abs(fit.slope) > 2 * fit.se && fit.slope > 0 ? LOSS : '#8a92a3', width: 2, dash: 'dash'}, hoverinfo: 'skip'}); }
    const ys = rows.map(r => r.time).concat(corr).filter(v => v != null), lo = Math.min(...ys), hi = Math.max(...ys);
    P('stlapg', tr, Object.assign({}, BASEL, {margin: {l: 62, r: 14, t: 34, b: 38}, hovermode: 'closest', dragmode: false, showlegend: false,
      xaxis: Object.assign({}, AX, {dtick: 1, title: ttl('Lap', 4), fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('Lap time s'), range: [lo - (hi - lo) * .08, hi + (hi - lo) * .08], fixedrange: true}),
      annotations: [{xref: 'paper', yref: 'paper', x: 0, y: 1, yanchor: 'bottom', xanchor: 'left', showarrow: false, font: {size: 10.5, color: MUT}, text: `<span style="color:#8a92a3">○ raw (hollow = invalid)</span> · <span style="color:${CA}">● corrected to ${ref != null ? ref.toFixed(0) + ' l on board' : 'no reference load'} at ${(+sl).toFixed(3)} s per litre (hollow = not a clean lap)</span> · <span style="color:#8a92a3">- - trend</span>`}]}), CFGS);
  });
  reg('stfuelg', 'stint', gd => {
    const rows = ST.laps, x = rows.map(r => r.lap), used = rows.map(r => fuelOf(r.lap));
    const tr = [{type: 'bar', x, y: used, name: 'fuel used', marker: {color: 'rgba(77,208,225,.55)', line: {color: '#4dd0e1', width: 1}}, hovertemplate: 'lap %{x}: %{y:.2f} l<extra></extra>'},
      {type: 'scatter', mode: 'lines+markers', x, y: rows.map(r => r.fuel_start_l), yaxis: 'y2', name: 'fuel at lap start', line: {color: WARN, width: 2}, marker: {size: 6}, hovertemplate: 'lap %{x}: %{y:.1f} l on board at the start<extra></extra>'}];
    const med = ST.fuel_per_lap_l, sh = med != null ? [{type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: med, y1: med, line: {color: '#4dd0e1', width: 1, dash: 'dot'}}] : [];
    const uu = used.filter(v => v != null);
    P('stfuelg', tr, Object.assign({}, BASEL, {margin: {l: 62, r: 62, t: 34, b: 38}, hovermode: 'closest', dragmode: false, showlegend: false, shapes: sh,
      xaxis: Object.assign({}, AX, {dtick: 1, title: ttl('Lap', 4), fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('Fuel used per lap l'), range: [0, uu.length ? Math.max(...uu) * 1.25 : 4], fixedrange: true}),
      yaxis2: Object.assign({}, AX, {title: ttl('Fuel on board l'), overlaying: 'y', side: 'right', showgrid: false, rangemode: 'tozero', fixedrange: true}),
      annotations: [{xref: 'paper', yref: 'paper', x: 0, y: 1, yanchor: 'bottom', xanchor: 'left', showarrow: false, font: {size: 10.5, color: MUT}, text: `<span style="color:#4dd0e1">▮ fuel used per lap</span> · <span style="color:${WARN}">● fuel on board at the start of the lap</span>`}]}), CFGS);
  });
} else {
  defSheet('stint', 'Stint', () => PNL('stempty', 'stlap', 'Stint &amp; race prep', {body: '<div class="empty"><h4>No stint data</h4>This file has no fuel data, so the calculator cannot be pre-filled. Enter the values by hand.</div>'}), {});
}
