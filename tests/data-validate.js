/**
 * Node-side data validation: internal consistency of every data/*.json file.
 * Run: node tests/data-validate.js   (from the project root; needs no browser)
 */
const fs = require('fs');
const path = require('path');
const D = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
let failures = 0;
const check = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
};

const net = D('game-network.json');
const nodes = net.nodes, edges = net.edges;
const ids = nodes.map(r => r[0]);
check('139 stations', nodes.length === 139, `got ${nodes.length}`);
check('unique station ids', new Set(ids).size === nodes.length);
check('151 edges', edges.length === 151, `got ${edges.length}`);
check('edges reference valid ids', edges.every(([a, b]) => ids.includes(a) && ids.includes(b) && a !== b));
check('legacy corridor has 24 stations', net.legacyCorridor.length === 24, `got ${net.legacyCorridor.length}`);
check('stationIndexById entries are [id, index] pairs', net.stationIndexById.every(([k, v]) => typeof k === 'string' && typeof v === 'number'));

const jh = D('stations-jharkhand.json'), br = D('stations-bihar.json');
check('Jharkhand 54 stations', jh.length === 54, `got ${jh.length}`);
check('Bihar 85 stations', br.length === 85, `got ${br.length}`);
check('state split sums to 139', jh.length + br.length === 139);

const trains = D('trains.json');
check('15 train rakes', Object.keys(trains).length === 15, Object.keys(trains).join(','));
check('every train has consist + physics', Object.values(trains).every(t => Array.isArray(t.consist) && t.consist.length > 0 && t.max > 0 && t.accel > 0));
check('freight flag consistent', Object.values(trains).every(t => typeof t.freight === 'boolean'));

const themes = D('themes.json');
check('15 themes', themes.length === 15, `got ${themes.length}`);
check('themes have clock anchor + perf label', themes.every(t => typeof t.clock === 'number' && t.clock >= 0 && t.clock < 1440 && typeof t.perf === 'string'));
check('one default showcase theme exists', themes.some(t => t.name === 'Clear Blue Sky'));

const missions = D('missions.json');
check('10 chapters', missions.chapters.length === 10, `got ${missions.chapters.length}`);
check('50 missions', missions.missions.length === 50, `got ${missions.missions.length}`);
const worldIds = new Set(); missions.missions.forEach(m => (m._world || []).forEach(id => worldIds.add(id)));
check('mission worlds reference valid ids', [...worldIds].every(id => ids.includes(id)), `${worldIds.size} world stations`);

const ach = D('achievements.json');
check('30 achievements', ach.length === 30, `got ${ach.length}`);
check('achievement ids unique', new Set(ach.map(a => a.id)).size === 30);

const presets = D('graphics-presets.json');
check('5 graphics presets', presets.length === 5);
check('preset names ordered UltraLow→Ultra', presets[0].name === 'Ultra Low' && presets[4].name === 'Ultra');

const schema = D('save-schema.json');
// UPDATE-03 I18: one versioned schema (schemaVersion 4 = V4.6) — defaults + field rules + checkpoint rules
check('save schema v4 (versioned: defaults + field rules + checkpoint rules)', schema.schemaVersion === 4 && schema.defaults && schema.defaults.v === 4 && typeof schema.fields === 'object' && typeof schema.checkpoint === 'object');
check('schema carries economy+stats', typeof schema.defaults.coins === 'number' && typeof schema.defaults.stats === 'object' && typeof schema.defaults.ach === 'object');

// UPDATE-02 I07: environment data — schema, stable ids, cross references, bundle consistency
{
  const { validateEnv } = require('../core/u2/env-validate.js');
  const env = { regions: D('regions.json'), envProfiles: D('environment-profiles.json'), terrainRef: D('terrain-reference.json'), landmarks: D('landmark-themes.json'), sceneryAssets: D('scenery-assets.json') };
  const probs = validateEnv(env, net);
  check('environment data valid (profiles/regions/terrain/landmarks/assets)', probs.length === 0, probs.slice(0, 4).join('; ') || `${env.envProfiles.profiles.length} profiles, ${env.regions.regions.length} regions, ${env.landmarks.themes.length} landmark themes, ${env.sceneryAssets.assets.length} assets, ${env.terrainRef.rivers.length} rivers`);
  // the inline bundle (core/u2/data.js, needed because game.js boots before Config's async fetch) must mirror the JSON
  const src = fs.readFileSync(path.join(__dirname, '..', 'core', 'u2', 'data.js'), 'utf8');
  const m = src.match(/window\.BR3D_U2_DATA\s*=\s*(\{[\s\S]*\});?\s*$/);
  let same = false;
  try { const b = JSON.parse(m[1]); same = ['regions', 'envProfiles', 'terrainRef', 'landmarks', 'sceneryAssets'].every(k => JSON.stringify(b[k]) === JSON.stringify(env[k])); } catch (e) { same = false; }
  check('core/u2/data.js bundle mirrors data/*.json', same, 'run python3 tools/u2/bundle_data.py after editing env data');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8');
  check('env data + modules precached for offline', ['regions.json', 'environment-profiles.json', 'terrain-reference.json', 'landmark-themes.json', 'scenery-assets.json', 'core/u2/data.js', 'core/u2/environment.js', 'core/u2/env-validate.js'].every(f => sw.indexOf(f) >= 0));
}

