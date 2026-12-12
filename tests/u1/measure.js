// UPDATE-01 before/after measurement harness.
// usage: node tests/u1/measure.js <baseUrlOfProject> <label> [tests]
//   e.g. node tests/u1/measure.js http://localhost:8000/bharat-rail-3d new thr,cam,tt,vcd
// Uses only __dbg hooks that exist in BOTH builds (tools/u1/p_hooks.py).
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2], LABEL = process.argv[3] || 'run';
const TESTS = (process.argv[4] || 'thr,cam,tt,vcd').split(',');
const OUT = {};
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  const boot = async (extra) => {
    await p.goto(`${BASE}/index.html?m=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.evaluate((ex) => { localStorage.setItem('u1probe', '1'); if (ex) Object.assign(window.__dbg.save, ex); }, extra || null);
    await p.evaluate(() => document.getElementById('btnFreeDrive').click());
    await p.waitForTimeout(2500);
    await p.evaluate(() => {
      window.__toasts = [];
      const el = document.getElementById('toast');
      new MutationObserver(() => window.__toasts.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
      __dbg.hold(true);
    });
  };
  if (TESTS.includes('thr')) {
    OUT.thr = {};
    for (const pct of [0.05, 0.25, 0.5]) {
      await boot();
      const r = await p.evaluate(async (pct) => {
        // leave the platform first on the same footing in both builds
        __dbg.setThr(pct);
        const rows = [];
        for (let t = 0; t < 240; t += 10) {
          __dbg.tick(1000 / 60, 600, false);
          rows.push([t + 10, Math.round(__dbg.speed * 3.6 * 10) / 10]);
        }
        const out = { rows };
        __dbg.setThr(0);
        const v0 = __dbg.speed;
        __dbg.tick(1000 / 60, 1800, false);
        out.coast30s = [Math.round(v0 * 36) / 10, Math.round(__dbg.speed * 36) / 10];
        out.emg = __dbg.emg;
        return out;
      }, pct);
      OUT.thr[pct] = r;
      console.log('thr', pct, JSON.stringify(r.rows.filter((x, i) => i % 3 === 2)), 'coast', r.coast30s);
    }
  }
  if (TESTS.includes('cam')) {
    OUT.cam = {};
    await boot();
    for (const cam of [0, 1, 4, 8]) {
      for (const fps of [30, 60, 90]) {
        const r = await p.evaluate(([cam, fps]) => {
          __dbg.camMode = cam;
          const spec = __dbg.save; void spec;
          __dbg.sPos = 30000; __dbg.setThr(1); __dbg.speed = 33; // WAP-4 max 33 m/s (119 km/h)
          __dbg.tick(1000 / fps, fps * 3, false);   // settle lerps
          const rel = [];
          for (let i = 0; i < fps * 3; i++) { __dbg.speed = 33; __dbg.tick(1000 / fps, 1, false); rel.push(__dbg.camRel()); }
          // high-frequency jitter of the camera relative to the RENDERED loco:
          // RMS of the second difference of the loco-local camera offset (m)
          let s2 = 0, n = 0, mx = 0;
          for (let i = 1; i < rel.length - 1; i++) {
            const dx = rel[i + 1].x - 2 * rel[i].x + rel[i - 1].x, dy = rel[i + 1].y - 2 * rel[i].y + rel[i - 1].y, dz = rel[i + 1].z - 2 * rel[i].z + rel[i - 1].z;
            const m = Math.hypot(dx, dy, dz); s2 += m * m; n++; if (m > mx) mx = m;
          }
          // world-space smoothness of the camera path itself (second difference)
          let w2 = 0;
          for (let i = 1; i < rel.length - 1; i++) {
            const dx = rel[i + 1].cx - 2 * rel[i].cx + rel[i - 1].cx, dy = rel[i + 1].cy - 2 * rel[i].cy + rel[i - 1].cy, dz = rel[i + 1].cz - 2 * rel[i].cz + rel[i - 1].cz;
            w2 += dx * dx + dy * dy + dz * dz;
          }
          // loco vertical bob (rendered)
          let ly0 = Infinity, ly1 = -Infinity; rel.forEach(q => { ly0 = Math.min(ly0, q.ly); ly1 = Math.max(ly1, q.ly); });
          return { relJitterRms: +(Math.sqrt(s2 / n) * 1000).toFixed(1), relJitterMax: +(mx * 1000).toFixed(1), worldJerkRms: +(Math.sqrt(w2 / n) * 1000).toFixed(1), locoBobMm: +((ly1 - ly0) * 1000).toFixed(1) };
        }, [cam, fps]);
        OUT.cam[cam + '@' + fps] = r;
        console.log('cam', cam, 'fps', fps, JSON.stringify(r));
      }
    }
  }
  if (TESTS.includes('tt')) {
    await boot();
    const r = await p.evaluate(() => {
      const hud = () => ['clkTime', 'clkNext', 'clkStatus'].map(id => (document.getElementById(id) || {}).textContent);
      const rows = [{ t: 0, clock: __dbg.gameClock, hud: hud() }];
      __dbg.setThr(1);
      for (let t = 30; t <= 120; t += 30) { __dbg.tick(1000 / 60, 1800, false); rows.push({ t, clock: Math.round(__dbg.gameClock * 10) / 10, s: Math.round(__dbg.sPos), kmh: Math.round(__dbg.speed * 3.6), hud: hud() }); }
      return rows;
    });
    OUT.tt = r;
    r.forEach(x => console.log('tt', JSON.stringify(x)));
  }
  if (TESTS.includes('vcd')) {
    await boot();
    const r = await p.evaluate(() => {
      __dbg.sPos = 30000; __dbg.setThr(0.5);
      let ebs = 0, last = false; const at = [];
      for (let i = 0; i < 180 * 10; i++) {
        if (__dbg.speed < 16) __dbg.speed = 16.7;
        __dbg.tick(1000 / 60, 6, false);
        const e = __dbg.emg; if (e && !last) { ebs++; at.push(Math.round(i / 10)); __dbg.setThr(0.5); } last = e;
      }
      return { simSeconds: 180, emergencyBrakes: ebs, atSec: at, toasts: [...new Set(window.__toasts)].filter(t => /VCD|Vigil|attention|emergency|Emergency/i.test(t)).slice(0, 6) };
    });
    OUT.vcd = r;
    console.log('vcd', JSON.stringify(r));
  }
  OUT.errors = errs;
  console.log('errors', errs.length, errs.slice(0, 3));
  fs.mkdirSync('/tmp/u1', { recursive: true });
  fs.writeFileSync(`/tmp/u1/measure-${LABEL}.json`, JSON.stringify(OUT, null, 1));
  await b.close();
})();
