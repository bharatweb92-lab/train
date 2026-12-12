// UPDATE-02 Phase G — AI working timetable + station chart acceptance test.
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/timetable.js [baseUrl] [minutes=360] [jsonOut=docs/u2/timetable.json]
//   G0 data/ai-services.json valid; the validator rejects corrupted data (negative cases)
//   G1 stop patterns: every served stop is in the service's stop pattern, no planned stop is run through,
//      goods trains make no intermediate stops, Rajdhani / Vande only at major (or listed) stations, Passenger / MEMU at all
//   G2 dwell: no departure before the scheduled time; every dwell >= the class minimum; median dwell per class reported
//   G3 terminal turnarounds happen in place at the platform (no buffer-stub reversal), each >= the minimum turnaround
//   G4 punctuality + live expected times: >= 90 % of arrivals within 5 min; ETA made 5-15 min ahead within 3 min (median)
//   G5 precedence: slower trains are looped for faster ones (>= 1 overtake), no hold ends by timeout more often than not
//   G6 station board consistency (sampled every 5 min at every station): every AI on a yard track at the station is listed
//      with that platform; track list matches the yard; rows ordered; the player's train is on its timetabled stations
//   G7 station chart UI: Cab Tools button, Shift+N, NTES link; renders the board; station ◀ ▶ and tabs; screenshots
//   G8 another route with a small terminus (Gaya -> Naugachia): timetables build, turnaround capped, no deadlock / errors
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const MIN = +(process.argv[3] || 360);
const OUT = process.argv[4] || path.join(__dirname, '../../docs/u2/timetable.json');
const SHOTS = path.join(__dirname, '../../docs/u2/chart');
let fails = 0; const lines = [];
const check = (name, ok, detail) => { const l = (ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''); lines.push(l); console.log(l); if (!ok) fails++; };
const info = (s) => { lines.push('INFO ' + s); console.log('INFO ' + s); };
const ROOT = path.join(__dirname, '../..');
const J = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

async function boot(b, route, vw = 844, vh = 390) {
  const p = await b.newPage({ viewport: { width: vw, height: vh } });
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`, { timeout: 120000 }).catch(() => {});
  await p.evaluate(() => localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: 'wap4', difficulty: 'casual', aiDensity: 'medium', gfx: 'low' })));
  await p.goto(`${BASE}/index.html?t=${Date.now()}#${route}`, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
  await p.evaluate(() => document.getElementById('btnFreeDrive').click());
  await p.waitForTimeout(2500);
  return { p, errs };
}

