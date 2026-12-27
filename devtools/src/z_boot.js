
// ================================================================ boot
// driver: extra channel picker + hook-up for lazy channel loading
(function () {
  const sh = SH.driver, oi = sh.init;
  sh.init = function () {
    oi.call(this);
    const sel = document.createElement('select'); sel.id = 'drvAdd'; sel.className = 'pill'; sel.style.cssText = 'max-width:150px;padding:2px 4px'; sel.title = 'Add any channel from the Channels browser as an extra trace';
    $('pl-traces').insertBefore(sel, $('moreBtn'));
    const fill = () => { sel.innerHTML = '<option value="">+ channel…</option>' + optHTML('', null); sel.value = ''; };
    fill();
    sel.addEventListener('change', () => { if (!sel.value) return; if (!CHS.drv.includes(sel.value)) CHS.drv.push(sel.value); persistCH(); moreCh = true; $('moreBtn').classList.add('on'); $('moreBtn').textContent = 'Fewer channels'; CH.traces.dirty = true; flush(); sel.value = ''; });
    $('moreBtn').addEventListener('click', () => { if (typeof chEnsure === 'function') chEnsure().then(() => { fill(); CH.traces.dirty = true; flush(); }); });
  };
})();
// deep links (the viewer only passes letters / digits / hyphens): #corner-3-lap-5 (also #corner=3&lap=5), #lapA-4-lapB-2 (You = lap 4, Ref = lap 2 of THIS session; either part alone also works: #lapA-4, #lapB-2) or a worksheet name (#race)
function parseHash() {
  let h = ''; try { h = decodeURIComponent(location.hash.replace(/^#/, '')); } catch (e) {}
  const nm = h.match(/^normal(?:-(\d+))?$/);   // both drivers' normal laps, optionally at one corner
  if (nm) return {normal: true, nc: nm[1] ? +nm[1] : null};
  let p = h.match(/^lapA-(\d+)(?:-lapB-(\d+))?$/);
  if (p) return {pair: [+p[1], p[2] != null ? +p[2] : null]};
  p = h.match(/^lapB-(\d+)$/);
  if (p) return {pair: [null, +p[1]]};
  const m = h.match(/^corner-(\d+)-lap-(\d+)$/) || h.match(/^corner=(\d+)&lap=(\d+)$/);
  return m ? {corner: +m[1], lap: +m[2]} : {sheet: SH[h] ? h : null};
}
function applyDeepLink(first) {
  const d = parseHash();
  if (d.normal && first) { setTimeout(() => applyDeepLink(false)); return null; }   // the page is not built yet
  if (d.normal) {
    pickNormPair().then(ok => { const ci = C.findIndex(c => c.n === d.nc); if (ok && ci >= 0) { openSheet('corners'); selectCorner(ci); } });
    return null;
  }
  if (d.pair) {
    const ia = d.pair[0] == null ? -1 : LAPS.findIndex(l => l.lap === d.pair[0]), ib = d.pair[1] == null ? -1 : LAPS.findIndex(l => l.lap === d.pair[1]);
    if (ib >= 0 && NOREF) applyNoref(false);   // a link that names a reference lap turns the comparison back on
    if (ia >= 0) A = ia; if (ib >= 0) B = ib;
    if (!first) refreshPair();
    return null;
  }
  if (d.corner == null) { if (d.sheet && !first) openSheet(d.sheet); return d.sheet || null; }
  const li = LAPS.findIndex(l => l.lap === d.lap), ci = C.findIndex(c => c.n === d.corner);
  if (li >= 0) {
    // This page is the session of the driver who drove the linked lap.
    // If that driver is you (or no ME_DRIVER is set): You = the linked lap, Ref = the current reference (or your next-best lap).
    // If it's someone else's session: Ref = the linked lap (the line to study), You = your own best lap in this class.
    const mine = !D.me || M.driver === D.me;
    const nextOwn = () => { const j = order.find(i => i !== li && LAPS[i].valid); return j != null ? j : order.find(i => i !== li); };
    if (mine) { A = li; if (B === li) { const j = nextOwn(); if (j != null) B = j; } }
    else {
      B = li;
      const my = bestOf(r => r.driver === D.me && r.src === 'ref' && r.car_class === M.car_class), myAny = bestOf(r => r.driver === D.me && r.src === 'ref');
      A = my >= 0 ? my : myAny >= 0 ? myAny : A;
      if (A === B) { const j = nextOwn(); if (j != null) A = j; }
    }
  }
  if (!first) refreshPair(false);
  return ci >= 0 ? {open: 'corners', ci} : null;
}
const DL = applyDeepLink(true);
buildShell(); buildChips();
recomputePair();
if (NC) { selC = RANK[0]; try { const w = workOn(); if (w.ci >= 0) selC = w.ci; } catch (e) { console.error('workOn', e); } cursorD = DV.cm[selC].kc * STEP; }   // the corner the Next step names is the one every sheet opens on (and the default of Set as goal)
syncHeader(); syncChips();
let startSheet = typeof DL === 'string' ? DL : 'summary';
if (NOREF) applyNoref(true);
openSheet(DL && DL.open ? DL.open : startSheet);
if (NOREF) applyNoref(true);   // again: the map buttons exist only once the Driver sheet is built
try { if (!DL && !localStorage.getItem('ibt-guide-seen')) { $('guide').innerHTML = guideHTML(); $('guide').dataset.k = 'guide'; $('guide').hidden = false; localStorage.setItem('ibt-guide-seen', '1'); } } catch (e) {}   // first visit: show where to start
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('guide').hidden) { $('guide').hidden = true; e.stopPropagation(); } }, true);
if (DL && DL.ci != null) selectCorner(DL.ci);
addEventListener('hashchange', () => { const r = applyDeepLink(false); if (r && r.open) { openSheet(r.open); selectCorner(r.ci); } });
let rzT = 0; addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { observeAll(); afterResize(); }, 120); });
</script>
</body>
</html>
