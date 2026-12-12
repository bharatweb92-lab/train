// UPDATE-03 I13 tests: extended Cab Tools + optional journey events.
//   node tests/u3/cab-events.js unit
//   NODE_PATH=/tmp/pw/node_modules node tests/u3/cab-events.js browser [base] [jsonOut]
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const MODE = process.argv[2] || 'unit';
const CD = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cab-controls.json'), 'utf8'));
const ED = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/journey-events.json'), 'utf8'));
const RS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/rolling-stock.json'), 'utf8'));
const { CabControls } = require(path.join(ROOT, 'gameplay/CabControls.js'));
const { JourneyEventManager } = require(path.join(ROOT, 'gameplay/JourneyEventManager.js'));

function reporter(name) {
  const R = { suite: name, date: new Date().toISOString(), checks: [], info: {} }; let f = 0;
  return { R, check: (id, ok, d) => { R.checks.push({ id, ok: !!ok, detail: d }); if (!ok) f++; console.log((ok ? 'PASS ' : 'FAIL ') + id + (d !== undefined ? ' — ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); },
    info: (k, v) => { R.info[k] = v; console.log('INFO ' + k + ' ' + JSON.stringify(v)); }, get fails() { return f; } };
}
const BY = {}; ['locos', 'units', 'coaches', 'wagons'].forEach(k => RS[k].forEach(d => { BY[d.id] = d; }));
const veh = (t) => { const P = RS.predefined[t]; const L = []; if (P.loco) L.push(P.loco[0]); P.cars.forEach(c => L.push(c[0])); if (P.rearLoco) L.push(P.rearLoco[0]); return L.map(id => Object.assign({ stockId: id }, BY[id])); };
const isFreight = (t) => veh(t).some(v => v.kind === 'wagon');

function unit() {
  const T = reporter('cab-events-unit'); const { check, info } = T;
  // U1 capabilities → visible controls per train
  const vis = {}; let capOk = true;
  Object.keys(RS.predefined).forEach(t => {
    const c = new CabControls(CD); c.setTrain(veh(t), isFreight(t));
    vis[t] = c.visibleControls().map(x => x.id).join(',');
    const ids = c.visibleControls().map(x => x.id);
    if (isFreight(t) && ids.some(i => ['paxLights', 'fan', 'comfort', 'announcements'].includes(i))) capOk = false;
    if (t === 'steam' && ids.some(i => ['wipers', 'dashLight', 'speedAssist'].includes(i))) capOk = false;
    if (t === 'rajdhani' && ids.includes('fan')) capOk = false;          // all-AC rake: no fans
    if (t === 'emu' && (ids.includes('comfort') || !ids.includes('fan'))) capOk = false;   // MEMU: fans, no AC
    if (t === 'wap4' && !(ids.includes('fan') && ids.includes('comfort'))) capOk = false;   // mixed rake: both
  });
  check('U1 only supported controls are shown (freight: no passenger controls; steam: no wipers / DMI aids; AC vs fan rakes)', capOk, vis);
  // U2 every control cycles all options; invalid values rejected; snapshot/load round-trip
  const c = new CabControls(CD); c.setTrain(veh('wap4'), false);
  let cyc = true; CD.controls.forEach(k => { const seen = new Set(); for (let i = 0; i < k.opts.length; i++) seen.add(JSON.stringify(c.cycle(k.id))); if (seen.size !== k.opts.length) cyc = false; });
  const bad = !c.set('extLights', 'blinding') && !c.set('fan', 7) && !c.set('nope', 1);
  const c2 = new CabControls(CD); c2.load(Object.assign(c.snapshot(), { fan: 9, radio: 'x' }));
  check('U2 controls cycle every option, reject invalid values, persist (invalid saved values ignored)', cyc && bad && c2.state.fan === CD.defaults.fan && c2.state.radio === CD.defaults.radio && c2.state.extLights === c.state.extLights, c.snapshot());
  // U3 climate model + hotel load
  const cm = new CabControls(CD); cm.setTrain(veh('wap4'), false);
  const res = {};
  for (const [lbl, comfort, fan] of [['eco/off', 'eco', 0], ['normal/medium', 'normal', 2], ['cool/high', 'cool', 3]]) { cm.set('comfort', comfort); cm.set('fan', fan); res[lbl] = { summer: cm.climate('Indian Summer', 14, false).bonus, winter: cm.climate('Dense Winter Fog', 7, false).bonus, kwhPerMin: +(cm.hotelKwhPerSec() * 60).toFixed(2) }; }
  cm.set('paxLights', 'off'); const dark = cm.climate('Moonlight Express', 23, true).bonus; cm.set('paxLights', 'auto'); const lit = cm.climate('Moonlight Express', 23, true).bonus;
  info('U3 climate', { res, darkLights: dark, lit });
  check('U3 climate: summer → cooling helps (cool/high > eco/off), winter → fans off is better, dark coaches cost satisfaction, cooler AC uses more energy',
    res['cool/high'].summer > res['eco/off'].summer && res['eco/off'].winter > res['cool/high'].winter && dark < lit && res['cool/high'].kwhPerMin > res['eco/off'].kwhPerMin, res);
  // U4 speed assist hysteresis + wiper rates + headlight intensity
  const s = new CabControls(CD); s.setTrain(veh('wap4'), false);
  const off = s.speedAssist(90, 75, false); s.set('speedAssist', true);
  const a1 = s.speedAssist(76, 75, false), a2 = s.speedAssist(78, 75, false), a3 = s.speedAssist(76, 75, true), a4 = s.speedAssist(74.5, 75, true);
  s.set('wipers', 'auto'); const wa = [0, 0.3, 0.8].map(r => s.wiperRate(r)); s.set('wipers', 'off'); const woff = s.wiperRate(0.9); s.set('wipers', 'fast'); const wf = s.wiperRate(0);
  const hi = ['off', 'dim', 'bright'].map(v => { s.set('extLights', v); return s.headlightIntensity(); });
  check('U4 speed assist cuts 2 km/h over PSR and holds the cut until back under it; wipers Auto/Off/Fast; headlights 0/1.1/2.2',
    !off.cut && !a1.cut && a2.cut && a3.cut && !a4.cut && wa.join() === '0,2.6,5.2' && woff === 0 && wf === 5.2 && hi.join() === '0,1.1,2.2', { a1, a2, a3, a4, wa, hi });

  // ---------------------------------------------------------------- JourneyEventManager
  const mkCtx = (o) => Object.assign({ running: true, suppressed: false, difficulty: 'standard', simTime: 0, kmh: 60, comfort: 100, satisfaction: 80, occupancy: 0.5, pax: true,
    caps: { dmi: true, pax: true }, rain: 0, fogFar: 5000, night: 0, ambient: 25, climateBonus: 3, cab: Object.assign({}, CD.defaults), bio: 'farm', regionName: 'Farmland', stationId: 'a', routeId: 'r', ai: [], hornAt: null, arrival: null }, o || {});
  const mkJ = (rewards) => { const paid = []; const j = new JourneyEventManager(ED, { hasReward: k => !!rewards[k], grantReward: (k, c, x) => { if (rewards[k]) return false; rewards[k] = { c, x }; paid.push(k); return true; } }); j.setDifficulty('standard'); return { j, paid }; };
  const run = (j, secs, ctxf, dt) => { const evs = []; dt = dt || 0.5; for (let t = 0; t < secs; t += dt) j.update(dt, ctxf(t)).forEach(e => evs.push(e)); return evs; };
  // E1 suppression + first delay
  { const { j } = mkJ({}); const e1 = run(j, 60, () => mkCtx({ rain: 0.8, suppressed: true })); const e2 = run(j, 20, () => mkCtx({ rain: 0.8 })); const e3 = run(j, 10, () => mkCtx({ rain: 0.8 }));
    check('E1 nothing triggers while suppressed (menus / pause / loading / stops) or before the first delay', e1.length === 0 && e2.length === 0 && e3.some(e => e.type === 'show' && e.ev.id === 'wx_rain'), { suppressed: e1.length, firstDelay: e2.length, after: e3.map(e => e.type + ':' + e.ev.id) }); }
  // E2 rain objective (hold ≤ 80 for 40 s) completes, reward paid once; one event at a time; cooldown per difficulty
  { const R = {}; const { j, paid } = mkJ(R); j.cooldown = 0;
    const ev = run(j, 60, () => mkCtx({ rain: 0.8, kmh: 70, satisfaction: 40, occupancy: 0.95 }));
    const shows = ev.filter(e => e.type === 'show').length, done = ev.find(e => e.type === 'complete');
    const cool = j.cooldown;
    const j2 = mkJ({}).j; j2.setDifficulty('casual'); j2.cooldown = 0; run(j2, 45, () => mkCtx({ rain: 0.8, kmh: 70 })); const casual = j2.cooldown;
    const j3 = mkJ({}).j; j3.setDifficulty('advanced'); j3.cooldown = 0; run(j3, 45, () => mkCtx({ rain: 0.8, kmh: 70 })); const adv = j3.cooldown;
    check('E2 weather event from real rain: objective completes, reward paid once, only one event at a time, cooldown per difficulty', done && paid.length === 1 && paid[0] === 'evt:wx_rain:farm' && shows === 1 && casual < cool && cool < adv,
      { paid, shows, cooldown: { casual: +casual.toFixed(1), standard: +cool.toFixed(1), advanced: +adv.toFixed(1) } }); }
  // E3 no farming: an earned reward is never offered again (same subject); a new subject (region) is
  { const R = { 'evt:wx_rain:farm': { c: 40 } }; const { j, paid } = mkJ(R); j.cooldown = 0;
    const a = run(j, 30, () => mkCtx({ rain: 0.8 })); j.lastAt = Object.create(null); j.cooldown = 0; j.seenRegions.mithila = true;
    const b = run(j, 5, () => mkCtx({ rain: 0.8, bio: 'mithila', regionName: 'Mithila' }));
    check('E3 unique rewards: an earned key is not offered again; a different region is', !a.some(e => e.type === 'show' && e.ev.id === 'wx_rain') && b.some(e => e.type === 'show' && e.ev.key === 'evt:wx_rain:mithila') && paid.length === 0, { first: a.map(e => e.ev.key), second: b.map(e => e.ev.key) }); }
  // E4 dismiss / expire: no penalty, no payment
  { const R = {}; const { j, paid } = mkJ(R); j.cooldown = 0; run(j, 1, () => mkCtx({ fogFar: 900 }));
    const act = j.active && j.active.id; const d = j.dismiss();
    const { j: k } = mkJ({}); k.cooldown = 0; run(k, 1, () => mkCtx({ fogFar: 900 })); const ex = run(k, 200, () => mkCtx({ fogFar: 900 }));
    check('E4 dismissing or ignoring an objective costs nothing (no payment, no penalty) and starts the cooldown', act === 'wx_fog' && d[0].type === 'dismiss' && paid.length === 0 && j.cooldown > 0 && ex.some(e => e.type === 'expire'), { act, dismissed: d.map(e => e.type), expired: ex.filter(e => e.type === 'expire').length }); }
  // E5 each objective type completes from real state
  { const results = {};
    const tryEv = (id, ctx0, ctxDone, secs) => { const { j, paid } = mkJ({}); j.cooldown = 0; ED.events.forEach(e => { if (e.id !== id) j.lastAt[e.id] = 0; }); j.t = 1;
      // block all other events by marking them as just shown
      j.update(0.1, mkCtx({ suppressed: true }));   // the journey starts in farmland
      run(j, 1, () => ctx0); const shown = j.active && j.active.id; run(j, secs || 100, (t) => ctxDone(t)); results[id] = { shown, paid: paid.slice() }; return shown === id && paid.length === 1; };
    const blockOthers = (id) => ({});
    const ok = [
      tryEv('wx_fog', mkCtx({ fogFar: 900 }), () => mkCtx({ fogFar: 900, cab: Object.assign({}, CD.defaults, { extLights: 'bright' }) }), 2),
      tryEv('wx_night', mkCtx({ night: 0.9 }), () => mkCtx({ night: 0.9, cab: Object.assign({}, CD.defaults, { dashLight: 1 }) }), 2),
      tryEv('wx_heat', mkCtx({ ambient: 38, climateBonus: -2 }), () => mkCtx({ ambient: 38, climateBonus: 3 }), 40),
      tryEv('pax_crowd', mkCtx({ occupancy: 0.95 }), () => mkCtx({ occupancy: 0.95, comfort: 98 }), 70),
      tryEv('pax_info', mkCtx({ cab: Object.assign({}, CD.defaults, { announcements: false }) }), () => mkCtx({ cab: Object.assign({}, CD.defaults, { announcements: true }) }), 2),
      tryEv('ai_sight', mkCtx({ ai: [{ id: 'Bokaro Coal Freight', label: 'Bokaro Coal Freight', dist: 1200, closing: true, line: 'down' }] }), (t) => mkCtx({ simTime: t, hornAt: t > 3 ? t : null, ai: [{ id: 'Bokaro Coal Freight', label: 'Bokaro Coal Freight', dist: Math.max(100, 1200 - t * 300), closing: true, line: 'down' }] }), 6),
      tryEv('explore', mkCtx({ bio: 'mithila', regionName: 'Mithila' }), (t) => mkCtx({ bio: 'mithila', arrival: t > 2 ? { idx: 3, bio: 'mithila' } : null }), 4)
    ];
    check('E5 every objective type completes from live state (fog→headlights, night→dashboard, heat→climate, crowd→comfort, PA, AI horn, region stop)', ok.every(Boolean), results); }
  // E6 serialize / restore mid-event: no duplicate offer or payment after resume
  { const R = {}; const { j, paid } = mkJ(R); j.cooldown = 0; run(j, 1, () => mkCtx({ rain: 0.8, kmh: 70 })); run(j, 10, () => mkCtx({ rain: 0.8, kmh: 70 }));
    const snap = JSON.parse(JSON.stringify(j.serialize()));
    const { j: k, paid: paid2 } = mkJ(R); k.restore(snap);
    const evs = run(k, 40, () => mkCtx({ rain: 0.8, kmh: 70 })); const again = run(k, 300, () => mkCtx({ rain: 0.8, kmh: 70 }));
    check('E6 resume mid-objective: same event continues (held time kept), paid once, never re-offered', k.history.length >= 1 && !evs.some(e => e.type === 'show') && paid2.length === 1 && !again.some(e => e.type === 'show' && e.ev.id === 'wx_rain') && paid.length === 0,
      { heldAtSave: +snap.active.held.toFixed(1), afterResume: evs.map(e => e.type).filter((x, i, a) => a.indexOf(x) === i), paid: paid2 }); }
  // E7 the starting region is not announced as "entering"
  { const { j } = mkJ({}); const evs = run(j, 200, () => mkCtx({ bio: 'farm' }));
    check('E7 no "Entering" event for the region the journey starts in', !evs.some(e => e.ev && e.ev.id === 'explore'), evs.map(e => e.ev.id)); }

  T.R.fails = T.fails;
  fs.writeFileSync(path.join(ROOT, 'docs/u3/cab-events-unit.json'), JSON.stringify(T.R, null, 1));
  console.log(T.fails ? `FAILURES ${T.fails}` : 'ALL CAB-EVENTS-UNIT CHECKS PASS');
  process.exit(T.fails ? 1 : 0);
}

async function browser() {
  const { launch, openGame, makeReporter } = require('./_harness.js');
  const BASE = process.argv[3] || 'http://localhost:8000/bharat-rail-3d';
  const OUT = process.argv[4] || path.join(ROOT, 'docs/u3/cab-events.json');
  const SH = path.join(ROOT, 'docs/u3/shots');
  const { check, info, done } = makeReporter('cab-events');
  const b = await launch();
  const toastLog = () => { window.__toasts = []; const t = document.getElementById('toast'); const d = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
    Object.defineProperty(t, 'textContent', { configurable: true, get() { return d.get.call(this); }, set(v) { window.__toasts.push(String(v)); d.set.call(this, v); } }); };
  try {
    // ---------------------------------------------------------------- night run, WAP-4 (mixed AC / non-AC rake)
    let g = await openGame(b, { save: { selTrain: 'wap4', difficulty: 'casual', theme: 3 } });
    await g.p.evaluate(toastLog);
    const s0 = await g.p.evaluate(() => { __dbg.tick(1000 / 15, 30, false); const i = __dbg.cabInfo(); return { sheet: i.sheet, ids: [...document.querySelectorAll('#moreDrawer [id]')].map(e => e.id) }; });
    const dupIds = s0.ids.filter((x, i, a) => a.indexOf(x) !== i);
    check('B1 Cab Tools grouped by category, WAP-4 shows all 12 systems, no duplicate controls / ids', s0.sheet.map(x => x.g).join() === 'lighting,climate,passenger,driving,comms' && s0.sheet.reduce((a, x) => a + x.c.length, 0) === 12 && dupIds.length === 0, s0.sheet.map(x => x.g + ':' + x.c.join('/')).join(' · '));
    // headlights via the real button (#btnLight lives in the Lighting group now)
    const hl = await g.p.evaluate(() => { const out = []; for (let k = 0; k < 3; k++) { document.getElementById('btnLight').click(); __dbg.tick(1000 / 15, 3, false); const i = __dbg.cabInfo(); out.push([__dbg.cab.state.extLights, i.headI, i.beam]); } return out; });
    const byV = Object.fromEntries(hl.map(x => [x[0], x]));
    check('B2 Headlights Off / Dim / Bright → spot-light 0 / 1.1 / 2.2, long beam only on Bright (night)', byV.off[1] === 0 && byV.dim[1] === 1.1 && byV.bright[1] === 2.2 && byV.bright[2] === true && byV.dim[2] === false && byV.off[2] === false, hl);
    // coach lights → window glow
    const pl = await g.p.evaluate(() => { const r = {}; ['auto', 'on', 'off'].forEach(v => { __dbg.cab.set('paxLights', v, 'test'); __dbg.tick(1000 / 15, 3, false); const i = __dbg.cabInfo(); r[v] = [+i.glow.toFixed(2), i.glowMat == null ? null : +i.glowMat.toFixed(2), i.comfortBonus]; }); __dbg.cab.set('paxLights', 'auto', 'test'); return r; });
    check('B3 Coach lights: Off → windows dark (glow 0) and a satisfaction penalty at night; On ≥ Auto', pl.off[0] === 0 && pl.off[1] === 0 && pl.on[0] >= pl.auto[0] && pl.on[0] > 0 && pl.off[2] < pl.auto[2], pl);
    // cab light + dashboard in the cab view
    const cv = await g.p.evaluate(() => {
      __dbg.camMode = 1; for (let k = 0; k < 4; k++) __dbg.tick(33, 3, true);
      const r = {}; __dbg.cab.set('cabLight', false, 'test'); __dbg.tick(33, 2, true); r.off = __dbg.cabInfo().shell;
      __dbg.cab.set('cabLight', true, 'test'); __dbg.tick(33, 2, true); r.on = __dbg.cabInfo().shell;
      r.dash = [0, 1, 2, 3].map(v => { __dbg.cab.set('dashLight', v, 'test'); __dbg.tick(33, 1, true); return __dbg.cabInfo().shell.dash; });
      return r;
    });
    info('B4 cab view', cv);
    check('B4 Cab light raises the cab interior emissive; Dashboard Off/Dim/Normal/Bright scales the DMI 0.08/0.45/0.75/1', cv.on.em > cv.off.em + 0.3 && cv.dash.map(x => +x.toFixed(2)).join() === '0.08,0.45,0.75,1', `emissive ${cv.off.em} → ${cv.on.em}, dash ${cv.dash.map(x => x.toFixed(2)).join('/')}`);
    await g.p.evaluate(() => __dbg.tick(1000 / 60, 2, true));
    await g.p.screenshot({ path: path.join(SH, 'i13-cab-night.jpg'), quality: 80, timeout: 120000 });
    // wipers
    const wp = await g.p.evaluate(() => { const r = {}; ['off', 'slow', 'fast', 'auto'].forEach(v => { __dbg.cab.set('wipers', v, 'test'); __dbg.tick(1000 / 15, 2, true); const i = __dbg.cabInfo(); r[v] = [i.wiperRate, i.wiperOn, getComputedStyle(document.getElementById('wiperBlade')).display]; }); return r; });
    check('B5 Wipers Off / Slow / Fast / Auto (dry night → parked): sweep rate 0 / 2.6 / 5.2 / 0, blade visible only when sweeping', wp.off[0] === 0 && wp.slow[0] === 2.6 && wp.fast[0] === 5.2 && wp.auto[0] === 0 && wp.fast[2] === 'block' && wp.off[2] === 'none', wp);
    // fans in a non-AC coach interior + AC mode climate / energy
    const fn = await g.p.evaluate(() => {
      __dbg.camMode = 8; __dbg.setSubView(8, 0); for (let k = 0; k < 6; k++) __dbg.tick(33, 3, true);
      const r = {}; [0, 3].forEach(v => { __dbg.cab.set('fan', v, 'test'); __dbg.tick(33, 1, true); const a = __dbg.cabInfo().intr.fanRot; __dbg.tick(33, 10, true); r[v] = +(__dbg.cabInfo().intr.fanRot - a).toFixed(2); });
      const lp = {}; ['on', 'off'].forEach(v => { __dbg.cab.set('paxLights', v, 'test'); __dbg.tick(33, 1, true); lp[v] = __dbg.cabInfo().intr.lightPanel; }); __dbg.cab.set('paxLights', 'auto', 'test');
      __dbg.camMode = 0; __dbg.tick(33, 2, false);
      const en = {}; ['eco', 'cool'].forEach(v => { __dbg.cab.set('comfort', v, 'test'); __dbg.tick(1000 / 15, 16, false); const e0 = __dbg.cabInfo().energy; __dbg.tick(1000 / 15, 150, false); en[v] = { kwh10s: +(__dbg.cabInfo().energy - e0).toFixed(3), acC: __dbg.cabInfo().climate.acC }; });
      return { fanRot: r, lightPanel: lp, energy: en, idx: __dbg.interiorInfo().idx, stock: __dbg.interiorInfo().stockId };
    });
    info('B6 fans / saloon lights / AC', fn);
    check('B6 Coach fans: Off stops the blades, High spins them (non-AC coach interior); coach lights Off dims the light panels', fn.fanRot[0] === 0 && fn.fanRot[3] > 1 && fn.lightPanel.off < fn.lightPanel.on, fn);
    check('B6b AC mode Cool → 21 °C set-point and more hotel energy than Eco (27 °C)', fn.energy.cool.acC === 21 && fn.energy.eco.acC === 27 && fn.energy.cool.kwh10s > fn.energy.eco.kwh10s, fn.energy);
    // info display pages
    const idp = await g.p.evaluate(() => { const r = {}; ['next', 'route', 'train', 'off'].forEach(v => { __dbg.cab.set('infoDisplay', v, 'test'); __dbg.tick(1000 / 15, 9, false); const e = document.getElementById('infoDisp'); r[v] = e && e.style.display !== 'none' ? e.textContent : null; }); return r; });
    check('B7 Info display pages Next stop / Route / Train / Off', /^NEXT  /.test(idp.next) && /^NEXT STOPS/.test(idp.route) && /PAX \d+\/1020/.test(idp.train) && /OUT /.test(idp.train) && idp.off === null, idp);
    // speed assist: over the PSR near a station → traction cut, speed does not rise
    const sa = await g.p.evaluate(() => {
      const r = {};
      for (const on of [false, true]) {
        __dbg.cab.set('speedAssist', on, 'test'); __dbg.setBrk(0); __dbg.setThr(0); __dbg.speed = 0; __dbg.tick(1000 / 15, 90, false);   // brakes fully released
        const si = __dbg.stopInfo(); __dbg.sPos = __dbg.sPos + (si.d - 245) * __dbg.trainDir;   // inside the station's 75 km/h PSR zone
        __dbg.speed = 22.2; __dbg.setThr(1); __dbg.tick(1000 / 15, 2, false);
        const v0 = Math.abs(__dbg.speed) * 3.6; let vmax = v0; for (let k = 0; k < 45; k++) { __dbg.tick(1000 / 15, 1, false); vmax = Math.max(vmax, Math.abs(__dbg.speed) * 3.6); }
        r[on ? 'on' : 'off'] = { v0: +v0.toFixed(1), vmax: +vmax.toFixed(1), cut: __dbg.cabInfo().cut, psr: __dbg.cabInfo().psr, pill: document.getElementById('psrPill').className };
        __dbg.setThr(0); __dbg.setBrk(1); __dbg.speed = 0; __dbg.tick(1000 / 15, 3, false);
      }
      return r;
    });
    check('B8 Speed assist: over the permitted speed → traction cut (speed no longer rises) + PSR warning; off → keeps accelerating', sa.on.cut && sa.on.psr === 75 && sa.on.vmax <= sa.on.v0 + 0.05 && sa.off.vmax > sa.off.v0 + 0.3 && /warn/.test(sa.on.pill), sa);
    // auto PA on / off: approach announcement
    const pa = await g.p.evaluate(() => {
      const r = {};
      for (const on of [true, false]) {
        __dbg.cab.set('announcements', on, 'test'); __dbg.setThr(0); __dbg.setBrk(0); __dbg.speed = 0;
        let si = __dbg.stopInfo();
        for (let k = 0; k < 60 && !(si && si.d > 400 && si.d < 5000); k++) { __dbg.sPos = __dbg.sPos + __dbg.trainDir * 150; __dbg.tick(1000 / 15, 2, false); si = __dbg.stopInfo(); }
        __dbg.sPos = __dbg.stS(si.st) - 260 * __dbg.trainDir; __dbg.tick(1000 / 15, 1, false); window.__toasts.length = 0;
        for (let k = 0; k < 40 && window.__toasts.filter(t => /PA: Now approaching/.test(t)).length === 0; k++) { __dbg.sPos = __dbg.sPos + 5 * __dbg.trainDir; __dbg.speed = 6; __dbg.tick(1000 / 15, 1, false); }
        for (let k = 0; k < 8; k++) { __dbg.speed = 6; __dbg.tick(1000 / 15, 1, false); }
        r[on ? 'on' : 'off'] = window.__toasts.filter(t => /PA: Now approaching/.test(t)).length;
        __dbg.sPos = __dbg.stS(si.st) + 800 * __dbg.trainDir; __dbg.speed = 0; __dbg.tick(1000 / 15, 2, false);
      }
      __dbg.cab.set('announcements', true, 'test');
      return r;
    });
    check('B9 Auto PA On announces the approach; Off stays silent', pa.on > 0 && pa.off === 0, pa);
    // control radio + AI sighting event with the horn (real AI trains)
    const rd = await g.p.evaluate(() => {
      const J = __dbg.jem; const ai0 = (__dbg.jemCtx.ai || []).slice().sort((a, b) => a.dist - b.dist);
      return { ai: ai0.map(a => `${a.label} ${Math.round(a.dist)} m ${a.line}`).slice(0, 5) };
    });
    info('B10 AI trains', rd);
    if (g.errs.length) check('B11 no page errors (WAP-4 night)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- events: AI sighting + horn, radio on/off, suppression, unique reward
    g = await openGame(b, { save: { selTrain: 'vande', difficulty: 'casual', theme: 4 } });
    await g.p.evaluate(toastLog);
    const ev = await g.p.evaluate(async () => {
      const J = __dbg.jem, out = {};
      __dbg.tick(1000 / 15, 10, false);
      // leave the origin platform and drive
      __dbg.setBrk(0); const dir = __dbg.trainDir; __dbg.sPos = __dbg.sPos + dir * 400; __dbg.speed = 0; __dbg.tick(1000 / 15, 4, false);
      // pick a real AI train; put the player 2.2 km from it, closing
      const pick = () => (__dbg.jemCtx.ai || []).slice().sort((a, b) => a.dist - b.dist)[0];
      const ai = pick(); out.ai = ai && ai.label;
      const aiS = () => __dbg.jemCtx.ai.find(a => a.id === out.ai);
      // radio OFF first: no call
      __dbg.cab.set('radio', false, 'test'); __dbg.cab.set('assistant', false, 'test');
      const place = (m) => { const a = aiS(); const sgn = Math.sign((__dbg.sPos - (__dbg.sPos + 0)) || 1); };
      const aiTrue = () => __dbg.jemCtx.ai.find(a => a.id === out.ai);
      // move towards the AI in steps of 400 m with the train moving (assistant/radio state decides what happens)
      const approach = (maxSteps) => { for (let k = 0; k < maxSteps; k++) { const a = aiTrue(); if (!a || a.dist < 300) break; const toward = a.ahead ? __dbg.trainDir : -__dbg.trainDir; __dbg.sPos = __dbg.sPos + toward * Math.min(250, a.dist - 250); __dbg.speed = 12; __dbg.tick(1000 / 15, 15, false); } };
      // start ~4 km away
      { const a = aiTrue(); const toward = a.ahead ? __dbg.trainDir : -__dbg.trainDir; __dbg.sPos = __dbg.sPos + toward * (a.dist - 4000); __dbg.speed = 12; __dbg.tick(1000 / 15, 15, false); }
      const r0 = __dbg.cabInfo().radio.length; approach(14); out.radioOffCalls = __dbg.cabInfo().radio.length - r0;
      // back off, radio ON + assistant ON, cooldown cleared
      { const a = aiTrue(); const away = a.ahead ? -__dbg.trainDir : __dbg.trainDir; __dbg.sPos = __dbg.sPos + away * (4000 - a.dist); __dbg.speed = 12; __dbg.tick(1000 / 15, 15, false); }
      __dbg.cab.set('radio', true, 'test'); __dbg.cab.set('assistant', true, 'test'); J.cooldown = 0; J.lastAt = Object.create(null);
      const coins0 = __dbg.save.coins || 0;
      const r1 = __dbg.cabInfo().radio.length; let shown = null;
      for (let k = 0; k < 30; k++) {
        const a = aiTrue(); if (!a) break;
        if (J.active && J.active.id === 'ai_sight') { shown = shown || { title: J.active.title, obj: J.active.objText, card: document.getElementById('assistCard') && document.getElementById('assistCard').textContent }; }
        if (shown && a.dist < 420) { __dbg.horn && __dbg.horn(); break; }
        const toward = a.ahead ? __dbg.trainDir : -__dbg.trainDir; __dbg.sPos = __dbg.sPos + toward * Math.min(200, Math.max(20, a.dist - 380)); __dbg.speed = 12; __dbg.tick(1000 / 15, 8, false);
      }
      out.radioOnCalls = __dbg.cabInfo().radio.slice(-2); out.radioNew = __dbg.cabInfo().radio.length - r1;
      out.shown = shown;
      return out;
    });
    info('E1 AI event', ev);
    // horn through the real control (H key) while within range
    const hornRes = await g.p.evaluate(async () => { return { hasHorn: typeof __dbg.horn === 'function' }; });
    if (!hornRes.hasHorn) await g.p.keyboard.down('KeyH');
    await g.p.evaluate(() => { __dbg.tick(1000 / 15, 3, false); });
    if (!hornRes.hasHorn) await g.p.keyboard.up('KeyH');
    const ev2 = await g.p.evaluate(() => { __dbg.tick(1000 / 15, 6, false); const J = __dbg.jem; return { hist: J.history.slice(-2), rewards: Object.keys(__dbg.save.eventRewards || {}), coins: __dbg.save.coins, card: document.getElementById('assistCard') ? document.getElementById('assistCard').textContent : null, stats: J.stats }; });
    info('E2 after horn', ev2);
    check('E1 Control radio: Off → no calls; On → call about the real AI train', ev.radioOffCalls === 0 && ev.radioNew >= 1 && ev.radioOnCalls.some(l => l.includes(ev.ai)), { off: ev.radioOffCalls, on: ev.radioOnCalls });
    check('E2 AI sighting event from a real AI train with an optional objective + reward in the assistant panel', ev.shown && ev.shown.title === ev.ai && /horn/.test(ev.shown.obj) && /Reward: 🪙 30/.test(ev.shown.card) && /Dismiss/.test(ev.shown.card), ev.shown);
    const key = 'evt:ai_sight:' + String(ev.ai).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '');
    check('E3 horn within range completes the objective; unique persisted reward', ev2.hist.some(h => h.id === 'ai_sight' && h.outcome === 'completed' && h.paid) && ev2.rewards.includes(key), { key, hist: ev2.hist, rewards: ev2.rewards });
    await g.p.evaluate(() => __dbg.tick(1000 / 60, 2, true));
    await g.p.screenshot({ path: path.join(SH, 'i13-assistant.jpg'), quality: 80, timeout: 120000 });
    // no farming: same AI again → not offered; suppression in the pause menu and at stops
    const nf = await g.p.evaluate(() => {
      const J = __dbg.jem; J.cooldown = 0; J.lastAt = Object.create(null); const before = J.stats.offered;
      for (let k = 0; k < 10; k++) { __dbg.speed = 12; __dbg.tick(1000 / 15, 6, false); }
      const again = J.history.filter(h => h.id === 'ai_sight').length;
      // pause menu → events do not run (journey clock frozen)
      const t0 = J.t; document.getElementById('btnPause').click(); __dbg.tick(1000 / 15, 30, false); const pausedAdv = +(J.t - t0).toFixed(2);
      document.getElementById('btnResume').click(); __dbg.tick(1000 / 15, 2, false);
      return { offeredAfter: J.stats.offered - before, active: J.active && J.active.id, again, pausedAdv, running: __dbg.running };
    });
    check('E4 an earned reward is never offered again; events are suppressed in the pause menu', nf.active !== 'ai_sight' && nf.again === 1 && nf.pausedAdv === 0, nf);
    if (g.errs.length) check('E5 no page errors (events)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- weather event from real weather (fog theme) + cab objective
    g = await openGame(b, { save: { selTrain: 'wdm3a', difficulty: 'casual', theme: 5 } });
    const wx = await g.p.evaluate(() => {
      const J = __dbg.jem; __dbg.setBrk(0); __dbg.sPos = __dbg.sPos + __dbg.trainDir * 400; __dbg.speed = 12; __dbg.tick(1000 / 15, 5, false);
      J.cooldown = 0; __dbg.cab.set('extLights', 'dim', 'test');
      let shown = null; for (let k = 0; k < 20 && !shown; k++) { __dbg.speed = 12; __dbg.tick(1000 / 15, 5, false); if (J.active) shown = { id: J.active.id, obj: J.active.objText, fogFar: Math.round(__dbg.jemCtx.fogFar) }; }
      document.getElementById('btnLight').click();   // dim → bright (the real control)
      for (let k = 0; k < 4; k++) { __dbg.speed = 12; __dbg.tick(1000 / 15, 5, false); }
      return { shown, hist: J.history.slice(-1), ext: __dbg.cab.state.extLights, rewards: Object.keys(__dbg.save.eventRewards || {}) };
    });
    info('W1 fog', wx);
    check('W1 weather event from the rendered fog; completing the cab objective (Headlights → Bright) pays the reward', wx.shown && wx.shown.id === 'wx_fog' && wx.ext === 'bright' && wx.hist[0] && wx.hist[0].outcome === 'completed' && wx.rewards.some(k => /^evt:wx_fog:/.test(k)), wx);
    if (g.errs.length) check('W2 no page errors (fog)', false, g.errs);
    await g.ctx.close();

    // ---------------------------------------------------------------- freight / steam sheets
    for (const [t, want] of [['wag9', 'lighting:extLights/cabLight/dashLight · climate:wipers · driving:speedAssist/assistant · comms:radio/infoDisplay'], ['steam', 'lighting:extLights/cabLight/paxLights · climate:comfort · passenger:announcements · driving:assistant · comms:radio/infoDisplay']]) {
      g = await openGame(b, { save: { selTrain: t, difficulty: 'casual' } });
      const r = await g.p.evaluate(() => __dbg.cabInfo().sheet.map(x => x.g + ':' + x.c.join('/')).join(' · '));
      check(`S1 ${t}: only supported controls`, r === want && g.errs.length === 0, r);
      await g.ctx.close();
    }
  } catch (e) { check('suite exception', false, String(e && e.stack || e).slice(0, 600)); }
  await b.close();
  process.exit(done(OUT) ? 1 : 0);
}

(MODE === 'browser' ? browser() : Promise.resolve(unit())).catch(e => { console.error(e); process.exit(1); });
