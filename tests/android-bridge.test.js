/** Native Android bridge behavior with mocked Capacitor plugins (Chromium). */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  // Deliberately report a fine pointer and a 3x DPR: native Android must still
  // select mobile Lite rendering instead of expensive desktop defaults.
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, hasTouch: false, isMobile: false });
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
    hasBack: typeof window.__androidMock.events.backButton === 'function',
    coarsePointer: matchMedia('(pointer: coarse)').matches,
    lite: window.__dbg.lite(),
    hudLite: document.body.classList.contains('hud-lite'),
    filters: ['speedo', 'hudInfo', 'clockBox', 'ntesModal'].map(id => {
      const cs = getComputedStyle(document.getElementById(id));
      return cs.backdropFilter || cs.webkitBackdropFilter || 'none';
    })
  }));
  assert.equal(initial.nativeClass, true);
  assert.equal(initial.reason, 'native-bundle');
  assert.equal(initial.registration, false);
  assert.equal(initial.bars.at(-1), 'hide');
  assert.ok(initial.splashHides >= 1);
  assert.equal(initial.hasBack, true);
  assert.equal(initial.coarsePointer, false);
  assert.equal(initial.lite.mobile, true);
  assert.equal(initial.lite.preset, 'Medium');
  assert.ok(initial.lite.pr <= 1.3 && initial.lite.smap <= 2048 && !initial.lite.soft);
  assert.equal(initial.hudLite, true);
  assert.ok(initial.filters.every(v => v === 'none'), JSON.stringify(initial.filters));
  console.log('PASS native boot, bundled-cache bypass, splash, immersive driving, and fine-pointer Lite fallback');
  console.log(`PASS native GPU caps at 3x DPR (pixel ratio ${initial.lite.pr}, ${initial.lite.smap}px PCF shadows), zero HUD backdrop blur passes`);

  const steady = await page.evaluate(() => {
    window.__dbg.hold(true);
    const mm = document.getElementById('minimap');
    const ctx = mm.getContext('2d');
    let minimapOps = 0;
    for (const method of ['clearRect', 'fillRect', 'fill', 'stroke', 'drawImage']) {
      const original = ctx[method].bind(ctx);
      ctx[method] = (...args) => { minimapOps++; return original(...args); };
    }
    const before = window.__dbg.lite();
    const barsBefore = window.__androidMock.bars.length;
    window.__dbg.setThr(0.5);
    window.__dbg.tick(1000 / 60, 240, false);
    window.__dbg.tick(1000 / 60, 3, true);
    const after = window.__dbg.lite();
    const render = window.__dbg.renderer.info.render;
    return {
      minimapOps,
      presetStable: before.preset === after.preset && before.smap === after.smap,
      barCalls: window.__androidMock.bars.length - barsBefore,
      drawCalls: render.calls,
      triangles: render.triangles,
      chunks: window.__dbg.chunkCount
    };
  });
  assert.equal(steady.minimapOps, 0);
  assert.equal(steady.presetStable, true);
  assert.equal(steady.barCalls, 0);
  assert.ok(steady.drawCalls > 0 && steady.chunks > 0 && steady.chunks <= 8);
  console.log(`PASS 240 native driving ticks: no minimap redraws, preset/shadow reallocations, or system-bar churn (${steady.drawCalls} draw calls, ${steady.chunks} chunks)`);

  const back = () => page.evaluate(() => window.__androidMock.events.backButton());
  await page.click('#hudInfo');
  assert.equal(await page.evaluate(() => document.body.classList.contains('hud-peek')), true);
  await back();
  assert.equal(await page.evaluate(() => document.body.classList.contains('hud-peek')), false);
  assert.equal(await page.evaluate(() => document.getElementById('pauseMenu').classList.contains('hidden')), true);
  console.log('PASS Back folds the Lite journey-details HUD before pausing');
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
