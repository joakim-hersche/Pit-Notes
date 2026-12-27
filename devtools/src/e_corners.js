
// ================================================================ corner list helper (corners + braking sheets)
function clistHTML(subFn, valFn, barFn, cls, neutral) {
  const ranked = cls || RANK, mx = Math.max(0.001, ...ranked.map(ci => Math.abs(barFn(ci))));
  return `<div class="clist">` + ranked.map(ci => { const v = barFn(ci);
    return `<div class="ci ${inSel(ci) ? 'on' : ''}" data-c="${ci}"${C[ci].name ? ` title="${esc(C[ci].name)}"` : ''}><b>${esc(C[ci].label)}${focBadge(ci)}</b><span class="m">${subFn(ci)}</span>${valFn(ci)}<span class="tr"><span style="width:${Math.abs(v) / mx * 100}%;background:${neutral ? '#5b6474' : v > 0 ? 'var(--loss)' : 'var(--gain)'}"></span></span></div>`; }).join('') + '</div>';
}
let SHOWMARK = true;

// ---------------------------------------------------------------- corner labels: rename (coach only), names file of the coach
// Labels come baked into the page (names file, else automatic numbering). When the coach serves the page, its current
// tracks_names file wins, so a rename shows on every open session of the track without a rebuild.
const NAMES_ON = /^https?:$/.test(location.protocol);   // same test as SERVED in n_goals.js (defined further down)
const cTitle = c => c.label + (c.name ? ' · ' + c.name : '');
function applyNames(names) {   // names = tracks_names file {n: {label, name}}; corners without an entry use the automatic label
  let changed = false;
  for (const c of C) {
    const e = names[String(c.n)] || {}, label = e.label || c.auto_label || 'T' + c.n, name = e.name || '';
    if (label !== c.label || name !== (c.name || '')) { c.label = label; if (name) c.name = name; else delete c.name; changed = true; }
  }
  if (changed) refreshPair();
  return changed;
}
if (NAMES_ON && M.track_name) fetch('/api/names?track_name=' + encodeURIComponent(M.track_name)).then(r => r.ok ? r.json() : null).then(j => { if (j && j.names) applyNames(j.names); }).catch(() => {});
function renameEditor(ci) {
  const el = $('cren'), c = C[ci], fld = 'background:#0a0c10;color:#e8eaef;border:1px solid #2a303b;padding:3px 6px;font:inherit';
  el.hidden = false; el.dataset.n = c.n;
  if (!NAMES_ON || !COACH || !M.track_name) { el.innerHTML = M.track_name ? `<div class="hint" style="padding:0 0 4px">Corner names are saved by Pit Notes.</div>${statusHTML()}` : '<div class="hint" style="padding:0">This session has no iRacing track name, so its corners cannot be renamed.</div>'; return; }
  const auto = c.auto_label || 'T' + c.n;
  el.innerHTML = `<div style="display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;padding:8px 16px 4px">
    <label for="rnL">Turn number</label><span><input id="rnL" maxlength="12" value="${esc(c.label)}" placeholder="${esc(auto)}" style="width:70px;${fld}"> <span class="dim">automatic: ${esc(auto)} (counts flat-out bends too)</span></span>
    <label for="rnN">Name</label><input id="rnN" maxlength="40" value="${esc(c.name || '')}" placeholder="e.g. Hairpin" style="${fld}">
    <span></span><span class="dim" style="font-size:14px">For this track in every session and car. Saved in tracks_names/${esc(M.track_name)}.json; goals at this corner take the new label.</span>
    <span></span><span style="display:flex;gap:8px;align-items:center"><button class="btn" type="button" id="rnSave">Save</button><button class="btn" type="button" id="rnAuto" title="Remove the label and name for this corner">Use automatic</button><button class="btn" type="button" id="rnX">Cancel</button><span class="dim" id="rnMsg"></span></span></div>`;
  const send = (label, name) => api('POST', '/api/names', {track_name: M.track_name, track_id: M.track_id, corner_n: c.n, label, name})
    .then(j => { if (!j.ok) { $('rnMsg').textContent = 'Not saved: ' + (j.error || 'unknown error'); return; } el.hidden = true; applyNames(j.names || {}); })
    .catch(() => { $('rnMsg').textContent = 'Not saved: is ibt_coach.py still running?'; });
  $('rnSave').onclick = () => send($('rnL').value.trim(), $('rnN').value.trim());
  $('rnAuto').onclick = () => send('', '');
  $('rnX').onclick = () => { el.hidden = true; };
  el.onkeydown = e => { if (e.key === 'Enter') $('rnSave').click(); if (e.key === 'Escape') el.hidden = true; };
  $('rnL').focus();
}
const mkSplit = (lbl, sub, v, mx) => `<div class="sp"><span><b>${lbl}</b> <em>${sub}</em></span><span class="${v > 0.0005 ? 'cl' : v < -0.0005 ? 'cg' : ''}">${vsRef(v)}</span><span class="trk"><span style="width:${Math.abs(v) / mx * 100}%;background:${v > 0 ? 'var(--loss)' : 'var(--gain)'}"></span></span></div>`;

