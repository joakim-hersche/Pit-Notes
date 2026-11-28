// ================================================================ goals (saved by ibt_coach.py on localhost) + coach connection
// A goal = one corner of this track + car with up to six checks: brake point within ± m, minimum speed at least X km/h,
// back on full throttle by Y m, entry speed, gear, corner time. Success rule: hit on H of the last N clean laps.
// Several goals per track + car (one per corner). Saved to goals.json through /api/goals.
const SERVED = /^https?:$/.test(location.protocol);
const GKEY = `${M.track_id}|${M.car}`;
let GLT = 0, GOALS = [], COACH = false, FEAT = {}, GVER = null, LIVE = null, OVL = null, GHIST = [];
const goalCi = g => C.findIndex(c => c.n === g.corner_n);
const goalsNow = () => GOALS.filter(g => g.key === GKEY && g.active).sort((a, b) => goalCi(a) - goalCi(b));   // in track order
const goalAt = ci => goalsNow().find(g => C[ci] && g.corner_n === C[ci].n) || null;

function lapGoalVals(i, ci) {   // measured on lap i in corner ci, same definitions as the Corners sheet
  const p = kpOf(i, ci);
  return {brake_m: p.kink ? null : p.kb * STEP, min_kmh: S[i].v[p.ka], full_thr_m: p.kt * STEP, kink: p.kink,
    entry_kmh: p.kink ? null : S[i].v[p.kb], gear: p.gear != null ? +p.gear : null, seg_s: segTime(i, ci)};
}
function goalEval(g, i) {
  const ci = goalCi(g); if (ci < 0) return null;
  const v = lapGoalVals(i, ci), t = g.targets || {}, u = g.use || {}, parts = [];
  if (u.brake && t.brake_m != null) { const d = v.brake_m == null ? null : v.brake_m - t.brake_m; parts.push({k: 'brake', lbl: 'brake', val: v.brake_m, d, ok: d != null && Math.abs(d) <= (t.brake_tol != null ? t.brake_tol : 5), txt: d == null ? 'no braking' : `${Math.round(v.brake_m)} m (${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d))})`}); }
  if (u.min && t.min_kmh != null) { const d = v.min_kmh - t.min_kmh; parts.push({k: 'min', lbl: 'min', val: v.min_kmh, d, ok: d >= -(t.min_tol != null ? t.min_tol : 3), txt: `${v.min_kmh.toFixed(0)} km/h (${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(0)})`}); }
  if (u.thr && t.full_thr_m != null) { const d = v.full_thr_m - t.full_thr_m; parts.push({k: 'thr', lbl: 'full thr.', val: v.full_thr_m, d, ok: d <= (t.thr_tol != null ? t.thr_tol : 10), txt: `${Math.round(v.full_thr_m)} m (${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d))})`}); }
  if (u.entry && t.entry_kmh != null) { const d = v.entry_kmh == null ? null : v.entry_kmh - t.entry_kmh; parts.push({k: 'entry', lbl: 'entry', val: v.entry_kmh, d, ok: d != null && d >= -(t.entry_tol != null ? t.entry_tol : 3), txt: v.entry_kmh == null ? 'no braking' : `${v.entry_kmh.toFixed(0)} km/h (${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(0)})`}); }
  if (u.gear && t.gear != null) parts.push({k: 'gear', lbl: 'gear', val: v.gear, d: v.gear == null ? null : v.gear - t.gear, ok: v.gear === +t.gear, txt: `${v.gear != null ? v.gear : '–'}`});
  if (u.seg && t.seg_s != null) { const d = v.seg_s - t.seg_s; parts.push({k: 'seg', lbl: 'time', val: v.seg_s, d, ok: d <= (t.seg_tol != null ? t.seg_tol : 0.05), txt: `${v.seg_s.toFixed(2)} s (${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)})`}); }
  return {hit: parts.length > 0 && parts.every(p => p.ok), parts};
}
function goalSession(g) {   // clean laps of this session in order, with the rule applied to the last N
  const laps = LAPS.map((l, i) => i).filter(i => isClean(LAPS[i])), ev = laps.map(i => ({i, lap: LAPS[i].lap, r: goalEval(g, i)})).filter(x => x.r);
  const last = ev.slice(-g.rule.of), hits = last.filter(x => x.r.hit).length;
  return {ev, last, hits, pass: hits >= g.rule.hits};
}
const goalTargetsTxt = g => { const t = g.targets, u = g.use, o = [];
  if (u.brake && t.brake_m != null) o.push(`brake at ${Math.round(t.brake_m)} m ±${t.brake_tol != null ? t.brake_tol : 5}`);
  if (u.min && t.min_kmh != null) o.push(`apex ≥ ${Math.round(t.min_kmh - (t.min_tol != null ? t.min_tol : 3))} km/h`);
  if (u.thr && t.full_thr_m != null) o.push(`full gas by ${Math.round(t.full_thr_m + (t.thr_tol != null ? t.thr_tol : 10))} m`);
  if (u.entry && t.entry_kmh != null) o.push(`entry ≥ ${Math.round(t.entry_kmh - (t.entry_tol != null ? t.entry_tol : 3))} km/h`);
  if (u.gear && t.gear != null) o.push(`gear ${t.gear} at the apex`);
  if (u.seg && t.seg_s != null) o.push(`corner time ≤ ${(t.seg_s + (t.seg_tol != null ? t.seg_tol : 0.05)).toFixed(2)} s`);
  return o.join(' · '); };

