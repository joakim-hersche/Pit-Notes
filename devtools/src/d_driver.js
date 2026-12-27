let showEv = false;   // Driver traces: event markers off by default (less clutter)

// ================================================================ shared map helpers
function quantile(arr, q) { const s = arr.filter(v => v != null && isFinite(v)).sort((x, y) => x - y); return s[Math.floor(q * (s.length - 1))] || 0; }
function bboxOf(lists) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [xs, ys] of lists) for (let k = 0; k < xs.length; k++) { const x = xs[k], y = ys[k]; if (x == null || y == null) continue; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return isFinite(x0) ? {x0, x1, y0, y1} : null;
}
const FULLBOX = (HAS_TRK ? bboxOf([[TRK.left.x, TRK.left.y], [TRK.right.x, TRK.right.y]]) : null) || bboxOf(S.slice(0, NS).map(s => [s.x, s.y])) || {x0: -1, x1: 1, y0: -1, y1: 1};
function fitBox(gd, bb, pad) {
  const w0 = Math.max(gd.clientWidth, 50), h0 = Math.max(gd.clientHeight, 50), ar = h0 / w0;
  const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
  let w = bb.x1 - bb.x0 + 2 * pad, h = bb.y1 - bb.y0 + 2 * pad;
  if (h / w > ar) w = h / ar; else h = w * ar;
  return {xr: [cx - w / 2, cx + w / 2], yr: [cy - h / 2, cy + h / 2]};
}
function idxList(d0, d1) {
  const k0 = Math.floor(d0 / STEP), k1 = Math.ceil(d1 / STEP), n = Math.min(S[A].x.length, S[B].x.length), out = [];
  if (k1 - k0 >= n) { for (let k = 0; k < n; k++) out.push(k); return out; }
  for (let k = k0; k <= k1; k++) out.push(((k % n) + n) % n);
  return out;
}
function bbForRange(d0, d1) {
  const a = S[A], b = S[B], ix = idxList(d0, d1);
  return bboxOf([[ix.map(k => a.x[k]), ix.map(k => a.y[k])], [ix.map(k => b.x[k]), ix.map(k => b.y[k])]]);
}
function mapFit(gd, bb, pad) { gd._bb = {bb, pad}; const v = fitBox(gd, bb, pad); gd._mv = v; if (gd._fullLayout) Plotly.relayout(gd, {'xaxis.range': v.xr, 'yaxis.range': v.yr}); return v; }
function mapRefit(gd) { if (gd._bb) { const v = fitBox(gd, gd._bb.bb, gd._bb.pad); gd._mv = v; Plotly.relayout(gd, {'xaxis.range': v.xr, 'yaxis.range': v.yr}); } }
function xrangeBB() { return xRange ? [bbForRange(xRange[0], xRange[1]), 25] : [FULLBOX, 40]; }
function cursorXY(d) { const a = S[A], b = S[B], k = clamp(Math.round(d / STEP), 0, DV.n - 1); return {k, ax: a.x[k], ay: a.y[k], bx: b.x[k], by: b.y[k]}; }
function hlXY() {
  if (!xRange) return {x: [], y: []};
  const a = S[A], k0 = Math.max(0, Math.floor(xRange[0] / STEP)), k1 = Math.min(a.x.length - 1, Math.ceil(xRange[1] / STEP));
  return {x: a.x.slice(k0, k1 + 1), y: a.y.slice(k0, k1 + 1)};
}
function surfaceTraces(fill = '#1a1f28', edge = '#2f3642', ew = 1) {
  if (!HAS_TRK) return [{x: S[A].x, y: S[A].y, mode: 'lines', line: {color: '#262c37', width: 14}, hoverinfo: 'skip'}];
  return [{x: TRK.left.x.concat([...TRK.right.x].reverse()), y: TRK.left.y.concat([...TRK.right.y].reverse()), mode: 'lines', fill: 'toself', fillcolor: fill, line: {width: 0}, hoverinfo: 'skip'},
    {x: TRK.left.x, y: TRK.left.y, mode: 'lines', line: {color: edge, width: ew}, hoverinfo: 'skip'}, {x: TRK.right.x, y: TRK.right.y, mode: 'lines', line: {color: edge, width: ew}, hoverinfo: 'skip'}];
}
const CXY = (() => { const s = S[order[0]]; return C.map(c => { const k = clamp(Math.round(c.apex_m / STEP), 0, s.x.length - 1); return {x: s.x[k], y: s.y[k]}; }); })();
function mapToData(gd, e) {
  const fl = gd._fullLayout, xa = fl.xaxis, ya = fl.yaxis, rect = gd.getBoundingClientRect();
  const fx = (e.clientX - rect.left - xa._offset) / xa._length, fy = (e.clientY - rect.top - ya._offset) / ya._length;
  return {x: xa.range[0] + fx * (xa.range[1] - xa.range[0]), y: ya.range[1] - fy * (ya.range[1] - ya.range[0]), scale: (xa.range[1] - xa.range[0]) / xa._length};
}
function bindMapClick(gd) {
  let down = null;
  gd.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  gd.addEventListener('click', e => {
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    if (!gd._fullLayout || !DV) return;
    const p = mapToData(gd, e);
    for (let i = 0; i < NC; i++) { const q = CXY[i]; if (q.x != null && Math.hypot(q.x - p.x, q.y - p.y) < 14 * p.scale) { clickCorner(i, e); return; } }
    const a = S[A]; let best = 1e18, bk = -1;
    for (let k = 0; k < DV.n; k++) { if (a.x[k] == null) continue; const d = (a.x[k] - p.x) ** 2 + (a.y[k] - p.y) ** 2; if (d < best) { best = d; bk = k; } }
    if (bk >= 0) setCursor(bk * STEP);
  });
}
function curMarkers(gd) {
  const c = cursorXY(cursorD), ix = gd._ix; if (!ix || ix.curA == null) return;
  Plotly.restyle(gd, {x: [[c.bx], [c.ax]], y: [[c.by], [c.ay]]}, [ix.curB, ix.curA]);
  if (gd.id === 'cmapg') {   // corner view: hide the cursor when it is outside the selected corner
    const w = selWin(), inside = cursorD >= w.win0 * STEP && cursorD <= w.win1 * STEP;
    Plotly.restyle(gd, {visible: inside}, [ix.curB, ix.curA]);
  }
}
let MAPMODE = 'delta';

