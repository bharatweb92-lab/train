// UPDATE-04 mobile HUD: landscape phone layout + usable Walk / Fly on touch screens.
// Usage: NODE_PATH=/tmp/pw/node_modules node tests/u4/mobile-hud.js [jsonOut]
'use strict';
const path = require('path');
const { launch, openGame, makeReporter, shot } = require('../u3/_harness');
const R = makeReporter('u4-mobile-hud');
const OUT = path.join(__dirname, '../../docs/u4/shots');

// visible HUD boxes (same rules as ui-shots.js)
const HUD = ['topbar', 'sysBtns', 'alertStrip', 'missionBox', 'clockBox', 'stopPanel', 'minimap', 'speedo', 'drvCluster', 'fcBar', 'fcPad', 'fcAlt', 'routePanel'];
const boxes = (p) => p.evaluate((ids) => {
  const vis = (el) => { if (!el) return null; let a = el; while (a) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.05) return null; a = a.parentElement; }
    const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 ? r : null; };
  const out = [];
  ids.forEach(id => { const r = vis(document.getElementById(id)); if (r) out.push({ id, l: r.left, t: r.top, r: r.right, b: r.bottom }); });
  document.querySelectorAll('#touchUI .t-left .tbtn').forEach(b => { const r = vis(b); if (r) out.push({ id: b.id, l: r.left, t: r.top, r: r.right, b: r.bottom }); });
  const over = [], off = [];
  for (let i = 0; i < out.length; i++) { const a = out[i];
    if (a.l < -1 || a.t < -1 || a.r > innerWidth + 1 || a.b > innerHeight + 1) off.push(a.id);
    for (let j = i + 1; j < out.length; j++) { const c = out[j]; const ox = Math.min(a.r, c.r) - Math.max(a.l, c.l), oy = Math.min(a.b, c.b) - Math.max(a.t, c.t); if (ox > 1 && oy > 1) over.push(a.id + '×' + c.id); } }
  return { n: out.length, ids: out.map(o => o.id), over, off };
}, HUD);
const shown = (p, id) => p.evaluate((i) => { let a = document.getElementById(i); if (!a) return false; while (a) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.05) return false; a = a.parentElement; } return true; }, id);
const rect = (p, id) => p.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, l: r.left, t: r.top }; }, id);

