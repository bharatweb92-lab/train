// UPDATE-02 I09 — interiors & cab acceptance test.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/interiors.js [baseUrl] [trainIds] [shotDir] [jsonOut]
//   defaults: http://localhost:8000/bharat-rail-3d  wap4,vande,steam,wag9  docs/u2/after-int  docs/u2/interiors.json
// One fresh browser context per train (the train is selected through the save, the same way a returning player
// starts); at most ~4 trains per run on the 2 GB sandbox. Checks:
//   I1 interior is lazy: nothing built until an inside view is used; built once, cached template
//   I2 passenger trains get the family layout from the catalogue; freight gets none (cam 7/8 skipped by cycleCamera)
//   I3 passengers seated < seats; no seat within reach of a camera eye (checked by the builder) — reported
//   I4 cab is lazy, family cab layout, camera sits at the cab eye; camera.near 0.25 inside, restored outside
//   I5 cab live data follows the train (speed, throttle, brake, emergency)
//   I6 every sub-view (cab 3, interior 3, window 2) moves the camera to a distinct place
//   I7 render cost of inside views vs chase (SwiftShader: relative numbers only)
//   I8 no page errors / interior warnings
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const IDS = (process.argv[3] || 'wap4,vande,steam,wag9').split(',');
const SHOTS = process.argv[4] || path.join(__dirname, '../../docs/u2/after-int');
const JSON_OUT = process.argv[5] || path.join(__dirname, '../../docs/u2/interiors.json');
// expected layouts — from data/rolling-stock.json (coach stock -> layout, loco -> cabLayout)
const EXPECT = {
  wap4: { layout: 'icf_general', cab: 'cab.classic' }, vande: { layout: 'mu_chair', cab: 'cab.mu' },
  rajdhani: { layout: 'lhb_ac3', cab: 'cab.modern' }, shatabdi: { layout: 'chair', cab: 'cab.aero' },
  duronto: { layout: 'lhb_ac3', cab: 'cab.modern' }, emu: { layout: 'mu_general', cab: 'cab.mu' },
  wdm3a: { layout: 'icf_general', cab: 'cab.hood' }, steam: { layout: 'lhb_ac1', cab: 'cab.steam' },
  maharaja: { layout: 'lhb_ac1', cab: 'cab.modern' }, wag9: { layout: null, cab: 'cab.modern', freight: true },
};

