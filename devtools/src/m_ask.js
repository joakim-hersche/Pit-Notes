// ================================================================ Ask Claude: pack the relevant data + a prompt for the Claude app
// Nothing is sent anywhere: the text goes to the clipboard (or a .md file) and you paste / attach it yourself.
const ASK_Q = [
  ['where', 'Where am I losing time to the reference, and what should I change first? Give me one concrete change for my next session.'],
  ['corner', 'Look at the selected corner in detail. What is the reference doing differently, and how do I copy it?'],
  ['consist', 'How consistent am I? Which corners vary most from lap to lap, and how do I make them repeatable?'],
  ['setup', 'Is there anything in the car data (tyres, setup, ABS, lock-ups, shifts) that I should change or look into?'],
  ['session', 'Review my whole session: how did my pace and consistency develop over the laps, which corners improved or got worse, and what should I focus on next session?'],
  ['race', 'Review my race / stint: my pace against the cars around me, how my lap times and consistency developed over the stint (fuel, tyres), where I lost or gained time and positions, and what I should do better next race.']];
const HAS_RACE = !!(typeof RACE !== 'undefined' && RACE && RACE.cars && RACE.cars.length), HAS_STINT = !!(M.stint && M.stint.laps && M.stint.laps.length);
const ASK_PRE = {where: 'Where do I lose time?', corner: 'This corner', consist: 'Consistency', setup: 'Car & setup', session: 'Whole session', race: HAS_RACE ? 'Race review' : 'Stint review'};
let ASK_SCOPE = 'lap';
const r1 = v => v == null || !isFinite(v) ? '' : (Math.round(v * 10) / 10).toString();
const r2 = v => v == null || !isFinite(v) ? '' : v.toFixed(2);
const r3 = v => v == null || !isFinite(v) ? '' : v.toFixed(3);
const mdRow = a => '| ' + a.map(x => String(x == null ? '' : x).replace(/\|/g, '/')).join(' | ') + ' |';
const mdTable = (head, rows) => [mdRow(head), mdRow(head.map(() => '---'))].concat(rows.map(mdRow)).join('\n');

