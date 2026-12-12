/* UPDATE-03 I16 — scenery geometry worker.
 * Computes the vertex normals of a chunk's fine-terrain mesh OFF the main thread with exactly the arithmetic of
 * three.js r128 BufferGeometry.computeVertexNormals() + normalizeNormals(): face normal = (C−B)×(A−B) in float64,
 * accumulated into a Float32Array per triangle corner (the same float32 rounding as normalAttribute.setXYZ), then
 * each normal multiplied by 1/length. Result is byte-identical to the main-thread path (tests/u3/chunks.js).
 * Messages:  in  { id, job:'normals', pos: Float32Array(3n), index: Uint16Array|Uint32Array }  |  { cancel: id }
 *            out { id, ok:true, normals: Float32Array(3n), pos, index, ms }  |  { id, ok:false, error } */
'use strict';
function vertexNormals(pos, index) {
  const nrm = new Float32Array(pos.length);
  for (let u = 0, n = index.length; u < n; u += 3) {
    const d = index[u], p = index[u + 1], m = index[u + 2];
    const ax = pos[d * 3], ay = pos[d * 3 + 1], az = pos[d * 3 + 2];
    const bx = pos[p * 3], by = pos[p * 3 + 1], bz = pos[p * 3 + 2];
    const sx = pos[m * 3], sy = pos[m * 3 + 1], sz = pos[m * 3 + 2];
    const cx = sx - bx, cy = sy - by, cz = sz - bz;          // c = C − B
    const hx = ax - bx, hy = ay - by, hz = az - bz;          // h = A − B
    const fx = cy * hz - cz * hy, fy = cz * hx - cx * hz, fz = cx * hy - cy * hx;   // c × h (Vector3.crossVectors)
    nrm[d * 3] = nrm[d * 3] + fx; nrm[d * 3 + 1] = nrm[d * 3 + 1] + fy; nrm[d * 3 + 2] = nrm[d * 3 + 2] + fz;
    nrm[p * 3] = nrm[p * 3] + fx; nrm[p * 3 + 1] = nrm[p * 3 + 1] + fy; nrm[p * 3 + 2] = nrm[p * 3 + 2] + fz;
    nrm[m * 3] = nrm[m * 3] + fx; nrm[m * 3 + 1] = nrm[m * 3 + 1] + fy; nrm[m * 3 + 2] = nrm[m * 3 + 2] + fz;
  }
  for (let e = 0, n = pos.length / 3; e < n; e++) {
    const x = nrm[e * 3], y = nrm[e * 3 + 1], z = nrm[e * 3 + 2];
    const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);   // normalize() = divideScalar(length || 1) = multiplyScalar(1/len)
    nrm[e * 3] = x * s; nrm[e * 3 + 1] = y * s; nrm[e * 3 + 2] = z * s;
  }
  return nrm;
}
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
      if (m.job !== 'normals' || !(m.pos instanceof Float32Array)) throw new Error('bad job');
      const t0 = performance.now();
      const normals = vertexNormals(m.pos, m.index);
      const ms = performance.now() - t0;
      self.postMessage({ id: m.id, ok: true, normals, pos: m.pos, index: m.index, ms }, [normals.buffer, m.pos.buffer, m.index.buffer]);
    } catch (e) { self.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) }); }
    pump();
  }, 0);
}
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof module === 'undefined') {
  self.onmessage = (e) => {
    const m = e.data || {};
    if (m.cancel != null) { cancelled.add(m.cancel); return; }
    queue.push(m); pump();
  };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { vertexNormals };
