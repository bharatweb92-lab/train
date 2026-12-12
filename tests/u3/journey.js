// UPDATE-03 I17 tests: journey checkpoints + resume (real reloads of the game page).
//   NODE_PATH=/tmp/pw/node_modules node tests/u3/journey.js [base] [jsonOut]
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { launch, openGame, makeReporter } = require('./_harness.js');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const OUT = process.argv[3] || path.join(ROOT, 'docs/u3/journey.json');
const SH = path.join(ROOT, 'docs/u3/shots');
const KEY = 'bharatRail3Dsave_journey';

async function reload(g, hash) {
  if (hash != null) await g.p.evaluate((h) => { location.hash = h; }, hash);
  await g.p.reload({ waitUntil: 'load', timeout: 120000 });
  await g.p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
  await g.p.waitForFunction(() => { const l = document.getElementById('loadScreen'); return !l || l.classList.contains('done'); }, null, { timeout: 150000 }).catch(() => {});
  await g.p.waitForTimeout(400);
  await g.p.evaluate(() => { __dbg.hold(true); __dbg.tick(1000 / 60, 30, false); });
}
const near = (a, b, t) => Math.abs(a - b) <= t;

(async () => {
  const { check, info, done } = makeReporter('journey');
  const b = await launch();
  try {
    // ======================================================== J1–J3: mid-line resume after a reload
    let g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual' } });
    const j1 = await g.p.evaluate((K) => {
      __dbg.tick(1000 / 15, 8, false);
      const cp = JSON.parse(localStorage.getItem(K) || 'null');
      return { reason: cp && cp.reason, id: cp && cp.id, jid: __dbg.journey.id, valid: cp ? BR3D_JOURNEY.validate(cp, null).ok : false, stats: BR3D_JOURNEY.stats() };
    }, KEY);
    check('J1 a checkpoint is written when the journey starts (validated before writing)', j1.reason && j1.id === j1.jid && j1.valid && j1.stats.failures === 0, j1);
    // drive out of the origin, set some state: cab controls, camera, an objective in progress
    const before = await g.p.evaluate(() => {
      __dbg.setBrk(0); __dbg.setThr(1);
      for (let k = 0; k < 40; k++) __dbg.tick(1000 / 15, 15, false);   // 40 s of driving
      __dbg.cab.set('comfort', 'cool', 'test'); __dbg.cab.set('infoDisplay', 'train', 'test'); __dbg.camMode = 0;
      const r = BR3D_JOURNEY.save('manual', true);
      const st = __dbg.journey.state();
      // the same 10 s continued in this page (reference for the resumed page)
      __dbg.tick(1000 / 15, 150, false);
      const after = __dbg.journey.state();
      return { r, st, after };
    });
    info('J2 before reload', { sPos: before.st.sPos, kmh: +(before.st.speed * 3.6).toFixed(1), score: before.st.score, pax: before.st.pax, bytes: before.r.bytes });
    await g.p.evaluate(() => { __dbg.tick(1000 / 15, 1, false); });
    // reload: the newer timer checkpoint must not be written — restore the manual one for a clean comparison
    const manualText = await g.p.evaluate((K) => localStorage.getItem(K), KEY);
    await g.p.evaluate(([K, t]) => { BR3D_JOURNEY.setDisabled(true); localStorage.setItem(K, t); }, [KEY, manualText]);
    await reload(g);
    const card = await g.p.evaluate(() => { const c = document.getElementById('resumeCard'); return { shown: c && c.style.display !== 'none' && c.offsetParent !== null, text: document.getElementById('resumeInfo').textContent }; });
    await g.p.screenshot({ path: path.join(SH, 'i17-resume-card.jpg'), quality: 80, timeout: 120000 });
    check('J2 after a reload the main menu offers "Resume journey" with train, route, next stop, clock and save age', card.shown && /WAP-4/.test(card.text) && /→/.test(card.text) && /next /.test(card.text) && /saved /.test(card.text), card.text);
    await g.p.click('#btnResumeJourney');
    const res = await g.p.evaluate(() => { __dbg.tick(1000 / 15, 1, false); const st = __dbg.journey.state(); __dbg.tick(1000 / 15, 149, false); return { st, after: __dbg.journey.state() }; });
    const A = before.st, B = res.st;
    const same = {
      sPos: near(A.sPos, B.sPos, 2), speed: near(A.speed, B.speed, 0.3), dir: A.trainDir === B.trainDir, clock: near(A.gameClock, B.gameClock, 0.1), jT: near(A.journeySec, B.journeySec, 0.2),
      score: A.score === B.score, energy: near(A.energyKwh, B.energyKwh, 0.05), odo: near(A.totalDist, B.totalDist, 2), pax: JSON.stringify(A.pax.count) === JSON.stringify(B.pax.count) && near(A.pax.sat, B.pax.sat, 0.2) && A.pax.seq === B.pax.seq,
      tt: A.tt === B.tt, cab: JSON.stringify(A.cab) === JSON.stringify(B.cab), ev: near(A.ev.t, B.ev.t, 0.2), yard: JSON.stringify(A.yard) === JSON.stringify(B.yard), side: near(A.playerSideOff, B.playerSideOff, 0.01), running: B.running
    };
    info('J3 restored', { A: { sPos: A.sPos, speed: A.speed, clock: A.gameClock, pax: A.pax, ev: A.ev }, B: { sPos: B.sPos, speed: B.speed, clock: B.gameClock, pax: B.pax, ev: B.ev } });
    check('J3 resume restores position, speed, direction, clocks, score, energy, passengers, timetable, cab settings, events and track', Object.values(same).every(Boolean), same);
    const dA = before.after.sPos - A.sPos, dB = res.after.sPos - B.sPos;
    check('J3b the resumed journey continues like the original (10 s of driving: same distance ±1.5 m, same speed ±0.5 m/s)', near(dA, dB, 1.5) && near(before.after.speed, res.after.speed, 0.5), { orig: +dA.toFixed(2), resumed: +dB.toFixed(2), v: [+before.after.speed.toFixed(2), +res.after.speed.toFixed(2)] });
    if (g.errs.length) check('J3c no page errors', false, g.errs);
    await g.ctx.close();

    // ======================================================== J4: resume during boarding — rewards paid once
    g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual' } });
    const arr = await g.p.evaluate((K) => {
      __dbg.tick(1000 / 15, 10, false);
      // let the origin exchange finish, then run to the next stop and stop in the zone
      for (let k = 0; k < 40 && !(__dbg.pax.visit == null || __dbg.pax.exchangeDone); k++) __dbg.tick(1000 / 15, 15, false);
      __dbg.setBrk(0); __dbg.setThr(0); __dbg.speed = 0; __dbg.tick(1000 / 15, 60, false);
      __dbg.sPos = __dbg.sPos + __dbg.trainDir * 900; __dbg.tick(1000 / 15, 4, false);
      let si = __dbg.stopInfo(); __dbg.sPos = __dbg.sPos + si.d * __dbg.trainDir; __dbg.speed = 0;
      let arrivedText = null;
      for (let k = 0; k < 30; k++) { __dbg.tick(1000 / 15, 2, false); const cp = JSON.parse(localStorage.getItem(K)); if (cp && cp.reason === 'arrival' && cp.station.atIdx === __dbg.journey.state().lastStVisited) { arrivedText = localStorage.getItem(K); break; } if (cp && cp.reason === 'arrival') { arrivedText = localStorage.getItem(K); break; } }
      const s0 = __dbg.journey.state();
      // finish the exchange in this page (pays XP + boarding stats once)
      for (let k = 0; k < 60 && !__dbg.pax.exchangeDone; k++) __dbg.tick(1000 / 15, 15, false);
      const s1 = __dbg.journey.state();
      return { arrivedText, s0, s1, ledger: __dbg.journey.ledger() };
    }, KEY);
    info('J4 first pass', { arrival: arr.arrivedText ? JSON.parse(arr.arrivedText).station : null, xp0: arr.s0.xp, xp1: arr.s1.xp, boarding: [arr.s0.boarding, arr.s1.boarding], visit: arr.s1.pax.visit, count: arr.s1.pax.count, ledger: arr.ledger });
    // "crash" after the exchange completed but put back the arrival checkpoint (as if the boarded checkpoint was never written)
    await g.p.evaluate(([K, t]) => { BR3D_JOURNEY.setDisabled(true); localStorage.setItem(K, t); __dbg.save && 0; }, [KEY, arr.arrivedText]);
    await g.p.evaluate(() => { /* the career save (with XP + ledger) was written by persist() */ });
    await reload(g);
    const rep = await g.p.evaluate(() => {
      const xpBoot = __dbg.save.xp, bBoot = __dbg.save.stats.boarding, stopsBoot = __dbg.save.stats.stops, coinsBoot = __dbg.save.coins;
      document.getElementById('btnResumeJourney').click();
      const s0 = __dbg.journey.state();
      for (let k = 0; k < 60 && !__dbg.pax.exchangeDone; k++) __dbg.tick(1000 / 15, 15, false);
      __dbg.tick(1000 / 15, 60, false);
      return { xpBoot, bBoot, stopsBoot, coinsBoot, s0, s1: __dbg.journey.state() };
    });
    info('J4 replay', { resumedVisit: rep.s0.pax.visit, xp: [rep.xpBoot, rep.s1.xp], boarding: [rep.bBoot, rep.s1.boarding], count: rep.s1.pax.count });
    check('J4 resume during a station exchange: the visit continues (same visit id), and the career XP / boarding stats are not paid a second time',
      arr.arrivedText && rep.s0.pax.visit && arr.s1.pax.visit && rep.s0.pax.visit[0] === arr.s1.pax.visit[0] && arr.s1.boarding > arr.s0.boarding && rep.s1.xp === rep.xpBoot && rep.s1.boarding === rep.bBoot && rep.s1.stops === rep.stopsBoot && rep.s1.coins === rep.coinsBoot && rep.s1.pax.count === arr.s1.pax.count,
      { visit: [arr.s1.pax.visit, rep.s0.pax.visit], xp: { first: [arr.s0.xp, arr.s1.xp], replay: [rep.xpBoot, rep.s1.xp] }, boarding: [arr.s0.boarding, arr.s1.boarding, rep.s1.boarding], stops: [rep.stopsBoot, rep.s1.stops], coins: [rep.coinsBoot, rep.s1.coins], count: [arr.s1.pax.count, rep.s1.pax.count] });
    if (g.errs.length) check('J4b no page errors', false, g.errs);

    // ======================================================== J5: invalid / tampered checkpoints never resume
    const bad = await g.p.evaluate((K) => {
      const out = {};
      BR3D_JOURNEY.setDisabled(false);
      const cp = __dbg.journey.capture('test');
      const tests = {
        overCapacity: (c) => { c.passengers.coaches[1].n = c.passengers.coaches[1].cap + 50; },
        sumMismatch: (c) => { c.passengers.count += 7; },
        badPosition: (c) => { c.motion.sPos = c.route.trackLen + 9000; },
        unknownTrain: (c) => { c.train.id = 'ghost_train'; },
        futureVersion: (c) => { c.v = 9; },
        nanSpeed: (c) => { c.motion.speed = 'fast'; },
        unreadable: null
      };
      for (const [k, f] of Object.entries(tests)) {
        const c = JSON.parse(JSON.stringify(cp));
        if (f) f(c);
        localStorage.setItem(K, f ? JSON.stringify(c) : '{"kind":"br3d-journey", broken');
        localStorage.removeItem(K + '_bad');
        __dbg.journey.refreshCard();
        const r = BR3D_JOURNEY.resume();
        out[k] = { ok: r.ok, err: r.error, why: r.errors && r.errors[0] ? r.errors[0].path + ' ' + r.errors[0].msg : null, quarantined: localStorage.getItem(K + '_bad') != null, left: localStorage.getItem(K) != null };
      }
      return out;
    }, KEY);
    info('J5 tampered', bad);
    check('J5 tampered / corrupt checkpoints are rejected as a whole (never partially resumed) and set aside', Object.values(bad).every(r => !r.ok && r.quarantined && !r.left), bad);
    await g.ctx.close();

    // ======================================================== J6: checkpoint from another route → reload onto it, auto-resume
    g = await openGame(b, { save: { selTrain: 'vande', difficulty: 'casual' } });
    const rt = await g.p.evaluate((K) => {
      __dbg.tick(1000 / 15, 8, false); __dbg.setBrk(0); __dbg.setThr(1); for (let k = 0; k < 12; k++) __dbg.tick(1000 / 15, 15, false);
      BR3D_JOURNEY.save('manual', true); BR3D_JOURNEY.setDisabled(true);
      const st = __br3dChart.stations(); return { hash: location.hash, sPos: __dbg.sPos, other: '#from=' + st[0].id + '&to=' + st[8].id, id: __dbg.journey.id };
    }, KEY);
    await reload(g, rt.other);
    const r6a = await g.p.evaluate(() => ({ n: __br3dChart.stations().length, hash: location.hash }));
    await g.p.evaluate(() => { document.getElementById('btnResumeJourney').click(); });
    await g.p.waitForFunction(() => window.__dbg && window.__dbg.journey && window.__dbg.journey.state().running, null, { timeout: 200000 }).catch(() => {});
    await g.p.evaluate(() => { try { __dbg.hold(true); __dbg.tick(1000 / 60, 4, false); } catch (e) {} });
    const r6 = await g.p.evaluate(() => ({ hash: location.hash, n: __br3dChart.stations().length, id: __dbg.journey.id, st: __dbg.journey.state() }));
    check('J6 a journey saved on another route reloads that route and resumes there', r6a.n !== r6.n && r6.id === rt.id && near(r6.st.sPos, rt.sPos, 40) && r6.st.running && !/resume=1/.test(r6.hash), { other: r6a, resumed: { hash: r6.hash, n: r6.n, sPos: r6.st.sPos, saved: rt.sPos } });
    if (g.errs.length) check('J6b no page errors', false, g.errs);
    await g.ctx.close();

    // ======================================================== J7: mission resume + pause checkpoint + completion clears
    g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual' }, freeDrive: false, hash: '#mission=2' });
    await g.p.evaluate(() => { __dbg.hold(true); __dbg.tick(1000 / 60, 30, false); });
    const m1 = await g.p.evaluate((K) => {
      const am = __dbg.activeMission;
      __dbg.setBrk(0); __dbg.setThr(1); for (let k = 0; k < 10; k++) __dbg.tick(1000 / 15, 15, false);
      document.getElementById('btnPause').click();
      const cp = JSON.parse(localStorage.getItem(K));
      return { am, reason: cp && cp.reason, mission: cp && cp.mode.mission, st: __dbg.journey.state() };
    }, KEY);
    await reload(g, '');
    const m2 = await g.p.evaluate(() => { document.getElementById('btnResumeJourney').click(); __dbg.tick(1000 / 15, 1, false); return __dbg.journey.state(); });
    check('J7 pausing writes a checkpoint; a mission journey resumes as the same mission at the same place', m1.am != null && m1.reason === 'pause' && m1.mission === m1.am && m2.activeMission === m1.am && near(m2.sPos, m1.st.sPos, 2) && m2.running, { saved: { reason: m1.reason, mission: m1.mission, sPos: m1.st.sPos }, resumed: { mission: m2.activeMission, sPos: m2.sPos } });
    // finish the regional journey at the destination → nothing left to resume
    const fin = await g.p.evaluate((K) => {
      BR3D_JOURNEY.setDisabled(false);
      const n = __br3dChart.stations().length;
      return { n };
    }, KEY);
    if (g.errs.length) check('J7b no page errors', false, g.errs);
    await g.ctx.close();

    g = await openGame(b, { save: { selTrain: 'emu', difficulty: 'casual' }, hash: '#from=tatanagar&to=' + 'adityapur' });
    const c8 = await g.p.evaluate((K) => {
      __dbg.tick(1000 / 15, 10, false);
      const had = localStorage.getItem(K) != null;
      for (let k = 0; k < 40 && !(__dbg.pax.visit == null || __dbg.pax.exchangeDone); k++) __dbg.tick(1000 / 15, 15, false);
      __dbg.setBrk(0); __dbg.speed = 0; __dbg.tick(1000 / 15, 40, false);
      const n = __br3dChart.stations().length;
      __dbg.sPos = __dbg.sPos + __dbg.trainDir * 400; __dbg.tick(1000 / 15, 4, false);
      const si = __dbg.stopInfo(); __dbg.sPos = __dbg.sPos + si.d * __dbg.trainDir; __dbg.speed = 0;
      for (let k = 0; k < 20 && !__dbg.journey.done; k++) __dbg.tick(1000 / 15, 15, false);
      return { had, n, done: __dbg.journey.done, regional: __dbg.regionalDone, left: localStorage.getItem(K) != null, ledger: __dbg.journey.ledger().length };
    }, KEY);
    check('J8 completing the journey clears the checkpoint (no stale "Resume" afterwards)', c8.had && c8.done && c8.regional && !c8.left, c8);
    if (g.errs.length) check('J8b no page errors', false, g.errs);
    await g.ctx.close();
  } catch (e) { check('suite exception', false, String(e && e.stack || e).slice(0, 700)); }
  await b.close();
  process.exit(done(OUT) ? 1 : 0);
})();
