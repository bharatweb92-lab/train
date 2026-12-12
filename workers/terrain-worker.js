/* UPDATE-03 I16 — terrain noise worker.
 * Computes the five value-noise fields of every fine-terrain vertex of one chunk OFF the main thread:
 *   [k*5+0] n1  = fbm2(x/260+40, z/260, 3)     colour: soil patches / moisture
 *   [k*5+1] n2  = fbm2(x/90, z/90+9, 2)        colour: field rows
 *   [k*5+2] n3  = fbm2(x/55+7, z/55-3, 2)      colour: wet meadows
 *   [k*5+3] pt  = fbm2(x/170+31, z/170-17, 2)  colour: eroded laterite patches
 *   [k*5+4] hN  = fbm2(x/1400, z/1400, 4)      hill height AND rocky-highland colour (same expression)
 * The noise is a pure function of (x, z): this file runs the SAME algorithm as game.js (_nhRaw → vnoise → fbm2) in
 * float64 in the same JavaScript engine, so results are bit-identical to the main-thread fallback
 * (tests/u3/chunks.js compares them). Input and output are transferred typed arrays (no copies).
 * Messages:  in  { id, job:'noise', xz: Float64Array(2n) }   |  { cancel: id }
 *            out { id, ok:true, fields: Float64Array(5n), xz, ms }  |  { id, ok:false, error }  |  { id, cancelled:true } */
'use strict';
const _nhRaw = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
const NHC = 1 << 15, nhX = new Float64Array(NHC).fill(NaN), nhY = new Float64Array(NHC), nhV = new Float64Array(NHC);
function nh(x, y) {
  const i = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663)) & (NHC - 1);
  if (nhX[i] === x && nhY[i] === y) return nhV[i];
  const v = _nhRaw(x, y); nhX[i] = x; nhY[i] = y; nhV[i] = v; return v;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = nh(xi, yi), b = nh(xi + 1, yi), c = nh(xi, yi + 1), d = nh(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x, y, oct) {
  let s = 0, a = 0.5;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); x = x * 2.03 + 11.3; y = y * 2.03 + 5.7; a *= 0.5; }
  return s;
}
function noiseFields(xz) {
  const n = xz.length >> 1, out = new Float64Array(n * 5);
  for (let k = 0; k < n; k++) {
    const x = xz[k * 2], z = xz[k * 2 + 1], o = k * 5;
    out[o] = fbm2(x / 260 + 40, z / 260, 3);
    out[o + 1] = fbm2(x / 90, z / 90 + 9, 2);
    out[o + 2] = fbm2(x / 55 + 7, z / 55 - 3, 2);
    out[o + 3] = fbm2(x / 170 + 31, z / 170 - 17, 2);
    out[o + 4] = fbm2(x / 1400, z / 1400, 4);
  }
  return out;
}
// jobs are queued and started with setTimeout(0) so that a { cancel } message can overtake queued work
const queue = [], cancelled = new Set();
let busy = false;
function pump() {
  if (busy || !queue.length) return;
  busy = true;
  setTimeout(() => {
    const m = queue.shift();
    busy = false;
    if (cancelled.has(m.id)) { cancelled.delete(m.id); self.postMessage({ id: m.id, cancelled: true }); pump(); return; }
    try {
      if (m.job !== 'noise' || !(m.xz instanceof Float64Array)) throw new Error('bad job');
      const t0 = performance.now();
      const fields = noiseFields(m.xz);
      const ms = performance.now() - t0;
      self.postMessage({ id: m.id, ok: true, fields, xz: m.xz, ms }, [fields.buffer, m.xz.buffer]);
    } catch (e) { self.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) }); }
    pump();
  }, 0);
}
if (typeof module === 'undefined') {
  self.onmessage = (e) => {
    const m = e.data || {};
    if (m.cancel != null) { cancelled.add(m.cancel); return; }
    if (m.fail) { throw new Error('test-induced worker failure'); }   // tests/u3/chunks.js: worker failure fallback
    queue.push(m); pump();
  };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { noiseFields, fbm2 };
