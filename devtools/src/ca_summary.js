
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

// ---------------------------------------------------------------- one answer: which corner, where it loses time, what to change
// workCorner() decides THE corner. workOn() (Summary Next step), the Goals suggestion, the default corner of "Set as goal", the first card
// of the Technique list and the first corner of the practice plan page all follow it. adviceFor(ci) is the one instruction for a corner
// (same words on Summary, Technique and Corners): the instruction always comes with the two or three numbers it was derived from.
const cLab = ci => { const l = C[ci].label; return C.filter(c => c.label === l).length > 1 ? `${l} (${Math.round(C[ci].apex_m)} m)` : l; };   // two corners can share a turn number: the apex position tells them apart
const cHead = ci => `<b>${esc(cLab(ci))}</b>${C[ci].name ? ' ' + esc(C[ci].name) : ''}`;
function workCorner() {   // pattern over several sessions (the practice plan's first corner) beats one lap pair; the pair is the fallback
  const f = PLAN && (PLAN.corners || []).find(q => q.headline && C.some(c => c.n === q.n)), pat = f ? C.findIndex(c => c.n === f.n) : -1;
  const pr = NOREF || !NC || !DV ? undefined : RANK.find(c => DV.cm[c].sloss > 0.02), pair = pr == null ? -1 : pr;
  let ci = pat >= 0 ? pat : pair; const kinkCi = ci, ad = ci >= 0 && DV ? adviceFor(ci) : null;
  if (ad && ad.cause.prev != null) ci = ad.cause.prev;   // a flat-out kink whose time goes on the straight after it: the thing to work on is the exit of the corner before
  return {ci, kinkCi, src: pat >= 0 ? 'pattern' : pair >= 0 ? 'pair' : 'none', pat, pair, f};
}
function peakBrake(s, P) { let r = 0; for (let k = P.kb; k <= P.ka; k++) if (s.brk[k] > r) r = s.brk[k]; return r; }   // a "brake point" with under 10 % pedal is a lift, not braking
function prevExitCause(kc) {   // the loss is on the straight after the flat-out kink kc: the exit of the corner before it, you vs the reference
  const pci = (kc - 1 + NC) % NC, m = DV.cm[pci], a = tqOf(A, pci), b = tqOf(B, pci), r0 = v => Math.round(Math.abs(v)), pl = cLab(pci);
  const fullD = a && b && a.full_m != null && b.full_m != null ? a.full_m - b.full_m : null, exD = m.exA - m.exB, nums = [], parts = [];
  if (fullD != null) nums.push([`Full throttle after the ${pl} apex`, `${a.full_m} m`, `${b.full_m} m`]);
  nums.push([`Speed 100 m after the ${pl} apex`, `${m.exA.toFixed(0)} km/h`, `${m.exB.toFixed(0)} km/h`]);
  if (fullD != null && fullD >= 5) parts.push(`get on full throttle about ${r0(fullD)} m sooner`);
  if (exD <= -1.5) parts.push(`carry about ${r0(exD)} km/h more out of the corner`);
  return parts.length ? {do: parts.join(' and '), nums, prev: pci, kink: kc} : null;   // numbers that do not show a loss in the exit are no cause
}
const PHASES = [['entry', 'Entry', 'brake point to apex', 'in the entry'], ['exit', 'Exit', 'apex to full throttle', 'in the exit'], ['straight', 'Straight after', 'carried exit speed', 'on the straight after']];
const evLine = (nums, who, cls) => nums.map(([l, a, b]) => `${l}: <span class="cy">you ${a}</span>, <span class="${cls || 'cr'}">${who || 'reference'} ${b}</span>`).join(' · ');
function cornerStory(ci) {   // {ci, loss, split, phase, where, cause: {do, nums | evText}} for one corner against the reference (null without one)
  const m = DV && DV.cm[ci]; if (!m || NOREF) return null;
  const c = C[ci], PA = m.PA, PB = m.PB, a = tqOf(A, ci), b = tqOf(B, ci), r0 = v => Math.round(Math.abs(v)), L = c.label;
  const split = PHASES.map(([k, lbl, sub, where]) => ({k, lbl, sub, where, v: m[k]})), top = split.reduce((p, q) => q.v > p.v ? q : p);
  const phase = m.sloss > 0 && top.v >= 0.02 && top.v / m.sloss >= 0.4 ? top : null;   // under 40 % of the loss or under 0.02 s: not one phase
  // floors: differences below these are lap-to-lap noise, not a cause (2 km/h, 5 m, 0.1 s of pedal timing); causes are inputs, not outcomes
  const youBraked = !PA.kink && peakBrake(S[A], PA) >= 10, refBraked = !PB.kink && (noPedals(B) || peakBrake(S[B], PB) >= 10), youLift = !PA.kink && !youBraked;
  const bdOk = !m.bdNone && youBraked && refBraked, bd = m.bd, apexLate = (PA.ka - PB.ka) * STEP, minD = m.minA - m.minB;
  const tdel = m.thrB == null ? null : m.thrA - m.thrB, coastD = a && b && a.coast_s != null && b.coast_s != null ? a.coast_s - b.coast_s : null;
  const fullD = a && b && a.full_m != null && b.full_m != null ? a.full_m - b.full_m : null, gearD = sameCar() && PA.gear != null && PB.gear != null && PA.gear !== PB.gear;
  const N = (lbl, x, y, u, dp = 0) => [lbl, `${(+x).toFixed(dp)} ${u}`, `${(+y).toFixed(dp)} ${u}`];
  const apexN = () => N('Apex', PA.ka * STEP, PB.ka * STEP, 'm'), brkN = () => N('Brake point', PA.kb * STEP, PB.kb * STEP, 'm'), minN = () => N('Speed at the apex', m.minA, m.minB, 'km/h');
  // braking earlier but still reaching the apex later: the numbers disagree with "turn in sooner", so say what they mean
  const conflict = bdOk && bd >= 5 && apexLate >= 8 && {do: 'brake a little later and carry more speed towards the turn-in: braking earlier did not get you to the apex sooner', nums: [brkN(), apexN()]};
  const late = apexLate >= 8 && {do: `reach the apex about ${r0(apexLate)} m sooner by turning in a little earlier`, nums: bdOk ? [apexN(), brkN()] : [apexN()]};
  const byM = fullD != null && fullD >= 5;
  const thr = (byM || (tdel != null && tdel >= 0.1)) && {do: byM ? `get on full throttle about ${r0(fullD)} m sooner after the apex` : 'get on full throttle sooner after the apex',
    nums: [byM ? N('Full throttle after the apex', a.full_m, b.full_m, 'm') : N('Full throttle after the apex', m.thrA, m.thrB, 's', 2)]};
  const gear = gearD && {do: `take ${ordinal(PB.gear)} instead of ${ordinal(PA.gear)} at the apex`, nums: [['Gear at the apex', ordinal(PA.gear), ordinal(PB.gear)]]};
  // the reference takes it flat: braking (or lifting and losing speed) where it did not is the cause, ahead of any throttle-point difference of a few metres
  const flat = PB.kink && (youBraked ? {do: 'stay flat: the reference does not brake here', nums: [['Brake point', `${Math.round(PA.kb * STEP)} m`, 'none'], minN()], flat: true}
    : youLift && minD <= -2 ? {do: 'stay flat: you lifted, the reference did not', nums: [minN()], flat: true}
    : (PA.kink || youLift) && minD <= -3 ? {do: `carry about ${r0(minD)} km/h more through ${L}`, nums: [minN()], flat: true}
    : prevExitCause(ci)) || null;
  const cand = {
    entry: [flat, conflict,
      bdOk && bd >= 5 && {do: `brake about ${r0(bd)} m later`, nums: [brkN()]},
      coastD != null && coastD >= 0.3 && {do: 'avoid coasting: brake later or get back on the throttle sooner', nums: [N('Coasting (no pedal)', a.coast_s, b.coast_s, 's', 1)]},
      late, bdOk && bd <= -5 && minD <= -2 && {do: `brake about ${r0(bd)} m earlier: the late braking costs speed at the apex`, nums: [brkN(), minN()]}, thr],
    exit: [flat, thr, conflict, late, gear],
    straight: [flat, thr, gear]};
  let cause = (cand[(phase || top).k] || []).find(Boolean) || null;
  if (!cause) {   // no phase-specific cause: the best technique tip, split into the measured part and the action
    const tip = tqAdvice(ci)[0];
    if (tip) { const k = tip.t.indexOf(': '), whole = k < 0 || /^Your history/.test(tip.t); if (!whole) cause = {do: tip.t.slice(k + 2).replace(/\.$/, ''), evText: tip.t.slice(0, k), nums: [], tip}; }   // a tip that is only a statement has no action: no cause
  }
  const sp = split.map(p => `${p.lbl.toLowerCase()} ${sdur(p.v)}`).join(' · ');
  const where = phase ? `<b>${sdur(phase.v)} of the ${sdur(m.sloss)} is lost ${phase.where}</b> (${phase.sub})` : `The loss is spread over the corner (${sp})`;
  return {ci, loss: m.sloss, split, phase, where, cause};
}
const THISLAP = cap => { const t = INFO[A].src === 'norm' ? 'your normal lap' : 'this lap'; return cap ? t[0].toUpperCase() + t.slice(1) : t; };
const ONLAP = () => INFO[A].src === 'norm' ? 'on your normal lap' : 'on this lap only';
function planCause(ci) {   // no cause in the lap pair (or no pair): this lap against your own best piece of the corner (the practice plan's targets)
  const f = PLAN && (PLAN.corners || []).find(q => q.n === C[ci].n); if (!f) return null;
  if (f.kink && !NOREF) return null;   // with a lap pair the numbers decide (cornerStory); only "All my laps" has no pair to read
  if (f.kink) return {do: 'earlier, cleaner throttle', nums: [], evText: 'the time is lost on the straight after the kink', prev: (ci - 1 + NC) % NC, kink: ci, plan: true};
  const t = f.targets || {}, v = lapGoalVals(A, ci), r0 = Math.round, g = planTarget(C[ci].n), apexT = t.apex_kmh != null ? t.apex_kmh : g && g.targets ? g.targets.apex_kmh : null;   // a flat-out kink has no apex target in the plan: the guide's best piece still has its slowest speed
  const bd = !f.kink && !v.kink && t.brake_m != null && v.brake_m != null ? v.brake_m - t.brake_m : null, md = apexT != null ? v.min_kmh - apexT : null, nums = [], parts = [];
  if (bd != null) nums.push(['Brake point', `${r0(v.brake_m)} m`, `${r0(t.brake_m)} m`]);
  if (md != null) nums.push([f.kink ? 'Slowest speed' : 'Speed at the apex', `${r0(v.min_kmh)} km/h`, `${r0(apexT)} km/h`]);
  if (bd != null && bd <= -6) parts.push(`brake about ${r0(-bd)} m later`);
  if (md != null && md <= -2) parts.push(`carry about ${r0(-md)} km/h more through the apex`);
  return {do: parts.length ? parts.join(' and ') : f.kink ? 'carry the speed through it flat, as on your best piece' : 'repeat your best piece of this corner on every lap', nums, plan: true};
}
const planFill = t => String(t).replace(/\{c(\d+)\}/g, (m, n) => { const i = C.findIndex(c => c.n === +n); return i >= 0 ? cLab(i) : m; });   // same {cN} tokens as pages._fill() in Python
const planHeadline = f => planFill(f.headline);
const HLDIR = {brake_late: -1, brake_early: 1, apex: -1, thr: 1, flat: -1, carry: -1, exit_thr: 1, exit_apex: -1};   // same table as bests._HL_DIR: typical minus best must have this sign
window.HL_SUP = new Set();   // plan corners whose headline the self-check suppressed on this page
const hlOk = f => { const d = HLDIR[f.headline_kind]; return d != null && finite(f.typ) && finite(f.best) && (f.typ - f.best) * d > 0; };
function thisLapLine(f, kc) {   // one short line: is THIS lap worse in the same thing as the headline?
  const K = f.headline_kind, s = S[A], P = kpOf(A, kc), r0 = Math.round; let worse = null, txt = '';
  if (K === 'brake_late' || K === 'brake_early') { if (P.kink || peakBrake(s, P) < 10) return THISLAP(1) + ': no real braking here.'; const v = P.kb * STEP, d = v - f.best; worse = K === 'brake_late' ? d <= -5 : d >= 5; txt = `${THISLAP(1)}: brake point ${r0(v)} m.`; }
  else if (K === 'apex' || K === 'flat' || K === 'carry') { const v = s.v[P.ka]; worse = f.best - v >= 1.5; txt = `${THISLAP(1)}: speed at the apex ${r0(v)} km/h.`; }
  else if (K === 'thr') { const v = (P.kt - P.ka) * STEP; worse = v - f.best >= 4; txt = `${THISLAP(1)}: full throttle ${r0(v)} m after the apex.`; }
  else { const pci = C.findIndex(c => c.n === f.prev_n); if (pci < 0) return ''; const Q = kpOf(A, pci);
    if (K === 'exit_thr') { const v = (Q.kt - Q.ka) * STEP; worse = v - f.best >= 3; txt = `${THISLAP(1)}: full throttle ${r0(v)} m after the ${cLab(pci)} apex.`; }
    else { const v = s.v[Q.ka]; worse = f.best - v >= 1.5; txt = `${THISLAP(1)}: speed at the ${cLab(pci)} apex ${r0(v)} km/h.`; } }
  return worse ? txt : THISLAP(1) + ' was already as good as your best piece here; the gap shows on your typical laps.';
}
function planAdvice(ci) {   // the practice plan's headline verbatim (decided in bests.py from your typical laps vs your best piece), its typical-lap evidence, and one line about this lap
  const n = C[ci].n, f = PLAN && (PLAN.corners || []).find(q => q.headline && (q.n === n || (/^exit_/.test(q.headline_kind) && q.prev_n === n)));
  const kc = f ? C.findIndex(c => c.n === f.n) : -1; if (kc < 0) return null;
  if (!hlOk(f)) { window.HL_SUP.add(f.n); return null; }   // self-check: evidence that does not show you worse in what the headline names is never printed
  const prev = /^exit_/.test(f.headline_kind) ? C.findIndex(c => c.n === f.prev_n) : null; if (prev === -1) return null;
  const head = `<b>${esc(planHeadline(f))}</b>`, ev = `${esc(planFill(f.evidence))} ${esc(thisLapLine(f, kc))}`;
  return {ci, kc, st: null, cause: {prev, kink: kc, plan: true, do: ''}, head, do: '', instr: head, ev, why: '', evBlock: `<div class="evd"><small>your typical laps vs your best piece</small>${ev}</div>`};
}
function adviceFor(ci) {   // the one instruction for a corner: the plan's headline for a plan corner, else the lap pair's cause when this lap loses time here
  if (PLAN && (PLAN.notes || []).some(q => q.n === C[ci].n)) return null;   // the plan says this corner's gap is not a driving loss (slipstream): no instruction here
  const pa = planAdvice(ci); if (pa) return pa;
  const m = DV && DV.cm[ci], st = m ? cornerStory(ci) : null;
  if (m && !NOREF && m.sloss < 0.05) {   // the corner after this one is a flat-out kink whose loss is the exit of this corner: one sentence for both
    const nx = (ci + 1) % NC, ns = nx !== ci ? cornerStory(nx) : null;
    if (ns && ns.cause && ns.cause.prev === ci && (DV.cm[nx].sloss > 0.02 || (PLAN && (PLAN.corners || []).some(q => q.n === C[nx].n)))) return packAdvice(ci, ns.cause, 'reference', 'cr', `${THISLAP()} vs ${tagOf(B)}`, st);
  }
  const inPlan = !!(PLAN && (PLAN.corners || []).some(q => q.n === C[ci].n));   // a plan corner keeps its flat / exit advice even when this lap pair loses little there
  let cause = st && st.cause && (m.sloss > 0.02 || (inPlan && (st.cause.flat || st.cause.prev != null))) ? st.cause : null, who = 'reference', cls = 'cr', refTxt = `${THISLAP()} vs ${tagOf(B)}`;
  if (!cause) { const p = inPlan ? planCause(ci) : null; if (p) { cause = p; who = p.prev != null ? 'reference' : 'your best piece'; cls = p.prev != null ? 'cr' : 'cb'; refTxt = p.prev != null ? THISLAP() : THISLAP() + ' vs your best piece of this corner'; } }
  if (!cause) return null;
  return packAdvice(ci, cause, who, cls, refTxt, st);
}
function packAdvice(ci, cause, who, cls, refTxt, st) {
  const ev = cause.nums && cause.nums.length ? evLine(cause.nums, who, cls) : (cause.evText || ''), head = cause.prev != null ? `<b>${esc(cLab(cause.prev))} exit, into the ${esc(cLab(cause.kink))} kink</b>` : cHead(ci);
  return {ci, st, cause, head, do: cause.do, instr: `${head}: ${cause.do}.`, ev, evBlock: ev ? `<div class="evd"><small>${esc(refTxt)}</small>${ev}</div>` : ''};
}
function consistVerdict() {   // shared by the Consistency panel, the tiles and the Next step
  const cl = LAPS.filter(isClean).map(l => l.time); if (cl.length < 3) return null;
  const spread = Math.max(...cl) - Math.min(...cl); return {n: cl.length, spread, sd: stdev(cl), ok: spread <= 1.0, sc: sumScatter()};
}
function workOn() {   // THE next step, by priority: 1 consistency, 2 an unmet goal, 3 the corner workCorner() names
  const cv = consistVerdict(), mk = (kind, ci, instr, why, go, extra, ev, head) => ({kind, ci, instr, why, go, extra: extra || '', ev: ev || '', head: head || (ci >= 0 ? cHead(ci) : '')}), wc = workCorner();
  if (cv && !cv.ok) {
    const sc = cv.sc, kink = sc && DV && DV.cm[sc.ci].PA.kink;
    return mk('consist', sc ? sc.ci : wc.ci, sc ? `${cHead(sc.ci).replace('<b>', '<b>Repeat ')}: same ${kink ? 'line and throttle point' : 'brake point'} every lap. It varies ±${sc.sd.toFixed(2)} s lap to lap.` : 'Repeat the same lines and brake points every lap.',
      `Why this comes first: your clean laps are ${sdur(cv.spread)} apart, so a faster lap is mostly luck. Consistency comes before pace.`, sgo('consist', 'Consistency', sc ? sc.ci : null),
      wc.ci >= 0 ? `After that, work on ${cHead(wc.ci)}: it is the corner that keeps costing you the most time.` : '');
  }
  const gr = goalRows().filter(r => r.n > 0), unmet = gr.filter(r => !r.met).sort((p, q) => (DV && DV.cm[q.ci] ? DV.cm[q.ci].sloss : -9) - (DV && DV.cm[p.ci] ? DV.cm[p.ci].sloss : -9))[0];
  if (unmet) {
    const met = gr.filter(r => r.met).map(r => r.g.corner_label).filter(Boolean), c = C[unmet.ci];
    return mk('goal', unmet.ci, `Keep working on <b>${esc(unmet.g.corner_label || '')}</b>${c && c.name ? ' ' + esc(c.name) : ''}: ${esc(goalTargetsTxt(Object.assign({targets: {}, use: {}}, unmet.g)).replace(/ · /g, ', '))}. ${unmet.lh} of the last ${unmet.nLast} lap${unmet.nLast === 1 ? "" : "s"} on target.`,
      'Why this one: you have a goal that is not met yet, so it comes before a one-lap difference.', sgo('corners', 'Open ' + esc(unmet.g.corner_label || 'goal') + ' in Corners', unmet.ci),
      met.length ? `${met.map(esc).join(', ')} goal met: tighten it or pick a new corner.` : '');
  }
  if (wc.ci < 0) return mk('none', -1, NC && DV && !NOREF ? `No corner is slower than the reference on ${THISLAP()}.` : '', '', '');
  const ci = wc.ci, kc = wc.kinkCi, ad = adviceFor(ci), ns = PLAN ? PLAN.sessions_considered || 1 : 1, f = wc.f, loss = f ? (f.loss != null ? f.loss : f.mean_loss) : 0;
  let why;
  const cell = (lab, val, sub, first) => `<div><small>${esc(lab)}${first ? ' · next step' : ''}</small><b>${val}</b><span>${sub}</span></div>`;
  const cmpRows = [wc.src === 'pattern' ? cell(cLab(kc), `${loss.toFixed(2)} s`, `on a typical lap, last ${ns} session${ns > 1 ? 's' : ''}${PLAN.is_hint ? ' (early hint)' : ''}`, true) : cell(cLab(kc), sdur(DV.cm[kc].sloss), ONLAP(), true)];
  if (wc.pair >= 0 && wc.pair !== kc) cmpRows.push(cell(cLab(wc.pair), sdur(DV.cm[wc.pair].sloss), ONLAP(), false));
  why = `<div class="swc"><small>Why this corner</small><div class="swcr">${cmpRows.join('')}</div></div>` + (kc !== ci ? `<p class="sl">${esc(cLab(kc))} is a flat-out kink: the time is lost on the straight after it, which is the exit of ${esc(cLab(ci))}.</p>` : '') + (ad && ad.why ? `<p class="sl sdim">${esc(ad.why)}</p>` : '');
  const setg = `<button class="btn sgo" type="button" data-setgoal="${ci}">Set as goal</button>`;
  return mk(wc.src === 'pattern' ? 'plan' : 'corner', ci, ad ? ad.instr : `${cHead(ci)}: no clear cause, the loss is spread out.`, why,
    sgo('corners', 'Open ' + esc(cLab(ci)) + ' in Corners', ci) + setg + `<span class="dx">${sgo('technique', 'Technique', ci)}</span>`, '', ad ? ad.evBlock : '', ad ? ad.head : '');
}
const teamBestBy = () => {   // who drove that lap: known when the teammate's stint is here too
  const s = SESS.find(q => q.car === M.car && q.driver !== M.driver && /race/i.test(q.session_type) && (q.laps || []).some(l => l.lap === M.team.lap && Math.abs(l.time - M.team.best) < 0.005));
  return s ? ` by ${esc(s.driver)}` : '';
};
// team races: iRacing shows the car's fastest lap, whoever drove it; the teammate's laps are not in this recording
const teamBestTxt = () => !M.team || !M.team.best || LAPS.some(l => l.lap === M.team.lap && Math.abs(l.time - M.team.best) < 0.05) ? ''
  : `Car's fastest so far: ${fmt(M.team.best)}${teamBestBy()} (lap ${M.team.lap}, not in this stint)`;
