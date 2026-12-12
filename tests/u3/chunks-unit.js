/* UPDATE-03 I16 — node unit tests for the streaming core (no browser):
 *   Q  ChunkTaskQueue        priority / FIFO tie-break / waiting tasks skipped
 *   B  IncrementalChunkBuilder  state machine, unit accounting, wait/abandon, cancel → generator finally, failure
 *   S  ChunkScheduler        budget checked before every unit, priorities, window cancel, revision token, retry/backoff
 *   R  ChunkResourceManager  shared resources never disposed, bounded LRU cache
 *   W  workers               terrain noise == game.js fbm2 (bit-exact), normals == three r128 computeVertexNormals (bit-exact),
 *                            WorkerChannel dead-worker fallback / cancel / timeout
 * Run: node tests/u3/chunks-unit.js   (writes docs/u3/chunks-unit.json) */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { ChunkTaskQueue } = require(path.join(ROOT, 'world/ChunkTaskQueue.js'));
const { IncrementalChunkBuilder } = require(path.join(ROOT, 'world/IncrementalChunkBuilder.js'));
const { ChunkScheduler, WorkerChannel } = require(path.join(ROOT, 'world/ChunkScheduler.js'));
const { ChunkResourceManager, BoundedCache } = require(path.join(ROOT, 'world/ChunkResourceManager.js'));
const { noiseFields } = require(path.join(ROOT, 'workers/terrain-worker.js'));
const { vertexNormals } = require(path.join(ROOT, 'workers/scenery-worker.js'));
const THREE = require(path.join(ROOT, 'core/vendor/three.r128.min.js'));

