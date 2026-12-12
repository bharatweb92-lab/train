// UPDATE-01 screenshot harness (Playwright + SwiftShader; NOT a device benchmark).
// usage: node tests/u1/shots.js <projectUrl> <outDir> <planJson>
//   plan = [{name, s, cam, off?, thr?, fps?, settle?}]   cam: 0 chase,2 front,4 top,10 platform ...
//   or {"yards":true} entries to dump yard data.
const { chromium } = require('playwright');
const fs = require('fs');
const [BASE, OUT, PLAN] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1100, height: 620 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  if (plan.save) { // the train etc. are chosen at load: seed localStorage first
    await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
    await p.evaluate((sv) => { const k = 'bharatRail3Dsave'; let o = {}; try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {} localStorage.setItem(k, JSON.stringify(Object.assign(o, sv))); }, plan.save);
  }
  await p.goto(`${BASE}/index.html?m=${Date.now()}#from=${plan.from || 'tatanagar'}&to=${plan.to || 'katihar'}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  if (plan.save) await p.evaluate(sv => Object.assign(__dbg.save, sv), plan.save);
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => __dbg.hold(true));
  const info = await p.evaluate(() => ({ yards: __dbg.yards().slice(0, 4), st: __dbg.stations.slice(0, 4).map(s => ({ id: s.id, s: Math.round(s.s), p1: s.p1, p2: s.p2 })) }));
  fs.writeFileSync(OUT + '/info.json', JSON.stringify(info, null, 1));
  for (const sh of plan.shots) {
    const r = await p.evaluate((sh) => {
      if (sh.eval) { try { return { ev: (0, eval)(sh.eval) }; } catch (e) { return { err: String(e) }; } }
      if (sh.s != null) __dbg.sPos = sh.s;
      if (sh.speed != null) __dbg.speed = sh.speed;
      if (sh.thr != null) __dbg.setThr(sh.thr);
      __dbg.camMode = sh.cam || 0;
      __dbg.shotCam = sh.shot || null;
      if (sh.drive) __dbg.tick(1000 / 60, sh.drive, false);
      __dbg.tick(1000 / (sh.fps || 60), sh.settle || 120, false);
      if (sh.top) __dbg.topView && __dbg.topView(sh.top);
      __dbg.tick(1000 / 60, 1, true);
      return { s: Math.round(__dbg.sPos), kmh: Math.round(__dbg.speed * 3.6), hud: __dbg.hudProbe ? __dbg.hudProbe() : null };
    }, sh);
    if (!sh.eval) await p.screenshot({ path: `${OUT}/${sh.name}.png` });
    console.log(sh.name || 'eval', JSON.stringify(r));
  }
  console.log('errors', errs.length, errs.slice(0, 3));
  await b.close();
})();
