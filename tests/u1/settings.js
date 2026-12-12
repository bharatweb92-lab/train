// UPDATE-01 settings tests: Difficulty / Timetable / Driving mode / Camera vibration buttons
// cycle, are persisted across a reload, and the U1 HUD styles (mobile-ui.css) apply in
// landscape phone, portrait phone and desktop viewports.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u1/settings.js <projectUrl>
const { chromium } = require('playwright');
const BASE = process.argv[2];
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  await p.evaluate(() => {
    const k = 'bharatRail3Dsave'; let sv = {}; try { sv = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
    localStorage.setItem(k, JSON.stringify(Object.assign(sv, { difficulty: 'standard', ttMode: 'standard', driveMode: 'assisted', vibration: 10, reducedMotion: false })));
  });
  const load = async () => {
    await p.goto(`${BASE}/index.html?t=${Date.now()}`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.waitForTimeout(800);
  };
  await load();
  const lbl = () => p.evaluate(() => ['btnSetDiff', 'btnSetTT', 'btnSetDrive', 'btnSetVib'].map(id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; }));
  const l0 = await lbl();
  ok(l0.every(x => x), `four U1 settings buttons present: ${JSON.stringify(l0)}`);
  ok(JSON.stringify(l0) === JSON.stringify(['Standard', 'Standard', 'Assisted', '10%']), 'defaults shown: Standard / Standard / Assisted / 10%');

  // cycle each button through all values
  const cyc = async (id, n) => { const seen = []; for (let i = 0; i < n; i++) { await p.evaluate((i2) => document.getElementById(i2).click(), id); seen.push(await p.evaluate((i2) => document.getElementById(i2).textContent.trim(), id)); } return seen; };
  const d = await cyc('btnSetDiff', 3); ok(new Set(d).size === 3 && d[2] === 'Standard', `Difficulty cycles ${JSON.stringify(d)}`);
  const t = await cyc('btnSetTT', 3); ok(new Set(t).size === 3 && t[2] === 'Standard', `Timetable cycles ${JSON.stringify(t)}`);
  const m = await cyc('btnSetDrive', 2); ok(m[0] === 'Manual' && m[1] === 'Assisted', `Driving mode toggles ${JSON.stringify(m)}`);
  const v = []; for (let i = 0; i < 12; i++) { await p.evaluate(() => document.getElementById('btnSetVib').click()); const s = await p.evaluate(() => document.getElementById('btnSetVib').textContent.trim()); v.push(s); if (s === '10%' ) break; }
  ok(v.includes('0%') && v.includes('100%') && v[v.length - 1] === '10%', `Vibration cycles ${JSON.stringify(v)}`);

  // set a non-default combination and check it survives a reload
  await p.evaluate(() => { document.getElementById('btnSetDiff').click(); document.getElementById('btnSetTT').click(); document.getElementById('btnSetDrive').click(); document.getElementById('btnSetVib').click(); });
  const before = await lbl();
  const saved = await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('bharatRail3Dsave') || '{}'); return { difficulty: o.difficulty, ttMode: o.ttMode, driveMode: o.driveMode, vibration: o.vibration }; });
  await load();
  const after = await lbl();
  ok(JSON.stringify(before) === JSON.stringify(after), `persisted across reload: ${JSON.stringify(before)} → ${JSON.stringify(after)} (save ${JSON.stringify(saved)})`);

  // reduced motion overrides the vibration label
  await p.evaluate(() => document.getElementById('btnSetMotion').click());
  const rm = await p.evaluate(() => document.getElementById('btnSetVib').textContent.trim());
  ok(/OFF/.test(rm), `reduced motion shows vibration "${rm}"`);
  await p.evaluate(() => document.getElementById('btnSetMotion').click());

  // restore defaults for the other tests
  await p.evaluate(() => { const k = 'bharatRail3Dsave'; const o = JSON.parse(localStorage.getItem(k) || '{}'); Object.assign(o, { difficulty: 'standard', ttMode: 'standard', driveMode: 'assisted', vibration: 10, reducedMotion: false }); localStorage.setItem(k, JSON.stringify(o)); });

  // U1 CSS applies at phone landscape, phone portrait and desktop sizes
  for (const vp of [{ width: 844, height: 390 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    await p.setViewportSize(vp);
    await load();
    await p.evaluate(() => document.getElementById('btnFreeDrive').click());
    await p.waitForTimeout(2500);
    const r = await p.evaluate(() => {
      const css = [...document.styleSheets].some(s => (s.href || '').includes('mobile-ui.css'));
      const g = id => { const e = document.getElementById(id); if (!e) return null; const cs = getComputedStyle(e), bb = e.getBoundingClientRect(); return { disp: cs.display, ws: cs.whiteSpace, w: Math.round(bb.width), h: Math.round(bb.height), x: Math.round(bb.x), y: Math.round(bb.y) }; };
      return { css, stop: g('stopPanel'), drv: g('drvLine'), clock: g('clockBox'), iw: innerWidth, ih: innerHeight };
    });
    const inView = e => e && e.w > 0 && e.x >= 0 && e.y >= 0 && e.x + e.w <= r.iw + 1 && e.y + e.h <= r.ih + 1;
    ok(r.css && r.drv && r.drv.ws === 'pre-line' && inView(r.stop) && inView(r.drv) && inView(r.clock),
      `${vp.width}x${vp.height}: mobile-ui.css loaded, drvLine pre-line, stop panel / drive line / clock inside the viewport ${JSON.stringify({ stop: r.stop, drv: r.drv, clock: r.clock })}`);
  }
  ok(errs.length === 0, `page errors: ${errs.length} ${errs.slice(0, 3).join(' | ')}`);
  console.log(fails ? `${fails} FAIL` : 'ALL PASS');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
