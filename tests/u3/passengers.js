// UPDATE-03 I14 passenger system tests.
//   node tests/u3/passengers.js unit                 — pure-logic checks (PassengerDemand / PassengerManager)
//   NODE_PATH=/tmp/pw/node_modules node tests/u3/passengers.js browser [base] [jsonOut]
// Unit results → docs/u3/passengers-unit.json; browser results → docs/u3/passengers.json (+ shots in docs/u3/shots).
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const MODE = process.argv[2] || 'unit';
const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/passenger-demand.json'), 'utf8'));
const RS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/rolling-stock.json'), 'utf8'));
const { PassengerManager } = require(path.join(ROOT, 'gameplay/PassengerManager.js'));
const { PassengerDemand } = require(path.join(ROOT, 'gameplay/PassengerDemand.js'));

const BY = {}; ['locos', 'units', 'coaches', 'wagons'].forEach(k => RS[k].forEach(d => { BY[d.id] = d; }));
const vehOf = (ids) => ids.map(id => { const d = BY[id]; return { stockId: id, kind: d.kind, role: d.role, code: d.code, seats: d.seats, loadT: d.loadT }; });
const predefIds = (t) => { const P = RS.predefined[t]; const L = []; if (P.loco) L.push(P.loco[0]); P.cars.forEach(c => L.push(c[0])); if (P.rearLoco) L.push(P.rearLoco[0]); return L; };
const isFreight = (t) => predefIds(t).some(id => BY[id].kind === 'wagon');
const sum = (a) => a.reduce((x, y) => x + y, 0);

