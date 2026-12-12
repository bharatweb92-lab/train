// UPDATE-01 I04 (assisted throttle) + I06 (vigilance / emergency reasons) browser tests.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u1/drive.js <projectUrl> [thr,vcd]
// Deterministic: drives the real game loop through __dbg.tick (synthetic frame clock).
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2];
const TESTS = (process.argv[3] || 'thr,vcd').split(',');
const ONLY = process.argv[4] ? process.argv[4].split(',') : null;
const OUT = { thr: [], vcd: {} };
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  // settings must be in localStorage BEFORE the game boots (the train is chosen at load)
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  const boot = async (extra) => {
    await p.evaluate((ex) => {
      const k = 'bharatRail3Dsave';
      let sv = {}; try { sv = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
      localStorage.setItem(k, JSON.stringify(Object.assign(sv, ex || {})));
      if (window.__dbg && window.__dbg.save) Object.assign(window.__dbg.save, ex || {}); // the game persists its save on unload
    }, extra || null);
    await p.goto(`${BASE}/index.html?d=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.evaluate((ex) => { Object.assign(window.__dbg.save, ex || {}); }, extra || null);
    await p.evaluate(() => document.getElementById('btnFreeDrive').click());
    await p.waitForTimeout(2500);
    await p.evaluate(() => { __dbg.hold(true); });
  };
  if (TESTS.includes('thr')) {
    const cfgs = [['wap4', 30], ['wap4', 60], ['wap4', 90], ['wag9', 30], ['wag9', 60], ['wag9', 90], ['vande', 60], ['emu', 60], ['wdm3a', 60]];
    for (const [train, fps] of cfgs.filter(c => !ONLY || ONLY.includes(c[0] + '@' + c[1]))) {
      await boot({ selTrain: train, difficulty: 'casual', driveMode: 'assisted' });
      const r = await p.evaluate(([fps]) => {
        const D = () => __dbg.drv();
        const max = D().max;
        const seg = (pct, secs, brk) => {
          if (brk !== undefined) __dbg.setBrk(brk); else __dbg.setThr(pct);
          const tgt = pct * max, series = [];
          for (let t = 0; t < secs; t++) { __dbg.tick(1000 / fps, fps, false); series.push(D().kmh); }
          const last = series.slice(-40), mean = last.reduce((a, c) => a + c, 0) / last.length;
          const sd = Math.sqrt(last.reduce((a, c) => a + (c - mean) ** 2, 0) / last.length);
          let t95 = null; for (let i = 0; i < series.length; i++) if (Math.abs(series[i] - tgt) <= Math.max(1.5, 0.05 * tgt)) { t95 = i + 1; break; }
          // oscillation: sign changes of (v - target) after first reaching the band
          let flips = 0; if (t95) for (let i = t95; i < series.length; i++) if (Math.sign(series[i] - tgt) !== Math.sign(series[i - 1] - tgt) && Math.abs(series[i] - tgt) > 0.6) flips++;
          if (pct === 0.3 && brk === undefined) window.__ser = series.map(x => +x.toFixed(1));
          return { pct, tgt: +tgt.toFixed(1), final: +series[series.length - 1].toFixed(1), mean40: +mean.toFixed(1), sd40: +sd.toFixed(2), maxV: +Math.max(...series).toFixed(1), minV: +Math.min(...series).toFixed(1), t95, flips, emg: __dbg.emg, mode: D().mode };
        };
        const res = { max: +max.toFixed(1) };
        res.a50 = seg(0.5, 200);
        res.a80 = seg(0.8, 110);
        res.a30 = seg(0.3, 150); window.__a30 = res.a30;
        const v0 = D().kmh; res.coast = seg(0, 20); res.coast.v0 = +v0.toFixed(1);
        res.brake = seg(0, 70, 0.6);
        res.hud = document.getElementById('drvLine').textContent;
        res.ser30 = window.__ser;
        return res;
      }, [fps]);
      r.train = train; r.fps = fps; r.trainNow = await p.evaluate(() => document.getElementById('trainLbl').textContent);
      if (!r.trainNow) throw new Error('no train label');
      OUT.thr.push(r);
      console.log(train, fps, r.trainNow, JSON.stringify({ a50: r.a50, a80: r.a80, a30: r.a30, coast: [r.coast.v0, r.coast.final], brake: r.brake.final }));
      for (const k of ['a50', 'a80', 'a30']) {
        const g = r[k];
        ok(Math.abs(g.mean40 - g.tgt) <= Math.max(1.5, 0.04 * g.tgt) && g.sd40 < 0.6 && g.flips <= 2 && g.maxV <= g.tgt + Math.max(3, 0.06 * g.tgt) + (k === 'a30' ? 99 : 0),
          `${train}@${fps} ${k}: target ${g.tgt} mean ${g.mean40} sd ${g.sd40} flips ${g.flips} peak ${g.maxV} t95 ${g.t95}s`);
      }
      ok(r.coast.final < r.coast.v0 && r.coast.final > r.coast.v0 - 15, `${train}@${fps} zero throttle coasts ${r.coast.v0}→${r.coast.final}`);
      ok(r.brake.final < 0.5, `${train}@${fps} brake stops the train (${r.brake.final} km/h)`);
    }
    // Manual Simulation keeps the v4.3 traction law (lever = power, no speed target)
    await boot({ selTrain: 'wap4', difficulty: 'casual', driveMode: 'manual' });
    const m = await p.evaluate(() => { __dbg.setThr(0.25); const v = []; for (let t = 0; t < 120; t++) { __dbg.tick(1000 / 60, 60, false); v.push(__dbg.drv().kmh); } return { v30: v[29], v60: v[59], v120: v[119], mode: __dbg.drv().mode, hud: document.getElementById('drvLine').textContent }; });
    OUT.manual = m; console.log('manual', JSON.stringify(m));
    ok(m.mode === 'manual' && m.v120 > m.v60 && m.v60 > m.v30, `manual mode keeps power-law acceleration ${m.v30}/${m.v60}/${m.v120} km/h`);
  }
  if (TESTS.includes('vcd')) {
    const run = async (diff, opts) => {
      await boot({ selTrain: 'wap4', difficulty: diff, driveMode: 'assisted', vcdHelpSeen: false });
      return p.evaluate(([opts]) => {
        __dbg.setThr(0.55);
        const ev = []; let lastA = false, lastE = false, firstPrompt = null, emgAt = null, why = null, panel = null, pill = null;
        for (let t = 0; t < opts.secs * 10; t++) {
          if (opts.activityEvery && t % (opts.activityEvery * 10) === 0) __dbg.setThr(0.55);
          if (opts.ackAfter && __dbg.vcd().alert && __dbg.vcd().win < __dbg.vcd().cfg.win - opts.ackAfter) document.getElementById('vcdPill').click();
          __dbg.tick(1000 / 60, 6, false);
          const v = __dbg.vcd();
          if (v.alert && !lastA) { ev.push(['prompt', t / 10]); if (firstPrompt === null) { firstPrompt = t / 10; pill = document.getElementById('vcdPill').textContent; } }
          if (__dbg.emg && !lastE) { ev.push(['emg', t / 10]); if (emgAt === null) { emgAt = t / 10; why = v.emg; } }
          if (emgAt !== null && panel === null && t / 10 > emgAt + 0.5) { const el = document.getElementById('emgPanel'); panel = { hidden: el.classList.contains('hidden'), title: document.getElementById('emgTitle').textContent, why: document.getElementById('emgWhy').textContent, btn: document.getElementById('btnEmgRecover').textContent, disabled: document.getElementById('btnEmgRecover').disabled }; }
          lastA = v.alert; lastE = __dbg.emg;
          if (opts.stopAfterEmg && emgAt !== null) break;
        }
        const out = { ev: ev.slice(0, 12), firstPrompt, emgAt, why, panel, pill, toastHelp: null };
        if (opts.stopAfterEmg && emgAt !== null) {
          __dbg.tick(1000 / 60, 30, false);
          { const el = document.getElementById('emgPanel'); out.panel = { hidden: el.classList.contains('hidden'), title: document.getElementById('emgTitle').textContent, why: document.getElementById('emgWhy').textContent, fix: document.getElementById('emgFix').textContent, btn: document.getElementById('btnEmgRecover').textContent, disabled: document.getElementById('btnEmgRecover').disabled }; }
          // try to cancel the latched emergency with the throttle while moving: must be refused
          __dbg.setThr(0.6); out.thrWhileMoving = { emg: __dbg.emg };
          for (let t = 0; t < 120 && __dbg.speed > 0.05; t++) __dbg.tick(1000 / 60, 60, false);
          out.stoppedKmh = +(__dbg.speed * 3.6).toFixed(2);
          const el = document.getElementById('btnEmgRecover');
          __dbg.tick(1000 / 60, 10, false);
          out.btnAtStand = { text: el.textContent, disabled: el.disabled };
          el.click(); __dbg.tick(1000 / 60, 10, false);
          out.afterRecover = { emg: __dbg.emg, hidden: document.getElementById('emgPanel').classList.contains('hidden'), brake: __dbg.drv().brk };
        }
        return out;
      }, [opts]);
    };
    const cas = await run('casual', { secs: 400 });
    OUT.vcd.casual = cas; console.log('casual', JSON.stringify(cas));
    ok(cas.firstPrompt === null && cas.emgAt === null, 'Casual: no vigilance prompts in 400 s');
    const stdAct = await run('standard', { secs: 400, activityEvery: 40 });
    OUT.vcd.standardActive = stdAct; console.log('standard+activity', JSON.stringify(stdAct));
    ok(stdAct.emgAt === null, 'Standard with ordinary driving inputs every 40 s: no emergency');
    const stdAck = await run('standard', { secs: 400, ackAfter: 4 });
    OUT.vcd.standardAck = stdAck; console.log('standard+ack', JSON.stringify(stdAck));
    ok(stdAck.firstPrompt !== null && stdAck.firstPrompt >= 100 && stdAck.emgAt === null, `Standard: prompt after ${stdAck.firstPrompt}s, acknowledged, no emergency`);
    const stdNo = await run('standard', { secs: 400, stopAfterEmg: true });
    OUT.vcd.standardIgnored = stdNo; console.log('standard ignored', JSON.stringify(stdNo));
    ok(stdNo.emgAt !== null && Math.abs(stdNo.emgAt - stdNo.firstPrompt - 15) < 0.6, `Standard ignored: emergency ${stdNo.emgAt}s = prompt ${stdNo.firstPrompt}s + 15 s window`);
    ok(stdNo.panel && !stdNo.panel.hidden && stdNo.panel.disabled && /Vigilance/.test(stdNo.panel.title) && /15 s/.test(stdNo.panel.why), `reason panel shown: "${stdNo.panel && stdNo.panel.title}"`);
    ok(stdNo.thrWhileMoving && stdNo.thrWhileMoving.emg === true, 'latched emergency cannot be cancelled with the throttle while moving');
    ok(stdNo.btnAtStand && !stdNo.btnAtStand.disabled && stdNo.afterRecover && !stdNo.afterRecover.emg && stdNo.afterRecover.hidden, `recovery at a stand: "${stdNo.btnAtStand && stdNo.btnAtStand.text}" → released`);
    const adv = await run('advanced', { secs: 200, stopAfterEmg: true });
    OUT.vcd.advanced = adv; console.log('advanced', JSON.stringify(adv));
    ok(adv.firstPrompt !== null && adv.firstPrompt <= 100 && Math.abs(adv.emgAt - adv.firstPrompt - 10) < 0.6, `Advanced: prompt ${adv.firstPrompt}s, 10 s window`);
    // suppression: while paused nothing advances
    await boot({ selTrain: 'wap4', difficulty: 'advanced', vcdHelpSeen: true });
    const pz = await p.evaluate(() => {
      __dbg.setThr(0.55); __dbg.tick(1000 / 60, 60 * 30, false);
      __dbg.vcdForce(2); const before = __dbg.vcd().timer;
      document.getElementById('btnPause').click();
      __dbg.tick(1000 / 60, 60 * 60, false);
      const during = __dbg.vcd();
      document.getElementById('btnResume').click();
      return { before, duringTimer: during.timer, duringAlert: during.alert, emg: __dbg.emg };
    });
    OUT.vcd.pause = pz; console.log('pause', JSON.stringify(pz));
    ok(pz.duringTimer === pz.before && !pz.duringAlert && !pz.emg, 'paused: vigilance timer frozen, no prompt');
  }
  OUT.errors = errs; OUT.fails = fails;
  console.log('errors', errs.length, errs.slice(0, 3));
  fs.mkdirSync('/tmp/u1', { recursive: true });
  fs.writeFileSync('/tmp/u1/drive.json', JSON.stringify(OUT, null, 1));
  console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
  await b.close();
  process.exit(fails || errs.length ? 1 : 0);
})();
