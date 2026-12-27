// Coach menu: shown on every page when the reports are served by ibt_coach.py (http://localhost:8765).
// Status of the live coach, on/off per overlay, and all overlay settings with a live preview.
// Also: first-run setup (your iRacing name, telemetry folder check), Show / Copy log, Quit coach (and the "stopped" page).
(function () {
  if (window.__coachUI) return; window.__coachUI = 1;
  const q = s => document.querySelector(s), esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const st = document.createElement('style');
  // same design language as the pages: race-car dash (dark, flat, small grey capital labels over the values, Bahnschrift)
  st.textContent = `#teamBtn{white-space:nowrap}#teamBtn[hidden]{display:none!important}nav:not(.top)>#teamBtn{order:99}
#coachBtn{display:inline-flex;align-items:center;gap:6px;cursor:pointer}#coachBtn i{width:8px;height:8px;border-radius:50%;background:#5b6474;display:inline-block}
#coachPop,#coachPop *{box-sizing:border-box;border-radius:0}
#coachPop{--lab:"Bahnschrift SemiCondensed","Bahnschrift","Arial Narrow",Inter,system-ui,sans-serif;--num:"Bahnschrift","DIN Alternate",Inter,system-ui,sans-serif;position:fixed;right:16px;top:58px;width:420px;max-width:calc(100vw - 24px);max-height:calc(100vh - 80px);overflow:auto;z-index:200;background:#0e1116;color:#f2f4f7;font:14px/1.45 Inter,system-ui,-apple-system,Segoe UI,sans-serif;padding:22px 26px 26px;font-variant-numeric:tabular-nums}
#coachPop[hidden]{display:none}
#coachPop h4{margin:26px 0 12px;font:600 12.5px/1.2 var(--lab);text-transform:uppercase;letter-spacing:.12em;color:#f2f4f7}#coachPop h4:first-of-type{margin-top:0}
#coachPop h4 .dim{text-transform:none;letter-spacing:0;font:400 12.5px Inter,system-ui,sans-serif}
#coachPop .k{display:block;font:600 12px/1.2 var(--lab);text-transform:uppercase;letter-spacing:.08em;color:#8b939e;margin-bottom:4px}
#coachPop .kv{margin:0 0 14px}#coachPop .vv{display:flex;align-items:center;gap:14px;flex-wrap:wrap;min-height:26px}
#coachPop .row{display:flex;align-items:center;gap:12px;margin:8px 0}#coachPop .sp{flex:1}
#coachPop .dim{color:#8b939e}#coachPop .warn{color:#ffc24d}#coachPop .ok{color:#2fd27c}
#coachPop .stat{display:flex;align-items:center;gap:10px;font-size:1.1em}#coachPop .stat i{width:8px;height:8px;display:inline-block;flex:none}
#coachPop .state{font:600 12px var(--lab);text-transform:uppercase;letter-spacing:.08em;color:#8b939e}
#coachPop button{all:unset;box-sizing:border-box;display:inline-block;white-space:nowrap;cursor:pointer;color:#f2f4f7;font:600 12.5px/1.3 var(--lab);text-transform:uppercase;letter-spacing:.08em;padding:3px 1px;border-bottom:1px solid #2a303b}#coachPop button:hover{border-bottom-color:#fff}
#coachPop button:disabled{opacity:.3;cursor:default}#coachPop button[data-mv]{padding:2px 8px;font-size:11px;letter-spacing:0}
#coachPop .tabs{display:flex;gap:4px;margin:0 0 18px;border-bottom:1px solid #1a1d22}#coachPop .tabs button{border:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:7px 12px 7px 0;margin-right:14px;color:#8b939e}#coachPop .tabs button:hover{color:#f2f4f7}#coachPop .tabs button.on{color:#f2f4f7;border-bottom-color:#fff}
#coachPop kbd{font:600 1.15em var(--num);color:#f2f4f7}
#coachPop .sw{position:relative;width:36px;height:18px;background:#2a303b;cursor:pointer;flex:none}#coachPop .sw b{position:absolute;top:3px;left:3px;width:12px;height:12px;background:#8b939e}
#coachPop .sw.on{background:#1b4f86}#coachPop .sw.on b{left:21px;background:#fff}#coachPop .sw.dis{opacity:.4;cursor:default}
#coachPop .grid{display:grid;grid-template-columns:repeat(3,36px);grid-template-rows:repeat(3,28px);gap:3px}
#coachPop .grid button{border:0;background:#1a1d22;text-align:center;padding:0;line-height:28px;letter-spacing:0;font-size:13px;color:#8b939e}#coachPop .grid button:hover{color:#fff}#coachPop .grid button.on{background:#f2f4f7;color:#0e1116}
#coachPop .grid .c{background:none}
#coachPop a{color:#f2f4f7;text-decoration:underline dotted;text-underline-offset:3px}
#coachPop label{all:unset;display:flex;gap:9px;align-items:center;cursor:pointer;color:#f2f4f7;font:inherit}#coachPop input[type=checkbox]{all:revert;margin:0;width:16px;height:16px;accent-color:#3d9bff}
#coachPop .sl{display:grid;grid-template-columns:1fr auto;column-gap:14px;align-items:center;margin:0 0 14px}#coachPop .sl .k{grid-column:1/-1}#coachPop .sl .pc{font:600 1.1em var(--num);min-width:3em;text-align:right}
#coachPop input[type=range]{all:revert;width:100%;margin:2px 0;accent-color:#3d9bff;min-width:0}
#coachPop .x{position:absolute;right:14px;top:10px;font-size:22px;line-height:1;color:#8b939e;padding:2px 6px;border:0}#coachPop .x:hover{color:#fff}
#coachPop .fr{display:flex;align-items:center;gap:10px;margin:0;padding:5px 0}#coachPop .fr label{flex:1}
@media(min-width:1700px){#coachPop{width:480px;font-size:15.5px}#coachPop .k{font-size:12.5px}#coachPop button{font-size:13px}}`;
  st.textContent += st.textContent.replace(/#coachPop/g, '#coachSetup .card') + `
#coachSetup{position:fixed;inset:0;z-index:300;background:rgba(6,8,11,.82);display:flex;align-items:center;justify-content:center;padding:16px}#coachSetup[hidden]{display:none}#coachSetup.full{background:#0b0d10}
#coachSetup .card{position:static;right:auto;top:auto;width:520px;max-width:100%;max-height:calc(100vh - 32px);padding:28px 30px 30px}
#coachSetup .card input[type=text]{all:unset;box-sizing:border-box;display:block;width:100%;background:#1a1d22;color:#f2f4f7;font:15px/1.3 Inter,system-ui,sans-serif;padding:10px 12px;border-bottom:1px solid #2a303b}#coachSetup .card input[type=text]:focus{border-bottom-color:#fff}
#coachSetup .card .pick{display:block;width:100%;text-align:left;text-transform:none;letter-spacing:0;font:400 14.5px/1.3 Inter,system-ui,sans-serif;padding:8px 0;border-bottom:1px solid #1a1d22;color:#f2f4f7}#coachSetup .card .pick:hover{border-bottom-color:#2a303b}
#coachSetup .card .pick.on{font-weight:600;border-bottom-color:#fff}#coachSetup .card .pick span{color:#8b939e;font-weight:400;margin-left:10px}
#coachSetup .card .big{font:600 28px/1.2 var(--lab);margin:2px 0 14px}#coachSetup .card p{margin:0 0 10px;color:#c5cad3}
#coachSetup .card .acts{display:flex;gap:22px;margin-top:22px}`;
  document.head.appendChild(st);
  const nav = q('nav.top') || q('header nav') || q('nav');
  const btn = document.createElement('a'); btn.id = 'coachBtn'; btn.href = '#'; btn.title = 'Live coach settings'; btn.innerHTML = '<i></i>Coach';
  if (nav) nav.insertBefore(btn, nav.firstChild); else { btn.style.cssText = 'position:fixed;right:16px;top:12px;z-index:199;color:#e8eaef;font:13px Arial'; document.body.appendChild(btn); }
  // "Update": app + team laps from the private team repository (teamsync.py); only shown when this PC has one
  let TM = null, UPD = false;
  const upd = document.createElement('a'); upd.id = 'teamBtn'; upd.href = '#'; upd.hidden = true;
  if (nav) nav.insertBefore(upd, btn.nextSibling);
  function teamText() {
    if (!TM || !TM.on) return '';
    if (TM.running) return TM.step || 'Updating';
    if (TM.error) return TM.error;
    if (!TM.updated) return 'Gets the newest app and your teammate\'s laps, and uploads yours. After the first time, laps are shared by themselves.';
    const n = (k, w) => `${k} session${k === 1 ? '' : 's'} ${w}`, p = [TM.sent ? n(TM.sent, 'uploaded') : '', TM.received ? n(TM.received, 'received') : ''].filter(Boolean);
    const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], u = TM.updated;   // '2026-12-26 23:48' -> 26.Dec 23:48
    return `${TM.app ? 'A new version is ready: click Update app. ' : TM.published && TM.published === TM.installed ? 'You have the newest version. ' : ''}Last checked ${u.slice(8, 10)}.${M[+u.slice(5, 7) - 1]} ${u.slice(11)}: ${p.length ? p.join(', ') : 'no new laps'}.`;
  }
  function teamRender() {
    upd.hidden = !(TM && TM.on); if (upd.hidden) return;
    upd.textContent = TM.running ? 'Updating…' : TM.error ? 'Update app: see here' : TM.app ? 'Update app: new version' : 'Update app'; upd.title = teamText();
    upd.style.color = TM.error && !TM.running ? '#ffc24d' : TM.app && !TM.running ? '#2fd27c' : '';
  }
  function teamLoad() { return api('GET', '/api/team').then(j => { TM = j && 'on' in j ? j : null; teamRender(); render(); }).catch(() => {}); }
  let TACC = '';
  function teamStart(account) { if (!TM || TM.running) return; TM.running = true; TM.step = 'Starting'; teamRender(); render(); api('POST', '/api/team', account ? {account} : undefined).then(teamLoad).catch(teamLoad); }
  upd.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); if (TM && TM.error && !TM.running && pop.hidden) { open(); return; } teamStart(); });
  const verTxt = v => { const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)/.exec(v || ''); return m ? `${m[3]}.${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[2] - 1]} ${m[4]}:${m[5]}` : 'not known yet'; };   // '20261227-121456' -> 27.Dec 12:14
  const teamHtml = () => !(TM && TM.on) ? '' : `<h4>App and shared laps</h4><div class="row"><button type="button" data-a="team">${TM.running ? 'Updating…' : TM.error ? 'Try again' : 'Update app'}</button></div><div class="${TM.error && !TM.running ? 'warn' : 'dim'}">${esc(teamText())}</div><div style="margin-top:12px">${kv('Version on this PC', verTxt(TM.installed))}${kv('Newest published version', verTxt(TM.published))}</div>${TM.auth && !TM.running ? `<div style="margin-top:12px"><span class="k">GitHub user name that was invited</span><div class="row"><input type="text" id="teamAcc" autocomplete="off" spellcheck="false" value="${esc(TACC || TM.account || '')}" style="all:revert;box-sizing:border-box;flex:1;min-width:0;background:#1a1d22;color:#f2f4f7;border:0;padding:8px 10px;font:15px Inter,system-ui,sans-serif"><button type="button" data-a="teamacc">Sign in</button></div></div>` : ''}`;
  function updating(boot) {   // the coach restarts with the new version: wait for the new one, then reload
    if (UPD) return; UPD = true; clearInterval(timer); pop.hidden = true;
    setup.className = 'full'; setup.hidden = false;
    setup.innerHTML = '<div class="card"><h4>Pit Notes</h4><div class="big">Installing the new version</div><p>This page comes back by itself in a moment. Your sessions, goals and settings stay as they are.</p></div>';
    const t0 = Date.now(), iv = setInterval(() => {
      fetch('/api/ping').then(r => r.json()).then(j => { if (j.boot && j.boot !== boot) { clearInterval(iv); location.reload(); } }).catch(() => {});
      if (Date.now() - t0 > 300000) { clearInterval(iv); setup.innerHTML = '<div class="card"><h4>Pit Notes</h4><div class="big">This takes longer than expected</div><p>Start Pit Notes again from the desktop icon.</p></div>'; }
    }, 1500);
  }
  const pop = document.createElement('div'); pop.id = 'coachPop'; pop.hidden = true; document.body.appendChild(pop);
  let OV = null, LV = null, WHY = '', capture = false, timer = 0, TGT = 'coach';
  const FF = [['fuel_left', 'Fuel'], ['per_lap', 'Per lap'], ['laps_fuel', 'Laps of fuel'], ['laps_left', 'Laps to go'], ['end_lap', 'Finish on lap'], ['leader', 'Leader pace (timed races)'], ['fuel_finish', 'Fuel to finish'], ['fuel_add', 'Add at stop'],
    ['box', 'Box (lap / in N laps)'], ['stint', 'Stint x / y'], ['driver', 'Driver → next'], ['stint_laps', 'Stint laps'], ['time_left', 'Time left'], ['last_lap', 'Last lap'], ['avg_lap', 'Average lap']];
  const api = (m, u, b) => fetch(u, {method: m, headers: b ? {'Content-Type': 'application/json'} : {}, body: b ? JSON.stringify(b) : undefined}).then(r => r.json());
  // overlay settings: postC = coach, postF = fuel & stints, post = whichever "Settings for" shows
  const send = (b, target) => api('POST', '/api/overlay', target ? Object.assign({target}, b) : b).then(j => { if (j.overlay) OV = j.overlay; render(); });
  const postC = b => send(b), postF = b => send(b, 'fuel'), post = b => send(b, TGT === 'fuel' ? 'fuel' : null);
  const ANCH = [['top-left', '↖'], ['top-center', '↑'], ['top-right', '↗'], ['middle-left', '←'], [null, ''], ['middle-right', '→'], ['bottom-left', '↙'], ['bottom-center', '↓'], ['bottom-right', '↘']];
  // which optional parts this copy has (GET /api/setup "features"; the public release has no overlays or race planner); all on until the answer is in
  const feat = k => !(SU && SU.features) || SU.features[k] !== false;
  const kv = (k, v) => `<div class="kv"><span class="k">${k}</span><div class="vv">${v}</div></div>`;
  // ---- first-run setup (name, telemetry check), the log, quit
  let SU = null, SUOPEN = false, SUNAME = false, SUMSG = '', SUVAL = '', STOPPED = false, quitAsk = false, quitMsg = '', copied = false;
  const setup = document.createElement('div'); setup.id = 'coachSetup'; setup.hidden = true; document.body.appendChild(setup);
  const skipped = () => { try { return sessionStorage.getItem('coachSetupSkip') === '1'; } catch (x) { return false; } };
  const tel = () => (SU && SU.telemetry) || {files: -1, folders: []};
  const needSetup = () => !!SU && (!SU.name || tel().files === 0);
  function renderSetup() {
    if (STOPPED) return;
    if (!SUOPEN || !SU) { setup.hidden = true; return; }
    const t = tel(), noFiles = t.files === 0, folder = (t.folders.find(f => f.exists) || t.folders[0] || {}).path || 'Documents\\iRacing\\telemetry';
    let h = '<div class="card"><h4>Pit Notes</h4>';
    if (SUNAME) {
      h += `<span class="k">Your iRacing name</span><p class="dim" style="margin:0 0 12px">Type it exactly as it shows in iRacing. Your laps are then marked as yours.</p>`;
      if ((SU.drivers || []).length) h += `<span class="k" style="margin-top:6px">Found in your telemetry</span><div style="margin:0 0 14px">${SU.drivers.map(d => `<button type="button" class="pick ${d.name === SUVAL ? 'on' : ''}" data-pick="${esc(d.name)}">${esc(d.name)}<span>${d.sessions} session${d.sessions === 1 ? '' : 's'}</span></button>`).join('')}</div>`;
      h += `<span class="k">${(SU.drivers || []).length ? 'Or type it' : 'Name'}</span><input type="text" maxlength="60" placeholder="e.g. Max Muster" autocomplete="off" spellcheck="false" value="${esc(SUVAL)}">`;
      if (SUMSG) h += `<p class="warn" style="margin:10px 0 0">${esc(SUMSG)}</p>`;
      h += `<p class="dim" style="margin:14px 0 0">Not sure yet? Later closes this box and does not save anything. It comes back the next time you open Pit Notes, until a name is saved. You can change the name any time: Coach (top right), then iRacing name, then Change.</p>`;
    }
    if (noFiles) h += `<div style="margin-top:${SUNAME ? 24 : 0}px"><span class="k">No sessions yet</span>
      <p style="margin:0 0 4px"><b style="color:#f2f4f7">What happens next</b></p>
      <p style="margin:0 0 2px">1. In iRacing, drive 5 or more clean laps in any session. A clean lap is a full lap at your normal pace: not an in-lap or out-lap, and no big off or spin.</p>
      <p style="margin:0 0 2px">2. Get out of the car (back to the garage). iRacing then saves a telemetry file, its recording of your drive.</p>
      <p>3. About a minute later the session appears here by itself. You do not need to click anything.</p>
      <p style="margin:18px 0 4px"><b style="color:#f2f4f7">Nothing after a few minutes?</b> Two usual causes:</p>
      <p style="margin:0 0 2px"><b style="color:#f2f4f7">Recording is off.</b> Open the folder below and look for files ending in .ibt with today's date. None there? Close iRacing completely, run Setup.exe again (it turns recording on), start iRacing and drive again. You can also press Alt+L in iRacing to record by hand.</p>
      <p style="margin:0 0 2px"><b style="color:#f2f4f7">Your files are somewhere else.</b> Pit Notes looks in:</p>
      <p style="margin:0 0 6px"><b style="color:#f2f4f7;word-break:break-all">${(t.folders.length ? t.folders.map(f => esc(f.path) + (f.exists ? '' : ' (not found)')) : [esc(folder)]).join('<br>')}</b></p>
      <p style="margin:0 0 6px">In another folder? Open it in Explorer, click the address bar, copy the path and paste it here:</p>
      <input type="text" id="telPath" placeholder="for example D:\\iRacing\\telemetry" autocomplete="off" spellcheck="false" value="${esc(TELVAL)}">
      ${TELMSG ? `<p class="${TELOK ? 'ok' : 'warn'}" style="margin:8px 0 0">${esc(TELMSG)}</p>` : ''}
      <div class="acts" style="margin:10px 0 16px"><button type="button" data-s="tel">Use this folder</button></div>
      <p class="dim">Pit Notes keeps running in the background after you close this box. To stop it: Coach (top right), then Quit coach.</p></div>`;
    h += `<div class="acts">${SUNAME ? '<button type="button" data-s="save">Save</button>' : ''}<button type="button" data-s="later">${SUNAME ? 'Later' : 'Close'}</button></div></div>`;
    setup.innerHTML = h; setup.hidden = false;
    const inp = setup.querySelector('input'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }
  function loadSetup() { return api('GET', '/api/setup').then(j => { if (j && j.telemetry) { SU = j; render(); } }).catch(() => {}); }
  function openSetup(name) { if (!SU) return; SUOPEN = true; SUNAME = name; SUMSG = ''; SUVAL = name ? (SU.name || '') : ''; renderSetup(); }
  function saveName() {
    const inp = setup.querySelector('input'); SUVAL = inp ? inp.value.trim() : '';
    if (!SUVAL) { SUMSG = 'Type your name or pick one from the list.'; renderSetup(); return; }
    api('POST', '/api/me', {name: SUVAL}).then(j => {
      if (j.ok) { SU.name = j.name; SUOPEN = false; SUMSG = ''; renderSetup(); render(); }
      else { SUMSG = j.error || 'Could not save. Is the coach an old version?'; renderSetup(); }
    }).catch(() => { SUMSG = 'The coach did not answer.'; renderSetup(); });
  }
  let TELVAL = '', TELMSG = '', TELOK = false;
  function saveTel() {
    TELVAL = (setup.querySelector('#telPath') || {}).value || ''; if (!TELVAL.trim()) return;
    api('POST', '/api/telemetry', {path: TELVAL}).then(j => {
      TELOK = !!j.ok; if (j.telemetry && SU) SU.telemetry = j.telemetry;
      if (j.ok && tel().files) { SUOPEN = false; TELMSG = ''; renderSetup(); render(); return; }   // found: the sessions are being read now
      TELMSG = j.ok ? 'Saved. There is no .ibt file in it yet; Pit Notes keeps watching it.' : j.error || 'Could not save.'; renderSetup();
    }).catch(() => { TELOK = false; TELMSG = 'Pit Notes did not answer.'; renderSetup(); });
  }
  setup.addEventListener('click', e => {
    const t = e.target.closest('[data-pick],[data-s]'); if (!t) return;
    if (t.dataset.pick) { SUVAL = t.dataset.pick; setup.querySelector('input').value = SUVAL; setup.querySelectorAll('.pick').forEach(b => b.classList.toggle('on', b === t)); return; }
    if (t.dataset.s === 'save') return saveName();
    if (t.dataset.s === 'tel') return saveTel();
    try { sessionStorage.setItem('coachSetupSkip', '1'); } catch (x) {}
    SUOPEN = false; renderSetup(); render();
  });
  setup.addEventListener('input', e => { if (e.target.id === 'telPath') TELVAL = e.target.value; });   // kept when the box is drawn again
  setup.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.id === 'telPath' ? saveTel() : saveName(); }
    else if (e.key === 'Escape') { SUOPEN = false; renderSetup(); }
  });
  function stopped() {   // the coach is gone (Quit coach here, in the tray or in another window): say so and how to start it again
    if (STOPPED) return; STOPPED = true; clearInterval(timer); pop.hidden = true;
    try { window.COACH_ES && window.COACH_ES.close(); } catch (x) {}
    setup.className = 'full'; setup.hidden = false;
    setup.innerHTML = `<div class="card"><h4>Pit Notes</h4><div class="big">The coach has stopped</div>
      <p>Live coaching, ${feat('overlay') ? 'the in-car overlays, ' : ''}and automatic updates are off. Your sessions, goals and settings are saved.</p>
      <p>To start it again, double-click the <b style="color:#f2f4f7">Pit Notes</b> icon on your desktop or in the Start menu. You can close this window.</p></div>`;
  }
  function quitCoach() { api('POST', '/api/quit').then(j => { if (j.ok) stopped(); else { quitMsg = 'This coach is an old version and can not be quit here. Close it from the tray icon.'; quitAsk = false; render(); } }).catch(stopped); }
  function copyLog() {
    fetch('/api/log').then(r => r.text()).then(t => {
      const done = () => { copied = true; render(); setTimeout(() => { copied = false; render(); }, 2000); };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(done, () => fallback(t, done)); else fallback(t, done);
    }).catch(() => {});
    function fallback(t, done) { const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); done(); } catch (x) {} a.remove(); }
  }
  const helpHtml = () => `${teamHtml()}<h4>Help</h4>
      <div class="row"><button type="button" data-a="log">Show log</button><button type="button" data-a="copylog">${copied ? 'Copied' : 'Copy log'}</button><span class="dim">for bug reports</span></div>
      <div class="row">${quitAsk ? '<span>Stop the coach?</span><button type="button" data-a="quityes">Yes, quit</button><button type="button" data-a="quitno">Cancel</button>' : '<button type="button" data-a="quit">Quit coach</button><span class="dim">stops live coaching' + (feat('overlay') ? ' and the overlays' : '') + '</span>'}</div>
      ${quitMsg ? `<div class="warn">${esc(quitMsg)}</div>` : ''}`;
  const youHtml = () => !SU ? '' : kv('iRacing name', SU.name ? `<span>${esc(SU.name)}</span><button type="button" data-a="name">Change…</button>` : '<span class="warn">not set</span><button type="button" data-a="name">Set…</button>')
    + (tel().files === 0 ? kv('Telemetry', '<span class="warn">none found yet</span><button type="button" data-a="tel">What to do next</button>') : '');
  const pretty = k => String(k || '').split('+').map(p => p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)).join('+');

  function status() {
    const s = LV && LV.state;
    if (!LV || !LV.engine) return ['#5b6474', 'Not reading iRacing (live coach off)'];
    if (!s || !s.connected) return ['#ffc24d', 'Waiting for iRacing'];
    const ss = s.session || {};
    return ['#2fd27c', `Live · ${ss.session_type || ''} · ${ss.car || ''} · ${ss.track || ''}`];
  }
  function render() {
    const [col, txt] = status(), on = OV && OV.enabled;
    btn.querySelector('i').style.background = on && LV && LV.state && LV.state.connected ? '#2fd27c' : needSetup() ? '#ffc24d' : on ? '#3d9bff' : '#5b6474';
    if (pop.hidden) return;
    if (document.activeElement && document.activeElement.id === 'teamAcc') return;   // typing: the menu is drawn again every second
    const rt = (OV && OV.runtime) || {}, s = LV && LV.state, goal = s && s.goal;
    let h = `<button class="x" type="button" data-a="close" title="Close">×</button><h4>Status</h4><div class="stat"><i style="background:${col}"></i><span>${esc(txt)}</span></div>`;
    h += `<div class="dim" style="margin-top:6px">Pit Notes is running in the background. To stop it, use Quit coach at the bottom of this menu.</div>`;
    if (s && s.connected) h += `<div class="dim" style="margin-top:6px">${goal ? `Goal: <b style="color:#f2f4f7">${esc(goal.corner_label)}</b>${s.score && s.score.of ? ` · ${s.score.hits} of last ${s.score.of}` : ''}` : 'No goal for this car + track yet (Corners → Set as goal).'}${s.coach_allowed === false && OV && OV.practice_only ? ' · <span class="warn">coach hidden: not a practice session</span>' : ''}</div>`;
    h += `<div style="margin-top:16px">${youHtml()}</div>`;
    if (!OV) { pop.innerHTML = h + (feat('overlay') ? `<p class="warn" style="margin:18px 0 0">In-car overlay not running${WHY ? ': ' + esc(WHY) : ''}.</p>` : '') + helpHtml(); return; }
    const fu = OV.fuel || {}, C = TGT === 'fuel' ? fu : OV, sel = fu.fields || [];
    h += `<h4>Overlays</h4>
      <div class="row"><span class="sw ${on ? 'on' : ''}" data-a="enabled"><b></b></span><span>Coach: goal corner brief + result</span><span class="sp"></span><span class="state">${esc(rt.mode && rt.mode !== 'hidden' ? 'showing' : on ? 'on' : 'off')}</span></div>
      <div class="row"><span class="sw ${fu.enabled ? 'on' : ''}" data-a="fenabled"><b></b></span><span>Fuel & stints</span><span class="sp"></span><span class="state">${esc(rt.fuel_mode && rt.fuel_mode !== 'hidden' ? 'showing' : fu.enabled ? 'on' : 'off')}</span></div>
      ${feat('planner') ? '<div class="row"><a href="/race">Race planner (stints, drivers, fuel) →</a></div>' : ''}
      <h4>Settings for</h4><div class="tabs"><button type="button" data-t="coach" class="${TGT === 'coach' ? 'on' : ''}">Coach</button><button type="button" data-t="fuel" class="${TGT === 'fuel' ? 'on' : ''}">Fuel & stints</button></div>`;
    if (TGT === 'coach') h += `
      <div class="row" style="margin-top:0"><label><input type="checkbox" data-a="practice_only" ${OV.practice_only ? 'checked' : ''}> Only in practice / testing / warmup</label></div>
      ${kv('On/off key', `<kbd>${capture ? 'press keys…' : esc(pretty(OV.hotkey))}</kbd><button type="button" data-a="hotkey">${capture ? 'Cancel' : 'Change…'}</button>${rt.hotkey_ok === true ? '<span class="ok">active</span>' : rt.hotkey_ok === false ? `<span class="warn" title="${esc(rt.hotkey_msg)}">not active</span>` : ''}`)}
      ${rt.hotkey_ok === false && rt.hotkey_msg ? `<div class="warn" style="margin:-6px 0 14px">${esc(rt.hotkey_msg)}</div>` : ''}
      ${kv('Wheel button', `${OV.joy ? `<kbd>button ${esc(OV.joy.button)}</kbd><span class="dim" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px" title="${esc(OV.joy.device)}">${esc(String(OV.joy.device).split(' (')[0])}</span>` : '<span class="dim">none</span>'}${rt.joy_supported ? `<button type="button" data-a="bind">${(rt.joy_binding_until || 0) > (rt.now || 0) ? 'Waiting…' : 'Bind button…'}</button>${OV.joy ? '<button type="button" data-a="unbind">Clear</button>' : ''}` : '<span class="dim">Windows only</span>'}`)}
      ${rt.joy_msg ? `<div class="dim" style="margin:-6px 0 14px">${esc(rt.joy_msg)}</div>` : ''}${rt.joy_supported && rt.joy_devices && !rt.joy_devices.length ? '<div class="dim" style="margin:-6px 0 14px">No wheel / button box found.</div>' : ''}`;
    else h += `
      ${kv('Show in', ['practice', 'qualify', 'race'].map(k => `<label><input type="checkbox" data-sess="${k}" ${(fu.sessions || {})[k] ? 'checked' : ''}> ${k}</label>`).join(''))}
      ${kv('On/off key', `<kbd>${capture ? 'press keys…' : esc(pretty(fu.hotkey) || '–')}</kbd><button type="button" data-a="hotkey">${capture ? 'Cancel' : 'Change…'}</button>${rt.fuel_hotkey_ok === true ? '<span class="ok">active</span>' : rt.fuel_hotkey_ok === false ? `<span class="warn" title="${esc(rt.fuel_hotkey_msg)}">not active</span>` : ''}`)}
      <h4>Fields <span class="dim">tick to show · ▲▼ order</span></h4>
      ${sel.concat(FF.map(f => f[0]).filter(k => !sel.includes(k))).map(k => { const on = sel.includes(k), i = sel.indexOf(k);
        return `<div class="fr"><label><input type="checkbox" data-fld="${k}" ${on ? 'checked' : ''}> ${esc((FF.find(f => f[0] === k) || [k, k])[1])}</label>${on ? `<button type="button" data-mv="${k},-1" ${i === 0 ? 'disabled' : ''} title="up">▲</button><button type="button" data-mv="${k},1" ${i === sel.length - 1 ? 'disabled' : ''} title="down">▼</button>` : ''}</div>`; }).join('')}
      <div class="dim" style="margin-top:6px">* = estimate from your earlier sessions or the plan until a full lap is measured.</div>`;
    h += `<h4>Look</h4>
      <div class="sl"><span class="k">Size</span><input type="range" min="60" max="200" step="5" value="${Math.round((C.scale || 1) * 100)}" data-a="scale"><span class="pc">${Math.round((C.scale || 1) * 100)}%</span></div>
      <div class="sl"><span class="k">Opacity</span><input type="range" min="30" max="100" step="5" value="${Math.round((C.opacity || .92) * 100)}" data-a="opacity"><span class="pc">${Math.round((C.opacity || .92) * 100)}%</span></div>
      <h4>Position</h4>
      <div class="row" style="align-items:flex-start;gap:28px"><div><span class="k">Corner</span><div class="grid">${ANCH.map(([a, t]) => a ? `<button type="button" data-anchor="${a}" class="${C.anchor === a ? 'on' : ''}" title="${a}">${t}</button>` : '<span class="c"></span>').join('')}</div></div>
        <div><span class="k">Nudge</span><div class="grid" style="grid-template-columns:repeat(3,36px)"><span></span><button type="button" data-n="0,-10" title="up 10 px">▲</button><span></span><button type="button" data-n="-10,0" title="left 10 px">◀</button><span class="c"></span><button type="button" data-n="10,0" title="right 10 px">▶</button><span></span><button type="button" data-n="0,10" title="down 10 px">▼</button><span></span></div></div></div>
      <div class="dim" style="margin-top:8px">${C.anchor === 'custom' ? 'custom (dragged)' : esc(C.anchor) + (C.dx || C.dy ? ` · ${C.dx >= 0 ? '+' : ''}${C.dx}, ${C.dy >= 0 ? '+' : ''}${C.dy} px` : '')} · to drag freely: tray icon → Move overlays.</div>
      <h4>Preview</h4>
      <div class="row"><button type="button" data-a="preview">${(rt.preview_until || 0) > (rt.now || 0) ? 'Previewing…' : 'Preview 12 s'}</button><span class="dim">shows sample content on screen, also without iRacing</span></div>` + helpHtml();
    pop.innerHTML = h;
  }
  function refresh() { return Promise.all([api('GET', '/api/overlay').then(j => { OV = j.overlay; WHY = j.why || ''; }), api('GET', '/api/live').then(j => { LV = j; })]).then(render).catch(() => {}); }
  function open() { pop.hidden = false; refresh(); clearInterval(timer); timer = setInterval(() => { if (pop.hidden) clearInterval(timer); else refresh(); }, 1000); }
  btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); pop.hidden ? open() : (pop.hidden = true); });
  document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) pop.hidden = true; });
  pop.addEventListener('click', e => {
    e.stopPropagation();
    const t = e.target.closest('[data-a],[data-anchor],[data-n],[data-t],[data-fld],[data-sess],[data-mv]'); if (!t) return;
    const a = t.dataset.a;
    if (a === 'close') { pop.hidden = true; return; }
    if (a === 'name') { pop.hidden = true; return openSetup(true); }
    if (a === 'tel') { pop.hidden = true; return openSetup(false); }
    if (a === 'log') { window.open('/api/log', '_blank'); return; }
    if (a === 'copylog') return copyLog();
    if (a === 'team') return teamStart();
    if (a === 'teamacc') { const v = (pop.querySelector('#teamAcc') || {}).value || ''; if (v.trim()) teamStart(v.trim()); return; }
    if (a === 'quit') { quitAsk = true; quitMsg = ''; return render(); }
    if (a === 'quitno') { quitAsk = false; return render(); }
    if (a === 'quityes') return quitCoach();
    if (t.dataset.t) { TGT = t.dataset.t; capture = false; render(); return; }
    if (a === 'enabled') return postC({enabled: !OV.enabled});
    if (a === 'fenabled') return postF({enabled: !(OV.fuel || {}).enabled});
    if (t.dataset.fld) { const sel = ((OV.fuel || {}).fields || []).slice(), k = t.dataset.fld; return postF({fields: t.checked ? sel.concat([k]) : sel.filter(x => x !== k)}); }
    if (t.dataset.sess) return postF({sessions: Object.assign({}, (OV.fuel || {}).sessions, {[t.dataset.sess]: t.checked})});
    if (t.dataset.mv) { const [k, d] = t.dataset.mv.split(','), sel = ((OV.fuel || {}).fields || []).slice(), i = sel.indexOf(k), j = i + +d; if (j < 0 || j >= sel.length) return; [sel[i], sel[j]] = [sel[j], sel[i]]; return postF({fields: sel}); }
    if (a === 'practice_only') return postC({practice_only: t.checked});
    if (a === 'preview') return post({action: 'preview'});
    if (a === 'bind') return postC({action: 'bind_button'});
    if (a === 'unbind') return postC({action: 'clear_button'});
    if (a === 'hotkey') { capture = !capture; render(); return; }
    if (t.dataset.anchor) return post({anchor: t.dataset.anchor});
    if (t.dataset.n) { const [dx, dy] = t.dataset.n.split(',').map(Number); return post({action: 'nudge', dx, dy}); }
  });
  pop.addEventListener('change', e => { const a = e.target.dataset.a; if (a === 'scale' || a === 'opacity') post({[a]: +e.target.value / 100}); });
  pop.addEventListener('input', e => { if (e.target.id === 'teamAcc') TACC = e.target.value; });   // kept when the menu is drawn again
  pop.addEventListener('input', e => { const a = e.target.dataset.a; if (a === 'scale' || a === 'opacity') e.target.nextElementSibling.textContent = e.target.value + '%'; });
  document.addEventListener('keydown', e => {   // "Change…": the next key combination becomes the toggle key
    if (!capture) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { capture = false; render(); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const k = /^F\d{1,2}$/.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.code.startsWith('Numpad') && /\d$/.test(e.code) ? 'num' + e.code.slice(-1) : ({Space: 'space', Home: 'home', End: 'end', Insert: 'insert', PageUp: 'pageup', PageDown: 'pagedown'})[e.code];
    if (!k) return;
    const mods = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift'].filter(Boolean);
    if (!mods.length && !/^f\d/.test(k)) return;        // plain letters would fire while typing in chat: require a modifier (F-keys are fine)
    capture = false; post({hotkey: mods.concat(k).join('+')});
  }, true);
  // live updates (and, on list pages, reload after a rebuild)
  try {
    const es = window.COACH_ES || (window.COACH_ES = new EventSource('/api/events')); let ver = null, deb = 0;   // one stream per page
    es.addEventListener('message', m => { let ev = {}; try { ev = JSON.parse(m.data); } catch (x) { return; }
      if (ev.type === 'hello') ver = ev.version;
      if (ev.type === 'quit') stopped();
      if (ev.type === 'updating') updating(ev.boot);
      if (ev.type === 'team') teamLoad();
      if (ev.type === 'rebuilt') loadSetup();
      if (ev.type === 'rebuilt' && window.COACH_AUTORELOAD && ver != null && ev.version !== ver) location.reload();
      if (ev.type === 'overlay' || /^live_/.test(ev.type)) { clearTimeout(deb); deb = setTimeout(refresh, 150); } });
  } catch (x) {}
  window.coachUI = {open, refresh};
  teamLoad();
  refresh();
  loadSetup().then(() => { if (needSetup() && !skipped()) openSetup(!SU.name); });   // first run: ask for the name / explain missing telemetry
})();
