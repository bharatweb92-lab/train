// UPDATE-05 coupling / uncoupling / shunting — in-game browser test (Playwright + SwiftShader), phone landscape 785×393.
// Usage: NODE_PATH=/tmp/pw/node_modules node tests/u5/coupling-browser.js [A|B|C|D|E|F|all] [jsonOut]
//   A  desk button + panel layout, boarding lock, uncouple, no phantom re-couple, smooth / hard coupling, passengers, checkpoint
//   B  light engine, run-round, couple at the other end, ease-up, run-round job when facing the dead end
//   D  shunting jobs: slip coaches by walking to the coupler (Walk mode), depart → job reward
//   F  traction per train type (hauled vs fixed formation)
//   E  desktop 1280×720 + portrait phone 412×915 layout
//   C  stabled spare coaches: pull out, Reverse, calling-on route into the stabled track, couple, depart with them
'use strict';
const path = require('path');
const { launch, openGame, makeReporter, shot } = require('../u3/_harness');
const PART = (process.argv[2] || 'all').toUpperCase();
const R = makeReporter('u5-coupling-' + PART.toLowerCase());
const OUT = path.join(__dirname, '../../docs/u5/shots');

// ---------- page helpers ----------
const ST = (p) => p.evaluate(() => { const s = __dbg.cpl.state(); const own = s.rakes.filter(r => r.kind !== 'stabled');
  return { n: s.n, toks: s.toks, centers: s.centers, ext: s.ext, own, rakes: s.rakes, near: s.near, sPos: s.sPos, kmh: s.speed * 3.6, dir: s.trainDir, rev: s.reverserDir,
    bp: s.bpCharge, noPower: s.noPower, pm: s.powerMul, bm: s.brakeMul, drag: s.drag, jolt: s.jolt, rr: s.rr, pax: s.pax, grade: s.lastGrade, score: s.score, comfort: s.comfort,
    run: s.run, yard: s.yard, jobs: s.jobs, mode: s.mode, hbOn: s.hbOn, bpOk: s.bpOk, sideOff: s.sideOff, stabledGone: s.stabledGone }; });
const physToks = (s) => s.toks.map((t, i) => [t, s.centers[i]]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
const waitBoarding = (p) => p.evaluate(() => { let k = 0; while (__dbg.cpl.state().pax && __dbg.cpl.state().pax.busy && k < 400) { __dbg.tick(1000 / 60, 30, false); k++; } return k / 2; });
const stop = (p) => p.evaluate(() => { __dbg.setThr(0); __dbg.setBrk(1); let k = 0; while (Math.abs(__dbg.speed) > 0.02 && k < 600) { __dbg.tick(1000 / 60, 6, false); k++; } __dbg.tick(1000 / 60, 30, false); return Math.abs(__dbg.speed); });
const rev = (p, want) => p.evaluate((w) => { for (let k = 0; k < 3 && __dbg.cpl.state().reverserDir !== w; k++) document.getElementById(__dbg.cpl.state().reverserDir < w ? 'btnRevUp' : 'btnRevDn').click(); return __dbg.cpl.state().reverserDir; }, want);
// hold a target speed (km/h) in the reverser direction until a coupling happens / the distance is covered / timeout
const drive = (p, kmh, o) => p.evaluate(([kT, O]) => {
  const s0 = __dbg.cpl.state(), n0 = s0.n, x0 = __dbg.sPos; let t = 0, vmax = 0, rr = 0;
  while (t < (O.maxS || 90)) {
    const s = __dbg.cpl.state();
    if (s.n !== n0 && !O.through) return { coupled: true, t, kmhAtContact: rr, n: s.n, dist: Math.abs(__dbg.sPos - x0), vmax };
    if (O.dist && Math.abs(__dbg.sPos - x0) >= O.dist) return { coupled: false, t, dist: Math.abs(__dbg.sPos - x0), vmax };
    const v = Math.abs(s.speed) * 3.6; vmax = Math.max(vmax, v); rr = v;
    if (s.noPower) { __dbg.setThr(0); __dbg.setBrk(0); }
    else if (v < kT - 0.8) { __dbg.setBrk(0); __dbg.setThr(kT > 9 ? 0.7 : 0.35); }
    else if (v > kT + 0.5) { __dbg.setThr(0); __dbg.setBrk(0.25); }
    else { __dbg.setThr(0.12); __dbg.setBrk(0); }
    __dbg.tick(1000 / 60, 3, false); t += 0.05;
  }
  return { coupled: false, t, dist: Math.abs(__dbg.sPos - x0), vmax, timeout: true };
}, [kmh, o || {}]);
const HUD = ['topbar', 'sysBtns', 'alertStrip', 'missionBox', 'clockBox', 'stopPanel', 'minimap', 'speedo', 'drvCluster', 'routePanel', 'cplBtn', 'cplPanel', 'cplWalk', 'fcBar', 'fcAlt'];
const boxes = (p) => p.evaluate((ids) => {
  const vis = (el) => { if (!el) return null; let a = el; while (a) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.05) return null; a = a.parentElement; }
    const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 ? r : null; };
  const out = [];
  ids.forEach(id => { const r = vis(document.getElementById(id)); if (r) out.push({ id, l: r.left, t: r.top, r: r.right, b: r.bottom }); });
  document.querySelectorAll('#touchUI .t-left .tbtn').forEach(b => { const r = vis(b); if (r) out.push({ id: b.id, l: r.left, t: r.top, r: r.right, b: r.bottom }); });
  const over = [], off = [];
  for (let i = 0; i < out.length; i++) { const a = out[i];
    if (a.l < -1 || a.t < -1 || a.r > innerWidth + 1 || a.b > innerHeight + 1) off.push(a.id);
    for (let j = i + 1; j < out.length; j++) { const c = out[j]; const ox = Math.min(a.r, c.r) - Math.max(a.l, c.l), oy = Math.min(a.b, c.b) - Math.max(a.t, c.t);
      if (ox > 1 && oy > 1) { const pair = [a.id, c.id].sort().join('×'); if (!/cplPanel/.test(pair) || !/(speedo|tHorn|tCam|tSeat|tWalk|cplBtn)/.test(pair)) over.push(pair); } } }
  return { n: out.length, ids: out.map(o => o.id), over, off };
}, HUD);
const shown = (p, id) => p.evaluate((i) => { let a = document.getElementById(i); if (!a) return false; while (a) { const c = getComputedStyle(a); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.05) return false; a = a.parentElement; } return true; }, id);

