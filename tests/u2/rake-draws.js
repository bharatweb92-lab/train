// UPDATE-02 Phase I: vehicle draw calls with the whole rake in view, colour-part merge ON vs OFF (?u2nomerge=1).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u2/rake-draws.js [baseUrl] [jsonOut=docs/u2/bench/rake-draws.json]
const { chromium } = require('playwright');
(async () => {
  const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
  const fs = require('fs'), OUT = process.argv[3] || require('path').join(__dirname, '../../docs/u2/bench/rake-draws.json');
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'] });
  const out = {};
  for (const [name, qs] of [['merge', ''], ['nomerge', '&u2nomerge=1']]) for (const tr of ['wap4', 'rajdhani', 'wag9']) {
    const p = await b.newPage({ viewport: { width: 844, height: 390 } });
    await p.goto(`${BASE}/manifest.json?x=${Date.now()}`).catch(() => {});
    await p.evaluate((tr) => localStorage.setItem('bharatRail3Dsave', JSON.stringify({ selTrain: tr, difficulty: 'casual', aiDensity: 'off' })), tr);
    await p.goto(`${BASE}/index.html?t=${Date.now()}${qs}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
    await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 120000 });
    await p.evaluate(() => { document.getElementById('btnFreeDrive').click(); __dbg.hold(true); });
    await p.waitForTimeout(2000);
    const r = await p.evaluate(() => {
      __dbg.sPos = 3000; __dbg.camMode = 11; __dbg.tick(1000 / 60, 30, false);
      // orbit far out: the whole rake in view
      const st = __dbg.freeCam(); window.BR3D_FREECAM.setMode('orbit');
      __dbg.tick(1000 / 60, 3, false);
      const cam = __dbg.camera, sc = __dbg.scene; sc.updateMatrixWorld(true); cam.updateMatrixWorld(true);
      // place the camera explicitly: 260 m to the side of the rake middle, 120 m up, looking at it
      const v = __dbg.vehicles || null;
      const vs = []; sc.traverse(o => { if (o.userData && o.userData.stockId && o.userData.wheels) vs.push(o); });
      const mid = vs[Math.floor(vs.length / 2)].position.clone(), a = vs[0].position, z = vs[vs.length - 1].position;
      const dx = z.x - a.x, dz = z.z - a.z, L = Math.hypot(dx, dz) || 1;
      cam.position.set(mid.x - dz / L * 300, mid.y + 120, mid.z + dx / L * 300); cam.lookAt(mid); cam.updateMatrixWorld(true);
      cam.aspect = innerWidth / innerHeight; cam.fov = 60; cam.updateProjectionMatrix(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      const fr = new THREE.Frustum(), m = new THREE.Matrix4(); m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); fr.setFromProjectionMatrix(m);
      const vis = (o) => { while (o) { if (!o.visible) return false; o = o.parent; } return true; };
      let calls = 0, inView = 0;
      vs.forEach(g => { let any = false; g.traverse(o => { if (!(o.isMesh || o.isSprite) || !vis(o)) return; if (o.geometry) { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); const bs = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld); if (!fr.intersectsSphere(bs)) return; } calls += Array.isArray(o.material) ? o.material.length : 1; any = true; }); if (any) inView++; });
      return { vehicles: vs.length, inView, vehicleDraws: calls };
    });
    out[tr] = out[tr] || {}; out[tr][name] = r;
    await p.close();
  }
  console.log(JSON.stringify(out)); fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  await b.close();
})();