function askTraceCSV(k0, k1, step) {   // downsampled traces of You and Ref between grid indices k0..k1
  const a = S[A], b = S[B], d = DV.delta, every = Math.max(1, Math.round(step / STEP)), out = ['m,dt_s,v_you,v_ref,thr_you,thr_ref,brk_you,brk_ref,steer_you,steer_ref,gear_you,gear_ref,latg_you,longg_you'];
  for (let k = k0; k <= k1; k += every) out.push([Math.round(k * STEP), r3(d[k]), r1(a.v[k]), r1(b.v[k]), r1(a.thr && a.thr[k]), r1(b.thr && b.thr[k]), r1(a.brk && a.brk[k]), r1(b.brk && b.brk[k]), r1(a.str && a.str[k]), r1(b.str && b.str[k]), a.gear ? a.gear[k] : '', b.gear ? b.gear[k] : '', r2(a.latg && a.latg[k]), r2(a.longg && a.longg[k])].join(','));
  return out.join('\n');
}
function lapTyreAvg(i) {   // lap-average surface temperature per wheel: {LF: {I, M, O}, ...} or null
  try { const t = S[i] && S[i].tyre; if (!t) return null; const o = {}; for (const w of WH) { const q = tyreIMO(t, w); if (!q) return null; o[w] = {I: scal(q.I), M: scal(q.M), O: scal(q.O)}; } return o; } catch (e) { return null; }
}
function askSession() {   // every lap of the session: trends, not one lap pair
  const out = [], vl = LAPS.map((l, i) => i).filter(i => LAPS[i].valid), cl = vl.filter(i => isClean(LAPS[i]));
  out.push('## Whole session: lap by lap', 'Columns: fuel used l, top / min speed km/h, ABS % of braking, kerb m, off-track m, incidents, moments (slides / spins), upshifts early / late, track °C.',
    mdTable(['Lap', 'Time', 'Δ best', 'Valid', 'Clean', 'S1..Sn', 'Fuel l', 'Top', 'Min', 'ABS %', 'Kerb m', 'Off m', 'Inc', 'Moments', 'Early/late', 'Track °C'],
      LAPS.map(l => [l.lap, fmt(l.time), BESTV < Infinity ? sgn(l.time - BESTV) : '', l.valid ? 'yes' : 'no', isClean(l) ? 'yes' : 'no', (l.sectors || []).map(r3).join(' / '), r2(l.fuel_used), r1(l.top_speed), r1(l.min_speed), r1(l.abs_pct), r1(l.kerb_m), r1(l.offtrack_m), l.incidents != null ? l.incidents : '', l.moments_count || 0, l.shift_summary ? `${l.shift_summary.up_early || 0}/${l.shift_summary.up_late || 0}` : '', r1(l.track_c)])), '');
  if (cl.length > 1) {   // what is left on the table per corner: typical clean lap vs the best you did this session
    const half = Math.ceil(cl.length / 2), first = cl.slice(0, half), last = cl.slice(half);
    out.push(`## Per corner over the ${cl.length} clean laps`, 'Typical − best = time you leave on a normal lap compared with your own best through that corner. Trend = median of the later clean laps minus the earlier ones (negative = you got faster through the session).',
      mdTable(['Corner', 'Best s (lap)', 'Median s', 'Typical − best s', 'σ s', 'Trend s', 'Apex km/h best / median'], C.map((c, ci) => { const ts = cl.map(i => segTime(i, ci)), bi = cl[ts.indexOf(Math.min(...ts))], av = cl.map(i => S[i].v[kpOf(i, ci).ka]);
        const tr = last.length ? median(last.map(i => segTime(i, ci))) - median(first.map(i => segTime(i, ci))) : null;
        return [c.label, `${r3(Math.min(...ts))} (${LAPS[bi].lap})`, r3(median(ts)), r3(median(ts) - Math.min(...ts)), r3(stdev(ts)), tr == null ? '' : sgn(tr), `${r1(S[bi].v[kpOf(bi, ci).ka])} / ${r1(median(av))}`]; })), '');
  }
  const ty = vl.map(i => [i, lapTyreAvg(i)]).filter(([, t]) => t);
  if (ty.length) out.push('## Tyre surface temperatures per lap (lap average °C, inner / middle / outer)', mdTable(['Lap'].concat(WH), ty.map(([i, t]) => [LAPS[i].lap].concat(WH.map(w => `${r1(t[w].I)} / ${r1(t[w].M)} / ${r1(t[w].O)}`)))), '');
  if ((M.tyre_stints || []).length) out.push('## Tyre readings in the pits after each stint (temps °C inner / middle / outer, pressure, tread left %)', M.tyre_stints.map(st => `- laps ${st.lap_from}–${st.lap_to}: ` + WH.filter(w => st[w]).map(w => `${w} ${r1(scal(st[w].tL))}/${r1(scal(st[w].tM))}/${r1(scal(st[w].tR))} °C, ${r1(scal(st[w].p))} kPa, ${r1(scal(st[w].wear))} %`).join(' · ')).join('\n'), '');
  if ((M.conditions || []).length) out.push('## Conditions per lap', mdTable(['Lap', 'Air °C', 'Track °C', 'Wind m/s', 'Wetness'], M.conditions.map(c => [c.lap, r1(c.air_c), r1(c.track_c), r1(c.wind_ms), c.wetness != null ? c.wetness : ''])), '');
  return out;
}
function askStintRows() {   // fuel-corrected stint laps (same correction as the Stint sheet)
  if (!HAS_STINT || typeof stintCorr !== 'function') return null;
  const {rows, cl, sl, ref, corr} = stintCorr(), fit = typeof stintFit === 'function' ? stintFit() : null;
  return {rows, cl, sl, ref, corr, fit};
}
function askRace() {
  const out = [], st = askStintRows();
  if (HAS_RACE) {
    const R = RACE, cars = R.cars, me = cars.find(c => c.player || (R.player_idx != null && c.idx === R.player_idx)), key = c => String(c.idx), res = R.results || [];
    const lt = c => (R.laps || {})[key(c)] || [], ps = c => (R.pos || {})[key(c)] || [], gp = c => (R.gap_to_leader || {})[key(c)] || [];
    const ok = t => t != null && t > 0, rmy = res.find(r => me && r.idx === me.idx);
    out.push('## Race result', mdTable(['Pos', 'Class pos', 'Driver', 'Car', 'iRating', 'Laps', 'Fastest', 'Median lap', 'Incidents', 'Status'], res.map(r => { const c = cars.find(q => q.idx === r.idx) || {}, ts = lt(c).filter(ok);
      return [r.position, r.class_position != null ? r.class_position + 1 : '', (c.player ? '**' : '') + (c.name || '') + (c.player ? ' (me)**' : ''), c.car || '', c.irating || '', r.laps, fmt(r.fastest_time), fmt(median(ts)), r.incidents != null ? r.incidents : '', r.reason_out && r.reason_out !== 'Running' ? r.reason_out : 'finished']; })), '');
    if (me) {
      const n = Math.max(lt(me).length, ps(me).length);
      out.push('## My race lap by lap', 'Gap ahead / behind = seconds to the car directly in front / behind at the end of that lap. Lap 1 includes the start.',
        mdTable(['Lap', 'Time', 'Position', 'Gap to leader s', 'Gap ahead s', 'Gap behind s'], Array.from({length: n}, (_, k) => [k + 1, fmt(lt(me)[k]), ps(me)[k] != null ? ps(me)[k] : '', r1(gp(me)[k]), r1((R.gap_ahead || [])[k]), r1((R.gap_behind || [])[k])])), '');
      const myPos = rmy ? rmy.position : null, near = res.filter(r => myPos != null && Math.abs(r.position - myPos) <= 2 && r.idx !== me.idx).map(r => cars.find(c => c.idx === r.idx)).filter(Boolean);
      const lead = res.length ? cars.find(c => c.idx === res[0].idx) : null, cmp = [lead].concat(near).filter((c, i, a) => c && c.idx !== me.idx && a.indexOf(c) === i);
      if (cmp.length) out.push('## Lap times of the leader and the cars finishing around me (s)', mdTable(['Lap', 'Me'].concat(cmp.map(c => c.name + (c === lead ? ' (leader)' : ''))), Array.from({length: n}, (_, k) => [k + 1, r3(lt(me)[k])].concat(cmp.map(c => r3(lt(c)[k]))))), '');
    }
  }
  if (st) {
    out.push(`## Stint pace, corrected for fuel (${r3(st.sl)} s per litre, to a reference load of ${r1(st.ref)} l)`,
      mdTable(['Lap', 'Time', 'Fuel at start l', 'Fuel-corrected s', 'Clean'], st.rows.map((r, i) => [r.lap, fmt(r.time), r1(r.fuel_start_l), r3(st.corr[i]), st.cl[i] ? 'yes' : 'no'])),
      st.fit && st.fit.slope != null ? `Trend over ${st.fit.n} consecutive clean laps (${st.fit.x0}–${st.fit.x1}): ${sgn(st.fit.slope)} ± ${r3(st.fit.se)} s per lap${Math.abs(st.fit.slope) > 2 * st.fit.se ? '' : ' (not clearly different from zero)'}.` : `Not enough consecutive clean laps for a reliable trend (needs 6, have ${st.fit ? st.fit.n : 0}).`,
      `Fuel use: ${r2(M.stint.fuel_per_lap_l)} l per lap on average, ${r2(M.stint.fuel_per_lap_max_l)} l max; tank ${r1(M.stint.tank_l)} l.`, '');
  }
  out.push(...askSession());
  return out;
}
function askBuild(q, withTraces) {
  const a = INFO[A], b = INFO[B], L_ = [];
  L_.push('# iRacing telemetry from my analysis tool', '',
    'You are my driving coach. Below is data exported from my own iRacing telemetry tool. Answer my question at the end using this data; be concrete (corner, metres, km/h, pedal %), say which numbers your advice rests on, and say when the data is too thin to be sure.', '',
    '## How to read the data',
    '- Distances are metres from the start/finish line along the lap (2 m grid). Speeds km/h, pedals 0-100 %, steering degrees, g in multiples of gravity (long g < 0 = braking).',
    '- "You" is the lap being analysed, "Ref" the reference lap. Δ / time lost = You minus Ref in seconds: positive = You slower.',
    '- A corner segment runs from its brake point to the next corner\'s brake point, so it includes the straight after it. Segment losses add up to the lap delta. Entry = brake point to apex, exit = apex to full throttle (+60 m), straight = the rest.',
    '- Apex = lowest speed point. "Kink" = no braking zone (flat or lift).',
    '- A virtual / optimal lap is stitched from best segments of several laps, so it is optimistic and can have small speed jumps at the joins.',
    '- Input quality: steering smoothness (lower = calmer), corrections (count), brake release s (peak to off), trail depth % (brake between turn-in and apex), throttle ramp s (first throttle to full), coast s (no pedal). These are clues, not scores.', '');
  if (ASK_SCOPE === 'session') L_.push('**Scope: the whole session.** Look at all laps and how they develop, not only the You / Ref pair below.', '');
  if (ASK_SCOPE === 'race') L_.push(`**Scope: the ${HAS_RACE ? 'race' : 'stint'}.** Look at pace over the laps${HAS_RACE ? ', positions and gaps against the cars around me' : ''}, fuel and tyre trends; the You / Ref pair below is my best lap against the reference, for detail.`, '');
  L_.push('## Session', mdTable(['Track', 'Car', 'Class', 'Session', 'Date', 'Driver', 'Air / track °C', 'Setup'],
    [[`${M.track}${M.track_config ? ' ' + M.track_config : ''} (${Math.round(L)} m)`, M.car, M.car_class || '', M.session_type, M.date, M.driver, `${r1(M.air_c)} / ${r1(M.track_c)}`, (typeof setupName !== 'undefined' && setupName) || '']]), '');
  L_.push('## Comparison', `- You: ${lapName(A)}${a.virtual ? ' · VIRTUAL lap' : a.src === 'norm' ? ' · median of these laps, not one real lap' : ''} · driver ${a.driver} · car ${a.car}`,
    `- Ref: ${lapName(B)}${b.virtual ? ' · VIRTUAL (stitched optimal) lap' : b.src === 'norm' ? ' · median of these laps, not one real lap' : ''} · driver ${b.driver} · car ${b.car}`,
    ...[[A, 'You'], [B, 'Ref']].filter(([i]) => INFO[i].virtual).map(([i, w]) => `- ${w} is built from these laps (corner · driver · lap · segment time):\n` + segSources(i).split('\n').map(t => '  - ' + t).join('\n')),
    `- Lap delta You − Ref: ${sgn(a.time - b.time)} s${a.car !== b.car ? ' · DIFFERENT CARS: brake points, gears and steering are not directly comparable' : ''}`, '');
  L_.push('## Laps of this session', mdTable(['Lap', 'Time', 'Valid', 'Clean (≤105 % of best)', 'Sectors s', 'Notes'],
    LAPS.map(l => [l.lap, fmt(l.time), l.valid ? 'yes' : 'no', isClean(l) ? 'yes' : 'no', (l.sectors || []).map(r3).join(' / '), (l.flags || []).join(', ')])), '');
  const cr = C.map((c, ci) => { const m = DV.cm[ci], qa = iqOf(A, ci) || {}, qb = iqOf(B, ci) || {}, ba = brakeStats(A, ci), bb = brakeStats(B, ci), kink = m.PA.kink;
    return [c.label, Math.round(c.apex_m), r3(m.sloss), r3(m.entry), r3(m.exit), r3(m.straight), kink ? 'kink' : `${Math.round(m.PA.kb * STEP)} / ${Math.round(m.PB.kb * STEP)}`, kink ? '' : `${r1(ba.vb)} / ${r1(bb.vb)}`, kink ? '' : `${r2(ba.decel)} / ${r2(bb.decel)}`,
      `${r1(m.minA)} / ${r1(m.minB)}`, `${m.PA.gear != null ? m.PA.gear : ''} / ${m.PB.gear != null ? m.PB.gear : ''}`, `${r2(m.thrA)} / ${r2(m.thrB)}`, `${r1(m.exA)} / ${r1(m.exB)}`,
      kink ? '' : `${r1(ba.absPct)} / ${r1(bb.absPct)}`, `${r1(qa.trail_depth)} / ${r1(qb.trail_depth)}`, `${r2(qa.brake_release_s)} / ${r2(qb.brake_release_s)}`, `${r2(qa.thr_ramp_s)} / ${r2(qb.thr_ramp_s)}`, `${r2(qa.coast_s)} / ${r2(qb.coast_s)}`, `${qa.corrections != null ? qa.corrections : ''} / ${qb.corrections != null ? qb.corrections : ''}`]; });
  L_.push('## Corners (You / Ref)', mdTable(['Corner', 'Apex m', 'Lost s', 'Entry s', 'Exit s', 'Straight s', 'Brake point m', 'Speed at brake', 'Peak decel g', 'Apex km/h', 'Gear', 'Apex→full thr s', 'Exit +100 m km/h', 'ABS %', 'Trail %', 'Release s', 'Thr ramp s', 'Coast s', 'Corrections'], cr), '');
  if (PLAN && (PLAN.corners || []).length) L_.push(`## ${PLAN.is_hint ? 'Hints' : 'Focus corners'} from the practice plan (typical clean lap vs own best segment${PLAN.is_hint ? '; only ' + (PLAN.sessions_considered || 1) + ' session of data' : ''})`,
    PLAN.corners.map(f => `- ${f.label}: ${r2(f.loss != null ? f.loss : f.mean_loss)} s${f.sigma != null ? ` (lap-to-lap spread ±${r2(f.sigma)} s)` : ''}${f.kink ? ` · flat kink, loss comes from the exit of ${f.from_prev || 'the corner before'}` : ''}`).join('\n'), '');
  const glv = M.goal_live && M.goal_live.records || [];
  if (glv.length) { const g = (M.goal_live.goals || [])[0] || {}, h = glv.filter(r => r.hit).length;
    L_.push(`## My goal during this stint (measured live by the in-car coach): ${g.corner_label || glv[0].corner}`, `Targets: ${goalTargetsTxt(Object.assign({targets: {}, use: {}}, g))}. Rule: ${(g.rule || {}).hits || 3} of the last ${(g.rule || {}).of || 5} laps. Result: ${h}/${glv.length} laps hit.${g.note ? ' My note: ' + g.note : ''}`,
      mdTable(['Lap', 'Hit', 'Checks', 'Corner s', 'Δ best s'], glv.map(r => [r.lap, r.hit ? 'yes' : 'no', (r.parts || []).map(p => `${p.k} ${p.val == null ? '–' : p.k === 'seg' ? (+p.val).toFixed(2) : Math.round(p.val)} ${p.ok ? '✓' : p.ok === false ? '✗' : '…'}`).join(', '), r.seg_s == null ? '' : (+r.seg_s).toFixed(3), r.d_best == null ? '' : sgn(r.d_best)])), ''); }
  const cl = LAPS.map((l, i) => i).filter(i => isClean(LAPS[i])), vl = LAPS.map((l, i) => i).filter(i => LAPS[i].valid);
  if (cl.length > 1) L_.push(`## Lap-to-lap spread over ${cl.length} clean laps of this session (small sample: treat as rough)`,
    'σ % = scatter as a share of the segment time (compare corners with this, not raw seconds). Brake-point scatter only counts laps that braked (n in brackets); values under 4 m are below the resolution of the 2 m grid.',
    mdTable(['Corner', 'Mean s', 'σ s', 'σ %', 'Best s', 'Worst s', 'σ brake pt m (n)', 'σ apex km/h'], C.map((c, ci) => { const ts = cl.map(i => segTime(i, ci)), P = cl.map(i => kpOf(i, ci)), av = cl.map((i, q) => S[i].v[P[q].ka]), br = P.filter(p => !p.kink), sd = stdev(ts), bs = br.length > 1 ? stdev(br.map(p => p.kb * STEP)) : null;
      return [c.label, r3(mean(ts)), r3(sd), r1(sd / mean(ts) * 100), r3(Math.min(...ts)), r3(Math.max(...ts)), br.length > 1 ? `${bs < 2 * STEP ? '< ' + 2 * STEP : r1(bs)} (${br.length})` : (br.length ? '(1)' : 'kink'), r1(stdev(av))]; })), '');
  if (vl.length > 1) {   // per-lap detail, so single laps can be named ("on lap 4 you dropped to 150 km/h at T2")
    const hd = ['Lap', 'Clean'].concat(C.map(c => c.label));
    L_.push('## Per lap, every valid lap of this session', '### Segment time s', mdTable(hd, vl.map(i => [LAPS[i].lap, isClean(LAPS[i]) ? 'yes' : 'slow'].concat(C.map((c, ci) => r3(segTime(i, ci)))))),
      '### Apex (minimum) speed km/h', mdTable(hd, vl.map(i => [LAPS[i].lap, isClean(LAPS[i]) ? 'yes' : 'slow'].concat(C.map((c, ci) => r1(S[i].v[kpOf(i, ci).ka]))))),
      '### Brake point m (– = no braking: flat or lift)', mdTable(hd, vl.map(i => [LAPS[i].lap, isClean(LAPS[i]) ? 'yes' : 'slow'].concat(C.map((c, ci) => { const p = kpOf(i, ci); return p.kink ? '–' : Math.round(p.kb * STEP); })))), '');
  }
  const ev = eventsOf(A); if (ev.length) L_.push('## Wheel events on the You lap', ev.map(e => `- ${Math.round(e.m)} m · ${{spin: 'wheelspin (rear wheels spinning under power)', lock: 'lock-up (wheel stopped under braking)'}[e.type] || e.type} · ${e.w || ''}${e.dur_s != null ? ' · ' + r2(e.dur_s) + ' s' : ''}`).join('\n'), '');
  const mom = (S[A] && S[A].moments) || []; if (mom.length) L_.push('## Moments on the You lap (slides / spins / off-tracks)', mom.map(x => `- ${Math.round(x.m || 0)} m · ${(typeof MOMN !== 'undefined' && MOMN[x.type]) || x.type || ''} · severity ${x.severity || 1}`).join('\n'), '');
  if (ASK_SCOPE === 'corner' && NC) { const [s0, s1] = selK(), k0 = Math.max(0, s0 - Math.round(50 / STEP)), k1 = Math.min(NPT - 1, s1);
    L_.push(`## Selected corner${GRP ? 's' : ''} ${selLabel()}: traces every ${2 * STEP} m from ${Math.round(k0 * STEP)} to ${Math.round(k1 * STEP)} m (dt_s = cumulative You − Ref)`, '```csv', askTraceCSV(k0, k1, 2 * STEP), '```', ''); }
  else if (withTraces) L_.push('## Whole-lap traces every 20 m (dt_s = cumulative You − Ref)', '```csv', askTraceCSV(0, NPT - 1, 20), '```', '');
  if (ASK_SCOPE === 'session') L_.push(...askSession());
  if (ASK_SCOPE === 'race') L_.push(...askRace());
  if (ASK_SCOPE === 'corner' && NC) L_.push(GRP ? `Selected corners, driven as one section: **${selLabel()}**. Over the section I am ${vsRef(grpSum()).replace(/<[^>]+>/g, '')}.` : `Selected corner: **${C[selC].label}**.`, '');
  L_.push('## My question', q || ASK_Q[0][1]);
  return L_.join('\n');
}
function askHTML() {
  return `<button class="gx" type="button" aria-label="Close">×</button><div style="grid-column:1/-1"><h4>Ask Claude about this lap, session or race</h4>
    <p class="dim" style="margin:0 0 10px">Packs the numbers of the current You / Ref pair (corners, laps, plan, spread), or of the whole session or race, and your question into text. Copy it and paste it into the Claude app, or download it: as a single text file (.md), or as a .zip that adds the full data as CSV and matching charts as images. Nothing is sent from here.</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px" id="askScope"><span class="dim" style="align-self:center">Data:</span><button class="pill ${ASK_SCOPE === 'lap' ? 'on' : ''}" type="button" data-s="lap">Whole lap</button><button class="pill ${ASK_SCOPE === 'corner' ? 'on' : ''}" type="button" data-s="corner">Selected corner${GRP ? 's' : ''} ${NC ? '(' + esc(selLabel()) + ', with traces)' : ''}</button><button class="pill ${ASK_SCOPE === 'session' ? 'on' : ''}" type="button" data-s="session" title="Every lap of this session: lap and sector trends, per-corner progress, fuel, tyres, conditions">Whole session</button>${HAS_RACE || HAS_STINT ? `<button class="pill ${ASK_SCOPE === 'race' ? 'on' : ''}" type="button" data-s="race" title="${HAS_RACE ? 'Positions, gaps and pace against the field, plus fuel-corrected stint pace' : 'Fuel-corrected lap times over the stint, tyre and fuel trends'}">${HAS_RACE ? 'Race' : 'Stint'}</button>` : ''}<label class="dim" style="align-self:center;margin-left:8px"><input type="checkbox" id="askTr"> add whole-lap traces (longer)</label></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px" id="askPre">${ASK_Q.filter(([k]) => k !== 'race' || HAS_RACE || HAS_STINT).map(([k, t]) => `<button class="pill" type="button" data-q="${k}" title="${esc(t)}">${ASK_PRE[k]}</button>`).join('')}</div>
    <textarea id="askQ" rows="3" style="width:100%;box-sizing:border-box;background:#0a0c10;color:#e8eaef;border:1px solid #2a303b;padding:8px;font:inherit">${esc(ASK_Q[0][1])}</textarea>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px" class="askbtns"><button class="btn" type="button" id="askCopy">Copy for Claude</button><button class="btn" type="button" id="askDl">Download as text file</button><button class="btn" type="button" id="askZip" title="README.md + CSV data + PNG charts in one ZIP: attach it in the Claude app">Download .zip (data + charts)</button><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener" style="text-decoration:none">Open claude.ai</a><span class="dim" id="askMsg"></span></div><p class="dim" style="margin:8px 0 0">Needs the Claude app or claude.ai.</p></div>`;
}
function askCopy(text) {
  const done = ok => { $('askMsg').textContent = ok ? `Copied (${Math.round(text.length / 1000)}k characters). Paste it into Claude.` : 'Copy blocked by the browser: use Download as text file instead.'; };
  const fallback = () => { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); done(ok); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback); else fallback();
}
$('navAsk').addEventListener('click', e => {
  e.preventDefault(); e.stopPropagation(); const g = $('guide');
  if (!g.hidden && g.dataset.k === 'ask') { g.hidden = true; return; }
  g.dataset.k = 'ask'; g.innerHTML = askHTML(); g.hidden = false;
});
$('guide').addEventListener('click', e => {
  if ($('guide').dataset.k !== 'ask') return;
  const s = e.target.closest('[data-s]'); if (s) { ASK_SCOPE = s.dataset.s; $('askScope').querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === s)); const dq = {session: 'session', race: 'race', corner: 'corner'}[ASK_SCOPE]; if (dq) $('askQ').value = ASK_Q.find(q => q[0] === dq)[1]; }
  const p = e.target.closest('[data-q]'); if (p) { $('askQ').value = ASK_Q.find(q => q[0] === p.dataset.q)[1]; const sc = {corner: 'corner', session: 'session', race: 'race', where: 'lap'}[p.dataset.q]; if (sc && $('askScope').querySelector(`[data-s=${sc}]`)) { ASK_SCOPE = sc; $('askScope').querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x.dataset.s === sc)); } }
  if (e.target.id === 'askCopy') askCopy(askBuild($('askQ').value.trim(), $('askTr').checked));
  if (e.target.id === 'askZip') { $('askMsg').textContent = 'Drawing charts…';
    askZip($('askQ').value.trim()).then(({blob, n}) => { const u = URL.createObjectURL(blob), x = document.createElement('a');
      x.href = u; x.download = `${slugify(M.track)}-${slugify(shortCar(M.car))}-lap${INFO[A].lap || 'x'}-vs-${slugify(lapShort(B))}.zip`; x.addEventListener('click', ev => ev.stopPropagation()); document.body.appendChild(x); x.click(); x.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
      $('askMsg').textContent = `ZIP with ${n} files downloaded (${Math.round(blob.size / 1024)} KB): attach it in the Claude app.`; }, err => { $('askMsg').textContent = 'ZIP failed: ' + err; }); }
  if (e.target.id === 'askDl') { const t = askBuild($('askQ').value.trim(), $('askTr').checked), u = URL.createObjectURL(new Blob([t], {type: 'text/markdown'})), x = document.createElement('a');
    x.href = u; x.download = `${slugify(M.track)}-${slugify(shortCar(M.car))}-lap${INFO[A].lap || 'x'}-vs-${slugify(lapShort(B))}.md`; x.addEventListener('click', ev => ev.stopPropagation()); document.body.appendChild(x); x.click(); x.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); $('askMsg').textContent = 'Downloaded: attach the file in the Claude app.'; }
});

