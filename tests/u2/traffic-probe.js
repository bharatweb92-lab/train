// UPDATE-02 I10 congestion probe — runs on BOTH builds (v4.4 baseline and v4.5) using only
// the long-standing __dbg.aiState / __dbg.stepAi / __dbg.yards hooks, so before/after
// numbers come from the same measurement.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/traffic-probe.js <projectUrl> <label> [simMinutes]
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2], LABEL = process.argv[3] || 'run', MIN = +(process.argv[4] || 60);
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  await p.evaluate(() => { const k = 'bharatRail3Dsave'; let o = {}; try { o = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {} Object.assign(o, { selTrain: 'wap4', difficulty: 'casual', aiDensity: 'medium' }); localStorage.setItem(k, JSON.stringify(o)); });
  await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => __dbg.hold(true));
  const res = await p.evaluate((MIN) => {
    const D = __dbg, dt = 0.1, sampleEvery = 30, steps = Math.round(sampleEvery / dt);
    const samples = [], occSince = new Map(), occDur = [], maxOcc = { dur: 0, who: null, at: null };
    const stillFor = new Map();
    let worstStill = { t: 0, who: null };
    const svc = () => (D.aiState() || []);
    for (let t = 0; t < MIN * 60; t += sampleEvery) {
      D.stepAi(steps, dt);
      const st = svc();
      const active = st.filter(a => a.state ? a.state !== 'inactive' && a.state !== 'scheduled' : true);
      const stopped = active.filter(a => a.v < 0.5);
      const holding = active.filter(a => a.hold);
      // clustering: trains within 1500 m of another train
      let clustered = 0;
      for (const a of active) if (active.some(b2 => b2 !== a && Math.abs(b2.s - a.s) < 1500)) clustered++;
      // longest continuous standstill per train
      for (const a of active) {
        const key = a.id || a.label;
        if (a.v < 0.5) { stillFor.set(key, (stillFor.get(key) || 0) + sampleEvery); if (stillFor.get(key) > worstStill.t) worstStill = { t: stillFor.get(key), who: key, at: a.yard || a.hold || Math.round(a.s) }; }
        else stillFor.set(key, 0);
      }
      // platform occupancy durations (AI only)
      const Y = D.yards();
      const now = new Set();
      Y.forEach(y => y.occ.forEach((o, no) => {
        if (!o || o === 'PLAYER' || /stabled/.test(o)) return;
        const k = y.id + '#' + no + '|' + o; now.add(k);
        if (!occSince.has(k)) occSince.set(k, t);
      }));
      for (const [k, t0] of occSince) if (!now.has(k)) { const d = t - t0; occDur.push(d); if (d > maxOcc.dur) maxOcc.dur = d, maxOcc.who = k; occSince.delete(k); }
      for (const [k, t0] of occSince) { const d = t - t0 + sampleEvery; if (d > maxOcc.dur) { maxOcc.dur = d; maxOcc.who = k + ' (still)'; } }
      samples.push({ t, n: active.length, stopped: stopped.length, holding: holding.length, clustered });
    }
    const avg = k => Math.round(samples.reduce((a, s) => a + s[k], 0) / samples.length * 100) / 100;
    const cats = svc().map(a => a.label);
    return { minutes: MIN, trains: samples[0] ? samples[0].n : 0, avgStopped: avg('stopped'), avgHolding: avg('holding'), avgClustered: avg('clustered'),
      maxStopped: Math.max(...samples.map(s => s.stopped)), worstStandstillS: worstStill, longestAiPlatformOccupancyS: maxOcc,
      occDurMedianS: occDur.length ? occDur.sort((a, b) => a - b)[Math.floor(occDur.length / 2)] : null, occCount: occDur.length,
      completed: (D.aiServices && D.aiServices().completed) || null, labels: cats, finalState: svc().map(a => ({ label: a.label, s: a.s, v: a.v, dir: a.dir, yard: a.yard, hold: a.hold, state: a.state || null })) };
  }, MIN);
  res.errors = errs.length;
  console.log(JSON.stringify(res, null, 1));
  fs.mkdirSync('/tmp/u2', { recursive: true });
  fs.writeFileSync(`/tmp/u2/traffic_${LABEL}.json`, JSON.stringify(res, null, 1));
  await b.close();
})().catch(e => { console.error(e); process.exit(2); });