// ---------------------------------------------------------------- input quality (series.iq per corner) and plan targets
const IQ_DEF = [
  {k: 'steer_smooth', short: 'Steer', lbl: 'Steering smoothness', unit: '', dp: 2, dir: -1, tip: 'RMS of the 2nd derivative of the steering angle over the corner segment (deg per m²). Lower is smoother.'},
  {k: 'corrections', short: 'Corr.', lbl: 'Steering corrections', unit: '', dp: 0, dir: -1, tip: 'Extra steering reversals between turn-in and the throttle point (beyond the one natural peak). Lower is better.'},
  {k: 'brake_release_s', short: 'Release', lbl: 'Brake release', unit: ' s', dp: 2, dir: 0, tip: 'Time from peak brake pressure to below 10 %. Informational: shorter = sharper release, longer = more progressive trail-off.'},
  {k: 'trail_depth', short: 'Trail brake %', lbl: 'Brake kept from turn-in to apex', unit: ' %', dp: 0, dir: 0, tip: 'Mean brake pressure from turn-in to the apex. Higher = more trail braking. Not better by itself: too much makes the front push; compare with the apex speed.'},
  {k: 'thr_ramp_s', short: 'Pick-up', lbl: 'Throttle pick-up', unit: ' s', dp: 2, dir: 0, tip: 'How long it takes from the first throttle after the apex (over 5 %) to full throttle (98 %). Quicker only helps without wheelspin or traction-control cuts.'},
  {k: 'coast_s', short: 'Coast', lbl: 'Coasting', unit: ' s', dp: 2, dir: -1, tip: 'Time on neither pedal inside the corner segment. Lower is better.'}];
