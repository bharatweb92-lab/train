/**
 * EventBus — central publish/subscribe for system-to-system communication.
 * Systems never call each other directly across boundaries; they emit and
 * subscribe through this bus, keeping coupling low and systems testable.
 */
export class EventBus {
  constructor() {
    this._handlers = new Map();
    this._any = [];
  }

  /**
   * Subscribe to a topic.
   * @param {string} topic
   * @param {Function} handler (payload, topic)
   * @returns {Function} unsubscribe
   */
  on(topic, handler) {
    if (!this._handlers.has(topic)) this._handlers.set(topic, []);
    this._handlers.get(topic).push(handler);
    return () => this.off(topic, handler);
  }

  /** Subscribe to every topic (diagnostics, devtools). */
  onAny(handler) {
    this._any.push(handler);
    return () => {
      const i = this._any.indexOf(handler);
      if (i >= 0) this._any.splice(i, 1);
    };
  }

  off(topic, handler) {
    const list = this._handlers.get(topic);
    if (!list) return;
    const i = list.indexOf(handler);
    if (i >= 0) list.splice(i, 1);
  }

  emit(topic, payload) {
    this._any.forEach(h => {
      try { h(topic, payload); } catch (e) { console.error('[bus] listener error', e); }
    });
    const list = this._handlers.get(topic);
    if (!list) return;
    for (const h of [...list]) {
      try { h(payload, topic); } catch (e) { console.error(`[bus] handler error on "${topic}"`, e); }
    }
  }

  clear() {
    this._handlers.clear();
    this._any.length = 0;
  }
}

export const TOPICS = {
  BOOT_STAGE: 'boot:stage',
  BOOT_DONE: 'boot:done',
  ENGINE_ERROR: 'engine:error',
  ASSET_PROGRESS: 'asset:progress',
  ASSET_ERROR: 'asset:error',
  DATA_READY: 'data:ready',
  DATA_INVALID: 'data:invalid',
  SAVE_EXTERNAL: 'save:external',
  SAVE_IMPORTED: 'save:imported',
  SAVE_EXPORTED: 'save:exported',
  SAVE_CORRUPT: 'save:corrupt',
  LEGACY_READY: 'legacy:ready',
  PERF_SAMPLE: 'perf:sample'
};
