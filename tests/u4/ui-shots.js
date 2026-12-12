// Mobile landscape UI screenshots + overlap audit. Usage: node tests/u4/ui-shots.js <outDir> [WxH,...]
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:8000/bharat-rail-3d';
const OUT = process.argv[2] || '/tmp/u4/shots';
const SIZES = (process.argv[3] || '785x393').split(',').map(s => s.split('x').map(Number));
fs.mkdirSync(OUT, { recursive: true });
// visible HUD elements whose boxes must not overlap each other
const IDS = ['topbar', 'sysBtns', 'alertStrip', 'missionBox', 'clockBox', 'stopPanel', 'minimap', 'speedo', 'touchUI', 'drvCluster', 'fcBar', 'fcHint', 'fcPad', 'fcAlt', 'routePanel', 'toast', 'assistCard'];
async function audit(p) {
  return p.evaluate((ids) => {
    const vis = (el) => { if (!el) return null; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return null;
      let a = el; while (a) { const c = getComputedStyle(a); if (c.display === 'none' || +c.opacity < 0.05) return null; a = a.parentElement; }
      const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 ? r : null; };
    const boxes = [];
    for (const id of ids) {
      const el = document.getElementById(id); const r = vis(el); if (!r) continue;
      if (id === 'touchUI') { el.querySelectorAll('.tbtn').forEach(b => { const q = vis(b); if (q) boxes.push({ id: 'touchUI#' + b.id, r: q }); }); continue; }
      boxes.push({ id, r });
    }
    const W = innerWidth, H = innerHeight, over = [], off = [];
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i].r;
      if (a.left < -1 || a.top < -1 || a.right > W + 1 || a.bottom > H + 1) off.push(boxes[i].id);
      for (let j = i + 1; j < boxes.length; j++) { const b = boxes[j].r;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) over.push(boxes[i].id + '×' + boxes[j].id + ' ' + Math.round(ox) + 'x' + Math.round(oy)); }
    }
    const small = [];
    document.querySelectorAll('button, select, .lever').forEach(b => { const r = vis(b); if (r && (r.width < 32 || r.height < 32)) small.push((b.id || b.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); });
    // covered fraction of the screen
    let area = 0; boxes.forEach(b => area += b.r.width * b.r.height);
    return { over, off, small: small.slice(0, 20), coverPct: +(100 * area / (W * H)).toFixed(1), boxes: boxes.map(b => b.id + ' ' + [b.r.left, b.r.top, b.r.width, b.r.height].map(Math.round).join(',')) };
  }, IDS);
}
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const report = {};
  for (const [W, H] of SIZES) {
    const ctx = await b.newContext({ viewport: { width: W, height: H }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
    await p.goto(`${BASE}/manifest.json`).catch(() => {});
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: 'wap4', difficulty: 'casual' })); });
    await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
    const tag = `${W}x${H}`; const R = report[tag] = {};
    const snap = async (name) => { await p.evaluate(() => __dbg.tick(1000 / 60, 2, true)); await p.waitForTimeout(150); await p.screenshot({ path: `${OUT}/${tag}-${name}.jpg`, type: 'jpeg', quality: 78 }); R[name] = await audit(p); };
    await p.screenshot({ path: `${OUT}/${tag}-0menu.jpg`, type: 'jpeg', quality: 78 });
    await p.evaluate(() => { document.getElementById('btnFreeDrive').click(); __dbg.hold(true); });
    await p.waitForTimeout(1500);
    await p.evaluate(() => { if (window.__BR3D_CHUNKS) __BR3D_CHUNKS.flush(); __dbg.tick(1000 / 60, 60, false); });
    await snap('1station');
    // drive off and approach the next stop
    await p.evaluate(() => { __dbg.setThr(0.8); __dbg.tick(1000 / 30, 600, false); __dbg.setThr(0); if (window.__BR3D_CHUNKS) __BR3D_CHUNKS.flush(); });
    await snap('2running');
    await p.evaluate(() => { const s = __dbg.stS('adityapur'); if (s != null) { __dbg.sPos = s - 700 * (__dbg.trainDir || 1); __dbg.speed = 15; } if (window.__BR3D_CHUNKS) __BR3D_CHUNKS.flush(); __dbg.tick(1000 / 60, 30, false); });
    await snap('3approach');
    await p.evaluate(() => { __dbg.camMode = 1; __dbg.speed = 0; __dbg.tick(1000 / 60, 5, false); });
    await snap('4cab');
    await p.evaluate(() => { const b = document.getElementById('tWalk'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); __dbg.tick(1000 / 60, 20, false); });
    await snap('5walk');
    await p.evaluate(() => { document.getElementById('fcFly').click(); __dbg.tick(1000 / 60, 10, false); });
    await snap('6fly');
    await p.evaluate(() => { document.getElementById('fcClose').click(); __dbg.tick(1000 / 60, 5, false); document.getElementById('btnMoreTools').click(); });
    await snap('7tools');
    R.errors = errs;
    await ctx.close();
  }
  fs.writeFileSync(`${OUT}/audit.json`, JSON.stringify(report, null, 1));
  for (const [k, v] of Object.entries(report)) for (const [n, a] of Object.entries(v)) if (a && a.over) console.log(k, n, 'cover', a.coverPct + '%', 'overlaps:', a.over.join(' | ') || '-', a.off.length ? 'OFF:' + a.off.join(',') : '', a.small.length ? 'SMALL:' + a.small.join(',') : '');
  console.log('errors', JSON.stringify(Object.fromEntries(Object.entries(report).map(([k, v]) => [k, v.errors]))));
  await b.close();
})();