// ================================================================ driver worksheet
const dLegend = '<span><i style="background:var(--loss)"></i>you lose</span><span><i style="background:var(--gain)"></i>you gain</span><span><i style="background:var(--ref);height:2px"></i>reference</span>';
defSheet('driver', 'Driver', () =>
  PNL('dside', 'aside', 'Session', {cls: 'side', body: `<h3 class="sm">Laps · this session</h3><div class="dim" style="font-size:14px;margin:-2px 0 6px">Click a lap = You · R = use as reference<br>sector blocks: <span style="color:var(--best)">tall purple</span> your best · <span style="color:var(--gain)">medium green</span> within 0.25 s · <span style="color:var(--warn)">short yellow</span> slower</div><div id="dlaps"></div><div id="dmomw" class="dx"></div><h3 class="sm dx" style="margin-top:16px">References · all sessions</h3><div id="drefs" class="dx"></div><h3 class="sm dx" style="margin-top:16px">Conditions</h3><div class="cond dx" id="dcond"></div><div id="dsum" class="dx"></div>`}) +
  PNL('traces', 'traces', 'Traces · you vs reference', {pl: `<span id="tleg" class="dim wideonly">bright = different gears · ▲ yellow early, red late shift</span><span id="stleg" class="dim" style="color:#b98cff" hidden>┆ stitched-lap joins (red = speed jump)</span><button class="pill" id="gnBtn" type="button"></button><button class="pill" id="evBtn" type="button" title="Lock-ups, wheelspin, kerbs, FFB clipping and setting changes on the speed trace">Events</button><button class="pill" id="moreBtn" type="button">More channels</button>`, body: CHW('traces', true)}) +
  PNL('map', 'map', 'Track map', {pl: `<button class="pill on" data-mm="delta">Gain/loss</button><button class="pill" data-mm="laps">Lines</button><button class="pill" data-mm="speed">Speed</button>${HAS_IDEAL ? '<button class="pill" id="geoBtn" title="Geometric minimum-curvature line (G)">Geo line</button>' : ''}`, body: CHW('map') + `<div class="mleg">${dLegend}</div>`}) +
  PNL('vals', 'vals', '<span id="vh">At cursor</span>', {cls: 'auto', body: '<div class="vals"><table id="vt"></table></div>'}) +
  PNL('corn', 'corn', 'Corners · ranked by time lost <span style="color:var(--mut);text-transform:none;letter-spacing:0;font-weight:500">&nbsp;' + (CORNERS_SRC === 'detected' ? 'auto-detected from your best lap' : 'track corner definitions') + ' · segment = brake point to next brake point · click a row to zoom</span>', {body: '<div id="ctbl" style="padding:0 14px 8px"></div>'}),
  {
    init() {
      this.syncAside(); this.cornTable();
      $('pb-dside').addEventListener('click', e => { const m = e.target.closest('.mom'); if (m) selectMoment(+m.dataset.mi, +m.dataset.mk); });
      $('pb-corn').addEventListener('click', e => { const r = e.target.closest('tr[data-c]'); if (r) clickCorner(+r.dataset.c, e); });
      $('dlaps').addEventListener('click', e => { const r = e.target.closest('.lap'); if (!r) return; pick(e.shiftKey || e.altKey || e.target.closest('.rb') ? 'B' : 'A', +r.dataset.i); });
      $('drefs').addEventListener('click', e => { if (e.target.closest('#drMore')) { DRALL = !DRALL; try { localStorage.setItem('ibt-all-refs', DRALL ? '1' : '0'); } catch (x) {} this.syncAside(); return; } const r = e.target.closest('.ref2'); if (r) pick(e.shiftKey ? 'A' : 'B', +r.dataset.i); });
      $('gnBtn').addEventListener('click', () => { GNORM = !GNORM; try { localStorage.setItem('ibt-gear-norm', GNORM ? '1' : '0'); } catch (e) {} refreshPair(); });
      $('evBtn').addEventListener('click', () => { showEv = !showEv; $('evBtn').classList.toggle('on', showEv); CH.traces.dirty = true; if (CH.map) CH.map.dirty = true; if (CH.cmapg) CH.cmapg.dirty = true; flush(); });
      $('moreBtn').addEventListener('click', () => { moreCh = !moreCh; $('moreBtn').classList.toggle('on', moreCh); $('moreBtn').textContent = moreCh ? 'Fewer channels' : 'More channels'; CH.traces.dirty = true; flush(); });
      $('pl-map').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.mm) { MAPMODE = b.dataset.mm; $('pl-map').querySelectorAll('[data-mm]').forEach(x => x.classList.toggle('on', x === b)); dirty(c => c.id === 'map' || c.id === 'rmap'); flush(); }
        else if (b.id === 'geoBtn') { SHOWGEO = !SHOWGEO; b.classList.toggle('on', SHOWGEO); dirty(c => c.geo); flush(); }
      });
    },
    onPair() { if (this.built) { this.syncAside(); this.cornTable(); } },
    onCorner() { if (this.built) this.cornTable(); },
    syncGearBtn() {
      const on = gearNorm(), b = $('gnBtn'); b.textContent = on ? 'Gears: normal lap' : 'Gears: this lap'; b.classList.toggle('on', on);
      b.title = on ? `The typical (median) gear over all clean laps: you ${normGear(A).n} laps${SAMEPAIR() ? '' : `, ${gearWho()} ${normGear(B).n} laps`}. Click for the gears of the two chosen laps only.`
        : GNORM ? `A normal lap needs ${GN_MIN} clean laps each of two different sessions and a real lap as reference (not an optimal lap).` : 'Click for the gears of a normal lap: the typical (median) gear over all clean laps.';
    },
    syncAside() {
      if (!this.built) return;
      this.syncGearBtn();
      const bs = M.best_sectors || [], bestT = M.best;
      const scol = (v, s) => bs[s] == null || v == null ? '#2a303b' : Math.abs(v - bs[s]) < 1e-6 ? 'var(--best)' : (v - bs[s] < 0.25 ? 'var(--gain)' : 'var(--warn)');
      $('dlaps').innerHTML = LAPS.map((l, i) => `<div class="lap ${i === A ? 'you' : ''} ${i === B ? 'ref' : ''} ${l.valid ? '' : 'inv'}" data-i="${i}" title="Click: set You · R button or Shift-click: set Reference">
        <span class="n">${esc(l.lap)}</span><span class="t">${fmt(l.time)}</span><span class="d">${bestT && l.time === bestT && l.valid ? '<span class="cb">best</span>' : (bestT ? '+' + (l.time - bestT).toFixed(3) + ' s' : '')}</span><button class="rb" type="button" title="Use as reference">R</button>
        <div class="secs">${(l.sectors || []).map((v, s) => `<span title="S${s + 1} ${v != null ? v.toFixed(3) : '–'}" style="background:${l.valid ? scol(v, s) : '#2a303b'};height:${l.valid ? (scol(v, s) === 'var(--best)' ? 9 : scol(v, s) === 'var(--gain)' ? 6 : 3) : 3}px"></span>`).join('')}</div>
        ${l.valid && !isClean(l) ? '<div class="fl" title="More than 5 % slower than your best lap: left out of averages, spreads and focus corners">slow lap · not used for averages</div>' : ''}${(l.flags || []).length ? `<div class="fl">${l.flags.map(esc).join(' · ')}</div>` : ''}${l.shift_summary ? `<div class="fl2" title="Upshifts: median RPM · early / late against the best upshift rpm measured from your full-throttle data (Technique sheet); the shift light where there is not enough data">upshifts at ${l.shift_summary.up_rpm_median != null ? l.shift_summary.up_rpm_median : '–'} rpm ·<span class="${l.shift_summary.up_early ? 'w' : ''}">${l.shift_summary.up_early == null ? '–' : l.shift_summary.up_early} early</span> · <span class="${l.shift_summary.up_late ? 'w' : ''}">${l.shift_summary.up_late == null ? '–' : l.shift_summary.up_late} late</span>${l.moments_count ? ` · <span class="w">${l.moments_count} moment${l.moments_count > 1 ? 's' : ''}</span>` : ''}</div>` : ''}</div>`).join('');
      const g = i => { const d = INFO[A].time - INFO[i].time; return `<span class="g ${d < 0 ? 'p' : ''}" title="Your selected lap (You) compared with this lap: + = you are slower">${Math.abs(d) < 0.0005 ? 'same' : 'you ' + (d > 0 ? '+' : '−') + Math.abs(d).toFixed(3) + ' s'}</span>`; };
      const rlAll = refIdx.concat([A, B].filter((i, q, arr) => ['xs', 'norm'].includes(INFO[i].src) && arr.indexOf(i) === q)), key = refKey(rlAll);
      const rl = DRALL ? rlAll : rlAll.filter(i => key.has(i) || i === A || i === B), more = rlAll.length - rl.length;
      $('drefs').innerHTML = (rl.length ? rl.map(i => `<div class="ref2 ${i === B ? 'sel' : ''} ${i === A ? 'you' : ''}" data-i="${i}" title="Click: set Reference · Shift-click: set You${INFO[i].virtual ? '\n' + esc(segSources(i)) : ''}"><span class="tagc">${esc(INFO[i].virtual ? vlabel(i) : INFO[i].src === 'xs' ? 'Other session' : tagOf(i))}</span><span></span><b>${fmt(INFO[i].time)}</b>${g(i)}<em>${esc(INFO[i].driver)} · ${esc(shortCar(INFO[i].car))} · ${esc(dShort(INFO[i].date))}${fuelTag(i)}${INFO[i].src === 'xs' ? ' · lap ' + esc(INFO[i].lap) : ''}${INFO[i].kind !== 'other' && INFO[i].car !== M.car && INFO[i].car_class && M.car_class && INFO[i].car_class !== M.car_class ? ` · <span class="w" title="Different car class: for interest only, not a target">${esc(INFO[i].car_class)}, other class</span>` : ''}</em></div>`).join('')
        : '<div class="mut" style="font-size:14px">No reference laps from other sessions yet.</div>')
        + (more > 0 || DRALL ? `<button class="pill" type="button" id="drMore" style="margin-top:6px">${DRALL ? 'Only the main ones' : `All references (${rlAll.length})`}</button>` : '');
      const med = median(LAPS.filter(l => l.valid).map(l => l.time));
      $('dcond').innerHTML = [['Air / track', M.air_c != null ? `${M.air_c.toFixed(1)}° / ${M.track_c != null ? M.track_c.toFixed(1) : '–'}°` : '–'], ['Setup', esc(setupName || '–')],
        ['Best lap', fmt(M.best)], ...(M.theoretical_session == null && M.theoretical != null ? [['Optimal · this session', `<span style="color:var(--best)" title="Your best pieces of this session joined into one lap: best case, not a prediction">${fmt(M.theoretical)}</span>`]] : []), ...(M.theoretical_session != null ? [['Optimal · this session', `<span style="color:var(--best)" title="Optimal · session: the sum of the best segment of every corner within this session (a virtual lap you can pick as You / Ref)">${fmt(M.theoretical_session)}</span>`]] : []), ...(M.theoretical_alltime != null ? [['Optimal · all sessions', `<span style="color:var(--best)" title="Sum of your best segment of every corner across all sessions with this car (optimistic: best case, not a prediction)">${fmt(M.theoretical_alltime)}</span>`]] : []), ['Valid laps', `${M.laps_valid} / ${M.laps_total}`], ['Median valid', fmt(med)], ['Clean laps', `${LAPS.filter(isClean).length} <span class="dim" title="Valid laps within 5 % of your best; used for averages, spreads and focus corners">within 5 %</span>`]].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
      if (this.summary) this.summary();
    },
    cornTable() {
      if (!this.built || !DV) return;
      if (SAMEPAIR()) {   // All my laps, looking at the fastest lap: its numbers in track order, and how much quicker it is than your typical lap
        let t = '<table class="tbl"><thead><tr><th class="l">Corner</th><th class="l" title="Segment time of your fastest lap against the median of your other clean laps">Fastest vs typical</th><th>Brake point m</th><th>Min speed km/h</th><th>Gear at apex</th><th title="Speed 100 m after the apex">Exit speed km/h</th><th title="Seconds from the apex until full throttle">Apex to full throttle s</th></tr></thead><tbody>';
        C.forEach((c, ci) => { const m = DV.cm[ci]; t += `<tr data-c="${ci}" class="${inSel(ci) ? 'sel' : ''}"><td class="l"><b>${esc(c.label)}</b>${focBadge(ci)} <span class="dim">${Math.round(c.apex_m)} m</span></td><td class="l">${(g => g == null ? '<span class="dim">–</span>' : Math.abs(g) < 0.005 ? 'same' : `<span class="${g > 0 ? 'cg' : 'cl'}">${Math.abs(g).toFixed(2)} s ${g > 0 ? 'faster' : 'slower'}</span>`)(fastGain(ci))}</td><td>${m.PA.kink ? '<span class="dim">no braking</span>' : Math.round(m.PA.kb * STEP)}</td><td class="cy">${n1(m.minA)}</td><td>${m.PA.gear == null ? '–' : m.PA.gear}</td><td>${n1(m.exA)}</td><td>${m.thrA.toFixed(2)}</td></tr>`; });
        $('ctbl').innerHTML = t + '</tbody></table>';
        return;
      }
      const cm = DV.cm, maxL = Math.max(0.001, ...cm.map(m => Math.abs(m.sloss)));
      let h = '<table class="tbl"><thead><tr><th class="l">Corner</th><th class="l">Time vs ref</th><th>Brake point</th><th>Min speed km/h (you / ref)</th><th title="Both the same gear, or you / reference in bold when they differ">Gear at apex (you / ref)</th><th class="dx" title="Speed 100 m after the apex, you compared with the reference">Exit speed vs ref</th><th class="dx" title="Seconds from the apex until full throttle (you / ref)">Apex to full throttle s (you / ref)</th><th class="l dx">What changed</th></tr></thead><tbody>';
      for (const ci of RANK) {
        const m = cm[ci], bd = m.bd, ed = m.exA - m.exB;
        h += `<tr data-c="${ci}" class="${inSel(ci) ? 'sel' : ''}"><td class="l"><b>${esc(C[ci].label)}</b>${focBadge(ci)} <span class="dim">${Math.round(C[ci].apex_m)} m</span></td>
        <td class="l ${m.sloss > 0 ? 'cl' : 'cg'}" style="width:190px">${vsRef(m.sloss)}<span class="bar" style="width:${Math.abs(m.sloss) / maxL * 80}px;background:${m.sloss > 0 ? 'var(--loss)' : 'var(--gain)'}"></span></td>
        <td>${bdText(m, 1, 2)}</td>
        <td><span class="cy">${n1(m.minA)}</span> / <span class="cr">${n1(m.minB)}</span></td><td>${gearPair(m)}</td><td class="dx ${ed < 0 ? 'cl' : 'cg'}">${sgn(ed, 1)} km/h ${ed < 0 ? 'slower' : 'faster'}</td>
        <td class="dx"><span class="cy">${m.thrA.toFixed(2)}</span> / <span class="cr" ${m.thrB == null ? 'title="The reference has no pedal data (another driver, recorded live: speed only)"' : ''}>${m.thrB == null ? 'no data' : m.thrB.toFixed(2)}</span></td><td class="l ins dx">${insight(m)}</td></tr>`;
      }
      $('ctbl').innerHTML = (GRP ? `<div class="hint" style="padding:8px 12px 4px">${grpLine()}</div>` : '') + (fuelNote() ? `<div class="hint" style="padding:8px 12px 4px">${fuelNote()}</div>` : '') + h + '</tbody></table>';
    }
  });
