
// ================================================================ summary worksheet: the answer first
// Four cards: lap time (vs your PB, potential), where the time is (vs the reference, and the pattern over sessions),
// consistency (is it time to work on pace yet?), and the goal. Each card links to the sheet with the detail.
function sumPB() {   // your best lap with this car here in other sessions (real laps only)
  let pb = -1;
  INFO.forEach((r, i) => { if (r.src === 'ref' && !r.virtual && r.driver === M.driver && r.car === M.car && (pb < 0 || r.time < INFO[pb].time)) pb = i; });
  return pb;
}
function sumScatter() {   // corner with the biggest lap-to-lap scatter over the clean laps (σ as % of its time)
  const cl = LAPS.map((l, i) => i).filter(i => isClean(LAPS[i]));
  if (cl.length < 3 || !NC) return null;
  let top = null;
  C.forEach((c, ci) => {
    const v = cl.map(i => segTime(i, ci)).filter(x => x != null && isFinite(x)); if (v.length < 3) return;
    const sd = stdev(v), cv = sd / mean(v) * 100;
    if (!top || cv > top.cv) top = {ci, sd, cv};
  });
  return top;
}
const sgo = (sheet, label, ci) => `<button class="btn sgo" type="button" data-go="${sheet}"${ci != null && ci >= 0 ? ` data-c="${ci}"` : ''}>${label} →</button>`;
const sdur = s => `${Math.abs(s).toFixed(s >= 10 ? 1 : Math.abs(s) >= 1 ? 2 : 2)} s`;