// simulation session: records every completed timetable row, ETA predictions and board consistency
async function simulate(p, minutes) {
  return p.evaluate((minutes) => {
    const D = __dbg; D.hold(true);
    const done = new Map(), seen = new Set(), preds = new Map(), etaErr = [], boardBad = [], stillU = new Map();
    let boards = 0, worstU = 0, worstUwho = null, playerSeen = 0;
    const stopsOf = {}; D.aiTimetable().forEach(a => { stopsOf[a.label] = a.stops; });
    const harvest = () => D.aiTimetable().forEach(a => (a.rows || []).forEach(r => {
      const k = a.label + '|' + a.trip + '|' + r.idx + '|' + r.kind;
      if (r.kind !== 'pass' && r.aArr === undefined && r.exp && r.exp.arr != null) {
        // ETA prediction for a row not yet reached
        const arr = preds.get(k) || []; arr.push([D.aiClock(), r.exp.arr]); preds.set(k, arr);
      }
      if (r.aArr !== undefined && preds.has(k)) {
        const P = preds.get(k).filter(x => r.aArr - x[0] >= 300 && r.aArr - x[0] <= 900);
        if (P.length) etaErr.push(Math.abs(P[0][1] - r.aArr));
        preds.delete(k);
      }
      if (!seen.has(k) && (r.aDep !== undefined || r.aPass !== undefined || r.turned !== undefined || r.skipped)) {
        seen.add(k); (done.get(a.label) || done.set(a.label, []).get(a.label)).push(Object.assign({ trip: a.trip, cls: a.cls, svc: a.cls }, r));
      }
    }));
    for (let sec = 0; sec < minutes * 60; sec++) {
      D.stepAi(10, 0.1);
      D.aiTraffic().trains.forEach(t => { const n = t.v < 0.5 && !t.dw ? (stillU.get(t.label) || 0) + 1 : 0; stillU.set(t.label, n); if (n > worstU) { worstU = n; worstUwho = t.label + ' @ ' + (t.yard || Math.round(t.s)); } });
      if (sec % 20 === 0) harvest();
      if (sec % 300 === 150) {
        const Y = D.yards(), A = D.aiState();
        Y.forEach((y, i) => {
          const B = D.stationBoard(i); if (!B) return; boards++;
          A.forEach(a => {
            if (!a.yard || a.yard.split('#')[0] !== y.id) return;
            const no = +a.yard.split('#')[1];
            const row = B.rows.find(r => r.label === a.label);
            if (!row || row.plat !== no) boardBad.push(`${sec}s ${y.id}: ${a.label} on #${no} -> ${row ? 'PF ' + row.plat : 'missing'}`);
          });
          B.tracks.forEach(t => { const o = y.occ[t.no]; if (!!o !== !!t.occ) boardBad.push(`${sec}s ${y.id} track ${t.no} occ mismatch`); });
          for (let k = 1; k < B.rows.length; k++) { const a = B.rows[k - 1], b = B.rows[k]; if (a.done === b.done && a.sortT != null && b.sortT != null && b.sortT + 1e-6 < a.sortT) boardBad.push(`${sec}s ${y.id} rows out of order`); }
          if (B.rows.some(r => r.who === 'player')) playerSeen++;
        });
      }
    }
    harvest();
    return { done: Array.from(done.entries()), stopsOf, etaErr, boardBad: boardBad.slice(0, 12), boardBadN: boardBad.length, boards, playerSeen, worstU, worstUwho,
      stats: D.aiTtStats(), tt: D.aiTimetable().map(a => ({ label: a.label, no: a.no, cls: a.cls, trip: a.trip, stops: a.stops })),
      cls: D.stations.map(s => s.id) };
  }, minutes);
}

