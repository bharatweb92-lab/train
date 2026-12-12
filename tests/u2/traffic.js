// UPDATE-02 I10 / Phase F — AI traffic acceptance test (fast: simulation only, no rendering).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/traffic.js [baseUrl] [minutes=480] [jsonOut]
// Checks
//   T1 safety: no two trains (AI-AI or AI-player) on the same track with overlapping spans, sampled every second
//   T2 no AI ever runs outside a station on a loop offset (F1 / F4: recoveries 0)
//   T3 no deadlock: longest continuous UNPLANNED standstill of any AI (not in a timetabled dwell / turnaround) < 15 min;
//      at the end no AI has been stopped unplanned > 15 min; and any standstill incl. planned dwell < 15 min + the longest
//      planned turnaround (Phase G made terminal turnarounds up to 20 min intentional - see docs/u2/PhaseG-station-chart.md)
//   T4 throughput reported (platform occupancies completed) and compared with the v4.4 probe numbers
//   T5 reproducible: a second identical session gives the same final state (F3)
//   T6 frame-rate independence: 60 min at dt 1/30 s also has no overlap / deadlock / recovery
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const MIN = +(process.argv[3] || 480);
const OUT = process.argv[4] || path.join(__dirname, '../../docs/u2/traffic.json');
let fails = 0; const lines = [];
const check = (ok, name, detail) => { const l = (ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' — ' + detail : ''); lines.push(l); console.log(l); if (!ok) fails++; };

