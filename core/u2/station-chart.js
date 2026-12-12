/* UPDATE-02 Phase G — Station chart (Indian Railways style station board).
 * Every train calling at / passing a station: working-timetable times, live expected times, platform (track)
 * allotment and status, plus a live platform (track) occupancy view.  Data comes from game.js through
 * window.__br3dChart = { stations(), board(idx), defaultIdx(), fmt(min), now() }.
 * Opened from Cab Tools → Station Chart, the NTES panel, or Shift+N.  window.BR3D_CHART = { open, close, toggle, isOpen }. */
(function () {
  'use strict';
  let root = null, timer = null, cur = -1, tab = 'trains';
  const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const P = () => window.__br3dChart;
  const CLS = { major: 'Major station', junction: 'Junction', halt: 'Halt station' };
  const KIND = { stop: '', pass: 'Runs through', term: 'Terminates', orig: 'Starts' };

  function build() {
    root = document.createElement('div');
    root.id = 'chartModal';
    root.className = 'hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Station chart');
    root.innerHTML =
      '<div class="sc-head">' +
        '<div class="sc-title">🗂️ Station Chart <span class="sc-clock" id="scClock"></span></div>' +
        '<button class="sbtn" id="scClose" aria-label="Close station chart">✕</button>' +
      '</div>' +
      '<div class="sc-nav">' +
        '<button class="sc-arrow" id="scPrev" aria-label="Previous station">◀</button>' +
        '<select id="scSel" aria-label="Station"></select>' +
        '<button class="sc-arrow" id="scNext" aria-label="Next station">▶</button>' +
        '<button class="sc-btn" id="scHere" title="Your next stop">📍 Next stop</button>' +
      '</div>' +
      '<div class="sc-st" id="scSt"></div>' +
      '<div class="sc-tabs"><button class="sc-tab on" data-t="trains">Trains</button><button class="sc-tab" data-t="tracks">Platforms / tracks</button></div>' +
      '<div id="scBody"></div>' +
      '<div class="sc-foot">Times: working timetable (sch) / expected or actual (exp). Platform numbers are allotted when the route is set (about 2.6 km out). Train numbers are illustrative.</div>';
    document.body.appendChild(root);
    root.querySelector('#scClose').onclick = close;
    root.querySelector('#scPrev').onclick = () => go(cur - 1);
    root.querySelector('#scNext').onclick = () => go(cur + 1);
    root.querySelector('#scHere').onclick = () => go(P().defaultIdx());
    root.querySelector('#scSel').onchange = (e) => go(+e.target.value);
    root.querySelectorAll('.sc-tab').forEach(b => b.onclick = () => { tab = b.dataset.t; root.querySelectorAll('.sc-tab').forEach(x => x.classList.toggle('on', x === b)); render(); });
    // keep game keys from firing while the station list has focus
    root.addEventListener('keydown', (e) => { if (e.target && e.target.tagName === 'SELECT') e.stopPropagation(); });
  }
  function fillSelect() {
    const sel = root.querySelector('#scSel');
    const list = P().stations();
    sel.innerHTML = list.map(s => `<option value="${s.idx}">${esc(s.en)} · ${s.km.toFixed(1)} km</option>`).join('');
    sel.dataset.n = list.length;
  }
  function go(i) {
    const n = P().stations().length;
    cur = Math.max(0, Math.min(n - 1, i | 0));
    render();
  }
  function t(m) { return m == null ? '—' : P().fmt(m); }
  function timeCell(sch, exp, done) {
    if (sch == null && exp == null) return '<td class="sc-t">—</td>';
    const late = sch != null && exp != null ? Math.round(exp - sch) : 0;
    const cls = exp == null ? '' : late >= 2 ? 'late' : 'ok';
    const e = exp != null && (Math.abs(exp - (sch || exp)) >= 1 || done) ? `<div class="sc-exp ${cls}">${t(exp)}</div>` : '';
    return `<td class="sc-t"><div class="sc-sch">${t(sch)}</div>${e}</td>`;
  }
  function render() {
    if (!root || root.classList.contains('hidden') || !P()) return;
    const sel = root.querySelector('#scSel');
    if (+sel.dataset.n !== P().stations().length) fillSelect();
    if (cur < 0) cur = P().defaultIdx();
    sel.value = String(cur);
    const B = P().board(cur);
    root.querySelector('#scClock').textContent = '🕒 ' + t(P().now());
    if (!B) { root.querySelector('#scBody').innerHTML = '<div class="sc-empty">No yard at this station.</div>'; return; }
    root.querySelector('#scSt').innerHTML =
      `<b>${esc(B.st.en)}</b> <span class="sc-hi">${esc(B.st.hi)}</span>` +
      `<span class="sc-badge sc-${esc(B.st.cls)}">${esc(CLS[B.st.cls] || B.st.cls)}</span>` +
      `<span class="sc-meta">[${esc(B.st.stCode)}] · ${B.st.tracks} tracks · km ${B.st.km.toFixed(1)}</span>`;
    const body = root.querySelector('#scBody');
    if (tab === 'tracks') {
      body.innerHTML = '<div class="sc-tracks">' + B.tracks.map(tr =>
        `<div class="sc-trk ${tr.kind ? 'occ ' + tr.kind : ''}"><span class="sc-no">${tr.no}</span><span class="sc-role">${esc(tr.role)}</span>` +
        `<span class="sc-occ">${tr.occ ? esc(tr.occ) : '<i>free</i>'}</span></div>`).join('') + '</div>';
      return;
    }
    if (!B.rows.length) { body.innerHTML = '<div class="sc-empty">No trains due in the next 3 hours.</div>'; return; }
    body.innerHTML = '<table class="sc-table"><thead><tr><th>Train</th><th>Arr</th><th>Dep</th><th>PF</th><th>Status</th></tr></thead><tbody>' +
      B.rows.map(r => {
        const k = KIND[r.kind] ? `<span class="sc-kind">${KIND[r.kind]}</span>` : '';
        const pf = r.plat ? `<span class="sc-pf ${esc(r.platState)}" title="${esc(r.track)}">${r.plat}</span>` : '<span class="sc-pf none">—</span>';
        return `<tr class="sc-r ${esc(r.code)} ${r.who === 'player' ? 'me' : ''} ${r.done ? 'done' : ''}">` +
          `<td class="sc-tr"><div><span class="sc-ico">${esc(r.icon)}</span><b>${esc(r.no)}</b> ${esc(r.name)}</div>` +
          `<div class="sc-sub">${esc(r.clsLabel)} · to ${esc(r.towards)} ${k}</div></td>` +
          timeCell(r.kind === 'orig' ? null : r.schArr, r.kind === 'orig' ? null : r.expArr, r.done) +
          timeCell(r.kind === 'term' ? null : r.schDep, r.kind === 'term' || r.kind === 'pass' ? null : r.expDep, r.done) +
          `<td>${pf}</td><td class="sc-status">${esc(r.status)}</td></tr>`;
      }).join('') + '</tbody></table>' +
      (B.total > B.rows.length ? `<div class="sc-more">${B.total - B.rows.length} more later</div>` : '');
  }
  function open(idx) {
    if (!P()) return;
    if (!root) build();
    root.classList.remove('hidden');
    cur = typeof idx === 'number' ? idx : P().defaultIdx();
    fillSelect();
    render();
    clearInterval(timer);
    timer = setInterval(render, 1000);
  }
  function close() {
    if (!root) return;
    root.classList.add('hidden');
    clearInterval(timer); timer = null;
  }
  function isOpen() { return !!root && !root.classList.contains('hidden'); }
  function toggle() { if (isOpen()) close(); else open(); }
  window.BR3D_CHART = { open, close, toggle, isOpen, render, get station() { return cur; }, set tab(v) { tab = v; } };
})();