// UPDATE-02 Phase C / I11: rolling-stock catalogue (ids, liveries, predefined consists, asset licences)
{
  const { validateStock, validateConsist } = require('../core/u2/stock-validate.js');
  const rs = D('rolling-stock.json');
  const probs = validateStock(rs);
  check('rolling-stock catalogue valid', probs.length === 0, probs.slice(0, 4).join('; ') || `${rs.locos.length} locos, ${rs.coaches.length} coaches, ${rs.wagons.length} wagons, ${Object.keys(rs.liveries).length} liveries`);
  const bad = JSON.parse(JSON.stringify(rs)); bad.coaches.push(Object.assign({}, bad.coaches[0])); bad.assets[0].file = 'https://example.com/x.glb';
  check('stock validator rejects duplicate ids + hotlinked assets', validateStock(bad).length >= 2);
  const src = fs.readFileSync(path.join(__dirname, '..', 'core', 'u2', 'data.js'), 'utf8');
  const b = JSON.parse(src.match(/window\.BR3D_U2_DATA\s*=\s*(\{[\s\S]*\});?\s*$/)[1]);
  check('rolling-stock bundled in core/u2/data.js', JSON.stringify(b.rollingStock) === JSON.stringify(rs));
  const P = rs.predefined.wap4;
  const v = validateConsist(rs, { loco: { id: P.loco[0], livery: P.loco[1] }, cars: P.cars.map(c => ({ id: c[0], livery: c[1] })) });
  check('predefined WAP-4 consist validates (length matches v4.4 304 m)', v.ok && Math.abs(v.lengthM - 303.6) < 0.5, v);
  const sw = fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8');
  check('stock modules + data precached', ['core/u2/rolling-stock.js', 'core/u2/stock-validate.js', 'data/rolling-stock.json'].every(f => sw.indexOf(f) >= 0));
}

// UPDATE-02 Phase G: AI working-timetable rules (stop patterns, dwell, turnaround) for the station chart
{
  const { validateServices } = require('../core/u2/service-validate.js');
  const sv = D('ai-services.json'), rs = D('rolling-stock.json'), net = D('game-network.json');
  const opts = { aiLabels: Object.keys(rs.ai), stationIds: net.nodes.map(r => r[0]) };
  const probs = validateServices(sv, opts);
  check('AI services / timetable rules valid (every AI service has an entry)', probs.length === 0, probs.slice(0, 4).join('; ') || `${sv.services.length} services, ${Object.keys(sv.classes).length} classes`);
  const bad = JSON.parse(JSON.stringify(sv)); bad.classes.memu.minDwell.halt = 999; bad.services[0].cls = 'nope';
  check('services validator rejects corrupted data', validateServices(bad, opts).length >= 2);
  const src = fs.readFileSync(path.join(__dirname, '..', 'core', 'u2', 'data.js'), 'utf8');
  const b = JSON.parse(src.match(/window\.BR3D_U2_DATA\s*=\s*(\{[\s\S]*\});?\s*$/)[1]);
  check('ai-services bundled in core/u2/data.js', JSON.stringify(b.aiServices) === JSON.stringify(sv));
  const sw = fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8');
  check('station chart modules + services data precached', ['core/u2/service-validate.js', 'core/u2/station-chart.js', 'data/ai-services.json'].every(f => sw.indexOf(f) >= 0));
}

// service-worker cache version must stay in lockstep with boot.js — a stale
// value here silently serves users the OLD build forever (delivered-defect
// root cause of the "same bugs remain" round).
try {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const swV = (fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8').match(/VERSION = '([^']+)'/) || [])[1];
  const bootV = (fs.readFileSync(path.join(root, 'core/boot.js'), 'utf8').match(/SW_VERSION = '([^']+)'/) || [])[1];
  check('service-worker cache version matches boot', !!swV && swV === bootV, { sw: swV, boot: bootV });
} catch (e) {
  check('service-worker cache version matches boot', false, String(e));
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL DATA CHECKS PASS');
process.exit(failures ? 1 : 0);
