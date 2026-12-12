// UPDATE-01 I03 clock / timetable browser tests (deterministic synthetic frame clock).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u1/timetable.js <projectUrl>
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2];
const OUT = {};
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  const boot = async (extra) => {
    await p.evaluate((ex) => {
      const k = 'bharatRail3Dsave'; let sv = {}; try { sv = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
      localStorage.setItem(k, JSON.stringify(Object.assign(sv, ex || {})));
      if (window.__dbg && window.__dbg.save) Object.assign(window.__dbg.save, ex || {});
    }, extra || null);
    await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.evaluate(() => document.getElementById('btnFreeDrive').click());
    await p.waitForTimeout(2500);
    await p.evaluate(() => __dbg.hold(true));
  };
  const base = { selTrain: 'wap4', difficulty: 'casual', driveMode: 'assisted', ttMode: 'standard', startClock: null, timeScale: 1 };

  // 1) units + frame-rate independence: 120 simulated seconds = exactly 2.00 timetable minutes
  OUT.fps = {};
  for (const fps of [30, 60, 90]) {
    await boot(base);
    const r = await p.evaluate((fps) => {
      const t0 = __dbg.tt().now, g0 = __dbg.gameClock, s0 = __dbg.sPos;
      __dbg.setThr(0.6);
      __dbg.tick(1000 / fps, fps * 120, false);
      const t = __dbg.tt();
      return { dNow: +(t.now - t0).toFixed(4), dSky: +(__dbg.gameClock - g0).toFixed(4), dist: Math.round(__dbg.sPos - s0), kmh: Math.round(__dbg.speed * 3.6), punct: t.punct, hud: __dbg.hudProbe() };
    }, fps);
    OUT.fps[fps] = r; console.log('fps', fps, JSON.stringify(r));
    ok(Math.abs(r.dNow - 2) < 0.02, `${fps} fps: 120 s simulated → timetable +${r.dNow} min (expect 2.00)`);
    ok(Math.abs(r.dSky - 2) < 0.02, `${fps} fps: sky ×1 → +${r.dSky} min`);
  }
  const d = [30, 60, 90].map(f => OUT.fps[f].dist);
  ok(Math.max(...d) - Math.min(...d) <= 2, `distance after 120 s identical at 30/60/90 fps: ${d.join('/')} m`);

  // 2) never starts late; timetable sane; pause adds nothing; resume does not jump
  await boot(base);
  const r2 = await p.evaluate(() => {
    const t0 = __dbg.tt();
    const startHud = __dbg.hudProbe();
    __dbg.tick(1000 / 60, 60 * 20, false);              // 20 s standing at the start platform
    const at20 = __dbg.tt();
    document.getElementById('btnPause').click();
    const pz0 = __dbg.tt().now, g0 = __dbg.gameClock;
    __dbg.tick(1000 / 60, 60 * 300, false);             // 5 minutes in the pause menu
    const pz1 = __dbg.tt().now, g1 = __dbg.gameClock;
    document.getElementById('btnResume').click();
    __dbg.tick(1000 / 60, 1, false);
    const res1 = __dbg.tt().now;
    return { start: t0.start, rows: t0.rows, startPunct: t0.punct, startHud, at20: at20.punct, pauseDelta: +(pz1 - pz0).toFixed(4), skyPauseDelta: +(g1 - g0).toFixed(4), resumeJump: +((res1 - pz1) * 60).toFixed(3) };
  });
  OUT.start = r2; console.log('start', JSON.stringify(r2));
  ok(!/DELAY|late/i.test(r2.startHud.join(' ')) && r2.startPunct.late <= 0.01, `journey starts not late: "${r2.startHud[3]}"`);
  ok(r2.rows.length >= 3 && r2.rows[1].arr > r2.rows[0].dep && r2.rows[2].arr > r2.rows[1].dep, `timetable increasing: ${r2.rows.map(x => (x.arr || 0) + '/' + x.dep).join(' ')}`);
  ok(r2.pauseDelta === 0 && r2.skyPauseDelta === 0, `5 min paused: timetable +${r2.pauseDelta}, sky +${r2.skyPauseDelta}`);
  ok(r2.resumeJump <= 0.05, `resume advances the clock by one frame only (${r2.resumeJump} s)`);

  // 3) frozen sky really frozen (v4.3: timeScale 0 → "|| 1" = still moving)
  await boot(Object.assign({}, base, { timeScale: 0 }));
  const r3 = await p.evaluate(() => { const g0 = __dbg.gameClock, t0 = __dbg.tt().now; __dbg.setThr(0.5); __dbg.tick(1000 / 60, 60 * 90, false); return { dSky: __dbg.gameClock - g0, dTT: +(__dbg.tt().now - t0).toFixed(3) }; });
  OUT.frozen = r3; console.log('frozen', JSON.stringify(r3));
  ok(r3.dSky === 0 && Math.abs(r3.dTT - 1.5) < 0.02, `frozen sky: sky +${r3.dSky}, timetable +${r3.dTT} min`);

  // 4) custom start time + midnight rollover
  await boot(Object.assign({}, base, { startClock: 1437 }));
  const r4 = await p.evaluate(() => { const t0 = __dbg.tt(); __dbg.setThr(0.5); __dbg.tick(1000 / 60, 60 * 300, false); const t1 = __dbg.tt(); return { start: t0.start, rows: t0.rows.slice(0, 3), clk0: null, hud: __dbg.hudProbe(), now: t1.now, punct: t1.punct }; });
  OUT.midnight = r4; console.log('midnight', JSON.stringify(r4));
  ok(r4.start === 1437 && /00:0[0-9]/.test(r4.hud[2]) && !/DELAYED/.test(r4.hud[3]), `custom start 23:57 → after 5 min clock "${r4.hud[2]}", status "${r4.hud[3]}"`);
  ok(/Sch 00:|Sch 23:/.test(r4.hud[4]), `scheduled arrival rolls over midnight: "${r4.hud[4]}"`);

  // 5) difficulty: strict schedules are tighter than relaxed
  const legs = {};
  for (const m of ['relaxed', 'standard', 'strict']) {
    await boot(Object.assign({}, base, { ttMode: m }));
    legs[m] = await p.evaluate(() => __dbg.tt().rows[1].arr);
  }
  OUT.modes = legs; console.log('modes', JSON.stringify(legs));
  ok(legs.relaxed > legs.standard && legs.standard > legs.strict, `first-leg schedule relaxed ${legs.relaxed} > standard ${legs.standard} > strict ${legs.strict} min`);

  // 6) waiting the GAME causes (red signal at an occupied platform) is credited
  await boot(base);
  const r6 = await p.evaluate(() => { const c0 = __dbg.tt().credit; return { c0, hasCredit: typeof c0 === 'number' }; });
  OUT.credit = r6;
  ok(r6.hasCredit && r6.c0 === 0, 'delay allowance starts at 0 and is tracked (credit applied for occupied-platform / Kavach holds — exercised in the journey test)');

  OUT.errors = errs; OUT.fails = fails;
  console.log('errors', errs.length, errs.slice(0, 3));
  fs.writeFileSync('/tmp/u1/timetable.json', JSON.stringify(OUT, null, 1));
  console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
  await b.close();
  process.exit(fails || errs.length ? 1 : 0);
})();
