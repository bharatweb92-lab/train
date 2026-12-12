/**
 * Offline / PWA test: service worker installs, precaches, and a full offline
 * reload boots the game from cache. Run: NODE_PATH=<playwright> node tests/offline.test.js [baseUrl]
 */
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  let failures = 0;
  const check = (name, cond, detail) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
    if (!cond) failures++;
  };
  const ctx = await browser.newContext({ viewport: { width: 800, height: 500 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/bharat-rail-3d/index.html`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(15000);
  const swState = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return { active: false };
    // wait for activation
    for (let i = 0; i < 40 && (!reg.active || !navigator.serviceWorker.controller); i++) {
      await new Promise(r => setTimeout(r, 250));
    }
    return { active: !!(reg.active || navigator.serviceWorker.controller) };
  });
  check('service worker activates', swState.active === true, swState);
  // go fully offline and reload
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(15000);
  const offline = await page.evaluate(() => ({
    dbg: !!window.__dbg,
    br3d: !!window.BR3D,
    run: window.__dbg ? window.__dbg.running : null,
    st: window.__dbg ? window.__dbg.stations.length : 0,
    fatalShown: (document.getElementById('loadScreen') || {}).textContent ? document.getElementById('loadScreen').textContent.includes('Unable to start') : false
  }));
  check('offline reload boots the game', offline.dbg && offline.br3d, offline);
  check('offline journey world generated', offline.st >= 18, offline.st);
  check('no fatal overlay offline', offline.fatalShown === false);
  await ctx.setOffline(false);
  await browser.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL OFFLINE CHECKS PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
