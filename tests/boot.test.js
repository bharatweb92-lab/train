/**
 * Boot + shell integration test (needs a static server for the project root
 * and playwright:  npx playwright test-less runner:
 *   node tests/boot.test.js [baseUrl]
 */
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 160)));
  let failures = 0;
  const check = (name, cond, detail) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
    if (!cond) failures++;
  };

  // 1. regional journey boot
  await page.goto(`${BASE}/bharat-rail-3d/index.html?validate=1&debug=1#from=tatanagar&to=patna`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(16000);
  const boot = await page.evaluate(() => ({
    dbg: !!window.__dbg,
    run: window.__dbg && window.__dbg.running,
    st: window.__dbg && window.__dbg.stations.length,
    br3d: !!window.BR3D,
    dataFiles: window.BR3D && window.BR3D.config.loadedCount,
    dataKeys: window.BR3D ? Object.keys(window.BR3D.config.data).filter(k => { const v = window.BR3D.config.data[k]; return v && (Array.isArray(v) ? v.length : Object.keys(v).length); }) : [],
    sw: window.BR3D && window.BR3D.sw.supported,
    saveTools: !!document.getElementById('btnSaveExport'),
    loadDone: document.getElementById('loadScreen').classList.contains('done')
  }));
  check('legacy game boots into regional journey', boot.dbg && boot.run && boot.st === 18, boot);
  check('modular facade registered', boot.br3d);
  // UPDATE-02: the v4.4 assertion "10 data files loaded" (exact count) is obsolete — I07 adds 5 validated environment
  // files. Replaced by a stronger check: every v4.4 file AND every U2 environment file is loaded and non-empty, by key.
  const V44 = ['network', 'stationsJh', 'stationsBr', 'landscapes', 'trains', 'themes', 'missions', 'achievements', 'presets', 'saveSchema'];
  // UPDATE-02 Phase G: + aiServices (AI working-timetable rules) -> 17 files (docs/u2/PhaseG-station-chart.md, test changes)
  const U2ENV = ['regions', 'envProfiles', 'terrainRef', 'landmarks', 'sceneryAssets', 'rollingStock', 'aiServices'];
  check('all 10 v4.4 data files + 7 U2 files (environment + rolling stock + AI services) loaded (non-empty, by key)', boot.dataFiles === 17 && V44.concat(U2ENV).every(k => boot.dataKeys.includes(k)), { count: boot.dataFiles, missing: V44.concat(U2ENV).filter(k => !boot.dataKeys.includes(k)) });
  check('service worker supported+registered', boot.sw === true, boot.sw);
  check('save tools injected into settings', boot.saveTools);
  check('loading screen completes', boot.loadDone);

  // 2. menu screens reachable (theme gallery + modes + profile)
  await page.click('#btnPause'); await page.waitForTimeout(400);
  await page.click('#btnPauseToMain'); await page.waitForTimeout(500);
  await page.click('#btnSettings'); await page.waitForTimeout(400);
  await page.click('#btnOpenThemes'); await page.waitForTimeout(500);
  check('15 theme cards render', await page.evaluate(() => document.querySelectorAll('#themeGrid .theme-card').length) === 15);
  await page.click('#btnBackThemes'); await page.waitForTimeout(300);
  await page.click('#btnBackSettings'); await page.waitForTimeout(300);
  await page.click('#btnModes'); await page.waitForTimeout(500);
  check('10 mode cards render (4.8.0: + Full Duty)', await page.evaluate(() => document.querySelectorAll('#modesGrid .mode-card').length) === 10);
  await page.click('#btnBackModes'); await page.waitForTimeout(300);
  await page.click('#btnProfile'); await page.waitForTimeout(500);
  check('profile renders 30 achievement chips', await page.evaluate(() => document.querySelectorAll('#profBody .ach-chip').length) === 30);

  // 3. graph worker validation result (console line from ?validate=1)
  // (emitted during boot; captured here via page console — re-run fresh)
  const validateMsg = await page.evaluate(async () => {
    const { validateNetwork } = await import('./core/NetworkValidator.js');
    const r = await validateNetwork(window.BR3D.config);
    return r;
  });
  check('graph worker: 0 unreachable pairs', validateMsg.unreachable === 0 && validateMsg.components === 1, validateMsg);
  check('worker source used (not fallback)', validateMsg.source === 'worker', validateMsg.source);

  // 4. errors
  check('zero page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  await browser.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL BOOT CHECKS PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
