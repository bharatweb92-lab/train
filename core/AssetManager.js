/**
 * AssetManager — asynchronous asset loading with cache, reference counting,
 * progress events and procedural fallbacks.
 *
 * Design notes:
 * - Nothing is loaded until requested (lazy); the main menu boot loads only
 *   configuration JSON. Heavy assets stay on demand by future systems.
 * - Shared resources are reference-counted; a resource is disposed only when
 *   its count reaches zero and it is not tagged persistent.
 * - Every failure path has a fallback (procedural canvas texture / null) and
 *   emits an ASSET_ERROR instead of throwing inside gameplay code.
 */
import { TOPICS } from './EventBus.js';

export class AssetManager {
  /**
   * @param {import('./EventBus.js').EventBus} bus
   */
  constructor(bus) {
    this.bus = bus;
    /** @type {Map<string, {value:any, refs:number, persistent:boolean, type:string, dispose:Function}>} */
    this.cache = new Map();
    this.loaded = 0;
    this.failed = 0;
    this._texLoader = null;
  }

  _ensureTexLoader() {
    if (!this._texLoader) {
      const T = window.THREE;
      if (!T) throw new Error('AssetManager: THREE not available for texture loading');
      this._texLoader = new T.TextureLoader();
    }
    return this._texLoader;
  }

  /**
   * Fetch + parse JSON with in-memory caching.
   * @param {string} url
   * @returns {Promise<any>}
   */
  async loadJSON(url) {
    const hit = this.cache.get(url);
    if (hit && hit.type === 'json') { hit.refs++; return hit.value; }
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`AssetManager: ${url} -> HTTP ${res.status}`);
    const value = await res.json();
    this.cache.set(url, { value, refs: (hit && hit.refs) || 1, persistent: true, type: 'json', dispose: null });
    this.loaded++;
    this.bus.emit(TOPICS.ASSET_PROGRESS, { url, loaded: this.loaded });
    return value;
  }

  /**
   * Load an image URL as a THREE.Texture. Falls back to a generated
   * 64×64 canvas texture when the asset is missing — the game never breaks
   * because of one unavailable image.
   * @param {string} url
   * @param {{fallbackColor?: string, persistent?: boolean}} [opts]
   * @returns {Promise<Object>} THREE.Texture
   */
  async loadTexture(url, opts = {}) {
    const hit = this.cache.get(url);
    if (hit && hit.type === 'texture') { hit.refs++; return hit.value; }
    const T = window.THREE;
    let value;
    try {
      value = await new Promise((resolve, reject) => {
        this._ensureTexLoader().load(url, resolve, undefined, reject);
      });
      this.loaded++;
    } catch (e) {
      value = this.makeFallbackTexture(opts.fallbackColor || '#4a5568');
      this.failed++;
      this.bus.emit(TOPICS.ASSET_ERROR, { url, error: String(e && e.message || e) });
    }
    value.__br3dAsset = url;
    const dispose = () => { if (value.dispose) value.dispose(); };
    this.cache.set(url, { value, refs: (hit && hit.refs) || 1, persistent: !!opts.persistent, type: 'texture', dispose });
    this.bus.emit(TOPICS.ASSET_PROGRESS, { url, loaded: this.loaded });
    return value;
  }

  /**
   * Load audio as an AudioBuffer (decoded on the main thread; small UI/env
   * clips only — long streams should use HTMLMediaElement).
   * @param {string} url
   * @param {AudioContext} ctx
   */
  async loadAudio(url, ctx) {
    const key = `audio:${url}`;
    const hit = this.cache.get(key);
    if (hit && hit.type === 'audio') { hit.refs++; return hit.value; }
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`AssetManager: ${url} -> HTTP ${res.status}`);
    const value = await ctx.decodeAudioData(await res.arrayBuffer());
    this.cache.set(key, { value, refs: (hit && hit.refs) || 1, persistent: true, type: 'audio', dispose: null });
    this.loaded++;
    this.bus.emit(TOPICS.ASSET_PROGRESS, { url, loaded: this.loaded });
    return value;
  }

  /** Procedural fallback texture (plain colour canvas with subtle border). */
  makeFallbackTexture(color = '#4a5568') {
    const T = window.THREE;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = color;
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.strokeRect(2, 2, 60, 60);
    const tex = new T.CanvasTexture(c);
    tex.name = 'br3d-fallback';
    return tex;
  }

  /**
   * Reference management for non-config assets (textures, future GLB models).
   * Config JSON stays persistent for the session.
   */
  acquire(url) {
    const hit = this.cache.get(url);
    if (!hit) throw new Error(`AssetManager: unknown asset ${url}`);
    hit.refs++;
    return hit.value;
  }

  release(url) {
    const hit = this.cache.get(url);
    if (!hit) return;
    hit.refs--;
    if (hit.refs <= 0 && !hit.persistent) {
      if (hit.dispose) hit.dispose();
      this.cache.delete(url);
    }
  }

  /** Dispose everything not marked persistent (menu-return cleanup hook). */
  sweep() {
    for (const [url, hit] of [...this.cache]) {
      if (!hit.persistent && hit.refs <= 0) {
        if (hit.dispose) hit.dispose();
        this.cache.delete(url);
      }
    }
  }

  stats() {
    return { entries: this.cache.size, loaded: this.loaded, failed: this.failed };
  }
}
