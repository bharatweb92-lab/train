// 4.8.1 platforms follow curved track. node tests/u6/curve-platforms.js [outDir] [--nocurve]
//   K1 every station group went through the curve bend · K2 curved stations exist on the route (the test is meaningful)
//   K3 no track centre lies under a platform · K4 every platform face is 1.50–1.75 m from its track centre
//      (train half-width 1.45 m, design edge 1.62 m) along the whole platform · K5 no [u6] warnings · Z no page errors
//   shots: the most curved stations from the cab and from the air
//   --nocurve boots with the bend disabled (the 4.8.0 behaviour) and only reports the measurements
const { launch, openGame } = require('../u3/_harness.js');
const fs = require('fs');
const NOC = process.argv.includes('--nocurve');
const OUT = process.argv.slice(2).find(a => !a.startsWith('--')) || '/tmp/u6/curve'; fs.mkdirSync(OUT, { recursive: true });
const R = []; const ok = (id, c, info) => { R.push({ id, pass: !!c, info }); fs.writeSync(1, `${c ? 'PASS' : 'FAIL'} ${id} ${info ? JSON.stringify(info).slice(0, 400) : ''}\n`); };
(async () => {
  const b = await launch();
  const warns = [];
  const ctx = await b.newContext({ viewport: { width: 785, height: 393 }, hasTouch: true });
  if (NOC) await ctx.addInitScript(() => { window.BR3D_NOCURVE = true; });
  ctx.on('console', m => { if (/\[u6\]/.test(m.text())) warns.push(m.text().slice(0, 200)); });
  const { p, errs } = await openGame(b, { W: 785, H: 393, touch: true, context: ctx });
  const T = (n, r) => p.evaluate(([n, r]) => __dbg.tick(1000 / 30, n, r), [n, !!r]);
  await T(10);
  const nSt = await p.evaluate(() => __dbg.stations.length);
  const stats = await p.evaluate(() => __dbg.curve.stats());
  const t0 = Date.now();
  const clr = await p.evaluate(() => __dbg.curve.clear());
  const ms = Date.now() - t0;
  fs.writeFileSync(`${OUT}/curve-${NOC ? 'before' : 'after'}.json`, JSON.stringify({ stats, clr }, null, 1));
  const curved = stats.filter(s => s.dev >= 0.05).sort((a, b) => b.dev - a.dev);
  const bad = clr.filter(c => c.inside > 0 || (c.worst != null && (c.worst < 1.5 || c.worst > 1.75)));
  const table = clr.map(c => `${c.id}:${c.dev}m→${c.inside ? 'IN' + c.inside : c.worst}`);
  if (NOC) {
    console.log(`BEFORE (no bend): ${bad.length}/${clr.length} stations clip or gap; probe ${ms} ms`);
    console.log(table.join('  '));
  } else {
    ok('K1 every station bent onto the curve', stats.length >= nSt, { stats: stats.length, nSt });
    ok('K2 the route has curved stations', curved.length > 0, curved.slice(0, 6).map(s => `${s.id}:${s.dev}m`));
    ok('K3 no track centre under a platform', clr.every(c => c.inside === 0), clr.filter(c => c.inside).map(c => c.id + ':' + c.inside));
    ok('K4 platform faces 1.50–1.75 m from every track along the whole length', bad.length === 0 && clr.every(c => c.n > 0), bad.length ? bad : `${clr.length} stations, ${clr.reduce((a, c) => a + c.n, 0)} samples, worst ${Math.min(...clr.map(c => c.worst))} m, probe ${ms} ms`);
  }
  console.log(table.join('  '));
  // pictures of the most curved stations
  const info = await p.evaluate(() => __dbg.stations.map(s => ({ id: s.id, s: s.s })));
  const top = (curved.length ? curved : stats).slice(0, 2).map(c => info.find(i => i.id === c.id)).filter(Boolean);
  for (const x of top) {
    for (const [tag, ds] of [['cab', -150], ['cab2', 120]]) {
      await p.evaluate(([s, ds]) => { __dbg.speed = 0; __dbg.sPos = s + ds; __dbg.camMode = 1; }, [x.s, ds]);
      for (let i = 0; i < 16; i++) await T(3);
      await T(2, true); await p.screenshot({ path: `${OUT}/${x.id}-${tag}${NOC ? '-before' : ''}.jpg`, type: 'jpeg', quality: 72 });
    }
    await p.evaluate((id) => { window.__u6View = { id, dx: 30, h: 120, dz: -60, ty: 0 }; }, x.id);
    await T(2, true); await p.screenshot({ path: `${OUT}/${x.id}-aerial${NOC ? '-before' : ''}.jpg`, type: 'jpeg', quality: 72 });
    await p.evaluate(() => { window.__u6View = null; });
  }
  if (!NOC) {
    ok('K5 no [u6] warnings (bend + dressing)', warns.length === 0, warns);
    ok('Z no page errors', errs.length === 0, errs);
  }
  fs.writeFileSync(`${OUT}/curve-platforms${NOC ? '-before' : ''}.json`, JSON.stringify(R, null, 1));
  const np = R.filter(r => r.pass).length; console.log(`curve ${np}/${R.length}`);
  await b.close(); process.exit(np === R.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