const iqOf = (i, ci) => { if (INFO[i].virtual && !(S[i].iq && S[i].iq.length)) { const j = stitchSrc(i, C[ci].n); return j >= 0 ? iqOf(j, ci) : null; } const a = S[i] && S[i].iq; return a ? (a.find(q => q.n === C[ci].n) || null) : null; };
const HASIQ = S.slice(0, NS).some(s => s.iq && s.iq.length);
const planTarget = n => { const g = PLAN && PLAN.guide && PLAN.guide.find(q => q.n === n); return g ? g : null; };
function cmpCell(x, y, dp, unit, dir) {   // [html you, html ref, cell class of the difference, text of the difference]
  if (x == null || y == null) return null;
  const d = x - y, cls = Math.abs(d) < Math.pow(10, -dp) / 2 || Math.abs(d) <= .1 * Math.max(Math.abs(x), Math.abs(y)) || !dir ? '' : ((d > 0) === (dir > 0) ? 'cg' : 'cl');
  return {cls, txt: (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(dp) + unit};
}
const CT_ESS = ['Brake point (m from the start line)', 'Apex (min speed)', 'Apex → full throttle', 'Exit (apex +100 m)'];   // at most 4 rows without "Show details"   // rows shown without "Show details"
function cornerTableHTML(ci, m) {
  const c = C[ci], PA = m.PA, PB = m.PB, a = S[A], b = S[B], tg = planTarget(c.n), T = tg ? tg.targets : null;
  const mx = (arr, k0, k1) => { let r = 0; for (let k = k0; k <= Math.max(k0, k1); k++) if (arr[k] > r) r = arr[k]; return r; };
  const v100 = (s, P_) => s.v[Math.min(s.v.length - 1, P_.ka + Math.round(100 / STEP))];
  const kink = PA.kink && PB.kink;
  // [label, you, ref, delta, unit, higherBetter (null = neutral), decimals, target text]
  const rows = [];
  const yb = !PA.kink && peakBrake(a, PA) >= 10, rb = !PB.kink && (noPedals(B) || peakBrake(b, PB) >= 10);   // a "brake point" under 10 % pedal is a lift: say so instead of showing a metre value
  rows.push(['Brake point (m from the start line)', yb ? Math.round(PA.kb * STEP) + ' m' : PA.kink ? 'no braking' : 'lift only', rb ? (m.bdNone ? 'no data' : (noPedals(B) ? '≈' : '') + Math.round(PB.kb * STEP) + ' m') : PB.kink ? 'no braking' : 'lift only', !yb || !rb || m.bdNone ? null : (m.bd === 0 ? 0 : -m.bd), ' m', false, 0, T && T.brake_m != null ? T.brake_m.toFixed(0) + ' m' : (T ? 'kink' : '')]);
  if (yb || rb) rows.push(['Speed at brake', a.v[PA.kb], b.v[PB.kb], a.v[PA.kb] - b.v[PB.kb], ' km/h', true, 1, T && T.entry_kmh != null ? T.entry_kmh.toFixed(0) + ' km/h' : '']);
  if (yb || rb) rows.push(['Peak brake', mx(a.brk, PA.kb, PA.ka), noPedals(B) ? '–' : mx(b.brk, PB.kb, PB.ka), null, ' %', true, 0, '']);
  rows.push(['Apex (min speed)', a.v[PA.ka], b.v[PB.ka], a.v[PA.ka] - b.v[PB.ka], ' km/h', true, 1, T && T.apex_kmh != null ? T.apex_kmh.toFixed(1) + ' km/h' : '']);
  rows.push(['Gear at apex', ordinal(PA.gear), ordinal(PB.gear), PA.gear != null && PB.gear != null ? PA.gear - PB.gear : null, '', null, 0, T && T.gear != null ? 'gear ' + T.gear : '']);
  rows.push(['Apex position', Math.round(PA.ka * STEP) + ' m', Math.round(PB.ka * STEP) + ' m', (PA.ka - PB.ka) * STEP, ' m', null, 0, '']);
  rows.push(['Apex → full throttle', m.thrA, m.thrB == null ? '–' : m.thrB, m.thrB == null ? null : m.thrA - m.thrB, ' s', false, 2, T && T.thr_after_apex_s != null ? T.thr_after_apex_s.toFixed(2) + ' s' : '']);
  rows.push(['Exit (apex +100 m)', v100(a, PA), v100(b, PB), v100(a, PA) - v100(b, PB), ' km/h', true, 1, T && T.exit_kmh != null ? T.exit_kmh.toFixed(0) + ' km/h' : '']);
  const f = (v, dp, u) => typeof v === 'string' ? v : v.toFixed(dp) + u;
  let h = '<table class="ctab" style="margin-top:8px"><tr><th>' + esc(c.label) + '</th><th class="hy">YOU</th><th class="hr">REF</th><th>VS REF</th>' + (T ? '<th class="cb" title="Your own best pass through this corner in any session">YOUR BEST</th>' : '') + '</tr>';
  const line = ([nm, x, y, d, u, hb, dp, tgt]) => {
    let cls = '', txt = '';
    if (d !== null) { txt = (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(dp) + u; if (hb !== null && Math.abs(d) > 1e-6) cls = ((d > 0) === hb) ? 'cg' : 'cl'; }
    if (txt && cls) txt += cls === 'cg' ? ' better' : ' worse';   // gain / loss never by colour alone
    if (nm === 'Gear at apex' && d !== null) txt = d ? `${Math.abs(d)} ${d > 0 ? 'higher' : 'lower'}` : 'same';
    if (nm.startsWith('Brake point') && d) { txt = 'you brake ' + Math.abs(d).toFixed(0) + ' m ' + (d < 0 ? 'earlier' : 'later'); cls = d < 0 ? 'cl' : 'cg'; }
    return `<tr${CT_ESS.includes(nm) ? '' : ' class="dx"'}><td>${nm}</td><td class="cy">${f(x, dp, u)}</td><td class="cr">${f(y, dp, u)}</td><td class="${cls}">${txt || '<span class="dim">–</span>'}</td>${T ? `<td class="cb">${tgt || ''}</td>` : ''}</tr>`;
  };
  h += rows.map(line).join('');
  if (HASIQ) {
    h += `<tr class="setsec dx"><td colspan="${T ? 5 : 4}" style="padding-top:6px" title="Input quality, computed per corner segment of every lap">Smoothness of your inputs <span class="dim" style="font-weight:400">· clues, not scores · only steering and coasting are coloured</span></td></tr>`;
    const qa = iqOf(A, ci), qb = iqOf(B, ci);
    for (const q of IQ_DEF) {
      const x = qa ? qa[q.k] : null, y = qb ? qb[q.k] : null, cc = cmpCell(x, y, q.dp, q.unit, q.dir);
      h += `<tr class="dx" title="${esc(q.tip)}"><td>${q.lbl}</td><td class="cy">${x == null ? '–' : x.toFixed(q.dp) + q.unit}</td><td class="cr">${y == null ? '–' : y.toFixed(q.dp) + q.unit}</td><td class="${cc ? cc.cls : ''}">${cc ? cc.txt : '<span class="dim">–</span>'}</td>${T ? '<td></td>' : ''}</tr>`;
    }
  }
  return h + '</table>' + (noPedals(B) ? '<div class="hint" style="padding:8px 0 0">Opponent lap: iRacing only shares speed, gear, rpm and steering of other cars, so their brake point is estimated from where they slow down (≈) and pedal values are empty (no data / –).</div>' : '');
}
function focusHTML() {
  if (!PLAN) return '<div class="hint" style="padding:0">No focus corners yet. A corner is flagged when your typical clean lap is clearly slower than your own best piece of it (by more than 0.1 s and more than your normal lap-to-lap spread).</div>';
  const fc = PLAN.corners || [], ns = PLAN.sessions_considered || 1, hint = !!PLAN.is_hint, word = hint ? 'hint' : 'focus corner';
  let h = `<div class="mut" style="font-size:14px;margin-bottom:6px">${fc.length ? `${fc.length} ${word}${fc.length > 1 ? 's' : ''}` : `No ${word}s`}${hint ? ` (only ${ns} session${ns > 1 ? 's' : ''} of data, not yet a pattern)` : ` from your last ${ns} sessions`}${PLAN.clean_laps != null ? ` · based on ${PLAN.clean_laps} clean laps${PLAN.excluded_laps ? `, ${PLAN.excluded_laps} slow/invalid left out` : ''}` : ''}. Loss = how much slower your typical clean lap is than your best piece of the corner.</div>`;
  h += fc.map(f => { const ci = C.findIndex(c => c.n === f.n), t = f.targets || {}, on = ci === selC, loss = f.loss != null ? f.loss : f.mean_loss;
    const how = f.kink ? `<div class="mut">flat-out kink: the time comes from the exit of ${esc(f.from_prev || 'the corner before')}</div>`
      : `<div class="mut">${t.brake_m != null ? 'brake ' + t.brake_m.toFixed(0) + ' m · ' : 'no braking · '}apex ${t.apex_kmh != null ? (Math.round(t.apex_kmh / 5) * 5) : '–'} km/h · gear ${t.gear != null ? t.gear : '–'} · full throttle ${t.thr_after_apex_s != null ? t.thr_after_apex_s.toFixed(1) : '–'} s after apex</div>`;
    const lab = ci >= 0 ? C[ci].label : f.label, nm = ci >= 0 ? C[ci].name : f.name;   // current labels (a rename needs no rebuild)
    return `<div class="fcz ${on ? 'on' : ''}" data-c="${ci}"><div><b>${esc(lab)}</b> <span class="focl">${hint ? 'hint' : 'focus'}</span>${nm ? ' <span class="dim">' + esc(nm) + '</span>' : ''}<span class="cl" style="float:right">${loss.toFixed(2)} s <span class="dim">typical vs best</span></span></div>${how}
      <div class="dim">${f.sigma != null ? `your lap-to-lap spread here ±${f.sigma.toFixed(2)} s · ` : ''}lost in ${f.n_sessions != null ? f.n_sessions : f.sessions_with_loss}/${ns} session${ns > 1 ? 's' : ''}</div></div>`; }).join('');
  return h + `<a class="btn" href="${PLAN_URL}" style="display:inline-block;margin-top:6px;text-decoration:none">Practice plan →</a>`;
}

// ---------------------------------------------------------------- several corners as one section
const secTime = i => grpList().reduce((s, ci) => s + segTime(i, ci), 0);
const grpSum = () => grpList().reduce((s, ci) => s + DV.cm[ci].sloss, 0);
const grpLine = () => `<b>${esc(selLabel())} as one section:</b> ${SAMEPAIR() ? `${secTime(A).toFixed(2)} s` : `<span class="${grpSum() > 0 ? 'cl' : 'cg'}">${vsRef(grpSum())}</span>`}`;
function grpStory() {   // does one corner pay for another? Only said when a clear gain and a clear loss (0.03 s) sit in this section
  const cm = DV.cm, l = grpList(), sum = grpSum(), s2 = v => Math.abs(v).toFixed(2) + ' s', who = l.slice().sort((p, q) => cm[q].sloss - cm[p].sloss);
  const lose = who[0], gain = who[who.length - 1], a = esc(cLab(gain)), b = esc(cLab(lose));
  if (!(cm[lose].sloss > 0.03 && cm[gain].sloss < -0.03)) return cm[lose].sloss > 0.03 && sum > 0 ? `The biggest loss is in <b>${b}</b> (${s2(cm[lose].sloss)}).` : cm[gain].sloss < -0.03 && sum < 0 ? `The biggest gain is in <b>${a}</b> (${s2(cm[gain].sloss)}).` : 'No single corner stands out.';
  const net = Math.abs(sum) < 0.03 ? 'Over the section it evens out.' : sum > 0 ? `Over the section you still lose ${s2(sum)}.` : `Over the section you still gain ${s2(sum)}.`;
  return `You gain ${s2(cm[gain].sloss)} in <b>${a}</b> and lose ${s2(cm[lose].sloss)} in <b>${b}</b>. ${net}` + (gain < lose && sum > 0.03 ? ` Your speed through ${a} may be what costs you in ${b}: try a slower, tidier ${a}.` : lose < gain && sum < -0.03 ? ` Giving up time in ${b} may be what sets up ${a}.` : '');
}
function grpHTML() {
  const cm = DV.cm, l = grpList(), a = S[A], b = S[B], [k0, k1] = selK(), same = SAMEPAIR(), cy = v => `<span class="cy">${v}</span>`, cr = v => `<span class="cr">${v}</span>`, pr = (x, y) => same ? cy(x) : `${cy(x)} / ${cr(y)}`;
  let h = `<div style="display:flex;align-items:baseline;justify-content:space-between"><span class="mut" style="font-size:14px">${same ? 'Time through the section' : 'The whole section vs ref'}</span><span class="big ${same ? '' : grpSum() > 0 ? 'cl' : 'cg'}">${same ? secTime(A).toFixed(3) + ' s' : vsRef(grpSum())}</span></div>`;
  if (!same) h += `<p style="margin:4px 0 10px">${grpStory()}</p>`;
  let run = 0;
  h += `<table class="tbl"><thead><tr><th class="l">Corner</th>${same ? '<th>Time s</th>' : '<th class="l">Time vs ref</th><th title="Time vs the reference from the start of the section to the end of this corner">Running total</th>'}<th>Brake point m</th><th>Min speed km/h</th><th>Gear at apex</th></tr></thead><tbody>` + l.map(ci => { const m = cm[ci]; run += m.sloss;
    return `<tr data-solo="${ci}" title="Click: only this corner"><td class="l"><b>${esc(C[ci].label)}</b>${C[ci].name ? ` <span class="dim">${esc(C[ci].name)}</span>` : ''}</td>${same ? `<td>${segTime(A, ci).toFixed(2)}</td>` : `<td class="l ${m.sloss > 0 ? 'cl' : 'cg'}">${vsRef(m.sloss, 2)}</td><td class="${run > 0 ? 'cl' : 'cg'}">${sgn(run, 2)} s</td>`}<td>${!m.youB && !m.refB ? '<span class="dim">no braking</span>' : pr(m.youB ? Math.round(m.PA.kb * STEP) : '–', m.refB && !m.bdNone ? Math.round(m.PB.kb * STEP) : '–')}</td><td>${pr(n1(m.minA), n1(m.minB))}</td><td>${same ? (m.PA.gear == null ? '–' : ordinal(m.PA.gear)) : gearPair(m)}</td></tr>`; }).join('') + '</tbody></table>';
  h += `<p style="margin:10px 0">Speed into the section: ${pr(n1(a.v[k0]), n1(b.v[k0]))} km/h. Speed out of it: ${pr(n1(a.v[k1]), n1(b.v[k1]))} km/h.</p>`;
  const cl = CLEANI.filter(i => finite(secTime(i))).sort((p, q) => secTime(p) - secTime(q));
  if (cl.length > 1) {
    const ideal = l.reduce((s, ci) => s + Math.min(...cl.map(i => segTime(i, ci))), 0);
    h += `<h3 class="sm" style="margin:14px 0 4px">Every lap of this session through ${esc(selLabel())}</h3><p class="mut" style="margin:0 0 6px;font-size:14px">Your fastest clean run in one go: <b>lap ${esc(LAPS[cl[0]].lap)}, ${secTime(cl[0]).toFixed(2)} s</b>. ${secTime(cl[0]) - ideal < 0.005 ? 'It also has your best time in every one of these corners.' : `Best single corners added up: ${ideal.toFixed(2)} s, but no lap had them all together.`}</p>`
      + lapsTableHTML(selC, [{h: 'Section s', tip: 'All selected corners together', f: secTime, dp: 2}].concat(l.map(ci => ({h: C[ci].label + ' s', f: i => segTime(i, ci), dp: 2}))));
  }
  return h;
}

defSheet('corners', 'Corners', () =>
  PNL('clist', 'clist', 'Corner ranking', {cls: 'side', body: '<div id="clistb"></div><h3 class="sm dx" style="margin-top:16px">Goal</h3><div id="cgoal" class="dx"></div><h3 class="sm dx" style="margin-top:16px">Focus corners</h3><div id="cfocus" class="dx"></div><h3 class="sm dx" style="margin-top:16px">Corner total</h3><div class="cond dx" id="ctot"></div>'}) +
  PNL('cmap', 'cmap', 'Corner map', {pb: 'nopad', body: CHW('cmapg') + `<div class="mapbar"><button class="pill" id="cprev"></button><span class="pill on" id="ctitle"></span><button class="pill" id="cnext"></button>${HAS_IDEAL ? '<button class="pill" id="cgeo">Geometric line</button>' : ''}<button class="pill on" id="cmark">Markers</button></div>
    <div class="ov"><div class="cw" style="position:absolute;inset:0"><div class="gd" id="cov"></div></div></div>
    <div class="mleg"><span><i style="width:18px;height:3px;background:var(--you)"></i>You</span><span><i style="width:18px;height:3px;background:var(--ref)"></i>Reference</span><span><i style="width:10px;height:10px;border-radius:50%;border:2px solid #fff;background:#ff4d5e"></i>Brake point</span><span><i style="width:10px;height:10px;transform:rotate(45deg);background:#e8eaef"></i>Apex · min speed</span><span><i style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:10px solid #2fd27c"></i>Full throttle</span><span><i style="width:18px;height:1px;background:#3a414d"></i>rest of the lap</span><span class="dim">grey numbers = metres from start/finish · grid 25 m</span><span id="cmEvLeg" class="dim" hidden>✕ lock-up / wheelspin (Events on)</span></div>`}) +
  PNL('cmet', 'cmet', '<span id="csub">Corner</span>', {cls: 'auto', pl: '<button class="pill" type="button" id="renameBtn" title="Set the turn number and name of this corner (official numbering)">Rename</button><button class="pill" type="button" id="setGoalBtn" title="Make a target for this corner: brake point, minimum speed, full-throttle point">Set as goal</button>', body: '<div id="cren" hidden></div><div class="vals" style="padding:6px 16px 10px" id="cmetb"></div>'}) +
  PNL('ctr', 'ctr', 'Corner traces', {body: CHW('ctrg', true)}),
  {
    init() {
      $('pb-clist').addEventListener('click', e => { const r = e.target.closest('.ci,.fcz'); if (r && +r.dataset.c >= 0) clickCorner(+r.dataset.c, e); });
      $('cprev').onclick = () => selectCorner((GRP ? GRP[0] : selC) - 1); $('cnext').onclick = () => selectCorner((GRP ? GRP[1] : selC) + 1);
      $('renameBtn').onclick = () => renameEditor(selC);
      $('cmetb').addEventListener('click', e => { const s = e.target.closest('[data-solo]'); if (s) { clickCorner(+s.dataset.solo, null, {solo: true}); return; } const b = e.target.closest('[data-goc]'); if (b) selectCorner(+b.dataset.goc); });
      $('cmark').onclick = e => { SHOWMARK = !SHOWMARK; e.target.classList.toggle('on', SHOWMARK); CH.cmapg.dirty = true; flush(); };
      if ($('cgeo')) $('cgeo').onclick = e => { SHOWGEO = !SHOWGEO; e.target.classList.toggle('on', SHOWGEO); dirty(c => c.geo); flush(); };
      this.draw();
    },
    redraw: ['pair', 'corner', 'open'],
    draw() {
      if (!this.built || !DV || !NC) return;
      const cm = DV.cm;
      $('cfocus').innerHTML = focusHTML();
      if (typeof goalPanel === 'function') goalPanel();
      $('clistb').innerHTML = clistHTML(ci => `apex ${Math.round(cm[ci].PA.ka * STEP)} m · min ${cm[ci].minA.toFixed(0)} km/h`, ci => `<span class="${cm[ci].sloss > 0 ? 'cl' : 'cg'}">${vsRef(cm[ci].sloss, 2)}</span>`, ci => cm[ci].sloss);
      $('ctot').innerHTML = SAMEPAIR() ? `<span>Fastest lap</span><b>${fmt(INFO[FASTEST].time)}</b><span>Typical</span><b>${OTHERS.length ? fmt(median(OTHERS.map(i => LAPS[i].time))) : '–'}</b>` : `<span>Lost in corners</span><b>+${cm.filter(m => m.sloss > 0).reduce((t, m) => t + m.sloss, 0).toFixed(3)} s</b><span>Gained in corners</span><b>−${Math.abs(cm.filter(m => m.sloss < 0).reduce((t, m) => t + m.sloss, 0)).toFixed(3)} s</b><span>Lap delta</span><b>${sgn(INFO[A].time - INFO[B].time)} s</b>`;
      $('renameBtn').hidden = $('setGoalBtn').hidden = !!GRP;   // both belong to one corner
      if (GRP) {
        const [k0, k1] = selK();
        $('cren').hidden = true; $('ctitle').textContent = selLabel();
        $('cprev').textContent = `◀ ${C[(GRP[0] + NC - 1) % NC].label}`; $('cnext').textContent = `${C[(GRP[1] + 1) % NC].label} ▶`;
        $('csub').textContent = `${selLabel()} · one section · ${Math.round(k0 * STEP)}–${Math.round(k1 * STEP)} m`;
        $('cmetb').innerHTML = grpHTML();
        return;
      }
      const m = cm[selC], c = C[selC], PB = m.PB;
      $('ctitle').textContent = `${cTitle(c)} · ${Math.round(PB.ka * STEP)} m`;
      if ($('cren').dataset.n !== String(c.n)) $('cren').hidden = true;   // the editor belongs to one corner
      $('cprev').textContent = `◀ ${C[(selC + NC - 1) % NC].label}`; $('cnext').textContent = `${C[(selC + 1) % NC].label} ▶`;
      $('csub').textContent = `${cTitle(c)} · ${Math.round(m.k0 * STEP)}–${Math.round(m.k1 * STEP)} m · brake point to next`;
      const ad = SAMEPAIR() ? null : adviceFor(selC), wk = workOn().ci === selC;
      let h = ad ? `<div class="cadv"><small>${wk ? 'What to change · the corner to work on now' : 'What to change'}</small><div class="tqd">${ad.instr}</div>${ad.evBlock}${ad.cause.prev != null && ad.cause.prev !== selC ? `<div class="sgos"><button class="btn" type="button" data-goc="${ad.cause.prev}">Open ${esc(cLab(ad.cause.prev))}</button></div>` : ''}</div>` : '';
      h += `<div style="display:flex;align-items:baseline;justify-content:space-between"><span class="mut" style="font-size:14px">Time in this segment vs ref</span><span class="big ${m.sloss > 0 ? 'cl' : 'cg'}">${vsRef(m.sloss)}</span></div>`;
      const pm = Math.max(...[m.entry, m.exit, m.straight].map(Math.abs), 0.001);
      if (!SAMEPAIR()) h += '<div class="dx">' + mkSplit('Entry', 'brake → apex', m.entry, pm) + mkSplit('Exit', 'apex → full throttle', m.exit, pm) + mkSplit('Straight after', 'carried exit speed', m.straight, pm) + '</div>';
      if (NOREF) h += `<h3 class="sm" style="margin:12px 0 4px">Every lap · <span style="color:var(--best)">fastest</span> highlighted · click a lap to show it</h3>` + lapsTableHTML(selC, [
        {h: 'Corner time s', f: i => segTime(i, selC), dp: 2}, {h: 'Brake point m', f: i => { const q = tqOf(i, selC); return q ? q.brake_m : null; }, dp: 0},
        {h: 'Brake at turn-in %', f: i => { const q = tqOf(i, selC); return q ? q.brk_turnin : null; }, dp: 0}, {h: 'Min speed km/h', f: i => { const q = tqOf(i, selC); return q ? q.min_kmh : null; }, dp: 1},
        {h: 'Apex to full throttle m', f: i => { const q = tqOf(i, selC); return q ? q.full_m : null; }, dp: 0}]);
      if (!SAMEPAIR()) h += cornerTableHTML(selC, m);
      $('cmetb').innerHTML = h;
    }
  });

reg('cmapg', 'corners', gd => {
  const a = S[A], b = S[B], {win0, win1} = selWin();
  const idx = []; for (let k = win0; k <= win1; k++) idx.push(k);
  const bb = bboxOf([[idx.map(k => a.x[k]), idx.map(k => a.y[k])], [idx.map(k => b.x[k]), idx.map(k => b.y[k])]]) || FULLBOX;
  gd._bb = {bb, pad: 95}; const v = gd._mv = fitBox(gd, bb, 95);
  const mt = [];
  if (HAS_TRK) { mt.push({x: TRK.left.x.concat([...TRK.right.x].reverse()), y: TRK.left.y.concat([...TRK.right.y].reverse()), mode: 'lines', fill: 'toself', fillcolor: '#1b2029', line: {width: 0}, hoverinfo: 'skip'});
    for (const e of [TRK.left, TRK.right]) mt.push({x: e.x, y: e.y, mode: 'lines', line: {color: '#e8eaef', width: 1.6}, hoverinfo: 'skip'}); }
  const tk = []; for (let d = Math.ceil(win0 * STEP / 50) * 50; d < win1 * STEP; d += 50) tk.push(Math.round(d / STEP));
  mt.push({x: tk.map(k => b.x[k]), y: tk.map(k => b.y[k]), mode: 'text', text: tk.map(k => '' + Math.round(k * STEP)), textfont: {size: 10, color: '#4d5564'}, hoverinfo: 'skip'});
  if (HAS_IDEAL) mt.push({x: TRK.ideal.x, y: TRK.ideal.y, mode: 'lines', line: {color: '#fff', width: 1.5, dash: 'dot'}, visible: SHOWGEO, hoverinfo: 'skip'});
  // whole laps only as faint context (other parts of the track can pass through the frame); colour only inside this corner
  mt.push({x: b.x, y: b.y, mode: 'lines', line: {color: '#3a414d', width: 1}, hoverinfo: 'skip'}, {x: a.x, y: a.y, mode: 'lines', line: {color: '#3a414d', width: 1}, hoverinfo: 'skip'});
  mt.push({x: b.x.slice(win0, win1 + 1), y: b.y.slice(win0, win1 + 1), mode: 'lines', line: {color: CB, width: 3}, hoverinfo: 'skip'}, {x: a.x.slice(win0, win1 + 1), y: a.y.slice(win0, win1 + 1), mode: 'lines', line: {color: CA, width: 3}, hoverinfo: 'skip'});
  const ANN = [], W = gd.clientWidth || 0;
  if (SHOWMARK) {
    const mark = (P, s, col, who, side, ci) => [[P.kb, 'circle', '#ff4d5e', `${who} brake · ${Math.round(P.kb * STEP)} m · ${s.v[P.kb].toFixed(0)} km/h`], [P.ka, 'diamond', '#e8eaef', GRP ? `${s.v[P.ka].toFixed(0)} km/h` : `${who} apex · ${s.v[P.ka].toFixed(1)} km/h`], [P.kt, 'triangle-up', '#2fd27c', `${who} full throttle · ${s.v[P.kt].toFixed(0)} km/h`]].forEach(([k, sym, fill, label], i) => {
      if (s.x[k] == null) return;
      if (i === 0 && (P.kink || (!(s === S[B] && noPedals(B)) && peakBrake(s, P) < 10))) return;   // no brake marker for a lap that only lifted or did not slow down
      if (s === S[B] && noPedals(B) && i !== 1) return;   // opponent lap: speed only, so no brake / throttle markers
      mt.push({x: [s.x[k]], y: [s.y[k]], mode: 'markers', marker: {symbol: sym, size: 15, color: fill, line: {color: col, width: 3}}, hoverinfo: 'skip'});
      // keep the label inside the panel: shorten the arrow when the text would run past the edge, flip sides when there is no room at all
      if (GRP) { if (i === 1) ANN.push({x: s.x[k], y: s.y[k], text: (side < 0 ? `<b>${esc(C[ci].label)}</b><br>` : '') + label, showarrow: true, arrowhead: 0, arrowwidth: 1, arrowcolor: col, ax: side * 46, ay: side * 26, font: {size: 12.5, color: col}, bgcolor: 'rgba(6,7,8,.85)', borderpad: 2, xanchor: side > 0 ? 'left' : 'right'}); return; }   // a section: only the apex speeds, else the labels cover the line
      const px = W ? (s.x[k] - v.xr[0]) / (v.xr[1] - v.xr[0]) * W : 0, want = 150 + 18 * i, cut = label.lastIndexOf(' · '), two = cut > 0 ? [label.slice(0, cut), label.slice(cut + 3)] : [label];
      let sd = side, ax = want, txt = label;
      if (W) {   // single line first; two lines when neither side has room
        for (const parts of [[label], two]) {
          const tw = Math.max(...parts.map(p => p.length)) * 7.4 + 14, room = q => q > 0 ? W - 8 - px - tw : px - 8 - tw;
          txt = parts.join('<br>'); sd = side; ax = Math.min(want, room(sd));
          if (ax < 24) { sd = -side; ax = Math.min(want, room(sd)); }
          if (ax >= 24) break;
        }
        ax = Math.max(12, ax);
      }
      ANN.push({x: s.x[k], y: s.y[k], text: txt, showarrow: true, arrowhead: 0, arrowwidth: 1, arrowcolor: col, ax: sd * ax, ay: (i - 1) * (txt.includes('<br>') ? 64 : 46) + side * 14, font: {size: 12.5, color: col}, bgcolor: 'rgba(6,7,8,.85)', borderwidth: 0, borderpad: 3, xanchor: sd > 0 ? 'left' : 'right'});
    });
    for (const ci of GRP ? grpList() : [selC]) { const m = DV.cm[ci]; mark(m.PB, b, '#ffb07a', 'Ref', 1, ci); mark(m.PA, a, '#8cc4ff', 'You', -1, ci); }
  }
  const ix = {}, c = cursorXY(cursorD), curIn = cursorD >= win0 * STEP && cursorD <= win1 * STEP;
  ix.curB = mt.length; mt.push({x: [c.bx], y: [c.by], mode: 'markers', visible: curIn, marker: {size: 12, color: CB, line: {color: '#fff', width: 1.5}}, hoverinfo: 'skip'});
  ix.curA = mt.length; mt.push({x: [c.ax], y: [c.ay], mode: 'markers', visible: curIn, marker: {size: 16, color: 'rgba(0,0,0,0)', line: {color: CA, width: 3}}, hoverinfo: 'skip'});
  for (const [i, col] of (showEv ? [[A, CA], [B, CB]] : [])) { const ev = eventsOf(i).filter(e => e.m >= win0 * STEP && e.m <= win1 * STEP), s = S[i]; if (ev.length) mt.push({x: ev.map(e => s.x[clamp(Math.round(e.m / STEP), 0, s.x.length - 1)]), y: ev.map(e => s.y[clamp(Math.round(e.m / STEP), 0, s.y.length - 1)]), mode: 'markers', marker: {symbol: 'x', size: 10, color: WARN, line: {color: col, width: 2}}, hoverinfo: 'skip'}); }
  gd._ix = ix;
  if ($('cmEvLeg')) $('cmEvLeg').hidden = !showEv;
  const gx = r => ({range: r, showgrid: true, gridcolor: '#141820', dtick: 25, tick0: 0, zeroline: false, showticklabels: false, ticks: '', fixedrange: true});
  P('cmapg', mt, {paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: '#0a0c10', showlegend: false, margin: {l: 0, r: 0, t: 0, b: 0}, xaxis: gx(v.xr), yaxis: Object.assign(gx(v.yr), {scaleanchor: 'x'}), annotations: ANN}, CFG_STATIC);
}, {geo: true, redraw: ['onCorner'], bind: bindMapClick, onCursor: curMarkers, onResize: gd => CH.cmapg.render(gd)});

reg('cov', 'corners', gd => {
  const a = S[A], b = S[B], {win0, win1} = selWin(), cmg = $('cmapg'), v = cmg._mv || {xr: [FULLBOX.x0, FULLBOX.x1], yr: [FULLBOX.y0, FULLBOX.y1]};
  const ov = surfaceTraces('#262c37', '#262c37');
  ov.push({x: b.x, y: b.y, mode: 'lines', line: {color: '#59616f', width: 1}, hoverinfo: 'skip'}, {x: a.x.slice(win0, win1 + 1), y: a.y.slice(win0, win1 + 1), mode: 'lines', line: {color: LOSS, width: 4}, hoverinfo: 'skip'},
    {x: [v.xr[0], v.xr[1], v.xr[1], v.xr[0], v.xr[0]], y: [v.yr[0], v.yr[0], v.yr[1], v.yr[1], v.yr[0]], mode: 'lines', line: {color: '#e8eaef', width: 1}, hoverinfo: 'skip'});
  P('cov', ov, Object.assign({}, BASEL, {margin: {l: 8, r: 8, t: 8, b: 8}, xaxis: {visible: false}, yaxis: {visible: false, scaleanchor: 'x'}}), CFG_STATIC);
}, {redraw: ['onCorner'], onResize: gd => CH.cov.render(gd)});

function cornerTraces(gdid) {
  const m = DV.cm[selC], PA = m.PA, PB = m.PB, a = S[A], b = S[B], {win0, win1} = selWin(), n = win1 - win0 + 1;
  const xd = dist.slice(win0, win1 + 1), sl = arr => arr.slice(win0, win1 + 1), d0 = DV.delta[win0];
  const rs = [['Δ time s', 1], ['Speed km/h', 1.6], ['Brake %', .9], ['Throttle %', .9], [steerPct() ? 'Steering %' : 'Steering °', 1]];
  const tot = rs.reduce((s, r) => s + r[1], 0), gap = .03, use = 1 - gap * (rs.length - 1);
  const lay = Object.assign({}, BASEL, {margin: {l: 66, r: 16, t: 16, b: 36}, hovermode: false, shapes: [], annotations: []});
  const small = ($('ctrg').clientHeight || 600) < 340;
  if (small) lay.margin = {l: 38, r: 16, t: 14, b: 30};
  let yT = 1; rs.forEach((r, i) => { const h = use * r[1] / tot, k = i ? 'yaxis' + (i + 1) : 'yaxis'; lay[k] = Object.assign({domain: [yT - h, yT], fixedrange: true, nticks: 3}, small ? {} : {title: ttl(r[0])}, AX, i === 2 || i === 3 ? {range: [-4, 104], dtick: 50} : {}, i === 0 ? {zeroline: true, zerolinecolor: '#3a414d'} : {});
    if (small) lay.annotations.push({xref: 'paper', yref: 'paper', x: 0.005, y: yT, xanchor: 'left', yanchor: 'top', text: r[0], showarrow: false, font: {size: 10, color: '#7a8292'}});
    yT -= h + gap; });
  lay.xaxis = Object.assign({}, AX, {anchor: 'y5', range: [xd[0], xd[n - 1]], title: small ? undefined : ttl('Distance (m)', 4), fixedrange: true});
  const dd = sl(DV.delta).map(v => v - d0), tr = [];
  tr.push({x: xd, y: dd.map(v => Math.max(v, 0)), mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(255,77,94,.13)', hoverinfo: 'skip'}, {x: xd, y: dd.map(v => Math.min(v, 0)), mode: 'lines', line: {width: 0}, fill: 'tozeroy', fillcolor: 'rgba(47,210,124,.13)', hoverinfo: 'skip'}, {x: xd, y: dd, mode: 'lines', line: {color: '#ff6b78', width: 1.8}, hoverinfo: 'skip'});
  const sk = steerPct() ? 'strpct' : 'str';
  [['v', 'y2'], ['brk', 'y3'], ['thr', 'y4'], [sk, 'y5']].forEach(([k, ax]) => { tr.push({x: xd, y: sl(b[k]), yaxis: ax, mode: 'lines', line: {color: CB, width: 2}, hoverinfo: 'skip'}, {x: xd, y: sl(a[k]), yaxis: ax, mode: 'lines', line: {color: CA, width: 2}, hoverinfo: 'skip'}); });
  { const stI = [B, A].find(i => INFO[i].virtual); if (stI != null) selSeg().forEach(x => lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, line: {color: '#b98cff', width: 1.5, dash: 'dash'}})); }
  const marks = GRP ? grpList().flatMap(ci => [[DV.cm[ci].PA, CA], [DV.cm[ci].PB, CB]]) : [[PA, CA], [PB, CB]];
  marks.forEach(([P_, c]) => [P_.kb, P_.ka, P_.kt].forEach(k => lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: dist[k], x1: dist[k], y0: 0, y1: 1, line: {color: c, width: 1, dash: 'dot'}})));
  let lastX = -1e9; const minGap = (xd[n - 1] - xd[0]) * 0.09;   // a label that would sit on the previous one is dropped (its dotted line stays)
  (GRP ? grpList().map(ci => [C[ci].label, DV.cm[ci].PB.ka, 'center']) : [['Brake', PB.kb, 'center'], ['Apex', PB.ka, 'right'], ['Throttle', PB.kt, 'left']]).filter(([, k]) => { const ok = dist[k] - lastX >= minGap; if (ok) lastX = dist[k]; return ok; }).forEach(([t, k, xa]) => lay.annotations.push({xref: 'x', yref: 'paper', x: dist[k], y: 1, yanchor: 'bottom', xanchor: xa, text: t, showarrow: false, font: {size: 10.5, color: MUT}}));
  return {tr, lay};
}
reg('ctrg', 'corners', gd => { const {tr, lay} = cornerTraces(); P('ctrg', tr, lay, CFG_STATIC); }, {cur: true, redraw: ['onCorner'], onResize: gd => { CH.ctrg.render(gd); }});