async function partA(b) {
  const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  await T(30);
  let s = await ST(p);
  R.check('A1 shunting is active for the default WAP-4 train: 17 vehicles, every vehicle tokened, 21 stabled rakes adopted with hand brakes on',
    s && s.n === 17 && s.toks.join() === Array.from({ length: 17 }, (_, i) => 'o' + i).join() && s.rakes.length >= 15 && s.rakes.every(r => r.kind === 'stabled' && r.hb && r.occ === 'rake'),
    s && { n: s.n, rakes: s.rakes.length, occ: [...new Set(s.rakes.map(r => r.occ))] });
  await p.evaluate(() => __dbg.cpl.frame());
  const btn = await p.evaluate(() => { const e = document.getElementById('cplBtn'); const r = e.getBoundingClientRect(); return { cls: e.className, txt: e.innerText.replace(/\n/g, '|'), w: Math.round(r.width), h: Math.round(r.height) }; });
  const d0 = await boxes(p);
  R.check('A2 desk button "SHUNT" shows at a stand (≥ 44 px touch target) and overlaps nothing on the 785×393 HUD',
    !/hidden/.test(btn.cls) && /SHUNT/.test(btn.txt) && btn.h >= 44 && btn.w >= 56 && d0.ids.includes('cplBtn') && !d0.over.length && !d0.off.length, { btn, over: d0.over, off: d0.off });
  // boarding lock
  await p.evaluate(() => document.getElementById('cplBtn').click()); await T(2);
  const lock = await p.evaluate(() => ({ open: document.body.classList.contains('cplOpen'), why: [...document.querySelectorAll('#cplPanel .cpl-why')].map(e => e.textContent).join(), cutDis: document.querySelector('#cplPanel [data-act=cut]').disabled, r: __dbg.cpl.uncouple(3), n: __dbg.cpl.state().n }));
  R.check('A3 tapping the button opens the panel; uncoupling is locked while passengers board (explained in the panel)', lock.open && /boarding/i.test(lock.why) && lock.cutDis && lock.r === false && lock.n === 17, lock);
  const d1 = await boxes(p);
  const pg = await p.evaluate(() => { const P = document.getElementById('cplPanel').getBoundingClientRect(), D = document.getElementById('drvCluster').getBoundingClientRect();
    const small = [...document.querySelectorAll('#cplPanel button')].filter(x => x.offsetParent).map(x => x.getBoundingClientRect()).filter(r => r.height < 28).length;
    const sr = document.querySelector('#cplPanel .cpl-strip').getBoundingClientRect(), lc = document.querySelector('#cplPanel .cpl-veh.k-loco').getBoundingClientRect();
    return { locoVisible: lc.left >= sr.left - 1 && lc.right <= sr.right + 1, panel: [Math.round(P.left), Math.round(P.top), Math.round(P.right), Math.round(P.bottom)], drvLeft: Math.round(D.left), clearOfLevers: P.right <= D.left - 4, small, scroll: document.getElementById('cplPanel').scrollHeight > document.getElementById('cplPanel').clientHeight }; });
  R.check('A4 panel on a 785×393 phone: inside the screen, clear of the brake / throttle levers (drive while it is open), no tiny buttons, the loco end of the strip is in view',
    !d1.off.length && !d1.over.length && pg.clearOfLevers && pg.small === 0 && pg.locoVisible, { pg, over: d1.over, off: d1.off });
  await shot(p, path.join(OUT, '785x393-panel.jpg'));
  const kb = await waitBoarding(p);
  R.info('boarding s', kb);
  // ---- uncouple ----
  const before = await ST(p);
  await p.evaluate(() => { __dbg.cpl.sel(8); __dbg.cpl.frame(); });
  await p.evaluate(() => document.querySelector('#cplPanel [data-act=cut]').click());
  await T(3);
  s = await ST(p);
  const r1 = s.own[0];
  R.check('A5 "Uncouple here" at gap 8: loco + 8 coaches stay coupled, 8 coaches stay behind as a rake with hand brakes on',
    s.n === 9 && s.own.length === 1 && r1.n === 8 && r1.kind === 'detached' && r1.hb && Math.abs(r1.hi - (s.sPos + s.dir * Math.min(...s.centers) - 11.75 - 1.35 / 2 * 0)) < 30, { n: s.n, own: s.own });
  R.check('A6 passengers split with the coaches (seats and riders), invariants hold, the lighter train gets more traction',
    s.pax.coaches.length === 7 && s.pax.cap < before.pax.cap && s.pax.count < before.pax.count && s.pax.inv.length === 0 && s.pm > 1.15,
    { coaches: s.pax.coaches.length, cap: [before.pax.cap, s.pax.cap], count: [before.pax.count, s.pax.count], inv: s.pax.inv, pm: s.pm });
  await T(150);
  const s2 = await ST(p);
  R.check('A7 a freshly cut rake is NOT re-coupled while the train stands (regression)', s2.n === 9 && s2.run.couplings === 0, { n: s2.n, run: s2.run });
  // ---- smooth coupling ----
  await p.evaluate(() => __dbg.cpl.panel(false));
  const out1 = await drive(p, 8, { dist: 30, maxS: 40 });
  await stop(p);
  await rev(p, -1);
  const sc0 = (await ST(p)).score;
  const c1 = await drive(p, 4, { maxS: 60 });
  await p.evaluate(() => { __dbg.setThr(0); __dbg.setBrk(0.5); __dbg.tick(1000 / 60, 2, false); });
  s = await ST(p);
  R.check('A8 backing onto the rake at ≤ 5 km/h couples automatically ("smooth"): 17 vehicles back in the original order, points awarded',
    c1.coupled && s.n === 17 && s.grade === 'smooth' && physToks(s).join() === Array.from({ length: 17 }, (_, i) => 'o' + i).join() && s.own.length === 0 && s.score > sc0,
    { out1, c1, n: s.n, grade: s.grade, order: physToks(s).slice(0, 4), score: [sc0, s.score] });
  R.check('A9 passengers rejoin the train exactly (14 coaches, capacity and riders as before the cut)', s.pax.coaches.length === 14 && s.pax.cap === before.pax.cap && s.pax.count === before.pax.count && s.pax.inv.length === 0,
    { coaches: s.pax.coaches.length, cap: s.pax.cap, count: [before.pax.count, s.pax.count] });
  const bt = await p.evaluate(() => { __dbg.setBrk(0); __dbg.setThr(0.6); __dbg.tick(1000 / 60, 60, false); const a = __dbg.cpl.state(); __dbg.tick(1000 / 60, 300, false); const b2 = __dbg.cpl.state(); __dbg.setThr(0); return { during: { np: a.noPower, bp: a.bpCharge, v: a.speed }, after: { np: b2.noPower, bp: b2.bpCharge } }; });
  R.check('A10 automatic brake test after coupling: traction held while the pipe recharges, then released', bt.during.np && bt.during.bp > 0 && !bt.after.np && bt.after.bp === 0, bt);
  await stop(p);
  // ---- hard coupling (forgiving: jolt + penalty, never a game over) ----
  await waitBoarding(p);
  const whyH = await p.evaluate(() => __dbg.cpl.why());
  const cutH = await p.evaluate(() => __dbg.cpl.uncouple(12));
  await rev(p, 1);
  await drive(p, 12, { dist: 75, maxS: 60 });
  await stop(p);
  await rev(p, -1);
  const pre = await ST(p);
  const c2 = await drive(p, 15, { maxS: 80 });
  const jolt = await p.evaluate(() => __dbg.cpl.state().jolt);
  await stop(p);
  s = await ST(p);
  R.check('A11 hitting the rake at ~15 km/h still couples (hard), with a camera jolt, a score and comfort penalty — no derailment / game over',
    cutH && c2.coupled && s.n === 17 && s.grade === 'hard' && jolt > 0.05 && s.score < pre.score && s.comfort <= pre.comfort && !errs.length,
    { cutH, whyH, c2, grade: s.grade, jolt, score: [pre.score, s.score], comfort: [pre.comfort, s.comfort] });
  // ---- checkpoint with a split train ----
  await waitBoarding(p);
  const cutC = await p.evaluate(() => __dbg.cpl.uncouple(10));
  await rev(p, 1);
  await drive(p, 8, { dist: 20, maxS: 40 });
  await stop(p);
  const sA = await ST(p);
  const cp = await p.evaluate(() => { const c = __dbg.journey.capture('test'); return { c, v: BR3D_JOURNEY.validate(c, null), bytes: JSON.stringify(c).length }; });
  R.check('A12 a journey checkpoint with a split train is valid and carries the shunting state', cutC && cp.v.ok && cp.c.shunt && cp.c.shunt.player.length === 11 && cp.c.shunt.rakes.length === 1 && cp.c.train.cars === 11,
    { ok: cp.v.ok, errs: cp.v.errors && cp.v.errors.slice(0, 3), player: cp.c.shunt && cp.c.shunt.player.length, rakes: cp.c.shunt && cp.c.shunt.rakes.length, cars: cp.c.train.cars, bytes: cp.bytes });
  // mess the world up, then resume
  await p.evaluate(() => { __dbg.setBrk(0); document.getElementById('btnRevDn').click(); document.getElementById('btnRevDn').click(); });
  await drive(p, 5, { maxS: 30 });
  await stop(p);
  const res = await p.evaluate((c) => { const r = __dbg.journey.resume(c); __dbg.tick(1000 / 60, 10, false); return r; }, cp.c);
  s = await ST(p);
  R.check('A13 resuming that checkpoint re-forms the shunted train and the left-behind rake exactly (positions, passengers, hand brakes)',
    s.n === 11 && s.own.length === 1 && s.own[0].n === 6 && s.own[0].hb && Math.abs(s.own[0].lo - sA.own[0].lo) < 0.01 && Math.abs(s.sPos - sA.sPos) < 0.01 && s.pax.cap === sA.pax.cap && s.pax.count === sA.pax.count && s.pax.inv.length === 0,
    { res: res && (res.ok !== undefined ? res.ok : res), n: s.n, rake: s.own[0], lo: [sA.own[0] && sA.own[0].lo, s.own[0] && s.own[0].lo], sPos: [sA.sPos, s.sPos], cap: [sA.pax.cap, s.pax.cap], count: [sA.pax.count, s.pax.count] });
  await rev(p, -1);
  const c3 = await drive(p, 4, { maxS: 60 });
  s = await ST(p);
  R.check('A14 after the resume the rake couples normally again (17 vehicles, 14 coaches)', c3.coupled && s.n === 17 && s.pax.coaches.length === 14, { c3, n: s.n });
  R.check('A15 no page errors', errs.length === 0, errs);
  await p.context().close();
}

