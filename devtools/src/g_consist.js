
// ================================================================ consistency worksheet
const KINC = new Set(LAPS.map((l, i) => i).filter(i => isClean(LAPS[i])));
let KMODE = 'bp';
const segIdx = ci => { const c = C[ci], n = NPT; return [clamp(Math.round(c.seg_start_m / STEP), 0, n - 1), c.seg_end_m > c.seg_start_m ? Math.min(n - 1, Math.round(c.seg_end_m / STEP)) : n - 1]; };
function kLaps() { return [...KINC].sort((a, b) => a - b); }
function kBest() { let b = -1; for (const i of KINC) if (b < 0 || LAPS[i].time < LAPS[b].time) b = i; return b; }
defSheet('consist', 'Consistency', () =>
  PNL('klaps', 'claps', 'Laps in the overlay', {cls: 'side', body: '<div id="kselbar" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px"><span class="dim" style="margin-right:2px">Select</span><button class="pill" type="button" data-ksel="clean" title="Valid laps within 5 % of your best (default)">Clean</button><button class="pill" type="button" data-ksel="all">All</button><button class="pill" type="button" data-ksel="valid">Valid</button><button class="pill" type="button" data-ksel="none">None</button></div><div id="klapsb"></div><div class="hint" style="padding:8px 0">Tick laps to include them, or use the buttons at the top. <b>Clean</b> laps (valid, within 5 % of your best) are on by default; <b>slow</b> marks valid laps that are further off. You / Ref are always drawn highlighted.</div>'}) +
  PNL('kmap', 'ckmap', 'Track map', {cls: 'side', pl: '<span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--ref)"></i>Ref</span>', body: CHW('kmap')}) +
  PNL('ktr', 'ctr', 'Selected laps overlaid · speed, and time vs the fastest ticked lap (not the reference)', {pl: '<span><i style="background:#8a92a3"></i>laps</span><span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--ref)"></i>Ref</span><span>shaded = min/max band</span>', body: CHW('ktrg', true)}) +
  PNL('kscat', 'cscat', '<span id="ksctitle">Per-corner scatter</span>', {pl: '<button class="pill on" data-k="bp" title="Brake point vs apex speed, one dot per lap">Brake vs apex</button><button class="pill" data-k="ct" title="Apex speed vs corner time, one dot per lap">Apex vs time</button>', body: CHW('kscg')}) +
  PNL('kstd', 'cstd', '<span id="kstdt">Lap-to-lap spread per sector / corner</span>', {body: '<div id="kstdb" style="padding:0 14px 8px"></div>'}) +
  PNL('kph', 'cph', 'Driving phases (% of lap time)', {body: CHW('kphg')}) +
  PNL('kgg', 'cgg', 'Friction circle (g-g)', {pl: '<span>● You ◆ Ref</span>', body: CHW('kggg')}) +
  PNL('kst', 'cst', 'Steering vs lateral g', {pl: '<span id="kstn"></span>', body: CHW('kstg')}),
  {
    init() {
      $('kselbar').addEventListener('click', e => { const b = e.target.closest('[data-ksel]'); if (!b) return; const k = b.dataset.ksel;
        KINC.clear(); if (k !== 'none') LAPS.forEach((l, i) => { if (k === 'all' || (k === 'valid' && l.valid) || (k === 'clean' && isClean(l))) KINC.add(i); });
        this.draw(); dirty(c => c.sheet === 'consist'); flush(); });
      $('klapsb').addEventListener('click', e => { const r = e.target.closest('[data-i]'); if (!r) return; const i = +r.dataset.i; if (KINC.has(i)) KINC.delete(i); else KINC.add(i); this.draw(); dirty(c => c.sheet === 'consist'); flush(); });
      $('pl-kscat').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; KMODE = b.dataset.k; $('pl-kscat').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); CH.kscg.dirty = true; flush(); });
      $('pb-kstd').addEventListener('click', e => { const r = e.target.closest('tr[data-c]'); if (r) clickCorner(+r.dataset.c, e, {zoom: false, cursor: false}); });
      this.draw();
    },
    redraw: ['pair', 'corner', 'open'],
    draw() {
      if (!this.built || !DV) return;
      const best = kBest();
      $('klapsb').innerHTML = LAPS.map((l, i) => { const on = KINC.has(i), d = best >= 0 ? l.time - LAPS[best].time : 0;
        return `<div class="lap ${i === A ? 'you' : ''} ${i === B ? 'ref' : ''} ${l.valid ? '' : 'inv'}" data-i="${i}" style="grid-template-columns:22px 26px 1fr 58px"><input type="checkbox" ${on ? 'checked' : ''} tabindex="-1" style="pointer-events:none"><span class="n">${esc(l.lap)}</span><span class="t">${fmt(l.time)}</span><span class="d">${i === best ? '<span class="cb">best</span>' : '+' + d.toFixed(3)}</span>${l.valid && !isClean(l) ? '<span class="slowtag" style="grid-column:2/5;font-size:14px;color:#f5d020">slow lap: more than 5 % off your best</span>' : ''}
        <span class="mut" style="grid-column:2/5;font-size:14px">top ${l.top_speed != null ? l.top_speed.toFixed(0) : '–'} · min ${l.min_speed != null ? l.min_speed.toFixed(0) : '–'} km/h · ABS ${l.abs_pct == null ? 'n/a' : n1(l.abs_pct) + '%'}${(l.flags || []).length ? ' · ' + l.flags.map(esc).join(', ') : ''}</span></div>`; }).join('');
      this.stats();
    },
    stats() {
      const laps = kLaps(), n = laps.length; if (!n || !NC && !SECS.length) { $('kstdb').innerHTML = '<div class="hint">Select at least one lap.</div>'; return; }
      $('kstdt').textContent = `Lap-to-lap spread per sector / corner · n = ${n} lap${n === 1 ? '' : 's'}`;
      const fz = (v, d) => v == null || !isFinite(v) ? '–' : v.toFixed(d), rows = [], G2 = 2 * STEP;
      const row = (lbl, ci, ts, extra) => { const m = mean(ts), sd = n > 1 ? stdev(ts) : null; rows.push(Object.assign({lbl, ci, mean: m, med: median(ts), sd, cv: sd != null && m ? sd / m * 100 : null, min: Math.min(...ts), max: Math.max(...ts)}, extra || {})); };
      row('Lap', -2, laps.map(i => LAPS[i].time));
      SECS.forEach((s, si) => { const vs = laps.map(i => (LAPS[i].sectors || [])[si]).filter(v => v != null); if (vs.length) row(s.label, -1, vs); });
      C.forEach((c, ci) => { const ts = laps.map(i => segTime(i, ci)), P = laps.map(i => kpOf(i, ci)), br = P.filter(p => !p.kink), av = laps.map((i, q) => S[i].v[P[q].ka]);
        row(c.label, ci, ts, {nb: br.length, bsd: br.length > 1 ? stdev(br.map(p => p.kb * STEP)) : null, vsd: n > 1 ? stdev(av) : null, tsd: n > 1 ? stdev(P.map(p => p.kt * STEP)) : null, vmean: mean(av)}); });
      // fixed bands on the relative spread (σ as % of the segment time): comparable between long and short corners and between sessions
      const band = cv => cv == null ? '' : cv < 1 ? '' : `style="background:rgba(245,208,32,${cv < 2 ? .12 : cv < 3 ? .22 : .34})"`;
      const dm = v => v == null ? '–' : v < G2 ? `<span class="dim" title="below the ${G2} m resolution of the distance grid">&lt; ${G2}</span>` : v.toFixed(0);
      let h = `<table class="tbl"><thead><tr><th class="l">Corner</th><th class="dx" title="mean time over the selected laps">Mean s</th><th class="dx" title="median time: less affected by one odd lap">Median s</th><th title="how much the time changes from lap to lap">Spread s</th><th title="spread as % of the corner time: compare corners with this">Spread %</th><th class="dx">Best s</th><th class="dx">Worst s</th><th class="dx" title="spread of the brake point; only laps where you braked (n braking laps in brackets)">Spread brake point m</th><th class="dx">Mean apex km/h</th><th class="dx" title="spread of the lowest speed">Spread apex km/h</th><th class="dx" title="spread of the point where you are back on full throttle">Spread full throttle m</th></tr></thead><tbody>`;
      for (const r of rows) h += `<tr ${r.ci >= 0 ? `data-c="${r.ci}"` : ''} class="${r.ci >= 0 && inSel(r.ci) ? 'sel' : ''}"><td class="l"><b>${esc(r.lbl)}</b>${r.ci === -1 ? ' <span class="dim">sector</span>' : ''}</td><td class="dx">${fz(r.mean, 2)}</td><td class="dx">${fz(r.med, 2)}</td><td ${band(r.cv)}><b>${fz(r.sd, 2)}</b></td><td ${band(r.cv)}>${fz(r.cv, 1)}</td><td class="cb dx">${fz(r.min, 2)}</td><td class="dx">${fz(r.max, 2)}</td>`
        + (r.ci >= 0 ? `<td class="dx">${dm(r.bsd)}${r.nb < n ? ` <span class="dim">(${r.nb})</span>` : ''}</td><td class="dx">${fz(r.vmean, 0)}</td><td class="dx">${fz(r.vsd, 1)}</td><td class="dx">${dm(r.tsd)}</td>` : '<td class="dx"></td><td class="dx"></td><td class="dx"></td><td class="dx"></td>') + '</tr>';
      const note = n < 6 ? `<div class="hint" style="padding:6px 0 0">Only ${n} lap${n === 1 ? '' : 's'}: spread numbers are rough; differences under about 0.1 s are noise.</div>` : '';
      $('kstdb').innerHTML = h + '</tbody></table>' + note + '<div class="hint" style="padding:4px 0 0">Yellow shading: spread as % of the corner time · none under 1 %, light 1–2 %, medium 2–3 %, strong over 3 %.</div>';
    }
  });
