/* UPDATE-03 I16 — ChunkResourceManager
 * 1. Disposal that PROTECTS SHARED RESOURCES. Chunks reference shared geometries (tree trunk / canopy / palm /
 *    bush, crowd bodies, road cars) and shared materials (environment water, terrain, foliage). Only per-chunk
 *    objects may be disposed. Shared objects are registered once with protect(); release() skips them and
 *    counts the skip (a non-zero count means a build path pushed a shared object into chunk.disposables).
 * 2. A BOUNDED LRU CACHE for worker results (terrain noise fields per chunk + route revision), so a chunk that
 *    re-enters the window (free camera, driving back) re-uses its fields instead of recomputing them. The cache
 *    is bounded by entry count AND bytes; evicted buffers are simply dropped (GC), never shared with a live mesh.
 * No THREE dependency: anything with dispose() is accepted. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_WORLD = root.BR3D_WORLD || {}; root.BR3D_WORLD.ChunkResourceManager = api.ChunkResourceManager; root.BR3D_WORLD.BoundedCache = api.BoundedCache; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  class BoundedCache {
    constructor(maxEntries, maxBytes) { this.maxEntries = maxEntries; this.maxBytes = maxBytes; this.map = new Map(); this.bytes = 0; this.hits = 0; this.misses = 0; this.evictions = 0; }
    get(key) {
      const e = this.map.get(key);
      if (!e) { this.misses++; return undefined; }
      this.map.delete(key); this.map.set(key, e);   // refresh LRU position
      this.hits++; return e.v;
    }
    set(key, v, bytes) {
      bytes = bytes || 0;
      if (bytes > this.maxBytes) return false;   // never cache an entry larger than the whole budget
      const old = this.map.get(key);
      if (old) { this.bytes -= old.b; this.map.delete(key); }
      this.map.set(key, { v, b: bytes }); this.bytes += bytes;
      while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
        const k = this.map.keys().next().value, e = this.map.get(k);
        this.map.delete(k); this.bytes -= e.b; this.evictions++;
      }
      return true;
    }
    delete(key) { const e = this.map.get(key); if (e) { this.bytes -= e.b; this.map.delete(key); } }
    clear() { this.map.clear(); this.bytes = 0; }
    get size() { return this.map.size; }
    stats() { return { entries: this.map.size, bytes: this.bytes, maxEntries: this.maxEntries, maxBytes: this.maxBytes, hits: this.hits, misses: this.misses, evictions: this.evictions }; }
  }
  class ChunkResourceManager {
    constructor(opts) {
      opts = opts || {};
      this._shared = new WeakSet(); this.sharedCount = 0;
      this.fieldCache = new BoundedCache(opts.cacheEntries || 12, opts.cacheBytes || 8 * 1048576);
      this.disposed = 0; this.protectedSkips = 0; this.released = 0; this.instanced = 0;
    }
    protect(...objs) { objs.flat().forEach(o => { if (o && typeof o === 'object' && !this._shared.has(o)) { this._shared.add(o); this.sharedCount++; } }); }
    isShared(o) { return !!o && this._shared.has(o); }
    // dispose one per-chunk object (geometry / instanced mesh); shared objects are never disposed
    disposeOne(o) {
      if (!o || typeof o.dispose !== 'function') return false;
      if (this._shared.has(o)) { this.protectedSkips++; return false; }
      o.dispose(); this.disposed++; return true;
    }
    /* release everything a chunk record owns. hooks lets the game remove its registrations
     * (treeChunks, distCull, smokePuffs) — the manager only owns the GPU-side disposal. */
    release(ch, hooks) {
      if (!ch) return;
      hooks = hooks || {};
      if (ch.group && ch.group.parent) ch.group.parent.remove(ch.group);
      (ch.imList || []).forEach(im => { if (hooks.instanced) hooks.instanced(im); if (this.disposeOne(im)) this.instanced++; });
      if (ch.crowd) { [ch.crowd.bodies, ch.crowd.heads].forEach(im => { if (this.disposeOne(im)) this.instanced++; }); ch.crowd = null; }
      (ch.disposables || []).forEach(g => this.disposeOne(g));
      if (ch.disposables) ch.disposables.length = 0;
      if (hooks.registrations) hooks.registrations(ch);
      this.released++;
    }
    stats() { return { shared: this.sharedCount, disposed: this.disposed, instancedDisposed: this.instanced, protectedSkips: this.protectedSkips, released: this.released, cache: this.fieldCache.stats() }; }
  }
  return { ChunkResourceManager, BoundedCache };
});