// ---------------------------------------------------------------- side panel on the Corners sheet
function suggestedGoal() {   // the corner workOn() names (the same one as the Next step); targets from the plan, else from the best clean piece of it in this session
  const w = typeof workOn === 'function' ? workOn() : null, ci = w ? w.ci : -1; if (ci < 0 || !C[ci]) return null;
  const g = goalFrom(ci, PLAN && (PLAN.corners || []).some(q => q.n === C[ci].n) ? 'plan' : 'best');
  if (workCorner().kinkCi !== ci) g.use.thr = true;   // the exit of the corner before a kink: the full-throttle point is what to hit
  return g;
}
// ---------------------------------------------------------------- is Pit Notes reachable? Only a status, shown when it is not
let PINGED = false;   // served pages: has Pit Notes answered the first ping yet? (until then no status is shown)
let PROBE = null;   // pages opened as plain files: is Pit Notes running on this PC? null = still asking
if (!SERVED) fetch('http://localhost:8765/api/ping', {mode: 'no-cors'}).then(() => { PROBE = true; }, () => { PROBE = false; }).then(() => { if (typeof goalPanel === 'function') goalPanel(); });
function statusHTML() {   // '' when goals can be saved from this page
  if (SERVED && (COACH || !PINGED)) return '';
  const name = encodeURIComponent(decodeURIComponent(location.pathname.split('/').pop() || ''));
  if (SERVED) return '<p class="sl sdim cstat">Status: Pit Notes is not answering, so goals cannot be saved from this page right now.</p>';
  if (PROBE == null) return '';
  return PROBE ? `<p class="sl sdim cstat">Status: this page is a plain file. Pit Notes is running on this PC: <a href="http://localhost:8765/sessions/${name}">open this session there</a> to set goals.</p>`
    : '<p class="sl sdim cstat">Status: this page is a plain file and Pit Notes is not running, so goals are read-only here.</p>';
}
function liveHTML() {   // live coach status, overlay switch and the history of live-measured laps for this car + track
  const st = LIVE && LIVE.state, here = st && st.session && `${st.session.track_id}|${st.session.car}` === GKEY;
  let h = '<div style="margin-top:10px;border-top:1px solid #1d222b;padding-top:8px">';
  h += !LIVE || !LIVE.engine ? '<div class="dim" style="font-size:14px">Live coach off (needs pyirsdk + iRacing, or --replay).</div>'
    : !st || !st.connected ? '<div class="dim" style="font-size:14px">Live: waiting for iRacing…</div>'
    : `<div style="font-size:14px"><span style="color:var(--gain)">● live</span> ${esc(st.session ? `${st.session.session_type} · ${shortCar(st.session.car)} · ${st.session.track}` : '')}${here ? '' : ' <span class="dim">(other car / track)</span>'}${here ? (st.goals || []).filter(x => x.score && x.score.session_laps).map(x => ` · ${esc(x.corner_label || '')} <b class="${goalCls(x.score.pass)}">${x.score.session_hits}/${x.score.session_laps} ✓</b>`).join('') : ''}</div>`;
  if (OVL) h += `<div style="display:flex;gap:8px;align-items:center;font-size:14px;margin-top:6px"><span>In-car overlay: <b class="${OVL.enabled ? 'cg' : ''}">${OVL.enabled ? 'on' : 'off'}</b></span><button class="pill" type="button" id="gOvlSet">Overlay settings…</button></div>`;
  const gs = goalsNow(), byId = Object.fromEntries(gs.map(g => [g.id, g])), hs = GHIST.filter(x => !gs.length || byId[x.goal_id]).slice(0, 8);
  if (hs.length) h += `<div class="dim" style="font-size:14px;margin-top:8px">Live laps at ${gs.length > 1 ? 'these goals' : 'this goal'}</div>` + hs.map(x => { const g = byId[x.goal_id];
    return `<div style="display:flex;justify-content:space-between;font-size:14px" title="${esc(x.detail.map(d => `L${d.lap} ${d.hit ? '✓' : '✗'} brake ${d.brake_m != null ? Math.round(d.brake_m) : '–'} min ${d.min_kmh != null ? Math.round(d.min_kmh) : '–'}`).join('\n'))}"><span>${esc(dShort(x.date, true))} · ${esc(x.session_type || '')} · ${esc(x.corner || '')}</span><b class="${goalCls(x.hits / Math.max(1, x.laps) >= (g ? g.rule.hits / g.rule.of : .6))}">${x.hits}/${x.laps}</b></div>`; }).join('');
  return h + '</div>';
}
function bindLive() {
  const b = $('gOvlSet'); if (b) b.onclick = e => { e.stopPropagation(); if (window.coachUI) window.coachUI.open(); };
}
function loadHist() { return api('GET', '/api/goal_log?key=' + encodeURIComponent(GKEY)).then(j => { GHIST = j.sessions || []; }).catch(() => {}); }
// ---------------------------------------------------------------- review: the goal(s) the live coach measured in THIS stint
// the goals the live coach measured during THIS stint, one entry per goal: records, rule, hits, last N and hits in them
function liveGoalGroups() {
  const gl = M.goal_live; if (!gl || !(gl.records || []).length) return [];
  const byGoal = {}; gl.records.forEach(r => { (byGoal[r.goal_id] = byGoal[r.goal_id] || []).push(r); });
  return Object.entries(byGoal).map(([gid, rs]) => {
    const g = (gl.goals || []).find(x => x.id === gid) || rs[0].goal_snap || {corner_label: rs[0].corner, targets: {}, use: {}, rule: {hits: 3, of: 5}};
    const rule = g.rule || {hits: 3, of: 5}, last = rs.slice(-rule.of);
    return {gid, g, rs, rule, hits: rs.filter(r => r.hit).length, last, lh: last.filter(r => r.hit).length, ci: C.findIndex(c => c.n === g.corner_n)};
  });
}
// the all-sessions tally counts practice-type sessions only: goals are practice targets, race laps (traffic) would drag it down
const GOAL_TYPES = /practice|testing|qualify|warm/i;
const goalCls = met => met ? 'cg' : 'cwn';   // one meaning everywhere: green = rule met, yellow = not met yet
const dedupeLaps = rs => { const m = new Map(); rs.forEach(r => m.set(r.lap, r)); return [...m.values()].sort((p, q) => p.lap - q.lap); };   // a lap measured twice (replay, restart) counts once, the latest wins
function goalRuns(rs) {   // records of one goal in time order -> runs, newest first (a new run starts when the lap number goes back or after a 30 min gap)
  const runs = []; let cur = null, prev = null;
  rs.forEach(r => {
    const ts = Date.parse(String(r.t || '').replace(' ', 'T'));
    if (!cur || r.lap <= prev.lap || (isFinite(ts) && isFinite(prev.ts) && ts - prev.ts > 30 * 60e3)) { cur = {t: r.t, type: r.session_type || M.session_type, recs: []}; runs.push(cur); }
    cur.recs.push(r); prev = {lap: r.lap, ts};
  });
  return runs.reverse();
}
function allTally(gid) {   // this goal over all practice / testing / qualifying sessions of the live log (the coach serves it; plain files do not have it)
  const ss = GHIST.filter(x => x.goal_id === gid && GOAL_TYPES.test(x.session_type || '')); if (!ss.length) return null;
  let hits = 0, n = 0;
  ss.forEach(s => { const m = new Map(); (s.detail || []).forEach(d => m.set(d.lap, d.hit)); n += m.size; m.forEach(h => { if (h) hits++; }); });
  return n ? {hits, n, sessions: ss.length} : null;
}
function goalRows() {   // one row per goal: THIS session first, the all-sessions tally second; Summary tile, Summary panel and Corners sheet all read it
  const rows = liveGoalGroups().map(({gid, g, rs, rule, ci}) => {
    const laps = dedupeLaps(rs), last = laps.slice(-rule.of), lh = last.filter(r => r.hit).length;
    return {gid, g, ci, rule, mode: 'live', laps, hits: laps.filter(r => r.hit).length, n: laps.length, nLast: last.length, lh, met: lh >= rule.hits, runs: goalRuns(rs), all: allTally(gid)};
  });
  goalsNow().filter(g => !rows.some(r => r.gid === g.id)).forEach(g => {   // goals the live coach did not measure here: the workbook scores this session's clean laps itself
    const r = goalSession(g), laps = r.ev.map(x => ({lap: x.lap, hit: x.r.hit}));
    rows.push({gid: g.id, g, ci: goalCi(g), rule: g.rule, mode: 'offline', laps, hits: laps.filter(x => x.hit).length, n: laps.length, nLast: r.last.length, lh: r.hits, met: r.pass, runs: [], all: allTally(g.id)});
  });
  return rows.sort((p, q) => p.ci - q.ci);
}
const goalAllTxt = r => r.all ? `All practice, testing and qualifying sessions: ${r.all.hits} / ${r.all.n} laps (${r.all.sessions} session${r.all.sessions === 1 ? '' : 's'}). Race laps are not counted.` : '';
function sessionReviewHTML() {
  return goalRows().filter(r => r.mode === 'live').map(r => {
    const {gid, g, ci, rule, n, hits, nLast, lh, met} = r, rs = r.runs.flatMap(x => x.recs);
    const cur = goalsNow().find(x => x.id === gid), same = cur && JSON.stringify(cur.targets) === JSON.stringify(g.targets);
    const cell = (q, k) => { const p = (q.parts || []).find(z => z.k === k); return p ? `<td class="${p.ok ? 'cg' : p.ok === false ? 'cwn' : 'dim'}">${p.val == null ? '–' : k === 'seg' ? (+p.val).toFixed(2) : Math.round(p.val)}</td>` : '<td></td>'; };
    const ks = ['brake', 'min', 'thr', 'entry', 'gear', 'seg'].filter(k => rs.some(q => (q.parts || []).some(p => p.k === k)));
    const KN = {brake: 'Brake', min: 'Apex', thr: 'Full gas', entry: 'Entry', gear: 'Gear', seg: 'Time'};
    const body = r.runs.map(run => { const rh = run.recs.filter(q => q.hit).length;
      return `<tr class="gsh"><td colspan="${ks.length + 3}">${esc(dShort(run.t, true))} · ${esc(run.type || '')} · ${rh} of ${run.recs.length} on target</td></tr>`
        + run.recs.map(q => { const li = LAPS.findIndex(l => l.lap === q.lap); return `<tr ${li >= 0 ? `data-li="${li}" style="cursor:pointer" title="Show lap ${q.lap} as You at this corner"` : ''}><td class="l">L${q.lap}</td><td class="${q.hit ? 'cg' : 'cwn'}">${q.hit ? '✓' : '✗'}</td>${ks.map(k => cell(q, k)).join('')}<td>${q.d_best == null ? '–' : (q.d_best >= 0 ? '+' : '−') + Math.abs(q.d_best).toFixed(2)}</td></tr>`; }).join(''); }).join('');
    return `<div class="fcz ${ci === selC ? 'on' : ''}" data-c="${ci}" style="margin-bottom:8px"><div><b>${esc(g.corner_label || '')}</b> <span class="dim">goal in this session${same ? '' : cur ? ' (since changed)' : ''}</span>
      <span style="float:right;font-size:14px" class="${goalCls(met)}"><b>${hits} of ${n}</b> on target</span></div>
      <div class="mut">${esc(goalTargetsTxt(Object.assign({targets: {}, use: {}}, g)))}</div>
      <div class="dim" style="font-size:14px">this session · last ${nLast}: ${lh} on target · goal ${rule.hits} of ${rule.of} ${met ? '<b class="cg">met</b>' : '<b class="cwn">not met yet</b>'} · measured live while driving</div>
      ${goalAllTxt(r) ? `<div class="dim" style="font-size:14px">${esc(goalAllTxt(r))}</div>` : ''}
      <div class="glaps"><table class="tbl" style="font-size:14px;width:100%"><thead><tr><th class="l">Lap</th><th></th>${ks.map(k => `<th>${KN[k]}</th>`).join('')}<th title="corner time vs your all-time best">vs your best s</th></tr></thead><tbody>${body}</tbody></table></div>
      ${g.note ? `<div class="dim" style="font-size:14px;margin-top:4px">${esc(g.note)}</div>` : ''}</div>`;
  }).join('');
}
function bindReview(el) {
  el.querySelectorAll('tr[data-li]').forEach(tr => tr.addEventListener('click', e => { e.stopPropagation(); const li = +tr.dataset.li, box = tr.closest('[data-c]'); pick('A', li); if (box && +box.dataset.c >= 0) selectCorner(+box.dataset.c); }));
}
function goalPanel() {
  if (SH.summary && SH.summary.built) SH.summary.draw();
  const el = $('cgoal'); if (!el) return;
  const rev = sessionReviewHTML();
  if (!SERVED || !COACH) { const s = goalsNow().length ? null : suggestedGoal();
    el.innerHTML = rev + (s ? `<div class="fcz"><div><b>${esc(s.corner_label)}</b> <span class="dim">suggested: the corner to work on now</span></div><div class="mut">${esc(goalTargetsTxt(s))}</div></div>` : '') + statusHTML(); bindReview(el); return; }
  const gs = goalsNow();
  if (!gs.length) { const s = suggestedGoal();
    el.innerHTML = rev + `<div class="mut" style="font-size:14px;margin-bottom:6px">No goal for ${esc(shortCar(M.car))} here yet.</div>` + (s ? `<div class="fcz"><div><b>${esc(s.corner_label)}</b> <span class="dim">suggested: the corner to work on now</span></div><div class="mut">${esc(goalTargetsTxt(s))}</div><div style="margin-top:6px;display:flex;gap:6px"><button class="pill" type="button" id="gUse">Use this</button><button class="pill" type="button" id="gEditS">Adjust…</button></div></div>` : '') + '<div class="dim" style="font-size:14px;margin-top:6px">Or pick a corner and click <b>Set as goal</b>.</div>';
    el.innerHTML += liveHTML(); bindLive(); bindReview(el);
    if (s) { $('gUse').onclick = () => saveGoal(s); $('gEditS').onclick = e => { e.stopPropagation(); goalEditor(goalCi(s), s); }; }
    return; }
  el.innerHTML = rev + gs.map(g => { const ci = goalCi(g), r = goalSession(g);
    return `<div class="fcz ${ci === selC ? 'on' : ''}" data-c="${ci}" style="margin-bottom:8px"><div><b>${esc(g.corner_label)}</b> <span class="dim">${esc(g.source)}</span><span style="float:right" class="${r.ev.length ? goalCls(r.pass) : 'dim'}">${r.ev.length ? `${r.hits} of last ${r.last.length}` : 'no clean laps'}</span></div>
    <div class="mut">${esc(goalTargetsTxt(g))} · goal: ${g.rule.hits} of ${g.rule.of} laps</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">${r.ev.map(x => `<span class="${goalCls(x.r.hit)}" title="Lap ${x.lap}: ${x.r.parts.map(p => `${p.lbl} ${p.txt} ${p.ok ? '✓' : '✗'}`).join(' · ')}" style="font-size:14px">L${x.lap} ${x.r.hit ? '✓' : '✗'}</span>`).join('')}</div>
    ${g.note ? `<div class="dim" style="font-size:14px;margin-top:4px">${esc(g.note)}</div>` : ''}
    <div style="margin-top:6px;display:flex;gap:6px"><button class="pill" type="button" data-gedit="${esc(g.id)}">Edit target</button><button class="pill" type="button" data-gdel="${esc(g.id)}">Remove</button></div></div>`; }).join('')
    + `<div class="dim" style="font-size:14px">${gs.length} goal${gs.length === 1 ? '' : 's'} here. To add one, pick another corner and click <b>Set as goal</b>.</div>`;
  el.insertAdjacentHTML('beforeend', liveHTML()); bindLive(); bindReview(el);
  el.querySelectorAll('[data-gedit]').forEach(b => { b.onclick = e => { e.stopPropagation(); const g = gs.find(x => x.id === b.dataset.gedit); goalEditor(goalCi(g), g); }; });
  el.querySelectorAll('[data-gdel]').forEach(b => { b.onclick = e => { e.stopPropagation(); const g = gs.find(x => x.id === b.dataset.gdel);
    if (confirm(`Remove the goal for ${g.corner_label}?`)) api('DELETE', '/api/goals?id=' + encodeURIComponent(g.id)).then(j => { GOALS = j.goals || []; goalPanel(); }); }; });
}

