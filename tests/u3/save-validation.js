// UPDATE-03 I18 — save validation, migration and checkpoint validation (node, no browser).
// usage: node tests/u3/save-validation.js
'use strict';
const fs = require('fs');
const path = require('path');
const SV = require('../../core/SaveValidator.js');
const MIG = require('../../core/SaveMigration.js');
const CPV = require('../../core/CheckpointValidator.js');
const BUILDER = require('../../core/u2/train-builder.js');
const { makeReporter } = require('./_harness');
const R = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../../data', f), 'utf8'));
const { check, info, done } = makeReporter('save-validation');

const schema = R('save-schema.json');
const stock = R('rolling-stock.json');
const catSrc = {
  trains: Object.keys(R('trains.json')), missionTitles: R('missions.json').missions.map(m => m.t), achievements: R('achievements.json').map(a => a.id),
  themeNames: R('themes.json').map(t => t.name), presetCount: R('graphics-presets.json').length, stations: R('game-network.json').nodes.map(n => n[0])
};
const opts = () => ({ schema, catalog: SV.buildCatalog(catSrc), builder: BUILDER, stock, checkpoint: CPV, mode: 'import' });
const V = (obj) => SV.validateText(typeof obj === 'string' ? obj : JSON.stringify(obj), opts());
const T = R('missions.json').missions.map(m => m.t);

// ---- realistic saves of each released format (field sets exactly as each version's SAVE_DEFAULTS wrote them) ----
const base43 = {
  v: 3, stars: { [T[0]]: 3, [T[1]]: 2, [T[5]]: 1 }, selTrain: 'rajdhani', sfx: false, voice: true, theme: 9, garland: false, timeScale: 10,
  autoWeather: true, noFlash: true, adaptive: false, fov: 1, startClock: 615, hudScale: 1.15, fpsTarget: 45, batterySaver: true,
  vol: { master: 0.5, env: 0.3, horn: 1, pa: 0.7 }, coins: 2730, xp: 1840, ach: { first: true, morning: true, ten: true },
  stats: { journeys: 14, distKm: 1260.4, stops: 211, perfect: 37, missionsDone: 9, nightRuns: 3, rainRuns: 2, boarding: 1830, tonnes: 4500, trainsDriven: 4, modesTried: 3 },
  livery: 0, liveryOwned: [0], scenario: { route: '#from=tatanagar&to=patna', theme: 'Golden Sunrise', timeScale: 1, clock: 420, train: 'wap4' },
  challengeBest: 3, name: 'Asha', gfx: 2, _driven: { wap4: 1, rajdhani: 1, wag9: 1, emu: 1 }, _lastMode: 'freight'
};
const base44 = Object.assign({}, JSON.parse(JSON.stringify(base43)), { difficulty: 'advanced', ttMode: 'strict', driveMode: 'manual', vibration: 25, vcdHelpSeen: true, reducedMotion: true });
const ct1 = BUILDER.fromPredefined('rajdhani', stock, 'Patna Flyer');
const ct2 = BUILDER.fromPredefined('wag9', stock, 'Coal Hauler');
ct1.id = 'pf01'; ct2.id = 'coal02';
const base45 = Object.assign({}, JSON.parse(JSON.stringify(base44)), { customTrains: [ct1, ct2], selTrain: 'c_pf01', _driven: { wap4: 1, c_pf01: 1 } });

