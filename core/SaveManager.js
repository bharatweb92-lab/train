/**
 * SaveManager — progress ownership, validation and tools for the
 * 'bharatRail3Dsave' key (schema v4 since 4.6.0; validation + migration in core/SaveValidator.js,
 * core/SaveMigration.js and core/SaveStore.js — UPDATE-03 I18).
 *
 * The legacy engine remains the runtime owner of the save (it merges v3
 * defaults additively at boot and persists during play). This module provides:
 *  - schema-aware validation and corruption handling,
 *  - export/import of save files as user-held JSON backups,
 *  - cross-tab sync notifications,
 *  - a safe "reset" that preserves nothing without an explicit confirmation.
 * Import applies through a controlled reload so the legacy additive merge
 * runs exactly once over the imported data.
 */
import { TOPICS } from './EventBus.js';

export const SAVE_KEY = 'bharatRail3Dsave';

export class SaveManager {
  /**
   * @param {import('./EventBus.js').EventBus} bus
   * @param {import('./Config.js').Config} [config]
   */
  constructor(bus, config) {
    this.bus = bus;
    this.config = config;
    this._onStorage = (e) => {
      if (e.key === SAVE_KEY && e.newValue !== localStorage.getItem(SAVE_KEY)) {
        this.bus.emit(TOPICS.SAVE_EXTERNAL, { key: SAVE_KEY });
      }
    };
  }

  init() {
    window.addEventListener('storage', this._onStorage);
    // corruption quarantine happens in core/preboot.js (before the legacy
    // engine reads the key); the shell surfaces it via SAVE_CORRUPT in boot.js
  }

  dispose() { window.removeEventListener('storage', this._onStorage); }

  read() {
    try { return JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { return null; }
  }

  /**
   * UPDATE-03 I18: problems that make an import unacceptable (full schema validation through
   * core/SaveValidator.js; the v4.5 shape check remains as the fallback when the validator is unavailable).
   */
  validateImport(obj) {
    const store = window.BR3D_SAVESTORE;
    if (store) {
      const res = store.previewImport(JSON.stringify(obj));
      return res.errors.map(e => (e.path ? e.path + ': ' : '') + e.msg);
    }
    const problems = [];
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return ['not an object'];
    if (obj.v != null && typeof obj.v !== 'number') problems.push('version must be a number');
    if (obj.stars && typeof obj.stars !== 'object') problems.push('stars must be an object');
    if (obj.ach && typeof obj.ach !== 'object') problems.push('ach must be an object');
    if (obj.stats && typeof obj.stats !== 'object') problems.push('stats must be an object');
    if (obj.theme != null && (typeof obj.theme !== 'number' || obj.theme < 0 || obj.theme > 14)) problems.push('theme out of range');
    if (obj.customTrains != null && !Array.isArray(obj.customTrains)) problems.push('customTrains must be a list');
    return problems;
  }

  /**
   * UPDATE-03 I18: run the complete import order WITHOUT writing anything:
   * size → parse → root → version → migration → nested fields → IDs → custom trains → checkpoint.
   * @returns {{status:'accepted'|'repaired'|'rejected', errors:Array, repairs:Array, summary:Object, text:string}}
   */
  preview(json) {
    const store = window.BR3D_SAVESTORE;
    if (!store) {
      let obj;
      try { obj = JSON.parse(json); } catch (e) { return { status: 'rejected', errors: [{ path: '', msg: 'invalid JSON' }], repairs: [], text: 'Rejected — invalid JSON' }; }
      const p = this.validateImport(obj);
      return { status: p.length ? 'rejected' : 'accepted', errors: p.map(m => ({ path: '', msg: m })), repairs: [], save: obj, text: p.length ? 'Rejected — ' + p[0] : 'Accepted' };
    }
    const res = store.previewImport(json);
    res.text = store.validator().describe(res);
    return res;
  }

  /** Back up the current save, write the validated import, then reload once so the game boots from it. */
  apply(res, { reload = true } = {}) {
    const store = window.BR3D_SAVESTORE;
    let r;
    if (store) r = store.applyImport(res);
    else {
      if (!res || res.status === 'rejected') return { ok: false, error: 'rejected' };
      const current = localStorage.getItem(SAVE_KEY);
      if (current) { try { localStorage.setItem(SAVE_KEY + '_backup', current); } catch (e) { return { ok: false, error: 'backup-quota' }; } }
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(res.save)); r = { ok: true }; } catch (e) { r = { ok: false, error: 'quota' }; }
    }
    if (r.ok) {
      this.bus.emit(TOPICS.SAVE_IMPORTED, { status: res.status });
      if (reload) setTimeout(() => location.reload(), 350);
    }
    return r;
  }

  /**
   * Export the current save as a downloadable JSON file + clipboard copy.
   * @returns {string|null} serialized save
   */
  export() {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const blob = new Blob([raw], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'bharat-rail-3d-save.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(raw).catch(() => {});
    }
    this.bus.emit(TOPICS.SAVE_EXPORTED, { bytes: raw.length });
    return raw;
  }

  /**
   * Import a save JSON string (preview + apply in one step; used by the API and tests).
   * @param {string} json
   * @returns {Promise<{ok:boolean, status?:string, problems?:string[], repairs?:string[]}>}
   */
  import(json) {
    return new Promise((resolve) => {
      const res = this.preview(json);
      if (res.status === 'rejected') { resolve({ ok: false, status: 'rejected', problems: res.errors.map(e => (e.path ? e.path + ': ' : '') + e.msg) }); return; }
      const a = this.apply(res);
      if (!a.ok) { resolve({ ok: false, status: 'failed', problems: ['could not write the save: ' + a.error] }); return; }
      resolve({ ok: true, status: res.status, repairs: (res.repairs || []).map(e => e.path + ' ' + e.msg) });
    });
  }

  /** Reset with explicit typed confirmation (never called automatically). */
  reset(confirmationText) {
    if (confirmationText !== 'RESET') return false;
    localStorage.removeItem(SAVE_KEY);
    return true;
  }
}