// ---------------------------------------------------------------- editor
function bestPiece(ci) { let b = -1, bt = Infinity; LAPS.forEach((l, i) => { if (!isClean(l)) return; const t = segTime(i, ci); if (t < bt) { bt = t; b = i; } }); return b; }
function goalFrom(ci, src) {   // prefill: 'plan' | 'best' | 'you' | 'ref'
  const c = C[ci], f = PLAN && (PLAN.corners || []).find(q => q.n === c.n), bi = bestPiece(ci);
  const i = src === 'you' ? A : src === 'ref' ? B : bi >= 0 ? bi : A, v = lapGoalVals(i, ci);
  const t = {brake_m: v.brake_m, brake_tol: 5, min_kmh: Math.round(v.min_kmh), min_tol: 3, full_thr_m: Math.round(v.full_thr_m), thr_tol: 10,
    entry_kmh: v.entry_kmh == null ? null : Math.round(v.entry_kmh), entry_tol: 3, gear: v.gear, seg_s: +v.seg_s.toFixed(2), seg_tol: 0.05};
  if (src === 'plan' && f && f.targets) { if (f.targets.brake_m != null) t.brake_m = f.targets.brake_m; if (f.targets.apex_kmh != null) t.min_kmh = Math.round(f.targets.apex_kmh); }
  const sl = src === 'plan' ? 'practice plan' : src === 'you' ? `from ${lapName(A)}` : src === 'ref' ? `from ${lapName(B)}` : `your best piece (lap ${bi >= 0 ? LAPS[bi].lap : '?'})`;
  return {key: GKEY, track: M.track, track_config: M.track_config || '', car: M.car, corner_n: c.n, corner_label: c.label,
    targets: Object.fromEntries(Object.entries(t).map(([k, x]) => [k, x == null ? null : /^seg/.test(k) ? +(+x).toFixed(2) : Math.round(x)])), use: {brake: !v.kink && t.brake_m != null, min: true, thr: false, entry: false, gear: false, seg: false}, rule: {hits: 3, of: 5}, source: sl, note: '', active: true};
}
function goalEditor(ci, g0) {
  const gEl = $('guide'), c = C[ci], kink = kpOf(A, ci).kink && kpOf(B, ci).kink;
  let g = JSON.parse(JSON.stringify(g0 || goalFrom(ci, 'best')));
  const fill = goalFrom(ci, 'best'); g.targets = Object.assign({}, fill.targets, Object.fromEntries(Object.entries(g.targets || {}).filter(([, v]) => v != null))); g.use = Object.assign({entry: false, gear: false, seg: false}, g.use);
  const hasPlan = PLAN && (PLAN.corners || []).some(q => q.n === c.n);
  const inp = (id, v, w = 70) => `<input id="${id}" type="number" value="${v == null ? '' : v}" style="width:${w}px;background:#0a0c10;color:#e8eaef;border:1px solid #2a303b;padding:3px 6px;font:inherit">`;
  const chk = (id, on, dis) => `<input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${dis ? 'disabled' : ''}>`;
  const render = () => {
    gEl.innerHTML = `<button class="gx" type="button" aria-label="Close">×</button><div style="grid-column:1/-1"><h4>Goal for ${esc(c.label)} · ${esc(shortCar(M.car))} · ${esc(M.track)}</h4>
      <p class="dim" style="margin:0 0 10px">Pick what counts as a good lap through this corner. The workbook${FEAT.overlay ? ' (and later the in-car overlay)' : ''} counts how often your clean laps hit it.</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px" id="gFill"><span class="dim" style="align-self:center">Fill from:</span>${hasPlan ? '<button class="pill" type="button" data-f="plan">Practice plan</button>' : ''}<button class="pill" type="button" data-f="best" title="your fastest pass through this corner in any session">My best piece</button><button class="pill" type="button" data-f="you">Lap shown as You</button><button class="pill" type="button" data-f="ref" title="${esc(lapName(B))}">Ref lap (${esc(firstName(INFO[B].driver))})</button></div>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 12px;align-items:center">
        <label>${chk('gUb', g.use.brake, kink)} Brake point</label><span>${inp('gBm', g.targets.brake_m, 80)} m from the line, ± ${inp('gBt', g.targets.brake_tol, 50)} m${kink ? ' <span class="dim">(flat-out kink: no braking)</span>' : ''}</span>
        <label>${chk('gUm', g.use.min)} Minimum speed</label><span>${inp('gMv', g.targets.min_kmh)} km/h, at most ${inp('gMt', g.targets.min_tol, 50)} km/h below</span>
        <label>${chk('gUt', g.use.thr)} Full throttle</label><span>by ${inp('gTm', g.targets.full_thr_m, 80)} m, up to ${inp('gTt', g.targets.thr_tol, 50)} m later</span>
        <label class="dim" style="grid-column:1/-1;font-size:14px;margin-top:2px">Optional checks</label>
        <label>${chk('gUe', g.use.entry, kink)} Entry speed</label><span>${inp('gEv', g.targets.entry_kmh)} km/h at the brake point, at most ${inp('gEt', g.targets.entry_tol, 50)} km/h below</span>
        <label>${chk('gUg', g.use.gear)} Gear at apex</label><span>${inp('gGv', g.targets.gear, 50)}</span>
        <label>${chk('gUs', g.use.seg)} Corner time</label><span>at most ${inp('gSv', g.targets.seg_s, 70)} s + ${inp('gSt', g.targets.seg_tol, 55)} s <span class="dim">(brake point to the next corner's brake point)</span></span>
        <label>Success</label><span>hit on ${inp('gRh', g.rule.hits, 50)} of the last ${inp('gRo', g.rule.of, 50)} clean laps</span>
        <label>Note</label><input id="gNote" value="${esc(g.note || '')}" placeholder="e.g. use the 100 m board, dab not stab" style="background:#0a0c10;color:#e8eaef;border:1px solid #2a303b;padding:4px 6px;font:inherit">
      </div>
      <div id="gPrev" style="margin-top:10px"></div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:10px"><button class="btn pri" type="button" id="gSave">Save goal</button><button class="btn" type="button" id="gCancel">Cancel</button><span class="dim" id="gMsg">${esc(g.source || '')}</span></div></div>`;
    preview();
  };
  const read = () => { const n = id => { const v = $(id).value; return v === '' ? null : +v; };
    g.targets = {brake_m: n('gBm'), brake_tol: n('gBt'), min_kmh: n('gMv'), min_tol: n('gMt'), full_thr_m: n('gTm'), thr_tol: n('gTt'),
      entry_kmh: n('gEv'), entry_tol: n('gEt'), gear: n('gGv'), seg_s: n('gSv'), seg_tol: n('gSt')};
    g.use = {brake: $('gUb').checked && !kink, min: $('gUm').checked, thr: $('gUt').checked, entry: $('gUe').checked && !kink, gear: $('gUg').checked, seg: $('gUs').checked}; g.rule = {hits: Math.max(1, n('gRh') || 1), of: Math.max(1, n('gRo') || 1)}; g.note = $('gNote').value; };
  const preview = () => { read(); const r = goalSession(g);
    $('gPrev').innerHTML = !Object.values(g.use).some(Boolean) ? '<div class="hint" style="padding:0">Tick at least one check.</div>'
      : `<div class="mut" style="font-size:14px;margin-bottom:4px">With these numbers, this session's clean laps: <b class="${goalCls(r.pass)}">${r.hits} of the last ${r.last.length}</b> hit</div><table class="tbl"><tbody>${r.ev.map(x => `<tr><td class="l">Lap ${x.lap}</td>${x.r.parts.map(p => `<td class="${p.ok ? 'cg' : 'cwn'}">${p.lbl} ${p.txt}</td>`).join('')}<td>${x.r.hit ? '✓' : '✗'}</td></tr>`).join('')}</tbody></table>`; };
  render();
  gEl.dataset.k = 'goal'; gEl.hidden = false;
  gEl.oninput = () => preview();
  gEl.onclick = e => {
    if (gEl.dataset.k !== 'goal') return;
    e.stopPropagation();
    if (e.target.closest('.gx') || e.target.id === 'gCancel') { gEl.hidden = true; return; }
    const f = e.target.closest('[data-f]'); if (f) { const keep = {id: g.id, rule: g.rule, note: g.note}; g = Object.assign(goalFrom(ci, f.dataset.f), keep); if (!g.id) delete g.id; render(); return; }
    if (e.target.id === 'gSave') { read(); if (!Object.values(g.use).some(Boolean)) { $('gMsg').textContent = 'Tick at least one check.'; return; }
      saveGoal(g).then(ok => { if (ok) gEl.hidden = true; else $('gMsg').textContent = 'Could not save: the Pit Notes window was closed. Start it again from the desktop.'; }); }
  };
}
function api(method, url, body) { return fetch(url, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined}).then(r => r.json()); }
function saveGoal(g) { return api('POST', '/api/goals', g).then(j => { if (!j.ok) return false; GOALS = j.goals || []; goalPanel(); return true; }).catch(() => false); }