function unit() {
  const { makeReporter } = { makeReporter: (name) => { const R = { suite: name, date: new Date().toISOString(), checks: [], info: {} }; let f = 0;
    return { R, check: (id, ok, d) => { R.checks.push({ id, ok: !!ok, detail: d }); if (!ok) f++; console.log((ok ? 'PASS ' : 'FAIL ') + id + (d !== undefined ? ' — ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); },
      info: (k, v) => { R.info[k] = v; console.log('INFO ' + k + ' ' + JSON.stringify(v)); }, get fails() { return f; } }; } };
  const T = makeReporter('passengers-unit');
  const { check, info } = T;
  const mk = (t, seed, extra) => new PassengerManager({ data: D }).setup(Object.assign({ trainId: t, freight: isFreight(t), seed, runId: 'j' + seed, vehicles: vehOf(predefIds(t)) }, extra || {}));
  const ST = { major: { id: 'm', term: true, bio: 'city' }, city: { id: 'c', cat: 'J', bio: 'east' }, rural: { id: 'r', cat: 'S', p1: 200, bio: 'farm' }, halt: { id: 'h', cat: 'S', p1: 100, bio: 'farm' } };
  const runVisit = (pm, vid, st, o) => {
    pm.arrive(Object.assign({ visitId: vid, stIdx: 1, station: st, hour: 12, nowMin: 720 }, o || {}));
    let t = 0; while (pm.visit && pm.visit.phase !== 'ready' && t < 120) { pm.update(0.25, true); t += 0.25; }
    return { s: pm.leave(), t };
  };

  // U1 capacity from rolling-stock seats (locos / luggage / pantry / EOG = 0), freight capacity from wagons
  const caps = {};
  let capOk = true;
  Object.keys(RS.predefined).forEach(t => {
    const pm = mk(t, 1);
    const ids = predefIds(t);
    const want = isFreight(t) ? 0 : sum(ids.map(id => (BY[id].kind === 'coach' || BY[id].kind === 'unit') ? (BY[id].seats || 0) : 0));
    const wantT = isFreight(t) ? sum(ids.map(id => BY[id].kind === 'wagon' ? D.freight.wagonCapacityT[id] : 0)) : 0;
    caps[t] = isFreight(t) ? `${pm.cargoCapacity} t` : `${pm.passengerCapacity} seats / ${pm.coaches.length} coaches`;
    if (pm.passengerCapacity !== want || pm.cargoCapacity !== wantT || pm.vehicleCaps.length !== ids.length) capOk = false;
    ids.forEach((id, i) => { if ((BY[id].kind === 'loco' || BY[id].seats === 0) && pm.vehicleCaps[i] !== 0) capOk = false; });
  });
  check('U1 capacity = Σ rolling-stock seats; locos / SLR / pantry / EOG / wagons carry 0', capOk, caps);
  check('U1b MU units have seats (vande 78, memu 100)', BY.vande.seats === 78 && BY.memu.seats === 100, { vande: BY.vande.seats, memu: BY.memu.seats });

  // U2 invariant over many random visits, every train, staged + early departures
  let viol = 0, visits = 0, early = 0;
  const trains = Object.keys(RS.predefined);
  for (let k = 0; k < 60; k++) {
    const t = trains[k % trains.length], pm = mk(t, 1000 + k);
    for (let v = 0; v < 30; v++) {
      const cats = Object.keys(ST), st = Object.assign({}, ST[cats[(v * 7 + k) % 4]], { id: 's' + v });
      const before = pm.coaches.map(c => c.n), cargo0 = pm.cargoTonnage;
      pm.arrive({ visitId: pm.nextVisitId(st.id), stIdx: v, station: st, hour: (v * 3 + k) % 24, nowMin: v * 25, festival: v % 5 === 0, origin: v === 0, terminus: v === 29 });
      const stopAt = (v % 6 === 3) ? 2.5 : 999;   // some departures mid-exchange
      let t2 = 0; while (pm.visit && pm.visit.phase !== 'ready' && t2 < stopAt) { pm.update(0.2, true); t2 += 0.2; }
      const V = pm.visit, s = pm.leave(); visits++; if (!s.complete) early++;
      if (!pm.freight) pm.coaches.forEach((c, i) => { const a = V.applied.alight[i], b = V.applied.board[i]; if (c.n !== before[i] - a + b || !Number.isInteger(c.n) || c.n < 0 || c.n > c.cap) viol++; });
      else if (pm.cargoTonnage !== cargo0 - V.applied.unload + V.applied.load || pm.cargoTonnage > pm.cargoCapacity || pm.cargoTonnage < 0) viol++;
      if (pm.invariants().length) viol++;
      if (pm.freight && pm.passengerCount) viol++;
    }
  }
  check('U2 invariant new = old − alighting + boarding, integers, 0 ≤ n ≤ capacity', viol === 0, `${visits} visits (${early} left early), ${viol} violations`);

  // U3 determinism by (seed, visit id)
  const p1 = mk('wap4', 77), p2 = mk('wap4', 77), p3 = mk('wap4', 78);
  const a1 = runVisit(p1, 'j:1:x', ST.city).s, a2 = runVisit(p2, 'j:1:x', ST.city).s, a3 = runVisit(p3, 'j:1:x', ST.city).s;
  check('U3 seeded: same seed + visit → identical exchange; other seed differs', a1.boarded === a2.boarded && a1.alighted === a2.alighted && p1.passengerCount === p2.passengerCount && (a3.boarded !== a1.boarded || p3.passengerCount !== p1.passengerCount),
    `${a1.alighted}/${a1.boarded} = ${a2.alighted}/${a2.boarded}; seed 78 → ${a3.alighted}/${a3.boarded}`);
  const starts = trains.filter(t => !isFreight(t)).map(t => +mk(t, 5).occupancy.toFixed(2));
  const st2 = [1, 2, 3, 4, 5].map(s => +mk('wap4', s).occupancy.toFixed(2));
  check('U3b varied starting occupancy (per train and per seed), never 0 or full', new Set(st2).size >= 4 && starts.every(x => x > 0.05 && x < 0.96), { wap4BySeed: st2, byTrain: starts });

  // U4 idempotent visit id + resume mid-exchange (serialize → restore → continue == uninterrupted)
  const q = mk('wap4', 9);
  q.arrive({ visitId: 'j9:1:c', stIdx: 1, station: ST.city, hour: 9, nowMin: 540 });
  const again = q.arrive({ visitId: 'j9:1:c', stIdx: 1, station: ST.city, hour: 9, nowMin: 540 });
  for (let i = 0; i < 12; i++) q.update(0.25, true);   // mid-way
  const midPhase = q.phase;
  const snap = JSON.parse(JSON.stringify(q.serialize()));
  const r = mk('wap4', 9); const inv = r.restore(snap);
  const fin = (pm) => { let t = 0; while (pm.visit && pm.visit.phase !== 'ready' && t < 60) { pm.update(0.25, true); t += 0.25; } return pm.leave(); };
  const sq = fin(q), sr = fin(r);
  const dup = r.arrive({ visitId: 'j9:1:c', stIdx: 1, station: ST.city, hour: 9, nowMin: 540 });
  check('U4 one exchange per visit id; resume mid-exchange continues identically; no duplicate after resume', !again && !dup && inv.length === 0 && sq.boarded === sr.boarded && sq.alighted === sr.alighted && q.passengerCount === r.passengerCount && q.totalBoarded === r.totalBoarded,
    `phase at save "${midPhase}", ${sq.alighted}/${sq.boarded} vs ${sr.alighted}/${sr.boarded}, count ${q.passengerCount} = ${r.passengerCount}`);
  let restErr = ''; try { mk('rajdhani', 9).restore(snap); } catch (e) { restErr = e.message; }
  check('U4b restore refuses a passenger section that does not match the rebuilt train', /coach/.test(restErr), restErr);

  // U5 early departure → left behind / over-carried, satisfaction drop; punctuality / comfort effects
  const e = mk('wap4', 11); const sat0 = e.satisfaction;
  e.arrive({ visitId: 'e:1', stIdx: 1, station: ST.major, hour: 9, nowMin: 540 });
  for (let i = 0; i < 6; i++) e.update(0.5, true);   // leave while passengers are still exiting
  const se = e.leave();
  check('U5 leaving mid-exchange: passengers left behind / over-carried, satisfaction falls', !se.complete && (se.leftBehind > 0 || se.overcarried > 0) && e.satisfaction < sat0,
    `left ${se.leftBehind}, over-carried ${se.overcarried}, satisfaction ${sat0} → ${e.satisfaction.toFixed(1)}`);
  const c = mk('wap4', 12); const c0 = c.satisfaction; for (let i = 0; i < 60; i++) c.tick(1, { comfort: 55 }); const c1 = c.satisfaction;
  for (let i = 0; i < 400; i++) c.tick(1, { comfort: 100 });
  check('U5b satisfaction 0–100: rough ride lowers it, smooth ride recovers slowly (cap 90)', c1 < c0 && c.satisfaction > c1 && c.satisfaction <= 90.0001, `${c0} → ${c1.toFixed(1)} (rough 60 s) → ${c.satisfaction.toFixed(1)}`);

  // U6 demand shape: category, time of day, festival
  const dem = new PassengerDemand(D);
  const avgW = (st, h, fest) => { let w = 0; for (let i = 0; i < 200; i++) w += dem.plan({ seed: i, visitId: 'v', station: st, hour: h, festival: fest, trainId: 'wap4', coaches: [{ cap: 72, n: 0, role: 'sleeper' }].concat(Array(13).fill({ cap: 72, n: 0, role: 'sleeper' })) }).waiting; return w / 200; };
  const W = { major: avgW(ST.major, 12), city: avgW(ST.city, 12), rural: avgW(ST.rural, 12), halt: avgW(ST.halt, 12), rush: avgW(ST.city, 9), night: avgW(ST.city, 2), fest: avgW(ST.city, 12, true) };
  Object.keys(W).forEach(k => { W[k] = +W[k].toFixed(1); });
  check('U6 demand: major > junction > station > halt; rush > day > night; festival ≈ ×1.5', W.major > W.city && W.city > W.rural && W.rural > W.halt && W.rush > W.city && W.city > W.night && Math.abs(W.fest / W.city - 1.5) < 0.08, W);

  // U7 custom train: mixed coaches + MU cars + unknown stock fallback
  const cust = new PassengerManager({ data: D }).setup({ trainId: 'custom1', seed: 3, runId: 'c', vehicles: vehOf(['wap7', 'lhb_ac1', 'lhb_ac2', 'lhb_sl', 'lhb_pantry', 'lhb_gs', 'lhb_eog']).concat([{ stockId: null, kind: 'coach' }]) });
  check('U7 custom train capacity per coach (H1 24, A1 54, S1 80, GS1 100; pantry/EOG 0; unknown coach → fallback 72)', cust.passengerCapacity === 24 + 54 + 80 + 100 + 72 && cust.perCoach().map(x => x.code + ' ' + x.cap).join(',') === 'H1 24,A1 54,S1 80,GS1 100,X1 72',
    cust.perCoach().map(x => `${x.code} ${x.n}/${x.cap}`).join(', '));

  // U8 missions: boarded-based progress, ≥ 25 % and ≤ 40 % of the target per visit → at least 3 stops
  const mres = {};
  for (const [name, t, tgt, type] of [['Monsoon Local', 'wap4', 60, 'pass'], ['Rush Hour Hero', 'emu', 250, 'pass'], ['Fog on the Kosi', 'emu', 160, 'pass'], ['Coal Rush', 'wag9', 700, 'cargo'], ['Stone Train', 'wag9', 650, 'cargo']]) {
    const pm = mk(t, 21, type === 'pass' ? { startMul: D.missions.pass.startOccupancyMul } : { cargoStartMul: D.missions.cargo.startLoadMul });
    const per = []; let v = 0;
    const prog = () => type === 'pass' ? pm.totals.boarded : pm.totals.loaded;
    while (prog() < tgt && v < 12) {
      const st = Object.assign({}, [ST.halt, ST.rural, ST.city][v % 3], { id: 'm' + v });
      const b0 = prog(); runVisit(pm, 'm:' + v, st, { origin: v === 0, mission: { type, tgt }, nowMin: 600 + v * 40 }); per.push(prog() - b0); v++;
    }
    mres[name] = { visits: v, perVisit: per, reached: prog() >= tgt };
  }
  check('U8 missions need ≥ 3 stops, never complete instantly, always reachable', Object.values(mres).every(m => m.reached && m.visits >= 3 && m.perVisit.every(x => x <= Math.ceil(0.4 * 700))), mres);

  // U9 short / medium / long train journeys (12 stops, realistic category mix, 08:00 start, 25 min per hop)
  const pattern = ['major', 'halt', 'rural', 'city', 'halt', 'rural', 'rural', 'city', 'halt', 'rural', 'city', 'major'];
  const report = {};
  for (const [label, t] of [['short (steam, 5 heritage cars)', 'steam'], ['medium (Vande Bharat, 8 cars)', 'vande'], ['long (WAP-4 express, 16 coaches)', 'wap4'], ['commuter (12-car MEMU/EMU)', 'emu'], ['freight (WAG-9 + 20 BOXN)', 'wag9']]) {
    const pm = mk(t, 2026);
    const rows = []; let dwell = 0, minOcc = 1, maxOcc = 0;
    pattern.forEach((cat, i) => {
      const st = Object.assign({}, ST[cat], { id: 'st' + i });
      const { s, t: dt } = runVisit(pm, pm.nextVisitId(st.id), st, { origin: i === 0, terminus: i === pattern.length - 1, hour: 8 + i * 25 / 60, nowMin: 480 + i * 25 });
      dwell += dt;
      if (i > 0 && i < pattern.length - 1) { minOcc = Math.min(minOcc, pm.occupancy); maxOcc = Math.max(maxOcc, pm.occupancy); }
      rows.push(pm.freight ? `${s.unloaded}↓${s.loaded}↑=${pm.cargoTonnage}` : `−${s.alighted}+${s.boarded}=${pm.passengerCount}`);
    });
    report[label] = pm.freight
      ? { capacity: pm.cargoCapacity + ' t', loaded: pm.totals.loaded, unloaded: pm.totals.unloaded, avgDwellS: +(dwell / pattern.length).toFixed(1), stops: rows.join(' | ') }
      : { capacity: pm.passengerCapacity, start: pm.log[0] ? null : null, boarded: pm.totalBoarded, alighted: pm.totalAlighted, occupancyRange: `${Math.round(minOcc * 100)}–${Math.round(maxOcc * 100)} %`, satisfaction: Math.round(pm.satisfaction), avgDwellS: +(dwell / pattern.length).toFixed(1), stops: rows.join(' | ') };
    delete report[label].start;
  }
  info('U9 journeys', report);
  check('U9 journeys finish empty at the terminus with exact totals', Object.keys(report).every(k => !/freight/.test(k) ? / = ?0$|=0$/.test(report[k].stops) : /=0$/.test(report[k].stops)), Object.keys(report).map(k => k + ': ' + report[k].stops.split(' | ').pop()));

  T.R.fails = T.fails;
  fs.mkdirSync(path.join(ROOT, 'docs/u3'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs/u3/passengers-unit.json'), JSON.stringify(T.R, null, 1));
  console.log(T.fails ? `FAILURES ${T.fails}` : 'ALL PASSENGERS-UNIT CHECKS PASS');
  process.exit(T.fails ? 1 : 0);
}

async function browser() {
  const { launch, openGame, makeReporter } = require('./_harness.js');
  const BASE = process.argv[3] || 'http://localhost:8000/bharat-rail-3d';
  const OUT = process.argv[4] || path.join(ROOT, 'docs/u3/passengers.json');
  const SH = path.join(ROOT, 'docs/u3/shots');
  const { check, info, done } = makeReporter('passengers');
  const b = await launch();
  // in-page helpers: teleport to the stop target of the station ahead and run the exchange with the real game loop
  const helpers = () => {
    window.__pxStop = (maxSec) => {
      const si = __dbg.stopInfo(); if (!si) return null;
      __dbg.speed = 0; __dbg.setThr(0); __dbg.setBrk(0.8);
      __dbg.sPos = __dbg.sPos + si.d * __dbg.trainDir; __dbg.speed = 0;
      const seen = [], texts = [], pills = [], phases = [];
      let t = 0;
      while (t < (maxSec || 60)) {
        __dbg.tick(1000 / 15, 15, false); t += 1;
        const P = __dbg.tt().punct, ph = __dbg.pax.phase;
        if (!seen.length || seen[seen.length - 1] !== P.code) seen.push(P.code);
        if (!phases.length || phases[phases.length - 1] !== ph) phases.push(ph);
        const m = document.getElementById('spMsg').textContent; if (!texts.length || texts[texts.length - 1] !== m) texts.push(m);
        const pl = document.getElementById('hudPass').textContent; if (!pills.length || pills[pills.length - 1] !== pl) pills.push(pl);
        if (ph === 'ready' && t > 2) break;
      }
      return { st: si.st, t, seen, texts, pills: pills.slice(-3), phases, pax: __dbg.pax.passengerCount, cap: __dbg.pax.passengerCapacity, cargo: __dbg.pax.cargoTonnage, dw: __dbg.departWindow, inv: __dbg.pax.invariants(), last: __dbg.pax.log[__dbg.pax.log.length - 1] };
    };
    window.__pxLeave = () => {
      __dbg.setBrk(0); const si = __dbg.stopInfo(); const dir = __dbg.trainDir;
      __dbg.speed = 3; __dbg.sPos = __dbg.sPos + dir * (si.tol + 25);
      const phases = [];
      for (let i = 0; i < 6; i++) { __dbg.tick(1000 / 15, 5, false); const P = __dbg.tt().punct; phases.push(__dbg.pax.phase + '/' + P.code); }
      __dbg.speed = 0;
      // jump to 600 m before the next stop (no stop-skip penalty: the train is below 3 m/s)
      for (let k = 0; k < 40; k++) { const s2 = __dbg.stopInfo(); if (s2 && s2.d < 900 && s2.d > 0 && !s2.inZone) break; __dbg.sPos = __dbg.sPos + dir * Math.max(50, (s2 ? s2.d : 1500) - 600); __dbg.tick(1000 / 15, 2, false); }
      return phases;
    };
  };
  let fails0 = 0;
  try {
    // ---------------------------------------------------------------- B1-B6 WAP-4 express, free drive
    let g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual' }, query: '&paxseed=4242' });
    await g.p.evaluate(helpers);
    const s0 = await g.p.evaluate(() => {
      const X = __dbg.pax;
      return { train: __dbg.currentTrainId, cap: X.passengerCapacity, n: X.passengerCount, coaches: X.perCoach().map(c => `${c.code} ${c.n}/${c.cap}`), freight: X.freight, cargoCap: X.cargoCapacity, pill: document.getElementById('hudPass').textContent, seed: __dbg.paxSeed, vcap: X.vehicleCaps };
    });
    info('B1 start', s0);
    check('B1 capacity from consist seats (WAP-4: 2×SLR 0, 3×GS 90, 8×SL 72, 2×AC3 64, AC2 46 = 1020)', s0.cap === 1020 && s0.vcap[0] === 0 && s0.vcap[1] === 0 && s0.coaches.length === 14, `${s0.cap} seats, ${s0.coaches.length} coaches`);
    check('B1b varied seeded start occupancy, HUD "🧍 N / Cap · P%"', s0.n > 0 && s0.n < s0.cap && new RegExp(`^🧍 ${s0.n.toLocaleString('en-US')} / 1,020 · ${Math.round(100 * s0.n / s0.cap)}%$`).test(s0.pill), s0.pill);
    const o = await g.p.evaluate(() => window.__pxStop(60));
    info('B2 origin exchange', o);
    check('B2 origin platform: boarding → Boarding complete → Ready for departure (no exiting at the origin)', o.seen.includes('board') && o.seen.includes('done') && o.seen[o.seen.length - 1] === 'ready' && !o.seen.includes('exit') && /boarding>complete>ready$/.test(o.phases.join('>')), `${o.seen.join(' → ')} · phases ${o.phases.join(' > ')}`);
    check('B2b origin: nobody alights, boarding fills seats, departure window opens only after the exchange', o.last.alighted === 0 && o.last.boarded > 0 && o.dw > 0 && o.inv.length === 0, `+${o.last.boarded} → ${o.pax}/${o.cap}, depart window ${o.dw.toFixed(1)} s`);
    const lv = await g.p.evaluate(() => window.__pxLeave());
    check('B3 leaving the platform shows Departed', lv.some(x => /^departed\/dep/.test(x)), lv.join(' '));
    const st1 = await g.p.evaluate(() => window.__pxStop(80));
    info('B4 next station', st1);
    check('B4 HUD states Arrived → Passengers exiting → Passengers boarding → Boarding complete → Ready for departure', st1.seen.join('>') === 'arr>exit>board>done>ready' && st1.phases.join('>') === 'arrived>exiting>boarding>complete>ready', st1.seen.join(' → '));
    check('B4b intermediate station: invariant holds, stop panel shows live counts', st1.seen.includes('exit') && st1.seen.includes('board') && st1.inv.length === 0 && st1.texts.some(t => /Passengers exiting \d+ \/ \d+/.test(t)) && st1.texts.some(t => /Passengers boarding \d+ \/ \d+/.test(t)) && st1.pax === o.pax - st1.last.alighted + st1.last.boarded,
      `${o.pax} − ${st1.last.alighted} + ${st1.last.boarded} = ${st1.pax} · ${st1.texts.slice(0, 4).join(' | ')}`);
    // idempotency: creep inside the zone and stop again → still one visit; arrive() with the same id is refused
    const idem = await g.p.evaluate(() => {
      const X = __dbg.pax, id = X.visit && X.visit.id, n0 = X.passengerCount, seq0 = X.visitSeq, b0 = X.totalBoarded;
      __dbg.setBrk(0); __dbg.speed = 0.8; __dbg.tick(1000 / 15, 4, false); __dbg.speed = 0; __dbg.setBrk(0.8); __dbg.tick(1000 / 15, 30, false);
      const dup = X.arrive({ visitId: id, stIdx: X.visit ? X.visit.stIdx : 0, station: { id: 'x' }, hour: 12, nowMin: 0 });
      return { id, same: X.visit && X.visit.id === id, n0, n1: X.passengerCount, seq0, seq1: X.visitSeq, dup, b0, b1: X.totalBoarded };
    });
    check('B5 one exchange per visit id (re-stop inside the zone and a repeated id do nothing)', idem.same && !idem.dup && idem.n0 === idem.n1 && idem.seq0 === idem.seq1 && idem.b0 === idem.b1, idem);
    // per-coach panel
    const panel = await g.p.evaluate(() => { document.getElementById('hudPass').click(); __dbg.tick(1000 / 15, 8, false); const P = document.getElementById('paxPanel'); const rows = [...P.querySelectorAll('.pax-row')].map(r => r.textContent); return { open: getComputedStyle(P).display !== 'none', rows, head: P.firstChild.textContent, exp: document.getElementById('hudPass').getAttribute('aria-expanded'), sum: __dbg.pax.perCoach().map(c => `${c.code}${c.n}/${c.cap}`) }; });
    info('B6 per-coach panel', panel);
    check('B6 expandable per-coach panel ("S1 54/72" rows match the manager)', panel.open && panel.exp === 'true' && panel.rows.length === 14 && panel.rows.join('|') === panel.sum.join('|') && /^Passengers \d/.test(panel.head), panel.rows.slice(0, 4).join(', '));
    await g.p.evaluate(() => __dbg.tick(1000 / 60, 2, true));
    await g.p.screenshot({ path: path.join(SH, 'i14-hud-panel.jpg'), quality: 80, timeout: 120000 });
    await g.p.evaluate(() => document.getElementById('hudPass').click());
    // interior crowd follows the coach occupancy (pooled instances)
    const intr = await g.p.evaluate(() => {
      __dbg.camMode = 8; __dbg.setSubView(8, 0); for (let k = 0; k < 8; k++) __dbg.tick(33, 3, true);
      const I = __dbg.interiorInfo(), X = __dbg.pax, c = X.coachForVehicle(I.idx);
      const pool = (() => { let p = 0; return p; })();
      return { idx: I.idx, coach: c && `${c.code} ${c.n}/${c.cap}`, passengers: I.passengers, seats: I.seats, occ: c ? c.n / c.cap : null };
    });
    const intr2 = await g.p.evaluate(() => {
      // move 30 passengers out of that coach through the manager and let the game sync the pooled crowd
      const I = __dbg.interiorInfo(), X = __dbg.pax, c = X.coachForVehicle(I.idx); const n0 = c.n; c.n = Math.max(0, c.n - 30); __dbg.paxSync(); __dbg.tick(33, 2, true);
      const r = { before: n0, after: c.n, passengers: __dbg.interiorInfo().passengers, builds: __dbg.interiorInfo().stats.coachBuilds };
      c.n = n0; __dbg.paxSync(); return r;
    });
    info('B7 interior', { intr, intr2 });
    check('B7 interior crowd reflects the coach occupancy and updates without a rebuild', intr.passengers > 0 && intr.passengers < intr.seats && Math.abs(intr.passengers / intr.seats - intr.occ) < 0.12 && intr2.passengers < intr.passengers && intr2.builds === 1,
      `${intr.coach} → ${intr.passengers}/${intr.seats} seated; −30 → ${intr2.passengers} (builds ${intr2.builds})`);
    await g.p.screenshot({ path: path.join(SH, 'i14-interior.jpg'), quality: 80, timeout: 120000 });
    // three more stations: journey numbers (real route categories)
    await g.p.evaluate(() => { __dbg.camMode = 0; __dbg.tick(33, 2, false); });
    const jr = [];
    for (let k = 0; k < 3; k++) { await g.p.evaluate(() => window.__pxLeave()); jr.push(await g.p.evaluate(() => window.__pxStop(80))); }
    info('B8 WAP-4 stations', [o, st1].concat(jr).map(x => `${x.st}: −${x.last.alighted} +${x.last.boarded} = ${x.pax}/${x.cap} (${x.t} s)`));
    const stats = await g.p.evaluate(() => ({ b: __dbg.pax.totalBoarded, a: __dbg.pax.totalAlighted, n: __dbg.pax.passengerCount, sat: Math.round(__dbg.pax.satisfaction), stat: __dbg.save.stats.boarding, score: __dbg.score }));
    check('B8 totals consistent (start + boarded − alighted = aboard); stats.boarding counts real boardings', stats.n === s0.n + stats.b - stats.a && stats.stat >= stats.b && jr.every(x => x.inv.length === 0), stats);
    if (g.errs.length) check('B9 no page errors (WAP-4)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- F1 freight WAG-9
    g = await openGame(b, { save: { selTrain: 'wag9', difficulty: 'casual' }, query: '&paxseed=99' });
    await g.p.evaluate(helpers);
    const f0 = await g.p.evaluate(() => ({ cap: __dbg.pax.cargoCapacity, t: __dbg.pax.cargoTonnage, n: __dbg.pax.passengerCount, pc: __dbg.pax.passengerCapacity, pill: document.getElementById('hudPass').textContent }));
    const f1 = await g.p.evaluate(() => window.__pxStop(60));
    await g.p.evaluate(() => window.__pxLeave());
    const f2 = await g.p.evaluate(() => window.__pxStop(60));
    info('F1 freight', { f0, f1: { seen: f1.seen, last: f1.last, cargo: f1.cargo }, f2: { seen: f2.seen, last: f2.last, cargo: f2.cargo, pill: f2.pills } });
    check('F1 freight: cargoCapacity 20×58 t, no passengers, HUD "📦 T / Cap t"', f0.cap === 1160 && f0.n === 0 && f0.pc === 0 && /^📦 [\d,]+ \/ 1,160 t$/.test(f0.pill), f0);
    check('F1b freight loading states + exact tonnage bookkeeping', f2.seen.includes('board') && f2.seen[f2.seen.length - 1] === 'ready' && f2.cargo === f1.cargo - f2.last.unloaded + f2.last.loaded && f2.inv.length === 0 && f2.texts.some(t => /Loading \d+ \/ \d+ t/.test(t)),
      `${f1.cargo} − ${f2.last.unloaded} + ${f2.last.loaded} = ${f2.cargo} t · ${f2.seen.join(' → ')}`);
    if (g.errs.length) check('F2 no page errors (freight)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- M1 mission: Monsoon Local (pass, 60)
    g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual' }, hash: '#mission=2', freeDrive: false, query: '&paxseed=7' });
    await g.p.evaluate(() => { __dbg.hold(true); __dbg.tick(1000 / 60, 2, false); });
    await g.p.evaluate(helpers);
    const m0 = await g.p.evaluate(() => ({ mission: __dbg.activeMission, act: __dbg.pax.trainId, occ: +__dbg.pax.occupancy.toFixed(2), b: __dbg.pax.totalBoarded }));
    const prog = [];
    let visits = 0, ended = null;
    for (let k = 0; k < 6 && !ended; k++) {
      const r = await g.p.evaluate(() => { const r = window.__pxStop(60); return { r, running: __dbg.running, b: __dbg.pax.totalBoarded }; });
      visits++; prog.push(r.b);
      if (!r.running) { ended = r; break; }
      await g.p.evaluate(() => window.__pxLeave());
      const r2 = await g.p.evaluate(() => ({ running: __dbg.running, b: __dbg.pax.totalBoarded }));
      if (!r2.running) { ended = r2; break; }
    }
    const res = await g.p.evaluate(() => { const e = document.getElementById('scrResult') || document.getElementById('resultScreen'); return { running: __dbg.running, res: e ? e.textContent.slice(0, 160) : null }; });
    info('M1 Monsoon Local', { m0, prog, visits, res });
    check('M1 pass mission progress = passengers boarded this run; no instant completion (≥ 3 stops)', m0.mission === 2 && m0.occ < 0.35 && prog[0] > 0 && prog[0] < 60 && visits >= 3 && !res.running, `start occupancy ${m0.occ}, boarded after each stop ${prog.join(' → ')}, finished after ${visits} stops`);
    if (g.errs.length) check('M2 no page errors (mission)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- C1 MU / short trains
    for (const [t, want] of [['emu', 1200], ['vande', 624], ['steam', 100]]) {
      g = await openGame(b, { save: { selTrain: t, difficulty: 'casual' }, query: '&paxseed=5' });
      const r = await g.p.evaluate(() => ({ cap: __dbg.pax.passengerCapacity, n: __dbg.pax.passengerCount, codes: __dbg.pax.perCoach().slice(0, 3).map(c => `${c.code} ${c.n}/${c.cap}`) }));
      check(`C1 ${t}: capacity ${want} from rolling-stock seats`, r.cap === want && r.n > 0 && r.n < r.cap && g.errs.length === 0, r);
      await g.ctx.close();
    }
  } catch (e) { check('suite exception', false, String(e && e.stack || e).slice(0, 600)); }
  await b.close();
  process.exit(done(OUT) ? 1 : 0);
}

(MODE === 'browser' ? browser() : Promise.resolve(unit())).catch(e => { console.error(e); process.exit(1); });
