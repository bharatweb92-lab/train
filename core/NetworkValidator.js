/**
 * NetworkValidator — runs the graph-worker reachability check for the
 * 139-station network. Used at boot with ?validate=1 and by the test suite.
 * Falls back to an inline BFS when Worker support is missing.
 */
export async function validateNetwork(config) {
  const n = config.data.network;
  const payload = { nodes: n.nodes, edges: n.edges };
  if (typeof Worker === 'undefined') return validateInline(payload);
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker('./workers/graph-worker.js');
    } catch (e) {
      resolve(validateInline(payload));
      return;
    }
    const timer = setTimeout(() => { worker.terminate(); resolve(validateInline(payload)); }, 8000);
    worker.onmessage = (e) => {
      clearTimeout(timer);
      worker.terminate();
      resolve({ ...e.data, source: 'worker' });
    };
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      resolve(validateInline(payload));
    };
    worker.postMessage(payload);
  });
}

/** Main-thread fallback (same algorithm, kept in sync with the worker). */
export function validateInline({ nodes, edges }) {
  const adj = new Map();
  nodes.forEach(r => adj.set(r[0], []));
  edges.forEach(([a, b]) => {
    if (!adj.has(a) || !adj.has(b) || a === b) return;
    adj.get(a).push(b);
    adj.get(b).push(a);
  });
  const ids = [...adj.keys()];
  let unreachable = 0, maxEcc = 0;
  for (const src of ids) {
    const seen = new Map([[src, 0]]);
    const q = [src];
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi], d = seen.get(cur);
      if (d > maxEcc) maxEcc = d;
      for (const nb of adj.get(cur)) if (!seen.has(nb)) { seen.set(nb, d + 1); q.push(nb); }
    }
    for (const id of ids) if (!seen.has(id)) unreachable++;
  }
  const comp = new Map();
  let comps = 0;
  for (const id of ids) {
    if (comp.has(id)) continue;
    comps++;
    const q = [id];
    comp.set(id, comps);
    for (let qi = 0; qi < q.length; qi++) {
      for (const nb of adj.get(q[qi])) if (!comp.has(nb)) { comp.set(nb, comps); q.push(nb); }
    }
  }
  return { pairs: ids.length * (ids.length - 1), unreachable, components: comps, maxEccentricity: maxEcc, source: 'inline' };
}
