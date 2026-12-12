/**
 * Graph worker — CPU-side network validation off the render thread.
 * Computes BFS reachability over the full 139-station graph and reports
 * connectivity facts. Data arrives as transferable plain JSON; the worker
 * never touches WebGL or the scene.
 */
self.onmessage = (e) => {
  const { nodes, edges } = e.data;
  const t0 = performance.now();
  const adj = new Map();
  nodes.forEach(r => adj.set(r[0], []));
  let badEdges = 0;
  edges.forEach(([a, b]) => {
    if (!adj.has(a) || !adj.has(b) || a === b) { badEdges++; return; }
    adj.get(a).push(b);
    adj.get(b).push(a);
  });
  const ids = [...adj.keys()];
  const dist = new Map();
  let unreachable = 0;
  let maxEcc = 0;
  for (const src of ids) {
    const seen = new Map([[src, 0]]);
    const q = [src];
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi];
      const d = seen.get(cur);
      if (d > maxEcc) maxEcc = d;
      for (const nb of adj.get(cur)) {
        if (!seen.has(nb)) { seen.set(nb, d + 1); q.push(nb); }
      }
    }
    for (const id of ids) {
      if (!seen.has(id)) unreachable++;
      else dist.set(src + '|' + id, seen.get(id));
    }
  }
  // connected components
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
  self.postMessage({
    pairs: ids.length * (ids.length - 1),
    unreachable,
    components: comps,
    maxEccentricity: maxEcc,
    badEdges,
    ms: Math.round(performance.now() - t0)
  });
};
