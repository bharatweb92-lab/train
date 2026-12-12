/* UPDATE-03 I16 — IncrementalChunkBuilder
 * Drives ONE chunk build that is written as a generator of small work units (game.js buildWorldChunkUnits).
 * The generator yields after every unit:
 *     yield 'label'               → unit finished (label = unit kind, used for timing statistics)
 *     yield { wait: job }         → the next unit needs a worker result; the builder parks in state 'waiting'
 *                                   until job.done (the scheduler runs other chunks meanwhile)
 * and finally returns the finished chunk record.
 *
 * State machine:   queued → building ⇄ waiting → done
 *                        ↘ cancelled (window moved, route revision changed)   ↘ failed (exception)
 * A builder never runs two units at once and never runs after cancel(): cancel() calls generator.return() so
 * the build code's partial objects can be cleaned by the owner (onCancel hook in ChunkScheduler).
 * The clock is injectable for node unit tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_WORLD = root.BR3D_WORLD || {}; root.BR3D_WORLD.IncrementalChunkBuilder = api.IncrementalChunkBuilder; root.BR3D_WORLD.BUILDER_STATES = api.STATES; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const STATES = Object.freeze(['queued', 'building', 'waiting', 'done', 'cancelled', 'failed']);
  const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  class IncrementalChunkBuilder {
    /* opts: { key, pi, rev, start: () => generator, clock?, onUnit?(label, ms) } */
    constructor(opts) {
      this.key = opts.key; this.pi = opts.pi; this.rev = opts.rev;
      this._start = opts.start; this._clock = opts.clock || defaultClock; this._onUnit = opts.onUnit || null;
      this.state = 'queued';
      this.gen = null; this.job = null; this.result = null; this.error = null;
      this.units = 0; this.busyMs = 0; this.maxUnitMs = 0; this.maxUnitKind = ''; this.waitMs = 0;
      this.byKind = Object.create(null);
      this.tQueued = this._clock(); this.tStarted = 0; this.tDone = 0; this._tWait = 0;
      this.priority = 0; this.seq = 0;
    }
    get finished() { return this.state === 'done' || this.state === 'cancelled' || this.state === 'failed'; }
    runnable() {
      if (this.state === 'queued' || this.state === 'building') return true;
      if (this.state === 'waiting' && this.job && this.job.done) return true;
      return false;
    }
    /* run exactly one unit; returns the state afterwards. `urgent` = do not wait for workers: an outstanding job is
     * abandoned so the generator computes the result on the main thread (identical output, see game.js). */
    step(urgent) {
      if (this.finished) return this.state;
      if (this.state === 'waiting') {
        if (!this.job.done) {
          if (!urgent) return this.state;
          if (typeof this.job.abandon === 'function') this.job.abandon();
          else { this.job.done = true; this.job.ok = false; }
        }
        this.waitMs += this._clock() - this._tWait;
        this.job = null; this.state = 'building';
      }
      if (this.state === 'queued') { this.state = 'building'; this.tStarted = this._clock(); }
      if (!this.gen) {
        try { this.gen = this._start(); }
        catch (e) { return this._fail(e); }
      }
      const t0 = this._clock();
      let r;
      try { r = this.gen.next(); }
      catch (e) { this._account('error', this._clock() - t0); return this._fail(e); }
      const ms = this._clock() - t0;
      if (r.done) {
        this._account('attach', ms);
        this.result = r.value; this.state = 'done'; this.tDone = this._clock();
        return this.state;
      }
      const v = r.value;
      if (v && typeof v === 'object' && v.wait) {
        this._account(v.label || 'dispatch', ms);
        this.job = v.wait; this.state = 'waiting'; this._tWait = this._clock();
      } else this._account(typeof v === 'string' ? v : 'unit', ms);
      return this.state;
    }
    cancel(reason) {
      if (this.finished) return false;
      if (this.job && typeof this.job.cancel === 'function') { try { this.job.cancel(); } catch (e) {} }
      if (this.gen) { try { this.gen.return(undefined); } catch (e) {} }
      this.state = 'cancelled'; this.cancelReason = reason || 'cancelled'; this.tDone = this._clock();
      return true;
    }
    // finish synchronously (teleport into an unbuilt chunk with ?syncChunks, tests, legacy callers)
    drain() { let guard = 0; while (!this.finished && guard++ < 1e6) this.step(true); return this.state; }
    _account(kind, ms) {
      this.units++; this.busyMs += ms;
      if (ms > this.maxUnitMs) { this.maxUnitMs = ms; this.maxUnitKind = kind; }
      const k = this.byKind[kind] || (this.byKind[kind] = { n: 0, ms: 0, max: 0 });
      k.n++; k.ms += ms; if (ms > k.max) k.max = ms;
      if (this._onUnit) this._onUnit(kind, ms);
    }
    _fail(e) { this.state = 'failed'; this.error = e; this.tDone = this._clock(); if (this.gen) { try { this.gen.return(undefined); } catch (x) {} } return this.state; }
    // fraction of the expected work done (expectedMs = mean busy time of finished chunks) — loading progress
    progress(expectedMs) {
      if (this.state === 'done') return 1;
      if (this.state === 'queued') return 0;
      return Math.min(0.95, this.busyMs / Math.max(1, expectedMs || 80));
    }
  }
  return { IncrementalChunkBuilder, STATES };
});