// main references: your PB, your all-time optimal, and every other driver's best in this car (your brother); the rest behind a button
let DRALL = false; try { DRALL = localStorage.getItem('ibt-all-refs') === '1'; } catch (e) {}
function refKey(list) {
  const key = new Set(), best = {};
  for (const i of list) {
    const r = INFO[i]; if (r.car !== M.car) continue;
    if (r.virtual) { if (r.kind === 'alltime' && r.driver === M.driver) key.add(i); continue; }
    if (r.src === 'xs' || r.src === 'norm') continue;
    if (best[r.driver] == null || r.time < INFO[best[r.driver]].time) best[r.driver] = i;
  }
  Object.values(best).forEach(i => key.add(i));
  if (!key.size && list.length) key.add(list.reduce((a, b) => INFO[b].time < INFO[a].time ? b : a));
  return key;
}
function insight(m) {
  const p = [], bd = m.bd, flatRef = m.PB.kink && !m.PA.kink;
  if (flatRef) p.push('<b>the reference takes it flat, you lift or brake</b>');
  else if (!m.bdNone && m.youB && m.refB && Math.abs(bd) >= 4) p.push(`brake <b>${bdText(m, 4)}</b>`);
  if (m.PA.gear != null && m.PB.gear != null && m.PA.gear !== m.PB.gear && INFO[A].car === INFO[B].car) p.push(`apex in <b>gear ${m.PA.gear}</b> (ref ${m.PB.gear})`);
  const md = m.minA - m.minB; if (Math.abs(md) >= 0.4) p.push(`min speed <b>${sgn(md, 1)} km/h</b>`);
  const ed = m.exA - m.exB; if (Math.abs(ed) >= 0.8) p.push(`exit <b>${sgn(ed, 1)} km/h</b>`);
  const td = m.thrB == null ? 0 : m.thrA - m.thrB; if (Math.abs(td) >= 0.04) p.push(`full throttle <b>${Math.abs(td).toFixed(2)} s ${td > 0 ? 'later' : 'sooner'}</b>`);
  return p.length ? p.join(' · ') : 'on reference';
}