// ---------------------------------------------------------------- Ask Claude · ZIP: summary .md + CSV data + PNG charts
// a minimal ZIP writer (STORE, no compression) so it works offline without a library
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipBlob(files) {   // files: [{name, data: Uint8Array}]
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  const dt = new Date(), dosT = (dt.getHours() << 11) | (dt.getMinutes() << 5) | (dt.getSeconds() >> 1), dosD = ((dt.getFullYear() - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate();
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length, h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dosT, 2], [12, dosD, 2], [14, crc, 4], [18, sz, 4], [22, sz, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dosT, 2], [14, dosD, 2], [16, crc, 4], [20, sz, 4], [24, sz, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + sz;
  }
  const cs = cen.reduce((s, u) => s + u.length, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, cs, 4], [16, off, 4], [20, 0, 2]].forEach(([o, v, n]) => n === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob(parts.concat(cen, [new Uint8Array(e.buffer)]), {type: 'application/zip'});
}
const b64bytes = d => { const s = atob(d.split(',')[1]), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const csvOf = (head, rows) => [head.join(',')].concat(rows.map(r => r.map(v => v == null || (typeof v === 'number' && !isFinite(v)) ? '' : typeof v === 'string' && /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v).join(','))).join('\n');
const rn = (v, d) => v == null || !isFinite(v) ? null : +(+v).toFixed(d);

function askCSVs() {
  const a = S[A], b = S[B], ch = [['v', 1], ['thr', 1], ['brk', 1], ['str', 1], ['gear', 0], ['rpm', 0], ['latg', 3], ['longg', 3], ['abs', 0], ['x', 1], ['y', 1]].filter(([k]) => a[k] || b[k]);
  const trace = csvOf(['m', 'dt_s'].concat(...ch.map(([k]) => [k + '_you', k + '_ref'])), dist.map((m, k) => [Math.round(m), rn(DV.delta[k], 3)].concat(...ch.map(([q, d]) => [rn(a[q] && a[q][k], d), rn(b[q] && b[q][k], d)]))));
  const corners = csvOf(['corner', 'apex_m', 'seg_start_m', 'seg_end_m', 'lost_s', 'entry_s', 'exit_s', 'straight_s', 'kink', 'brake_m_you', 'brake_m_ref', 'v_brake_you', 'v_brake_ref', 'decel_g_you', 'decel_g_ref', 'apex_kmh_you', 'apex_kmh_ref', 'gear_you', 'gear_ref', 'apex_to_full_thr_s_you', 'apex_to_full_thr_s_ref', 'exit100_kmh_you', 'exit100_kmh_ref', 'abs_pct_you', 'abs_pct_ref', 'trail_pct_you', 'trail_pct_ref', 'release_s_you', 'release_s_ref', 'thr_ramp_s_you', 'thr_ramp_s_ref', 'coast_s_you', 'coast_s_ref', 'corrections_you', 'corrections_ref'],
    C.map((c, ci) => { const m = DV.cm[ci], qa = iqOf(A, ci) || {}, qb = iqOf(B, ci) || {}, ba = brakeStats(A, ci), bb = brakeStats(B, ci), kk = m.PA.kink;
      return [c.label, Math.round(c.apex_m), Math.round(c.seg_start_m), Math.round(c.seg_end_m), rn(m.sloss, 3), rn(m.entry, 3), rn(m.exit, 3), rn(m.straight, 3), kk ? 1 : 0, kk ? null : Math.round(m.PA.kb * STEP), m.PB.kink ? null : Math.round(m.PB.kb * STEP), kk ? null : rn(ba.vb, 1), rn(bb.vb, 1), kk ? null : rn(ba.decel, 2), rn(bb.decel, 2), rn(m.minA, 1), rn(m.minB, 1), m.PA.gear, m.PB.gear, rn(m.thrA, 2), rn(m.thrB, 2), rn(m.exA, 1), rn(m.exB, 1), kk ? null : rn(ba.absPct, 1), rn(bb.absPct, 1), rn(qa.trail_depth, 1), rn(qb.trail_depth, 1), rn(qa.brake_release_s, 2), rn(qb.brake_release_s, 2), rn(qa.thr_ramp_s, 2), rn(qb.thr_ramp_s, 2), rn(qa.coast_s, 2), rn(qb.coast_s, 2), qa.corrections, qb.corrections]; }));
  const laps = csvOf(['lap', 'time_s', 'valid', 'clean'].concat(SECS.map((s, i) => 's' + (i + 1) + '_s'), ...C.map(c => [c.label + '_time_s', c.label + '_apex_kmh', c.label + '_brake_m'])),
    LAPS.map((l, i) => [l.lap, rn(l.time, 3), l.valid ? 1 : 0, isClean(l) ? 1 : 0].concat(SECS.map((s, j) => rn((l.sectors || [])[j], 3)), ...C.map((c, ci) => { const p = kpOf(i, ci); return [rn(segTime(i, ci), 3), rn(S[i].v[p.ka], 1), p.kink ? null : Math.round(p.kb * STEP)]; }))));
  return {trace, corners, laps};
}
async function askCharts() {   // light, print-like charts: easier for Claude (and people) to read than the dark UI
  const W = 1600, out = [], ink = '#222', grid = '#e2e2e2', AXL = {type: 'linear', gridcolor: grid, zerolinecolor: '#bbb', linecolor: '#999', tickfont: {size: 12}}, CAT = Object.assign({}, AXL, {type: 'category'});
  const arr = a => Array.from(a || [], v => v == null || !isFinite(v) ? null : +v);   // plain numeric arrays: the series are lazy views, Plotly must not guess categories
  const base = (h, extra) => Object.assign({width: W, height: h, paper_bgcolor: '#fff', plot_bgcolor: '#fff', font: {family: 'Arial, sans-serif', size: 13, color: ink}, margin: {l: 80, r: 30, t: 60, b: 50}, showlegend: true, legend: {orientation: 'h', x: 1, xanchor: 'right', y: 1.0, yanchor: 'bottom'}}, extra);
  const img = async (name, data, layout) => { try { out.push({name, data: b64bytes(await Plotly.toImage({data, layout}, {format: 'png', width: layout.width, height: layout.height}))}); } catch (e) { console.warn('chart failed', name, e); } };
  const stack = (k0, k1, title, every) => {   // Δ, speed, throttle, brake, steering, gear
    const ks = []; for (let k = k0; k <= k1; k += every) ks.push(k);
    const d0 = k0 > 0 ? DV.delta[k0] : 0, xs = ks.map(k => k * STEP), rows = [[k0 > 0 ? 'Δ s since window start' : 'Δ time s (You − Ref)', k => DV.delta[k] - d0, 1], ['Speed km/h', 'v', 2], ['Throttle %', 'thr', 3], ['Brake %', 'brk', 4], ['Steering °', 'str', 5], ['Gear', 'gear', 6]];
    const n = rows.length, gap = .025, hgt = (1 - gap * (n - 1)) / n, data = [], lay = base(1300, {title: {text: title, x: 0.01}});
    rows.forEach(([lbl, key, r], q) => { const top = 1 - q * (hgt + gap), ya = 'yaxis' + (r > 1 ? r : '');
      lay[ya] = Object.assign({domain: [top - hgt, top], title: {text: lbl, font: {size: 12}}}, AXL, key === 'gear' ? {dtick: 1} : {});
      if (typeof key === 'function') data.push({x: xs, y: arr(ks.map(key)), yaxis: 'y' + (r > 1 ? r : ''), mode: 'lines', line: {color: '#d62728', width: 2}, name: 'Δ', showlegend: false, fill: 'tozeroy', fillcolor: 'rgba(214,39,40,.08)'});
      else for (const [i, col, nm] of [[B, '#ff7f0e', 'Ref'], [A, '#1f77b4', 'You']]) if (S[i][key]) data.push({x: xs, y: arr(ks.map(k => S[i][key][k])), yaxis: 'y' + (r > 1 ? r : ''), mode: 'lines', line: {color: col, width: 1.8, shape: key === 'gear' ? 'hv' : 'linear'}, name: nm, showlegend: q === 1}); });
    lay.xaxis = Object.assign({anchor: 'y6', title: {text: 'Distance from start/finish (m)'}, range: [k0 * STEP, k1 * STEP]}, AXL);
    lay.shapes = []; lay.annotations = [];
    C.forEach(c => { if (c.apex_m < k0 * STEP || c.apex_m > k1 * STEP) return; lay.shapes.push({type: 'line', xref: 'x', yref: 'paper', x0: c.apex_m, x1: c.apex_m, y0: 0, y1: 1, line: {color: '#ccc', width: 1, dash: 'dot'}}); lay.annotations.push({xref: 'x', yref: 'paper', x: c.apex_m, y: 1.005, yanchor: 'bottom', text: c.label, showarrow: false, font: {size: 12, color: '#555'}}); });
    return [data, lay];
  };
  const lt = `${lapName(A)} vs ${lapName(B)}`;
  { const [d, l] = stack(0, NPT - 1, `Whole lap · ${lt}`, 1); await img('charts/01_lap_traces.png', d, l); }
  { const ks = C.map((c, ci) => ci), lay = base(560, {title: {text: 'Time lost per corner segment (You − Ref), split into entry / exit / straight', x: 0.01}, barmode: 'relative', xaxis: CAT, yaxis: Object.assign({title: {text: 'seconds (+ = You slower)'}}, AXL)});
    await img('charts/02_corner_losses.png', [['Entry (brake → apex)', 'entry', '#9467bd'], ['Exit (apex → full throttle)', 'exit', '#1f77b4'], ['Straight after', 'straight', '#7f7f7f']].map(([nm, k, col]) => ({type: 'bar', name: nm, x: ks.map(ci => C[ci].label), y: arr(ks.map(ci => DV.cm[ci][k])), marker: {color: col}})), lay); }
  if (NC) { const [s0, s1] = selK(), k0 = Math.max(0, s0 - Math.round(50 / STEP)), k1 = Math.min(NPT - 1, s1); const [d, l] = stack(k0, k1, `Corner ${selLabel()} (${Math.round(k0 * STEP)}–${Math.round(k1 * STEP)} m) · ${lt}`, 1); await img(`charts/03_corner_${selLabel().replace('–', '-')}.png`, d, l); }
  if (S[A].x && S[A].y) { const data = [[B, '#ff7f0e', 'Ref'], [A, '#1f77b4', 'You']].filter(([i]) => S[i].x).map(([i, col, nm]) => ({x: arr(S[i].x), y: arr(S[i].y), mode: 'lines', line: {color: col, width: 2}, name: nm}));
    const sl = DV.delta.map((v, k) => k ? v - DV.delta[k - 1] : 0), loss = dist.map((_, k) => k).filter(k => sl[k] > 0.002);   // where You loses time fastest
    data.push({x: loss.map(k => S[A].x[k]), y: loss.map(k => S[A].y[k]), mode: 'markers', marker: {size: 5, color: '#d62728'}, name: 'You losing time here'});
    const lay = base(1100, {title: {text: 'Track map · You and Ref lines, red = where You lose time fastest', x: 0.01}, xaxis: Object.assign({visible: false}, AXL), yaxis: Object.assign({visible: false, scaleanchor: 'x'}, AXL),
      annotations: C.map(c => { const k = clamp(Math.round(c.apex_m / STEP), 0, NPT - 1); return {x: S[A].x[k], y: S[A].y[k], text: `<b>${c.label}</b>`, showarrow: true, arrowhead: 0, ax: 18, ay: -18, font: {size: 13}}; })});
    await img('charts/04_track_map.png', data, lay); }
  const cl = LAPS.map((l, i) => i).filter(i => isClean(LAPS[i]));
  if (cl.length > 1) { const data = cl.map(i => ({x: arr(dist), y: arr(S[i].v), mode: 'lines', line: {width: i === A ? 2.2 : 1.2, color: i === A ? '#1f77b4' : '#999'}, name: `Lap ${LAPS[i].lap}`, xaxis: 'x', yaxis: 'y'}));
    const cv = C.map((c, ci) => { const ts = cl.map(i => segTime(i, ci)); return stdev(ts) / mean(ts) * 100; });
    data.push({type: 'bar', x: C.map(c => c.label), y: arr(cv), xaxis: 'x2', yaxis: 'y2', marker: {color: cv.map(v => v > 3 ? '#d62728' : v > 2 ? '#ff7f0e' : v > 1 ? '#f2c14e' : '#bbb')}, name: 'σ % of segment time', showlegend: false});
    const lay = base(900, {title: {text: `Consistency · ${cl.length} clean laps (top: speed overlay; bottom: lap-to-lap scatter per corner, % of the corner time)`, x: 0.01},
      xaxis: Object.assign({domain: [0, 1], anchor: 'y', title: {text: 'Distance (m)'}}, AXL), yaxis: Object.assign({domain: [.45, 1], title: {text: 'Speed km/h'}}, AXL),
      xaxis2: Object.assign({}, CAT, {domain: [0, 1], anchor: 'y2'}), yaxis2: Object.assign({domain: [0, .33], title: {text: 'σ % of corner time'}, ticksuffix: ' %'}, AXL)});
    await img('charts/05_consistency.png', data, lay); }
  if (ASK_SCOPE === 'session' || ASK_SCOPE === 'race') {
    const vl = LAPS.filter(l => l.time > 0), st = askStintRows(), data = [{x: vl.map(l => l.lap), y: vl.map(l => l.time), mode: 'lines+markers', name: 'Lap time', line: {color: '#1f77b4', width: 2}, marker: {size: vl.map(l => isClean(l) ? 9 : 7), color: vl.map(l => !l.valid ? '#d62728' : isClean(l) ? '#1f77b4' : '#bbb')}}];
    if (st) data.push({x: st.rows.map(r => r.lap), y: arr(st.corr), mode: 'lines+markers', name: 'Fuel-corrected', line: {color: '#2ca02c', width: 2, dash: 'dot'}, marker: {size: 6}});
    const nS = Math.max(0, ...vl.map(l => (l.sectors || []).length)); for (let j = 0; j < nS; j++) { const sb = Math.min(...vl.filter(l => l.valid).map(l => (l.sectors || [])[j]).filter(v => v > 0)); data.push({x: vl.map(l => l.lap), y: arr(vl.map(l => (l.sectors || [])[j] - sb)), xaxis: 'x2', yaxis: 'y2', mode: 'lines+markers', name: 'S' + (j + 1), line: {width: 1.6}}); }
    const lay = base(900, {title: {text: 'Lap times over the session (blue dots = clean laps, grey = slow, red = invalid) and each sector\'s gap to your best sector', x: 0.01}, xaxis: Object.assign({anchor: 'y', dtick: 1, title: {text: 'Lap'}}, AXL), yaxis: Object.assign({domain: [.48, 1], title: {text: 'Lap time s'}}, AXL),
      xaxis2: Object.assign({anchor: 'y2', dtick: 1, title: {text: 'Lap'}}, AXL), yaxis2: Object.assign({domain: [0, .36], title: {text: 'Sector: s slower than your best'}}, AXL)});
    await img('charts/07_session_laps.png', data, lay);
  }
  if (ASK_SCOPE === 'race' && HAS_RACE) {
    const R = RACE, key = c => String(c.idx), me = R.cars.find(c => c.player || (R.player_idx != null && c.idx === R.player_idx)), res = R.results || [];
    const show = R.cars.filter(c => c === me || res.some(r => r.idx === c.idx && me && res.find(q => q.idx === me.idx) && Math.abs(r.position - res.find(q => q.idx === me.idx).position) <= 2) || (res[0] && res[0].idx === c.idx));
    const data = [], lay = base(1000, {title: {text: 'Race: position per lap (top) and gap to the leader (bottom); me in blue', x: 0.01}, xaxis: Object.assign({anchor: 'y', dtick: 1, title: {text: 'Lap'}}, AXL), yaxis: Object.assign({domain: [.55, 1], autorange: 'reversed', dtick: 1, title: {text: 'Position'}}, AXL),
      xaxis2: Object.assign({anchor: 'y2', dtick: 1, title: {text: 'Lap'}}, AXL), yaxis2: Object.assign({domain: [0, .42], title: {text: 'Gap to leader s'}}, AXL)});
    const pal = ['#ff7f0e', '#2ca02c', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f'];
    show.forEach((c, j) => { const isMe = c === me, col = isMe ? '#1f77b4' : pal[j % pal.length], ps = (R.pos || {})[key(c)] || [], gp = (R.gap_to_leader || {})[key(c)] || [];
      data.push({x: ps.map((_, k) => k + 1), y: arr(ps), mode: 'lines+markers', name: c.name + (isMe ? ' (me)' : ''), line: {color: col, width: isMe ? 3 : 1.5}});
      data.push({x: gp.map((_, k) => k + 1), y: arr(gp), xaxis: 'x2', yaxis: 'y2', mode: 'lines', showlegend: false, line: {color: col, width: isMe ? 3 : 1.5}}); });
    await img('charts/08_race_positions.png', data, lay);
  }
  { const gg = (i, col, nm) => ({x: arr(S[i].latg), y: arr(S[i].longg), mode: 'markers', marker: {size: 3, color: col, opacity: .5}, name: nm});
    const lay = base(900, {width: 900, title: {text: 'Friction circle (g-g) · down = braking, up = accelerating', x: 0.01}, xaxis: Object.assign({title: {text: 'lateral g'}, range: [-3, 3]}, AXL), yaxis: Object.assign({title: {text: 'longitudinal g'}, range: [-3, 3], scaleanchor: 'x'}, AXL)});
    if (S[A].latg && S[A].longg) await img('charts/06_friction_circle.png', [gg(B, '#ff7f0e', 'Ref'), gg(A, '#1f77b4', 'You')], lay); }
  return out;
}
async function askZip(q) {
  const enc = new TextEncoder(), csv = askCSVs(), charts = await askCharts();
  const files = [['data/traces.csv', 'every 2 m along the lap: dt_s (cumulative You − Ref) and You / Ref channels (speed km/h, throttle %, brake %, steering °, gear, rpm, lateral / longitudinal g, ABS active, map x / y in m)'],
    ['data/corners.csv', 'one row per corner, You / Ref: time lost split into entry / exit / straight, brake point, speeds, decel, gear, throttle timing, ABS %, input quality'],
    ['data/laps.csv', 'every lap of this session: time, valid, clean, sectors, and per corner the segment time, apex speed and brake point']];
  if (ASK_SCOPE === 'race' && HAS_RACE) { const R = RACE, key = c => String(c.idx), n = Math.max(0, ...R.cars.map(c => ((R.laps || {})[key(c)] || []).length));
    csv.race = csvOf(['lap'].concat(...R.cars.map(c => [`${c.name} time_s`, `${c.name} pos`, `${c.name} gap_leader_s`])), Array.from({length: n}, (_, k) => [k + 1].concat(...R.cars.map(c => [rn(((R.laps || {})[key(c)] || [])[k], 3), ((R.pos || {})[key(c)] || [])[k], rn(((R.gap_to_leader || {})[key(c)] || [])[k], 2)]))));
    files.push(['data/race.csv', 'every car, every lap: lap time, position, gap to the leader']); }
  const md = askBuild(q, false).replace('## My question', '## Files in this ZIP\n' + files.map(([f, d]) => `- \`${f}\`: ${d}`).join('\n') + '\n' + charts.map(c => `- \`${c.name}\``).join('\n')
    + '\n\nThe charts are images of the same data (blue = You, orange = Ref). Use the CSV files for exact numbers; feel free to compute your own comparisons from them.\n\n## My question');
  const zf = [{name: 'README.md', data: enc.encode(md)},  {name: 'data/traces.csv', data: enc.encode(csv.trace)}, {name: 'data/corners.csv', data: enc.encode(csv.corners)}, {name: 'data/laps.csv', data: enc.encode(csv.laps)}].concat(csv.race ? [{name: 'data/race.csv', data: enc.encode(csv.race)}] : [], charts);
  return {blob: zipBlob(zf), n: zf.length};
}
