// UPDATE-02 screenshot harness (Playwright + SwiftShader software GL — NOT a device benchmark).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/shots.js <projectUrl> <outDir> <plan.json>
// plan = { from, to, save?, viewport?, shots: [ {name, s?, cam?, shot?{s,off,back,h,ls,loff,ly}, speed?,
//          pre?: "js run in page before positioning", post?: "js run after settling (before the capture)",
//          settle?: frames, noShot?: true, clip?: {x,y,width,height}, menu?: true (capture before Free Drive)} ] }
const { chromium } = require('playwright');
const fs = require('fs');
const [BASE, OUT, PLAN] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: plan.viewport || { width: 1100, height: 620 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  await p.evaluate((sv) => { const k = 'bharatRail3Dsave'; let o = {}; try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {} localStorage.setItem(k, JSON.stringify(Object.assign(o, sv || {}))); }, plan.save || null);
  await p.goto(`${BASE}/index.html?m=${Date.now()}#from=${plan.from || 'tatanagar'}&to=${plan.to || 'katihar'}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  if (plan.save) await p.evaluate(sv => Object.assign(__dbg.save, sv), plan.save);
  for (const sh of plan.shots.filter(s => s.menu)) {
    if (sh.pre) await p.evaluate(sh.pre); await p.waitForTimeout(sh.wait || 800);
    await p.screenshot({ path: `${OUT}/${sh.name}.png` }); console.log(sh.name, 'menu');
    if (sh.post) await p.evaluate(sh.post);
  }
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => __dbg.hold(true));
  for (const sh of plan.shots.filter(s => !s.menu)) {
    const r = await p.evaluate((sh) => {
      try { if (sh.pre) (0, eval)(sh.pre); } catch (e) { return { err: 'pre: ' + e }; }
      if (sh.s != null) __dbg.sPos = sh.s;
      if (sh.speed != null) __dbg.speed = sh.speed;
      if (sh.cam != null) __dbg.camMode = sh.cam;
      __dbg.shotCam = sh.shot || null;
      __dbg.tick(1000 / 60, sh.settle || 120, false);
      let post = null; try { if (sh.post) post = (0, eval)(sh.post); } catch (e) { post = 'post err: ' + e; }
      __dbg.tick(1000 / 60, 1, true);
      return { s: Math.round(__dbg.sPos), kmh: Math.round(__dbg.speed * 3.6), cam: __dbg.camMode, post };
    }, sh);
    if (!sh.noShot) await p.screenshot({ path: `${OUT}/${sh.name}.png`, clip: sh.clip });
    console.log(sh.name, JSON.stringify(r));
  }
  console.log('errors', errs.length, JSON.stringify(errs.slice(0, 3)));
  await b.close();
})();
