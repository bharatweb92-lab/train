// UPDATE-01 integrated test: one CONTINUOUS drive Tatanagar → Adityapur with the real
// physics (no teleports after the start), a scripted "driver" using only the public
// controls (throttle lever %, brake lever %, VCD button), screenshots from several
// cameras at the checkpoints, and HUD / stop-zone / timetable / occupancy probes.
// Playwright + SwiftShader software rendering: visual evidence, NOT a device benchmark.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u1/journey.js <projectUrl> <outDir>
const { chromium } = require('playwright');
const fs = require('fs');
const [BASE, OUT] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const LOG = [];
let fails = 0;
const ok = (c, m) => { const l = (c ? 'PASS ' : 'FAIL ') + m; console.log(l); LOG.push(l); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1100, height: 620 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
  await p.evaluate(() => {
    const k = 'bharatRail3Dsave'; let sv = {}; try { sv = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
    Object.assign(sv, { selTrain: 'wap4', difficulty: 'standard', driveMode: 'assisted', ttMode: 'standard', vibration: 10, reducedMotion: false, timeScale: 1, startClock: null, vcdHelpSeen: false });
    localStorage.setItem(k, JSON.stringify(sv));
  });
  await p.goto(`${BASE}/index.html?j=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  await p.evaluate(() => {
    __dbg.hold(true);
    // scripted driver: assisted throttle on the line, service-brake curve onto the stop target
    window.__drv = { phase: 'depart', vcdAcks: 0, vcdPromptSeen: null, log: [] };
    window.__drvStep = (secs, dest) => {
      const D = window.__drv;
      for (let i = 0; i < secs * 4; i++) {
        const si = __dbg.stopInfo(), v = Math.abs(__dbg.speed);
        if (__dbg.vcd().alert) { if (D.vcdPromptSeen === null) D.vcdPromptSeen = __dbg.tt().journeySec; if (__dbg.vcd().win < __dbg.vcd().cfg.win - 3) { document.getElementById('vcdPill').click(); D.vcdAcks++; } }
        if (D.phase !== 'stopped' && si && si.st === dest) {
          const d = si.d;
          const need = v * v / (2 * Math.max(1, d - 2));
          if (d < v * v / (2 * 0.62) + v * 2 + 12 || D.phase === 'brake') {
            D.phase = 'brake';
            if (v < 0.05 && Math.abs(d) <= si.tol) { D.phase = 'stopped'; __dbg.setBrk(0.7); }
            else if (v < 0.4 && d > si.tol * 0.6) { __dbg.setBrk(0); __dbg.setThr(0.06); } // creep up to the zone
            else __dbg.setBrk(Math.min(1, Math.max(0.06, need / 1.22 * 1.15)));
          } else if (D.phase !== 'brake') __dbg.setThr(d < 1500 ? 0.55 : 0.8);
        } else if (D.phase === 'depart') __dbg.setThr(0.5);
        __dbg.tick(1000 / 60, 15, false);
      }
      const si = __dbg.stopInfo();
      return { phase: D.phase, s: Math.round(__dbg.sPos), kmh: +(Math.abs(__dbg.speed) * 3.6).toFixed(1), si, punct: __dbg.tt().punct, emg: __dbg.emg, vcd: { alert: __dbg.vcd().alert, acks: D.vcdAcks } };
    };
  });
  const snap = async (name, cam, shot, settle) => {
    const r = await p.evaluate(([cam, shot, settle]) => {
      if (shot && shot.rel) { const sp = __dbg.sPos, dir = __dbg.trainDir; shot = Object.assign({}, shot, { s: sp + dir * (shot.ds || 0), ls: sp + dir * (shot.dls || 0) }); }
      __dbg.camMode = cam; __dbg.shotCam = shot || null;
      __dbg.tick(1000 / 60, settle || 1, false);   // camera lerps; the train keeps driving
      __dbg.tick(1000 / 60, 1, true);
      return { s: Math.round(__dbg.sPos), kmh: Math.round(Math.abs(__dbg.speed) * 3.6), hud: __dbg.hudProbe(), drv: document.getElementById('drvLine').textContent, cls: document.getElementById('clkStatus').className };
    }, [cam, shot, settle]);
    await p.screenshot({ path: `${OUT}/${name}.png` });
    console.log('shot', name, JSON.stringify(r));
    LOG.push(`shot ${name} ${JSON.stringify(r)}`);
    return r;
  };
  const drive = async (secs) => { const r = await p.evaluate(([s]) => window.__drvStep(s, 'adityapur'), [secs]); LOG.push('drive ' + JSON.stringify(r)); return r; };

  // CP1-3: at the start platform
  const s0 = await snap('cp01_start_chase', 0, null, 90);
  ok(/Correctly positioned/.test(s0.hud[6]) && !/DELAY/.test(s0.hud[3]), `CP1 start: stop panel "${s0.hud[6]}", clock "${s0.hud[3]}"`);
  await snap('cp02_start_platform_level', 0, { s: 380, off: -9.5, h: 2.6, ls: 470, loff: -6, ly: 2 }, 2);
  await snap('cp03_start_top', 4, null, 60);
  // CP4: depart (assisted 50 %)
  let r = await drive(25);
  const s4 = await snap('cp04_depart_chase', 0, null, 1);
  ok(r.kmh > 15 && /ASSISTED/.test(s4.drv), `CP4 departing ${r.kmh} km/h, readout "${s4.drv}"`);
  // CP5: yard throat — tracks diverge/continue (high oblique)
  r = await drive(10);
  await snap('cp05_throat_top', 0, { s: 1300, off: -40, h: 160, ls: 1350, loff: -20 }, 1);
  await snap('cp06_front', 2, null, 1);
  r = await drive(20);
  await snap('cp07_cab', 1, null, 1);
  await snap('cp08_interior', 8, null, 1);
  await snap('cp09_wheel', 9, null, 1);
  await snap('cp09b_flank', 7, null, 60);
  // cruise on the line until the vigilance prompt shows (Standard) — capture it
  let promptShot = false;
  for (let k = 0; k < 40 && r.phase !== 'stopped'; k++) {
    if (!promptShot && k === 2) {
      // the run is shorter than a Standard check interval (100–160 s above 40 km/h), so the
      // prompt TIMING is forced here (documented); window, sound, ack path are the real ones
      await p.evaluate(() => { __dbg.vcdForce(0.5); __dbg.tick(1000 / 60, 60, false); });
      const vq = await p.evaluate(() => __dbg.vcd());
      LOG.push('vcd forced ' + JSON.stringify(vq));
      if (vq.alert) { await snap('cp10_vcd_prompt', 0, null, 1); promptShot = true; }
    }
    r = await drive(8);
    if (r.si && r.si.st === 'adityapur' && r.si.d < 900) break;
  }
  ok(!r.emg && promptShot && !r.vcd.alert, `vigilance prompt shown, then cleared (Standard: the driver's throttle/brake inputs count as attentiveness; button acks ${r.vcd.acks}), no emergency brake on the run`);
  // CP11: approach — stop assist panel counting down, STOP board ahead
  await snap('cp11_approach_chase', 0, null, 1);
  for (let k = 0; k < 30 && r.phase !== 'stopped'; k++) {
    r = await drive(4);
    if (r.si && r.si.d < 260 && r.si.d > 120 && !fs.existsSync(`${OUT}/cp12_approach_front.png`)) await snap('cp12_approach_front', 2, null, 1);
  }
  ok(r.phase === 'stopped' && r.si && r.si.st === 'adityapur' && r.si.inZone, `CP13 stopped at Adityapur in the zone: d=${r.si && r.si.d} m (±${r.si && r.si.tol})`);
  const s13 = await snap('cp13_stopped_chase', 0, null, 60);
  ok(/Correctly positioned/.test(s13.hud[6]) && /boarding|exiting|Ready for departure/i.test(s13.hud[7]),   // U3 I14: staged exchange (may already be complete)
     `stop panel: "${s13.hud[6]} / ${s13.hud[7]}"`);
  ok(/ARRIVED|BOARDING|READY/.test(s13.hud[3]), `clock status at the platform: "${s13.hud[3]}"`);
  await snap('cp14_platform_cam', 10, null, 2);
  await p.evaluate(() => __dbg.tick(1000 / 60, 60 * 6, false));
  const s15 = await snap('cp15_after_boarding_top', 4, null, 60);
  const occ = await p.evaluate(() => { const y = __dbg.yards().find(x => x.id === 'adityapur'); return { occ: y.occ, track: __dbg.playerTrack }; });
  ok(occ.occ.includes('PLAYER') || occ.track.yard, `occupancy: Adityapur tracks ${JSON.stringify(occ.occ)}, player ${JSON.stringify(occ.track.yard)}`);
  LOG.push('status after boarding ' + s15.hud[3]);
  const tt = await p.evaluate(() => __dbg.tt());
  LOG.push('timetable ' + JSON.stringify(tt));
  ok(errs.length === 0, `page errors: ${errs.length} ${errs.slice(0, 2).join(' | ')}`);
  fs.writeFileSync(`${OUT}/journey.log`, LOG.join('\n'));
  console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
  await b.close();
  process.exit(fails ? 1 : 0);
})();