async function partB(b) {
  const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  await T(30);
  await waitBoarding(p);
  // ---- light engine + run-round ----
  const lo = await p.evaluate(() => __dbg.cpl.uncoupleLoco());
  await T(5);
  let s = await ST(p);
  const plan = await p.evaluate(() => __dbg.cpl.rrPlan());
  R.check('B1 "Uncouple loco" leaves a light engine; a run-round is possible at Tatanagar (a free parallel track exists)', lo && s.n === 1 && s.own[0].n === 16 && plan.why === '' && plan.no2 > 0, { n: s.n, own: s.own.map(r => r.n), plan });
  const pm = s.pm;
  await p.evaluate(() => { __dbg.cpl.panel(true); __dbg.cpl.frame(); });
  await shot(p, path.join(OUT, '785x393-light-engine.jpg'));
  const clk0 = await p.evaluate(() => __dbg.gameClock);
  const go = await p.evaluate(() => { const b2 = document.querySelector('#cplPanel [data-act=rr]'); const d = b2.disabled; b2.click(); return { dis: d }; });
  let mid = null; const seen = new Set();
  for (let k = 0; k < 60; k++) { await T(15); const x = await p.evaluate(() => { const s2 = __dbg.cpl.state(); return { rr: s2.rr, fade: +getComputedStyle(document.getElementById('cplFade')).opacity }; }); seen.add(x.rr); if (x.rr === 1 && x.fade < 0.1 && !mid) { mid = await ST(p); await shot(p, path.join(OUT, '785x393-runround.jpg')); } if (x.rr === -1 && k > 2) break; }
  s = await ST(p);
  const clk1 = await p.evaluate(() => __dbg.gameClock);
  R.check('B2 run-round: fade, the loco runs along the parallel track, ends beyond the far end facing the other way with REV set; the clock advances',
    !go.dis && seen.has(1) && s.rr === -1 && s.dir === -1 && s.rev === -1 && mid && mid.sideOff !== s.sideOff && s.near && s.near.gap < 20 && clk1 > clk0 + 1,
    { seen: [...seen], dir: s.dir, rev: s.rev, side: [mid && mid.sideOff, s.sideOff], near: s.near, clk: [clk0, clk1], pm });
  const c1 = await drive(p, 3.5, { maxS: 60 });
  await p.evaluate(() => { __dbg.setThr(0); __dbg.setBrk(0.6); __dbg.tick(1000 / 60, 2, false); });
  s = await ST(p);
  R.check('B3 easing back couples at the other end: 17 vehicles, loco leading toward Tatanagar, cars behind it, 14 coaches',
    c1.coupled && s.n === 17 && s.grade === 'smooth' && s.dir === -1 && s.centers.every(c => c <= 1e-6) && s.pax.coaches.length === 14 && s.pax.inv.length === 0, { c1, n: s.n, dir: s.dir, maxC: Math.max(...s.centers) });
  // ---- ease-up action ----
  await stop(p);
  await waitBoarding(p);
  const cutE = await p.evaluate(() => __dbg.cpl.uncouple(3));
  await rev(p, 1);
  await drive(p, 5, { dist: 3, maxS: 20 });
  await stop(p);
  await p.evaluate(() => __dbg.cpl.frame());
  const eb = await p.evaluate(() => { const e = document.getElementById('cplBtn'); return { txt: e.innerText.replace(/\n/g, '|'), cls: e.className, near: __dbg.cpl.state().near }; });
  const ez = await p.evaluate(() => { __dbg.cpl.panel(true); __dbg.cpl.frame(); const b2 = document.querySelector('#cplPanel [data-act=ease]'); if (!b2) return { none: true }; b2.click(); let k = 0; while (__dbg.cpl.state().n < 17 && k < 400) { __dbg.tick(1000 / 60, 3, false); k++; } return { n: __dbg.cpl.state().n, t: k * 0.05, grade: __dbg.cpl.state().lastGrade }; });
  R.check('B4 stopped a few metres short: the button reads COUPLE, and "Ease up & couple" closes the gap at walking pace', cutE && /COUPLE/.test(eb.txt) && /cpl-ok/.test(eb.cls) && ez.n === 17 && ez.grade === 'smooth', { cutE, eb, ez });
  await waitBoarding(p);
  const jobsRR = await p.evaluate(() => __dbg.cpl.offer());
  R.check('B5 facing the dead end of the terminus, a run-round job is offered', jobsRR.some(j => j.type === 'runround'), jobsRR.map(j => j.id));
  R.check('B6 no page errors', errs.length === 0, errs);
  await p.context().close();
}

