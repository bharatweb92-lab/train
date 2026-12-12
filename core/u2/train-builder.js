/* UPDATE-02 Phase D / I11 — custom train builder.
 * Pure logic (node-testable): sanitize(), specFor(), fromPredefined(), newId()
 * UI (browser): mount(ctx) -> { open(editId|null), close(), state() , api for tests }
 * A custom train = { id, name, loco:{id,livery}, cars:[{id,livery}], rearLoco?:{id,livery}, v:1 }
 * Stored in save.customTrains (max MAX_SAVED). Registered into the game's TRAINS as key 'c_<id>'.
 * Physics values are derived from the catalogue (power, mass, speed limits) on the same scale as the 15
 * predefined trains (calibrated: WAP-4 + 16 ICF ≈ accel 1.9 / 119 km/h; WAG-9 + 20 BOXN ≈ 1.4). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stock-validate.js'));
  else root.BR3D_BUILDER = factory(root.BR3D_U2 || {});
}(typeof self !== 'undefined' ? self : this, function (SV) {
  'use strict';
  const MAX_SAVED = 12, NAME_MAX = 28;
  const validateConsist = SV.validateConsist;
  const GAP = SV.COUPLER_GAP || 1.35;
  function index(d) { const m = new Map(); ['locos', 'units', 'coaches', 'wagons'].forEach(k => (d[k] || []).forEach(x => m.set(x.id, x))); return m; }
  function cleanName(s) { s = String(s == null ? '' : s).replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim(); return s.slice(0, NAME_MAX); }
  function newId() { return (Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36)).slice(-9); }
  // repair a saved list: drop malformed entries, unknown stock, invalid consists; keep ids unique
  function sanitize(list, d) {
    const out = [], problems = [], seen = new Set(), ix = index(d);
    if (!Array.isArray(list)) return { list: [], problems: list == null ? [] : ['customTrains is not a list'] };
    list.slice(0, MAX_SAVED * 2).forEach((c, i) => {
      if (!c || typeof c !== 'object') { problems.push('entry ' + i + ': not an object'); return; }
      let id = String(c.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
      if (!id || seen.has(id)) id = newId() + i;
      const pick = (r, kinds) => { if (!r || typeof r !== 'object') return null; const s = ix.get(String(r.id)); if (!s || kinds.indexOf(s.kind) < 0 || s.builder === false) return null; const liv = (s.liveries || []).indexOf(r.livery) >= 0 ? r.livery : s.livery; return { id: s.id, livery: liv }; };
      const loco = pick(c.loco, ['loco']);
      const cars = (Array.isArray(c.cars) ? c.cars : []).slice(0, 60).map(x => pick(x, ['coach', 'wagon'])).filter(Boolean);
      const rear = c.rearLoco ? pick(c.rearLoco, ['loco']) : null;
      const t = { v: 1, id, name: cleanName(c.name) || 'My train', loco, cars };
      if (rear) t.rearLoco = rear;
      const v = validateConsist(d, t);
      if (!v.ok) { problems.push('"' + t.name + '" removed: ' + v.errors.join('; ')); return; }
      seen.add(id); out.push(t);
    });
    if (out.length > MAX_SAVED) { problems.push('only ' + MAX_SAVED + ' custom trains are kept'); out.length = MAX_SAVED; }
    return { list: out, problems };
  }
  const FAM_KMH = { icf: 120, lhb: 140 };
  function specFor(c, d) {
    const ix = index(d), loco = ix.get(c.loco.id), rear = c.rearLoco ? ix.get(c.rearLoco.id) : null;
    const cars = c.cars.map(x => ix.get(x.id));
    const freight = cars.some(s => s.kind === 'wagon');
    let massT = (loco.axles === 'BoBo' ? 80 : loco.axles === 'CoCo' ? 120 : 100) + (rear ? 100 : 0);
    let capKmh = loco.maxKmh;
    if (rear) capKmh = Math.min(capKmh, rear.maxKmh);
    cars.forEach(s => {
      if (s.kind === 'wagon') { massT += 22 + (s.loadT || 0); capKmh = Math.min(capKmh, s.loadT ? 62 : 75); }
      else { massT += s.family === 'lhb' ? 47 : 52; capKmh = Math.min(capKmh, FAM_KMH[s.family] || 120); }
    });
    const powerKw = loco.powerKw + (rear ? rear.powerKw : 0);
    const pm = powerKw / massT;
    const accel = Math.round(Math.min(2.6, Math.max(1.0, 0.47 + 0.357 * pm)) * 100) / 100;
    const max = Math.round(capKmh / 3.6 * 10) / 10;
    const rev = Math.max(4, Math.min(9, Math.round(capKmh / 20)));
    const consist = [{ len: loco.len, isLoco: true, flip: false, kind: 'loco', traction: loco.traction }];
    cars.forEach(s => consist.push({ len: s.len, isLoco: false, flip: false, kind: s.kind, family: s.family || null, body: s.body || null }));
    if (rear) consist.push({ len: rear.len, isLoco: true, flip: true, kind: 'loco', traction: rear.traction });
    const plan = [{ id: loco.id, livery: c.loco.livery }];
    c.cars.forEach((x, i) => plan.push({ id: x.id, livery: x.livery, variant: i }));
    if (rear) plan.push({ id: rear.id, livery: c.rearLoco.livery, flip: true });
    const lengthM = consist.reduce((a, v) => a + v.len, 0) + GAP * (consist.length - 1);
    const nC = cars.filter(s => s.kind === 'coach').length, nW = cars.length - nC;
    return {
      key: 'c_' + c.id, name: c.name, ico: '🛠️', max, rev, accel, freight, diesel: loco.traction !== 'electric', traction: loco.traction,
      desc: 'Custom: ' + loco.name + (rear ? ' + ' + rear.name : '') + ' · ' + (nC ? nC + ' coaches' : nW + ' wagons') + ' · ' + Math.round(lengthM) + ' m · ' + Math.round(capKmh) + ' km/h',
      consist, plan, lengthM: Math.round(lengthM * 10) / 10, massT: Math.round(massT), powerKw
    };
  }
  function fromPredefined(trainId, d, name) {
    const P = d.predefined && d.predefined[trainId];
    if (!P || !P.loco) return null;
    const ix = index(d);
    const t = { v: 1, id: newId(), name: cleanName(name || 'My train'), loco: { id: P.loco[0], livery: P.loco[1] }, cars: P.cars.filter(c => ix.has(c[0]) && ix.get(c[0]).builder !== false).map(c => ({ id: c[0], livery: c[1] })) };
    if (P.rearLoco) t.rearLoco = { id: P.rearLoco[0], livery: P.rearLoco[1] };
    if (ix.get(t.loco.id).builder === false) t.loco = { id: 'wap7', livery: 'wap7_std' };
    return t;
  }

  // ======================================================================= UI
  function mount(ctx) {
    // ctx: { THREE, data, stock, host (element), save(): saveObj, persist(), onSaved(train, drive), onBack(), platformCats: {major:[a,b],...},
    //        predefinedNames: {id: name}, msg(text) }
    const THREE = ctx.THREE, D = ctx.data, ix = index(D);
    const host = ctx.host;
    let S = null;   // editing state { t: customTrain, sel: index (0 = loco, 1..n = cars, n+1 = rear), editing: bool, mode: 'passenger'|'freight' }
    let R = null;   // preview renderer bundle
    const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
    const esc = (s) => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const liveryName = (id) => (D.liveries[id] && D.liveries[id].name) || id;
    const locos = D.locos.filter(x => x.builder !== false);
    const coaches = D.coaches.filter(x => x.builder !== false), wagons = D.wagons.filter(x => x.builder !== false);
    injectCss();
    host.innerHTML = '';
    const wrap = el('div', 'tb-wrap');
    wrap.innerHTML = `
      <div class="scr-head tb-head">
        <button class="mbtn btn-slate tb-back" id="tbBack">← Back</button>
        <h2 id="tbTitle">🛠️ Train Builder</h2>
        <span class="tb-hint">Original procedural models · fictional numbers</span>
      </div>
      <div class="tb-grid">
        <div class="tb-left">
          <div class="tb-preview"><canvas id="tbCanvas"></canvas><div class="tb-pv-label" id="tbPvLabel"></div>
            <div class="tb-pv-btns"><button class="tb-ibtn" id="tbPrev" aria-label="Previous vehicle">‹</button><button class="tb-ibtn" id="tbNext" aria-label="Next vehicle">›</button></div></div>
          <canvas id="tbStrip" class="tb-strip" aria-label="Train composition"></canvas>
          <div class="tb-stats" id="tbStats"></div>
          <div class="tb-msgs" id="tbMsgs" role="status" aria-live="polite"></div>
        </div>
        <div class="tb-right">
          <label class="tb-row"><span>Name</span><input id="tbName" maxlength="${NAME_MAX}" autocomplete="off"></label>
          <label class="tb-row"><span>Start from</span><select id="tbFrom"><option value="">— keep current —</option></select></label>
          <div class="tb-row"><span>Type</span><div class="tb-seg" id="tbMode"><button data-m="passenger">👥 Passenger</button><button data-m="freight">📦 Freight</button></div></div>
          <label class="tb-row"><span>Locomotive</span><select id="tbLoco"></select></label>
          <label class="tb-row"><span>Loco livery</span><select id="tbLocoLiv"></select></label>
          <label class="tb-row tb-chk"><input type="checkbox" id="tbRear"><span>Second loco at the rear (push-pull)</span></label>
          <div class="tb-row"><span>Add vehicles</span><div class="tb-add"><select id="tbCarType"></select><select id="tbCarLiv"></select><input id="tbCarN" type="number" min="1" max="45" value="1" aria-label="How many"><button class="mbtn tb-addbtn" id="tbAdd">＋ Add</button></div></div>
          <div class="tb-row"><span>Livery for all</span><div class="tb-add"><select id="tbAllLiv"></select><button class="mbtn btn-slate" id="tbAllApply">Apply</button></div></div>
          <div class="tb-list" id="tbList"></div>
          <div class="tb-actions">
            <button class="mbtn btn-slate" id="tbDelete">🗑 Delete</button>
            <button class="mbtn btn-slate" id="tbSave">💾 Save</button>
            <button class="mbtn tb-primary" id="tbDrive">✅ Save &amp; select</button>
          </div>
        </div>
      </div>`;
    host.appendChild(wrap);
    const $ = (id) => wrap.querySelector('#' + id);
    // static selects
    locos.forEach(l => $('tbLoco').appendChild(new Option(l.name + ' · ' + l.traction + ' · ' + l.maxKmh + ' km/h', l.id)));
    Object.keys(D.predefined).forEach(k => { const P = D.predefined[k]; if (P.loco) $('tbFrom').appendChild(new Option((ctx.predefinedNames && ctx.predefinedNames[k]) || k, k)); });

    function vehicles() { const t = S.t, a = [{ role: 'loco', ref: t.loco }]; t.cars.forEach((c, i) => a.push({ role: 'car', ref: c, i })); if (t.rearLoco) a.push({ role: 'rear', ref: t.rearLoco }); return a; }
    function val() { return validateConsist(D, S.t, { platformM: ctx.platformCats ? ctx.platformCats.major[0] : 0 }); }
    function fillCarTypes() {
      const list = S.mode === 'freight' ? wagons : coaches, sel = $('tbCarType'), cur = sel.value;
      sel.innerHTML = ''; list.forEach(x => sel.appendChild(new Option(x.name, x.id)));
      if (list.some(x => x.id === cur)) sel.value = cur;
      fillCarLiv();
      const all = $('tbAllLiv'); all.innerHTML = '';
      const livs = new Set(); list.forEach(x => (x.liveries || []).forEach(l => livs.add(l)));
      livs.forEach(l => all.appendChild(new Option(liveryName(l), l)));
    }
    function fillCarLiv() { const s = ix.get($('tbCarType').value), sel = $('tbCarLiv'); sel.innerHTML = ''; if (s) s.liveries.forEach(l => sel.appendChild(new Option(liveryName(l), l))); }
    function fillLocoLiv() { const s = ix.get(S.t.loco.id), sel = $('tbLocoLiv'); sel.innerHTML = ''; s.liveries.forEach(l => sel.appendChild(new Option(liveryName(l), l))); sel.value = S.t.loco.livery; }
    function render() {
      const t = S.t, v = val(), ve = vehicles();
      if (S.sel >= ve.length) S.sel = ve.length - 1;
      $('tbTitle').textContent = S.editing ? '🛠️ Edit train' : '🛠️ Train Builder';
      if (document.activeElement !== $('tbName')) $('tbName').value = t.name;
      $('tbLoco').value = t.loco.id; fillLocoLiv();
      $('tbRear').checked = !!t.rearLoco;
      wrap.querySelectorAll('#tbMode button').forEach(b => b.classList.toggle('on', b.dataset.m === S.mode));
      $('tbDelete').style.display = S.editing ? '' : 'none';
      // list
      const L = $('tbList'); L.innerHTML = '';
      ve.forEach((x, k) => {
        const s = ix.get(x.ref.id);
        const row = el('div', 'tb-item' + (k === S.sel ? ' sel' : ''));
        row.setAttribute('role', 'button'); row.tabIndex = 0;
        const sw = D.liveries[x.ref.livery] || {};
        row.innerHTML = `<span class="tb-sw" style="background:${esc(sw.body || '#888')};border-color:${esc(sw.band || '#444')}"></span>
          <span class="tb-nm">${k + 1}. ${esc(s ? s.name : x.ref.id)}${x.role === 'rear' ? ' (rear)' : ''}</span>`;
        if (x.role === 'car') {
          const lv = el('select', 'tb-liv'); s.liveries.forEach(l => lv.appendChild(new Option(liveryName(l), l))); lv.value = x.ref.livery;
          lv.addEventListener('change', (e) => { x.ref.livery = lv.value; changed(); e.stopPropagation(); });
          lv.addEventListener('click', e => e.stopPropagation());
          row.appendChild(lv);
          [['↑', -1, 'Move up'], ['↓', 1, 'Move down']].forEach(([txt, d, lab]) => { const b = el('button', 'tb-ibtn', txt); b.setAttribute('aria-label', lab); b.addEventListener('click', (e) => { e.stopPropagation(); move(x.i, d); }); row.appendChild(b); });
          const dup = el('button', 'tb-ibtn', '⧉'); dup.setAttribute('aria-label', 'Duplicate'); dup.addEventListener('click', (e) => { e.stopPropagation(); t.cars.splice(x.i + 1, 0, Object.assign({}, x.ref)); S.sel = x.i + 2; changed(); }); row.appendChild(dup);
          const del = el('button', 'tb-ibtn tb-del', '✕'); del.setAttribute('aria-label', 'Remove'); del.addEventListener('click', (e) => { e.stopPropagation(); t.cars.splice(x.i, 1); changed(); }); row.appendChild(del);
        }
        row.addEventListener('click', () => { S.sel = k; render(); });
        L.appendChild(row);
      });
      // stats & messages
      const spec = v.ok ? specFor(t, D) : null;
      const cats = ctx.platformCats || {};
      const fit = Object.keys(cats).map(k => `<span class="${v.lengthM <= cats[k][1] ? 'ok' : 'no'}">${k} ${cats[k][1]} m ${v.lengthM <= cats[k][1] ? '✓' : '✗'}</span>`).join(' ');
      $('tbStats').innerHTML = `<b>${v.vehicles}</b> vehicles · <b>${v.lengthM}</b> m` + (spec ? ` · top ${Math.round(spec.max * 3.6)} km/h · ${spec.massT} t · accel ${spec.accel}` : '') + `<div class="tb-fit">Platform fit (shortest platform of each class): ${fit}</div>`;
      $('tbMsgs').innerHTML = v.errors.map(m => `<div class="err">⛔ ${esc(m)}</div>`).join('') + v.warnings.map(m => `<div class="warn">⚠️ ${esc(m)}</div>`).join('') + (v.ok && !v.warnings.length ? '<div class="good">✅ Ready to drive</div>' : '');
      $('tbSave').disabled = $('tbDrive').disabled = !v.ok;
      drawStrip();
      showVehicle();
    }
    function changed() { render(); }
    function move(i, d) { const c = S.t.cars, j = i + d; if (j < 0 || j >= c.length) return; const tmp = c[i]; c[i] = c[j]; c[j] = tmp; S.sel = j + 1; render(); }
    // ---- composition strip (2D): whole train, clickable
    function drawStrip() {
      const cv = $('tbStrip'), dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = cv.clientWidth || 300, h = 46;
      cv.width = w * dpr; cv.height = h * dpr;
      const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
      const ve = vehicles(), lens = ve.map(x => ix.get(x.ref.id).len), tot = lens.reduce((a, b) => a + b, 0) + GAP * (ve.length - 1);
      const k = (w - 8) / Math.max(tot, 60);
      let x = 4; S._hit = [];
      ve.forEach((v, i) => {
        const s = ix.get(v.ref.id), L = D.liveries[v.ref.livery] || {}, wv = Math.max(2, lens[i] * k);
        c.fillStyle = L.body || '#888'; c.fillRect(x, 10, wv, 22);
        c.fillStyle = L.band || '#ccc'; c.fillRect(x, 18, wv, 5);
        if (s.kind === 'loco') { c.fillStyle = '#0f172a'; c.fillRect(v.role === 'rear' ? x : x + wv - Math.min(4, wv / 3), 12, Math.min(4, wv / 3), 6); }
        if (i === S.sel) { c.strokeStyle = '#ffd94d'; c.lineWidth = 2; c.strokeRect(x - 1, 8, wv + 2, 26); }
        c.fillStyle = '#1f2937'; c.fillRect(x + 1, 33, wv - 2, 3);
        S._hit.push([x, x + wv, i]);
        x += wv + GAP * k;
      });
      c.fillStyle = '#93c5fd'; c.font = '10px sans-serif'; c.fillText('◀ rear', 4, 45); c.textAlign = 'right'; c.fillText('front ▶ (tap a vehicle)', w - 4, 45);
    }
    // ---- 3D preview (own small renderer; created on open, disposed on close)
    function ensureRenderer() {
      if (R) return R;
      const cv = $('tbCanvas');
      let renderer;
      try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: false, powerPreference: 'low-power' }); }
      catch (e) { $('tbPvLabel').textContent = '3D preview unavailable on this device'; R = { failed: true }; return R; }
      renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
      renderer.outputEncoding = THREE.sRGBEncoding;
      const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1b2a3d); scene.fog = new THREE.Fog(0x1b2a3d, 30, 90);
      scene.add(new THREE.HemisphereLight(0xdfeaff, 0x3a3326, 0.95));
      const sun = new THREE.DirectionalLight(0xffffff, 0.85); sun.position.set(6, 10, 8); scene.add(sun);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshLambertMaterial({ color: 0x4a4f55 })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
      const railM = new THREE.MeshLambertMaterial({ color: 0xa8adb5 }), slM = new THREE.MeshLambertMaterial({ color: 0x6b5a48 });
      [-0.838, 0.838].forEach(x => { const r = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 90), railM); r.position.set(x, 0.28, 0); scene.add(r); });
      const slG = new THREE.BoxGeometry(2.6, 0.18, 0.26);
      for (let z = -45; z <= 45; z += 0.65) { const sl = new THREE.Mesh(slG, slM); sl.position.set(0, 0.12, z); scene.add(sl); }
      const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
      R = { renderer, scene, cam, holder: new THREE.Group(), yaw: 0.75, pitch: 0.18, dist: 24, auto: true, obj: null, objKey: '', raf: 0, own: [ground, railM, slM] };
      R.holder.position.y = 0.345; scene.add(R.holder);
      // orbit (pointer)
      let drag = null;
      cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: R.yaw, pitch: R.pitch }; R.auto = false; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => { if (!drag) return; R.yaw = drag.yaw - (e.clientX - drag.x) * 0.01; R.pitch = Math.max(-0.05, Math.min(1.2, drag.pitch + (e.clientY - drag.y) * 0.006)); });
      cv.addEventListener('pointerup', () => { drag = null; });
      cv.addEventListener('wheel', (e) => { R.dist = Math.max(8, Math.min(40, R.dist + e.deltaY * 0.02)); e.preventDefault(); }, { passive: false });
      return R;
    }
    function showVehicle() {
      const ve = vehicles(), v = ve[S.sel]; if (!v) return;
      const s = ix.get(v.ref.id);
      $('tbPvLabel').textContent = (S.sel + 1) + '/' + ve.length + ' · ' + s.name + ' · ' + liveryName(v.ref.livery) + ' · ' + s.len + ' m';
      const B = ensureRenderer(); if (B.failed) return;
      const key = v.ref.id + '|' + v.ref.livery + '|' + (v.role === 'rear');
      if (B.objKey === key) return;
      if (B.obj) B.holder.remove(B.obj);   // geometry / materials are shared stock templates: never disposed here
      try { B.obj = ctx.stock.build(v.ref.id, { livery: v.ref.livery, flip: v.role === 'rear', variant: v.i || 0 }); }
      catch (e) { B.obj = null; $('tbPvLabel').textContent += ' (preview failed)'; }
      if (B.obj) { B.obj.traverse(o => { if (o.isSprite || (o.userData && o.userData.cabHide && o.isMesh === false)) o.visible = false; }); if (B.obj.userData.beam) B.obj.userData.beam.visible = false; B.holder.add(B.obj); }
      B.objKey = key; B.dist = Math.max(14, s.len * 1.25);
    }
    function loop() {
      if (!R || R.failed) return;
      if (host.offsetParent === null) { close(); return; }   // screen hidden by any route -> free the GPU context
      R.raf = requestAnimationFrame(loop);
      const cv = R.renderer.domElement, w = cv.clientWidth | 0, h = cv.clientHeight | 0;
      if (w && h && (cv.width !== Math.floor(w * R.renderer.getPixelRatio()) || cv.height !== Math.floor(h * R.renderer.getPixelRatio()))) { R.renderer.setSize(w, h, false); R.cam.aspect = w / h; R.cam.updateProjectionMatrix(); }
      if (R.auto) R.yaw += 0.004;
      const d = R.dist; R.cam.position.set(Math.sin(R.yaw) * Math.cos(R.pitch) * d, 1.6 + Math.sin(R.pitch) * d, Math.cos(R.yaw) * Math.cos(R.pitch) * d);
      R.cam.lookAt(0, 2.0, 0);
      R.renderer.render(R.scene, R.cam);
    }
    function disposeRenderer() {
      if (!R) return;
      if (R.raf) cancelAnimationFrame(R.raf);
      if (!R.failed) {
        if (R.obj) R.holder.remove(R.obj);
        R.scene.traverse(o => { if (o.isMesh && R.own.indexOf(o.material) >= 0) o.geometry.dispose(); });
        R.own.forEach(o => { if (o.dispose) o.dispose(); if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
        R.renderer.dispose();
        try { R.renderer.forceContextLoss(); } catch (e) { /* ignore */ }
      }
      R = null;
    }
    // ---- events
    $('tbBack').addEventListener('click', () => { close(); ctx.onBack(); });
    $('tbName').addEventListener('input', () => { S.t.name = cleanName($('tbName').value) || ''; });
    $('tbName').addEventListener('blur', () => { S.t.name = cleanName($('tbName').value) || 'My train'; render(); });
    $('tbFrom').addEventListener('change', () => { const k = $('tbFrom').value; if (!k) return; const t = fromPredefined(k, D, S.t.name); if (t) { t.id = S.t.id; S.t = t; S.mode = t.cars.some(c => ix.get(c.id).kind === 'wagon') ? 'freight' : 'passenger'; S.sel = 0; fillCarTypes(); render(); } $('tbFrom').value = ''; });
    wrap.querySelectorAll('#tbMode button').forEach(b => b.addEventListener('click', () => { S.mode = b.dataset.m; fillCarTypes(); render(); }));
    $('tbLoco').addEventListener('change', () => { const s = ix.get($('tbLoco').value); S.t.loco = { id: s.id, livery: s.livery }; render(); });
    $('tbLocoLiv').addEventListener('change', () => { S.t.loco.livery = $('tbLocoLiv').value; render(); });
    $('tbRear').addEventListener('change', () => { if ($('tbRear').checked) S.t.rearLoco = Object.assign({}, S.t.loco); else delete S.t.rearLoco; render(); });
    $('tbCarType').addEventListener('change', fillCarLiv);
    $('tbAdd').addEventListener('click', () => {
      const s = ix.get($('tbCarType').value); if (!s) return;
      const n = Math.max(1, Math.min(45, parseInt($('tbCarN').value, 10) || 1));
      for (let k = 0; k < n; k++) S.t.cars.push({ id: s.id, livery: $('tbCarLiv').value || s.livery });
      S.sel = S.t.cars.length; render();
    });
    $('tbAllApply').addEventListener('click', () => { const l = $('tbAllLiv').value; let n = 0; S.t.cars.forEach(c => { const s = ix.get(c.id); if (s.liveries.indexOf(l) >= 0) { c.livery = l; n++; } }); if (ctx.msg) ctx.msg('Livery applied to ' + n + ' vehicle' + (n === 1 ? '' : 's')); render(); });
    $('tbPrev').addEventListener('click', () => { S.sel = Math.max(0, S.sel - 1); render(); });
    $('tbNext').addEventListener('click', () => { S.sel = Math.min(vehicles().length - 1, S.sel + 1); render(); });
    $('tbStrip').addEventListener('click', (e) => { const r = $('tbStrip').getBoundingClientRect(), x = e.clientX - r.left; const h = (S._hit || []).find(q => x >= q[0] - 2 && x <= q[1] + 2); if (h) { S.sel = h[2]; render(); } });
    function commit(drive) {
      S.t.name = cleanName($('tbName').value) || 'My train';
      const v = val(); if (!v.ok) { render(); return false; }
      const sv = ctx.save(); if (!Array.isArray(sv.customTrains)) sv.customTrains = [];
      const i = sv.customTrains.findIndex(x => x && x.id === S.t.id);
      if (i < 0 && sv.customTrains.length >= MAX_SAVED) { if (ctx.msg) ctx.msg('⛔ You can keep up to ' + MAX_SAVED + ' custom trains — delete one first'); return false; }
      const copy = JSON.parse(JSON.stringify(S.t));
      if (i >= 0) sv.customTrains[i] = copy; else sv.customTrains.push(copy);
      ctx.persist();
      S.editing = true;
      ctx.onSaved(copy, !!drive);
      return true;
    }
    $('tbSave').addEventListener('click', () => { if (commit(false) && ctx.msg) ctx.msg('💾 Saved "' + S.t.name + '"'); render(); });
    $('tbDrive').addEventListener('click', () => { if (commit(true)) close(); });
    $('tbDelete').addEventListener('click', () => {
      if (!S.editing) return;
      if (!window.confirm('Delete "' + S.t.name + '"?')) return;
      const sv = ctx.save(); sv.customTrains = (sv.customTrains || []).filter(x => x && x.id !== S.t.id);
      ctx.persist(); ctx.onDeleted && ctx.onDeleted(S.t.id); close(); ctx.onBack();
    });
    window.addEventListener('resize', () => { if (S && host.offsetParent) drawStrip(); });
    // ---- open / close
    function open(editId) {
      const sv = ctx.save();
      const ex = editId && (sv.customTrains || []).find(x => x && x.id === editId);
      const t = ex ? JSON.parse(JSON.stringify(ex)) : fromPredefined('wap4', D, 'My train ' + (((sv.customTrains || []).length) + 1));
      if (!ex) t.cars = t.cars.slice(0, 12);
      S = { t, sel: 0, closed: false, editing: !!ex, mode: t.cars.some(c => ix.get(c.id).kind === 'wagon') ? 'freight' : 'passenger' };
      fillCarTypes(); render();
      if (R && R.raf) cancelAnimationFrame(R.raf);
      if (R && !R.failed) R.raf = requestAnimationFrame(loop); else if (!R) { ensureRenderer(); showVehicle(); if (!R.failed) R.raf = requestAnimationFrame(loop); }
    }
    function close() { disposeRenderer(); if (S) S.closed = true; }
    return {
      open, close, isOpen: () => !!(S && !S.closed && host.offsetParent !== null),
      state: () => S && { t: JSON.parse(JSON.stringify(S.t)), sel: S.sel, editing: S.editing, mode: S.mode, validation: val(), preview: !!(R && !R.failed && R.obj), previewKey: R && R.objKey },
      // test hooks (same paths as the UI)
      setTrain: (t) => { S.t = JSON.parse(JSON.stringify(t)); S.sel = 0; fillCarTypes(); render(); return val(); },
      select: (k) => { S.sel = k; render(); return S.sel; },
      save: (drive) => commit(!!drive)
    };
  }

  function injectCss() {
    if (typeof document === 'undefined' || document.getElementById('tbCss')) return;
    const st = document.createElement('style'); st.id = 'tbCss';
    st.textContent = `
      #scrBuilder { background: linear-gradient(180deg, #0b1424 0%, #111d33 100%) !important; }   /* opaque: the 3D world is not rendered while the builder is open */
      #scrBuilder .tb-wrap { width: 100%; max-width: 1100px; }
      @media (max-width: 560px) { .tb-hint { display: none; } .tb-head h2 { font-size: 20px; } }
      .tb-head h2 { flex: 1; }
      .tb-hint { font-size: 11px; color: #93c5fd; }
      .tb-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 12px; align-items: start; }
      @media (max-width: 760px) { .tb-grid { grid-template-columns: 1fr; } }
      .tb-preview { position: relative; height: 230px; border-radius: 12px; overflow: hidden; background: #1b2a3d; border: 1px solid rgba(255,255,255,0.15); }
      @media (max-height: 480px) { .tb-preview { height: 150px; } }
      .tb-preview canvas { width: 100%; height: 100%; display: block; touch-action: none; }
      .tb-pv-label { position: absolute; left: 8px; top: 6px; right: 90px; font-size: 12px; color: #e2e8f0; text-shadow: 0 1px 2px #000; }
      .tb-pv-btns { position: absolute; right: 6px; top: 4px; display: flex; gap: 4px; }
      .tb-strip { width: 100%; height: 46px; display: block; margin-top: 6px; cursor: pointer; }
      .tb-stats { font-size: 12.5px; color: #e2e8f0; margin-top: 4px; }
      .tb-fit { font-size: 11px; color: #cbd5e1; margin-top: 3px; } .tb-fit .ok { color: #86efac; } .tb-fit .no { color: #fca5a5; }
      .tb-msgs { margin-top: 6px; font-size: 12.5px; display: grid; gap: 4px; }
      .tb-msgs .err { color: #fecaca; background: rgba(127,29,29,0.45); padding: 5px 8px; border-radius: 8px; }
      .tb-msgs .warn { color: #fde68a; background: rgba(120,80,0,0.35); padding: 5px 8px; border-radius: 8px; }
      .tb-msgs .good { color: #bbf7d0; background: rgba(20,83,45,0.45); padding: 5px 8px; border-radius: 8px; }
      .tb-right { display: grid; gap: 7px; }
      .tb-row { display: grid; grid-template-columns: 96px 1fr; gap: 8px; align-items: center; font-size: 12.5px; color: #cbd5e1; }
      .tb-row.tb-chk { grid-template-columns: 22px 1fr; }
      .tb-row input, .tb-row select, .tb-add select, .tb-add input, .tb-liv { min-height: 38px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.22); background: rgba(15,23,42,0.85); color: #f8fafc; padding: 4px 8px; font-size: 13px; min-width: 0; }
      .tb-add { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; } .tb-add select { flex: 1 1 105px; min-width: 0; } .tb-add input { width: 62px; flex: none; } .tb-add .mbtn { flex: 0 0 auto; min-height: 38px; padding: 6px 14px; }
      .tb-addbtn, .tb-primary { background: linear-gradient(180deg,#22c55e,#15803d) !important; }
      .tb-seg { display: flex; gap: 6px; } .tb-seg button { flex: 1; min-height: 38px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.08); color: #e2e8f0; font-weight: 700; }
      .tb-seg button.on { background: #1d4ed8; border-color: #93c5fd; }
      .tb-list { max-height: 260px; overflow: auto; display: grid; gap: 4px; padding-right: 2px; }
      .tb-item { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 8px; background: rgba(255,255,255,0.06); border: 1px solid transparent; font-size: 12.5px; color: #e2e8f0; min-height: 40px; flex-wrap: wrap; }
      .tb-item.sel { border-color: #ffd94d; background: rgba(255,217,77,0.12); }
      .tb-sw { width: 18px; height: 18px; border-radius: 4px; border: 3px solid; flex: none; }
      .tb-nm { flex: 1 1 120px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tb-liv { flex: 0 1 128px; max-width: 128px; min-height: 32px; font-size: 12px; }
      .tb-ibtn { min-width: 34px; min-height: 34px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.22); background: rgba(15,23,42,0.75); color: #f8fafc; font-size: 15px; }
      .tb-del { color: #fca5a5; }
      .tb-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; } .tb-actions .mbtn { min-height: 42px; }
      .tb-actions .mbtn:disabled { opacity: 0.45; }
      .card .tb-cbtns { display: flex; gap: 6px; margin-top: 6px; } .card .tb-cbtns button { min-height: 36px; padding: 4px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.25); background: rgba(255,255,255,0.1); color: #f8fafc; font-weight: 700; }
      .card.tb-newcard { border: 2px dashed #ffd94d; }
    `;
    document.head.appendChild(st);
  }

  return { sanitize, specFor, fromPredefined, newId, cleanName, mount, MAX_SAVED, NAME_MAX };
}));
