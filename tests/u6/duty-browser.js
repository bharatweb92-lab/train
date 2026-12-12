// UPDATE-06 Full Duty, in-game at 785×393 phone landscape (touch). node tests/u6/duty-browser.js [outDir]
//   A start state · B real coupling on contact · C change ends + draw into the platform + boarding
//   D terminus: alight → stable (real drive + Uncouple button) · E light engine into the shed → complete
//   F skip path · G checkpoints held in the yard / tagged 'duty' on the run · H mode card + station identity
const { launch, openGame } = require('../u3/_harness.js');
const fs = require('fs');
const OUT = process.argv[2] || '/tmp/u6/duty'; fs.mkdirSync(OUT, { recursive: true });
const TR = !!process.env.DUTY_TRACE, tr = (m) => { if (TR) fs.writeSync(2, `[t ${Math.round(process.uptime())}s] ${m}\n`); };
const R = []; const ok = (id, cond, info) => { R.push({ id, pass: !!cond, info }); fs.writeSync(1, `${cond ? 'PASS' : 'FAIL'} ${id} ${info ? JSON.stringify(info).slice(0, 300) : ''}\n`); };
(async () => {
  tr('launch'); const b = await launch(); tr('launched');
  const { p, errs } = await openGame(b, { W: 785, H: 393, touch: true, query: '&lite=0' });
  const T = (n, render) => p.evaluate(([n, r]) => __dbg.tick(1000 / 30, n, r), [n, !!render]);
  const S = () => p.evaluate(() => __dbg.duty.state());
  const snap = (n) => p.screenshot({ path: `${OUT}/${n}.jpg`, type: 'jpeg', quality: 72 });
  tr('opened'); await T(20); tr('ticked');
  // ---- A
  ok('A0 eligible (33-station route)', await p.evaluate(() => __dbg.duty.eligible()));
  await p.evaluate(() => __dbg.duty.start());
  await T(10, true);
  let s = await S();
  ok('A1 couple phase, light engine facing the rake', s && s.phase === 'couple' && s.cars === 1 && s.trainDir === -1, s);
  ok('A2 rake stabled on the duty track, shed beyond it', s && s.rake && s.rake.no === s.Ko && s.shedO > s.rake.hi + 60, s && { rake: s.rake, shed: s.shedO });
  const card = await p.evaluate(() => { const c = document.getElementById('dutyCard'); const r = c.getBoundingClientRect(); const sp = document.getElementById('stopPanel');
    return { vis: !c.classList.contains('hidden'), txt: c.innerText, r: [r.left, r.top, r.width, r.height], spHidden: !sp || getComputedStyle(sp).visibility === 'hidden' || sp.classList.contains('hidden') }; });
  ok('A3 duty card visible, inside the phone screen, stop card hidden', card.vis && /FULL DUTY · 1\/6/.test(card.txt) && card.r[0] >= 0 && card.r[1] + card.r[3] <= 393 && card.spHidden, card);
  const pax0 = await p.evaluate(() => { const P = __dbg.pax; return P && P.totals ? P.totals.onboard ?? null : null; });
  await p.evaluate(() => { __dbg.camMode = 0; }); await T(3, true); await snap('A-shed-chase');
  await p.evaluate(() => { __dbg.camMode = 1; }); await T(3, true); await snap('A-shed-cab');
  // ---- B: drive the light engine onto the rake at ~4.5 km/h
  let steps = 0;
  for (; steps < 1500; steps++) {
    s = await S(); if (s.phase !== 'couple') break;
    const gap = Math.abs(s.o) >= 0 ? (await p.evaluate(() => { const st = __dbg.duty.state(); return st.rake ? Math.abs(__dbg.sPos - st.rake.hi) : 0; })) : 0;
    await p.evaluate((g) => { __dbg.speed = g > 40 ? 6.5 : 1.25; }, gap);
    await T(gap > 40 ? 3 : 8);
  }
  await T(20);
  s = await S();
  ok('B1 coupled on contact → platform step, reward paid', s.phase === 'platform' && s.cars > 1 && s.paid.couple && !s.skipped.couple, { s, steps });
  // ---- C: change ends, draw forward into the stop zone, board
  await T(10);
  s = await S();
  ok('C1 duty card offers 🔄 Change ends', s.act === 'turn', s);
  await p.evaluate(() => __dbg.duty.act()); await T(3);
  s = await S();
  ok('C2 loco now leads (trainDir +1)', s.trainDir === 1, s);
  for (steps = 0; steps < 900; steps++) {
    const r = await p.evaluate(() => { const t = __dbg.duty.tgt(), d = t - __dbg.sPos; __dbg.speed = d > 40 ? 9 : d > 1.5 ? Math.max(0.8, d / 12) : 0; return d; });
    if (Math.abs(r) <= 1.5) break; await T(2);
  }
  await p.evaluate(() => { __dbg.speed = 0; });
  for (let i = 0; i < 30; i++) { await T(6); if ((await S()).phase !== 'platform') break; }
  s = await S();
  ok('C3 stop accepted at the origin platform → journey step', s.phase === 'journey' && s.paid.platform, s);
  await T(30, true); await p.evaluate(() => { __dbg.camMode = 10; }); await T(3, true); await snap('C-platform-boarding');
  const paxB = await p.evaluate(() => { const P = __dbg.pax; return P ? { v: P.visit && P.visit.phase, n: P.totals } : null; });
  ok('C4 passenger exchange running at the origin', paxB && paxB.v, paxB);
  // ---- G: checkpoint now allowed and tagged
  const cp = await p.evaluate(() => { const c = __dbg.journey.capture('test'); return c ? { session: c.mode.session } : null; });
  ok('G1 journey checkpoint tagged duty', cp && cp.session === 'duty', cp);
  // ---- D: terminus
  for (let i = 0; i < 60; i++) { await T(15); const v = await p.evaluate(() => __dbg.pax && __dbg.pax.visit && __dbg.pax.visit.phase); if (!v || v === 'complete' || v === 'ready') break; }
  await p.evaluate(() => __dbg.duty.warpDest()); await p.evaluate(() => { __dbg.speed = 0; });
  for (let i = 0; i < 40; i++) { await T(6); if ((await S()).phase === 'alight') break; }
  s = await S(); ok('D1 arrival at the terminus → alight', s.phase === 'alight', s);
  for (let i = 0; i < 90; i++) { await T(15); if ((await S()).phase === 'stable') break; }
  s = await S(); ok('D2 alighting complete → stable step', s.phase === 'stable', s);
  await p.evaluate(() => { __dbg.camMode = 0; }); await T(3, true); await snap('D-terminus');
  for (steps = 0; steps < 900; steps++) {
    const r = await p.evaluate(() => { const st = __dbg.duty.state(), d = st.stableS - __dbg.sPos; __dbg.speed = d > 30 ? 7 : d > 1 ? Math.max(0.8, d / 10) : 0; return d; });
    if (Math.abs(r) <= 1) break; await T(2);
  }
  await p.evaluate(() => { __dbg.speed = 0; }); await T(10);
  s = await S(); ok('D3 at the STABLE board the card offers ✂ Uncouple loco', s.act === 'uncouple', s);
  await p.evaluate(() => __dbg.duty.act()); await T(10);
  s = await S(); ok('D4 rake stabled → shed step', s.phase === 'shed' && s.cars === 1 && s.paid.stable, s);
  // ---- E
  for (steps = 0; steps < 900; steps++) {
    const r = await p.evaluate(() => { const st = __dbg.duty.state(), d = st.shedD - __dbg.sPos; __dbg.speed = d > 20 ? 5 : d > 1 ? 1 : 0; return d; });
    if (Math.abs(r) <= 1) break; await T(2);
  }
  await p.evaluate(() => { __dbg.speed = 0; }); await T(10, true);
  s = await S(); ok('E1 loco on shed → duty complete', s.phase === 'done' && s.paid.shed, s);
  const done = await p.evaluate(() => document.getElementById('dutyCard').innerText);
  ok('E2 completion card with summary + menu button', /COMPLETE/.test(done) && /4\/4/.test(done) && /Menu/.test(done), done);
  await p.evaluate(() => { __dbg.camMode = 0; }); await T(3, true); await snap('E-shed-done');
  // ---- F skip path
  await p.evaluate(() => __dbg.duty.start()); await T(10);
  await p.evaluate(() => __dbg.duty.skip()); await p.waitForTimeout(900);
  for (let i = 0; i < 60; i++) { await T(6); if ((await S()).phase !== 'couple') break; }
  await T(10);
  s = await S(); ok('F1 skip couple → coupled, no reward', s.phase === 'platform' && s.cars > 1 && s.skipped.couple, s);
  await p.evaluate(() => __dbg.duty.skip()); await p.waitForTimeout(900);
  for (let i = 0; i < 30; i++) { await T(6); if ((await S()).phase !== 'platform') break; }
  s = await S(); ok('F2 skip platform → boarding → journey', s.phase === 'journey' && s.skipped.platform && s.trainDir === 1, s);
  const cpY = await p.evaluate(() => { __dbg.duty.start(); return __dbg.journey.capture('test'); });
  ok('G2 no checkpoint during yard work', cpY === null);
  // ---- H
  const modes = await p.evaluate(() => { document.getElementById('btnModes').click(); const g = document.getElementById('modesGrid'); return g ? g.innerText : ''; });
  await p.waitForTimeout(400); await snap('H-modes');
  ok('H1 Full Duty listed in Game Modes', /Full Duty/.test(modes), modes.slice(0, 200));
  const ids = await p.evaluate(() => __dbg.stations.slice(0, 33).filter(s => s.group && s.group.userData.u6).length);
  ok('H2 every station on the route has the new architecture', ids === 33, ids);
  ok('Z no page errors', errs.length === 0, errs);
  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(R, null, 1));
  const np = R.filter(r => r.pass).length; console.log(`duty ${np}/${R.length}`);
  await b.close(); process.exit(np === R.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