(async () => {
  const svc = J('data/ai-services.json'), rs = J('data/rolling-stock.json'), net = J('data/game-network.json');
  // ---- G0 data ----
  {
    const { validateServices } = require('../../core/u2/service-validate.js');
    const opts = { aiLabels: Object.keys(rs.ai), stationIds: net.nodes.map(r => r[0]) };
    const probs = validateServices(svc, opts);
    const neg = [];
    const bad = (f) => { const d = JSON.parse(JSON.stringify(svc)); f(d); return validateServices(d, opts).length > 0; };
    neg.push(['unknown class', bad(d => { d.services[0].cls = 'nope'; })]);
    neg.push(['minDwell > dwell', bad(d => { d.classes.passenger.minDwell.halt = 999; })]);
    neg.push(['bad stop rule', bad(d => { d.classes.memu.stop.rule = 'sometimes'; })]);
    neg.push(['unknown station in also', bad(d => { d.services[2].also = ['atlantis']; })]);
    neg.push(['duplicate service', bad(d => { d.services.push(Object.assign({}, d.services[0])); })]);
    neg.push(['AI service without entry', bad(d => { d.services.pop(); })]);
    neg.push(['bad train number', bad(d => { d.services[0].no = '12a'; })]);
    const src = fs.readFileSync(path.join(ROOT, 'core/u2/data.js'), 'utf8');
    const bundled = JSON.parse(src.match(/window\.BR3D_U2_DATA\s*=\s*(\{[\s\S]*\});?\s*$/)[1]).aiServices;
    check('G0 ai-services data valid, validator rejects corrupted data, bundled in core/u2/data.js',
      probs.length === 0 && neg.every(x => x[1]) && JSON.stringify(bundled) === JSON.stringify(svc), { problems: probs, negatives: neg });
  }
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  // ---- main session ----
  const S = await boot(b, 'from=tatanagar&to=katihar');
  const stCat = await S.p.evaluate(() => __dbg.stations.map(s => s.id));
  const catOf = Object.fromEntries(net.nodes.map(r => [r[0], r[5]]));
  const t0 = Date.now();
  const R = await simulate(S.p, MIN);
  info(`simulated ${MIN} min in ${Math.round((Date.now() - t0) / 1000)} s`);
  const done = new Map(R.done);
  const lab2svc = Object.fromEntries(svc.services.map(s => [s.label, s]));
  // G1
  {
    const bad = [];
    const served = {};
    done.forEach((rows, L) => {
      const s = lab2svc[L], c = svc.classes[s.cls], stops = new Set(R.stopsOf[L]);
      rows.forEach(r => {
        if (r.skipped) bad.push(`${L}: ran through planned stop ${r.id}`);
        if (r.kind === 'stop' && r.aArr !== undefined) {
          (served[L] = served[L] || []).push(r.id);
          if (!stops.has(r.id)) bad.push(`${L}: stopped at ${r.id} (not in its pattern)`);
          const cat = catOf[r.id], also = (s.also || []).indexOf(r.id) >= 0;
          if (c.stop.rule === 'none') bad.push(`${L}: goods train stopped at ${r.id}`);
          if (c.stop.rule === 'major' && cat !== 'T' && !also) bad.push(`${L}: ${s.cls} stopped at non-major ${r.id}`);
        }
        if (r.kind === 'pass' && (c.stop.rule === 'all')) bad.push(`${L}: all-stations train ran through ${r.id}`);
      });
    });
    const freightStops = Array.from(done.entries()).filter(([L]) => lab2svc[L].cls === 'freight').reduce((n, [, rows]) => n + rows.filter(r => r.kind === 'stop').length, 0);
    check('G1 stop patterns honoured (no off-pattern stop, no run-through of a planned stop, goods no intermediate stops)', bad.length === 0 && R.stats.skipped === 0 && freightStops === 0,
      bad.length ? bad.slice(0, 6).join(' | ') : Object.fromEntries(Object.entries(served).map(([L, a]) => [lab2svc[L].no + ' ' + lab2svc[L].cls, a.length + ' stops'])));
  }
  // G2
  const dwellTable = {};
  {
    const bad = [];
    done.forEach((rows, L) => {
      const s = lab2svc[L], c = svc.classes[s.cls];
      rows.forEach(r => {
        if (r.aDep !== undefined && r.dep != null && r.aDep < r.dep - 1) bad.push(`${L} left ${r.id} ${Math.round(r.dep - r.aDep)} s early`);
        if (r.kind === 'stop' && r.aArr !== undefined && r.aDep !== undefined) {
          const dw = r.aDep - r.aArr;
          if (dw < r.minD - 1) bad.push(`${L} dwell ${Math.round(dw)} s < min ${r.minD} at ${r.id}`);
          const k = s.cls + ' @ ' + r.cls; (dwellTable[k] = dwellTable[k] || { plan: c.dwell[r.cls], min: c.minDwell[r.cls], d: [] }).d.push(dw);
        }
      });
    });
    Object.values(dwellTable).forEach(v => { v.d.sort((a, b) => a - b); v.n = v.d.length; v.median = Math.round(v.d[Math.floor(v.n / 2)]); v.lo = Math.round(v.d[0]); v.hi = Math.round(v.d[v.n - 1]); delete v.d; });
    check('G2 no early departure, every dwell >= class minimum', bad.length === 0 && R.stats.early === 0, bad.length ? bad.slice(0, 6).join(' | ') : `${Object.values(dwellTable).reduce((n, v) => n + v.n, 0)} timed stops`);
    info('dwell (s) by class @ station class: ' + Object.entries(dwellTable).map(([k, v]) => `${k} plan ${v.plan} median ${v.median} [${v.lo}-${v.hi}] n${v.n}`).join('; '));
  }
  // G3
  {
    const turns = []; const bad = [];
    // the new trip's origin row carries the terminal arrival (arr) and the actual departure (aDep)
    done.forEach((rows, L) => rows.forEach(r => {
      if (r.kind === 'orig' && r.arr != null && r.aDep !== undefined) {
        const c = svc.classes[lab2svc[L].cls], min = Math.min(c.minTurnSec, c.turnSmallSec);
        const tSec = r.aDep - r.arr; turns.push([L, r.id, Math.round(tSec)]);
        if (tSec < min - 1) bad.push(`${L} turned in ${Math.round(tSec)} s < ${min}`);
      }
    }));
    check('G3 terminal turnarounds in place at the platform (no buffer-stub reversal), each >= minimum', R.stats.turnarounds >= 4 && R.stats.stubReversals === 0 && turns.length >= 3 && bad.length === 0,
      bad.length ? bad.join(' | ') : `${R.stats.turnarounds} turnarounds, stub reversals ${R.stats.stubReversals}; measured ${turns.map(t => t[1] + ' ' + Math.round(t[2] / 60) + ' min').join(', ')}`);
  }
  // G4
  let punct = null;
  {
    const delays = [];
    done.forEach((rows, L) => rows.forEach(r => { if (r.aArr !== undefined && r.arr != null && r.kind !== 'orig') delays.push((r.aArr - r.arr) / 60); }));
    delays.sort((a, b) => a - b);
    const w5 = delays.filter(x => x <= 5).length / Math.max(1, delays.length);
    const e = R.etaErr.slice().sort((a, b) => a - b), med = e.length ? e[Math.floor(e.length / 2)] / 60 : 99, p90 = e.length ? e[Math.floor(e.length * 0.9)] / 60 : 99;
    punct = { arrivals: delays.length, within5: Math.round(w5 * 100), meanMin: +(delays.reduce((s, x) => s + x, 0) / Math.max(1, delays.length)).toFixed(2), maxMin: +(delays[delays.length - 1] || 0).toFixed(1), etaSamples: e.length, etaMedianMin: +med.toFixed(2), etaP90Min: +p90.toFixed(2) };
    check('G4 punctuality >= 90 % within 5 min; live ETA (made 5-15 min ahead) median error < 3 min', delays.length >= 40 && w5 >= 0.9 && e.length >= 20 && med < 3, punct);
  }
  // G5
  {
    const P = R.stats.precedence;
    check('G5 precedence: slower trains looped for faster ones (>= 1 overtake hold), timeouts <= holds / 2', P.holds >= 1 && P.timeouts <= P.holds / 2, P);
  }
  // G6
  check('G6 station board consistent with the yards (platforms, tracks, order) at every station every 5 min', R.boardBadN === 0 && R.boards > 300 && R.playerSeen > 0,
    R.boardBadN ? R.boardBad.join(' | ') : `${R.boards} boards checked, player row on ${R.playerSeen}`);
  info(`unplanned standstill worst ${R.worstU} s (${R.worstUwho})`);
  // ---- G7 UI ----
  let ui = {};
  {
    const p = S.p;
    fs.mkdirSync(SHOTS, { recursive: true });
    // Cab Tools button
    ui.toolsBtn = await p.evaluate(() => { const b = document.getElementById('btnChart'); if (!b) return false; b.click(); return window.BR3D_CHART.isOpen(); });
    await p.evaluate(() => window.BR3D_CHART.close());
    // Shift+N
    await p.keyboard.down('Shift'); await p.keyboard.press('KeyN'); await p.keyboard.up('Shift'); await p.waitForTimeout(300);
    ui.shiftN = await p.evaluate(() => window.BR3D_CHART.isOpen());
    const gi = stCat.indexOf('gaya');
    ui.render = await p.evaluate((gi) => {
      window.BR3D_CHART.open(gi);
      const B = __dbg.stationBoard(gi), dom = document.querySelectorAll('#chartModal .sc-r');
      const names = Array.from(dom).map(tr => tr.querySelector('.sc-tr b').textContent);
      return { domRows: dom.length, boardRows: B.rows.length, same: names.join() === B.rows.map(r => r.no).join(), title: document.querySelector('#chartModal .sc-st b').textContent };
    }, gi);
    await p.waitForTimeout(1200);
    await p.screenshot({ path: path.join(SHOTS, 'chart-gaya-844x390.jpg'), quality: 80 });
    ui.next = await p.evaluate(() => { document.getElementById('scNext').click(); return document.querySelector('#chartModal .sc-st b').textContent; });
    ui.prev = await p.evaluate(() => { document.getElementById('scPrev').click(); return document.querySelector('#chartModal .sc-st b').textContent; });
    ui.tracks = await p.evaluate(() => { document.querySelector('#chartModal .sc-tab[data-t=tracks]').click(); return document.querySelectorAll('#chartModal .sc-trk').length; });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(SHOTS, 'chart-gaya-tracks-844x390.jpg'), quality: 80 });
    await p.evaluate(() => document.querySelector('#chartModal .sc-tab[data-t=trains]').click());
    await p.keyboard.down('Shift'); await p.keyboard.press('KeyN'); await p.keyboard.up('Shift'); await p.waitForTimeout(300);
    ui.toggleClosed = await p.evaluate(() => !window.BR3D_CHART.isOpen());
    ui.ntesLink = await p.evaluate(() => { document.getElementById('btnNtes').click(); const l = document.getElementById('btnNtesChart'); l.click(); const r = window.BR3D_CHART.isOpen() && document.getElementById('ntesModal').classList.contains('hidden'); window.BR3D_CHART.close(); return r; });
    ui.errors = S.errs.slice();
    check('G7 station chart UI: Cab Tools button, Shift+N toggle, NTES link, board rendered 1:1, station ◀ ▶, tracks tab, no page errors',
      ui.toolsBtn && ui.shiftN && ui.toggleClosed && ui.ntesLink && ui.render.same && ui.render.domRows > 0 && ui.render.title.indexOf('Gaya') >= 0 && ui.next !== ui.render.title && ui.prev === ui.render.title && ui.tracks >= 8 && S.errs.length === 0, ui);
    await p.close();
    // desktop size shot, a busy station
    const S2 = await boot(b, 'from=tatanagar&to=katihar', 1280, 720);
    await S2.p.evaluate(() => { __dbg.hold(true); __dbg.stepAi(15000, 0.1); const i = __dbg.stations.findIndex(s => s.id === 'patna'); window.BR3D_CHART.open(i); });
    await S2.p.waitForTimeout(1200);
    await S2.p.screenshot({ path: path.join(SHOTS, 'chart-patna-1280x720.jpg'), quality: 80 });
    if (S2.errs.length) check('G7b desktop chart no page errors', false, S2.errs);
    await S2.p.close();
  }
  // ---- G8 another route, small terminus ----
  {
    const S3 = await boot(b, 'from=gaya&to=naugachia');
    const R3 = await S3.p.evaluate(() => {
      const D = __dbg; D.hold(true);
      const Y = D.yards(), end = Y[Y.length - 1];
      const tt0 = D.aiTimetable();
      let worstU = 0; const still = new Map();
      for (let sec = 0; sec < 120 * 60; sec++) {
        D.stepAi(10, 0.1);
        D.aiTraffic().trains.forEach(t => { const n = t.v < 0.5 && !t.dw ? (still.get(t.label) || 0) + 1 : 0; still.set(t.label, n); if (n > worstU) worstU = n; });
      }
      const termRows = D.aiTimetable().flatMap(a => [].concat(a.rows || [], a.next || [])).filter(r => r.kind === 'term' && r.id === end.id);
      return { end: end.id, endTracks: end.n, built: tt0.filter(a => a.rows && a.rows.length).length, endsInStops: tt0.every(a => a.stops.indexOf(end.id) >= 0 && a.stops.indexOf(Y[0].id) >= 0),
        termDwell: termRows.map(r => r.dwell), worstU, stats: D.aiTtStats(), traffic: D.aiTraffic().recoveries };
    });
    const cap = Math.max(...Object.values(svc.classes).map(c => Math.min(c.turnSec, c.turnSmallSec)));
    check(`G8 second route (Gaya → Naugachia, ${R3.endTracks}-track terminus): timetables built, turnaround capped, no deadlock / errors`,
      R3.built === 8 && R3.endsInStops && R3.termDwell.length > 0 && R3.termDwell.every(d => d <= cap) && R3.worstU < 900 && R3.stats.stubReversals === 0 && R3.traffic === 0 && S3.errs.length === 0,
      Object.assign({}, R3, { cap, errors: S3.errs }));
    await S3.p.close();
  }
  fs.writeFileSync(OUT, JSON.stringify({ base: BASE, date: new Date().toISOString(), minutes: MIN, dwellTable, punctuality: punct, stats: R.stats, worstUnplanned: [R.worstU, R.worstUwho], services: R.tt, ui, lines, fails }, null, 1));
  console.log(fails ? `${fails} FAILED` : 'ALL TIMETABLE / STATION CHART CHECKS PASS');
  await b.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
