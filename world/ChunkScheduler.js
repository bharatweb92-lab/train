/* UPDATE-03 I16 — ChunkScheduler (+ WorkerChannel)
 * Streams world chunks without long main-thread stalls:
 *   • every chunk build is an IncrementalChunkBuilder (generator of small units, ≈1 ms each);
 *   • tick(budget) runs units of the most urgent runnable chunk and checks the per-frame budget BEFORE every unit
 *     (2–4 ms while driving), so one frame never pays for a whole 85–95 ms chunk any more;
 *   • priorities come from the game (distance along the line, direction of travel, predicted position, free camera);
 *   • a route REVISION token cancels every in-flight build when the route is rebuilt (stale work never lands);
 *   • chunks that leave the window are cancelled and their partial objects cleaned (onCancel);
 *   • a failed build is retried once on the main thread only (no workers), then parked with a cooldown — never a
 *     retry storm, never an exception into the render loop.
 * WorkerChannel wraps one dedicated worker: typed-array transfer, per-job cancel, timeout, and a dead-worker
 * fallback (every outstanding and future job reports ok:false and the caller computes on the main thread).
 * No THREE / DOM dependency (clock and Worker factory are injectable) → node unit tests in tests/u3/chunks-unit.js. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.BR3D_WORLD = root.BR3D_WORLD || {}; root.BR3D_WORLD.ChunkScheduler = api.ChunkScheduler; root.BR3D_WORLD.WorkerChannel = api.WorkerChannel; }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const W = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? { ChunkTaskQueue: require('./ChunkTaskQueue.js').ChunkTaskQueue, IncrementalChunkBuilder: require('./IncrementalChunkBuilder.js').IncrementalChunkBuilder }
    : root.BR3D_WORLD;
  const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const ring = (arr, v, n) => { arr.push(v); if (arr.length > n) arr.shift(); };
  const pct = (arr, p) => { if (!arr.length) return null; const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)]; };
  const r2 = v => (v == null || !isFinite(v)) ? null : Math.round(v * 100) / 100;
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

  // ------------------------------------------------------------------ WorkerChannel
  class WorkerChannel {
    /* opts: { name, timeoutMs, create(url) → Worker, clock } */
    constructor(url, opts) {
      opts = opts || {};
      this.name = opts.name || url; this.timeoutMs = opts.timeoutMs || 10000; this._clock = opts.clock || defaultClock;
      this.pending = new Map(); this._id = 1;
      this.st = { jobs: 0, ok: 0, failed: 0, cancelled: 0, abandoned: 0, timeouts: 0, workerMs: 0, bytesOut: 0 };
      this.dead = false; this.deadReason = '';
      try {
        const create = opts.create || (u => new Worker(u));
        if (!opts.create && typeof Worker === 'undefined') throw new Error('Worker unsupported');
        this.w = create(url);
        this.w.onmessage = (e) => this._onMessage(e.data || {});
        this.w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); this._kill('error: ' + ((e && e.message) || 'worker error')); };
      } catch (e) { this.w = null; this.dead = true; this.deadReason = 'unavailable: ' + (e && e.message || e); }
    }
    get available() { return !this.dead; }
    run(msg, transfer, bytes) {
      const job = { id: this._id++, done: false, ok: false, data: null, ms: 0, t0: this._clock(), failed: false };
      const self = this;
      job.abandon = function () { if (job.done) return; job.done = true; job.ok = false; job.abandoned = true; self.st.abandoned++; self._cancelRemote(job.id); };
      job.cancel = function () { if (job.done) return; job.done = true; job.ok = false; job.cancelled = true; self.st.cancelled++; self._cancelRemote(job.id); };
      this.st.jobs++;
      if (this.dead) { job.done = true; job.failed = true; this.st.failed++; return job; }
      this.pending.set(job.id, job);
      msg.id = job.id;
      this.st.bytesOut += bytes || 0;
      try { this.w.postMessage(msg, transfer || []); }
      catch (e) { this._kill('postMessage: ' + (e && e.message || e)); }
      return job;
    }
    _cancelRemote(id) { this.pending.delete(id); if (this.w && !this.dead) { try { this.w.postMessage({ cancel: id }); } catch (e) {} } }
    _onMessage(m) {
      const job = this.pending.get(m.id);
      if (!job) return;           // cancelled / abandoned / timed out: the late result is dropped
      this.pending.delete(m.id);
      if (m.cancelled) { job.done = true; job.ok = false; return; }
      job.done = true; job.ok = !!m.ok; job.data = m; job.ms = +m.ms || 0;
      if (job.ok) { this.st.ok++; this.st.workerMs += job.ms; } else { job.failed = true; this.st.failed++; }
    }
    // called once per scheduler tick: time out stuck jobs (2 timeouts → the worker is considered dead)
    poll() {
      if (!this.pending.size) return;
      const now = this._clock();
      for (const job of Array.from(this.pending.values())) {
        if (now - job.t0 > this.timeoutMs) {
          this.pending.delete(job.id); job.done = true; job.ok = false; job.failed = true; this.st.timeouts++; this.st.failed++;
          if (this.st.timeouts >= 2) this._kill('timeouts');
        }
      }
    }
    _kill(reason) {
      if (this.dead && !this.w) return;
      this.dead = true; this.deadReason = reason;
      for (const job of this.pending.values()) { job.done = true; job.ok = false; job.failed = true; this.st.failed++; }
      this.pending.clear();
      try { if (this.w) this.w.terminate(); } catch (e) {}
      this.w = null;
    }
    terminate() { this._kill('terminated'); }
    stats() { return Object.assign({ name: this.name, available: !this.dead, deadReason: this.deadReason || null, pending: this.pending.size }, this.st, { workerMs: r2(this.st.workerMs) }); }
  }

  // ------------------------------------------------------------------ ChunkScheduler
  class ChunkScheduler {
    /* opts: { budgetMs, clock, start(task) → generator, onDone(task), onCancel(task), onFail(task, err, n), channels: [WorkerChannel] } */
    constructor(opts) {
      this.o = opts; this._clock = opts.clock || defaultClock;
      this.budgetMs = opts.budgetMs || 3;
      this.queue = new W.ChunkTaskQueue();
      this.rev = 1;
      this.failed = new Map();        // key → { n, until }
      this.cost = Object.create(null);   // unit kind → EMA ms (next-unit cost prediction)
      this.channels = opts.channels || [];
      this.m = {
        frames: 0, framesWithWork: 0, units: 0, busyMs: 0, maxFrameMs: 0, maxUnitMs: 0, maxUnitKind: '',
        completed: 0, cancelled: 0, failures: 0, retries: 0, revisions: 0, overBudgetFrames: 0, predictedStops: 0,
        frameMs: [], completeMs: [], chunkBusyMs: [], unitMs: [], uploadMs: [], byKind: Object.create(null), lastTickMs: 0, worst: []
      };
    }
    get pending() { return this.queue.size; }
    bumpRevision(reason) {
      this.rev++; this.m.revisions++;
      this.queue.removeWhere(() => true).forEach(t => this._cancel(t, 'revision:' + (reason || '')));
      this.failed.clear();
      return this.rev;
    }
    /* wanted: [{ key, pi, prio }] (only chunks that are NOT built yet). Tasks for keys no longer wanted are cancelled. */
    sync(wanted) {
      const want = new Map();
      wanted.forEach(w => want.set(w.key, w));
      this.queue.removeWhere(t => !want.has(t.key) || t.rev !== this.rev || t.pi !== want.get(t.key).pi).forEach(t => this._cancel(t, 'window'));
      const now = this._clock();
      wanted.forEach(w => {
        const t = this.queue.get(w.key);
        if (t) { t.priority = w.prio; return; }
        const f = this.failed.get(w.key);
        if (f && now < f.until) return;   // cooling down after repeated failures
        this._enqueue(w, f ? f.n : 0);
      });
    }
    _enqueue(w, attempts) {
      const self = this;
      const task = new W.IncrementalChunkBuilder({
        key: w.key, pi: w.pi, rev: this.rev, clock: this._clock,
        start: () => self.o.start(task),
        onUnit: (kind, ms) => {
          const m = self.m; m.units++;
          if (ms > 4) { m.worst.push({ key: w.key, kind, unit: task.units, ms: r2(ms) }); m.worst.sort((a, b) => b.ms - a.ms); if (m.worst.length > 12) m.worst.length = 12; }
          if (ms > m.maxUnitMs) { m.maxUnitMs = ms; m.maxUnitKind = kind; }
          ring(m.unitMs, ms, 2000);
          const k = m.byKind[kind] || (m.byKind[kind] = { n: 0, ms: 0, max: 0 });
          k.n++; k.ms += ms; if (ms > k.max) k.max = ms;
          // cost model for the next unit (kept across metric resets): EMA per kind, outliers (GC pauses) clipped
          const c = self.cost[kind];
          self.cost[kind] = c == null ? ms : c * 0.8 + Math.min(ms, 3 * c + 0.5) * 0.2;
          task.lastKind = kind;
        }
      });
      task.ctx = { attempts, mainOnly: attempts > 0 };
      this.queue.add(w.key, task, w.prio);
      return task;
    }
    _cancel(task, reason) {
      if (task.cancel(reason)) { this.m.cancelled++; try { if (this.o.onCancel) this.o.onCancel(task); } catch (e) {} }
    }
    /* one frame of streaming work. budgetMs is checked BEFORE every unit. urgent=true never waits for workers. */
    tick(budgetMs, urgent) {
      const requested = budgetMs != null ? budgetMs : this.budgetMs;
      this.channels.forEach(c => c.poll());
      const t0 = this._clock(); let units = 0, done = 0; const m0 = this.m;
      const firstUrgent = urgent ? this.queue.pick(true) : null;
      const urgentPrio = firstUrgent ? firstUrgent.priority : null;
      // A running worker is usually close to done by the time scenery reaches its
      // terrain stage. Give it two frames while background work uses the normal
      // driving budget, rather than immediately duplicating the job and discarding MB
      // of typed-array transfers. On the third late frame, abandon it deterministically.
      const urgentWaiting = !!(firstUrgent && !firstUrgent.runnable());
      if (firstUrgent) firstUrgent._urgentWaits = urgentWaiting ? (firstUrgent._urgentWaits || 0) + 1 : 0;
      const waitingGrace = urgentWaiting && firstUrgent._urgentWaits <= 2;
      const stepUrgent = !!urgent && !waitingGrace;
      const budget = waitingGrace ? Math.min(requested, this.budgetMs) : requested;
      while (this.queue.size) {
        const el = this._clock() - t0;
        if (el >= budget) break;                           // ← budget check before each unit
        const task = this.queue.pick(stepUrgent);
        if (!task) break;                                  // everything is waiting for workers
        // predicted cost of this task's next unit (consecutive units are usually the same kind: terrain rows,
        // clusters, …); skip it if it would overrun the remaining budget. The first unit of a frame always runs.
        if (units > 0 && task.lastKind) { const c = this.cost[task.lastKind]; if (c != null && el + Math.min(c, budget) > budget) { m0.predictedStops++; break; } }
        if (task.rev !== this.rev) { this.queue.remove(task.key); this._cancel(task, 'revision'); continue; }
        const st = task.step(stepUrgent);
        units++;
        if (st === 'done') {
          this.queue.remove(task.key); this._done(task); done++;
          // Do not spend the rest of an urgent frame on background chunks after the
          // missing highest-priority chunk(s) land: rendering and first GPU upload
          // need that time. Other tasks at the same urgent priority still finish first.
          if (stepUrgent && task.priority === urgentPrio) {
            const next = this.queue.pick(true);
            if (!next || next.priority !== urgentPrio) break;
          }
        } else if (st === 'failed') { this.queue.remove(task.key); this._failed(task); }
      }
      const ms = this._clock() - t0, m = this.m;
      m.frames++; m.lastTickMs = ms;
      if (units) { m.framesWithWork++; m.busyMs += ms; ring(m.frameMs, ms, 600); if (ms > m.maxFrameMs) m.maxFrameMs = ms; if (ms > budget + 2) m.overBudgetFrames++; }
      return { ms, units, done, waitingGrace };
    }
    // run everything (or the given keys) to completion now — legacy synchronous callers and tests
    flush(keys) {
      const sel = keys ? this.queue.values().filter(t => keys.indexOf(t.key) >= 0) : this.queue.values();
      sel.sort((a, b) => a.priority - b.priority || a.seq - b.seq).forEach(task => {
        task.drain();
        this.queue.remove(task.key);
        if (task.state === 'done') this._done(task); else if (task.state === 'failed') this._failed(task);
      });
    }
    _done(task) {
      const m = this.m; m.completed++;
      ring(m.completeMs, task.tDone - task.tQueued, 200); ring(m.chunkBusyMs, task.busyMs, 200);
      this.failed.delete(task.key);
      this.o.onDone(task);
    }
    _failed(task) {
      const m = this.m; m.failures++;
      try { if (this.o.onCancel) this.o.onCancel(task); } catch (e) {}
      const prev = this.failed.get(task.key), n = (prev ? prev.n : 0) + 1;
      // first failure: immediate main-thread-only retry; afterwards back off (5 s, 10 s, …) — no retry storm
      this.failed.set(task.key, { n, until: n === 1 ? 0 : this._clock() + 5000 * (n - 1) });
      if (n === 1) m.retries++;
      try { if (this.o.onFail) this.o.onFail(task, task.error, n); } catch (e) {}
    }
    noteUpload(ms) { if (isFinite(ms) && ms >= 0) ring(this.m.uploadMs, ms, 200); }
    expectedChunkMs() { const a = this.m.chunkBusyMs; return a.length ? mean(a) : 80; }
    // compact per-frame view (PERF overlay line "chunk tasks …", see core/PerformanceProfiler.js format())
    statsLite() {
      const m = this.m;
      return {
        queued: this.queue.size, rev: this.rev, completed: m.completed, cancelled: m.cancelled, failures: m.failures,
        unitAvgMs: r2(mean(m.unitMs)), unitMaxMs: r2(m.maxUnitMs), unitMaxKind: m.maxUnitKind,
        frameMaxMs: r2(m.maxFrameMs), frameP95Ms: r2(pct(m.frameMs, 0.95)), lastTickMs: r2(m.lastTickMs), budgetMs: this.budgetMs,
        workers: this.channels.map(c => c.name + ':' + (c.available ? 'on' : 'off')).join(' '),
        workerMs: r2(this.channels.reduce((s, c) => s + c.st.workerMs, 0))
      };
    }
    stats() {
      const m = this.m, kinds = {};
      Object.keys(m.byKind).forEach(k => { const e = m.byKind[k]; kinds[k] = { n: e.n, avg: r2(e.ms / e.n), max: r2(e.max), tot: r2(e.ms) }; });
      const mx = a => (a.length ? Math.max.apply(null, a) : null);
      return {
        budgetMs: this.budgetMs, rev: this.rev, pending: this.queue.size,
        tasks: this.queue.values().map(t => ({ key: t.key, pi: t.pi, state: t.state, prio: r2(t.priority), units: t.units, busyMs: r2(t.busyMs) })),
        frames: m.frames, framesWithWork: m.framesWithWork, overBudgetFrames: m.overBudgetFrames, predictedStops: m.predictedStops,
        costModel: Object.keys(this.cost).reduce((o, k) => { o[k] = r2(this.cost[k]); return o; }, {}),
        blocking: { totalMs: r2(m.busyMs), frameAvg: r2(mean(m.frameMs)), frameP95: r2(pct(m.frameMs, 0.95)), frameMax: r2(m.maxFrameMs) },
        units: { n: m.units, avg: r2(mean(m.unitMs)), p95: r2(pct(m.unitMs, 0.95)), p99: r2(pct(m.unitMs, 0.99)), max: r2(m.maxUnitMs), maxKind: m.maxUnitKind, byKind: kinds, over4ms: m.worst.slice() },
        chunks: { completed: m.completed, cancelled: m.cancelled, failures: m.failures, retries: m.retries, revisions: m.revisions,
          mainThreadAvg: r2(mean(m.chunkBusyMs)), mainThreadMax: r2(mx(m.chunkBusyMs)),
          completionAvg: r2(mean(m.completeMs)), completionP95: r2(pct(m.completeMs, 0.95)), completionMax: r2(mx(m.completeMs)) },
        upload: { samples: m.uploadMs.length, avg: r2(mean(m.uploadMs)), max: r2(mx(m.uploadMs)), note: 'render-time excess of frames in which a finished chunk became visible (GPU buffer upload estimate)' },
        workers: this.channels.map(c => c.stats()),
        failedKeys: Array.from(this.failed.entries()).map(([k, f]) => ({ key: k, n: f.n }))
      };
    }
  }
  return { ChunkScheduler, WorkerChannel };
});
