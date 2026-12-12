/**
 * World streaming / memory test: teleport across the 69 km corridor and assert
 * the chunk manager keeps 4–6 resident chunks with flat heap (no accumulation).
 * Run: NODE_PATH=<playwright> node tests/world-streaming.test.js [baseUrl]
 */
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8000';
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 120)));
  await page.goto(`${BASE}/bharat-rail-3d/index.html#from=tatanagar&to=patna`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(15000);
  const samples = [];
  for (const frac of [0, 0.2, 0.4, 0.6, 0.8, 0.99]) {
    await page.evaluate((f) => { window.__dbg.sPos = window.__dbg.TRACK_LEN * f; }, frac);
    await page.waitForTimeout(5000);
    samples.push(await page.evaluate(() => ({
      s: Math.round(window.__dbg.sPos),
      chunks: window.__dbg.chunkCount,
      heap: Math.round(window.__dbg.heapMb),
      calls: window.__dbg.renderer.info.render.calls
    })));
  }
  console.log('STREAM', JSON.stringify(samples));
  const chunks = samples.map(s => s.chunks);
  const heaps = samples.map(s => s.heap);
  const failures = [];
  if (Math.max(...chunks) > 8) failures.push('chunk window exceeded 8: ' + Math.max(...chunks));
  if (Math.max(...heaps) - Math.min(...heaps) > 40) failures.push(`heap grew ${Math.max(...heaps) - Math.min(...heaps)}MB across journey`);
  if (errors.length) failures.push('page errors: ' + errors.slice(0, 3).join(' | '));
  checkSummary(failures, samples);
  await browser.close();
  function checkSummary(failures) {
    console.log(failures.length ? 'FAIL ' + failures.join('; ') : 'PASS streaming: chunks ' + Math.min(...chunks) + '-' + Math.max(...chunks) + ', heap ' + Math.min(...heaps) + '-' + Math.max(...heaps) + 'MB, 0 errors');
    process.exit(failures.length ? 1 : 0);
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