async function session(b, minutes, dt) {
  const p = await b.newPage({ viewport: { width: 844, height: 390 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  // U3 G: hold the simulation from the moment the game publishes __dbg (before its first frame). Holding at the Free Drive
  // click still let 16-20 real frames of AI run on the menu (AI clock 0.267 / 0.333 s, split into 1- or 2-step updates),
  // which made T5 depend on frame timing (seen in U2 as well). With the early hold every session starts from AI clock 0.
  await p.addInitScript(() => { let v; Object.defineProperty(window, '__dbg', { configurable: true, get() { return v; }, set(x) { v = x; try { x.hold(true); } catch (e) {} } }); });
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`, { timeout: 120000 }).catch(() => {});
  await p.evaluate(() => localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: 'wap4', difficulty: 'casual', aiDensity: 'medium' })));
  await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  // hold the simulation in the same task as the Free Drive click: no wall-clock-timed AI steps before the test takes over
  // (Phase G: T5 was flaky - one extra 1/60 s frame before the hold diverged the sessions; see PhaseG doc, test changes)
  await p.evaluate(() => { document.getElementById('btnFreeDrive').click(); __dbg.hold(true); });
  await p.waitForTimeout(2500);
  const r = await p.evaluate(([minutes, dt]) => {
    const D = __dbg; D.hold(true);
    const c0 = D.aiClock ? D.aiClock() : null;   // simulated AI seconds that ran in real frames before the hold
    const pl = D.playerTrack, pLen = 303.6, pS = D.sPos;   // player stands still at its start (wap4, 303.6 m)
    const span = (t) => { const a = t.s, b = t.s - t.dir * t.len; return [Math.min(a, b), Math.max(a, b)]; };
    const perSec = Math.round(1 / dt), still = new Map(), stillAll = new Map(); let worst = { t: 0, who: null, at: null }, worstAll = { t: 0, who: null, at: null };
    let overlaps = [], offMain = [], samples = 0, laneClose = 0;
    const occSince = new Map(); let occDone = 0;
    for (let sec = 0; sec < minutes * 60; sec++) {
      D.stepAi(perSec, dt); samples++;
      const T = D.aiTraffic().trains;
      const movers = T.map(t => ({ who: t.label, sp: span(t), off: t.off, lane: t.lane }));
      movers.push({ who: 'PLAYER', sp: [pS - pLen, pS], off: pl.off, lane: false });
      for (let i = 0; i < movers.length; i++) for (let j = i + 1; j < movers.length; j++) {
        const A = movers[i], B = movers[j];
        if (Math.abs(A.off - B.off) > 1.8) continue;
        const ov = Math.min(A.sp[1], B.sp[1]) - Math.max(A.sp[0], B.sp[0]);
        if (ov <= 5) continue;
        if (A.lane || B.lane) { laneClose++; continue; }    // during a lane change the single sideOff is the head's - informative only
        if (overlaps.length < 10) overlaps.push(`${sec}s ${A.who} / ${B.who} off ${A.off.toFixed(1)} overlap ${ov.toFixed(0)} m`);
        else overlaps.push(null);
      }
      T.forEach(t => {
        const isMain = Math.abs(t.off + 5.2) < 0.6 || Math.abs(t.off) < 0.6;
        if (!t.yard && !t.lane && !isMain && !t.inStation && offMain.length < 10) offMain.push(`${sec}s ${t.label} off ${t.off.toFixed(1)} at ${Math.round(t.s)}`);
        if (t.v < 0.5 && !t.dw) { const n = (still.get(t.label) || 0) + 1; still.set(t.label, n); if (n > worst.t) worst = { t: n, who: t.label, at: t.yard || Math.round(t.s) }; } else still.set(t.label, 0);
        if (t.v < 0.5) { const n = (stillAll.get(t.label) || 0) + 1; stillAll.set(t.label, n); if (n > worstAll.t) worstAll = { t: n, who: t.label, at: t.yard || Math.round(t.s) }; } else stillAll.set(t.label, 0);
      });
      if (sec % 30 === 0) {
        const now = new Set();
        D.yards().forEach(y => y.occ.forEach((o, no) => { if (!o || o === 'PLAYER' || /stabled/.test(o)) return; const k = y.id + '#' + no + '|' + o; now.add(k); if (!occSince.has(k)) occSince.set(k, sec); }));
        for (const k of Array.from(occSince.keys())) if (!now.has(k)) { occDone++; occSince.delete(k); }
      }
    }
    const T = D.aiTraffic();
    const stillEnd = Array.from(still.entries()).filter(([, n]) => n > 900);
    const tts = D.aiTtStats ? D.aiTtStats() : null;
    return { overlaps: overlaps.filter(Boolean), overlapCount: overlaps.length, laneClose, offMain, worst, worstAll, stillEnd, occDone, tts,
      counters: { recoveries: T.recoveries, staleTargetsHeld: T.staleTargetsHeld, parkedPasses: T.parkedPasses, queuePasses: T.queuePasses },
      c0, final: T.trains.map(t => t.label.slice(0, 10) + ':' + Math.round(t.s) + ':' + t.dir + ':' + (t.yard || '')).join('|'), samples };
  }, [minutes, dt]);
  r.errors = errs;
  await p.close();
  return r;
}

(async () => {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const t0 = Date.now();
  const A = await session(b, MIN, 0.1);
  console.log(`session A: ${MIN} min @ dt 0.1 in ${Math.round((Date.now() - t0) / 1000)} s`);
  check(A.overlapCount === 0, `T1 no two trains overlap on one track (${A.samples} one-second samples, ${MIN} min)`, A.overlapCount ? A.overlaps.join(' | ') : `0 (lane-change proximity samples ${A.laneClose})`);
  check(A.offMain.length === 0 && A.counters.recoveries === 0, 'T2 no AI outside a station on a loop offset', A.offMain.length ? A.offMain.join(' | ') : `recoveries ${A.counters.recoveries}, stale targets held ${A.counters.staleTargetsHeld}`);
  let svc = null; try { svc = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/ai-services.json'), 'utf8')); } catch (e) {}
  const maxTurn = svc ? Math.max(...Object.values(svc.classes).map(c => c.turnSec)) : 0;
  check(A.worst.t < 900 && A.stillEnd.length === 0 && A.worstAll.t < 900 + maxTurn, 'T3 no deadlock (longest unplanned standstill < 15 min; any standstill < 15 min + longest planned turnaround)',
    `unplanned worst ${A.worst.t} s (${A.worst.who} @ ${A.worst.at}); incl. planned dwell ${A.worstAll.t} s (${A.worstAll.who} @ ${A.worstAll.at}), limit ${900 + maxTurn} s`);
  let v44 = null; try { v44 = JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/u2/before/traffic_v44.json'), 'utf8')); } catch (e) {}
  lines.push(`INFO T4 throughput: ${A.occDone} AI platform occupancies completed in ${MIN} min (${(A.occDone / MIN * 60).toFixed(0)}/h); v4.4 probe: ${v44 ? v44.occCount + ' in 60 min' : 'n/a'}`); console.log(lines[lines.length - 1]);
  const B = await session(b, 120, 0.1);
  const A2 = await session(b, 120, 0.1);
  check(B.final === A2.final, 'T5 reproducible traffic (two identical 120 min sessions)', (B.final === A2.final ? 'same final state' : B.final + ' vs ' + A2.final) + ` (AI clock at hold ${B.c0} / ${A2.c0})`);
  const C = await session(b, 60, 1 / 30);
  check(C.overlapCount === 0 && C.counters.recoveries === 0 && C.offMain.length === 0 && C.worst.t < 900 && C.worstAll.t < 900 + maxTurn, 'T6 same guarantees at dt 1/30 s (60 min)', `overlaps ${C.overlapCount}, recoveries ${C.counters.recoveries}, worst standstill ${C.worst.t} s`);
  const errs = [].concat(A.errors, B.errors, A2.errors, C.errors);
  check(errs.length === 0, 'T0 no page errors', errs.slice(0, 3).join(' | ') || '0');
  fs.writeFileSync(OUT, JSON.stringify({ base: BASE, date: new Date().toISOString(), minutes: MIN, A, reproducible: B.final === A2.final, dt30: C, v44, lines, fails }, null, 1));
  console.log(fails ? `${fails} FAILED` : 'ALL TRAFFIC CHECKS PASS');
  await b.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