// ---------------------------------------------------------------- stacked traces
function shiftClass(q) {   // 'early' | 'late' | ''  (the backend's rating, analysis.rate_upshifts: measured best rpm per gear, else the shift light)
  if (!(q.to > q.from)) return '';
  if (q.cls != null) return q.cls;
  if ((M.redline_rpm && q.rpm >= M.redline_rpm) || (M.shift_blink_rpm && q.rpm > M.shift_blink_rpm)) return 'late';
  if (M.shift_rpm && q.thr >= 90 && q.rpm < M.shift_rpm - 200) return 'early';
  return '';
}
const HOOK = {extraRows: () => []};
const ZERO = new Set(['delta', 'off', 'ioff', 'latg', 'longg', 'str', 'strpct', 'slip', 'under']);
function getRows() {
  const sp = steerPct(), a = S[A], b = S[B];
  const rows = [...(SAMEPAIR() ? [] : [{key: 'delta', label: 'Time vs ref s · up = you lose', h: 1.15}]), {key: 'v', label: 'Speed km/h', h: 1.9}, {key: 'thr', label: 'Throttle %', h: .85}, {key: 'brk', label: 'Brake %', h: .85},
    {key: sp ? 'strpct' : 'str', label: sp ? 'Steering %' : 'Steering °', h: 1.0}, {key: 'gear', label: gearNorm() ? 'Gear · normal' : 'Gear', h: .95}];
  if (moreCh) {
    rows.push({key: 'rpm', label: 'RPM', h: .9}, {key: 'latg', label: 'Lateral g', h: .9}, {key: 'longg', label: 'Braking / accel g', h: .9}, {key: 'off', label: 'Line vs ref m', h: .9});
    if (HAS_IDEAL) rows.push({key: 'ioff', label: 'Geo. line off. m', h: .9});
    for (const [k, lb] of [['gcomb', 'Combined g'], ['slip', 'Car drift angle °'], ['under', 'Understeer (deg)']]) if (a[k] || b[k]) rows.push({key: k, label: lb, h: .9});
  }
  for (const r of HOOK.extraRows()) rows.push(r);
  return rows;
}
function rowSeries(r) {   // -> [{x, y}] you, ref (ref first for drawing order handled by caller)
  const a = S[A], b = S[B];
  if (r.get) return r.get();
  if (r.key === 'delta') return [{x: dist, y: DV.delta}];
  if (r.key === 'off') return [{x: dist, y: DV.off}];
  return [{x: dist, y: a[r.key]}, {x: dist, y: b[r.key]}];
}
function yRangeRow(r, x0, x1) {
  if (r.key === 'thr' || r.key === 'brk') return [-4, 104];
  if (r.key === 'gear') return [SAMEPAIR() ? 1.05 : 0, 2.3];
  let lo = Infinity, hi = -Infinity;
  for (const s of rowSeries(r)) { if (!s || !s.y) continue; const st = s.step || STEP, k0 = Math.max(0, Math.floor(x0 / st)), k1 = Math.min(s.y.length - 1, Math.ceil(x1 / st)); for (let k = k0; k <= k1; k++) { const v = s.y[k]; if (v != null && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } } }
  if (!isFinite(lo)) return null;
  if (r.key === 'delta') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  let span = hi - lo; if (span < 1e-6) span = 1; return [lo - span * .07, hi + span * .07];
}
// gear row: one lane per lap, a block per gear with its number; stretches (8 m+) in different gears are bright in both lanes
let GEARTX = -1;
// gears of the "normal lap": at every point the middle (median) gear of all clean laps of that session, so one odd lap (a lift for a
// spinning car) does not decide the comparison. A lap of another session needs that session's laps file: loaded once, then redrawn.
let GNORM = true; try { GNORM = localStorage.getItem('ibt-gear-norm') !== '0'; } catch (e) {}
const GN = {};   // session slug -> {g, n} | null (too few laps) | undefined (not loaded yet)
const GN_MIN = 3;   // clean laps needed to call something normal
const midGear = a => { const m = median(a.filter(v => v > 0)); return m == null ? null : Math.floor(m + 0.5); };   // 2.5 becomes 3
function typGear(list) {   // the usual gear at every point (recipe: typical.py); a shift (0) counts as the gear before it
  const n = Math.min(...list.map(g => g.length)), f = list.map(g => { let p = 0; return g.slice(0, n).map(v => v > 0 ? p = v : p); });
  return Array.from({length: n}, (_, k) => midGear(f.map(g => g[k])) || 0);
}
function commonGear(list) {
  if (list.length < GN_MIN) return null;
  return {g: typGear(list), n: list.length, list};
}
function normGear(i) {   // {g, n, list} of lap i's session, or null
  const l = INFO[i]; if (!l || l.virtual || noPedals(i)) return null;
  if (l.src === 'norm') return GN[i] || null;   // already the middle gear of its laps
  const slug = l.src === 'session' ? D.slug : l.slug || l.session_slug; if (!slug) return null;
  if (slug in GN) return GN[slug];
  if (slug === D.slug) return GN[slug] = commonGear(CLEANI.map(q => S[q].gear).filter(Boolean));
  GN[slug] = null;
  loadSessLaps(slug).then(d => {
    if (!d) return;
    const best = Math.min(...d.laps.filter(q => q.valid).map(q => q.time));
    GN[slug] = commonGear(d.laps.map((q, k) => q.valid && q.time <= best * 1.05 && d.series[k] ? resample(d.series[k]).gear : null).filter(Boolean));
    if (GN[slug]) refreshPair();
  }).catch(e => console.error('normal lap', e));
  return null;
}
// both or neither: a normal lap against a single lap would mislead; two laps of one session share the same normal lap, so there the laps themselves count
const gearNorm = () => GNORM && !!normGear(A) && (SAMEPAIR() || (!!normGear(B) && normGear(B) !== normGear(A)));
const gearSer = i => (gearNorm() ? normGear(i).g : S[i].gear) || [];
const gearAtK = (i, k) => { const g = gearSer(i)[k]; return g > 0 ? g : null; };
const gearWho = () => INFO[B].driver && INFO[B].driver !== INFO[A].driver && INFO[B].driver !== 'All drivers' ? firstName(INFO[B].driver) : 'Ref';
function gearBlocks(i) {   // [{g, k0, k1}] in grid steps; neutral during a shift belongs to the gear before it
  const g = gearSer(i), out = [];
  for (let k = 0; k < g.length; k++) { const q = out[out.length - 1]; if (!(g[k] > 0) || (q && q.g === g[k])) { if (q) q.k1 = k + 1; } else out.push({g: g[k], k0: k, k1: k + 1}); }
  return out;
}
const gearLaneList = () => [[A, 1.1, 2, 'rgba(61,139,253,'], ...(SAMEPAIR() ? [] : [[B, 0, .9, 'rgba(255,130,50,']])];
function gearText(x0, x1, gd) {
  const w = Math.max(100, (gd.clientWidth || 1000) - 90), t = {x: [], y: [], text: []};
  for (const [i, y0, y1] of gearLaneList()) for (const q of gearBlocks(i)) {
    const a = Math.max(x0, q.k0 * STEP), b = Math.min(x1, q.k1 * STEP); if ((b - a) / (x1 - x0) * w < 13) continue;   // no room for the number
    t.x.push((a + b) / 2); t.y.push((y0 + y1) / 2); t.text.push(String(q.g));
  }
  return t;
}
function gearLanes(ya, x0, x1, gd) {
  const rect = (list, y0, y1, fill, line) => { const x = [], y = []; for (const q of list) { const a = q.k0 * STEP, b = q.k1 * STEP; x.push(a, b, b, a, a, null); y.push(y0, y0, y1, y1, y0, null); } return {x, y, yaxis: ya, mode: 'lines', fill: 'toself', fillcolor: fill, line: {color: line, width: 1}, hoverinfo: 'skip'}; };
  const diff = [], ga = gearSer(A), gb = gearSer(B);
  if (!SAMEPAIR() && sameCar()) {
    for (let k = 0; k < Math.min(ga.length, gb.length); k++) if (ga[k] > 0 && gb[k] > 0 && ga[k] !== gb[k]) { const q = diff[diff.length - 1]; if (q && q.k1 === k) q.k1 = k + 1; else diff.push({k0: k, k1: k + 1}); }
  }
  const big = diff.filter(q => (q.k1 - q.k0) * STEP >= 8), out = [Object.assign(gearText(x0, x1, gd), {yaxis: ya, mode: 'text', textfont: {size: 12, color: '#fff'}, hoverinfo: 'skip'})];
  for (const [i, y0, y1, c] of gearLaneList()) { out.push(rect(gearBlocks(i), y0, y1, c + '.20)', '#0a0c10')); if (big.length) out.push(rect(big, y0, y1, c + '.55)', 'rgba(0,0,0,0)')); }
  return out;
}
let ROWSNOW = [], SHAPEBASE = 0;
reg('traces', 'driver', gd => {
  if (HAS_IDEAL && moreCh) for (const s of [S[A], S[B]]) if (!s.ioff) s.ioff = idealOffset(s);
  const rows = ROWSNOW = getRows(), dv = DV;
  const pb = $('pb-traces'), cw = gd.parentNode, need = rows.length * 84 + 80;
  cw.style.height = Math.max(pb.clientHeight, rows.length > 6 ? need : 0) + 'px';
  const tot = rows.reduce((s, r) => s + r.h, 0), gap = rows.length > 8 ? .012 : .022, use = 1 - gap * (rows.length - 1);
  const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L;
  const lay = Object.assign({}, BASEL, {margin: {l: 74, r: 16, t: 30, b: 34}, hovermode: false, dragmode: MOBILE ? false : 'zoom', shapes: [], annotations: []});
  let yTop = 1;
  rows.forEach((r, i) => {
    const h = use * r.h / tot, yk = i ? 'yaxis' + (i + 1) : 'yaxis';
    lay[yk] = Object.assign({domain: [yTop - h, yTop], title: ttl(r.label, 8), fixedrange: true, nticks: 4}, AX, {zeroline: ZERO.has(r.key), zerolinecolor: '#3a414d'});
    const yr = yRangeRow(r, x0, x1); if (yr) lay[yk].range = yr;
    if (r.key === 'gear') Object.assign(lay[yk], {tickmode: 'array', tickvals: SAMEPAIR() ? [1.55] : [1.55, .45], ticktext: ['You', esc(gearWho())], showgrid: false});
    yTop -= h + gap;
  });
  lay.xaxis = Object.assign({}, AX, {anchor: 'y' + (rows.length > 1 ? rows.length : ''), range: [x0, x1], title: ttl('Distance (m)', 4), fixedrange: MOBILE});
  C.forEach((c, i) => lay.annotations.push({xref: 'x', yref: 'paper', x: c.apex_m, y: 1, yanchor: 'bottom', yshift: 1, text: c.label, showarrow: false, font: {size: 11, color: inSel(i) ? '#ff8a95' : MUT}}));
  SECS.slice(1).forEach(s => { lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: s.r[0], x1: s.r[0], y0: 0, y1: 1, line: {color: '#2c333f', width: 1, dash: 'dot'}}); lay.annotations.push({xref: 'x', yref: 'paper', x: s.r[0], y: 1, yanchor: 'bottom', xanchor: 'left', xshift: 3, yshift: 14, text: s.label, showarrow: false, font: {size: 10, color: '#5d6575'}}); });
  const stI = [B, A].find(i => INFO[i].virtual);
  if (stI != null) C.slice(0, -1).forEach((c, j) => { const dv = (INFO[stI].stitched.boundary_dv_kmh || [])[j], big = dv != null && Math.abs(dv) > 3; lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: c.seg_end_m, x1: c.seg_end_m, y0: 0, y1: 1, line: {color: big ? '#ff4d5e' : '#3a414d', width: 1, dash: 'dot'}}); });
  SHAPEBASE = lay.shapes.length;
  const m = NC ? DV.cm[selC] : null;
  lay.shapes.push({type: 'rect', xref: 'x', yref: 'paper', x0: m ? selSeg()[0] : 0, x1: m ? selSeg()[1] : 0, y0: 0, y1: 1, fillcolor: 'rgba(255,77,94,.06)', line: {width: 0}, layer: 'below'});
  const gi = rows.findIndex(r => r.key === 'gear'), ri = rows.findIndex(r => r.key === 'rpm');
  if (ri >= 0 && M.shift_rpm) lay.shapes.push({type: 'rect', xref: 'paper', yref: 'y' + (ri + 1), x0: 0, x1: 1, y0: M.shift_rpm, y1: M.shift_blink_rpm || M.redline_rpm || M.shift_rpm + 500, fillcolor: 'rgba(245,208,32,.12)', line: {width: 0}, layer: 'below'});
  if (MOM && MOM.i === A && momentsOf(A)[MOM.k]) {
    const mo = momentsOf(A)[MOM.k], pre = mo.pre || {from_m: mo.m - 150, to_m: mo.m};
    lay.shapes.push({type: 'rect', xref: 'x', yref: 'paper', x0: pre.from_m, x1: pre.to_m, y0: 0, y1: 1, fillcolor: 'rgba(245,208,32,.11)', line: {width: 0}, layer: 'below'}, {type: 'line', xref: 'x', yref: 'paper', x0: mo.m, x1: mo.m, y0: 0, y1: 1, line: {color: SEVC[mo.severity || 1], width: 2}});
    lay.annotations.push({xref: 'x', yref: 'paper', x: mo.m, y: 0, yanchor: 'bottom', yshift: 14, xanchor: 'left', xshift: 4, text: `${MOMN[mo.type] || mo.type} (3 s before shaded)`, showarrow: false, font: {size: 11, color: SEVC[mo.severity || 1]}});
  }
  const tr = [];
  rows.forEach((r, i) => {
    const ya = i ? 'y' + (i + 1) : 'y', ss = rowSeries(r);
    if (r.key === 'delta') {
      tr.push({x: dist, y: dv.delta.map(v => Math.max(v, 0)), yaxis: ya, mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(255,77,94,.13)', hoverinfo: 'skip'});
      tr.push({x: dist, y: dv.delta.map(v => Math.min(v, 0)), yaxis: ya, mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(47,210,124,.28)', hoverinfo: 'skip'});
      tr.push({x: dist, y: dv.delta, yaxis: ya, mode: 'lines', line: {color: '#ff6b78', width: 1.6}, hoverinfo: 'skip'});
    } else if (r.key === 'off') tr.push({x: dist, y: dv.off, yaxis: ya, mode: 'lines', line: {color: '#b9a3ff', width: 1.4}, connectgaps: false, hoverinfo: 'skip'});
    else {
      if (r.key === 'gear') { GEARTX = tr.length; tr.push(...gearLanes(ya, x0, x1, gd)); return; }
      if (NOREF && !r.get) for (const i of CLEANI) if (i !== A && i !== B && S[i][r.key]) tr.push({x: dist, y: S[i][r.key], yaxis: ya, mode: 'lines', line: {color: 'rgba(150,158,172,.30)', width: 1}, hoverinfo: 'skip'});   // All my laps: every other clean lap, faint
      tr.push(...pairLines(ss, ya, r.step ? 'hv' : 'linear'));
    }
  });
  for (const [, i, col] of (showEv ? [['you', A, CA], ['ref', B, CB]] : [])) {   // lock/spin events + settings changes on the speed row (Events toggle, off by default)
    const ev = eventsOf(i); if (!ev.length) continue;
    tr.push({x: ev.map(e => e.m), y: ev.map(e => S[i].v[clamp(Math.round(e.m / STEP), 0, S[i].v.length - 1)] || 0), yaxis: 'y2', mode: 'markers', marker: {symbol: 'x', size: 8, color: ev.map(e => e.type === 'spin' ? BEST : WARN), line: {width: 1.5, color: col}}, hoverinfo: 'skip'});
  }
  if (showEv) for (const t of extraTraces(A, 'trace')) tr.push(t);
  const shs = shiftsOf(A);
  if (shs.length && (gi >= 0 || ri >= 0)) {   // upshift ▲ / downshift ▼ on the gear and RPM rows; amber = early upshift, red = late / over-rev
    const cls = shs.map(shiftClass), mkS = (idx, yf) => ({x: shs.map(q => q.m), y: shs.map(yf), yaxis: idx ? 'y' + (idx + 1) : 'y', mode: 'markers', marker: {symbol: shs.map(q => q.to > q.from ? 'triangle-up' : 'triangle-down'), size: 7, color: cls.map(c => c === 'early' ? WARN : c === 'late' ? LOSS : 'rgba(232,234,239,.8)'), line: {color: '#0a0c10', width: 1}}, hoverinfo: 'skip'});
    if (gi >= 0 && !gearNorm()) { const t = mkS(gi, (q, j) => cls[j] ? 2.15 : null); tr.push(t); }   // gear lanes: only shifts that were early or late
    if (ri >= 0) tr.push(mkS(ri, q => q.rpm));
  }
  P('traces', tr, lay);
}, {cur: true,
  bind(gd) {
    gd.on('plotly_relayout', ev => {
      if (!Object.keys(ev).some(k => k.startsWith('xaxis'))) return;
      let r = null; if (ev['xaxis.range']) r = ev['xaxis.range']; else if (ev['xaxis.range[0]'] !== undefined) r = [ev['xaxis.range[0]'], ev['xaxis.range[1]']];
      const reset = ev['xaxis.autorange'] || !r || (r[0] <= STEP * 1.5 && r[1] >= L - STEP * 1.5);
      const nr = reset ? null : [Math.max(0, r[0]), Math.min(L, r[1])];
      const same = (!nr && !xRange) || (nr && xRange && Math.abs(nr[0] - xRange[0]) < 0.5 && Math.abs(nr[1] - xRange[1]) < 0.5);
      if (same) { if (!nr && ev['xaxis.autorange']) Plotly.relayout(gd, {'xaxis.range': [0, L]}); return; }
      xRange = nr; view = nr ? {t: 'free'} : {t: 'lap'};
      if (!nr) Plotly.relayout(gd, {'xaxis.range': [0, L]});
      rangeApply();
    });
  },
  onRange(gd) {
    if (!gd._fullLayout) return;
    const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L, u = {'xaxis.range': [x0, x1]};
    ROWSNOW.forEach((r, i) => { const yr = yRangeRow(r, x0, x1); if (yr) u[(i ? 'yaxis' + (i + 1) : 'yaxis') + '.range'] = yr; });
    Plotly.relayout(gd, u);
    if (GEARTX >= 0) { const t = gearText(x0, x1, gd); Plotly.restyle(gd, {x: [t.x], y: [t.y], text: [t.text]}, [GEARTX]); }
  },
  onCorner(gd) {
    if (!gd._fullLayout || !NC) return;
    const u = {}; u[`shapes[${SHAPEBASE}].x0`] = selSeg()[0]; u[`shapes[${SHAPEBASE}].x1`] = selSeg()[1];
    C.forEach((c, i) => { u[`annotations[${i}].font.color`] = inSel(i) ? '#ff8a95' : MUT; });
    Plotly.relayout(gd, u);
  }
});

// ---------------------------------------------------------------- track map (driver)
function slopeLim() { return Math.max(0.04, quantile(DV.slope.map(Math.abs), 0.95)); }
function youTrace(a, size) {
  if (MAPMODE === 'laps') return {x: a.x, y: a.y, mode: 'lines', line: {color: CA, width: 2}, hoverinfo: 'skip'};
  if (MAPMODE === 'speed') return {x: a.x, y: a.y, mode: 'markers', marker: {size, color: a.v, colorscale: 'Turbo', colorbar: {thickness: 8, len: .6, tickfont: {size: 10}, title: {text: 'km/h', side: 'right'}}}, hoverinfo: 'skip'};
  const lim = slopeLim();
  return {x: a.x, y: a.y, mode: 'markers', marker: {size, color: DV.slope, cmin: -lim, cmax: lim, colorscale: [[0, GAIN], [.5, '#39404c'], [1, LOSS]]}, hoverinfo: 'skip'};
}
function mapTraces(gd, full) {
  const a = S[A], b = S[B], tr = surfaceTraces(full ? '#1a1f28' : '#222833'), ix = {};
  const add = (n, t) => { ix[n] = tr.length; tr.push(Object.assign({hoverinfo: 'skip'}, t)); };
  const hl = hlXY(); add('hl', {x: hl.x, y: hl.y, mode: 'lines', line: {color: 'rgba(255,255,255,.2)', width: full ? 16 : 10}});
  if (HAS_IDEAL && full) add('ideal', {x: TRK.ideal.x, y: TRK.ideal.y, mode: 'lines', line: {color: '#fff', width: 1.5, dash: 'dot'}, visible: SHOWGEO});
  add('ref', {x: b.x, y: b.y, mode: 'lines', line: {color: MAPMODE === 'laps' ? CB : 'rgba(255,255,255,.55)', width: full ? (MAPMODE === 'laps' ? 2 : 1) : 1}});
  add('you', youTrace(a, full ? 4.2 : 3));
  add('corn', {x: CXY.map(q => q.x), y: CXY.map(q => q.y), mode: full ? 'markers+text' : 'markers', text: C.map(c => c.label), textposition: 'top center', textfont: {size: full ? 11 : 9, color: '#c9ced8'},
    marker: {size: full ? 7 : 4, color: C.map((c, i) => inSel(i) ? LOSS : '#0a0c10'), line: {color: C.map((c, i) => inSel(i) ? LOSS : MUT), width: 1.5}}});
  const c = cursorXY(cursorD);
  add('curB', {x: [c.bx], y: [c.by], mode: 'markers', marker: {size: full ? 11 : 8, color: CB, line: {color: '#fff', width: 1.5}}});
  add('curA', {x: [c.ax], y: [c.ay], mode: 'markers', marker: {size: full ? 15 : 11, color: 'rgba(0,0,0,0)', line: {color: CA, width: 3}}});
  { const stI = [B, A].find(i => INFO[i].virtual); if (full && stI != null) { const ks = C.slice(0, -1).map(c => clamp(Math.round(c.seg_end_m / STEP), 0, a.x.length - 1)); add('joins', {x: ks.map(k => b.x[k]), y: ks.map(k => b.y[k]), mode: 'markers', marker: {symbol: 'diamond-tall', size: 9, color: '#b98cff', line: {color: '#0a0c10', width: 1}}}); } }
  add('sf', {x: [a.x[0]], y: [a.y[0]], mode: full ? 'markers+text' : 'markers', text: ['S/F'], textposition: 'bottom center', textfont: {size: 10, color: MUT}, marker: {symbol: 'square', size: 7, color: '#e8eaef'}});
  if (full && showEv) for (const [i, col] of [[A, CA], [B, CB]]) { const ev = eventsOf(i); if (ev.length) { const s = S[i]; add('ev' + i, {x: ev.map(e => s.x[clamp(Math.round(e.m / STEP), 0, s.x.length - 1)]), y: ev.map(e => s.y[clamp(Math.round(e.m / STEP), 0, s.y.length - 1)]), mode: 'markers', marker: {symbol: 'x', size: 9, color: WARN, line: {color: col, width: 1.5}}}); } }
  if (full && showEv) for (const t of extraTraces(A, 'map')) tr.push(Object.assign({hoverinfo: 'skip'}, t));
  if (MOM && MOM.i === A && momentsOf(A)[MOM.k]) {   // selected moment: the 3 s before it as a thick amber line + a ring on the spot
    const mo = momentsOf(A)[MOM.k], pre = mo.pre || {from_m: mo.m - 150, to_m: mo.m}, k0 = clamp(Math.round(pre.from_m / STEP), 0, a.x.length - 1), k1 = clamp(Math.round(pre.to_m / STEP), 0, a.x.length - 1), km = clamp(Math.round(mo.m / STEP), 0, a.x.length - 1);
    tr.push({x: a.x.slice(k0, k1 + 1), y: a.y.slice(k0, k1 + 1), mode: 'lines', line: {color: 'rgba(245,208,32,.55)', width: full ? 9 : 6}, hoverinfo: 'skip'}, {x: [a.x[km]], y: [a.y[km]], mode: 'markers', marker: {symbol: 'circle-open', size: full ? 22 : 14, color: SEVC[mo.severity || 1], line: {color: SEVC[mo.severity || 1], width: 3}}, hoverinfo: 'skip'});
  }
  gd._ix = ix; return tr;
}
function mapLayout(gd, v) {
  return Object.assign({}, BASEL, {margin: {l: 2, r: 2, t: 2, b: 2}, hovermode: false, dragmode: MOBILE ? false : 'pan', xaxis: {visible: false, range: v.xr, fixedrange: MOBILE}, yaxis: {visible: false, scaleanchor: 'x', scaleratio: 1, range: v.yr, fixedrange: MOBILE}});
}
function mapRender(full, cfg) {
  return gd => {
    const tr = mapTraces(gd, full), [bb, pad] = xrangeBB();
    gd._bb = {bb, pad}; const v = gd._mv = fitBox(gd, bb, pad);
    P(gd.id, tr, mapLayout(gd, v), cfg);
  };
}
// cursor, zoom range and selected corner on a track map (main map and rail map)
const MAPHOOKS = {
  onCursor: curMarkers, onResize: mapRefit,
  onRange(gd) { if (!gd._fullLayout) return; const h = hlXY(); Plotly.restyle(gd, {x: [h.x], y: [h.y]}, [gd._ix.hl]); const [bb, pad] = xrangeBB(); mapFit(gd, bb, pad); },
  onCorner(gd) { if (!gd._fullLayout) return; Plotly.restyle(gd, {'marker.color': [C.map((c, i) => inSel(i) ? LOSS : '#0a0c10')], 'marker.line.color': [C.map((c, i) => inSel(i) ? LOSS : MUT)]}, [gd._ix.corn]); }
};
reg('map', 'driver', mapRender(true, Object.assign({}, CFGS, {scrollZoom: !MOBILE})), {
  geo: true, bind(gd) { bindMapClick(gd); gd.on('plotly_relayout', ev => { if (ev['xaxis.range[0]'] !== undefined) gd._mv = {xr: [ev['xaxis.range[0]'], ev['xaxis.range[1]']], yr: [ev['yaxis.range[0]'], ev['yaxis.range[1]']]}; }); },
  ...MAPHOOKS
});
// rail: mini map + delta strip (focus mode context)
reg('rmap', 'rail', mapRender(false, CFG_STATIC), {
  bind: bindMapClick, ...MAPHOOKS
});
reg('rdelta', 'rail', gd => {
  const x0 = xRange ? xRange[0] : 0, x1 = xRange ? xRange[1] : L, d = DV.delta;
  P('rdelta', [{x: dist, y: d.map(v => Math.max(v, 0)), mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(255,77,94,.13)', hoverinfo: 'skip'}, {x: dist, y: d.map(v => Math.min(v, 0)), mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(47,210,124,.13)', hoverinfo: 'skip'},
    {x: dist, y: d, mode: 'lines', line: {color: '#ff6b78', width: 1.3}, hoverinfo: 'skip'}],
  Object.assign({}, BASEL, {margin: {l: 40, r: 8, t: 6, b: 24}, hovermode: false, dragmode: false, xaxis: Object.assign({}, AX, {range: [x0, x1], fixedrange: true}), yaxis: Object.assign({}, AX, {zeroline: true, zerolinecolor: '#3a414d', fixedrange: true, nticks: 4})}), CFG_STATIC);
}, {cur: true, onRange(gd) { if (!gd._fullLayout) return; Plotly.relayout(gd, {'xaxis.range': [xRange ? xRange[0] : 0, xRange ? xRange[1] : L]}); }});