const bestLapTitle = () => D.me && M.driver && !isMe(M.driver) ? `Best lap · ${esc(firstName(M.driver))}` : 'Your best lap';
function sumTilesHTML() {   // the dash row: four numbers at a glance
  const cl = LAPS.filter(isClean).map(l => l.time), sd = cl.length >= 3 ? stdev(cl) : null, spread = cl.length >= 3 ? Math.max(...cl) - Math.min(...cl) : null;
  const prev = (TREF.sessions || []).filter(s => s.slug !== D.slug && s.driver === M.driver && s.car === M.car && s.best != null).sort((p, q) => p.best - q.best)[0];
  const pbTxt = !prev ? '<span class="cg">first session here</span>' : M.best < prev.best - 0.0005 ? '<span class="cg">personal best</span>' : `${sdur(M.best - prev.best)} off your PB`;
  const g = INFO[A].time - INFO[B].time;
  const gr = typeof goalRows === 'function' ? goalRows() : [], met = gr.filter(r => r.met).length, meas = gr.filter(r => r.n > 0);   // the same rows as the Goals panel below
  const tile = (lab, val, sub, cls = '') => `<div class="stile"><small>${lab}</small><b class="${cls}">${val}</b><span>${sub}</span></div>`;
  return `<div class="stiles">${tile(M.team ? bestLapTitle() : 'Best lap', fmt(M.best), pbTxt + (teamBestTxt() ? '<br>' + teamBestTxt() : ''))}`
    + (NOREF ? tile('Fastest vs typical', OTHERS.length ? '−' + (median(OTHERS.map(i => LAPS[i].time)) - INFO[FASTEST].time).toFixed(3) + ' s' : '–', OTHERS.length ? `faster: lap ${esc(INFO[FASTEST].lap)} vs your other ${OTHERS.length} clean laps` : 'needs more clean laps', 'cg') : tile('Vs reference', Math.abs(g) < 0.0005 ? '0.000 s' : sgn(g) + ' s', `${Math.abs(g) < 0.0005 ? 'same as' : g > 0 ? 'slower than' : 'faster than'} ${esc(tagOf(B))}`, INFO[B].virtual ? '' : g > 0.0005 ? 'cl' : g < -0.0005 ? 'cg' : ''))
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
    facts += `<p class="sl dx">Your best corners of this session add up to <b>${fmt(M.theoretical_session)}</b>: <b>${sdur(M.best - M.theoretical_session)}</b> is already in your own laps, just not in one lap yet.</p>`;
  facts += `<p class="sl sdim">${nClean} clean lap${nClean === 1 ? '' : 's'} of ${LAPS.length} (slow, out and invalid laps are left out of averages).</p><div class="sgos">${sgo('driver', 'Laps and traces')}</div>`;
  return `<div class="snbox"><div>${inst ? `<div class="sinst">${inst}</div>` : ''}${w.ev}${why ? `<div class="swhy">${why}</div>` : ''}${w.extra ? `<p class="sl">${w.extra}</p>` : ''}${go ? `<div class="sgos">${go}</div>` : ''}</div><div class="sfacts dx">${facts}</div></div>`;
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
  let h = `<p class="sl sdim">${THISLAP(1)} compared with <span class="cr">${esc(tagOf(B))} · ${fmt(INFO[B].time)}</span>${INFO[B].virtual ? ' (a made-up lap of your best pieces)' : ''}. Change it in the box at the top.</p>${fuelNote() ? `<p class="sl">${fuelNote()}</p>` : ''}`;
  const top = RANK.filter(ci => DV.cm[ci].sloss > 0.02).slice(0, 2), wcn = workCorner();
  [wcn.kinkCi, wcn.ci].forEach(c => { if (c >= 0 && !top.includes(c) && top.length < 3) top.push(c); });   // the Next-step corner is always in this list, so the two panels visibly connect
  if (!top.length) h += `<p class="sl"><b class="cg">Faster than the reference in every corner.</b> ${PICKS.some(q => INFO[q.i].time < INFO[A].time - 0.01) ? 'Pick a faster lap in the orange box at the top to find more time.' : 'This is your best so far.'}</p>`;
  h += top.map((ci, k) => { const m = DV.cm[ci], st = cornerStory(ci), ad = adviceFor(ci);
    return `<div class="scor" data-c="${ci}"><div class="sct"><b>${esc(cLab(ci))}</b>${C[ci].name ? ' <span class="sdim">' + esc(C[ci].name) + '</span>' : ''}${ci === wcn.kinkCi || ci === wcn.ci ? '<span class="nxt">next step</span>' : ''}<span class="${m.sloss > 0.0005 ? 'cl' : 'cg'} sctr"><b>${sdur(m.sloss)}</b> ${m.sloss > 0.0005 ? 'slower' : 'faster'}</span></div>
      <div class="sphase">${st.split.map(p => `<span><small>${p.lbl}${st.phase === p ? ' · most' : ''}</small><b class="${p.v > 0.0005 ? 'cl' : p.v < -0.0005 ? 'cg' : ''}">${vsRef(p.v, 2)}</b></span>`).join('')}</div>
      <div class="sl">${st.where}.</div>
      ${ad ? `<div class="dx"><div class="sl"><b>Change:</b> ${ad.do}.</div>${ad.evBlock}</div>` : ''}
      <div class="sgos">${sgo('corners', 'Open ' + esc(cLab(ci)) + ' in Corners', ci)}${k === 0 ? sgo('technique', 'Technique', ci) + sgo('braking', 'Braking', ci) : ''}</div></div>`; }).join('');
  const tot = RANK.reduce((a, ci) => a + Math.max(0, DV.cm[ci].sloss), 0);
  if (top.length && tot > 0) h += `<p class="sl sdim dx">${top.length === 1 ? 'This corner is' : 'These two corners are'} ${Math.round(top.reduce((a, ci) => a + DV.cm[ci].sloss, 0) / tot * 100)} % of the time you lose to this reference.</p>`;
  if (PLAN && (PLAN.corners || []).length) {
    const ns = PLAN.sessions_considered || 1;
    h += `<p class="sl dx"><b>${PLAN.is_hint ? 'Early hint' : 'Pattern'}</b> over your last ${ns} session${ns > 1 ? 's' : ''}: ${PLAN.corners.slice(0, 2).map(f => { const ci = C.findIndex(c => c.n === f.n); return `<b>${esc(ci >= 0 ? cLab(ci) : f.label)}</b> (${(f.loss != null ? f.loss : f.mean_loss).toFixed(2)} s on a typical lap vs your best piece)`; }).join(', ')}.${PLAN.is_hint ? ' Not yet a pattern: more sessions make it reliable.' : ''}</p>`
      + (PLAN_URL ? `<div class="sgos dx"><a class="btn sgo" href="${PLAN_URL}">Practice plan →</a></div>` : '');
  }
  return h;
}
function sumConsistHTML() {
  const cl = LAPS.filter(isClean).map(l => l.time);
  if (cl.length < 3) return `<p class="sl">Only ${cl.length} clean lap${cl.length === 1 ? '' : 's'}: drive at least 3 to judge consistency.</p>`;
  const spread = Math.max(...cl) - Math.min(...cl), sd = stdev(cl), sc = sumScatter(), ok = spread <= 1.0;
  return `<div class="scrow"><div><small>Clean laps</small><b>${cl.length}</b><span>within ${sdur(spread)}</span></div><div><small>Lap-to-lap spread</small><b>±${sd.toFixed(2)} s</b><span>lap to lap</span></div>`
    + `<div class="scv"><small>Verdict</small><b class="${ok ? 'cg' : 'cwn'}">${ok ? 'Consistent enough to work on pace' : 'Work on consistency first'}</b><span>${ok ? 'The time you find will show up.' : 'With laps more than about 1 s apart, a faster lap is mostly luck. Aim for the same lines and brake points every lap.'}</span></div>`
    + (sc ? `<div><small>Varies the most</small><b>${esc(C[sc.ci].label)}</b><span>±${sc.sd.toFixed(2)} s (${sc.cv.toFixed(1)} % of its time)</span></div>` : '')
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
      ${all ? `<p class="sl sdim sall dx">${esc(all)}</p>` : ''}
      <div class="sgos">${g.id ? `<button class="btn sgo" type="button" data-gedit="${esc(g.id)}" title="Change the brake point, apex speed or throttle target of this goal">Edit target</button>` : ''}${sgo('corners', 'Lap by lap in Corners', r.ci)}</div></div>`;
  }).join('') + '</div>';
  const w = workOn(), ci = w.ci, why = ci < 0 ? '' : w.kind === 'plan' ? 'it is the corner that keeps costing you time over your recent sessions' : w.kind === 'consist' ? 'it varies the most from lap to lap' : 'it is the biggest loss on ' + THISLAP();
  return `<p class="sl">No goal for the ${esc(shortCar(M.car))} here yet.</p><p class="sl sdim">A goal is one corner with a brake point, minimum speed or throttle point to hit lap after lap.</p>`
    + (ci >= 0 ? `<p class="sl"><b>Suggested corner:</b> ${w.head}, the same corner as the Next step: ${why}. Open it in Corners and press <b>Set as goal</b>.</p>` : '')
    + `<div class="sgos">${sgo('corners', ci >= 0 ? 'Set a goal for ' + esc(cLab(ci)) : 'Corners', ci >= 0 ? ci : null)}</div>` + statusHTML();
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
        const sg = e.target.closest('[data-setgoal]');
        if (sg) { e.stopPropagation(); openSheet('corners'); selectCorner(+sg.dataset.setgoal); setTimeout(() => { const b = $('setGoalBtn'); if (b) b.click(); }, 60); return; }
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
