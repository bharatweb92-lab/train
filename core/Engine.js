/**
 * Engine — central coordinator for the modular shell.
 *
 * Responsibilities: capability detection, system lifecycle (init → load →
 * update → pause → resume → dispose), global error reporting, and the
 * window.BR3D facade. The Engine coordinates systems; implementations live in
 * their own modules. The preserved legacy engine keeps its own render loop
 * until its Phase-4 extraction; the adapter reports its state through the bus.
 */
import { TOPICS } from './EventBus.js';

export const VERSION = '4.9.0';

export class Engine {
  /**
   * @param {import('./EventBus.js').EventBus} bus
   */
  constructor(bus) {
    this.bus = bus;
    /** @type {Map<string, {name:string, api:Object, order:number}>} */
    this.systems = new Map();
    this.started = false;
    this.paused = false;
    this.capabilities = null;
    this._errHandler = (e) => {
      // ignore benign resize/extension noise; surface real script errors
      if (e && e.message && /ResizeObserver|Script error/.test(e.message)) return;
      this.bus.emit(TOPICS.ENGINE_ERROR, { message: e.message, source: e.filename, line: e.lineno });
    };
  }

  /** WebGL / storage / worker capability detection. */
  detectCapabilities() {
    const canvas = document.createElement('canvas');
    let webgl = false, webgl2 = false;
    try {
      webgl = !!(canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
      webgl2 = !!canvas.getContext('webgl2');
    } catch (e) { webgl = false; }
    let storage = true;
    try { localStorage.setItem('__br3d_probe', '1'); localStorage.removeItem('__br3d_probe'); } catch (e) { storage = false; }
    this.capabilities = {
      webgl, webgl2,
      storage,
      workers: typeof Worker !== 'undefined',
      serviceWorker: 'serviceWorker' in navigator && (window.isSecureContext || location.hostname === 'localhost'),
      touch: (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window,
      dpr: window.devicePixelRatio || 1,
      memoryGb: navigator.deviceMemory || null
    };
    return this.capabilities;
  }

  /**
   * Register a system with lifecycle methods.
   * @param {{name:string, init?:Function, load?:Function, update?:Function,
   *           pause?:Function, resume?:Function, dispose?:Function}} system
   */
  register(system) {
    if (this.systems.has(system.name)) throw new Error(`Engine: duplicate system ${system.name}`);
    // Accept either {name, api:{...}} or a flat lifecycle object; fail fast when
    // no lifecycle method is present so integration bugs surface immediately.
    const api = system.api || system;
    const hasLifecycle = ['init', 'load', 'update', 'pause', 'resume', 'dispose'].some(k => typeof api[k] === 'function');
    if (!hasLifecycle) throw new Error(`Engine: system "${system.name}" exposes no lifecycle methods`);
    this.systems.set(system.name, { name: system.name, api, order: this.systems.size });
  }

  async start() {
    if (this.started) return;
    this.detectCapabilities();
    if (!this.capabilities.webgl) {
      this._showFatal('This device does not support WebGL, which Bharat Rail 3D needs to render the 3D world. Try a different browser or enable hardware acceleration.');
      throw new Error('Engine: WebGL unavailable');
    }
    if (!this.capabilities.storage) {
      console.warn('[engine] localStorage unavailable — progress will not persist this session');
    }
    window.addEventListener('error', this._errHandler);
    this.bus.emit(TOPICS.BOOT_STAGE, { stage: 'capabilities', caps: this.capabilities });
    for (const sys of this.systems.values()) {
      this.bus.emit(TOPICS.BOOT_STAGE, { stage: `init:${sys.name}` });
      if (sys.api.init) await sys.api.init(this);
    }
    for (const sys of this.systems.values()) {
      this.bus.emit(TOPICS.BOOT_STAGE, { stage: `load:${sys.name}` });
      if (sys.api.load) await sys.api.load(this);
    }
    this.started = true;
    this.bus.emit(TOPICS.BOOT_DONE, { systems: [...this.systems.keys()], version: VERSION });
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    for (const sys of this.systems.values()) if (sys.api.pause) sys.api.pause(this);
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    for (const sys of this.systems.values()) if (sys.api.resume) sys.api.resume(this);
  }

  dispose() {
    window.removeEventListener('error', this._errHandler);
    for (const sys of [...this.systems.values()].reverse()) {
      if (sys.api.dispose) { try { sys.api.dispose(this); } catch (e) { console.error(e); } }
    }
    this.systems.clear();
    this.started = false;
  }

  _showFatal(text) {
    const el = document.getElementById('loadScreen');
    if (el) {
      el.style.pointerEvents = 'auto';
      el.innerHTML = `<div class="ls-box"><div style="font-size:20px;font-weight:800;color:#f87171">Unable to start</div>
        <div style="font-size:13px;color:#e2e8f0;margin-top:8px">${text}</div></div>`;
    } else {
      alert(text);
    }
  }
}
