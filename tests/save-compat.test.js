/**
 * Save compatibility test: legacy v2 save upgrades, corruption recovery,
 * export/import round trip. Run: NODE_PATH=<playwright> node tests/save-compat.test.js [baseUrl]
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

  // A. v2 save (old schema) upgrades and preserves progress
  const ctx = await browser.newContext({ viewport: { width: 800, height: 500 } });
  await ctx.addInitScript(() => {
    const legacyTitles = ['Dawn Patrol','Whistle Run','Monsoon Local','Sunset Sprint','Signal Sniper','Midnight Vande','Coal Rush','The Long Descent','Gaya Yard Master','Fog Runner','Ganga Crossing','Rush Hour Hero','Mission Raftaar','The Night Mail','Monsoon Marathon','RAIL EMPEROR FINALE'];
    const stars = {}; legacyTitles.forEach(t => stars[t] = 1);
    localStorage.setItem('bharatRail3Dsave', JSON.stringify({ stars, selTrain: 'wap4', sfx: true, voice: false, theme: 0, garland: true, gfx: 2 }));
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 120)));
  await page.goto(`${BASE}/bharat-rail-3d/index.html`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.BR3D && window.BR3D.save, null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const upgraded = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('bharatRail3Dsave'));
    return { v: s.v, coins: s.coins, xp: s.xp, hasStats: !!s.stats, hasAch: !!s.ach, hasVol: !!s.vol,
             starsKept: Object.keys(s.stars).length, theme: s.theme, gfx: s.gfx };
  });
  check('v2 save upgraded to v4 (4.6.0) additively', upgraded.v === 4 && upgraded.hasStats && upgraded.hasAch && upgraded.hasVol, upgraded);
  check('v2 stars preserved (16 starred missions)', upgraded.starsKept === 16, upgraded.starsKept);
  check('v2 gfx/theme preserved (same tier names)', upgraded.gfx === 2 && upgraded.theme === 0, upgraded);
  check('economy granted to upgraded save', typeof upgraded.coins === 'number' && upgraded.coins >= 400, upgraded.coins);
  check('no errors during upgrade', errors.length === 0, errors.join('|'));
  // export round trip via the shell API
  const exported = await page.evaluate(() => window.BR3D.save.export());
  check('export returns valid JSON with v4', (() => { try { return JSON.parse(exported).v === 4; } catch (e) { return false; } })());
  await ctx.close();

  // B. corrupt save → recovery + backup, game still boots
  const ctx2 = await browser.newContext({ viewport: { width: 800, height: 500 } });
  await ctx2.addInitScript(() => { localStorage.setItem('bharatRail3Dsave', '{corrupt!!'); });
  const page2 = await ctx2.newPage();
  const errors2 = [];
  page2.on('pageerror', e => errors2.push(e.message.slice(0, 120)));
  await page2.goto(`${BASE}/bharat-rail-3d/index.html`, { waitUntil: 'load', timeout: 60000 });
  await page2.waitForFunction(() => window.BR3D && window.BR3D.save, null, { timeout: 90000 }).catch(() => {});
  await page2.waitForTimeout(4000);
  const recovery = await page2.evaluate(() => ({
    booted: !!window.__dbg,
    backup: !!localStorage.getItem('bharatRail3Dsave_corrupt'),
    fresh: (() => { try { return JSON.parse(localStorage.getItem('bharatRail3Dsave')).v; } catch (e) { return null; } })()
  }));
  check('corrupt save quarantined + backup kept', recovery.backup === true, recovery);
  check('game recovers with fresh defaults', recovery.booted && recovery.fresh === 4, recovery);
  check('no errors during recovery', errors2.length === 0, errors2.join('|'));
  await ctx2.close();

  // C. import API round trip (real reload applied)
  const ctx3 = await browser.newContext({ viewport: { width: 800, height: 500 } });
  const page3 = await ctx3.newPage();
  await page3.goto(`${BASE}/bharat-rail-3d/index.html`, { waitUntil: 'load', timeout: 60000 });
  await page3.waitForFunction(() => window.BR3D && window.BR3D.save, null, { timeout: 90000 }).catch(() => {});
  await page3.waitForTimeout(4000);
  const importRes = await page3.evaluate(() => window.BR3D.save.import(JSON.stringify({ v: 3, stars: { 'Dawn Patrol': 3 }, coins: 1234, xp: 99 })));
  check('valid import accepted', importRes.ok === true, importRes);
  await page3.waitForTimeout(12000); // import schedules a reload; give it time to fire
  await page3.waitForFunction(() => !!window.__dbg, null, { timeout: 120000 }).catch(() => {});
  await page3.waitForTimeout(3000); // then wait for full re-boot
  await page3.waitForFunction(() => window.BR3D && window.BR3D.save, null, { timeout: 120000 }).catch(() => {});
  const afterReload = await page3.evaluate(() => {
    let s = null;
    try { s = JSON.parse(localStorage.getItem('bharatRail3Dsave')); } catch (e) {}
    return { booted: !!window.__dbg && !!window.BR3D, starsKept: s && s.stars ? s.stars['Dawn Patrol'] : null, coins: s ? s.coins : null };
  });
  check('import survives reload (additive merge intact)', afterReload.booted && afterReload.starsKept === 3 && afterReload.coins >= 1234, afterReload);
  await page3.waitForFunction(() => window.BR3D && window.BR3D.save, null, { timeout: 120000 }).catch(() => {});
  const invalidRes = await page3.evaluate(() => window.BR3D.save.import('{"theme": 99}'));
  check('invalid import rejected with reasons', invalidRes.ok === false && invalidRes.problems.length > 0, invalidRes);
  await ctx3.close();


  await browser.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL SAVE CHECKS PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
