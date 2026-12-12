/* UPDATE-03 I16 — ChunkTaskQueue
 * Priority queue of incremental chunk builders (one task per chunk key). Lower priority value = more urgent.
 * The queue is small (≤ ~10 tasks: the streaming window plus a free-camera window), so a linear scan per pick
 * is cheaper and simpler than a heap and stays O(n) with n tiny.
 * Pure data structure: no THREE, no DOM — unit-tested in node (tests/u3/chunks-unit.js). */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_WORLD = root.BR3D_WORLD || {}; root.BR3D_WORLD.ChunkTaskQueue = api.ChunkTaskQueue; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  class ChunkTaskQueue {
    constructor() { this.tasks = new Map(); this._seq = 0; }
    get size() { return this.tasks.size; }
    has(key) { return this.tasks.has(key); }
    get(key) { return this.tasks.get(key); }
    add(key, task, priority) {
      if (this.tasks.has(key)) throw new Error('duplicate chunk task ' + key);
      task.priority = priority;
      task.seq = this._seq++;   // FIFO tie-break → deterministic pick order
      this.tasks.set(key, task);
      return task;
    }
    setPriority(key, priority) { const t = this.tasks.get(key); if (t) t.priority = priority; }
    remove(key) { const t = this.tasks.get(key); this.tasks.delete(key); return t || null; }
    values() { return Array.from(this.tasks.values()); }
    keys() { return Array.from(this.tasks.keys()); }
    // Most urgent task that can make progress right now. Normal ticks skip tasks
    // waiting on workers; an urgent tick may pick one so step(true) can abandon
    // the wait and build the chunk under the train on the main thread.
    pick(urgent = false) {
      let best = null;
      for (const t of this.tasks.values()) {
        if (!urgent && !t.runnable()) continue;
        if (!best || t.priority < best.priority || (t.priority === best.priority && t.seq < best.seq)) best = t;
      }
      return best;
    }
    // remove every task matching pred; returns the removed tasks (caller cancels / cleans them)
    removeWhere(pred) {
      const out = [];
      for (const [k, t] of Array.from(this.tasks.entries())) if (pred(t, k)) { this.tasks.delete(k); out.push(t); }
      return out;
    }
  }
  return { ChunkTaskQueue };
});
