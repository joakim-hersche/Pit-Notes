
// ================================================================ braking worksheet
const BSC = {};
function brakeStats(i, ci) {
  const key = i + ':' + ci; if (BSC[key]) return BSC[key];
  const s = S[i], P = kpOf(i, ci), n = s.t.length, kb = P.kb, ka = P.ka, lim = Math.min(n - 1, ka + Math.round(30 / STEP));
  let pk = kb; for (let k = kb; k <= lim; k++) if (s.brk[k] > s.brk[pk]) pk = k;
  let ke = pk; while (ke < n - 1 && s.brk[ke] > 5) ke++;
  let absN = 0, dec = 0; for (let k = kb; k <= ke; k++) { if (s.abs && s.abs[k] > 0.5) absN++; if (s.longg && s.longg[k] < dec) dec = s.longg[k]; }
  const ev = eventsOf(i).filter(e => e.m >= kb * STEP - 10 && e.m <= ke * STEP + 10);
  if (noPedals(i)) { let d2 = 0; if (s.longg) for (let k = kb; k <= ka; k++) if (s.longg[k] < d2) d2 = s.longg[k];   // opponent: speed only
    return BSC[key] = {kb, ka, pk: kb, ke: kb, peak: null, dur: null, rel: null, absPct: null, ev: [], vb: s.v[kb], apexBrk: null, decel: null}; }
  return BSC[key] = {kb, ka, pk, ke, peak: s.brk[pk], dur: s.t[ke] - s.t[kb], rel: s.t[ke] - s.t[pk], absPct: s.abs ? absN / Math.max(1, ke - kb + 1) * 100 : null, ev, vb: s.v[kb], apexBrk: s.brk[ka], decel: -dec};
}
const pr = (a, b, f) => `<span class="cy">${a == null ? '–' : f(a)}</span> / <span class="cr">${b == null ? '–' : f(b)}</span>`;
const isKink = ci => { const m = DV.cm[ci]; return !(m.youB || m.refB); };   // nobody braked: flat or lift only
function iqHeat() {
  if (!HASIQ) return '<div class="hint">No input-quality data in this file.</div>';
  const sc = {}; for (const q of IQ_DEF) { let mx = 0; C.forEach((_, ci) => { const a = iqOf(A, ci), b = iqOf(B, ci); if (a && b && a[q.k] != null && b[q.k] != null) mx = Math.max(mx, Math.abs(a[q.k] - b[q.k])); }); sc[q.k] = mx || 1; }
  let h = '<table class="tbl"><thead><tr><th class="l">Corner</th>' + IQ_DEF.map(q => `<th title="${esc(q.lbl + ': ' + q.tip)}">${q.short}</th>`).join('') + '</tr></thead><tbody>';
  C.forEach((c, ci) => {
    const a = iqOf(A, ci), b = iqOf(B, ci);
    h += `<tr data-c="${ci}" class="${ci === selC ? 'sel' : ''}"><td class="l"><b>${esc(c.label)}</b></td>` + IQ_DEF.map(q => {
      const x = a ? a[q.k] : null, y = b ? b[q.k] : null; if (x == null) return '<td class="dim">–</td>';
      let bg = '';
      if (y != null && Math.abs(x - y) > Math.max(1e-9, .1 * Math.max(Math.abs(x), Math.abs(y)))) { const w = (x - y) * (q.dir || 0), al = (0.06 + 0.34 * Math.min(1, Math.abs(x - y) / sc[q.k])).toFixed(2); bg = q.dir === 0 ? '' : (w > 0 ? 'GAIN' : 'LOSS'); }
      return `<td><span class="${bg === 'GAIN' ? 'cg' : bg === 'LOSS' ? 'cl' : 'cy'}">${x.toFixed(q.dp)}</span>${y == null ? '' : '<span class="dim"> / ' + y.toFixed(q.dp) + '</span>'}</td>`;
    }).join('') + '</tr>';
  });
  return h + '</tbody></table>';
}
defSheet('braking', 'Braking', () =>
  PNL('bclist', 'bclist', 'Brake points', {cls: 'side', body: '<div id="bclistb"></div>'}) +
  PNL('btr', 'btr', '<span id="btitle">Braking</span>', {pl: '<span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--ref)"></i>Reference</span><span><i style="background:#f5d020;height:6px;width:6px;border-radius:50%"></i>ABS active</span><span>✕ lock-up / wheelspin</span>', body: CHW('btrg')}) +
  PNL('bmap', 'bmap', 'Brake zone map', {pb: 'nopad', body: CHW('bmapg') + '<div class="mleg"><span><i style="width:18px;height:6px;background:rgba(255,77,94,.7)"></i>braking zone</span><span><i style="width:10px;height:10px;border-radius:50%;border:2px solid #fff;background:#ff4d5e"></i>brake on</span><span style="color:#f5d020">✕ lock-up / wheelspin</span></div>'}) +
  PNL('btab', 'btab', 'Braking comparison · all corners <span style="color:var(--mut);text-transform:none;letter-spacing:0;font-weight:500">&nbsp;<span class="cy">you</span> / <span class="cr">ref</span> · click a row</span>', {body: '<div id="btabb" style="padding:0 14px 8px"></div>'}) +
  PNL('biq', 'biq', 'Input quality · you / ref', {pl: '<span title="Only steering and coasting are coloured: green = better than the reference, red = worse; differences under 10 % stay uncoloured. Trail braking, release and throttle ramp are information only.">green better · red worse</span>', body: '<div id="biqb" style="padding:0 10px 8px"></div>'}),
  {
    init() { $('sh-braking').classList.toggle('noiq', !HASIQ); $('pb-biq').addEventListener('click', e => { const r = e.target.closest('tr[data-c]'); if (r) selectCorner(+r.dataset.c, {zoom: false, cursor: false}); }); $('pb-bclist').addEventListener('click', e => { const r = e.target.closest('.ci'); if (r) selectCorner(+r.dataset.c, {zoom: false, cursor: false}); }); $('pb-btab').addEventListener('click', e => { const r = e.target.closest('tr[data-c]'); if (r) selectCorner(+r.dataset.c, {zoom: false, cursor: false}); }); this.draw(); },
    redraw: ['pair', 'corner', 'open'],
    iq() { $('biqb').innerHTML = iqHeat(); },
    draw() {
      if (!this.built || !DV || !NC) return;
      const nat = C.map((_, i) => i), st = ci => [brakeStats(A, ci), brakeStats(B, ci)];
      $('bclistb').innerHTML = clistHTML(ci => isKink(ci) ? 'no braking zone' : `brake ${Math.round(st(ci)[0].kb * STEP)} m · ${st(ci)[0].vb.toFixed(0)} km/h`, ci => `<span class="dim">${bdText(DV.cm[ci], 3, 1)}</span>`, ci => DV.cm[ci].youB && DV.cm[ci].refB ? DV.cm[ci].bd : 0, nat, true);
      let h = '<table class="tbl"><thead><tr><th class="l">Corner</th><th>Brake point (m from the start line)</th><th>You vs reference</th><th>Speed at brake</th><th>Peak brake %</th><th>Duration s</th><th>Peak → release s</th><th title="Brake pressure still applied exactly at the apex (minimum speed point). Trail braking usually ends just before it, so 0 here is normal: see Trail braking in Input quality">Brake still on at apex %</th><th>Peak decel g</th><th>ABS % of braking</th><th>Lock-ups / wheelspin</th></tr></thead><tbody>';
      for (const ci of nat) {
        const [x, y] = st(ci), bd = DV.cm[ci].bd, f0 = v => v.toFixed(0), f1 = v => v.toFixed(1), f2 = v => v.toFixed(2);
        if (isKink(ci)) { h += `<tr data-c="${ci}" class="${ci === selC ? 'sel' : ''}"><td class="l"><b>${esc(C[ci].label)}</b>${focBadge(ci)}</td><td colspan="10" class="l dim">no braking by either lap (flat or a lift only) (apex ${pr(DV.cm[ci].minA, DV.cm[ci].minB, f1)} km/h)</td></tr>`; continue; }
        h += `<tr data-c="${ci}" class="${ci === selC ? 'sel' : ''}"><td class="l"><b>${esc(C[ci].label)}</b>${focBadge(ci)}</td><td>${pr(DV.cm[ci].youB ? x.kb * STEP : null, DV.cm[ci].refB ? y.kb * STEP : null, f0)}</td><td class="dim">${bdText(DV.cm[ci], 3, 2)}</td><td>${pr(x.vb, y.vb, f1)}</td><td>${pr(x.peak, y.peak, f0)}</td><td>${pr(x.dur, y.dur, f2)}</td><td>${pr(x.rel, y.rel, f2)}</td><td>${pr(x.apexBrk, y.apexBrk, f0)}</td><td>${pr(x.decel, y.decel, f2)}</td>
          <td>${pr(x.absPct, y.absPct, f0).replace(/–/g, 'n/a')}</td><td>${pr(x.ev.length, y.ev.length, v => '' + v)}</td></tr>`;
      }
      $('btabb').innerHTML = (noPedals(B) ? '<div class="hint" style="padding:4px 0 8px">The reference is an opponent lap recorded live: speed only, so its brake values are empty and its brake point (≈) is estimated from where it slows down.</div>' : '') + h + '</tbody></table>';
      $('btitle').textContent = `Braking · ${C[selC].label} · ${isKink(selC) ? 'kink, no braking zone' : "aligned on each lap's brake-on point"}`;
      this.iq();
    }
  });