async function partD(b) {
  const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  await T(30);
  await waitBoarding(p);
  let s;
  // ---- jobs ----
  const jobs = await p.evaluate(() => __dbg.cpl.offer());
  R.check('D1 jobs at the origin terminus facing the open line: slip + pick-up (no run-round needed), each with a reward', jobs.length >= 2 && jobs.some(j => j.type === 'slip') && jobs.some(j => j.type === 'pickup') && !jobs.some(j => j.type === 'runround') && jobs.every(j => j.reward && j.reward[0] > 0), jobs.map(j => j.id + ':' + j.type));
  const slip = jobs.find(j => j.type === 'slip');
  const tk = await p.evaluate((id) => __dbg.cpl.takeJob(id), slip.id);
  // ---- Walk-mode coupler prompt (do the slip by walking to the coupler) ----
  await p.evaluate(() => __dbg.cpl.panel(false));
  await p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); });
  await p.evaluate(() => document.getElementById('tWalk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await T(20); await p.waitForTimeout(300);
  const g = 17 - 1 - slip.n;   // gap that leaves the last n vehicles
  const J = await p.evaluate((gg) => __dbg.cpl.joints()[gg], g);
  await p.evaluate((j) => { const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ x: j.x + 12, z: j.z + 12, y: f.pos.y }); __dbg.tick(1000 / 60, 4, false); __dbg.cpl.frame(); }, J);
  const far = await p.evaluate(() => ({ w: __dbg.cpl.walk(), html: document.getElementById('cplWalk').innerText.replace(/\n/g, '|'), far: document.getElementById('cplWalk').classList.contains('far') }));
  await p.evaluate((j) => { const f = __dbg.freeCam(); window.BR3D_FREECAM.debugSet({ x: j.x + 1.6, z: j.z + 1.2, y: f.pos.y }); __dbg.tick(1000 / 60, 4, false); __dbg.cpl.frame(); }, J);
  const near = await p.evaluate(() => ({ w: __dbg.cpl.walk(), html: document.getElementById('cplWalk').innerText.replace(/\n/g, '|'), far: document.getElementById('cplWalk').classList.contains('far'), dis: document.getElementById('cplWalk').disabled }));
  const wb = await boxes(p);
  const wt = await p.evaluate(() => { const a = document.getElementById('cplWalk').getBoundingClientRect(); const out = [];
    ['toast', 'fcPad', 'fcAlt', 'tWalk', 'fcHint'].forEach(id => { const e = document.getElementById(id); if (!e || getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden' || +getComputedStyle(e).opacity < 0.05) return; const b = e.getBoundingClientRect(); if (b.width < 2) return;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.push(id); }); return out; });
  wb.over = wb.over.concat(wt.map(x => 'cplWalk×' + x));
  await shot(p, path.join(OUT, '785x393-walk-coupler.jpg'));
  R.check('D2 Walk mode: a coupler prompt guides you to the yellow ring, then offers "Uncouple here" within reach; prompt overlaps no Walk control',
    tk && /Coupler \d+ m/.test(far.html) && far.far && near.w && near.w.kind === 'cut' && /Uncouple here/.test(near.html) && !near.far && !near.dis && !wb.over.length, { far, near, over: wb.over });
  await p.evaluate(() => document.getElementById('cplWalk').click());
  await T(3);
  s = await ST(p);
  R.check('D3 tapping the Walk prompt uncouples at that coupler (the last ' + slip.n + ' coaches stay)', s.n === 17 - slip.n && s.own.length === 1 && s.own[0].n === slip.n, { n: s.n, own: s.own.map(r => r.n) });
  // back to the cab and depart → slip job done
  await p.evaluate(() => { __dbg.camMode = 1; __dbg.tick(1000 / 60, 5, false); });
  const coins0 = await p.evaluate(() => __dbg.save.coins);
  await rev(p, 1);
  // drive away from the rake (toward the far end) until we left the station zone
  const away = await drive(p, 30, { dist: 1100, maxS: 170 });
  s = await ST(p);
  const coins1 = await p.evaluate(() => __dbg.save.coins);
  R.check('D4 departing without the slipped coaches completes the slip job (reward paid)', s.jobs.done.includes(slip.id) && !s.jobs.active && s.run.jobs >= 1 && coins1 > coins0, { away, jobs: s.jobs, coins: [coins0, coins1] });
  R.check('D5 no page errors', errs.length === 0, errs);
  await p.context().close();
}

async function partC(b) {
  const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  await T(30);
  await waitBoarding(p);
  const Y = await p.evaluate(() => __dbg.yards()[0]);
  let s = await ST(p);
  const pk = s.rakes.find(r => r.st === 0 && r.no === 10);
  // light engine out past the east throat, Reverse, calling-on into track 10
  await p.evaluate(() => __dbg.cpl.uncoupleLoco());
  const out = await drive(p, 25, { dist: (Y.s + Y.Emax + 60) - 592.8, maxS: 120 });
  await stop(p);
  await p.evaluate(() => document.getElementById('btnTurn').click());
  await T(5);
  const rq = await p.evaluate(() => { const r = __dbg.requestTrack(10); __dbg.tick(1000 / 60, 10, false); return { r, pt: __dbg.playerTrack, toast: document.getElementById('toast') ? document.getElementById('toast').innerText : '' }; });
  R.check('C1 calling-on: after Reverse, track 10 (holding a stabled rake) can be set for the light engine', pk && rq.r === true, { pk: pk && pk.id, rq, Y: { s: Y.s, Emax: Y.Emax } });
  // drive in at shunting speed; the Kavach-lite / driver brings it down to ≤ 5 km/h near the rake
  let c = { coupled: false };
  for (let k = 0; k < 8 && !c.coupled; k++) {
    const st = await ST(p);
    const gap = st.near ? st.near.gap : 999;
    c = await drive(p, gap > 60 ? 15 : 4, { maxS: 20 });
  }
  s = await ST(p);
  R.check('C2 the light engine runs into track 10 and couples to the stabled rake (spare coaches become part of the train)',
    c.coupled && s.n === 10 && s.toks.filter(t => t.indexOf('sp:') === 0).length === 9 && s.yard && s.yard[1] === 10 && s.stabledGone.includes(pk.id),
    { c, n: s.n, toks: s.toks.slice(0, 3), yard: s.yard, gone: s.stabledGone, side: s.sideOff });
  await stop(p);
  await p.evaluate(() => { __dbg.cpl.panel(true); __dbg.cpl.frame(); });
  await shot(p, path.join(OUT, '785x393-stabled.jpg'));
  // keep 3, leave 6, take them out
  await waitBoarding(p);
  const g = await p.evaluate(() => { const G = __dbg.cpl.gaps(); return G.findIndex(x => x.n === 6); });
  const whyC = await p.evaluate(() => __dbg.cpl.why());
  const cut = await p.evaluate((gg) => __dbg.cpl.uncouple(gg), g);
  s = await ST(p);
  R.check('C3 keep 3 spares, leave 6 on track 10 (the track stays occupied by the rake once the train leaves)', cut && s.n === 4 && s.own.some(r => r.n === 6), { g, whyC, n: s.n, own: s.own.map(r => [r.n, r.occ]) });
  const cp = await p.evaluate(() => { const c2 = __dbg.journey.capture('test'); return { ok: BR3D_JOURNEY.validate(c2, null).ok, shunt: c2.shunt && { p: c2.shunt.player, gone: c2.shunt.stabledGone } }; });
  R.check('C4 checkpoint with spare coaches is valid (tokens sp:<kind>:<rake>:<i>, stabled rake marked as used)', cp.ok && cp.shunt.p.length === 4 && cp.shunt.p.slice(1).every(t => /^sp:/.test(t)) && cp.shunt.gone.includes(pk.id), cp);
  await p.evaluate(() => __dbg.cpl.panel(false));
  await rev(p, -1);
  const away = await drive(p, 15, { dist: 120, maxS: 80 });
  await stop(p);
  s = await ST(p);
  const inYard = { yard: s.yard, occ: (s.own.find(r => r.n === 6) || {}).occ };
  const away2 = await drive(p, 25, { dist: 760, maxS: 160 });
  await stop(p);
  s = await ST(p);
  const r6 = s.own.find(r => r.n === 6);
  R.check('C5 pulling out with 3 spares: track 10 stays yours while the train is on it, then passes to the 6 left behind (token = rake) once you leave the yard',
    away.dist >= 119 && inYard.occ === 'player' && away2.dist >= 759 && !s.yard && r6 && r6.occ === 'rake' && s.n === 4, { away, inYard, away2, yard: s.yard, r6: r6 && [r6.no, r6.occ], n: s.n });
  R.check('C6 no page errors', errs.length === 0, errs);
  await p.context().close();
}

async function partE(b) {
  for (const [W, H, touch, tag] of [[1280, 720, false, 'desktop'], [412, 915, true, 'portrait']]) {
    const { p, errs, T } = await openGame(b, { W, H, touch });
    await T(30);
    await p.evaluate(() => { __dbg.cpl.frame(); document.getElementById('cplBtn').click(); __dbg.tick(1000 / 60, 2, false); });
    const L = await p.evaluate(() => { const g = (i) => { const e = document.getElementById(i); if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 2 ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null; };
      const ov = (a, c) => a && c && Math.min(a.r, c.r) - Math.max(a.l, c.l) > 1 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 1;
      const P = g('cplPanel'), B = g('cplBtn'), D = g('drvCluster');
      return { P, B, inside: P && P.l >= 0 && P.t >= 0 && P.r <= innerWidth && P.b <= innerHeight, btnOk: !!B && B.r <= innerWidth && B.b <= innerHeight, panelVsLevers: ov(P, D), btnVsLevers: ov(B, D), open: document.body.classList.contains('cplOpen') }; });
    await shot(p, path.join(OUT, `${W}x${H}-panel.jpg`));
    R.check(`E ${tag} ${W}×${H}: SHUNT button on screen and clear of the levers; the panel opens inside the screen${tag === 'desktop' ? ' without covering the levers' : ''}`,
      L.open && L.inside && L.btnOk && !L.btnVsLevers && (tag !== 'desktop' || !L.panelVsLevers) && !errs.length, { L, errs });
    await p.context().close();
  }
}

async function partF(b) {
  // traction comes from the rolling-stock catalog, not the electric-roof render flag
  const want = { wdm3a: 'hauled', steam: 'hauled', wap4: 'hauled', amrit: 'hauled', vande: 'mu', emu: 'mu' };
  const got = {};
  for (const t of Object.keys(want)) {
    const { p, errs, T } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0', save: { selTrain: t, difficulty: 'casual' } });
    await T(30);
    got[t] = await p.evaluate(() => { const S = __dbg.cpl.state(); const w = __dbg.cpl.why(); __dbg.cpl.panel(true); __dbg.tick(1000 / 60, 2, false);
      const strip = [...document.querySelectorAll('#cplPanel .cpl-veh')].map(e => e.textContent.trim());
      return { n: S.n, mu: !!(S.jobsCtx ? S.jobsCtx.mu : /fixed-formation/i.test(document.getElementById('cplPanel').textContent)), locos: strip.filter(x => x === 'LOCO').length,
        first: strip[0], btn: getComputedStyle(document.getElementById('cplBtn')).display, note: /fixed-formation/i.test(document.getElementById('cplPanel').textContent), why: w }; });
    got[t].errs = errs.length;
    await p.context().close();
  }
  const ok = (t) => { const g = got[t]; return g && !g.errs && (want[t] === 'mu' ? g.note && g.locos === 0 && g.btn === 'none'
    : !g.note && g.first === 'LOCO' && g.btn !== 'none' && g.locos === (t === 'amrit' ? 2 : 1)); };
  R.check('F WDM-3A diesel and WP steam are loco-hauled and can be shunted (LOCO leads the strip)', ok('wdm3a') && ok('steam'), { wdm3a: got.wdm3a, steam: got.steam });
  R.check('F WAP-4 one loco; Amrit Bharat push-pull shows a loco at both ends', ok('wap4') && ok('amrit'), { wap4: got.wap4, amrit: got.amrit });
  R.check('F Vande Bharat and MEMU are fixed-formation: no SHUNT button, panel explains why, no car labelled LOCO', ok('vande') && ok('emu'), { vande: got.vande, emu: got.emu });
}

(async () => {
  const b = await launch();
  try {
    if (PART === 'A' || PART === 'ALL') await partA(b);
    if (PART === 'B' || PART === 'ALL') await partB(b);
    if (PART === 'C' || PART === 'ALL') await partC(b);
    if (PART === 'D' || PART === 'ALL') await partD(b);
    if (PART === 'E' || PART === 'ALL') await partE(b);
    if (PART === 'F' || PART === 'ALL') await partF(b);
  } catch (e) { R.check('runner', false, String(e && e.stack || e).slice(0, 900)); }
  await b.close();
  process.exit(R.done(process.argv[3]) ? 1 : 0);
})();
