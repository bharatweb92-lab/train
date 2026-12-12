// UPDATE-01 I05 camera vibration tests: every view, vibration 0 / 10 / 100 %, reduced motion,
// stationary / low / mid / max speed, straight and curved track, 30/60/90 fps.
// Metric: RMS of the second difference of the camera position in the rendered loco's TRACK frame (mm)
// (= high-frequency shake/judder the eye sees; smooth lag and constant offsets do not count).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u1/camera.js <projectUrl>
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2];
const OUT = { rows: [] };
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  await p.evaluate(() => { const k = 'bharatRail3Dsave'; let o = {}; try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {} localStorage.setItem(k, JSON.stringify(Object.assign(o, { selTrain: 'wap4', difficulty: 'casual', vibration: 10, reducedMotion: false }))); });
  await p.goto(`${BASE}/index.html?c=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => __dbg.hold(true));
  const measure = (args) => p.evaluate(([cam, fps, v, vib, rm, s0]) => {
    __dbg.save.vibration = vib; __dbg.save.reducedMotion = rm;
    __dbg.camMode = cam; __dbg.sPos = s0; __dbg.speed = v;
    for (let i = 0; i < fps * 12; i++) { __dbg.speed = v; __dbg.tick(1000 / fps, 1, false); } // settle the follow-lerps (same speed forcing as the recording)
    const rel = [];
    for (let i = 0; i < fps * 2; i++) {
      __dbg.speed = v; __dbg.tick(1000 / fps, 1, false);
      const q = __dbg.camRel();
      // camera in the TRACK frame of the rendered loco (yaw only): the loco body's own optional
      // bob/roll (reduced-motion gated) is not camera shake and must not count here
      const dx = q.cx - q.lx, dz = q.cz - q.lz, c = Math.cos(q.ry), s = Math.sin(q.ry);
      rel.push({ x: dx * c - dz * s, y: q.cy, z: dx * s + dz * c, cx: q.cx, cy: q.cy, cz: q.cz });
    }
    let s2 = 0, n = 0, mx = 0;
    // views anchored to the WORLD (3 trackside, 10 platform, 11 free orbit around a world point)
    // are judged in world space; train-following views in the loco frame
    const W = cam === 3 || cam === 10;
    const k = W ? ['cx', 'cy', 'cz'] : ['x', 'y', 'z'];
    for (let i = 1; i < rel.length - 1; i++) {
      const dx = rel[i + 1][k[0]] - 2 * rel[i][k[0]] + rel[i - 1][k[0]], dy = rel[i + 1][k[1]] - 2 * rel[i][k[1]] + rel[i - 1][k[1]], dz = rel[i + 1][k[2]] - 2 * rel[i][k[2]] + rel[i - 1][k[2]];
      const m = Math.hypot(dx, dy, dz); if (W && m > 1) continue; /* trackside re-plant = a cut, not shake */ s2 += m * m; n++; if (m > mx) { mx = m; window.__mxI = i; }
    }
    return { rms: +(Math.sqrt(s2 / n) * 1000).toFixed(2), max: +(mx * 1000).toFixed(2), maxAt: window.__mxI };
  }, args);
  const STRAIGHT = 30000, CURVE = await p.evaluate(() => {
    // find a curved stretch: largest heading change over 400 m in the first 60 km
    let best = 30000, bd = 0; const P = new (__dbg.routeCurveRef().getPointAt(0).constructor)();
    const h = (s) => { const a = new P.constructor(), t = new P.constructor(), r = new P.constructor(); __dbg.gpR(s, a, t, r); return Math.atan2(t.x, t.z); };
    for (let s = 2000; s < 60000; s += 500) { let d = Math.abs(h(s + 400) - h(s)); if (d > Math.PI) d = 2 * Math.PI - d; if (d > bd) { bd = d; best = s; } }
    return best;
  });
  console.log('curve site s =', CURVE);
  const cams = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  // A) vibration 0 → no shake in any view, any speed, any fps, straight or curve
  for (const cam of cams) for (const fps of [30, 60, 90]) for (const kmh of [0, 30, 70, 119]) {
    const site = kmh === 70 ? CURVE : STRAIGHT;
    const r = await measure([cam, fps, kmh / 3.6, 0, false, site]);
    OUT.rows.push({ set: 'vib0', cam, fps, kmh, site, ...r });
  }
  // B) default 10 % and legacy 100 % at max speed; C) reduced motion overrides 100 %
  for (const cam of [0, 1, 2, 4, 8]) for (const fps of [30, 60, 90]) {
    for (const vib of [10, 100]) { const r = await measure([cam, fps, 33, vib, false, STRAIGHT]); OUT.rows.push({ set: 'vib' + vib, cam, fps, kmh: 119, ...r }); }
    const r = await measure([cam, fps, 33, 100, true, STRAIGHT]); OUT.rows.push({ set: 'reducedMotion', cam, fps, kmh: 119, ...r });
  }
  // D) camera switching at speed: no exceptions, the camera lands near the train each time
  const sw = await p.evaluate(() => { const out = []; __dbg.save.vibration = 10; __dbg.speed = 25; for (let c = 0; c < 12; c++) { __dbg.camMode = c; __dbg.tick(1000 / 60, 30, false); const r = __dbg.camRel(); out.push(Math.round(Math.hypot(r.x, r.y, r.z))); } return out; });
  OUT.switch = sw;
  const by = (set) => OUT.rows.filter(r => r.set === set);
  // 3 Trackside glides to a new roadside spot every few hundred metres and 5 Orbit circles the
  // train on purpose: their deliberate motion is reported, not counted as shake
  const DELIB = [3, 5];
  const worst0 = by('vib0').filter(r => !DELIB.includes(r.cam)).reduce((a, r) => r.rms > a.rms ? r : a, { rms: -1 });
  OUT.deliberate = by('vib0').filter(r => DELIB.includes(r.cam));
  for (const cam of DELIB) { const a = by('vib0').filter(r => r.cam === cam && r.fps === 60); console.log(`cam ${cam} (deliberate motion) 60 fps @ 0/30/70/119 km/h: ${a.map(r => r.rms).join(' / ')} mm`); }
  console.log('vib0 worst', JSON.stringify(worst0));
  // smooth-follow cameras still move slightly in the loco frame (lerp lag on curvature): allow < 3 mm
  ok(worst0.rms < 3.0, `vibration 0 %: worst high-frequency camera motion ${worst0.rms} mm RMS (cam ${worst0.cam} @${worst0.fps} fps ${worst0.kmh} km/h)`);
  for (const cam of [0, 1, 2, 4, 8]) {
    const line = [30, 60, 90].map(f => { const a = by('vib10').find(r => r.cam === cam && r.fps === f), c = by('vib100').find(r => r.cam === cam && r.fps === f), m = by('reducedMotion').find(r => r.cam === cam && r.fps === f); return `${f}fps 10%:${a.rms} 100%:${c.rms} RM:${m.rms}`; }).join(' | ');
    console.log('cam', cam, line);
  }
  const rmWorst = Math.max(...by('reducedMotion').map(r => r.rms));
  ok(rmWorst < 3.0, `reduced motion overrides 100 % vibration: worst ${rmWorst} mm`);
  const v10 = by('vib10').filter(r => r.cam === 0 || r.cam === 1), v100 = by('vib100').filter(r => r.cam === 0 || r.cam === 1);
  ok(v10.every((r, i) => r.rms < v100[i].rms * 0.2), 'default 10 % is ≤ 1/5 of the legacy 100 % shake in chase and cab');
  ok(sw.every((d, i) => i === 10 || d < 200), `camera switch through all 12 views at speed: distances ${sw.join(',')} m (view 10 = nearest station platform)`);
  OUT.errors = errs; OUT.fails = fails;
  fs.writeFileSync('/tmp/u1/camera.json', JSON.stringify(OUT, null, 1));
  console.log('errors', errs.length, errs.slice(0, 2));
  console.log(fails || errs.length ? `FAILURES ${fails}` : 'ALL PASS');
  await b.close();
  process.exit(fails || errs.length ? 1 : 0);
})();