// track map next to the lap times: the Driver sheet's map (You / Ref, colour mode, cursor, zoom and selected corner)
reg('kmap', 'consist', mapRender(true, CFG_STATIC), {bind: bindMapClick, ...MAPHOOKS});
reg('ktrg', 'consist', gd => {
  const laps = kLaps(), best = kBest(), none = best < 0;   // nothing ticked: show You / Ref only
  const n = NPT, tb = S[none ? A : best].t, lo = new Array(n), hi = new Array(n), dlo = new Array(n), dhi = new Array(n);
  if (!none) for (let k = 0; k < n; k++) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const i of laps) { const v = S[i].v[k], q = S[i].t[k] - tb[k]; if (v < a) a = v; if (v > b) b = v; if (q < c) c = q; if (q > d) d = q; } lo[k] = a; hi[k] = b; dlo[k] = c; dhi[k] = d; }
  const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L;
  const lay = Object.assign({}, BASEL, {margin: {l: 74, r: 16, t: 14, b: 36}, hovermode: false, dragmode: MOBILE ? false : 'zoom', shapes: [], annotations: []});
  lay.yaxis = Object.assign({domain: [.36, 1], title: ttl('Speed km/h'), fixedrange: true}, AX);
  lay.yaxis2 = Object.assign({domain: [0, .31], title: ttl('Time vs fastest ticked lap s'), fixedrange: true, zeroline: true, zerolinecolor: '#3a414d'}, AX);
  lay.xaxis = Object.assign({}, AX, {anchor: 'y2', range: [x0, x1], title: ttl('Distance (m)', 4), fixedrange: MOBILE});
  C.forEach(c => lay.annotations.push({xref: 'x', yref: 'paper', x: c.apex_m, y: 1, yanchor: 'bottom', text: c.label, showarrow: false, font: {size: 10.5, color: MUT}}));
  const tr = [], gray = 'rgba(150,160,180,.32)';
  if (none) lay.annotations.push({xref: 'paper', yref: 'paper', x: .5, y: .7, text: 'No laps selected · showing You and Ref only (Δ to You)', showarrow: false, font: {size: 12, color: MUT}});
  if (!none) tr.push({x: dist, y: hi, mode: 'lines', line: {width: 0}, hoverinfo: 'skip'}, {x: dist, y: lo, mode: 'lines', line: {width: 0}, fill: 'tonexty', fillcolor: 'rgba(150,160,180,.13)', hoverinfo: 'skip'});
  if (!none) tr.push({x: dist, y: dhi, yaxis: 'y2', mode: 'lines', line: {width: 0}, hoverinfo: 'skip'}, {x: dist, y: dlo, yaxis: 'y2', mode: 'lines', line: {width: 0}, fill: 'tonexty', fillcolor: 'rgba(150,160,180,.13)', hoverinfo: 'skip'});
  for (const i of laps) { if (i === A || i === B) continue; tr.push({x: dist, y: S[i].v, mode: 'lines', line: {color: gray, width: 1}, hoverinfo: 'skip'}, {x: dist, y: S[i].t.map((t, k) => t - tb[k]), yaxis: 'y2', mode: 'lines', line: {color: gray, width: 1}, hoverinfo: 'skip'}); }
  for (const [i, col] of [[B, CB], [A, CA]]) tr.push({x: dist, y: S[i].v, mode: 'lines', line: {color: col, width: 2}, hoverinfo: 'skip'}, {x: dist, y: S[i].t.map((t, k) => t - tb[k]), yaxis: 'y2', mode: 'lines', line: {color: col, width: 2}, hoverinfo: 'skip'});
  P('ktrg', tr, lay);
}, {cur: true, redraw: ['onCorner'],
  bind(gd) { gd.on('plotly_relayout', ev => { let r = null; if (ev['xaxis.range']) r = ev['xaxis.range']; else if (ev['xaxis.range[0]'] !== undefined) r = [ev['xaxis.range[0]'], ev['xaxis.range[1]']]; if (ev['xaxis.autorange']) { if (xRange) { xRange = null; view = {t: 'lap'}; rangeApply(); } Plotly.relayout(gd, {'xaxis.range': [0, L]}); return; } if (!r) return; if (xRange && Math.abs(r[0] - xRange[0]) < .5 && Math.abs(r[1] - xRange[1]) < .5) return; xRange = [Math.max(0, r[0]), Math.min(L, r[1])]; view = {t: 'free'}; rangeApply(); }); },
  onRange(gd) { if (gd._fullLayout) Plotly.relayout(gd, {'xaxis.range': [xRange ? xRange[0] : 0, xRange ? xRange[1] : L]}); }});
