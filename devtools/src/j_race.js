// ================================================================ race worksheet (only when meta.race exists)
// meta.race = {cars:[{idx,name,car,class,number,irating,player}], laps/pos/gap_to_leader:{"<idx>":[per lap, lap 1 first, null = unknown]},
//              player_idx, gap_ahead[], gap_behind[] (per lap), results:[{position,class_position,idx,laps,fastest_time,last_time,incidents,reason_out}]}
const RACE = M.race || null;
if (RACE && RACE.cars && RACE.cars.length) {
  const cars = RACE.cars, isMe = c => !!(c.player || (RACE.player_idx != null && c.idx === RACE.player_idx));
  const keyOf = c => String(c.idx), arr = o => c => (o || {})[keyOf(c)] || [], lapsOf = arr(RACE.laps), posOf = arr(RACE.pos), gapOf = arr(RACE.gap_to_leader);
  const me = cars.find(isMe), nLaps = Math.max(...cars.map(c => Math.max(lapsOf(c).length, posOf(c).length)), 0);
  const valid = t => t != null && t > 0;
  const allT = cars.flatMap(c => lapsOf(c).filter(valid)), overall = Math.min(...allT);
  const nm = c => `${c.number != null && c.number !== '' ? '#' + c.number + ' ' : ''}${c.name}`, byIdx = {}; cars.forEach(c => { byIdx[c.idx] = c; });
  const lineCols = ['#7d8696', '#6b7a90', '#8a8fa0', '#6f8077', '#8b7f72'];
  defSheet('race', 'Race', () =>
    PNL('rpos', 'rpos', 'Position per lap · all cars', {pl: `<span style="color:var(--you)">━ ${esc(me ? me.name : 'you')}</span>`, body: CHW('rposg')}) +
    PNL('rgap', 'rgap', 'Gap to leader · gap to the cars around you', {pl: '<span>top: gap to leader (s)</span><span>bottom: ahead (+) / behind (−)</span>', body: CHW('rgapg')}) +
    PNL('rlap', 'rlap', 'Lap times · all drivers <span style="color:var(--mut);text-transform:none;letter-spacing:0;font-weight:500">&nbsp;<span class="cb">overall best</span> · <span class="cg">personal best</span></span>', {body: '<div id="rlapb" style="padding:0 14px 8px"></div>'}) +
    PNL('rres', 'rres', 'Final results', {body: '<div id="rresb" style="padding:0 14px 8px"></div>'}),
    {
      init() { this.draw(); }, onOpen() { this.draw(); },
      draw() {
        const sorted = cars.slice().sort((p, q) => { const pp = posOf(p).filter(v => v != null), qq = posOf(q).filter(v => v != null); return (pp[pp.length - 1] || 99) - (qq[qq.length - 1] || 99); });
        let h = '<table class="tbl"><thead><tr><th class="l">Driver</th><th class="l">Car</th>' + Array.from({length: nLaps}, (_, i) => `<th>L${i + 1}</th>`).join('') + '<th>Best</th></tr></thead><tbody>';
        for (const c of sorted) { const ts = lapsOf(c), pb = Math.min(...ts.filter(valid));
          h += `<tr class="${isMe(c) ? 'sel' : ''}"><td class="l"><b>${esc(nm(c))}</b></td><td class="l mut">${esc(c.car || '')}</td>` + Array.from({length: nLaps}, (_, i) => { const t = ts[i]; return `<td class="${valid(t) && Math.abs(t - overall) < 1e-6 ? 'cb' : valid(t) && Math.abs(t - pb) < 1e-6 ? 'cg' : ''}">${valid(t) ? fmt(t) : '–'}</td>`; }).join('') + `<td class="${Math.abs(pb - overall) < 1e-6 ? 'cb' : 'cg'}">${isFinite(pb) ? fmt(pb) : '–'}</td></tr>`; }
        $('rlapb').innerHTML = h + '</tbody></table>';
        const res = RACE.results || [];
        if (!res.length) { $('rresb').innerHTML = '<div class="hint">No final classification in this file.</div>'; return; }
        const lead = Math.max(...res.map(r => r.laps || 0)) || null;   // winner's lap count: cars with fewer laps are lapped
        $('rresb').innerHTML = '<table class="tbl"><thead><tr><th>Pos</th><th>Class</th><th class="l">Driver</th><th class="l">Car</th><th>Laps</th><th>Fastest</th><th>Last</th><th>Incidents</th><th class="l">Status</th></tr></thead><tbody>' + res.map(r => { const c = byIdx[r.idx], mine = c && isMe(c);
          return `<tr class="${mine ? 'sel' : ''}"><td>${r.position != null ? r.position : '–'}</td><td>${r.class_position != null ? r.class_position + 1 : '–'}</td><td class="l"><b>${esc(c ? nm(c) : 'Car ' + r.idx)}</b></td><td class="l mut">${esc(c ? c.car : '')}</td><td>${r.laps != null ? r.laps : '–'}${lead != null && r.laps != null && r.laps < lead ? ` <span class="cl" title="Lapped: ${lead - r.laps} lap${lead - r.laps === 1 ? '' : 's'} behind the winner">−${lead - r.laps}</span>` : ''}</td><td>${valid(r.fastest_time) ? fmt(r.fastest_time) : '–'}</td><td>${valid(r.last_time) ? fmt(r.last_time) : '–'}</td><td>${r.incidents != null ? r.incidents : '–'}</td><td class="l mut">${esc(r.reason_out === 'Running' ? 'Finished' : (r.reason_out || ''))}</td></tr>`; }).join('') + '</tbody></table>';
      }
    });
  reg('rposg', 'race', gd => {
    const tr = [], ann = []; const hi = cars.length;
    for (const c of cars) { const p = posOf(c), x = p.map((_, k) => k + 1), mine = isMe(c); tr.push({x, y: p, mode: 'lines+markers', name: c.name, connectgaps: false, line: {color: mine ? CA : lineCols[c.idx % 5], width: mine ? 3 : 1.2}, marker: {size: mine ? 6 : 3}, opacity: mine ? 1 : .75, hovertemplate: `${esc(nm(c))}: P%{y}<extra>lap %{x}</extra>`});
      const lastK = p.map((v, k) => v != null ? k : -1).filter(k => k >= 0).pop(); if (lastK != null) ann.push({x: lastK + 1, y: p[lastK], xanchor: 'left', xshift: 6, text: esc(c.number != null && c.number !== '' ? '#' + c.number : c.name.split(' ').slice(-1)[0]), showarrow: false, font: {size: 10, color: mine ? CA : MUT}}); }
    if (me) tr.push(tr.splice(cars.indexOf(me), 1)[0]);
    P('rposg', tr, Object.assign({}, BASEL, {margin: {l: 46, r: 90, t: 12, b: 40}, hovermode: 'closest', dragmode: false, annotations: ann, xaxis: Object.assign({}, AX, {title: ttl('Lap', 4), dtick: 1, fixedrange: true}), yaxis: Object.assign({}, AX, {title: ttl('Position'), dtick: 1, range: [hi + .5, .5], fixedrange: true})}), CFGS);
  });
  reg('rgapg', 'race', gd => {
    const tr = [], lay = Object.assign({}, BASEL, {margin: {l: 56, r: 16, t: 12, b: 40}, hovermode: 'x', dragmode: false});
    lay.yaxis = Object.assign({domain: [.42, 1], title: ttl('To leader s'), fixedrange: true}, AX); lay.yaxis2 = Object.assign({domain: [0, .36], title: ttl('Ahead / behind s'), fixedrange: true, zeroline: true, zerolinecolor: '#3a414d'}, AX);
    lay.xaxis = Object.assign({}, AX, {anchor: 'y2', title: ttl('Lap', 4), dtick: 1, fixedrange: true});
    for (const c of cars) { const g = gapOf(c), mine = isMe(c); tr.push({x: g.map((_, k) => k + 1), y: g, mode: 'lines', connectgaps: false, line: {color: mine ? CA : lineCols[c.idx % 5], width: mine ? 3 : 1}, opacity: mine ? 1 : .6, hovertemplate: `${esc(c.name)} %{y:.1f} s<extra></extra>`}); }
    const ah = RACE.gap_ahead, bh = RACE.gap_behind;
    if (ah) tr.push({x: ah.map((_, k) => k + 1), y: ah, yaxis: 'y2', mode: 'lines+markers', name: 'ahead', connectgaps: false, line: {color: WARN, width: 2}, marker: {size: 4}, fill: 'tozeroy', fillcolor: 'rgba(245,208,32,.12)', hovertemplate: 'ahead %{y:.2f} s<extra></extra>'});
    if (bh) tr.push({x: bh.map((_, k) => k + 1), y: bh.map(v => v == null ? null : -v), yaxis: 'y2', mode: 'lines+markers', name: 'behind', connectgaps: false, line: {color: GAIN, width: 2}, marker: {size: 4}, fill: 'tozeroy', fillcolor: 'rgba(47,210,124,.12)', hovertemplate: 'behind %{y:.2f} s<extra></extra>'});
    P('rgapg', tr, lay, CFGS);
  });
}
