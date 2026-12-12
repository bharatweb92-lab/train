/**
 * Config — data-driven game content registry.
 *
 * All gameplay content lives in data/*.json (stations, network, missions,
 * themes, achievements, presets, trains, landscapes, save schema). Adding a
 * station, train, theme or mission is a data edit, not an engine edit.
 *
 * The legacy engine currently ships inline copies of the same data (Phase-2
 * migration continues to rewire internals); tests/data-validate.js guarantees
 * the JSON mirrors stay byte-consistent with the runtime data every build.
 */
import { TOPICS } from './EventBus.js';

const DATA_FILES = [
  ['network', 'data/game-network.json'],
  ['stationsJh', 'data/stations-jharkhand.json'],
  ['stationsBr', 'data/stations-bihar.json'],
  ['landscapes', 'data/landscapes.json'],
  ['trains', 'data/trains.json'],
  ['themes', 'data/themes.json'],
  ['missions', 'data/missions.json'],
  ['achievements', 'data/achievements.json'],
  ['presets', 'data/graphics-presets.json'],
  ['saveSchema', 'data/save-schema.json'],
  // UPDATE-02 I07 environment data (stable ids; validated by core/u2/env-validate.js)
  ['regions', 'data/regions.json'],
  ['envProfiles', 'data/environment-profiles.json'],
  ['terrainRef', 'data/terrain-reference.json'],
  ['landmarks', 'data/landmark-themes.json'],
  ['sceneryAssets', 'data/scenery-assets.json'],
  // UPDATE-02 Phase C / I11 rolling-stock catalogue (procedural exteriors, builder)
  ['rollingStock', 'data/rolling-stock.json'],
  // UPDATE-02 Phase G: AI working-timetable rules (stop patterns, dwell, turnaround) for the station chart
  ['aiServices', 'data/ai-services.json']
];

/** Expected content counts (validated at boot; tests re-assert them). */
export const EXPECTED = {
  stations: 139,
  edges: 151,
  themes: 15,
  missions: 50,
  chapters: 10,
  achievements: 30,
  presets: 5,
  trains: 15,
  legacyCorridor: 24
};

export class Config {
  /**
   * @param {import('./EventBus.js').EventBus} bus
   * @param {import('./AssetManager.js').AssetManager} assets
   */
  constructor(bus, assets) {
    this.bus = bus;
    this.assets = assets;
    /** @type {Record<string, any>} */
    this.data = {};
    this.loadedCount = 0;
  }

  async load() {
    const results = await Promise.all(DATA_FILES.map(async ([key, url]) => {
      const value = await this.assets.loadJSON(url);
      return [key, value];
    }));
    for (const [key, value] of results) this.data[key] = value;
    this.loadedCount = results.length;
    const problems = this.validate();
    if (problems.length) {
      this.bus.emit(TOPICS.DATA_INVALID, problems);
      console.error('[config] data validation failed:', problems);
      throw new Error('Game data failed validation: ' + problems[0]);
    }
    this.bus.emit(TOPICS.DATA_READY, { files: this.loadedCount });
    return this.data;
  }

  /** Structural + count validation. Returns a list of problems (empty = OK). */
  validate() {
    const p = [];
    const d = this.data;
    const n = d.network;
    if (!n || !Array.isArray(n.nodes) || n.nodes.length !== EXPECTED.stations)
      p.push(`network.nodes: expected ${EXPECTED.stations}, got ${n && n.nodes ? n.nodes.length : 'n/a'}`);
    if (!n || !Array.isArray(n.edges) || n.edges.length !== EXPECTED.edges)
      p.push(`network.edges: expected ${EXPECTED.edges}, got ${n && n.edges ? n.edges.length : 'n/a'}`);
    const ids = new Set((n && n.nodes || []).map(r => r[0]));
    if (ids.size !== EXPECTED.stations) p.push('network.nodes: duplicate station ids');
    for (const [a, b] of (n && n.edges || [])) {
      if (!ids.has(a) || !ids.has(b)) { p.push(`network.edges: edge ${a}|${b} references unknown id`); break; }
    }
    if (!d.themes || d.themes.length !== EXPECTED.themes) p.push(`themes: expected ${EXPECTED.themes}, got ${d.themes ? d.themes.length : 'n/a'}`);
    if (!d.missions || !Array.isArray(d.missions.missions) || d.missions.missions.length !== EXPECTED.missions)
      p.push(`missions: expected ${EXPECTED.missions}`);
    if (!d.missions || !Array.isArray(d.missions.chapters) || d.missions.chapters.length !== EXPECTED.chapters)
      p.push(`chapters: expected ${EXPECTED.chapters}`);
    if (!d.achievements || d.achievements.length !== EXPECTED.achievements) p.push(`achievements: expected ${EXPECTED.achievements}`);
    if (!d.presets || d.presets.length !== EXPECTED.presets) p.push(`presets: expected ${EXPECTED.presets}`);
    if (!d.trains || Object.keys(d.trains).length !== EXPECTED.trains) p.push(`trains: expected ${EXPECTED.trains}`);
    if (n && Array.isArray(n.legacyCorridor) && n.legacyCorridor.length !== EXPECTED.legacyCorridor)
      p.push(`legacyCorridor: expected ${EXPECTED.legacyCorridor}`);
    // mission world references must be resolvable station ids
    const worldIds = new Set();
    (d.missions && d.missions.missions || []).forEach(m => { if (m._world) m._world.forEach(id => worldIds.add(id)); });
    for (const id of worldIds) {
      if (!ids.has(id)) { p.push(`missions: world references unknown station "${id}"`); break; }
    }
    // UPDATE-02: environment data (regions / profiles / terrain reference / landmarks / assets)
    const U2 = typeof window !== 'undefined' ? window.BR3D_U2 : null;
    if (U2 && U2.validateEnv) U2.validateEnv(d, n).forEach(m => p.push('env: ' + m));
    if (U2 && U2.validateServices && d.aiServices) U2.validateServices(d.aiServices, { aiLabels: d.rollingStock && d.rollingStock.ai ? Object.keys(d.rollingStock.ai) : undefined, stationIds: ids }).forEach(m => p.push('services: ' + m));
    else if (d.aiServices) p.push('services: validator core/u2/service-validate.js not loaded');
    if (U2 && U2.validateStock && d.rollingStock) U2.validateStock(d.rollingStock).forEach(m => p.push('stock: ' + m));
    else p.push('env: validator core/u2/env-validate.js not loaded');
    return p;
  }

  // ---- convenience accessors (stable identifiers, never indices) ----
  stationById(id) { return (this.data.network.nodes || []).find(r => r[0] === id) || null; }
  get themes() { return this.data.themes || []; }
  get trains() { return this.data.trains || {}; }
  get missions() { return (this.data.missions && this.data.missions.missions) || []; }
  get achievements() { return this.data.achievements || []; }
  get presets() { return this.data.presets || []; }
}
