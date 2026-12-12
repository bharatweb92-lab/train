// UPDATE-05 coupling rules (gameplay/Coupling.js) + passenger split / merge (gameplay/PassengerManager.js) — node only.
// Usage: node tests/u5/coupling-unit.js [jsonOut]
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '../..');
const { Coupling: C } = require(path.join(ROOT, 'gameplay/Coupling.js'));
const PMmod = require(path.join(ROOT, 'gameplay/PassengerManager.js'));
const fs = require('fs');
const out = { suite: 'u5-coupling-unit', date: new Date().toISOString(), checks: [] };
let fails = 0;
const check = (id, ok, d) => { out.checks.push({ id, ok: !!ok, detail: d }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + id + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); };
const kmh = (k) => k / 3.6;

// ---- grades ----
const g = [2, 5, 5.01, 9.9, 10, 15, 20, 20.5, 40].map(k => C.grade(kmh(k)).level);
check('U1 grades: ≤ 5 km/h smooth, ≤ 10 firm, ≤ 20 hard, above = collision (still couples, never a game over)',
  JSON.stringify(g) === JSON.stringify(['smooth', 'smooth', 'firm', 'firm', 'firm', 'hard', 'hard', 'crash', 'crash']), g);
check('U2 penalties grow with the grade; a smooth coupling earns points', C.GRADES.smooth.score > 0 && C.GRADES.firm.score > C.GRADES.hard.score && C.GRADES.hard.score > C.GRADES.crash.score && C.GRADES.crash.jolt > C.GRADES.smooth.jolt);

// ---- consist geometry: loco (0) + 4 coaches behind ----
const L = [20, 23.5, 23.5, 23.5, 23.5], gap = 1.35;
const cen = [0]; for (let i = 1; i < L.length; i++) cen.push(cen[i - 1] - (L[i - 1] / 2 + L[i] / 2 + gap));
const P = C.physOrder(cen), G = C.gaps(cen);
check('U3 physical order is front → back; 4 gaps; all cuts on the rear side', JSON.stringify(P) === '[0,1,2,3,4]' && G.length === 4 && G.every(x => x.side === 'rear'), { P, G: G.map(x => [x.side, x.n]) });
const s2 = C.splitAt(cen, 2);
check('U4 cutting at gap 2 keeps loco + 2 coaches, leaves 2; indices remap densely', JSON.stringify(s2.keep) === '[0,1,2]' && JSON.stringify(s2.cut) === '[3,4]' && JSON.stringify(s2.remap) === '[0,1,2,-1,-1]', s2);
check('U5 uncouple-loco cut = gap 0 (everything but the loco leaves)', C.locoCut(cen) === 0 && C.splitAt(cen, 0).cut.length === 4);
// propelling: cars ahead of the loco
const cenF = [0, 21.75, 45.6];
const GF = C.gaps(cenF);
check('U6 cars ahead (after a run-round / front coupling): gaps are on the front side and cut the far cars away', C.physOrder(cenF).join() === '2,1,0' && GF[0].side === 'front' && GF[0].cut.join() === '2' && GF[1].cut.join() === '2,1' && C.locoCut(cenF) === 1, GF.map(x => [x.side, x.cut]));
check('U7 cars on both sides → no single uncouple-loco cut', C.locoCut([0, 21.75, -21.75]) === null);
const ex = C.extent([100, 78.5], [20, 23.5]);
check('U8 extents from centres + lengths', Math.abs(ex.lo - 66.75) < 1e-9 && Math.abs(ex.hi - 110) < 1e-9, ex);

// ---- physics helpers ----
const m1 = C.consistMass([[20, 0, 0, true]], false), m2 = C.consistMass([[23.5], [23.5], [23.5]], false);
check('U9 masses: loco 112 t, LHB/ICF coach 62 t, freight wagon 24 t + load', m1 === 112 && m2 === 186 && C.vehicleMass({ len: 10, loadT: 40 }, true) === 64);
check('U10 inelastic coupling conserves momentum', Math.abs(C.inelastic(2, 112, 186) * 298 - 2 * 112) < 1e-9);
check('U11 power: a light engine pulls harder, a long rake slower (clamped 0.72–2.0)', C.powerMul(1000, 112) === 2 && C.powerMul(500, 1000) > 0.7 && C.powerMul(500, 1000) < 0.72 + 1e-9 + 0.01 && C.powerMul(500, 500) === 1);
check('U12 brake pipe not connected: only the braked mass brakes (floor 0.3)', C.brakeMul(112, 1000) === 0.3 && Math.abs(C.brakeMul(600, 1000) - 0.6) < 1e-9 && C.brakeMul(10, 10) === 1);
check('U13 hand-brake drag grows with vehicles, capped', C.handBrakeDrag(0) === 0 && C.handBrakeDrag(1) > 0 && C.handBrakeDrag(100) === 0.55);
const offs = [-35.6, -30.4, -20.4, -15.2, -5.2, 0, 10, 15.2, 25.2, 30.4];
check('U14 run-round track: nearest free parallel track; none when all busy', C.pickRunRoundTrack(offs, { 9: 1, 10: 1 }, 6) === 5 && C.pickRunRoundTrack(offs, { 5: 1, 9: 1 }, 6) === 7 && C.pickRunRoundTrack([0, 5], { 2: 1 }, 1) === 0);

// ---- jobs ----
const ctx = { seed: 7, stIdx: 0, stName: 'Tatanagar Jn', term: true, dir: 1, cars: 16, mu: false, freight: false, stabled: [{ key: 'pk0_10', no: 10, n: 9, kind: 'icf' }], doneTypes: [] };
const J = C.offerJobs(ctx);
check('U15 a terminus offers run-round, slip and pick-up jobs; fixed-formation sets get none; done jobs are not re-offered',
  J.map(j => j.type).join() === 'runround,slip,pickup' && C.offerJobs(Object.assign({}, ctx, { mu: true })).length === 0 && C.offerJobs(Object.assign({}, ctx, { doneTypes: [J[0].id] })).length === 2, J.map(j => j.id));
