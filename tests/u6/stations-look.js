// UPDATE-06 station identity, in-game at 785×393 phone landscape. node tests/u6/stations-look.js [outDir]
//   S1 every route station dressed · S2 real IR codes, unique · S3 class sizes (T/J/S) · S4 landmark stations have landmarks
//   S5 HUD shows the station code · S6 boards / building present in the scene · shots: street, aerial, cab approach
const { launch, openGame } = require('../u3/_harness.js');
const fs = require('fs');
const OUT = process.argv[2] || '/tmp/u6/look'; fs.mkdirSync(OUT, { recursive: true });
const R = []; const ok = (id, c, info) => { R.push({ id, pass: !!c, info }); fs.writeSync(1, `${c ? 'PASS' : 'FAIL'} ${id} ${info ? JSON.stringify(info).slice(0, 300) : ''}\n`); };
(async () => {
  const b = await launch();
  const warns = [];
  const ctx = await b.newContext({ viewport: { width: 785, height: 393 }, hasTouch: true });
  ctx.on('console', m => { if (/\[u6\]/.test(m.text())) warns.push(m.text().slice(0, 200)); });
  const { p, errs } = await openGame(b, { W: 785, H: 393, touch: true, context: ctx });
  const T = (n, r) => p.evaluate(([n, r]) => __dbg.tick(1000 / 30, n, r), [n, !!r]);
  await T(20);
  const info = await p.evaluate(() => __dbg.stations.map(s => ({ id: s.id, en: s.en, s: Math.round(s.s), ncat: s.ncat, term: !!s.term, u6: s.group && s.group.userData.u6 ? Object.assign({}, s.group.userData.u6) : null })));
  const ID = await p.evaluate(() => window.BR3D_U3_DATA.stationIdentity);
  ok('S1 every route station dressed', info.every(s => s.u6), info.filter(s => !s.u6).map(s => s.id));
  const codes = info.map(s => s.u6 && s.u6.code);
  ok('S2 IR codes match the data, unique on the route', info.every(s => !ID.codes[s.id] || ID.codes[s.id] === s.u6.code) && new Set(codes).size === codes.length, codes.join(' '));
  ok('S3 building class follows the network class (T/J/S), route ends are termini', info[0].u6.cls === 'T' && info[info.length - 1].u6.cls === 'T' && info.every(s => s.u6.cls === (s.term || s.ncat === 'T' ? 'T' : s.ncat === 'J' ? 'J' : 'S')), info.map(s => s.u6.cls).join(''));
  const lmIds = info.filter(s => ID.landmarks[s.id]);
  ok('S4 landmark stations carry landmarks', lmIds.length > 0 && lmIds.every(s => s.u6.landmarks.length > 0), lmIds.map(s => s.id + ':' + s.u6.landmarks.join('+')));
  const hud = await p.evaluate(() => document.getElementById('nextStName') ? document.getElementById('nextStName').textContent : '');
  ok('S5 HUD next station shows the IR code', /TATA/.test(hud), hud);
  const pick = ['tatanagar', 'gaya', 'patna', 'adityapur', 'katihar'].filter(id => info.some(s => s.id === id));
  for (const id of pick) {
    const x = info.find(s => s.id === id);
    await p.evaluate((s) => { __dbg.speed = 0; __dbg.sPos = s - 260; __dbg.camMode = 1; }, x.s);
    for (let i = 0; i < 24; i++) await T(3);
    await T(2, true); await p.screenshot({ path: `${OUT}/${id}-cab.jpg`, type: 'jpeg', quality: 72 });
    const views = { street: { x: x.u6.fcX - 6, dx: -48, h: 13, dz: 22, ty: 7 }, aerial: { dx: 70, h: 75, dz: -110, ty: 2 } };
    for (const [n, v] of Object.entries(views)) {
      await p.evaluate(([id, v]) => { window.__u6View = Object.assign({ id }, v); }, [id, v]);
      await T(2, true); await p.screenshot({ path: `${OUT}/${id}-${n}.jpg`, type: 'jpeg', quality: 72 });
    }
    await p.evaluate(() => { window.__u6View = null; });
  }
  ok('S6 every station dressed without errors (no [u6] warnings)', warns.length === 0, warns);
  ok('Z no page errors', errs.length === 0, errs);
  fs.writeFileSync(`${OUT}/stations-look.json`, JSON.stringify(R, null, 1));
  const np = R.filter(r => r.pass).length; console.log(`look ${np}/${R.length}`);
  await b.close(); process.exit(np === R.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
