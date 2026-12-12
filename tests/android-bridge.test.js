/** Native Android bridge behavior with mocked Capacitor plugins (Chromium). */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => {
    const mock = { events: {}, bars: [], writes: [], shares: [], exits: 0, splashHides: 0 };
    window.__androidMock = mock;
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        App: {
          addListener: (name, callback) => {
            mock.events[name] = callback;
            return Promise.resolve({ remove: async () => { delete mock.events[name]; } });
          },
          exitApp: () => { mock.exits += 1; }
        },
        SafeArea: {
          setSystemBarsStyle: async () => {},
          hideSystemBars: async () => { mock.bars.push('hide'); },
          showSystemBars: async () => { mock.bars.push('show'); }
        },
        SplashScreen: { hide: async () => { mock.splashHides += 1; } },
        Filesystem: {
          writeFile: async (options) => {
            mock.writes.push(options);
            return { uri: `file:///data/cache/${options.path}` };
          }
        },
        Share: {
          share: async (options) => { mock.shares.push(options); return { activityType: 'mock' }; }
        }
      }
    };
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 180)));
  await page.goto(`${BASE}/bharat-rail-3d/index.html#from=tatanagar&to=patna`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.BR3D && window.BR3DAndroid && document.getElementById('loadScreen').classList.contains('done'), null, { timeout: 90000 });
  await page.waitForTimeout(500);

  const initial = await page.evaluate(async () => ({
    nativeClass: document.documentElement.classList.contains('native-android'),
    reason: window.BR3D.sw.reason,
    registration: !!(await navigator.serviceWorker.getRegistration()),
    bars: window.__androidMock.bars.slice(),
    splashHides: window.__androidMock.splashHides,
    hasBack: typeof window.__androidMock.events.backButton === 'function'
  }));
  assert.equal(initial.nativeClass, true);
  assert.equal(initial.reason, 'native-bundle');
  assert.equal(initial.registration, false);
  assert.equal(initial.bars.at(-1), 'hide');
  assert.ok(initial.splashHides >= 1);
  assert.equal(initial.hasBack, true);
  console.log('PASS native boot, bundled-cache bypass, splash, and immersive driving');

  const back = () => page.evaluate(() => window.__androidMock.events.backButton());
  await back();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => !document.getElementById('pauseMenu').classList.contains('hidden')), true);
  assert.equal(await page.evaluate(() => window.__androidMock.bars.at(-1)), 'show');
  await back();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById('pauseMenu').classList.contains('hidden')), true);
  console.log('PASS Back pauses/resumes gameplay and toggles system bars');

  await page.click('#btnPause');
  await page.click('#btnPauseToMain');
  await page.click('#btnSettings');
  await back();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => !document.getElementById('scrMain').classList.contains('hidden') && document.getElementById('scrSettings').classList.contains('hidden')), true);
  await back();
  assert.equal(await page.evaluate(() => window.__androidMock.exits), 0);
  assert.equal(await page.evaluate(() => !document.getElementById('androidNativeNotice').hidden), true);
  await back();
  assert.equal(await page.evaluate(() => window.__androidMock.exits), 1);
  console.log('PASS submenu Back and main-menu double-Back exit guard');

  const jsonExport = await page.evaluate(async () => {
    const raw = window.BR3D.save.export();
    for (let i = 0; i < 50 && window.__androidMock.shares.length < 1; i++) await new Promise(r => setTimeout(r, 50));
    return { raw, write: window.__androidMock.writes[0], share: window.__androidMock.shares[0] };
  });
  assert.ok(jsonExport.write && jsonExport.share);
  assert.match(jsonExport.write.path, /^exports\/.*bharat-rail-3d-save\.json$/);
  assert.equal(Buffer.from(jsonExport.write.data, 'base64').toString('utf8'), jsonExport.raw);
  assert.equal(jsonExport.share.url, `file:///data/cache/${jsonExport.write.path}`);

  await page.evaluate(async () => {
    const a = document.createElement('a');
    a.download = 'BharatRail3D-test.png';
    a.href = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    a.click();
    for (let i = 0; i < 50 && window.__androidMock.shares.length < 2; i++) await new Promise(r => setTimeout(r, 50));
  });
  const pngWrites = await page.evaluate(() => window.__androidMock.writes.map(w => w.path));
  assert.ok(pngWrites.some(p => /BharatRail3D-test\.png$/.test(p)));
  console.log('PASS Blob JSON backups and data-URL PNGs use native save/share');

  assert.deepEqual(errors, []);
  console.log('PASS zero native-bridge page errors\n\nALL ANDROID BRIDGE CHECKS PASS');
  await browser.close();
})().catch((error) => {
  console.error('FATAL', error);
  process.exit(1);
});