// ---------------------------------------------------------------- connection to ibt_coach.py: goals, auto-refresh notice
document.addEventListener('click', e => { if (!e.target.closest || !e.target.closest('#setGoalBtn')) return; e.stopPropagation(); if (!SERVED || !COACH) { goalPanel(); openSheet('corners'); return; } goalEditor(selC, goalAt(selC)); });   // edits this corner's goal if it has one, else a new goal next to the others
if (SERVED) {
  fetch('/api/ping').then(r => r.json()).then(p => {
    PINGED = true; if (!p.coach) { goalPanel(); return; } COACH = true; GVER = p.version; FEAT = p.features || {};   // FEAT: which optional parts this copy has (overlay, planner, ...)
    document.documentElement.classList.toggle('hasplanner', !!FEAT.planner);   // shows the Stint sheet's race planner link (.stplan), which may be built later
    const cs = document.createElement('script'); cs.src = '/coach_ui.js'; document.body.appendChild(cs);   // Coach menu in the header
    Promise.all([api('GET', '/api/goals').then(j => { GOALS = j.goals || []; }).catch(() => {}), api('GET', '/api/live').then(j => { LIVE = j; OVL = j.overlay; }).catch(() => {}), Promise.resolve(loadHist()).catch(() => {})]).then(goalPanel);   // one failing request must not leave the panels on their first render
    const bar = document.createElement('div'); bar.id = 'coachbar'; bar.hidden = true;
    bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:34px;z-index:95;background:#0f1319;border:1px solid #3d9bff;color:#e8eaef;padding:8px 14px;font-size:14px;gap:12px;align-items:center';
    const st = document.createElement('style'); st.textContent = '#coachbar{display:flex}#coachbar[hidden]{display:none}'; document.head.appendChild(st);
    document.body.appendChild(bar);
    const es = window.COACH_ES || (window.COACH_ES = new EventSource('/api/events'));
    es.addEventListener('message', m => { let ev = {}; try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (ev.type === 'building') { bar.hidden = false; bar.innerHTML = '<span>New stint found · analysing…</span>'; }
      if (ev.type === 'rebuilt' && ev.version !== GVER) { bar.hidden = false; bar.innerHTML = `<span>New data analysed at ${esc(ev.at || '')}${(ev.new || []).length ? ' · ' + esc(ev.new.join(', ')) : ''}</span><a class="btn" href="../index.html" style="text-decoration:none">Sessions</a><button class="btn" type="button" onclick="location.reload()">Reload</button>`; }
      if (ev.type === 'goals') api('GET', '/api/goals').then(j => { GOALS = j.goals || []; goalPanel(); });
      if (ev.type === 'overlay') { OVL = ev.overlay; goalPanel(); }
      if (/^live_/.test(ev.type)) { const upd = () => api('GET', '/api/live').then(j => { LIVE = j; OVL = j.overlay || OVL; }).then(() => ev.type === 'live_result' ? loadHist() : null).then(goalPanel);
        clearTimeout(GLT); GLT = setTimeout(upd, ev.type === 'live_result' ? 50 : 300); } });
  }).catch(() => { PINGED = true; goalPanel(); });   // no answer: now the status line may say so
}