function preserved(res, src, extraKeys) {
  const s = res.save;
  const keys = ['xp', 'coins', 'stars', 'ach', 'selTrain', 'sfx', 'voice', 'theme', 'garland', 'timeScale', 'autoWeather', 'noFlash', 'adaptive', 'fov', 'startClock',
    'hudScale', 'fpsTarget', 'batterySaver', 'vol', 'name', 'gfx', 'scenario', 'challengeBest', '_driven', '_lastMode'].concat(extraKeys || []);
  const bad = keys.filter(k => JSON.stringify(s[k]) !== JSON.stringify(src[k]));
  const statsOk = Object.keys(src.stats).every(k => s.stats[k] === src.stats[k]);
  return { ok: !bad.length && statsOk, bad, statsOk };
}
{
  const r = V(base43), p = preserved(r, base43);
  check('M1 V4.3 save → accepted, every value preserved (XP, coins, achievements, stars, train, settings, stats), Update 01/02 fields added with defaults',
    r.status === 'accepted' && r.from.id === '4.3' && p.ok && r.save.v === 4 && r.save.difficulty === 'standard' && Array.isArray(r.save.customTrains), { status: r.status, from: r.from.id, bad: p.bad, steps: r.steps });
}
{
  const r = V(base44), p = preserved(r, base44, ['difficulty', 'ttMode', 'driveMode', 'vibration', 'vcdHelpSeen', 'reducedMotion']);
  check('M2 V4.4 save → accepted, Update 01 settings preserved, customTrains added', r.status === 'accepted' && r.from.id === '4.4' && p.ok && r.save.customTrains.length === 0, { status: r.status, from: r.from.id, bad: p.bad });
}
{
  const r = V(base45), p = preserved(r, base45, ['difficulty', 'ttMode', 'driveMode', 'vibration']);
  const ctSame = JSON.stringify(r.save.customTrains) === JSON.stringify(base45.customTrains);
  check('M3 V4.5 save → accepted; custom trains (validated through stock-validate) and the selected custom train preserved', r.status === 'accepted' && r.from.id === '4.5' && p.ok && ctSame && r.save.selTrain === 'c_pf01',
    { status: r.status, from: r.from.id, bad: p.bad, ctSame, repairs: r.repairs });
}
{
  const legacy = { stars: { [T[0]]: 1, [T[3]]: 2 }, selTrain: 'wap4', sfx: true, voice: false, theme: 0, garland: true, gfx: 2 };
  const r = V(legacy);
  check('M4 legacy (no version) save → migrated, stars kept, economy/statistics defaults granted', r.status === 'accepted' && r.from.id === 'legacy' && r.save.stars[T[3]] === 2 && r.save.coins === 400 && r.save.stats.journeys === 0 && r.save.voice === false,
    { status: r.status, from: r.from.id, coins: r.save && r.save.coins });
}
{
  const r = V(Object.assign({}, base45, { v: 5 }));
  check('M5 future version (v5) → rejected at the version stage', r.status === 'rejected' && r.stage === 'version' && /newer game version/.test(r.errors[0].msg), r.errors[0]);
}
{
  const r1 = V(base45), r2 = V(r1.save);
  check('M6 a validated V4.6 save validates again unchanged (idempotent round trip)', r2.status === 'accepted' && r2.from.id === '4.6' && JSON.stringify(r2.save) === JSON.stringify(r1.save), { status: r2.status });
}
// ---- import order stages ----
{
  const big = JSON.stringify(Object.assign({}, base43, { pad: 'x'.repeat(300000) }));
  const r = V(big);
  check('S1 size is checked first: a 300 KB file is rejected before parsing', r.status === 'rejected' && r.stage === 'size', r.errors[0]);
  const r2 = V('{"v":3, "coins": 12');
  check('S2 invalid JSON → rejected at the parse stage', r2.status === 'rejected' && r2.stage === 'parse', r2.errors[0]);
  const r3 = V('[1,2,3]'), r4 = V('{"theme": 99}'), r5 = V('"hello"'), r6 = V('');
  check('S3 root must be a save object: list, string, empty file and progress-less objects are rejected', [r3, r4, r5, r6].every(r => r.status === 'rejected' && (r.stage === 'root' || r.stage === 'size')), [r3, r4, r5, r6].map(r => r.stage + ':' + r.errors[0].msg));
}
{
  const t1 = '{"v":3,"xp":5,"__proto__":{"polluted":"yes"}}';
  const t2 = '{"v":3,"xp":5,"stars":{"__proto__":{"isAdmin":true}}}';
  const t3 = '{"v":3,"xp":5,"stats":{"constructor":{"prototype":{"bad":1}}}}';
  const rs = [t1, t2, t3].map(t => V(t));
  const polluted = ({}).polluted !== undefined || ({}).isAdmin !== undefined || ({}).bad !== undefined;
  check('S4 __proto__ / constructor / prototype keys at any depth → rejected; Object.prototype not polluted', rs.every(r => r.status === 'rejected' && /unsafe key/.test(r.errors[0].msg)) && !polluted, rs.map(r => r.errors[0].msg));
}
{
  let deep = { v: 3, xp: 1, stats: {} }, cur = deep.stats;
  for (let i = 0; i < 20; i++) { cur.x = {}; cur = cur.x; }
  const r = V(deep);
  check('S5 excessive nesting (20 levels) → rejected', r.status === 'rejected' && /nested deeper/.test(r.errors[0].msg), r.errors[0]);
}
// ---- types, finite numbers, ranges (career progress = errors) ----
{
  const cases = [
    ['coins negative', { coins: -50 }], ['coins as text', { coins: '9999' }], ['xp infinite (1e999)', '1e999'], ['stars value 7', { stars: { [T[0]]: 7 } }],
    ['achievements not an object', { ach: [1, 2] }], ['stats.journeys negative', { stats: Object.assign({}, base43.stats, { journeys: -3 }) }],
    ['customTrains not a list', { customTrains: { a: 1 } }], ['stats.distKm text', { stats: Object.assign({}, base43.stats, { distKm: 'far' }) }]
  ];
  const out = cases.map(([n, patch]) => {
    const r = patch === '1e999' ? V(JSON.stringify(base44).replace('"xp":1840', '"xp":1e999')) : V(Object.assign({}, base44, patch));
    return { n, status: r.status, msg: r.errors[0] && (r.errors[0].path + ' ' + r.errors[0].msg) };
  });
  check('T1 invalid career progress (negative / text / infinite numbers, bad stars, bad containers) → rejected with the field named', out.every(o => o.status === 'rejected'), out);
}
{
  const r = V(Object.assign({}, base44, { xp: 1840.75 }));
  check('T2 fractional XP → repaired to a whole number (value kept, not zeroed)', r.status === 'repaired' && r.save.xp === 1840, r.repairs);
}
// ---- settings / IDs (repairs) ----
{
  const r = V(Object.assign({}, base44, { theme: 99, gfx: 9, fov: 5, vol: { master: 3, env: 0.3, horn: 1, pa: 0.7 }, difficulty: 'insane', timeScale: 7, startClock: -5 }));
  check('I1 out-of-range settings → repaired to defaults (theme 99 → 4, gfx removed, fov → 0, master volume → 0.9, difficulty → standard)',
    r.status === 'repaired' && r.save.theme === 4 && !('gfx' in r.save) && r.save.fov === 0 && r.save.vol.master === 0.9 && r.save.vol.env === 0.3 && r.save.difficulty === 'standard' && r.save.timeScale === 1 && r.save.startClock === null && r.save.xp === base44.xp,
    { status: r.status, n: r.repairs.length, sample: r.repairs.slice(0, 3) });
}
{
  const r = V(Object.assign({}, base44, { ach: { first: true, notARealAchievement: true }, stars: { [T[0]]: 3, 'Mission From Another Build': 2 }, selTrain: 'hyperloop', _lastMode: 'teleport' }));
  check('I2 IDs checked against the real catalogues: unknown achievement / mission / train / mode removed or defaulted, known ones kept',
    r.status === 'repaired' && r.save.ach.first === true && !('notARealAchievement' in r.save.ach) && r.save.stars[T[0]] === 3 && Object.keys(r.save.stars).length === 1 && r.save.selTrain === 'wap4',
    r.repairs.map(x => x.path + ' ' + x.msg));
}
{
  const badCt = { v: 1, id: 'zz9', name: 'Ghost', loco: { id: 'not_a_loco', livery: 'x' }, cars: [{ id: 'icf_sl', livery: 'icf_std' }] };
  const r = V(Object.assign({}, base45, { customTrains: [ct1, badCt], selTrain: 'c_zz9' }));
  check('I3 custom trains validated through the stock validator: invalid consist removed, its selection falls back to wap4, valid one kept',
    r.status === 'repaired' && r.save.customTrains.length === 1 && r.save.customTrains[0].id === 'pf01' && r.save.selTrain === 'wap4', r.repairs.map(x => x.path + ' ' + x.msg));
}
{
  const r = V(Object.assign({}, base44, { name: '<img src=x onerror=alert(1)>Asha', mysteryField: { a: 1 }, scenario: { route: 'javascript:alert(1)', theme: 'Golden Sunrise', timeScale: 1, clock: 420, train: 'wap4' } }));
  const txt = SV.describe(r) + ' ' + r.repairs.map(x => x.path + x.msg).join(' ');
  check('I4 strings are made safe: markup stripped from the driver name, unknown fields removed, bad scenario route rejected, messages contain no markup characters',
    r.status === 'repaired' && !/[<>]/.test(r.save.name) && !('mysteryField' in r.save) && r.save.scenario === null && !/[<>]/.test(txt), { name: r.save.name, scenario: r.save.scenario, sample: txt.slice(0, 160) });
}
// ---- messages ----
{
  const a = SV.describe(V(base45)), b = SV.describe(V(Object.assign({}, base45, { theme: 99 }))), c = SV.describe(V(Object.assign({}, base45, { v: 9 })));
  check('UI1 result messages: Accepted / Repaired / Rejected with what was found', /^Accepted — V4\.5/.test(a) && /^Repaired — V4\.5/.test(b) && /theme/.test(b) && /^Rejected — /.test(c), [a, b, c]);
}
// ---- checkpoints ----
const goodCp = () => ({
  kind: 'br3d-journey', v: 1, app: '4.6.0', id: 'j1abc', seq: 4, createdAt: 1765000000000, reason: 'arrival',
  route: { hash: '#from=tatanagar&to=katihar', from: 'tatanagar', to: 'katihar', trackLen: 214000, stationCount: 33 },
  train: { id: 'wap4', freight: false, cars: 17 }, mode: { session: 'free', mission: null, difficulty: 'standard' },
  motion: { sPos: 12345.6, speed: 0, dir: 1, throttle: 0, brake: 3, reverser: 1, assistPct: 0, odometer: 12.3 },
  station: { next: 4, atIdx: 3, phase: 'boarding', phaseT: 4.2, visitId: 'j1abc:3:1', platform: 2 },
  clocks: { gameClock: 512.4, journeyT: 960.2, simTime: 960.2 }, env: { theme: 4, weather: { rain: 0 } },
  passengers: { coaches: [{ code: 'S1', cap: 72, n: 54 }, { code: 'S2', cap: 72, n: 60 }, { code: 'GS', cap: 90, n: 0 }], count: 114, capacity: 234, totalBoarded: 150, totalAlighted: 36, txSeq: 7, visits: { 'j1abc:3:1': { on: 20, off: 6 } }, satisfaction: 81 },
  cargo: null
});
{
  const r = CPV.validate(goodCp(), { schema, catalog: SV.buildCatalog(catSrc), builder: BUILDER, stock });
  check('C1 a complete mid-boarding checkpoint validates', r.ok, r.errors.slice(0, 3));
  const muts = {
    'passenger count above coach capacity': (c) => { c.passengers.coaches[0].n = 80; c.passengers.count = 140; },
    'total differs from per-coach sum': (c) => { c.passengers.count = 113; },
    'fractional passengers': (c) => { c.passengers.coaches[1].n = 59.5; c.passengers.count = 113.5; },
    'position outside the route': (c) => { c.motion.sPos = 999999; },
    'unknown train': (c) => { c.train.id = 'maglev'; },
    'unknown station': (c) => { c.route.from = 'atlantis'; },
    'boarding without visit id': (c) => { c.station.visitId = null; },
    'freight train with passengers': (c) => { c.train.freight = true; },
    'cargo above capacity': (c) => { c.cargo = { tonnage: 2000, capacity: 1300 }; },
    'speed NaN (null)': (c) => { c.motion.speed = 'fast'; },
    'newer checkpoint version': (c) => { c.v = 3; },
    'missing motion': (c) => { delete c.motion; }
  };
  const res = Object.keys(muts).map(k => { const c = goodCp(); muts[k](c); const r2 = CPV.validate(c, { schema, catalog: SV.buildCatalog(catSrc), builder: BUILDER, stock }); return { k, ok: r2.ok, why: r2.errors[0] && r2.errors[0].path + ' ' + r2.errors[0].msg }; });
  check('C2 every invalid checkpoint is refused as a whole (no partial resume)', res.every(x => x.ok === false), res);
  const live = CPV.validate(goodCp(), { schema, catalog: SV.buildCatalog(catSrc), route: { trackLen: 150000, stationCount: 20, from: 'tatanagar', to: 'patna' } });
  check('C3 a checkpoint for a different route than the live one is refused', !live.ok && live.errors.some(e => /route/.test(e.path)), live.errors.slice(0, 2));
  const custom = goodCp(); custom.train = { id: 'c_pf01', custom: ct1, freight: false, cars: 13 };
  const rc = CPV.validate(custom, { schema, catalog: SV.buildCatalog(catSrc), builder: BUILDER, stock });
  check('C4 a checkpoint of a custom train carries its validated snapshot', rc.ok, rc.errors.slice(0, 2));
  const fr = goodCp(); fr.train = { id: 'wag9', freight: true, cars: 21 }; fr.passengers = null; fr.cargo = { tonnage: 1180, capacity: 1300 };
  const rf = CPV.validate(fr, { schema, catalog: SV.buildCatalog(catSrc), builder: BUILDER, stock });
  check('C5 a freight checkpoint (cargo, no passengers) validates', rf.ok, rf.errors.slice(0, 2));
}
{
  const withCp = Object.assign({}, base45, { journeyCheckpoint: goodCp() });
  const r = V(withCp);
  const bad = goodCp(); bad.passengers.coaches[0].n = 999;
  const r2 = V(Object.assign({}, base45, { journeyCheckpoint: bad }));
  check('C6 import order includes the embedded checkpoint: valid one kept, invalid one dropped (save still imported, as "repaired")',
    r.status === 'accepted' && r.checkpoint && r.checkpoint.id === 'j1abc' && r2.status === 'repaired' && !r2.checkpoint && r2.save.xp === base45.xp, { s1: r.status, s2: r2.status, rep: r2.repairs[0] });
}
// ---- data / bundle consistency ----
{
  const src = fs.readFileSync(path.join(__dirname, '../../core/u3/data.js'), 'utf8');
  const m = src.match(/window\.BR3D_U3_DATA\s*=\s*(\{[\s\S]*\});?\s*$/);
  const b = JSON.parse(m[1]);
  const same = JSON.stringify(b.saveSchema) === JSON.stringify(schema);
  const catOk = JSON.stringify(b.catalog.trains) === JSON.stringify(catSrc.trains) && b.catalog.missionTitles.length === 50 && b.catalog.achievements.length === 30 && b.catalog.themeNames.length === 15 && b.catalog.stations.length === 139;
  check('D1 core/u3/data.js mirrors data/save-schema.json and the ID catalogue (run tools/u3/bundle_data.py after editing)', same && catOk, { same, catOk });
  const defaultsOk = SV.validateObject(JSON.parse(JSON.stringify(schema.defaults)), opts()).status === 'accepted';
  check('D2 schema defaults validate against the schema itself; schema version 4 / app 4.6.0', defaultsOk && schema.schemaVersion === 4 && schema.defaults.v === 4 && schema.appVersion === '4.6.0', { defaultsOk });
  // every field the game reads from `save.` has a rule
  const game = fs.readFileSync(path.join(__dirname, '../../core/legacy/game.js'), 'utf8');
  const used = [...new Set((game.match(/\bsave\.([a-zA-Z_]+)/g) || []).map(x => x.slice(5)))].filter(k => !['init', 'import', 'export', 'dispose', 'json'].includes(k));
  const missing = used.filter(k => !schema.fields[k]);
  check('D3 every save field used by game.js has a schema rule', missing.length === 0, missing.length ? missing : used.length + ' fields');
}
info('detectFormat samples', ['legacy', '4.3', '4.4', '4.5', '4.6'].map((id, i) => MIG.detectFormat([{}, base43, base44, base45, { v: 4 }][i], schema).id + '=' + id));
process.exit(done(path.join(__dirname, '../../docs/u3/save-validation.json')) ? 1 : 0);
