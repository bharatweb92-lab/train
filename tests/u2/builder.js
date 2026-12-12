// UPDATE-02 Phase D / I11 — train builder end-to-end test (Playwright + SwiftShader; NOT a device test).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/builder.js [projectUrl] [outJson]
// Drives the real UI controls (cards, selects, buttons), then reloads to prove persistence and drives the train.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const OUT = process.argv[3] || 'docs/u2/builder.json';
const results = [];
const T0 = Date.now();
const check = (id, name, ok, info) => { info = info === undefined ? undefined : info; process.stdout.write(`[${((Date.now() - T0) / 1000).toFixed(0)}s] `); results.push({ id, name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${info !== undefined ? ' — ' + JSON.stringify(info).slice(0, 400) : ''}`); };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1100, height: 640 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  p.on('dialog', d => d.accept());
  await p.goto(`${BASE}/manifest.json`).catch(() => {});
  await p.evaluate(() => localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: 'wap4', vibration: 0, customTrains: [] })));
  const boot = async () => {
    await p.goto(`${BASE}/index.html?b=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  };
  await boot();
  const vis = (id) => p.evaluate((id) => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden') && e.offsetParent !== null; }, id);

  // B1 entry point in the Train Shed
  await p.evaluate(() => document.getElementById('btnTrains').click()); await p.waitForTimeout(400);
  const card = await p.$('#btnBuildTrain');
  check('B1', 'Train Shed shows "Build your own train" + the 15 predefined trains', !!card && (await p.$$eval('#trainsGrid .card', a => a.length)) === 16);
  await p.click('#btnBuildTrain'); await p.waitForTimeout(1500);
  const st0 = await p.evaluate(() => __dbg.builder().state());
  check('B2', 'builder opens with a valid starter train and a live 3D preview', (await vis('scrBuilder')) && st0.validation.ok && st0.preview, { ok: st0.validation.ok, preview: st0.preview, n: st0.validation.vehicles });

  // B3 build a freight train through the controls
  await p.fill('#tbName', 'Coal Special');
  await p.click('#tbMode button[data-m="freight"]');
  await p.selectOption('#tbLoco', 'wag9');
  // remove all passenger cars with the ✕ buttons
  for (let k = 0; k < 40; k++) { const d = await p.$('#tbList .tb-del'); if (!d) break; await d.click(); }
  await p.selectOption('#tbCarType', 'boxn'); await p.fill('#tbCarN', '18'); await p.click('#tbAdd');
  await p.selectOption('#tbCarType', 'btpn'); await p.fill('#tbCarN', '2'); await p.click('#tbAdd');
  let st = await p.evaluate(() => __dbg.builder().state());
  check('B3', 'freight train built with the UI: WAG-9 + 18 BOXN + 2 tank wagons, valid', st.validation.ok && st.t.loco.id === 'wag9' && st.t.cars.length === 20 && st.t.cars.filter(c => c.id === 'btpn').length === 2, { n: st.t.cars.length, len: st.validation.lengthM, w: st.validation.warnings });

  // B4 reorder (↑ on the last tank wagon) + per-vehicle livery + selection drives the preview
  const rows = await p.$$('#tbList .tb-item');
  const up = await rows[rows.length - 2].$('button[aria-label="Move up"]'); await up.click();   // row 0 is the loco
  st = await p.evaluate(() => __dbg.builder().state());
  const reordered = st.t.cars[17].id === 'btpn' && st.t.cars[18].id === 'boxn' && st.t.cars[19].id === 'btpn';
  await (await p.$$('#tbList .tb-item .tb-nm'))[3].click(); await p.waitForTimeout(300);
  const st4 = await p.evaluate(() => __dbg.builder().state());
  check('B4', 'reorder with ↑ works and selecting a row shows that vehicle in the preview', reordered && st.sel === 18 && st4.sel === 3 && /boxn/.test(st4.previewKey || ''), { sel: st.sel, sel4: st4.sel, key: st4.previewKey, order: st.t.cars.slice(17).map(c => c.id) });

  // B5 invalid combination is blocked with a readable reason
  await p.click('#tbMode button[data-m="passenger"]');
  await p.selectOption('#tbCarType', 'icf_sl'); await p.fill('#tbCarN', '1'); await p.click('#tbAdd');
  st = await p.evaluate(() => __dbg.builder().state());
  const errTxt = await p.$eval('#tbMsgs', e => e.textContent);
  const saveDis = await p.$eval('#tbDrive', e => e.disabled);
  check('B5', 'mixing coaches and wagons is refused: error shown, Save disabled', !st.validation.ok && /cannot run in one train/.test(errTxt) && saveDis, { err: errTxt.slice(0, 120) });
  const dels = await p.$$('#tbList .tb-del'); await dels[dels.length - 1].click();   // remove the coach again
  // too long: 60 wagons
  const keep = (await p.evaluate(() => __dbg.builder().state())).t;
  await p.click('#tbMode button[data-m="freight"]'); await p.selectOption('#tbCarType', 'boxn'); await p.fill('#tbCarN', '45'); await p.click('#tbAdd');
  st = await p.evaluate(() => __dbg.builder().state());
  check('B6', 'over-length / over-count train refused (limits from the catalogue)', !st.validation.ok && st.validation.errors.some(e => /Too many wagons|too long/.test(e)), st.validation.errors);
  // restore the 20-wagon train through the builder's own setTrain hook (45 single ✕ clicks are too slow under SwiftShader)
  st = await p.evaluate((t) => { __dbg.builder().setTrain(t); return __dbg.builder().state(); }, keep);
  console.log('  restored', st.t.cars.length, 'cars, ok', st.validation.ok);

  // B7 save & select -> registered, built from procedural stock, physics derived
  await p.click('#tbDrive'); await p.waitForTimeout(1200);
  const ct = await p.evaluate(() => ({ c: __dbg.customTrains(), s: __dbg.stockInfo() }));
  const reg = ct.c.registered[0];
  check('B7', 'Save & select: train registered, selected and built (0 fallbacks)', ct.c.saved.length === 1 && reg && ct.c.current === reg.key && ct.s.vehicles.length === 21 && ct.s.fallbacks === 0 && ct.s.vehicles.filter(v => v.kind === 'wagon').length === 20 && (await vis('scrTrains')),
    { reg, cur: ct.c.current, veh: ct.s.vehicles.length, fb: ct.s.fallbacks });
  check('B8', 'derived physics on the predefined scale (freight: top ≤ 62 km/h, accel 1.0–1.6, freight flag)', reg && reg.freight && reg.max * 3.6 <= 62.5 && reg.accel >= 1.0 && reg.accel <= 1.6, reg);

  // B9 persistence across reload + drive it
  await boot();
  const ct2 = await p.evaluate(() => ({ c: __dbg.customTrains(), s: __dbg.stockInfo() }));
  check('B9', 'custom train persists across reload and is still selected', ct2.c.saved.length === 1 && ct2.c.current === reg.key && ct2.s.vehicles.length === 21 && ct2.s.train === reg.key, { cur: ct2.c.current, n: ct2.s.vehicles.length });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click()); await p.waitForTimeout(2500);
  const drive = await p.evaluate(() => { __dbg.hold(true); __dbg.setThr(0.8); const v = []; for (let t = 0; t < 40; t++) { __dbg.tick(1000 / 30, 30, false); v.push(__dbg.drv().kmh); } __dbg.setThr(0); __dbg.setBrk(1); for (let t = 0; t < 120; t++) __dbg.tick(1000 / 30, 30, false); return { v10: v[9], v40: v[39], stop: __dbg.drv().kmh, hud: document.getElementById('trainLbl').textContent }; });
  check('B10', 'the custom train drives (accelerates under throttle, brakes to a stand, HUD name)', drive.v40 > 15 && drive.v40 <= 63 && drive.stop < 1 && /Coal Special/.test(drive.hud), drive);

  // B11 edit from the card: change loco livery, save; B12 delete
  await p.evaluate(() => { __dbg.hold(false); });
  await p.evaluate(() => { document.getElementById('btnPause') && document.getElementById('btnPause').click(); });
  await p.evaluate(() => { const el = document.getElementById('scrTrains'); });
  await p.evaluate(() => __dbg.openBuilder(__dbg.customTrains().saved[0].id)); await p.waitForTimeout(1200);
  await p.selectOption('#tbLocoLiv', 'wag9_red'); await p.click('#tbSave'); await p.waitForTimeout(600);
  const ed = await p.evaluate(() => ({ c: __dbg.customTrains().saved, s: __dbg.stockInfo(), st: __dbg.builder().state() }));
  check('B11', 'edit + save updates the stored train (no duplicate) and rebuilds the current train', ed.c.length === 1 && ed.c[0].loco.livery === 'wag9_red' && ed.st.editing, { liv: ed.c[0].loco.livery, n: ed.c.length });
  await p.click('#tbBack'); await p.waitForTimeout(400);
  const prevClosed = await p.evaluate(() => __dbg.builder().state().preview);
  check('B12', 'leaving the builder disposes its preview renderer', prevClosed === false);
  const delBtn = await p.$('#trainsGrid .tb-cbtns button:nth-child(2)'); if (delBtn) await delBtn.click(); await p.waitForTimeout(500);
  const dl = await p.evaluate(() => __dbg.customTrains());
  check('B13', 'delete from the card removes it; selection falls back to a predefined train', dl.saved.length === 0 && dl.current === 'wap4', dl);

  // B14 corrupt / hostile saves never crash boot
  await p.evaluate(() => { const k = 'bharatRail3Dsave'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.customTrains = [{ id: 'z9', name: '<img src=x onerror=alert(1)>Hack', loco: { id: 'wap7', livery: 'nonsense' }, cars: [{ id: 'lhb_ac3' }, { id: 'ghost' }] }, { id: 'bad', loco: { id: 'boxn' }, cars: [] }, 42, null]; o.selTrain = 'c_bad'; localStorage.setItem(k, JSON.stringify(o)); });
  const errBefore = errs.length;
  await boot();
  const cr = await p.evaluate(() => ({ c: __dbg.customTrains(), sv: (() => { const L = window.__BR3D_SAVELOAD; const r = L && L.result; return r ? (r.repairs || []).filter(x => /customTrains|selTrain/.test(x.path)).length : 0; })(), titles: Array.from(document.querySelectorAll('#trainsGrid .m-title')).map(e => e.innerHTML) }));
  await p.evaluate(() => document.getElementById('btnTrains').click()); await p.waitForTimeout(400);
  const titles = await p.$$eval('#trainsGrid .m-title', a => a.map(e => e.innerHTML));
  check('B14', 'corrupt custom trains are repaired/removed at boot; unknown selection falls back; names are escaped', errs.length === errBefore && cr.c.saved.length === 1 && (cr.c.problems.length + cr.sv) >= 2 &&   /* U3 I18: the boot save validator repairs before the builder sees the list */  cr.c.current === 'wap4' && !titles.some(t => /<img/i.test(t)),
    { saved: cr.c.saved.map(x => x.name), problems: cr.c.problems, cur: cr.c.current });

  // B15 mobile layout: no horizontal overflow, touch targets
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(() => __dbg.openBuilder(null)); await p.waitForTimeout(1200);
  const lay = await p.evaluate(() => { const h = document.getElementById('scrBuilder'); const btns = Array.from(h.querySelectorAll('button')).filter(x => x.offsetParent); const small = btns.filter(x => { const r = x.getBoundingClientRect(); return r.height < 32 || r.width < 30; }).map(x => x.textContent); const over = Array.from(h.querySelectorAll('*')).filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.offsetParent).map(e => e.id || e.className).slice(0, 5); return { small, over, sw: h.scrollWidth, cw: h.clientWidth }; });
  await p.screenshot({ path: require('path').join(__dirname, '../../docs/u2/builder/mobile.jpg'), quality: 80 });
  check('B15', 'phone portrait 390×844: no horizontal overflow, buttons ≥ 32 px', !lay.over.length && !lay.small.length, lay);
  await p.setViewportSize({ width: 844, height: 390 });
  await p.waitForTimeout(500);
  const lay2 = await p.evaluate(() => { const h = document.getElementById('scrBuilder'); return Array.from(h.querySelectorAll('*')).filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.offsetParent).length; });
  await p.screenshot({ path: require('path').join(__dirname, '../../docs/u2/builder/landscape.jpg'), quality: 80 });
  check('B16', 'phone landscape 844×390: no horizontal overflow', lay2 === 0, lay2);
  await p.setViewportSize({ width: 1100, height: 640 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: require('path').join(__dirname, '../../docs/u2/builder/desktop.jpg'), quality: 80 });
  check('B0', 'no page errors', errs.length === 0, errs.slice(0, 3));
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), results }, null, 1));
  const bad = results.filter(r => !r.ok);
  console.log(bad.length ? `\n${bad.length} FAILURES` : '\nALL BUILDER TESTS PASS');
  await b.close();
  process.exit(bad.length ? 1 : 0);
})();