reg('btrg', 'braking', gd => {
  if (!NC) return;
  const a = S[A], b = S[B], sa = brakeStats(A, selC), sb = brakeStats(B, selC);
  const xmax = Math.min(9, Math.max(sa.dur, sb.dur) + 1.4), xmin = -.6;
  const slice = (s, st, key) => { const x = [], y = []; for (let k = Math.max(0, st.kb - Math.round(120 / STEP)); k < Math.min(s.t.length, st.kb + Math.round(900 / STEP)); k++) { const t = s.t[k] - s.t[st.kb]; if (t >= xmin && t <= xmax) { x.push(t); y.push(s[key][k]); } } return {x, y}; };
  const rs = [['Brake %', 'brk', 1.2], ['Speed km/h', 'v', 1.3], ['Long. g', 'longg', .9]];
  const tot = rs.reduce((s, r) => s + r[2], 0), gap = .04, use = 1 - gap * 2;
  const lay = Object.assign({}, BASEL, {margin: {l: 66, r: 16, t: 14, b: 40}, hovermode: 'x', shapes: [], annotations: []});
  let yT = 1; rs.forEach((r, i) => { const h = use * r[2] / tot; lay[i ? 'yaxis' + (i + 1) : 'yaxis'] = Object.assign({domain: [yT - h, yT], title: ttl(r[0]), fixedrange: true}, AX, i === 0 ? {range: [-4, 104]} : {}, i === 2 ? {zeroline: true, zerolinecolor: '#3a414d'} : {}); yT -= h + gap; });
  lay.xaxis = Object.assign({}, AX, {anchor: 'y3', range: [xmin, xmax], title: ttl('Time since brake-on (s)', 4), fixedrange: true});
  lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: 0, x1: 0, y0: 0, y1: 1, line: {color: '#5d6575', width: 1, dash: 'dot'}});
  lay.annotations.push({xref: 'x', yref: 'paper', x: 0, y: 1, yanchor: 'bottom', xanchor: 'left', text: 'brake on', showarrow: false, font: {size: 10.5, color: MUT}});
  const tr = [];
  rs.forEach(([nm, key], i) => {
    const ax = i ? 'y' + (i + 1) : 'y', dp = key === 'longg' ? 2 : 1;
    for (const [s, st, col, who] of [[b, sb, CB, 'Ref'], [a, sa, CA, 'You']]) { const d = slice(s, st, key); tr.push({x: d.x, y: d.y, yaxis: ax, mode: 'lines', name: who, line: {color: col, width: 2}, hovertemplate: `%{y:.${dp}f}<extra>${who}</extra>`}); }
  });
  for (const [s, st, col, i] of [[b, sb, CB, B], [a, sa, CA, A]]) {
    const ax = [], ay = [];
    if (s.abs) for (let k = st.kb; k <= st.ke; k++) if (s.abs[k] > 0.5) { ax.push(s.t[k] - s.t[st.kb]); ay.push(s.brk[k]); }
    if (ax.length) tr.push({x: ax, y: ay, yaxis: 'y', mode: 'markers', marker: {size: 4, color: WARN}, hoverinfo: 'skip'});
    const evs = eventsOf(i).filter(e => e.m >= st.kb * STEP - 20 && e.m <= st.ke * STEP + 20);
    if (evs.length) tr.push({x: evs.map(e => s.t[clamp(Math.round(e.m / STEP), 0, s.t.length - 1)] - s.t[st.kb]), y: evs.map(e => s.brk[clamp(Math.round(e.m / STEP), 0, s.t.length - 1)]), yaxis: 'y', mode: 'markers', marker: {symbol: 'x', size: 11, color: evs.map(e => e.type === 'spin' ? BEST : WARN), line: {color: col, width: 2}}, text: evs.map(e => `${e.type} ${e.w || ''} ${e.dur_s != null ? e.dur_s.toFixed(2) + ' s' : ''}`), hovertemplate: '%{text}<extra></extra>'});
    tr.push({x: [s.t[st.ka] - s.t[st.kb]], y: [s.v[st.ka]], yaxis: 'y2', mode: 'markers', marker: {symbol: 'diamond', size: 9, color: '#e8eaef', line: {color: col, width: 2}}, hoverinfo: 'skip'});
  }
  P('btrg', tr, lay, Object.assign({}, CFGS, {doubleClick: false}));
}, {redraw: ['onCorner']});
reg('bmapg', 'braking', gd => {
  if (!NC) return;
  const a = S[A], b = S[B], sa = brakeStats(A, selC), sb = brakeStats(B, selC);
  const k0 = Math.max(0, Math.min(sa.kb, sb.kb) - Math.round(40 / STEP)), k1 = Math.min(a.x.length - 1, Math.max(sa.ke, sb.ke, sa.ka, sb.ka) + Math.round(40 / STEP)), idx = []; for (let k = k0; k <= k1; k++) idx.push(k);
  const bb = bboxOf([[idx.map(k => a.x[k]), idx.map(k => a.y[k])], [idx.map(k => b.x[k]), idx.map(k => b.y[k])]]) || FULLBOX;
  gd._bb = {bb, pad: 80}; const v = gd._mv = fitBox(gd, bb, 80);
  const mt = surfaceTraces('#1b2029', '#e8eaef', 1.4);
  mt.push({x: b.x, y: b.y, mode: 'lines', line: {color: CB, width: 2.5}, hoverinfo: 'skip'}, {x: a.x, y: a.y, mode: 'lines', line: {color: CA, width: 2.5}, hoverinfo: 'skip'});
  for (const [s, st, col, i] of [[b, sb, CB, B], [a, sa, CA, A]]) {
    const xs = s.x.slice(st.kb, st.ke + 1), ys = s.y.slice(st.kb, st.ke + 1);
    mt.push({x: xs, y: ys, mode: 'lines', line: {color: 'rgba(255,77,94,.65)', width: 9}, hoverinfo: 'skip'});
    if (s.x[st.kb] != null) mt.push({x: [s.x[st.kb]], y: [s.y[st.kb]], mode: 'markers', marker: {symbol: 'circle', size: 13, color: '#ff4d5e', line: {color: col, width: 3}}, hoverinfo: 'skip'});
    const ab = []; if (s.abs) for (let k = st.kb; k <= st.ke; k++) if (s.abs[k] > .5 && s.x[k] != null) ab.push(k);
    if (ab.length) mt.push({x: ab.map(k => s.x[k]), y: ab.map(k => s.y[k]), mode: 'markers', marker: {size: 4, color: WARN}, hoverinfo: 'skip'});
    const evs = eventsOf(i); if (evs.length) mt.push({x: evs.map(e => s.x[clamp(Math.round(e.m / STEP), 0, s.x.length - 1)]), y: evs.map(e => s.y[clamp(Math.round(e.m / STEP), 0, s.y.length - 1)]), mode: 'markers', marker: {symbol: 'x', size: 12, color: evs.map(e => e.type === 'spin' ? BEST : WARN), line: {color: col, width: 2}}, hoverinfo: 'skip'});
  }
  const ix = {}, c = cursorXY(cursorD);
  ix.curB = mt.length; mt.push({x: [c.bx], y: [c.by], mode: 'markers', marker: {size: 11, color: CB, line: {color: '#fff', width: 1.5}}, hoverinfo: 'skip'});
  ix.curA = mt.length; mt.push({x: [c.ax], y: [c.ay], mode: 'markers', marker: {size: 15, color: 'rgba(0,0,0,0)', line: {color: CA, width: 3}}, hoverinfo: 'skip'});
  gd._ix = ix;
  const gx = r => ({range: r, showgrid: true, gridcolor: '#141820', dtick: 25, tick0: 0, zeroline: false, showticklabels: false, ticks: '', fixedrange: true});
  P('bmapg', mt, {paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: '#0a0c10', showlegend: false, margin: {l: 0, r: 0, t: 0, b: 0}, xaxis: gx(v.xr), yaxis: Object.assign(gx(v.yr), {scaleanchor: 'x'})}, CFG_STATIC);
}, {redraw: ['onCorner'], bind: bindMapClick, onCursor: curMarkers, onResize: gd => CH.bmapg.render(gd)});