const rr = J[0], sl = J[1], pk = J[2];
check('U16 job evaluation: nothing until the train leaves; run-round needs reversed direction with the loco leading',
  C.evalJob(rr, { left: false }) === null && C.evalJob(rr, { left: true, dir: -1, locoLeads: true, cars: 17 }) === 'done' && C.evalJob(rr, { left: true, dir: 1, locoLeads: true, cars: 17 }) === null);
check('U17 slip / pick-up jobs pass with enough vehicles left / collected, fail otherwise',
  C.evalJob(sl, { left: true, slipAt: { 0: sl.n } }) === 'done' && C.evalJob(sl, { left: true, slipAt: {} }) === 'failed' &&
  C.evalJob(pk, { left: true, spareFrom: { pk0_10: pk.n } }) === 'done' && C.evalJob(pk, { left: true, spareFrom: { pk0_10: pk.n - 1 } }) === 'failed');

// ---- checkpoint state validation ----
const good = { v: 1, player: ['o0', 'o1', 'sp:icf:pk0_10:0'], centers: [0, -21.75, -46.6], rakes: [{ items: ['o2', 'o3'], cs: [500, 476], off: 0, dir: 1 }], stabledGone: ['pk0_10'] };
const vg = C.validateState(good);
const bads = {
  dup: (s) => { s.rakes[0].items[0] = 'o1'; }, locoNotFirst: (s) => { s.player[0] = 'o1'; s.player[1] = 'o0'; }, centreLen: (s) => { s.centers.pop(); },
  nanPos: (s) => { s.rakes[0].cs[0] = null; }, badTok: (s) => { s.player[2] = '<img>'; }, badDir: (s) => { s.rakes[0].dir = 0; }, ver: (s) => { s.v = 2; }, notObj: null
};
const res = {};
for (const [k, f] of Object.entries(bads)) { const s = JSON.parse(JSON.stringify(good)); if (f) f(s); res[k] = C.validateState(f ? s : [1]).ok; }
check('U18 shunt checkpoint section: valid state passes; duplicates, bad tokens, NaN positions, wrong order are rejected', vg.ok && Object.values(res).every(x => x === false) && C.validateState(null).ok, { vg, res });

// ---- UI strings are escaped ----
const html = C.renderPanel({ title: '<b>x</b>', status: 's', strip: [{ i: 0, kind: 'loco', code: 'LOCO' }, { i: 1, kind: 'coach', code: '<i>' }], sel: 0, gaps: G, selTxt: '', can: {}, why: {}, rakes: [{ id: 'r"1', label: '<x>', where: 'w', hb: true }], mode: 'auto', bp: true, hbOn: 0, jobs: {} });
check('U19 panel HTML escapes every dynamic string', !/<b>x<\/b>|<i>|<x>|r"1/.test(html) && /cpl-strip/.test(html) && /data-act="cut"/.test(html));

// ---- passenger split / merge ----
const { PassengerManager } = PMmod;
const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/passenger-demand.json'), 'utf8'));
let paxOk = false, pd = null;
try {
  const pm = new PassengerManager({ data: D }).setup({ trainId: 'test', seed: 5, runId: 'u5', vehicles: [{ kind: 'loco' }, { kind: 'coach', code: 'GS', seats: 90 }, { kind: 'coach', code: 'S', seats: 72 }, { kind: 'coach', code: 'S', seats: 72 }, { kind: 'coach', code: 'SLR', seats: 30 }] });
  pm.coaches.forEach((c, k) => { c.n = Math.min(c.cap, 20 + k); });
  const c0 = pm.passengerCapacity, n0 = pm.passengerCount;
  const sp = C.splitAt([0, -21, -42, -63, -84], 2);
  const o = pm.detachVehicles(sp.cut, sp.remap);
  const mid = { cap: pm.passengerCapacity, n: pm.passengerCount, inv: pm.invariants(), caps: pm.vehicleCaps.slice() };
  pm.attachVehicles(sp.cut.map((vi, k) => ({ vi: 3 + k, cap: o.caps[k], capT: o.wagonT[k], coach: o.coaches.find(c => c.idx === k) || null })), o.cargoT);
  const end = { cap: pm.passengerCapacity, n: pm.passengerCount, inv: pm.invariants(), vis: pm.coaches.map(c => c.vi).join() };
  let busyRefused = false; pm.visit = { phase: 'boarding' }; try { pm.detachVehicles([4], [0, 1, 2, 3, -1]); } catch (e) { busyRefused = /in progress/.test(e.message); }
  pd = { c0, n0, mid, end, busyRefused };
  paxOk = mid.cap === c0 - 102 && mid.n < n0 && mid.inv.length === 0 && mid.caps.length === 3 && end.cap === c0 && end.n === n0 && end.inv.length === 0 && end.vis === '1,2,3,4' && busyRefused;
} catch (e) { pd = 'error ' + e.stack; }
check('U20 passengers: detaching coaches takes their seats and riders with them; re-attaching restores both (invariants hold); refused mid-exchange', paxOk, pd);

if (process.argv[2]) { fs.mkdirSync(path.dirname(process.argv[2]), { recursive: true }); out.fails = fails; fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1)); }
console.log(fails ? `FAILURES ${fails}` : 'ALL U5-COUPLING-UNIT CHECKS PASS');
process.exit(fails ? 1 : 0);