// ---------------------------------------------------------------- one answer: where a corner loses time and what to change
// Summary (Next step, Where the time is) and Technique (advice list) both read cornerStory / workOn, so every sheet leads
// with the same corner, the same phase of it and the same cause. The phases are the Corners sheet's split of the segment.
const PHASES = [['entry', 'Entry', 'brake point to apex', 'in the entry'], ['exit', 'Exit', 'apex to full throttle', 'in the exit'], ['straight', 'Straight after', 'carried exit speed', 'on the straight after']];
function cornerStory(ci) {   // {ci, loss, split, phase, line, cause: {ev, do}, instr} for one corner against the reference (null without one)
  const m = DV && DV.cm[ci]; if (!m || NOREF) return null;
  const c = C[ci], PA = m.PA, PB = m.PB, a = tqOf(A, ci), b = tqOf(B, ci), r0 = v => Math.round(Math.abs(v)), L = c.label;
  const split = PHASES.map(([k, lbl, sub, where]) => ({k, lbl, sub, where, v: m[k]})), top = split.reduce((p, q) => q.v > p.v ? q : p);
  const phase = m.sloss > 0 && top.v >= 0.02 && top.v / m.sloss >= 0.4 ? top : null;   // under 40 % of the loss or under 0.02 s: not one phase
  // floors: differences below these are lap-to-lap noise, not a cause (2 km/h, 5 m, 0.1 s of pedal timing); causes are inputs, not outcomes
  const bdOk = !m.bdNone && !PA.kink && !PB.kink, bd = m.bd, apexLate = (PA.ka - PB.ka) * STEP, minD = m.minA - m.minB;
  const tdel = m.thrB == null ? null : m.thrA - m.thrB, coastD = a && b && a.coast_s != null && b.coast_s != null ? a.coast_s - b.coast_s : null;
  const fullD = a && b && a.full_m != null && b.full_m != null ? a.full_m - b.full_m : null, gearD = sameCar() && PA.gear != null && PB.gear != null && PA.gear !== PB.gear;
  const late = apexLate >= 8 && {ev: `the apex is ${r0(apexLate)} m later than the reference's`, do: `turn in sooner, about ${r0(apexLate)} m earlier`};
  const byM = fullD != null && fullD >= 5;
  const thr = (byM || (tdel != null && tdel >= 0.1)) && {ev: byM ? `full throttle ${r0(fullD)} m later after the apex` : `full throttle ${tdel.toFixed(2)} s later after the apex`, do: byM ? `pick up full throttle about ${r0(fullD)} m sooner after the apex` : 'pick up the throttle sooner after the apex'};
  const gear = gearD && {ev: `apex in ${ordinal(PA.gear)} (ref ${ordinal(PB.gear)})`, do: `take ${ordinal(PB.gear)} instead of ${ordinal(PA.gear)} at the apex`};
  const cand = {
    entry: [PB.kink && !PA.kink && {ev: 'the reference takes it flat, you lift or brake', do: `stay flat through ${L}, the reference does not lift`},
      bdOk && bd >= 5 && {ev: `you brake ${r0(bd)} m earlier`, do: `brake about ${r0(bd)} m later`},
      coastD != null && coastD >= 0.3 && {ev: `${a.coast_s.toFixed(1)} s of coasting (ref ${b.coast_s.toFixed(1)} s)`, do: "don't coast: brake later or pick up the throttle sooner"},
      late, bdOk && bd <= -5 && minD <= -2 && {ev: `you brake ${r0(bd)} m later but are ${r0(minD)} km/h slower at the apex`, do: `brake about ${r0(bd)} m earlier, the late braking costs apex speed`}],
    exit: [thr, late, gear],
    straight: [thr, gear]};
  let cause = (cand[(phase || top).k] || []).find(Boolean) || null;
  if (!cause) { const tip = tqAdvice(ci)[0]; if (tip) cause = {ev: tip.t.replace(/[.:]$/, ''), do: tip.t.replace(/\.$/, ''), tip}; }   // no phase-specific cause: the best technique tip
  const sp = split.map(p => `${p.lbl.toLowerCase()} ${sdur(p.v)}`).join(' · ');
  const line = (phase ? `<b>${sdur(phase.v)} of the ${sdur(m.sloss)} is lost ${phase.where}</b> (${phase.sub})` : `The loss is spread over the corner (${sp})`) + (cause ? `: ${cause.ev}.` : '; no clear cause in this lap pair, the loss is spread out.');
  return {ci, loss: m.sloss, split, phase, line, cause, instr: cause ? `<b>${esc(L)}</b>${c.name ? ' ' + esc(c.name) : ''}: ${cause.do}.` : null};
}
function consistVerdict() {   // shared by the Consistency panel, the tiles and the Next step
  const cl = LAPS.filter(isClean).map(l => l.time); if (cl.length < 3) return null;
  const spread = Math.max(...cl) - Math.min(...cl); return {n: cl.length, spread, sd: stdev(cl), ok: spread <= 1.0, sc: sumScatter()};
}
function workOn() {   // THE next step, by priority: 1 consistency, 2 an unmet goal, 3 the corner story (a pattern corner when this pair's loss is small)
  const cv = consistVerdict(), mk = (kind, instr, why, go, extra) => ({kind, instr, why, go, extra: extra || ''});
  if (cv && !cv.ok) {
    const sc = cv.sc, c = sc && C[sc.ci], kink = c && DV && DV.cm[sc.ci].PA.kink;
    return mk('consist', sc ? `<b>Repeat ${esc(c.label)}</b>${c.name ? ' ' + esc(c.name) : ''}: same ${kink ? 'line and throttle point' : 'brake point'} every lap. It varies ±${sc.sd.toFixed(2)} s lap to lap.` : 'Repeat the same lines and brake points every lap.',
      `Rule: your clean laps are ${sdur(cv.spread)} apart, so a faster lap is mostly luck. Consistency comes before pace.`, sgo('consist', 'Consistency', sc ? sc.ci : null));
  }
  const gr = goalRows().filter(r => r.n > 0), unmet = gr.filter(r => !r.met).sort((p, q) => (DV && DV.cm[q.ci] ? DV.cm[q.ci].sloss : -9) - (DV && DV.cm[p.ci] ? DV.cm[p.ci].sloss : -9))[0];
  if (unmet) {
    const met = gr.filter(r => r.met).map(r => r.g.corner_label).filter(Boolean), c = C[unmet.ci];
    return mk('goal', `Keep working on <b>${esc(unmet.g.corner_label || '')}</b>${c && c.name ? ' ' + esc(c.name) : ''}: ${esc(goalTargetsTxt(Object.assign({targets: {}, use: {}}, unmet.g)).replace(/ · /g, ', '))}. ${unmet.lh} of the last ${unmet.nLast} lap${unmet.nLast === 1 ? "" : "s"} on target.`,
      'Rule: you have a goal that is not met yet, so it comes before a one-lap difference.', sgo('corners', 'Open ' + esc(unmet.g.corner_label || 'goal') + ' in Corners', unmet.ci),
      met.length ? `${met.map(esc).join(', ')} goal met: tighten it or pick a new corner.` : '');
  }
  const top = NOREF || !NC || !DV ? null : RANK.find(c => DV.cm[c].sloss > 0.02), f = PLAN && (PLAN.corners || []).find(q => C.some(c => c.n === q.n)), fci = f ? C.findIndex(c => c.n === f.n) : -1;
  if (f && fci >= 0 && (top == null || (DV.cm[top].sloss < 0.1 && fci !== top))) {   // a pattern over several sessions beats a small one-lap difference
    const t = f.targets || {};
    return mk('plan', `<b>${esc(C[fci].label)}</b>${C[fci].name ? ' ' + esc(C[fci].name) : ''}: ${f.kink ? 'carry the speed through it flat' : `copy your best piece${t.brake_m != null ? `, brake at ${Math.round(t.brake_m)} m` : ''}${t.apex_kmh != null ? ` and hold ${Math.round(t.apex_kmh)} km/h at the apex` : ''}`}.`,
      `Rule: ${top == null ? 'no corner is clearly slower in this lap pair' : 'the biggest loss in this lap pair is under 0.1 s'}, so the ${PLAN.is_hint ? 'early hint' : 'pattern'} over your last ${PLAN.sessions_considered || 1} session${(PLAN.sessions_considered || 1) > 1 ? 's' : ''} counts (${(f.loss != null ? f.loss : f.mean_loss).toFixed(2)} s on a typical lap vs your best there).`, sgo('corners', 'Open ' + esc(C[fci].label) + ' in Corners', fci));
  }
  if (top == null) return mk('none', NC && DV && !NOREF ? 'No corner is slower than the reference on this lap.' : '', '', '');
  const w = cornerStory(top);
  return mk('corner', w.instr || `<b>${esc(C[top].label)}</b>${C[top].name ? ' ' + esc(C[top].name) : ''}: no clear cause in this lap pair, the loss is spread out.`,
    `Rule: the biggest loss of this lap pair, <b>${sdur(w.loss)}</b> against ${esc(tagOf(B))}${w.phase ? `, ${sdur(w.phase.v)} of it ${w.phase.where}` : ''}.`,
    sgo('corners', 'Open ' + esc(C[top].label) + ' in Corners', top) + sgo('technique', 'Technique', top));
}
function sumTilesHTML() {   // the dash row: four numbers at a glance
  const cl = LAPS.filter(isClean).map(l => l.time), sd = cl.length >= 3 ? stdev(cl) : null, spread = cl.length >= 3 ? Math.max(...cl) - Math.min(...cl) : null;
  const prev = (TREF.sessions || []).filter(s => s.slug !== D.slug && s.driver === M.driver && s.car === M.car && s.best != null).sort((p, q) => p.best - q.best)[0];
  const pbTxt = !prev ? '<span class="cg">first session here</span>' : M.best < prev.best - 0.0005 ? '<span class="cg">personal best</span>' : `${sdur(M.best - prev.best)} off your PB`;
  const g = INFO[A].time - INFO[B].time;
  const gr = typeof goalRows === 'function' ? goalRows() : [], met = gr.filter(r => r.met).length, meas = gr.filter(r => r.n > 0);   // the same rows as the Goals panel below
  const tile = (lab, val, sub, cls = '') => `<div class="stile"><small>${lab}</small><b class="${cls}">${val}</b><span>${sub}</span></div>`;
  return `<div class="stiles">${tile('Best lap', fmt(M.best), pbTxt)}`
    + (NOREF ? tile('Fastest vs typical', OTHERS.length ? '−' + (median(OTHERS.map(i => LAPS[i].time)) - INFO[FASTEST].time).toFixed(3) : '–', OTHERS.length ? `lap ${esc(INFO[FASTEST].lap)} vs your other ${OTHERS.length} clean laps` : 'needs more clean laps', 'cg') : tile('Vs reference', Math.abs(g) < 0.0005 ? '0.000' : sgn(g), `against ${esc(tagOf(B))}`, INFO[B].virtual ? '' : g > 0.0005 ? 'cl' : g < -0.0005 ? 'cg' : ''))
    + tile('Consistency', sd == null ? '–' : '±' + sd.toFixed(2) + ' s', sd == null ? 'needs 3 clean laps' : `${cl.length} clean laps · ${spread <= 1 ? '<span class="cg">consistent</span>' : '<span class="cwn">work on it first</span>'}`)
    + tile('Goals', gr.length ? `${met} / ${gr.length}` : '–', gr.length ? (meas.length ? 'goals met this session' : 'no laps at a goal corner yet') : 'no goal yet', meas.length ? goalCls(met === gr.length) : '') + '</div>';
}
function sumLapHTML() {
  const pb = sumPB(), nClean = LAPS.filter(isClean).length, w = workOn(), inst = w.instr, why = w.why, go = w.go;
  let facts = '';
  if (pb >= 0) {
    const d = M.best - INFO[pb].time;
    facts += d < -0.0005 ? `<p class="sl"><b class="cg">New PB</b>: ${sdur(-d)} faster than your previous best (${fmt(INFO[pb].time)}, ${esc(dShort(INFO[pb].date))}).</p>`
      : `<p class="sl">${sdur(d)} slower than your PB <b>${fmt(INFO[pb].time)}</b> (${esc(dShort(INFO[pb].date))}).</p>`;
  } else {   // no saved lap from another session: either this session holds your PB, or it really is the first one here
    const prev = (TREF.sessions || []).filter(s => s.slug !== D.slug && s.driver === M.driver && s.car === M.car && s.best != null).sort((p, q) => p.best - q.best)[0];
    facts += !prev ? `<p class="sl">First session with the ${esc(shortCar(M.car))} here: this is your PB.</p>`
      : M.best < prev.best - 0.0005 ? `<p class="sl"><b class="cg">This is your PB</b>: ${sdur(prev.best - M.best)} faster than your best in any other session (${fmt(prev.best)}, ${esc(dShort(prev.date))} ${esc(prev.session_type || '')}).</p>`
      : `<p class="sl">${sdur(M.best - prev.best)} slower than your PB <b>${fmt(prev.best)}</b> (${esc(dShort(prev.date))}).</p>`;
  }
  if (M.theoretical_session != null && M.best - M.theoretical_session > 0.01)
    facts += `<p class="sl">Your best corners of this session add up to <b>${fmt(M.theoretical_session)}</b>: <b>${sdur(M.best - M.theoretical_session)}</b> is already in your own laps, just not in one lap yet.</p>`;
  facts += `<p class="sl sdim">${nClean} clean lap${nClean === 1 ? '' : 's'} of ${LAPS.length} (slow, out and invalid laps are left out of averages).</p><div class="sgos">${sgo('driver', 'Laps and traces')}</div>`;
  return `<div class="snbox"><div>${inst ? `<div class="sinst">${inst}</div>` : ''}${w.extra ? `<p class="sl">${w.extra}</p>` : ''}${why ? `<p class="sl sdim">${why}</p>` : ''}${go ? `<div class="sgos">${go}</div>` : ''}</div><div class="sfacts">${facts}</div></div>`;
}
function fvtSummaryHTML() {   // 'All my laps': where your fastest lap is quicker than your typical lap, and what you did differently
  if (OTHERS.length < 2) return '<p class="sl sdim">Needs at least 3 clean laps to compare your fastest lap with the rest.</p>';
  const top = C.map((_, ci) => ci).filter(ci => (fastGain(ci) || 0) > 0.03).sort((p, q) => fastGain(q) - fastGain(p)).slice(0, 3);
  let h = `<p class="sl sdim">Your fastest lap (<span style="color:var(--best)">lap ${esc(INFO[FASTEST].lap)} · ${fmt(INFO[FASTEST].time)}</span>) against your typical clean lap (median of the other ${OTHERS.length}).</p>`;
  if (!top.length) h += '<p class="sl">Your fastest lap is not clearly quicker anywhere: the time is spread over the whole lap.</p>';
  h += top.map(ci => { const d = typeof fvtDiffs === 'function' ? fvtDiffs(ci).slice(0, 2) : [];
    return `<div class="scor" data-c="${ci}"><div><b>${esc(C[ci].label)}</b>${C[ci].name ? ' <span class="sdim">' + esc(C[ci].name) + '</span>' : ''}<span class="cg" style="float:right"><b>${sdur(fastGain(ci))}</b> faster</span></div>
      <div class="sl">${d.length ? 'On the fastest lap: ' + d.map(x => x.t).join('; ') + '.' : 'Same inputs; the time builds up over the whole corner.'}</div>
      <div class="sgos">${sgo('technique', 'Every lap in ' + esc(C[ci].label), ci)}</div></div>`; }).join('');
  return h;
}
function sumWhereHTML() {
  if (!NC || !DV) return '<p class="sl sdim">No corner definitions for this track, so no corner breakdown.</p>';
  const ref = INFO[B], virt = !!ref.virtual;
  if (NOREF) return fvtSummaryHTML();
  let h = `<p class="sl sdim">Compared with <span class="cr">${esc(tagOf(B))} · ${fmt(INFO[B].time)}</span>${INFO[B].virtual ? ' (a virtual lap of best pieces)' : ''}. Change it in the box at the top.</p>`;
  const top = RANK.filter(ci => DV.cm[ci].sloss > 0.02).slice(0, 2);
  if (!top.length) h += `<p class="sl"><b class="cg">Faster than the reference in every corner.</b> ${PICKS.some(q => INFO[q.i].time < INFO[A].time - 0.01) ? 'Pick a faster lap in the orange box at the top to find more time.' : 'This is your best so far.'}</p>`;
  h += top.map((ci, k) => { const m = DV.cm[ci], st = cornerStory(ci);
    return `<div class="scor" data-c="${ci}"><div class="sct"><b>${esc(C[ci].label)}</b>${C[ci].name ? ' <span class="sdim">' + esc(C[ci].name) + '</span>' : ''}<span class="cl sctr"><b>${sdur(m.sloss)}</b> slower</span></div>
      <div class="sphase">${st.split.map(p => `<span><small>${p.lbl}${st.phase === p ? ' · most' : ''}</small><b class="${p.v > 0.0005 ? 'cl' : p.v < -0.0005 ? 'cg' : ''}">${vsRef(p.v, 2)}</b></span>`).join('')}</div>
      <div class="sl">${st.line}</div>
      <div class="sgos">${sgo('corners', 'Open ' + esc(C[ci].label) + ' in Corners', ci)}${k === 0 ? sgo('technique', 'Technique', ci) + sgo('braking', 'Braking', ci) : ''}</div></div>`; }).join('');
  const tot = RANK.reduce((a, ci) => a + Math.max(0, DV.cm[ci].sloss), 0);
  if (top.length && tot > 0) h += `<p class="sl sdim">${top.length === 1 ? 'This corner is' : 'These two corners are'} ${Math.round(top.reduce((a, ci) => a + DV.cm[ci].sloss, 0) / tot * 100)} % of the time you lose to this reference.</p>`;
  if (PLAN && (PLAN.corners || []).length) {
    const ns = PLAN.sessions_considered || 1;
    h += `<p class="sl"><b>${PLAN.is_hint ? 'Early hint' : 'Pattern'}</b> over your last ${ns} session${ns > 1 ? 's' : ''}: ${PLAN.corners.slice(0, 2).map(f => `<b>${esc(f.label)}</b> (${(f.loss != null ? f.loss : f.mean_loss).toFixed(2)} s typical vs your best there)`).join(', ')}.${PLAN.is_hint ? ' Not yet a pattern: more sessions make it reliable.' : ''}</p>`
      + (PLAN_URL ? `<div class="sgos"><a class="btn sgo" href="${PLAN_URL}">Practice plan →</a></div>` : '');
  }
  return h;
}
function sumConsistHTML() {
  const cl = LAPS.filter(isClean).map(l => l.time);
  if (cl.length < 3) return `<p class="sl">Only ${cl.length} clean lap${cl.length === 1 ? '' : 's'}: drive at least 3 to judge consistency.</p>`;
  const spread = Math.max(...cl) - Math.min(...cl), sd = stdev(cl), sc = sumScatter(), ok = spread <= 1.0;
  return `<div class="scrow"><div><small>Clean laps</small><b>${cl.length}</b><span>within ${sdur(spread)}</span></div><div><small>Typical scatter</small><b>±${sd.toFixed(2)} s</b><span>lap to lap</span></div>`
    + `<div class="scv"><small>Verdict</small><b class="${ok ? 'cg' : 'cwn'}">${ok ? 'Consistent enough to work on pace' : 'Work on consistency first'}</b><span>${ok ? 'The time you find will show up.' : 'With laps more than about 1 s apart, a faster lap is mostly luck. Aim for the same lines and brake points every lap.'}</span></div>`
    + (sc ? `<div><small>Biggest scatter</small><b>${esc(C[sc.ci].label)}</b><span>±${sc.sd.toFixed(2)} s (${sc.cv.toFixed(1)} % of its time)</span></div>` : '')
    + `<div class="sgos">${sgo('consist', 'Consistency', sc ? sc.ci : null)}</div></div>`;
}
function sumGoalHTML() {
  const rows = goalRows();
  if (rows.length) return `<div class="sgrid">` + rows.map(r => {
    const g = r.g, lbl = g.corner_label || '', c = C[r.ci], tg = goalTargetsTxt(Object.assign({targets: {}, use: {}}, g)), all = goalAllTxt(r);
    return `<div class="sgoal1"><div class="sdim"><b>${esc(lbl)}</b>${c && c.name ? ' ' + esc(c.name) : ''} · ${esc(tg)}</div>
      ${r.n ? `<div class="sbig ${goalCls(r.met)}">${r.hits} / ${r.n}</div><div class="sdim">laps on target this session${r.mode === 'live' ? ' · measured live while driving' : ''}</div>
      <p class="sl">Last ${r.nLast}: ${r.lh} on target · goal ${r.rule.hits} of ${r.rule.of}: ${r.met ? '<b class="cg">met</b>, time to tighten it or pick the next corner' : '<b class="cwn">not met yet</b>, keep it for the next session'}.</p>`
      : `<div class="sbig dim">–</div><div class="sdim">no clean laps at this corner in this session</div>`}
      ${all ? `<p class="sl sdim sall">${esc(all)}</p>` : ''}
      <div class="sgos">${g.id ? `<button class="btn sgo" type="button" data-gedit="${esc(g.id)}" title="Change the brake point, apex speed or throttle target of this goal">Edit target</button>` : ''}${sgo('corners', 'Lap by lap in Corners', r.ci)}</div></div>`;
  }).join('') + '</div>';
  const sug = PLAN && (PLAN.corners || [])[0];
  return `<p class="sl">No goal for the ${esc(shortCar(M.car))} here yet.</p><p class="sl sdim">A goal is one corner with a brake point, minimum speed or throttle point to hit lap after lap. ${sug ? `The practice plan suggests <b>${esc(sug.label)}</b>.` : ''} Set it in Corners with <b>Set as goal</b> (works while Pit Notes is running: start it from the desktop icon).</p>`
    + `<div class="sgos">${sgo('corners', 'Corners', sug ? C.findIndex(c => c.n === sug.n) : null)}</div>`;
}
defSheet('summary', 'Summary', () =>
  PNL('stiles', 'stiles', 'Session at a glance', {body: '<div id="sumTiles"></div>'}) +
  PNL('slap', 'slap', 'Next step', {body: '<div id="sumLap" class="sbody"></div>'}) +
  PNL('swhere', 'swhere', 'Where the time is', {body: '<div id="sumWhere" class="sbody"></div>'}) +
  PNL('scons', 'scons', 'Consistency', {body: '<div id="sumCons" class="sbody"></div>'}) +
  PNL('sgoal', 'sgoal', 'Goals', {body: '<div id="sumGoal" class="sbody"></div>'}), {
    init() {
      $('sh-summary').addEventListener('click', e => {
        const ge = e.target.closest('[data-gedit]');
        if (ge) { e.stopPropagation(); const g = (typeof goalsNow === 'function' ? goalsNow() : []).find(x => x.id === ge.dataset.gedit); if (!g) return;
          if (!SERVED || !COACH) { openSheet('corners'); selectCorner(goalCi(g)); goalPanel(); return; }   // the editor saves through the coach
          goalEditor(goalCi(g), g); return; }
        const b = e.target.closest('[data-go]'); if (!b) { const c = e.target.closest('.scor[data-c]'); if (c && !e.target.closest('a')) { openSheet('corners'); selectCorner(+c.dataset.c); } return; }
        const ci = b.dataset.c != null ? +b.dataset.c : null; openSheet(b.dataset.go); if (ci != null && ci >= 0) selectCorner(ci);
      });
      this.draw();
    },
    redraw: ['pair', 'open'],
    draw() {
      if (!this.built) return;
      const put = (id, fn) => { try { $(id).innerHTML = fn(); } catch (e) { console.error(id, e); $(id).innerHTML = '<p class="sl sdim">Not available for this session.</p>'; } };
      put('sumTiles', sumTilesHTML); put('sumLap', sumLapHTML); put('sumWhere', sumWhereHTML); put('sumCons', sumConsistHTML); put('sumGoal', sumGoalHTML);
    }
  });
