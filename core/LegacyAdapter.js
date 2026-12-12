/**
 * LegacyAdapter — bridge between the modular shell and the preserved
 * single-file game (core/legacy/game.js).
 *
 * The preserved engine boots itself, owns the render loop and the gameplay
 * state until its systems are extracted (roadmap Phases 4–9). This adapter:
 *  - waits for the legacy debug hook (window.__dbg) to report readiness,
 *  - emits LEGACY_READY through the bus,
 *  - exposes read-only state snapshots and a small set of safe commands,
 *  - never mutates legacy internals directly (commands go through __dbg).
 */
import { TOPICS } from './EventBus.js';

export class LegacyAdapter {
  /**
   * @param {import('./EventBus.js').EventBus} bus
   */
  constructor(bus) {
    this.bus = bus;
    this.ready = false;
    this._poll = null;
  }

  init() {
    return new Promise((resolve) => {
      const t0 = performance.now();
      this._poll = setInterval(() => {
        if (window.__dbg) {
          clearInterval(this._poll);
          this._poll = null;
          this.ready = true;
          this.bus.emit(TOPICS.LEGACY_READY, { afterMs: Math.round(performance.now() - t0) });
          resolve(window.__dbg);
        } else if (performance.now() - t0 > 30000) {
          clearInterval(this._poll);
          this._poll = null;
          console.error('[adapter] legacy game did not report readiness within 30 s');
          resolve(null);
        }
      }, 200);
    });
  }

  /** Read-only snapshot of live gameplay state (all values from __dbg getters). */
  snapshot() {
    const d = window.__dbg;
    if (!d) return null;
    return {
      running: d.running,
      speed: d.speed,
      sPos: d.sPos,
      trainDir: d.trainDir,
      regionalDone: d.regionalDone,
      stations: d.stations ? d.stations.length : 0,
      chunks: d.chunkCount,
      segs: d.segCount,
      heapMb: d.heapMb,
      save: d.save,
      camMode: d.camMode,
      thr: d.thr,
      env: { rain: d.envE ? d.envE.rainAmt : null, lights: d.envE ? d.envE.lights : null }
    };
  }

  /** Safe command passthroughs (all already part of the legacy debug API). */
  commands() {
    const d = window.__dbg;
    if (!d) return {};
    return {
      applyTheme: (i) => d.applyTheme(i),
      applyGraphics: (i) => d.applyGraphics(i),
      setCamera: (i) => { d.camMode = i; },
      teleport: (s) => { d.sPos = s; },
      setClock: (m) => { d.gameClock = m; }
    };
  }
}