const results = []; let fails = 0;
function check(id, name, ok, detail) { results.push({ id, name, ok: !!ok, detail: detail == null ? '' : detail }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + id + ' ' + name + (detail != null ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }

// fake clock: every unit "costs" what the generator says
function fakeClock() { let t = 0; const c = () => t; c.add = (ms) => { t += ms; }; return c; }
function* unitsGen(clock, costs, log) { try { for (let i = 0; i < costs.length; i++) { clock.add(costs[i]); if (log) log.push(i); yield 'u' + i; } return { built: true }; } finally { if (log) log.push('finally'); } }

// ---------------------------------------------------------------- Q
{
  const q = new ChunkTaskQueue();
  const mk = (run) => ({ runnable: () => run });
  q.add('a', mk(true), 5); q.add('b', mk(true), 1); q.add('c', mk(false), 0); q.add('d', mk(true), 1);
  check('Q1', 'most urgent runnable task is picked (waiting task with prio 0 skipped)', q.pick() === q.get('b'));
  let dup = false; try { q.add('a', mk(true), 0); } catch (e) { dup = true; }
  check('Q2', 'duplicate key rejected; FIFO tie-break', dup && (q.remove('b'), q.pick() === q.get('d')));
  const rm = q.removeWhere(t => t.priority >= 5);
  check('Q3', 'removeWhere returns removed tasks', rm.length === 1 && !q.has('a') && q.size === 2);
  check('Q4', 'urgent pick includes the highest-priority waiting task so it can fall back to the main thread', q.pick(true) === q.get('c'));
}
// ---------------------------------------------------------------- B
{
  const clock = fakeClock(), log = [];
  const b = new IncrementalChunkBuilder({ key: 'k', pi: 0, rev: 1, clock, start: () => unitsGen(clock, [0.5, 2, 0.25], log) });
  const states = [];
  while (!b.finished) states.push(b.step());
  check('B1', 'queued → building → done; one unit per step; result returned', states.join(',') === 'building,building,building,done' && b.result.built && b.units === 4, states.join(','));
  check('B2', 'unit timing: busy 2.75 ms, max 2 ms (u1)', Math.abs(b.busyMs - 2.75) < 1e-9 && b.maxUnitMs === 2 && b.maxUnitKind === 'u1', { busy: b.busyMs, max: b.maxUnitMs, kind: b.maxUnitKind });
  const clock2 = fakeClock(), log2 = [];
  const b2 = new IncrementalChunkBuilder({ key: 'k2', pi: 0, rev: 1, clock: clock2, start: () => unitsGen(clock2, [1, 1, 1, 1], log2) });
  b2.step(); b2.step(); b2.cancel('window');
  check('B3', 'cancel() stops the generator (finally runs, no further units)', b2.state === 'cancelled' && log2.join(',') === '0,1,finally' && b2.step() === 'cancelled', log2.join(','));
  // wait / abandon
  const job = { done: false, ok: false, abandoned: false, abandon() { this.done = true; this.abandoned = true; } };
  let resumed = null;
  const b3 = new IncrementalChunkBuilder({ key: 'k3', pi: 0, rev: 1, clock: fakeClock(), start: function* () { yield { wait: job, label: 'dispatch' }; resumed = { ok: job.ok, ab: job.abandoned }; yield 'after'; return 1; } });
  b3.step();
  const parked = b3.state === 'waiting' && !b3.runnable() && b3.step() === 'waiting';
  b3.step(true);   // urgent: abandon → generator resumes and computes on the main thread
  check('B4', 'waiting builder is not runnable; urgent step abandons the job and resumes', parked && resumed && resumed.ab === true && resumed.ok === false, { parked, resumed });
  const b4 = new IncrementalChunkBuilder({ key: 'k4', pi: 0, rev: 1, clock: fakeClock(), start: function* () { yield 'a'; throw new Error('boom'); } });
  b4.step(); b4.step();
  check('B5', 'exception → failed state with error, never thrown to the caller', b4.state === 'failed' && /boom/.test(b4.error.message));
}
// ---------------------------------------------------------------- S
{
  const clock = fakeClock();
  const done = [], cancelled = [];
  const plans = { A: [1, 1, 1, 1, 1], B: [1, 1, 1], C: [0.5, 0.5] };
  const S = new ChunkScheduler({ clock, budgetMs: 3, start: (t) => unitsGen(clock, plans[t.key]), onDone: (t) => done.push(t.key), onCancel: (t) => cancelled.push(t.key) });
  S.sync([{ key: 'A', pi: 0, prio: 10 }, { key: 'B', pi: 1, prio: 0 }]);
  const r1 = S.tick();
  check('S1', 'budget checked before each unit: 3 ms budget → 3 units of 1 ms, most urgent chunk (B) first', r1.units === 3 && done.join() === '' && Math.abs(r1.ms - 3) < 1e-9, r1);
  const r2 = S.tick();
  check('S2', 'B finishes (attach unit), A continues next', done[0] === 'B' && r2.units >= 1, { done, r2 });
  S.sync([{ key: 'C', pi: 2, prio: 0 }]);   // window moved: A no longer wanted
  check('S3', 'chunk leaving the window is cancelled and cleaned', cancelled.indexOf('A') >= 0 && !S.queue.has('A') && S.queue.has('C'));
  S.sync([{ key: 'C', pi: 2, prio: 0 }, { key: 'A', pi: 0, prio: 1 }]);
  S.bumpRevision('reroute');
  check('S4', 'revision bump cancels every in-flight build', S.pending === 0 && cancelled.filter(k => k === 'C').length === 1 && S.rev === 2);
  // budget overshoot: never a whole chunk. (a) a unit of a kind whose cost is not predictable yet can overshoot by at
  // most that one unit; (b) once the kind's cost is known the scheduler does not start a unit that would overrun;
  // (c) progress guarantee: a unit longer than the whole budget still runs (one per frame), so nothing starves.
  function* kindsGen(clock, costs, labels) { for (let i = 0; i < costs.length; i++) { clock.add(costs[i]); yield labels[i]; } return { built: true }; }
  const S2 = new ChunkScheduler({ clock, budgetMs: 3, start: () => kindsGen(clock, [1, 1, 2.5, 1], ['a', 'b', 'c', 'd']), onDone: () => {} });
  S2.sync([{ key: 'X', pi: 0, prio: 0 }]);
  const r3 = S2.tick();
  check('S5a', 'unpredicted unit kind: overshoot ≤ one unit (1+1+2.5 ms under a 3 ms budget → 3 units, 4.5 ms)', r3.units === 3 && Math.abs(r3.ms - 4.5) < 1e-9, r3);
  const S5b = new ChunkScheduler({ clock, budgetMs: 3, start: () => kindsGen(clock, [1, 2.5, 2.5, 2.5, 2.5, 1], ['plan', 'rows', 'rows', 'rows', 'rows', 'attach']), onDone: () => {} });
  S5b.sync([{ key: 'Y', pi: 0, prio: 0 }]);
  const f1 = S5b.tick(), f2 = S5b.tick(), f3 = S5b.tick();
  check('S5b', 'learned unit cost: 2.5 ms "rows" units are not started when they would overrun the 3 ms budget (frames ≤ budget after the first rows unit)', f2.units === 1 && f3.units === 1 && f2.ms <= 3 && f3.ms <= 3 && S5b.stats().predictedStops >= 2, { f1, f2, f3, predictedStops: S5b.stats().predictedStops });
  const S5c = new ChunkScheduler({ clock, budgetMs: 3, start: () => kindsGen(clock, [5, 5, 5], ['big', 'big', 'big']), onDone: () => {} });
  S5c.sync([{ key: 'Z', pi: 0, prio: 0 }]);
  const g = [S5c.tick(), S5c.tick(), S5c.tick(), S5c.tick()];   // 3 × 5 ms units + the final step that returns the chunk
  check('S5c', 'progress guarantee: units longer than the budget run one per frame (no starvation); chunk completes', g.every(x => x.units === 1) && g[3].done === 1 && S5c.pending === 0, g);
  // failure: retry once main-only, then backoff
  let starts = 0; const fails2 = [];
  const S3 = new ChunkScheduler({ clock, budgetMs: 50, start: (t) => { starts++; const mo = t.ctx.mainOnly; return (function* () { yield 'a'; if (!mo || starts < 99) throw new Error('fail' + starts); return {}; })(); }, onDone: () => {}, onFail: (t, e, n) => fails2.push(n) });
  S3.sync([{ key: 'F', pi: 0, prio: 0 }]); S3.tick();
  const afterFirst = S3.failed.get('F');
  S3.sync([{ key: 'F', pi: 0, prio: 0 }]);
  const retried = S3.queue.get('F');
  const retryMainOnly = !!(retried && retried.ctx.mainOnly);
  S3.tick();
  S3.sync([{ key: 'F', pi: 0, prio: 0 }]);
  check('S6', 'failed build: immediate main-thread-only retry, then 5 s backoff (no retry storm)', afterFirst && afterFirst.n === 1 && retryMainOnly && fails2.join() === '1,2' && !S3.queue.has('F'), { fails: fails2, retryMainOnly });
  clock.add(5001); S3.sync([{ key: 'F', pi: 0, prio: 0 }]);
  check('S7', 'after the backoff the chunk is queued again', S3.queue.has('F'));
  // waiting tasks: scheduler runs other chunks meanwhile, returns early when all wait
  const j = { done: false };
  const S4 = new ChunkScheduler({ clock, budgetMs: 3, start: (t) => (t.key === 'W' ? (function* () { yield { wait: j }; yield 'x'; return {}; })() : unitsGen(clock, [0.4, 0.4])), onDone: () => {} });
  S4.sync([{ key: 'W', pi: 0, prio: 0 }, { key: 'N', pi: 1, prio: 5 }]);
  const r4 = S4.tick();
  const r5 = S4.tick();
  check('S8', 'chunk waiting for a worker never blocks: other chunks run, idle tick returns immediately', S4.queue.has('W') && !S4.queue.has('N') && r5.units === 0, { r4, r5 });
  j.done = true; S4.tick();
  check('S9', 'worker result arrives → waiting chunk completes', S4.pending === 0);
  const urgentJob = { done: false, ok: false, abandoned: false, abandon() { this.done = true; this.abandoned = true; } };
  let fallbackRan = false;
  const SU = new ChunkScheduler({ clock, budgetMs: 3, start: () => (function* () {
    yield { wait: urgentJob }; fallbackRan = true; yield 'main-fallback'; return { urgent: true };
  })(), onDone: () => {} });
  SU.sync([{ key: 'URGENT', pi: 0, prio: 0 }]);
  SU.tick();
  const parkedUrgent = SU.queue.get('URGENT').state === 'waiting' && !fallbackRan;
  const grace1 = SU.tick(3, true), grace2 = SU.tick(3, true);
  const waitedWithoutWork = grace1.units === 0 && grace2.units === 0 && grace1.waitingGrace && grace2.waitingGrace && !urgentJob.abandoned;
  SU.tick(3, true);
  check('S10', 'urgent scheduler gives a worker two idle grace ticks, then abandons a late wait and completes its main-thread fallback', parkedUrgent && waitedWithoutWork && urgentJob.abandoned && fallbackRan && SU.pending === 0, { parkedUrgent, waitedWithoutWork, abandoned: urgentJob.abandoned, fallbackRan });
  const urgentDone = [];
  const SU2 = new ChunkScheduler({ clock, budgetMs: 11, start: () => unitsGen(clock, [1]), onDone: t => urgentDone.push(t.key) });
  SU2.sync([{ key: 'BACKGROUND', pi: 2, prio: 5 }, { key: 'URGENT_A', pi: 0, prio: 0 }, { key: 'URGENT_B', pi: 1, prio: 0 }]);
  const urgentStop = SU2.tick(11, true);
  const keptBackground = SU2.queue.has('BACKGROUND') && !SU2.queue.has('URGENT_A') && !SU2.queue.has('URGENT_B');
  SU2.tick(3, false);
  check('S11', 'urgent tick finishes same-priority urgent chunks but leaves background work for a later frame', urgentDone.join(',') === 'URGENT_A,URGENT_B,BACKGROUND' && urgentStop.done === 2 && keptBackground && urgentStop.ms <= 3, { urgentStop, keptBackground, urgentDone });
}
// ---------------------------------------------------------------- R
{
  const R = new ChunkResourceManager();
  let disposed = [];
  const mk = (n) => ({ n, dispose() { disposed.push(n); } });
  const shared = mk('sharedGeo'), own = mk('ownGeo'), im = mk('im'), crowdB = mk('cb'), crowdH = mk('ch');
  R.protect(shared, [mk('x')]);
  let removedIm = 0, regs = 0;
  R.release({ group: null, imList: [im], disposables: [own, shared], crowd: { bodies: crowdB, heads: crowdH } }, { instanced: () => removedIm++, registrations: () => regs++ });
  check('R1', 'release disposes per-chunk objects, never a protected shared one (skip counted)', disposed.sort().join() === 'cb,ch,im,ownGeo' && R.protectedSkips === 1 && removedIm === 1 && regs === 1, { disposed, skips: R.protectedSkips });
  const C = new BoundedCache(3, 100);
  C.set('a', 1, 30); C.set('b', 2, 30); C.set('c', 3, 30); C.get('a'); C.set('d', 4, 30);
  check('R2', 'LRU cache bounded by entries (3): least recently used (b) evicted', C.size === 3 && C.get('b') === undefined && C.get('a') === 1);
  C.set('e', 5, 90);
  check('R3', 'cache bounded by bytes (100)', C.bytes <= 100 && C.get('e') === 5 && C.size === 1, C.stats());
  check('R4', 'entry larger than the whole budget is not cached', C.set('huge', 6, 101) === false && C.get('huge') === undefined);
}
// ---------------------------------------------------------------- W
{
  // reference fbm2 = the code in core/legacy/game.js (extracted textually, so the test follows the game source)
  const src = fs.readFileSync(path.join(ROOT, 'core/legacy/game.js'), 'utf8');
  const a = src.indexOf('  const _nhRaw = '), b = src.indexOf('  // Route bounds & coarse samples');
  const ref = new Function(src.slice(a, b) + '\nreturn fbm2;')();
  const n = 4000, xz = new Float64Array(n * 2);
  let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < n; i++) { xz[i * 2] = (rnd() - 0.5) * 400000; xz[i * 2 + 1] = (rnd() - 0.5) * 400000; }
  const F = noiseFields(xz);
  let bad = 0;
  for (let k = 0; k < n; k++) {
    const x = xz[k * 2], z = xz[k * 2 + 1];
    const exp = [ref(x / 260 + 40, z / 260, 3), ref(x / 90, z / 90 + 9, 2), ref(x / 55 + 7, z / 55 - 3, 2), ref(x / 170 + 31, z / 170 - 17, 2), ref(x / 1400, z / 1400, 4)];
    for (let f = 0; f < 5; f++) if (!Object.is(F[k * 5 + f], exp[f])) bad++;
  }
  check('W1', 'terrain worker noise fields are bit-identical to game.js fbm2 (4000 vertices × 5 fields)', bad === 0, { mismatches: bad });
  // normals vs three r128
  const nC = 74, nR = 120, pos = new Float32Array(nC * nR * 3);
  for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) { const i = r * nC + c; pos[i * 3] = c * 14 + rnd(); pos[i * 3 + 1] = Math.sin(r * 0.3) * 20 * rnd(); pos[i * 3 + 2] = r * 14 + rnd(); }
  const idx = []; for (let r = 0; r < nR - 1; r++) for (let c = 0; c < nC - 1; c++) { const i0 = r * nC + c, i1 = i0 + 1, i2 = i0 + nC, i3 = i2 + 1; if ((r * 7 + c) % 53 === 0) continue; idx.push(i0, i2, i1, i1, i2, i3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3)); g.setIndex(idx); g.computeVertexNormals();
  const mine = vertexNormals(pos, Uint16Array.from(idx));
  const A = new Uint8Array(g.attributes.normal.array.buffer), B2 = new Uint8Array(mine.buffer);
  let nb = 0; for (let i = 0; i < A.length; i++) if (A[i] !== B2[i]) nb++;
  check('W2', 'scenery worker normals are byte-identical to three r128 computeVertexNormals (8880 vertices)', A.length === B2.length && nb === 0, { differingBytes: nb });
  // WorkerChannel with fake workers
  const dead = new WorkerChannel('x', { create: () => { throw new Error('no workers'); } });
  const j1 = dead.run({ job: 'noise' });
  check('W3', 'unavailable worker → jobs complete immediately with ok:false (main-thread fallback)', !dead.available && j1.done && !j1.ok);
  const posted = [];
  const fake = { postMessage(m) { posted.push(m); }, terminate() { this.t = true; } };
  const clock = fakeClock();
  const ch = new WorkerChannel('x', { create: () => fake, clock, timeoutMs: 1000 });
  const j2 = ch.run({ job: 'noise' }), j3 = ch.run({ job: 'noise' });
  fake.onmessage({ data: { id: j2.id, ok: true, ms: 3, fields: [1] } });
  j3.cancel();
  fake.onmessage({ data: { id: j3.id, ok: true, ms: 9 } });   // late result after cancel is dropped
  check('W4', 'results routed by id; cancel sends {cancel}; late result dropped', j2.done && j2.ok && j2.data.fields[0] === 1 && j3.cancelled && !j3.ok && posted.some(m => m.cancel === j3.id) && ch.st.workerMs === 3);
  const j4 = ch.run({ job: 'noise' }); clock.add(1001); ch.poll();
  const j5 = ch.run({ job: 'noise' }); clock.add(1001); ch.poll();
  check('W5', 'timeouts fail the job; 2 timeouts → worker marked dead and terminated', j4.done && !j4.ok && j5.failed && !ch.available && fake.t === true, ch.stats());
  const fake2 = { postMessage() {}, terminate() {} };
  const ch2 = new WorkerChannel('y', { create: () => fake2 });
  const j6 = ch2.run({ job: 'noise' });
  fake2.onerror({ message: 'crash', preventDefault() {} });
  check('W6', 'worker error → pending jobs fail (caller computes on main thread), later jobs fail fast', j6.done && j6.failed && !ch2.available && ch2.run({}).done);
}
const out = { suite: 'u3-chunks-unit', when: new Date().toISOString(), pass: results.length - fails, fail: fails, results };
fs.mkdirSync(path.join(ROOT, 'docs/u3'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs/u3/chunks-unit.json'), JSON.stringify(out, null, 1));
console.log(fails ? `FAILED ${fails}/${results.length}` : `ALL ${results.length} CHUNK UNIT CHECKS PASS`);
process.exit(fails ? 1 : 0);