(async () => {
  const b = await launch();
  // ---------------- landscape phone 785×393 (2160×1080 screen at DPR 2.75) ----------------
  const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  await T(30);
  const fc = () => p.evaluate(() => __dbg.freeCam());
  const pax = await p.evaluate(() => { const e = document.getElementById('paxPanel'); return e ? getComputedStyle(e).display : 'absent'; });
  R.check('M1 passenger panel is not an empty box on screen at start', pax === 'none' || pax === 'absent', pax);
  const d0 = await boxes(p);
  R.check('M2 drive HUD at 785×393: no panels overlap, nothing off-screen', d0.over.length === 0 && d0.off.length === 0 && d0.n >= 10, d0);
  const geo = await p.evaluate(() => { const g = (i) => document.getElementById(i).getBoundingClientRect(); const t = g('topbar'), c = g('clockBox'), s = g('sysBtns'), m = g('minimap');
    return { topH: Math.round(t.height), sameRow: Math.abs(t.top - c.top) < 2 && Math.abs(c.top - s.top) < 2, mapBelowClock: m.top >= c.bottom, clkLines: Math.round(document.getElementById('clkStatus').getBoundingClientRect().height) }; });
  R.check('M3 one top row: station bar, clock and buttons share a 44 px row; minimap under it; clock status on one line', geo.sameRow && geo.topH <= 46 && geo.mapBelowClock && geo.clkLines <= 13, geo);
  await shot(p, path.join(OUT, '785x393-drive.jpg'));

  // ---------------- Walk ----------------
  await p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); });
  await p.evaluate(() => document.getElementById('tWalk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await T(20); await p.waitForTimeout(400);
  let w = await fc();
  const cls = await p.evaluate(() => document.body.className);
  const hid = {}; for (const id of ['drvCluster', 'speedo', 'missionBox', 'stopPanel', 'clockBox', 'minimap', 'topbar', 'alertStrip', 'routePanel']) hid[id] = await shown(p, id);
  R.check('M4 Walk clears the driving desk: levers, speed, mission, stop card, clock, minimap, alerts hidden', w.mode === 'walk' && /fcWalk/.test(cls) && /fcMove/.test(cls) && Object.values(hid).every(v => !v), { mode: w.mode, cls, shown: hid });
  const wb = await boxes(p);
  const tgt = await p.evaluate(() => [...document.querySelectorAll('#fcBar button, #fcAlt button, #tWalk')].filter(e => e.offsetParent || getComputedStyle(e).position === 'fixed').map(e => { const r = e.getBoundingClientRect(); return { id: e.id, w: Math.round(r.width), h: Math.round(r.height) }; }).filter(o => o.w > 0));
  const small = tgt.filter(o => o.w < 34 || o.h < 34);
  R.check('M5 Walk controls: no overlaps, every button ≥ 34 px (BOARD ≥ 48 px)', wb.over.length === 0 && wb.off.length === 0 && small.length === 0 && tgt.find(o => o.id === 'tWalk').h >= 48, { over: wb.over, off: wb.off, small, tgt });
  const z = await rect(p, 'fcZone');
  const free = await p.evaluate(() => { let n = 0, c = 0; const cv = document.getElementById('gameCanvas'); for (let y = 0.15; y < 0.95; y += 0.1) for (let x = 0.5; x < 0.98; x += 0.04) { c++; if (document.elementFromPoint(innerWidth * x, innerHeight * y) === cv) n++; } return +(n / c).toFixed(2); });
  R.check('M6 left thumb zone covers the lower-left; ≥ 75 % of the right half is clear look area', z.w >= 0.4 * 785 && z.h >= 0.6 * 393 && free >= 0.75, { zone: z, rightHalfFree: free });
  await shot(p, path.join(OUT, '785x393-walk.jpg'));

  // floating joystick: touch where the pad is NOT, push up
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const tp = (x, y, id) => [{ x, y, id, radiusX: 4, radiusY: 4, force: 1 }];
  const pad0 = await rect(p, 'fcPad');
  const sx = Math.round(785 * 0.3), sy = Math.round(393 * 0.55);
  const w0 = await fc();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(sx, sy, 3) });
  const padF = await rect(p, 'fcPad');
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(sx, sy - i * 12, 3) });
  const joy = (await fc()).joy;
  await T(120);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await T(10);
  const w1 = await fc(); const padB = await rect(p, 'fcPad');
  const walked = Math.hypot(w1.pos.x - w0.pos.x, w1.pos.z - w0.pos.z);
  R.check('M7 floating joystick: touching anywhere bottom-left re-centres the pad under the thumb and walks forward', Math.abs(padF.x - sx) < 3 && Math.abs(padF.y - sy) < 3 && joy.y > 0.7 && walked > 2 && walked < 4.5, { padAt: [padF.x, padF.y], touch: [sx, sy], joy, walked: +walked.toFixed(2) });
  R.check('M8 releasing the thumb stops and returns the pad to its home spot', w1.joy.x === 0 && w1.joy.y === 0 && Math.abs(padB.x - pad0.x) < 2 && Math.abs(padB.y - pad0.y) < 2, { joy: w1.joy, home: [pad0.x, pad0.y], back: [padB.x, padB.y] });

  // right thumb looks while the left walks (two touches at once)
  const lx = Math.round(785 * 0.7), ly = Math.round(393 * 0.45);
  const y0 = (await fc()).yaw, p0 = (await fc()).pos;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(sx, sy, 4) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(sx, sy - 60, 4) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...tp(sx, sy - 60, 4), ...tp(lx, ly, 5)] });
  for (let i = 1; i <= 6; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...tp(sx, sy - 60, 4), ...tp(lx - i * 15, ly, 5)] }); await T(10); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await T(5);
  const f2 = await fc();
  const moved2 = Math.hypot(f2.pos.x - p0.x, f2.pos.z - p0.z);
  R.check('M9 two thumbs: walk with the left while the right turns the view', Math.abs(f2.yaw - y0) > 0.2 && moved2 > 0.5, { dYaw: +(f2.yaw - y0).toFixed(3), moved: +moved2.toFixed(2) });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // fly
  await p.evaluate(() => document.getElementById('fcFly').click()); await T(10);
  const fb = await boxes(p); const fcls = await p.evaluate(() => document.body.className);
  R.check('M10 Fly uses the same clean layout (desk hidden, joystick + ▲▼, no overlaps)', /fcFly/.test(fcls) && /fcMove/.test(fcls) && !(await shown(p, 'drvCluster')) && (await shown(p, 'fcAlt')) && fb.over.length === 0 && fb.off.length === 0, { cls: fcls, over: fb.over, off: fb.off });
  await shot(p, path.join(OUT, '785x393-fly.jpg'));
  // back to walk then BOARD → cab, desk returns
  await p.evaluate(() => document.getElementById('fcWalk').click()); await T(10);
  await p.evaluate(() => document.getElementById('tWalk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await T(20); await p.waitForTimeout(400);
  const back = await p.evaluate(() => ({ cam: __dbg.camMode, cls: document.body.className, btn: document.getElementById('tWalk').textContent }));
  R.check('M11 BOARD returns to the cab and restores the driving HUD', back.cam !== 11 && !/fcMove|fcOn/.test(back.cls) && (await shown(p, 'drvCluster')) && (await shown(p, 'topbar')) && /WALK/.test(back.btn), back);
  R.check('M12 no page errors (landscape)', errs.length === 0, errs);
  await p.context().close();

  // ---------------- other phones ----------------
  for (const [W, H] of [[640, 360], [915, 412], [390, 844]]) {
    const g = await openGame(b, { W, H, touch: true, query: '&lite=0' }); await g.T(30);
    const a = await boxes(g.p);
    await g.p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); document.getElementById('tWalk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    await g.T(20); await g.p.waitForTimeout(400);
    const c = await boxes(g.p); const zone = await shown(g.p, 'fcZone');
    R.check(`M13 ${W}×${H}: drive and walk HUD without overlaps; walk joystick zone active`, a.over.length === 0 && a.off.length === 0 && c.over.length === 0 && c.off.length === 0 && zone && g.errs.length === 0, { drive: a.over.concat(a.off), walk: c.over.concat(c.off), zone, errs: g.errs });
    if (W === 390) await shot(g.p, path.join(OUT, '390x844-walk.jpg'));
    await g.p.context().close();
  }
  // ---------------- desktop untouched ----------------
  const dsk = await openGame(b, { W: 1280, H: 720 }); await dsk.T(30);
  await dsk.p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); document.getElementById('tWalk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  await dsk.T(20);
  const dz = await shown(dsk.p, 'fcZone'); const dt = await dsk.p.evaluate(() => getComputedStyle(document.getElementById('topbar')).left);
  R.check('M14 desktop 1280×720: phone layout not applied (no joystick zone, top bar unchanged)', !dz && dt === '8px' && dsk.errs.length === 0, { zone: dz, topbarLeft: dt, errs: dsk.errs });
  await dsk.p.context().close();
  await b.close();
  process.exit(R.done(process.argv[2]) ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