let fails = 0;
const lines = [];
function check(ok, name, detail) { const l = (ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' — ' + detail : ''); lines.push(l); console.log(l); if (!ok) fails++; }

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const result = { base: BASE, date: new Date().toISOString(), trains: {} };
  const errs = [];
  for (const id of IDS) {
    const ex = EXPECT[id] || {};
    const ctx = await b.newContext({ viewport: { width: 960, height: 540 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(id + ': ' + String(e).slice(0, 300)));
    p.on('console', m => { if ((m.type() === 'warning' || m.type() === 'error') && /interiors|\[stock/.test(m.text())) errs.push(id + ' warn: ' + m.text().slice(0, 200)); });
    await p.goto(BASE + '/manifest.json', { timeout: 120000 }).catch(() => {});
    await p.evaluate((id) => localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: id, vibration: 0 })), id);
    await p.goto(`${BASE}/index.html?q=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.waitForFunction(() => { const l = document.getElementById('loadScreen'); return !l || l.classList.contains('done'); }, null, { timeout: 60000 });
    await p.waitForTimeout(1200);
    await p.evaluate(() => document.getElementById('btnFreeDrive').click());
    await p.waitForTimeout(2500);
    await p.evaluate(() => { __dbg.hold(true); __dbg.sPos = 3200; __dbg.speed = 0; __dbg.camMode = 0; __dbg.tick(16, 30, false); });
    const R = { train: await p.evaluate(() => __dbg.stockInfo().train) };
    check(R.train === id, `${id}: train selected from save`, R.train);

    // I1 / I4 lazy
    const pre = await p.evaluate(() => __dbg.interiorInfo());
    check(!pre.built && (ex.freight ? !pre.pending : pre.pending), `${id}: I1 coach interior not built in chase view`, `built ${pre.built} pending ${pre.pending}`);
    check(pre.cabPending === true && (!pre.cab || !pre.cab.visible), `${id}: I4 cab not built in chase view`, `cabPending ${pre.cabPending}`);
    const nearOut = pre.near;

    // I4 cab + I6 cab sub-views
    const cabPos = [];
    for (let sub = 0; sub < 3; sub++) {
      const r = await p.evaluate((sub) => { __dbg.camMode = 1; __dbg.setSubView(1, sub); __dbg.speed = 12; for (let k = 0; k < 10; k++) __dbg.tick(33, 3, true); return { info: __dbg.interiorInfo(), rel: __dbg.camRel() }; }, sub);
      cabPos.push(r.rel);
      if (sub === 0) {
        const c = r.info.cab || {};
        R.cab = { layout: c.layout, meshes: c.meshes, eye: c.geom && { y: c.geom.eyeY, z: +c.geom.eyeZ.toFixed(2), x: c.geom.driverX } };
        check(c.layout === ex.cab && !c.legacy && c.visible, `${id}: I4 cab layout`, `${c.layout} (expect ${ex.cab}), meshes ${c.meshes}`);
        check(Math.abs(r.info.near - 0.25) < 1e-6, `${id}: I4 camera.near inside cab`, r.info.near);
        const g = c.geom || {};
        const d = Math.hypot(r.rel.y - g.eyeY, r.rel.z - g.eyeZ);
        check(d < 0.35, `${id}: I4 camera at the driver eye`, `cam local (${r.rel.x.toFixed(2)}, ${r.rel.y.toFixed(2)}, ${r.rel.z.toFixed(2)}) vs eye y ${g.eyeY} z ${g.eyeZ && g.eyeZ.toFixed(2)} → ${d.toFixed(2)} m`);
        await p.screenshot({ path: `${SHOTS}/${id}-cab-driver.jpg`, quality: 80, timeout: 120000 });
      }
      if (sub === 2) await p.screenshot({ path: `${SHOTS}/${id}-cab-back.jpg`, quality: 80, timeout: 120000 });
    }
    const dist = (a, q) => Math.hypot(a.x - q.x, a.y - q.y, a.z - q.z);
    check(dist(cabPos[0], cabPos[1]) > 0.6 &&   // MU cabs are narrower (Vande seats 0.77 m apart)
      Math.sign(cabPos[0].x) !== Math.sign(cabPos[1].x), `${id}: I6 cab driver / assistant seats differ`, `${dist(cabPos[0], cabPos[1]).toFixed(2)} m`);

    // I5 live cab data
    const live = await p.evaluate(() => {
      const out = [];
      __dbg.camMode = 1; __dbg.setSubView(1, 0);
      __dbg.speed = 5; __dbg.setThr(0); __dbg.setBrk(0); __dbg.tick(33, 3, true); out.push(Object.assign(__dbg.cabState(), { d: __dbg.drv() }));
      __dbg.speed = 20; __dbg.setThr(0.75); __dbg.tick(33, 3, true); out.push(Object.assign(__dbg.cabState(), { d: __dbg.drv() }));
      __dbg.setThr(0); __dbg.setBrk(0.6); __dbg.tick(33, 3, true); out.push(Object.assign(__dbg.cabState(), { d: __dbg.drv() }));
      __dbg.setBrk(0); __dbg.speed = 12; __dbg.tick(33, 3, true);
      return out.map(s => ({ kmh: +s.kmh.toFixed(1), thr: +s.thr.toFixed(2), brk: +s.brk.toFixed(2), sig: s.sig, next: s.next, nextD: s.nextD, lim: Math.round(s.lim), same: Math.abs(s.thr - (s.d.mode === 'assist' ? s.d.assistPct : s.d.thr)) < 1e-6 && Math.abs(s.brk - s.d.brk) < 1e-6 && Math.abs(s.kmh - s.d.kmh) < 0.05 }));
    });
    R.live = live;
    check(live[1].kmh > live[0].kmh + 30 && live[1].thr > 0.4 && live[2].brk > 0.3 && live[2].thr === 0 && !!live[0].next && live.every(s => s.same),
      `${id}: I5 cab data follows the train`, live.map(s => `${s.kmh} km/h thr ${s.thr} brk ${s.brk}`).join(' | ') + ` · next "${live[0].next}" ${live[0].nextD} · sig ${live[0].sig}`);

    // I2 / I3 / I6 interior & window
    if (ex.freight) {
      const r = await p.evaluate(() => { __dbg.camMode = 6; __dbg.tick(33, 3, false); const m = __dbg.cycleCamera(); __dbg.camMode = 8; for (let k = 0; k < 6; k++) __dbg.tick(33, 3, true); return { next: m, info: __dbg.interiorInfo() }; });
      check(r.info.freight && !r.info.built && r.info.idx === -1, `${id}: I2 freight has no passenger interior`, `idx ${r.info.idx} built ${r.info.built}`);
      check(r.next === 9, `${id}: I2 freight cycleCamera skips Window / Interior`, `6 → ${r.next}`);
      check(Math.abs(r.info.near - nearOut) < 1e-6, `${id}: I4 camera.near restored outside`, r.info.near);
      R.interior = null;
      await p.screenshot({ path: `${SHOTS}/${id}-cam8-fallback.jpg`, quality: 80, timeout: 120000 });
    } else {
      const pos = {};
      for (const [mode, sub, tag] of [[8, 0, 'aisle'], [8, 1, 'seat'], [8, 2, 'door'], [7, 0, 'windowL'], [7, 1, 'windowR']]) {
        const r = await p.evaluate(([mode, sub]) => { __dbg.camMode = mode; __dbg.setSubView(mode, sub); __dbg.speed = 12; for (let k = 0; k < 10; k++) __dbg.tick(33, 3, true); return { info: __dbg.interiorInfo(), rel: __dbg.camRel() }; }, [mode, sub]);
        pos[tag] = r.rel;
        if (tag === 'aisle') {
          const I = r.info;
          R.interior = { idx: I.idx, stockId: I.stockId, layout: I.layout, passengers: I.passengers, seats: I.seats, meshes: I.meshes, tris: Math.round(I.tris), views: I.views, stats: I.stats };
          check(I.built && I.visible && !I.legacy && I.layout === ex.layout, `${id}: I2 interior layout`, `${I.stockId} @${I.idx} → ${I.layout} (expect ${ex.layout})`);
          check(I.passengers > 0 && I.passengers < I.seats, `${id}: I3 passengers seated`, `${I.passengers}/${I.seats}`);
          check(I.stats.coachBuilds === 1 && I.stats.coachTemplates === 1, `${id}: I1 one build, one template`, JSON.stringify(I.stats));
          check(Math.abs(I.near - 0.25) < 1e-6, `${id}: I4 camera.near inside coach`, I.near);
          check(r.rel.z < -10, `${id}: I2 interior camera is inside the coach, behind the loco`, `loco-local z ${r.rel.z.toFixed(1)} m`);
        }
        if (tag === 'aisle' || tag === 'seat' || tag === 'windowL') await p.screenshot({ path: `${SHOTS}/${id}-${tag}.jpg`, quality: 80, timeout: 120000 });
      }
      const tags = Object.keys(pos); let minD = 1e9;
      for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) minD = Math.min(minD, dist(pos[tags[i]], pos[tags[j]]));
      check(minD > 0.3, `${id}: I6 five inside views are distinct`, `min separation ${minD.toFixed(2)} m`);
      const again = await p.evaluate(() => { __dbg.camMode = 7; __dbg.tick(33, 3, true); __dbg.camMode = 8; __dbg.tick(33, 3, true); return __dbg.interiorInfo().stats; });
      check(again.coachBuilds === 1, `${id}: I1 interior cached on re-entry`, JSON.stringify(again));
      const out = await p.evaluate(() => { __dbg.camMode = 0; for (let k = 0; k < 4; k++) __dbg.tick(33, 3, true); return __dbg.interiorInfo(); });
      check(!out.visible && Math.abs(out.near - nearOut) < 1e-6, `${id}: I4 interior hidden + near restored in chase`, `visible ${out.visible} near ${out.near}`);
    }

    // I7 render cost (ms per 3 rendered ticks, median of 5) — chase vs cab vs interior
    R.renderMs = await p.evaluate((freight) => {
      const med = (mode) => { __dbg.camMode = mode; for (let k = 0; k < 3; k++) __dbg.tick(33, 3, true); const a = []; for (let k = 0; k < 5; k++) { const t = performance.now(); __dbg.tick(33, 3, true); a.push(performance.now() - t); } a.sort((x, y) => x - y); return +a[2].toFixed(1); };
      return { chase: med(0), cab: med(1), interior: freight ? null : med(8) };
    }, !!ex.freight);
    lines.push(`INFO ${id}: render ms / 3 ticks ${JSON.stringify(R.renderMs)}`); console.log(lines[lines.length - 1]);
    result.trains[id] = R;
    await ctx.close();
  }
  check(errs.length === 0, 'I8 no page errors / interior warnings', errs.length ? errs.slice(0, 4).join(' || ') : '0');
  result.lines = lines; result.fails = fails;
  fs.writeFileSync(JSON_OUT, JSON.stringify(result, null, 1));
  console.log(fails ? `${fails} FAILED` : 'ALL INTERIOR CHECKS PASS');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