reg('kscg', 'consist', gd => {
  if (!NC) return;
  const laps = kLaps(), c = C[selC], [k0, k1] = segIdx(selC);
  const pt = i => { const p = kpOf(i, selC), s = S[i]; return KMODE === 'bp' ? {x: p.kb * STEP, y: s.v[p.ka]} : {x: s.v[p.ka], y: s.t[k1] - s.t[k0]}; };
  $('ksctitle').textContent = `${c.label} · ${laps.length} laps`;
  const others = laps.filter(i => i !== A && i !== B), tr = [];
  const st = others.map(i => segTime(i, selC));
  tr.push({x: others.map(i => pt(i).x), y: others.map(i => pt(i).y), mode: 'markers+text', text: others.map(i => i < NS ? '' + LAPS[i].lap : ''), textposition: 'top center', textfont: {size: 10, color: MUT}, marker: {size: 10, color: st, colorscale: 'Viridis', showscale: others.length > 1, colorbar: {thickness: 8, len: .8, title: {text: 'corner s', side: 'right'}, tickfont: {size: 10}}, line: {color: '#0a0c10', width: 1}}, hovertemplate: others.map(i => `${esc(lapName(i))}`).map(t => t + '<extra></extra>')});
  for (const [i, col, who] of [[B, CB, 'Ref'], [A, CA, 'You']]) { const p = pt(i); tr.push({x: [p.x], y: [p.y], mode: 'markers+text', text: [who], textposition: 'bottom center', textfont: {size: 10.5, color: col}, marker: {size: 13, color: col, symbol: i < NS ? 'circle' : 'diamond', line: {color: '#fff', width: 1.5}}, hovertemplate: esc(lapName(i)) + '<extra></extra>'}); }
  P('kscg', tr, Object.assign({}, BASEL, {margin: {l: 62, r: 16, t: 10, b: 46}, hovermode: 'closest', dragmode: false, xaxis: Object.assign({}, AX, {title: ttl(KMODE === 'bp' ? 'Brake point (m along lap)' : 'Apex speed (km/h)', 4), fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl(KMODE === 'bp' ? 'Apex speed (km/h)' : 'Corner time (s)'), fixedrange: true})}));
}, {redraw: ['onCorner']});
// ---- the three small charts follow the selected range (sector / corner chip, zoom)
const kWhole = () => !xRange || (xRange[0] <= STEP && xRange[1] >= L - STEP);
function kRange() {   // [k0, k1] grid indices of the visible distance range
  if (kWhole()) return [0, NPT - 1];
  return [clamp(Math.floor(xRange[0] / STEP), 0, NPT - 1), clamp(Math.ceil(xRange[1] / STEP), 0, NPT - 1)];
}
function kRangeLabel() {
  if (kWhole()) return 'whole lap';
  if (view.t === 'corner' && C[view.i]) return GRP ? selLabel() : C[view.i].label;
  if (view.t === 'sec') return 'S' + (view.i + 1);
  return `${Math.round(xRange[0])}–${Math.round(xRange[1])} m`;
}
function kPhases(s, k0, k1) {   // time share of each driving phase inside [k0, k1] (same classes as the backend)
  const o = {full: 0, partial: 0, coast: 0, brake: 0, overlap: 0}; let T = 0;
  for (let k = k0; k < k1; k++) {
    const dt = s.t[k + 1] - s.t[k], th = s.thr[k], br = s.brk[k]; if (!(dt > 0) || th == null || br == null) continue;
    const braking = br >= 2, ov = braking && th >= 5;
    o[ov ? 'overlap' : braking ? 'brake' : th >= 98 ? 'full' : th < 5 ? 'coast' : 'partial'] += dt; T += dt;
  }
  for (const c in o) o[c] = T ? o[c] / T * 100 : null;
  return o;
}
function kTitle(id, base) { const el = document.querySelector(`#p-${id} .ph h3`); if (el) el.textContent = `${base} · ${kRangeLabel()}`; }
reg('kphg', 'consist', gd => {
  const cats = ['full', 'partial', 'coast', 'brake', 'overlap'], names = ['Full throttle', 'Part throttle', 'Coasting (no pedals)', 'Braking', 'Brake + throttle together'], [k0, k1] = kRange();
  const la = {phases: kPhases(S[A], k0, k1)}, lb = {phases: kPhases(S[B], k0, k1)};   // same grid method for both laps and every range (virtual refs have no backend phases)
  kTitle('kph', 'Driving phases (% of time)');
  P('kphg', [{type: 'bar', x: names, y: cats.map(c => (la.phases || {})[c]), marker: {color: CA}, hovertemplate: '%{y:.1f}%<extra>You</extra>'}, {type: 'bar', x: names, y: cats.map(c => (lb.phases || {})[c]), marker: {color: CB}, hovertemplate: '%{y:.1f}%<extra>Ref</extra>'}],
    Object.assign({}, BASEL, {barmode: 'group', margin: {l: 44, r: 10, t: 8, b: 30}, dragmode: false, yaxis: Object.assign({}, AX, {ticksuffix: '%', fixedrange: true}), xaxis: Object.assign({}, AX, {fixedrange: true})}), CFG_STATIC);
}, {redraw: ['onRange']});
reg('kggg', 'consist', gd => {
  const [k0, k1] = kRange(); kTitle('kgg', 'Friction circle (g-g)');
  const sc = (s, c, sym, nm) => ({type: 'scatter', mode: 'markers', name: nm, x: s.latg.slice(k0, k1 + 1), y: s.longg.slice(k0, k1 + 1), marker: {size: 3, color: c, opacity: .45, symbol: sym}, hoverinfo: 'skip'});
  // whole-lap grip envelope of the reference: 98th percentile of combined g (robust to single spikes)
  const comb = []; for (const s of [S[A], S[B]]) for (let k = 0; k < s.latg.length; k++) if (s.latg[k] != null && s.longg[k] != null) comb.push(Math.hypot(s.latg[k], s.longg[k]));
  comb.sort((a, b) => a - b); const R = comb.length ? comb[Math.floor(comb.length * .98)] : 2, lim = Math.max(1, R * 1.25);
  const ang = Array.from({length: 73}, (_, i) => i * 5 * Math.PI / 180);
  const ring = {type: 'scatter', mode: 'lines', x: ang.map(a => R * Math.cos(a)), y: ang.map(a => R * Math.sin(a)), line: {color: '#5b6474', width: 1, dash: 'dot'}, hoverinfo: 'skip'};
  const lay = Object.assign({}, BASEL, {margin: {l: 46, r: 10, t: 8, b: 36}, dragmode: false,
    xaxis: Object.assign({}, AX, {title: ttl('lateral g', 2), range: [-lim, lim], constrain: 'domain', fixedrange: true}),
    yaxis: Object.assign({}, AX, {title: ttl('long g  (↓ braking · accel ↑)', 2), range: [-lim, lim], scaleanchor: 'x', constrain: 'domain', fixedrange: true}),
    annotations: [{x: R * .71, y: R * .71, text: `grip limit ≈ ${R.toFixed(1)} g`, showarrow: false, xanchor: 'left', yanchor: 'bottom', font: {size: 10, color: MUT}}]});
  P('kggg', [ring, sc(S[B], CB, 'diamond', 'Ref'), sc(S[A], CA, 'circle', 'You')], lay, CFG_STATIC);
}, {redraw: ['onRange']});
reg('kstg', 'consist', gd => {
  const pct = steerPct(), sk = pct ? 'strpct' : 'str', a = S[A], b = S[B];
  const vmax = Math.max(100, a.v.reduce((m, v) => Math.max(m, v || 0), 0));
  const [k0, k1] = kRange(); kTitle('kst', 'Steering vs lateral g');
  const pts = (s, sym, scale) => { const xs = [], ys = [], vs = []; for (let k = k0; k <= Math.min(k1, s.latg.length - 1); k++) { const lg = s.longg[k], x = s.latg[k], y = s[sk][k]; if (lg == null || x == null || y == null || Math.abs(lg) >= .2) continue; xs.push(x); ys.push(y); vs.push(s.v[k]); }
    return {type: 'scatter', mode: 'markers', x: xs, y: ys, hoverinfo: 'skip', marker: {size: 4, opacity: .7, symbol: sym, color: vs, cmin: 40, cmax: vmax, colorscale: 'Viridis', showscale: scale, colorbar: scale ? {thickness: 8, len: .8, tickfont: {size: 10}} : undefined}}; };
  $('kstn').textContent = `${pct ? '% of lock (different cars)' : 'degrees'} · |long g| < 0.2 · colour = speed`;
  P('kstg', [pts(b, 'diamond', false), pts(a, 'circle', true)], Object.assign({}, BASEL, {margin: {l: 50, r: 10, t: 8, b: 36}, dragmode: false, xaxis: Object.assign({}, AX, {title: ttl('lateral g (signed)', 2), fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl(pct ? 'steering %' : 'steering °'), fixedrange: true})}), CFG_STATIC);
}, {redraw: ['onRange']});
