
(function () {
  'use strict';

  // =========================================================================
  // 1. HELPERS, SAVE PERSISTENCE & SHARED MATERIALS (DECLARED FIRST - NO TDZ!)
  // =========================================================================
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let _wrand = Math.random; // world-gen RNG stream; swapped to seeded mulberry32 for regional journeys
  const rand = (a, b) => a + _wrand() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b + 1));
  const wrap = (v, m) => ((v % m) + m) % m;

  window.__bootT0 = performance.now();
  const SAVE_KEY = 'bharatRail3Dsave';
  // Save schema v3 — additive migration: old saves keep stars/unlocks/theme, new fields get defaults
  const SAVE_DEFAULTS = {
    v: 4, app: '4.6.0', stars: {}, selTrain: 'wap4', sfx: true, voice: true, theme: 4, garland: true,
    timeScale: 1, autoWeather: false, noFlash: false, adaptive: true, fov: 0, startClock: null, hudScale: 1,
    fpsTarget: 'auto', batterySaver: false,
    vol: { master: 0.9, env: 0.8, horn: 0.95, pa: 1 },
    coins: 400, xp: 0, ach: {},
    stats: { journeys: 0, distKm: 0, stops: 0, perfect: 0, missionsDone: 0, nightRuns: 0, rainRuns: 0, boarding: 0 },
    livery: 0, liveryOwned: [0], scenario: null, challengeBest: null, name: 'Driver',
    // UPDATE-01: gameplay difficulty (stop tolerance + vigilance checks), timetable
    // strictness, driving mode, camera vibration (0–100 %)
    difficulty: 'standard', ttMode: 'standard', driveMode: 'assisted', vibration: 10, vcdHelpSeen: false
  };
  let save = JSON.parse(JSON.stringify(SAVE_DEFAULTS));
  // UPDATE-03 I18: validated + migrated load (core/SaveStore.js); v4.5 additive merge as fallback
  let __saveLoad = null;
  try { if (window.BR3D_SAVESTORE) __saveLoad = window.BR3D_SAVESTORE.loadAtBoot(); } catch (e) { __saveLoad = { status: 'error', notes: [String(e && e.message)] }; console.warn('[save] validator failed', e); }
  window.__BR3D_SAVELOAD = __saveLoad;
  if (__saveLoad && __saveLoad.status !== 'unavailable' && __saveLoad.status !== 'error') {
    if (__saveLoad.save) {
      const parsed = __saveLoad.save;
      save = { ...save, ...parsed, stars: parsed.stars || {}, vol: { ...SAVE_DEFAULTS.vol, ...(parsed.vol || {}) }, stats: { ...SAVE_DEFAULTS.stats, ...(parsed.stats || {}) } };
    }
    save.v = 4; save.app = '4.6.0';   // (gfx default is applied after GFX_PRESETS, where IS_TOUCH exists)
  } else try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        save = { ...save, ...parsed, stars: parsed.stars || {}, vol: { ...SAVE_DEFAULTS.vol, ...(parsed.vol || {}) }, stats: { ...SAVE_DEFAULTS.stats, ...(parsed.stats || {}) } };
        save.v = 4;
        if (typeof save.gfx !== 'number') save.gfx = IS_TOUCH ? 2 : 3;
      }
    }
  } catch (e) {}

  let __persistWarnAt = 0;
  function persist() {
    if (window.BR3D_SAVESTORE) {
      let r;
      try { r = window.BR3D_SAVESTORE.write(save); } catch (e) { r = { ok: false, error: 'storage' }; }
      window.__BR3D_LASTWRITE = r;
      if (!r.ok && r.error !== 'locked' && Date.now() - __persistWarnAt > 60000) {
        __persistWarnAt = Date.now();
        const t = r.error === 'quota' ? '⚠️ Device storage is full — progress could not be saved. Free some browser storage.' :
          r.error === 'invalid' ? '⚠️ Progress not saved: invalid ' + r.field + ' value (previous save kept)' : '⚠️ Progress could not be saved (storage unavailable)';
        try { msg(t, 6000); } catch (e) {}
      }
      return r;
    }
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
  }

  function makeTex(w, h, drawFn, repX = 1, repY = 1) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    drawFn(ctx, w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    if (repX > 1 || repY > 1) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repX, repY);
    }
    return tex;
  }

  // =========================================================================
  // UPDATE-06: STATION IDENTITY & ARCHITECTURE (glue inserted by tools/u6/p6_10_stations.py)
  //   - real Indian Railways station codes (data/station-identity.json → core/u3/data.js)
  //   - classic yellow name boards (Hindi / ENGLISH / code) along every platform + big end boards for the driver
  //   - a station building in the look of its region (8 styles) sized by station class, with the name in big letters
  //   - sloped PF-1 canopy, gabled island canopies, covered foot-over-bridge, forecourt with autos and taxis
  //   - signature landmarks near famous stations (temples, stupa, Golghar, gurdwara, tomb, mines, power plants ...)
  // Everything uses shared materials so mergeStaticWorld() folds it into a few draw calls per cell.
  // =========================================================================
  const U6ID = (window.BR3D_U3_DATA && window.BR3D_U3_DATA.stationIdentity) || { codes: {}, style: {}, landmarks: {}, styleByRegion: {}, smallStyle: 'cream' };
  const U6ON = true;
  function u6CodeOf(id) { return (id && U6ID.codes && U6ID.codes[id]) || null; }
  function u6Code(def) {
    if (!def) return '';
    if (def.code) return def.code;
    const c = u6CodeOf(def.id);
    if (c) return c;
    return String(def.en || '').replace(/\b(Jn|Junction|Tml|Road|Town|Cantt|PH)\b/g, '').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
  }
  function u6LongEn(en) { return String(en || '').replace(/ Jn$/, ' Junction').replace(/ Tml$/, ' Terminal').replace(/ Cantt$/, ' Cantonment').replace(/ PH$/, ' Halt'); }
  function u6LongHi(hi) { return String(hi || '').replace(/जं\.$/, 'जंक्शन'); }
  function u6StateOf(def) { return def && def.stCode === 'JH' ? ['झारखण्ड', 'Jharkhand'] : ['बिहार', 'Bihar']; }
  function u6Class(def) {   // T: terminal / big junction · J: junction · S: small station / halt
    const c = def.ncat || def.cat;   // ncat: network class (T/J/S), carried separately so stCat() / platform lengths stay as before
    if (def.term || c === 'T') return 'T';
    if (c === 'J') return 'J';
    return 'S';
  }
  function u6StyleOf(def) {
    if (def.id && U6ID.style && U6ID.style[def.id]) return U6ID.style[def.id];
    const k = u6Class(def);
    if (k === 'S' && def.bio !== 'mithila' && def.bio !== 'santhal') return U6ID.smallStyle || 'cream';
    return (U6ID.styleByRegion && U6ID.styleByRegion[def.bio]) || 'brick';
  }
  function u6Rng(seed) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function u6Fit(ctx, txt, maxW, px, weight, family) {
    let s = px;
    do { ctx.font = `${weight || 'bold'} ${s}px ${family || 'sans-serif'}`; if (ctx.measureText(txt).width <= maxW) break; s -= 2; } while (s > 10);
    return s;
  }
  function u6Aniso(t) { try { t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); } catch (e) {} return t; }

  // ---- palettes per architectural style ----------------------------------------------------------------------------
  const U6PAL = {
    cream:    { wall: '#efe2c0', trim: '#7a1f1f', band: '#1d4f9e', glass: '#30475e', roof: 0x8c2f22, canopy: 0x1d4f9e, sign: ['#7a1f1f', '#fff7d6'], flat: true },
    brick:    { wall: '#a8482c', trim: '#f4ecd8', band: '#f4ecd8', glass: '#2c3e50', roof: 0x7d2e1c, canopy: 0x2f6b3a, sign: ['#f4ecd8', '#7a1f1f'], flat: false },
    stone:    { wall: '#9d988c', trim: '#e9e3d3', band: '#6b4f3a', glass: '#2c3e50', roof: 0x8a3a24, canopy: 0x7a2e22, sign: ['#3b3b3b', '#facc15'], flat: false },
    modern:   { wall: '#e9eef3', trim: '#1d4f9e', band: '#1d4f9e', glass: '#4b79a8', roof: 0xdfe5ea, canopy: 0x1f5fae, sign: ['#1d4f9e', '#ffffff'], flat: true },
    heritage: { wall: '#ecd28f', trim: '#fff8e6', band: '#9a3412', glass: '#3a2f2a', roof: 0xc9a96a, canopy: 0x9a3412, sign: ['#9a3412', '#fff3c4'], flat: true },
    palace:   { wall: '#b4432c', trim: '#fff4e0', band: '#fff4e0', glass: '#2e2020', roof: 0xf2e6cf, canopy: 0x8f2a1c, sign: ['#fff4e0', '#8f2a1c'], flat: true },
    mithila:  { wall: '#f6efe0', trim: '#c0262d', band: '#c0262d', glass: '#3b2f2f', roof: 0xa1442a, canopy: 0xc0262d, sign: ['#c0262d', '#fff6d5'], flat: false },
    tribal:   { wall: '#b5733f', trim: '#f6f0e4', band: '#3b2a1e', glass: '#2b2420', roof: 0x6f5232, canopy: 0x6f5232, sign: ['#3b2a1e', '#f6f0e4'], flat: false }
  };
  const _u6Mat = new Map();
  function u6Lam(hex) { const k = 'l' + hex; if (!_u6Mat.has(k)) _u6Mat.set(k, new THREE.MeshLambertMaterial({ color: hex })); return _u6Mat.get(k); }
  function u6TexMat(key, w, h, draw) {
    if (_u6Mat.has(key)) return _u6Mat.get(key);
    const t = makeTex(w, h, draw); t.wrapS = t.wrapT = THREE.RepeatWrapping; u6Aniso(t);
    const m = new THREE.MeshLambertMaterial({ map: t }); _u6Mat.set(key, m); return m;
  }
  // ---- facade tile (one storey bay, 256×256, repeats along the walls) ----------------------------------------------
  function u6WallMat(style) {
    const P = U6PAL[style] || U6PAL.cream;
    return u6TexMat('wall:' + style, 256, 256, (c, w, h) => {
      c.fillStyle = P.wall; c.fillRect(0, 0, w, h);
      if (style === 'brick' || style === 'palace') {   // brick / sandstone courses
        c.strokeStyle = 'rgba(60,20,10,0.35)'; c.lineWidth = 2;
        for (let y = 0; y < h; y += 16) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); for (let x = (y / 16) % 2 ? 0 : 16; x < w; x += 32) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 16); c.stroke(); } }
      } else if (style === 'stone') {
        c.strokeStyle = 'rgba(40,40,40,0.35)'; c.lineWidth = 2;
        for (let y = 0; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); for (let x = (y / 32) % 2 ? 0 : 40; x < w; x += 80) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 32); c.stroke(); } }
      } else if (style === 'tribal') {   // sohrai bands: dark plinth band + white geometric art
        c.fillStyle = P.band; c.fillRect(0, 196, w, 60);
        c.strokeStyle = P.trim; c.fillStyle = P.trim; c.lineWidth = 4;
        for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 196); c.lineTo(x + 16, 176); c.lineTo(x + 32, 196); c.stroke(); }
        for (let x = 8; x < w; x += 16) { c.beginPath(); c.arc(x, 226, 3, 0, 6.3); c.fill(); }
        c.fillRect(0, 168, w, 4);
      }
      // window / door opening
      const arched = style === 'brick' || style === 'stone' || style === 'heritage' || style === 'palace';
      const wx = 78, ww = 100, wy = 58, wh = 120;
      if (style === 'modern') {
        c.fillStyle = P.glass; c.fillRect(14, 30, w - 28, 170);
        const g = c.createLinearGradient(0, 30, 0, 200); g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(14, 30, w - 28, 170);
        c.fillStyle = '#ffffff'; for (let x = 14; x <= w - 14; x += 57) c.fillRect(x - 2, 30, 5, 170); c.fillRect(14, 112, w - 28, 4);
        c.fillStyle = P.band; c.fillRect(0, 214, w, 18);
      } else {
        c.fillStyle = P.trim;
        if (arched) { c.beginPath(); c.moveTo(wx - 10, wy + wh + 8); c.lineTo(wx - 10, wy + 40); c.arc(wx + ww / 2, wy + 40, ww / 2 + 10, Math.PI, 0); c.lineTo(wx + ww + 10, wy + wh + 8); c.closePath(); c.fill(); }
        else c.fillRect(wx - 9, wy - 9, ww + 18, wh + 18);
        c.fillStyle = P.glass;
        if (arched) { c.beginPath(); c.moveTo(wx, wy + wh); c.lineTo(wx, wy + 40); c.arc(wx + ww / 2, wy + 40, ww / 2, Math.PI, 0); c.lineTo(wx + ww, wy + wh); c.closePath(); c.fill(); }
        else c.fillRect(wx, wy, ww, wh);
        c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(wx + 6, wy + 44, 14, wh - 50);
        c.strokeStyle = P.trim; c.lineWidth = 4; c.beginPath(); c.moveTo(wx + ww / 2, wy + 10); c.lineTo(wx + ww / 2, wy + wh); c.moveTo(wx, wy + 80); c.lineTo(wx + ww, wy + 80); c.stroke();
        if (style === 'cream') { c.fillStyle = P.trim; c.fillRect(0, 226, w, 30); c.fillStyle = P.band; c.fillRect(0, 0, w, 14); }
        if (style === 'heritage' || style === 'palace') { c.fillStyle = P.trim; c.fillRect(0, 0, 14, h); c.fillRect(w - 14, 0, 14, h); c.fillStyle = P.band; c.fillRect(0, 236, w, 20); }
        if (style === 'brick') { c.fillStyle = P.trim; c.fillRect(0, 240, w, 16); }
        if (style === 'mithila') {   // Madhubani panels: border, fish pair, sun
          c.fillStyle = P.band; c.fillRect(0, 0, w, 12); c.fillRect(0, 244, w, 12);
          const pc = ['#c0262d', '#f2a900', '#1f7a3a', '#1d3f8f'];
          for (let x = 0; x < w; x += 16) { c.fillStyle = pc[(x / 16) % 4]; c.beginPath(); c.moveTo(x, 12); c.lineTo(x + 8, 24); c.lineTo(x + 16, 12); c.fill(); }
          c.strokeStyle = '#1a1a1a'; c.lineWidth = 3; c.fillStyle = '#f2a900';
          [[34, 200], [222, 200]].forEach(([x, y], i) => { c.beginPath(); c.ellipse(x, y, 22, 10, i ? -0.5 : 0.5, 0, 6.3); c.fill(); c.stroke(); c.beginPath(); c.arc(x + (i ? -12 : 12), y - 2, 2.5, 0, 6.3); c.stroke(); });
          c.fillStyle = '#c0262d'; c.beginPath(); c.arc(128, 214, 14, 0, 6.3); c.fill(); c.stroke();
        }
      }
      c.fillStyle = 'rgba(0,0,0,0.08)'; c.fillRect(0, h - 6, w, 6);
      c.fillStyle = P.wall; c.fillRect(0, 0, 6, 6);   // plain corner pixel for roofs / undersides (uv 0.01)
    });
  }
  // a box whose side faces repeat the facade tile per bay (bay m wide, storey m high); top/bottom take the plain corner
  function u6Box(w, h, d, mat, x, y, z, bay, storey) {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (bay) {
      const uv = geo.attributes.uv;
      for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
        const i = f * 4 + k; let u = uv.getX(i), v = uv.getY(i);
        if (f === 2 || f === 3) { u = 0.01; v = 0.99; }
        else { const span = f < 2 ? d : w; u *= Math.max(1, Math.round(span / bay)); v *= Math.max(1, Math.round(h / storey)); }
        uv.setXY(i, u, v);
      }
    }
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
  }
  function u6Plain(w, h, d, mat, x, y, z) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; }
  // gable roof prism: ridge along z, span w across x, eaves at y = 0
  function u6Prism(w, d, rise, mat) {
    const hw = w / 2, hd = d / 2;
    const P = [[-hw, 0, -hd], [hw, 0, -hd], [0, rise, -hd], [-hw, 0, hd], [hw, 0, hd], [0, rise, hd]];
    const T = [[0, 2, 1], [3, 4, 5], [0, 3, 5], [0, 5, 2], [1, 2, 5], [1, 5, 4], [0, 1, 4], [0, 4, 3]];
    const pos = []; T.forEach(t => t.forEach(i => pos.push(P[i][0], P[i][1], P[i][2])));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(pos.length / 3 * 2).fill(0.01), 2));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = true; return m;
  }
  function u6Dome(r, mat, onion) {
    let g;
    if (onion) {
      const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; const rr = r * (t < 0.55 ? Math.sin(t / 0.55 * Math.PI * 0.62) * 1.12 : (1 - t) / 0.45 * 0.9); pts.push(new THREE.Vector2(Math.max(0.02, rr), t * r * 1.9)); }
      g = new THREE.LatheGeometry(pts, 14);
    } else g = new THREE.SphereGeometry(r, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2);
    const m = new THREE.Mesh(g, mat); m.castShadow = true; return m;
  }
  function u6Chhatri(G, x, y, z, r, matPil, matDome) {   // four pillars + dome kiosk
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) G.add(u6Plain(0.16 * r, 1.4 * r, 0.16 * r, matPil, x + sx * 0.6 * r, y + 0.7 * r, z + sz * 0.6 * r));
    G.add(u6Plain(1.5 * r, 0.14 * r, 1.5 * r, matPil, x, y + 1.45 * r, z));
    const d = u6Dome(0.75 * r, matDome); d.position.set(x, y + 1.5 * r, z); G.add(d);
  }
  function u6Shikhara(G, x, y, z, H, mat, kalashMat, flagMat) {   // Nagara temple tower: curvilinear lathe + amalaka + kalash + flag
    const R = H * 0.24, pts = [];
    for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new THREE.Vector2(R * (1 - Math.pow(t, 1.7)) * (1 - 0.06 * Math.sin(t * 40)) + 0.05, t * H)); }
    const sh = new THREE.Mesh(new THREE.LatheGeometry(pts, 8), mat); sh.position.set(x, y, z); sh.castShadow = true; G.add(sh);
    const am = new THREE.Mesh(new THREE.SphereGeometry(R * 0.36, 10, 6), mat); am.scale.y = 0.42; am.position.set(x, y + H + R * 0.08, z); G.add(am);
    const ka = new THREE.Mesh(new THREE.SphereGeometry(R * 0.14, 8, 6), kalashMat); ka.position.set(x, y + H + R * 0.3, z); G.add(ka);
    G.add(u6Plain(0.08, H * 0.22, 0.08, darkMat, x, y + H + H * 0.13, z));
    const fl = u6Plain(0.04, H * 0.07, H * 0.1, flagMat, x, y + H + H * 0.2, z + H * 0.05); G.add(fl);
  }

  // ---- textures with the station's name ------------------------------------------------------------------------------
  const _u6Tex = new Map();
  function u6BoardMat(def) {   // classic IR yellow board: Hindi / ENGLISH / code
    const key = 'board:' + (def.id || def.en);
    if (_u6Tex.has(key)) return _u6Tex.get(key);
    const code = u6Code(def), st = u6StateOf(def);
    const t = u6Aniso(makeTex(1024, 320, (c, w, h) => {
      c.fillStyle = '#f5c400'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#111111'; c.lineWidth = 12; c.strokeRect(10, 10, w - 20, h - 20);
      c.fillStyle = '#111111'; c.textAlign = 'center'; c.textBaseline = 'middle';
      u6Fit(c, def.hi, w - 90, 110); c.fillText(def.hi, w / 2, 102);
      const en = String(def.en).toUpperCase(); u6Fit(c, en, w - 90, 96); c.fillText(en, w / 2, 204);
      c.font = 'bold 34px sans-serif'; c.textAlign = 'left'; c.fillText(`${st[0]} · ${st[1].toUpperCase()}`, 36, 278);
      c.fillStyle = '#111111'; const cw = Math.max(130, c.measureText(code).width + 44); c.fillRect(w - 26 - cw, 252, cw, 52);
      c.fillStyle = '#f5c400'; c.font = 'bold 38px sans-serif'; c.textAlign = 'center'; c.fillText(code, w - 26 - cw / 2, 279);
    }));
    const m = new THREE.MeshLambertMaterial({ map: t });
    _u6Tex.set(key, m); return m;
  }
  function u6FacadeSignMat(def, style) {   // big lettering on the building: पटना जंक्शन / PATNA JUNCTION
    const key = 'fac:' + (def.id || def.en) + ':' + style;
    if (_u6Tex.has(key)) return _u6Tex.get(key);
    const P = U6PAL[style] || U6PAL.cream;
    const t = u6Aniso(makeTex(1024, 200, (c, w, h) => {
      c.fillStyle = P.sign[0]; c.fillRect(0, 0, w, h);
      c.strokeStyle = P.sign[1]; c.lineWidth = 5; c.strokeRect(8, 8, w - 16, h - 16);
      c.fillStyle = P.sign[1]; c.textAlign = 'center'; c.textBaseline = 'middle';
      const hi = u6LongHi(def.hi), en = u6LongEn(def.en).toUpperCase();
      u6Fit(c, hi, w - 60, 82); c.fillText(hi, w / 2, 62);
      u6Fit(c, en, w - 60, 74, 'bold'); c.fillText(en, w / 2, 148);
    }));
    const m = new THREE.MeshLambertMaterial({ map: t });
    _u6Tex.set(key, m); return m;
  }
  function u6PfSignMat(no) {   // hanging platform-number sign
    const key = 'pf:' + no;
    if (_u6Tex.has(key)) return _u6Tex.get(key);
    const t = u6Aniso(makeTex(512, 128, (c, w, h) => {
      c.fillStyle = '#f5c400'; c.fillRect(0, 0, w, h); c.strokeStyle = '#111'; c.lineWidth = 6; c.strokeRect(5, 5, w - 10, h - 10);
      c.fillStyle = '#111'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.font = 'bold 40px sans-serif'; c.fillText('प्लेटफॉर्म', 26, 46); c.font = 'bold 36px sans-serif'; c.fillText('PLATFORM', 26, 94);
      c.textAlign = 'center'; c.font = 'bold 96px sans-serif'; c.fillText(String(no), w - 86, 70);
    }));
    const m = new THREE.MeshLambertMaterial({ map: t }); _u6Tex.set(key, m); return m;
  }
  const U6M = {};
  function u6Mats() {
    if (U6M.ok) return U6M;
    Object.assign(U6M, {
      ok: true, plinth: u6Lam(0x8f8a80), parapet: u6Lam(0xf3ede0), gold: u6Lam(0xe0a92e), saffron: u6Lam(0xf28c28), white: u6Lam(0xf5f1e8),
      asphalt: u6Lam(0x3a3d42), kerb: u6Lam(0xd9d4c7), autoG: u6Lam(0x2f8f3a), autoY: u6Lam(0xf1c40f), black: u6Lam(0x1c1c1c),
      carW: u6Lam(0xe8e8e8), carR: u6Lam(0xb3261e), carB: u6Lam(0x2b4c7e), earth: u6Lam(0x7c6a4b), grass: u6Lam(0x5c7a34),
      sand: u6Lam(0xc4a676), concreteL: u6Lam(0xb9b4aa), steelD: u6Lam(0x4a5058), water: u6Lam(0x3d6f8f), brickD: u6Lam(0x8e3b25),
      lattice: u6TexMat('lattice', 128, 128, (c, w, h) => { c.fillStyle = '#5b7da6'; c.fillRect(0, 0, w, h); c.strokeStyle = '#dfe7f1'; c.lineWidth = 6; c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke(); c.fillStyle = '#dfe7f1'; c.fillRect(0, 0, w, 8); c.fillRect(0, h - 8, w, 8); })
    });
    return U6M;
  }

  // ---- the station dress (called from buildStations for every station group) ---------------------------------------
  function u6DressStation(def, g, YL, cat, canopyLen) {
    const M = u6Mats(), style = u6StyleOf(def), P = U6PAL[style] || U6PAL.cream, K = u6Class(def);
    const rng = u6Rng(String(def.id || def.en));
    const wallM = u6WallMat(style), roofM = u6Lam(P.roof), canM = u6Lam(P.canopy), trimM = u6Lam(parseInt(P.trim.slice(1), 16));
    const boardM = u6BoardMat(def);
    const pf1X = YL.pf1X, pf1W = YL.pf1W, pfMain = YL.pfs.find(p => p.kind === 'main');
    const PLAT_Y = 1.05;
    // ---------------- name boards ----------------
    YL.pfs.forEach(pp => {
      const L = pp.len, isMain = pp.kind === 'main';
      const bx = isMain ? pf1X + 1.0 : pp.x;
      const zs = isMain ? [-0.45, -0.36, 0.36, 0.45] : (pp.w > 6 ? [-0.43, -0.33, 0.33, 0.43] : [-0.4, 0.4]);
      zs.forEach(f => {
        const z = f * L;
        g.add(u6Plain(0.12, 1.5, 5.0, boardM, bx, PLAT_Y + 2.75, z));
        g.add(u6Plain(0.1, 2.7, 0.1, darkMat, bx, PLAT_Y + 1.35, z - 2.2), u6Plain(0.1, 2.7, 0.1, darkMat, bx, PLAT_Y + 1.35, z + 2.2));
      });
      // big end boards across the platform ramp, read by the driver on approach (both faces)
      const bw = Math.min(5.6, pp.w - 0.8);
      if (bw > 2.4) [-1, 1].forEach(ez => {
        const z = ez * (L / 2 - 3.5);
        const bh = bw * 0.31;
        g.add(u6Plain(bw, bh, 0.14, boardM, pp.x, PLAT_Y + 3.0 + bh / 2, z));
        g.add(u6Plain(0.12, 3.0, 0.12, darkMat, pp.x - bw / 2 + 0.3, PLAT_Y + 1.5, z), u6Plain(0.12, 3.0, 0.12, darkMat, pp.x + bw / 2 - 0.3, PLAT_Y + 1.5, z));
      });
    });
    // hanging boards under the PF-1 canopy: name + platform number
    if (canopyLen > 0) {
      [-0.32, 0.32].forEach(f => g.add(u6Plain(0.1, 0.9, 3.0, boardM, pf1X + 1.25, PLAT_Y + 2.55, f * canopyLen)));
      [-0.12, 0.12].forEach(f => g.add(u6Plain(0.08, 0.6, 2.4, u6PfSignMat(1), pf1X + 1.25, PLAT_Y + 2.6, f * canopyLen)));
    }
    // ---------------- PF-1 canopy (sloped, cantilevered from the building) ----------------
    if (canopyLen > 0) {
      const x0 = pf1X - pf1W / 2, x1 = pf1X + pf1W / 2 - 0.25, yb = 5.15, yf = 4.55;
      const span = x1 - x0, rise = yb - yf, ang = Math.atan2(rise, span);
      const roof = u6Plain(Math.hypot(span, rise) + 0.2, 0.16, canopyLen, canM, (x0 + x1) / 2, (yb + yf) / 2, 0);
      roof.rotation.z = ang; roof.castShadow = true; g.add(roof);
      g.add(u6Plain(0.12, 0.55, canopyLen, trimM, x1 + 0.06, yf - 0.12, 0));   // fascia
      for (let z = -canopyLen * 0.46; z <= canopyLen * 0.46 + 0.01; z += 10) {
        g.add(u6Plain(0.24, yb - PLAT_Y, 0.24, canM, pf1X - pf1W / 2 + 0.45, (yb + PLAT_Y) / 2, z));
        const br = u6Plain(5.2, 0.12, 0.12, canM, pf1X - 0.9, yb - 0.45, z); br.rotation.z = ang; g.add(br);
      }
    }
    // ---------------- island / side platform canopies (gabled) ----------------
    if (cat !== 'halt') {
      const others = YL.pfs.filter(pp => pp.kind !== 'main');
      (cat === 'rural' ? others.slice(0, 1) : others).forEach(pp => {
        const len2 = Math.min(pp.len * 0.9, (def.p2 || pp.len) * (cat === 'rural' ? 0.36 : 0.55));
        const w2 = Math.max(2.6, pp.w - 0.6), ye = 4.35;
        const rf = u6Prism(w2 + 0.4, len2, 0.9, canM); rf.position.set(pp.x, ye, 0); g.add(rf);
        g.add(u6Plain(w2 + 0.45, 0.32, len2, trimM, pp.x, ye - 0.1, 0));
        for (let z = -len2 * 0.45; z <= len2 * 0.45 + 0.01; z += 12) {
          g.add(u6Plain(0.22, ye - PLAT_Y, 0.22, canM, pp.x, (ye + PLAT_Y) / 2, z));
          g.add(u6Plain(w2 * 0.8, 0.14, 0.14, canM, pp.x, ye - 0.25, z));
        }
        if (pp.w > 5) [-0.18, 0.18].forEach(f => g.add(u6Plain(0.08, 0.6, 2.4, u6PfSignMat(pp.faces[0] + (pp.faces[1] ? '·' + pp.faces[1] : '')), pp.x, PLAT_Y + 2.7, f * len2)));
      });
    }
    // ---------------- covered foot-over-bridge ----------------
    if (cat !== 'halt') {
      const fx0 = Math.min(...YL.pfs.map(pp => pp.x)), fx1 = Math.max(...YL.pfs.map(pp => pp.x));
      const fobLen = fx1 - fx0 + 2.6, fobC = (fx0 + fx1) / 2, fz = 12, dy = 6.6;
      const deck = u6Plain(fobLen, 0.35, 3.4, M.concreteL, fobC, dy, fz); deck.__camBlock = true; g.add(deck);
      [-1, 1].forEach(sd => { const wl = u6Box(fobLen, 1.3, 0.12, M.lattice, fobC, dy + 0.82, fz + sd * 1.65, 2.4, 1.3); wl.__camBlock = true; g.add(wl); });
      const rf = u6Prism(3.9, fobLen, 0.7, canM); rf.rotation.y = Math.PI / 2; rf.position.set(fobC, dy + 2.55, fz); g.add(rf);
      for (let x = fx0 - 1.2; x <= fx1 + 1.21; x += 6) [-1, 1].forEach(sd => g.add(u6Plain(0.12, 2.2, 0.12, M.steelD, x, dy + 1.4, fz + sd * 1.62)));
      YL.pfs.forEach(pp => {
        const sw = Math.min(2.6, pp.w - 1.2); if (sw < 1.2) return;
        const run = 7.5, rise = dy - PLAT_Y;
        const st = u6Plain(sw, 0.3, Math.hypot(run, rise), M.concreteL, pp.x, PLAT_Y + rise / 2, fz - 1.7 - run / 2);
        st.rotation.x = -Math.atan2(rise, run); st.__camBlock = true; g.add(st);
        [-1, 1].forEach(sd => { const rl = u6Plain(0.08, 1.0, Math.hypot(run, rise), M.steelD, pp.x + sd * sw / 2, PLAT_Y + rise / 2 + 0.6, fz - 1.7 - run / 2); rl.rotation.x = st.rotation.x; g.add(rl); });
        const sr = u6Plain(sw + 0.6, 0.12, run + 0.6, canM, pp.x, dy + 2.2 - 0.4, fz - 1.7 - run / 2); sr.rotation.x = st.rotation.x * 0.25; g.add(sr);
      });
    }
    // ---------------- station building ----------------
    const D = K === 'T' ? 15 : K === 'J' ? 11 : 8.5;          // depth (across the track)
    const Lb = K === 'T' ? 76 : K === 'J' ? 46 : 24;           // length along the platform
    const fl = K === 'T' ? 2 : K === 'J' ? 2 : 1;              // storeys
    const SH = 4.2, xF = pf1X - pf1W / 2, xC = xF - D / 2, yb0 = PLAT_Y, H = fl * SH;
    g.add(u6Plain(D + 1.2, PLAT_Y, Lb + 1.2, M.plinth, xC, PLAT_Y / 2, 0));
    const wing = u6Box(D, H, Lb, wallM, xC, yb0 + H / 2, 0, 4.0, SH); g.add(wing);
    // central pavilion (taller, projecting to the road side)
    const pvL = Math.min(Lb * 0.34, K === 'S' ? 9 : 22), pvH = H + (K === 'S' ? 1.6 : SH * 0.9), pvD = D + (K === 'S' ? 1.2 : 3.5);
    const pv = u6Box(pvD, pvH, pvL, wallM, xF - pvD / 2, yb0 + pvH / 2, 0, 4.0, SH); g.add(pv);
    g.add(u6Plain(D + 0.5, 0.35, Lb + 0.5, trimM, xC, yb0 + H + 0.12, 0));
    g.add(u6Plain(pvD + 0.5, 0.35, pvL + 0.5, trimM, xF - pvD / 2, yb0 + pvH + 0.12, 0));
    // roof by style
    if (P.flat) {
      g.add(u6Plain(D + 0.3, 0.9, Lb + 0.3, M.parapet, xC, yb0 + H + 0.75, 0));
      g.add(u6Plain(pvD + 0.3, 0.9, pvL + 0.3, M.parapet, xF - pvD / 2, yb0 + pvH + 0.75, 0));
    } else {
      const r1 = u6Prism(D + 1.6, Lb + 1.6, D * 0.42, roofM); r1.position.set(xC, yb0 + H + 0.25, 0); g.add(r1);
      const r2 = u6Prism(pvL + 1.4, pvD + 1.4, pvL * 0.4, roofM); r2.rotation.y = Math.PI / 2; r2.position.set(xF - pvD / 2, yb0 + pvH + 0.25, 0); g.add(r2);
    }
    // name lettering: facing the tracks (above the canopy) and facing the road
    const facM = u6FacadeSignMat(def, style);
    const sgW = Math.min(pvL * 1.6, Lb * 0.7, K === 'S' ? 14 : 34), sgH = sgW * 0.2;
    const sgY = yb0 + Math.max(H, 5.6) + 0.35 + sgH / 2 + (P.flat ? 0.6 : 0.1);
    const sgT = u6Plain(0.2, sgH, sgW, facM, xF + 0.1, sgY, 0); sgT.rotation.y = 0; g.add(sgT);
    const sgR = u6Plain(0.2, sgH * 0.9, sgW * 0.9, facM, xF - pvD - 0.12, yb0 + pvH - sgH * 0.55, 0); g.add(sgR);
    if (!P.flat) g.add(u6Plain(0.25, sgH + 0.3, sgW + 0.3, trimM, xF + 0.0, sgY, 0));
    // entrance porch on the road side
    const poD = K === 'S' ? 2.6 : 5.5, poW = Math.min(pvL * 0.8, K === 'S' ? 6 : 14), xPo = xF - pvD - poD / 2;
    g.add(u6Plain(poD, 0.3, poW, trimM, xPo, yb0 + 3.6, 0));
    for (const sz of [-1, -0.33, 0.33, 1]) g.add(u6Plain(0.45, 3.5, 0.45, M.white, xPo - poD / 2 + 0.4, yb0 + 1.75, sz * (poW / 2 - 0.3)));
    if (K !== 'S') { const pd = u6Prism(poD + 0.4, poW + 0.4, 1.4, P.flat ? M.parapet : roofM); pd.rotation.y = Math.PI / 2; pd.scale.set(1, 1, 1); pd.position.set(xPo, yb0 + 3.75, 0); g.add(pd); }
    // style crowns
    const crownX = xF - pvD / 2, crownY = yb0 + pvH + 1.2;
    if (style === 'heritage' || style === 'palace') {
      const dm = u6Dome(Math.min(pvD, pvL) * 0.33, style === 'palace' ? M.white : u6Lam(0xd8b25a), style === 'palace');
      dm.position.set(crownX, crownY, 0); g.add(dm);
      [-1, 1].forEach(sz => [-1, 1].forEach(sx => u6Chhatri(g, crownX + sx * (pvD / 2 - 1), yb0 + pvH + 0.3, sz * (pvL / 2 - 1), 1.3, M.white, style === 'palace' ? M.white : u6Lam(0xd8b25a))));
      [-1, 1].forEach(sz => u6Chhatri(g, xC, yb0 + H + 0.3, sz * (Lb / 2 - 2), 1.5, M.white, style === 'palace' ? M.white : u6Lam(0xd8b25a)));
    }
    if ((style === 'brick' || style === 'stone' || style === 'cream') && K !== 'S') {   // clock tower at one end
      const tz = (Lb / 2 - 3.5) * (rng() < 0.5 ? -1 : 1), tH = H + 7.5;
      g.add(u6Box(4.6, tH, 4.6, wallM, xF - 2.6, yb0 + tH / 2, tz, 4.6, SH));
      const cf = new THREE.Mesh(new THREE.CircleGeometry(1.35, 20), new THREE.MeshBasicMaterial({ map: clockFaceTex || null, color: clockFaceTex ? 0xffffff : 0xf8fafc }));
      cf.position.set(xF - 0.29, yb0 + tH - 2.0, tz); cf.rotation.y = Math.PI / 2; g.add(cf);
      const cf2 = cf.clone(); cf2.position.x = xF - 4.91; cf2.rotation.y = -Math.PI / 2; g.add(cf2);
      const tr = u6Prism(5.4, 5.4, 3.0, roofM); tr.position.set(xF - 2.6, yb0 + tH, tz); g.add(tr);
    }
    if (style === 'modern') {   // glass atrium + sweeping canopy fin
      g.add(u6Plain(1.2, 0.5, Lb * 0.9, u6Lam(0x1d4f9e), xF - D - 0.4, yb0 + H + 0.3, 0));
      const fin = u6Plain(D + 8, 0.3, pvL + 6, M.white, xF - pvD / 2 - 2, yb0 + pvH + 1.0, 0); fin.rotation.z = -0.06; g.add(fin);
    }
    if (style === 'mithila' || style === 'tribal') {   // painted gateway arch
      const gx = xF - pvD - poD - 6;
      [-1, 1].forEach(sz => g.add(u6Box(1.4, 5.5, 1.4, wallM, gx, 2.75, sz * 5, 1.4, 5.5)));
      g.add(u6Box(1.6, 1.4, 11.4, wallM, gx, 6.1, 0, 2.8, 1.4));
    }
    // flag + heritage loco plinth at terminals (were next to the old building)
    if (def.term) {
      const fx = xF - pvD - 8;
      g.add(u6Plain(0.25, 16, 0.25, steelMat, fx, 8, Lb / 2 + 6));
      const flag = makeTex(192, 128, (c, w, h) => { c.fillStyle = '#ff9933'; c.fillRect(0, 0, w, h / 3); c.fillStyle = '#fff'; c.fillRect(0, h / 3, w, h / 3); c.fillStyle = '#138808'; c.fillRect(0, h * 2 / 3, w, h / 3); c.strokeStyle = '#000080'; c.lineWidth = 3; c.beginPath(); c.arc(w / 2, h / 2, 16, 0, 6.3); c.stroke(); });
      g.add(u6Plain(0.06, 3.2, 4.8, new THREE.MeshBasicMaterial({ map: flag }), fx, 14.2, Lb / 2 + 8.4));
      const lx = xF - pvD - 9;
      g.add(u6Plain(4.2, 1.1, 11, M.plinth, lx, 0.55, -Lb / 2 - 4));
      const sb = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 8.2, 12), darkMat); sb.rotation.x = Math.PI / 2; sb.position.set(lx, 2.35, -Lb / 2 - 4); g.add(sb);
      g.add(u6Plain(2.5, 2.6, 2.4, redBeamMat, lx, 2.5, -Lb / 2));
    }
    // ---------------- forecourt: road, autos, taxis ----------------
    const fcW = K === 'S' ? 8 : 14, fcX = xF - pvD - poD - fcW / 2 - 0.5, fcL = Lb + (K === 'S' ? 16 : 36);
    g.add(u6Plain(fcW, 1.6, fcL, M.asphalt, fcX, -0.74, 0));
    g.add(u6Plain(0.35, 0.25, fcL, M.kerb, fcX + fcW / 2, 0.12, 0), u6Plain(0.35, 0.25, fcL, M.kerb, fcX - fcW / 2, 0.12, 0));
    const nAuto = K === 'T' ? 9 : K === 'J' ? 5 : 2;
    for (let i = 0; i < nAuto; i++) {
      const az = (i - (nAuto - 1) / 2) * 3.4 + (rng() - 0.5), ax = fcX - fcW * 0.18 + (rng() - 0.5) * 1.2;
      g.add(u6Plain(1.4, 1.0, 2.5, i % 3 === 2 ? M.autoY : M.autoG, ax, 0.75, az), u6Plain(1.45, 0.12, 2.0, M.black, ax, 1.55, az - 0.15), u6Plain(1.3, 0.7, 0.08, M.black, ax, 1.15, az + 1.0));
    }
    if (K !== 'S') for (let i = 0; i < (K === 'T' ? 4 : 2); i++) {
      const cz = (i % 2 ? 1 : -1) * (Lb / 2 + 4 + i * 2.6), cx = fcX + fcW * 0.22, cm = [M.carW, M.carR, M.carB, M.autoY][i % 4];
      g.add(u6Plain(1.8, 0.75, 4.2, cm, cx, 0.6, cz), u6Plain(1.6, 0.6, 2.2, cm, cx, 1.25, cz - 0.2), u6Plain(1.62, 0.45, 1.9, M.black, cx, 1.25, cz - 0.2));
    }
    if (cat !== 'halt') {
      const wx = fcX - fcW / 2 - 9, wz = -(fcL / 2 + 8);
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 9, 8), concreteMat).translateX(wx).translateY(4.5).translateZ(wz));
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 3.4, 12), irBlueMat).translateX(wx).translateY(10.5).translateZ(wz));
    }
    // ---------------- landmarks ----------------
    const lms = (U6ID.landmarks && U6ID.landmarks[def.id]) || [];
    lms.forEach((kind, i) => {
      const lx = xF - pvD - 70 - i * 55 - rng() * 20, lz = (i % 2 ? 1 : -1) * (40 + rng() * 60);
      try { u6Landmark(g, kind, lx, lz, rng); } catch (e) { console.warn('[u6] landmark', kind, e); }
    });
    g.userData.u6 = { style, cls: K, code: u6Code(def), landmarks: lms.slice(), fcX, xF };
    return { band: Math.ceil(YL.offs[0] - (fcX - fcW / 2)) + 3 };
  }

  // ---- signature landmarks (stylised) --------------------------------------------------------------------------------
  function u6Landmark(g, kind, x, z, rng) {
    const M = u6Mats(), G = new THREE.Group(); G.position.set(x, 0, z);
    const base = (w, d, h, mat) => G.add(u6Plain(w, h + 12, d, mat || M.plinth, 0, h / 2 - 6, 0));   // reaches 12 m below grade
    if (kind === 'mandir') {
      base(16, 22, 1.6, M.white);
      G.add(u6Plain(10, 6, 9, M.white, 0, 4.6, 5));
      const md = u6Prism(11, 10, 3, M.saffron); md.position.set(0, 7.6, 5); G.add(md);
      u6Shikhara(G, 0, 1.6, -4, 24, M.white, M.gold, M.saffron);
      [-1, 1].forEach(s => u6Shikhara(G, s * 5, 1.6, -4, 9, M.white, M.gold, M.saffron));
    } else if (kind === 'golghar') {
      base(34, 34, 0.6, M.sand);
      const pts = []; for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new THREE.Vector2(15 * Math.cos(t * Math.PI / 2 * 0.96) + 0.4, 26 * Math.sin(t * Math.PI / 2))); }
      const gh = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), u6Lam(0xd9b56b)); gh.position.y = 0.6; gh.castShadow = true; G.add(gh);
      G.add(u6Plain(1.4, 3, 6, u6Lam(0xb08a46), 15.2, 2.1, 0));
    } else if (kind === 'mahabodhi') {
      base(26, 26, 4, u6Lam(0xb9a07a));
      const tw = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 8.5, 46, 4, 6), u6Lam(0xc2a678)); tw.rotation.y = Math.PI / 4; tw.position.y = 4 + 23; tw.castShadow = true; G.add(tw);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { const t2 = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 2.4, 14, 4), u6Lam(0xc2a678)); t2.rotation.y = Math.PI / 4; t2.position.set(a * 9, 4 + 7, b * 9); G.add(t2); });
      const ch = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 6), M.gold); ch.position.y = 4 + 46.5; G.add(ch);
      G.add(u6Plain(0.3, 4, 0.3, M.gold, 0, 4 + 49, 0));
    } else if (kind === 'stupa' || kind === 'hilltemple') {
      const hill = new THREE.Mesh(new THREE.ConeGeometry(70, 34, 9, 1), u6Lam(0x6b7d3c)); hill.position.y = 17 - 6; hill.scale.y = 1; G.add(hill);
      const top = 34 - 6 - 0.5;
      if (kind === 'stupa') {
        G.add(u6Plain(24, 2, 24, M.white, 0, top + 1, 0));
        const dr = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.5, 4, 20), M.white); dr.position.y = top + 4; G.add(dr);
        const dm = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.white); dm.position.y = top + 6; G.add(dm);
        G.add(u6Plain(2.4, 2, 2.4, M.white, 0, top + 15.5, 0));
        const sp = new THREE.Mesh(new THREE.ConeGeometry(0.9, 6, 8), M.gold); sp.position.y = top + 19.5; G.add(sp);
        [0, 1, 2, 3].forEach(k => { const a = k * Math.PI / 2; G.add(u6Plain(1.6, 2.6, 0.6, M.gold, Math.cos(a) * 9.6, top + 4.5, Math.sin(a) * 9.6)); });
      } else {
        G.add(u6Plain(9, 1.2, 9, M.white, 0, top + 0.6, 0));
        u6Shikhara(G, 0, top + 1.2, 0, 12, M.white, M.gold, M.saffron);
        for (let k = 0; k < 10; k++) G.add(u6Plain(3, 0.5, 2, M.white, 6 + k * 2.6, top - 2 - k * 2.9, 0));
      }
    } else if (kind === 'ruins') {
      base(60, 44, 0.4, M.earth);
      for (let i = 0; i < 14; i++) { const w = 6 + rng() * 10, h = 2 + rng() * 6; G.add(u6Plain(w, h, 1.6, M.brickD, (rng() - 0.5) * 50, h / 2, (rng() - 0.5) * 36)); G.add(u6Plain(1.6, h * 0.8, w * 0.7, M.brickD, (rng() - 0.5) * 50, h * 0.4, (rng() - 0.5) * 36)); }
      const stp = new THREE.Mesh(new THREE.CylinderGeometry(4, 9, 10, 8, 3), M.brickD); stp.position.set(10, 5, -8); G.add(stp);
    } else if (kind === 'gurdwara') {
      base(30, 30, 1.2, M.white);
      G.add(u6Plain(20, 10, 20, M.white, 0, 6.2, 0));
      const dm = u6Dome(6, M.gold, true); dm.position.y = 11.2; G.add(dm);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => u6Chhatri(G, a * 8.5, 11.2, b * 8.5, 1.6, M.white, M.gold));
      G.add(u6Plain(0.3, 22, 0.3, M.saffron, 13, 11, 13)); G.add(u6Plain(0.05, 2.4, 3.6, M.saffron, 13, 20.6, 14.8));
    } else if (kind === 'tomb') {
      G.add(u6Plain(90, 1.2, 90, M.water, 0, -0.3, 0));
      const b1 = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 6, 8), u6Lam(0xb89a6c)); b1.position.y = 3; G.add(b1);
      const b2 = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 10, 8), u6Lam(0xc4a676)); b2.position.y = 11; G.add(b2);
      const b3 = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 6, 8), u6Lam(0xc4a676)); b3.position.y = 19; G.add(b3);
      const dm = u6Dome(10.5, u6Lam(0xd8c49a)); dm.position.y = 22; G.add(dm);
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI / 8; u6Chhatri(G, Math.cos(a) * 13.5, 16, Math.sin(a) * 13.5, 1.4, u6Lam(0xc4a676), u6Lam(0xd8c49a)); }
    } else if (kind === 'dargah') {
      base(26, 26, 1, M.white);
      G.add(u6Plain(14, 8, 14, M.white, 0, 5, 0));
      const dm = u6Dome(5.5, u6Lam(0x2f8f5b), true); dm.position.y = 9; G.add(dm);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { const mn = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 18, 10), M.white); mn.position.set(a * 9, 10, b * 9); G.add(mn); const cp = u6Dome(0.9, M.white, true); cp.position.set(a * 9, 19, b * 9); G.add(cp); });
    } else if (kind === 'fortgate') {
      base(70, 10, 0.5, u6Lam(0x8a7a5e));
      [-1, 1].forEach(s => { G.add(u6Plain(26, 11, 4, u6Lam(0x8a7a5e), s * 19, 5.5, 0)); const bs = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.8, 15, 12), u6Lam(0x7d6d52)); bs.position.set(s * 6, 7.5, 0); G.add(bs); for (let k = 0; k < 8; k++) G.add(u6Plain(1.2, 1.2, 1.2, u6Lam(0x7d6d52), s * (9 + k * 3), 11.6, 0)); });
      G.add(u6Plain(8, 4, 4.2, u6Lam(0x7d6d52), 0, 10, 0));
      const ar = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 4.4, 14, 1, false, 0, Math.PI), M.black); ar.rotation.z = Math.PI / 2; ar.rotation.y = Math.PI / 2; ar.position.set(0, 7.2, 0); G.add(ar);
    } else if (kind === 'headframe') {
      [0, 1].forEach(k => {
        const hx = k * 26 - 13, hz = k * 10;
        G.add(u6Plain(10, 7, 8, M.brickD, hx - 6, 3.5, hz));
        [-1, 1].forEach(s => { const lg = u6Plain(0.5, 26, 0.5, M.steelD, hx + s * 3, 12, hz); lg.rotation.z = -s * 0.12; G.add(lg); const bk = u6Plain(0.4, 24, 0.4, M.steelD, hx + 5, 11, hz + s * 1.5); bk.rotation.z = 0.42; G.add(bk); });
        const wh = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.25, 6, 18), M.steelD); wh.position.set(hx, 25, hz); G.add(wh);
        G.add(u6Plain(7, 0.5, 2, M.steelD, hx, 24, hz));
      });
      const hp = new THREE.Mesh(new THREE.ConeGeometry(18, 9, 8), u6Lam(0x2b2b2b)); hp.position.set(-30, 4.5 - 1, -18); G.add(hp);
    } else if (kind === 'cooling') {
      for (let k = 0; k < 3; k++) {
        const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(13 - 6 * Math.sin(t * Math.PI * 0.85), t * 40)); }
        const ct = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), u6Lam(0xb7b7b0)); ct.position.set(k * 32 - 32, -2, (k % 2) * 14); ct.castShadow = true; G.add(ct);
      }
      const ch = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.2, 90, 12), u6Lam(0xd9d9d9)); ch.position.set(40, 43, -20); G.add(ch);
      [0, 1, 2].forEach(k => { const bd = new THREE.Mesh(new THREE.CylinderGeometry(2.3 + 0.0, 2.35, 4, 12), redBeamMat); bd.position.set(40, 70 + k * 8, -20); G.add(bd); });
    } else if (kind === 'refinery') {
      for (let k = 0; k < 5; k++) { const tk = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 10, 16), M.white); tk.position.set(k * 17 - 34, 5, -14); G.add(tk); }
      for (let k = 0; k < 4; k++) { const cl = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 30 + k * 6, 10), M.steelD); cl.position.set(k * 7 - 10, 15 + k * 3, 12); G.add(cl); }
      const fs = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 60, 8), u6Lam(0x9a9a9a)); fs.position.set(28, 30, 12); G.add(fs);
      const fl = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5, 8), new THREE.MeshBasicMaterial({ color: 0xff8a1e })); fl.position.set(28, 62.5, 12); fl.userData.noMerge = true; G.add(fl);
    }
    g.add(G);
  }

  // Environment themes — 15 presets. Weather identity (clouds/rain/fog distance/wetness/wind/
  // vegetation grading) lives in the theme; time-of-day visuals (sun, sky, stars, lights) flow
  // continuously through the 24-hour day cycle from the theme's anchor clock (see ENV ENGINE).
  const IR_THEMES = [
    { name: 'Golden Sunrise', ico: '🌅', top: 0x1e4fa8, mid: 0x7fb0e6, bot: 0xf2c98e, fog: 0xe3c9a4, fogNear: 300, fogFar: 5200,
      hemiSky: 0xd6e6fa, hemiGnd: 0x5a6a32, hemiInt: 0.60, sunCol: 0xfff0d2, sunInt: 1.14, sunY: 620, rain: false,
      sunEl: 26, sunAz: 35, sunGlow: 0xffe6b8, sunSize: 0.000057, moon: false, cloud: 0.45, cloudDark: 0.22, cloudTint: 0xffffff,
      stars: 0, windowGlow: 0, lights: 0, exposure: 0.85, water: 0x3d7a8f, ground: 0xffffff,
      clock: 340, wet: 0.05, wind: 0.2, birds: 0.7, veg: 0xf2ecd8, desc: 'Dawn breaking over dew-soft fields', perf: 'Light' },
    { name: 'Purple Twilight', ico: '🌆', top: 0x1c2350, mid: 0x8a4a6e, bot: 0xe07a5a, fog: 0x8a6a78, fogNear: 260, fogFar: 4400,
      hemiSky: 0x8a6a90, hemiGnd: 0x2a1a28, hemiInt: 0.48, sunCol: 0xff9a6a, sunInt: 0.9, sunY: 300, rain: false,
      sunEl: -3, sunAz: 242, sunGlow: 0xff9a72, sunSize: 0.000057, moon: false, cloud: 0.35, cloudDark: 0.4, cloudTint: 0xd8a8b0,
      stars: 0.3, windowGlow: 0.75, lights: 0.85, exposure: 1.06, water: 0x4a3a4a, ground: 0xe0d0c8,
      clock: 1158, wet: 0, wind: 0.25, birds: 0.15, veg: 0xd8b8b0, desc: 'Pink-purple dusk, lights waking up', perf: 'Light' },
    { name: 'Extreme Monsoon', ico: '🌧️', top: 0x3a4552, mid: 0x5b6875, bot: 0x8794a0, fog: 0x77838f, fogNear: 120, fogFar: 2600,
      hemiSky: 0xaab7c5, hemiGnd: 0x3b5228, hemiInt: 0.95, sunCol: 0xc8d2dc, sunInt: 0.45, sunY: 500, rain: true,
      sunEl: 45, sunAz: 20, sunGlow: 0x6b7480, sunSize: 0.000031, moon: false, cloud: 0.97, cloudDark: 0.5, cloudTint: 0x9aa5b1,
      stars: 0, windowGlow: 0.55, lights: 0.65, exposure: 1.0, water: 0x4b5d63, ground: 0xb8c4b0,
      clock: 840, wet: 1, wind: 0.8, birds: 0, veg: 0x86a878, desc: 'Full monsoon: rain, wet rails, green', perf: 'Medium' },
    { name: 'Moonlight Express', ico: '🌙', top: 0x02040c, mid: 0x0a1426, bot: 0x1b2b46, fog: 0x0f1828, fogNear: 150, fogFar: 3000,
      hemiSky: 0x3d5078, hemiGnd: 0x0b1220, hemiInt: 0.5, sunCol: 0x9fb8e0, sunInt: 0.42, sunY: 540, rain: false,
      sunEl: 34, sunAz: -40, sunGlow: 0x8aa4d0, sunSize: 0.000060, moon: true, cloud: 0.3, cloudDark: 0.6, cloudTint: 0x27324a,
      stars: 1, windowGlow: 1, lights: 1, exposure: 1.15, water: 0x1a2a3a, ground: 0xffffff,
      clock: 1320, wet: 0, wind: 0.15, birds: 0, veg: 0xffffff, desc: 'Moonlit night, glowing coaches', perf: 'Light' },
    { name: 'Clear Blue Sky', ico: '☀️', top: 0x0f56c8, mid: 0x7fb3e8, bot: 0xdcebf4, fog: 0xc6dcea, fogNear: 420, fogFar: 6800,
      hemiSky: 0xdfeaf8, hemiGnd: 0x5a6a32, hemiInt: 0.72, sunCol: 0xffffff, sunInt: 1.5, sunY: 700, rain: false,
      sunEl: 55, sunAz: 160, sunGlow: 0xfff6d8, sunSize: 0.000031, moon: false, cloud: 0.22, cloudDark: 0.1, cloudTint: 0xffffff,
      stars: 0, windowGlow: 0, lights: 0, exposure: 0.85, water: 0x2e7fa8, ground: 0xffffff,
      clock: 450, wet: 0, wind: 0.3, birds: 1, veg: 0xffffff, desc: 'The showcase day: blue sky, moving clouds', perf: 'Light' },
    { name: 'Dense Winter Fog', ico: '🌫️', top: 0x8f9aa6, mid: 0xb6bfc7, bot: 0xd9dde1, fog: 0xc3c9cf, fogNear: 60, fogFar: 1500,
      hemiSky: 0xcfd6dc, hemiGnd: 0x50565e, hemiInt: 0.85, sunCol: 0xdfe6ec, sunInt: 0.5, sunY: 400, rain: false,
      sunEl: 18, sunAz: 100, sunGlow: 0xe8eef2, sunSize: 0.000028, moon: false, cloud: 0.85, cloudDark: 0.18, cloudTint: 0xe8ecef,
      stars: 0, windowGlow: 0.7, lights: 0.85, exposure: 1.0, water: 0x5a6a72, ground: 0xe8e8e6,
      clock: 380, wet: 0.15, wind: 0.12, birds: 0.2, veg: 0xdde4da, desc: 'Pea-soup Bihar winter morning', perf: 'Light' },
    { name: 'Thunderstorm', ico: '⛈️', top: 0x171c26, mid: 0x2a323e, bot: 0x46505c, fog: 0x39424e, fogNear: 90, fogFar: 2000,
      hemiSky: 0x505a68, hemiGnd: 0x222c1c, hemiInt: 1.0, sunCol: 0x8a94a0, sunInt: 0.3, sunY: 480, rain: true,
      sunEl: 40, sunAz: 30, sunGlow: 0x8a94a0, sunSize: 0.000031, moon: false, cloud: 1.0, cloudDark: 0.62, cloudTint: 0x707a86,
      stars: 0, windowGlow: 0.8, lights: 1, exposure: 1.05, water: 0x39464c, ground: 0x9aa694,
      clock: 840, wet: 1, wind: 0.9, birds: 0, veg: 0x8fa880, storm: true, desc: 'Lightning, downpour, dramatic wind', perf: 'Medium' },
    { name: 'Indian Summer', ico: '🔥', top: 0x2a6ac0, mid: 0xa8c8e0, bot: 0xf0e0c0, fog: 0xe8d9b4, fogNear: 260, fogFar: 5000,
      hemiSky: 0xf2e2b8, hemiGnd: 0x6a5a30, hemiInt: 0.6, sunCol: 0xfff2c8, sunInt: 1.7, sunY: 720, rain: false,
      sunEl: 58, sunAz: 175, sunGlow: 0xfff2c0, sunSize: 0.000033, moon: false, cloud: 0.12, cloudDark: 0.05, cloudTint: 0xfff4dc,
      stars: 0, windowGlow: 0, lights: 0, exposure: 0.9, water: 0x4a8a9a, ground: 0xf2e2b8,
      clock: 810, wet: 0, wind: 0.2, birds: 0.4, veg: 0xd8c890, desc: 'Hot hazy May afternoon', perf: 'Light' },
    { name: 'Diwali Special', ico: '🪔', top: 0x0a0e24, mid: 0x1c1440, bot: 0x38204c, fog: 0x1a1430, fogNear: 200, fogFar: 3400,
      hemiSky: 0x5a3a70, hemiGnd: 0x140a1c, hemiInt: 0.44, sunCol: 0xd0a8ff, sunInt: 0.4, sunY: 460, rain: false,
      sunEl: 30, sunAz: -40, sunGlow: 0xc0a0e8, sunSize: 0.000060, moon: true, cloud: 0.2, cloudDark: 0.5, cloudTint: 0x3a2a52,
      stars: 1, windowGlow: 1, lights: 1.35, exposure: 1.2, water: 0x1a1430, ground: 0xd8d0c0,
      clock: 1185, wet: 0, wind: 0.1, birds: 0, veg: 0xcfc0a8, fest: true, desc: 'Festival of lights: diyas & string lights', perf: 'Medium' },
    { name: 'Spring Blossom', ico: '🌸', top: 0x2a70d0, mid: 0x9cc8ec, bot: 0xeaf2f8, fog: 0xdce8ec, fogNear: 380, fogFar: 6400,
      hemiSky: 0xe2f0e0, hemiGnd: 0x4e6a2a, hemiInt: 0.68, sunCol: 0xfff4d8, sunInt: 1.4, sunY: 660, rain: false,
      sunEl: 42, sunAz: 130, sunGlow: 0xfff8dc, sunSize: 0.000031, moon: false, cloud: 0.3, cloudDark: 0.12, cloudTint: 0xffffff,
      stars: 0, windowGlow: 0, lights: 0, exposure: 0.88, water: 0x2e7fa8, ground: 0xf0f6e0,
      clock: 510, wet: 0.1, wind: 0.35, birds: 1, veg: 0xb8e89c, desc: 'Mustard fields in fresh bloom', perf: 'Light' },
    { name: 'Forest Mist', ico: '🌲', top: 0x3a5a78, mid: 0x7a9aac, bot: 0xb8c8cc, fog: 0x9fb4b4, fogNear: 130, fogFar: 2600,
      hemiSky: 0xb4c8cc, hemiGnd: 0x2a3a20, hemiInt: 0.62, sunCol: 0xdce8d8, sunInt: 0.75, sunY: 420, rain: false,
      sunEl: 22, sunAz: 95, sunGlow: 0xe2f0dc, sunSize: 0.000031, moon: false, cloud: 0.6, cloudDark: 0.25, cloudTint: 0xdce8e8,
      stars: 0, windowGlow: 0.4, lights: 0.3, exposure: 0.95, water: 0x3a5a5a, ground: 0xc0d0bc,
      clock: 400, wet: 0.3, wind: 0.2, birds: 1, veg: 0x8fb894, desc: 'Mist drifting between sal trees', perf: 'Light' },
    { name: 'Industrial Night', ico: '🏭', top: 0x080a12, mid: 0x141a26, bot: 0x2a2f38, fog: 0x161c22, fogNear: 150, fogFar: 2800,
      hemiSky: 0x4a4438, hemiGnd: 0x0e1014, hemiInt: 0.46, sunCol: 0xd8b070, sunInt: 0.4, sunY: 480, rain: false,
      sunEl: 30, sunAz: -40, sunGlow: 0xd8b070, sunSize: 0.000058, moon: true, cloud: 0.45, cloudDark: 0.6, cloudTint: 0x2a2620,
      stars: 0.7, windowGlow: 1, lights: 1.3, exposure: 1.15, water: 0x14181e, ground: 0x8a8880,
      clock: 1410, wet: 0.2, wind: 0.3, birds: 0, veg: 0x6a7058, desc: 'Sodium-orange freight yards at night', perf: 'Medium' },
    { name: 'Cloudy Afternoon', ico: '☁️', top: 0x5a7290, mid: 0x9aacbe, bot: 0xcfd8df, fog: 0xb4bfc8, fogNear: 300, fogFar: 4600,
      hemiSky: 0xc4d0da, hemiGnd: 0x4a5438, hemiInt: 0.8, sunCol: 0xd8e0e8, sunInt: 0.7, sunY: 520, rain: false,
      sunEl: 34, sunAz: 195, sunGlow: 0xe2e8ee, sunSize: 0.000028, moon: false, cloud: 0.88, cloudDark: 0.22, cloudTint: 0xe2e8ee,
      stars: 0, windowGlow: 0.1, lights: 0.1, exposure: 0.95, water: 0x52707e, ground: 0xdcdcd4,
      clock: 900, wet: 0.1, wind: 0.6, birds: 0.5, veg: 0xc2d2b0, desc: 'Soft diffused overcast light', perf: 'Light' },
    { name: 'Autumn Journey', ico: '🍂', top: 0x2a5aa8, mid: 0x9ab4d0, bot: 0xf0e0c8, fog: 0xe0d0b0, fogNear: 280, fogFar: 5200,
      hemiSky: 0xf0d8b0, hemiGnd: 0x6a5428, hemiInt: 0.6, sunCol: 0xffd9a0, sunInt: 1.45, sunY: 380, rain: false,
      sunEl: 20, sunAz: 210, sunGlow: 0xffdca8, sunSize: 0.000031, moon: false, cloud: 0.3, cloudDark: 0.2, cloudTint: 0xffe4c0,
      stars: 0, windowGlow: 0.1, lights: 0.1, exposure: 0.95, water: 0x5a7a8a, ground: 0xe8d8b4,
      clock: 990, wet: 0, wind: 0.5, birds: 0.8, veg: 0xd8b878, desc: 'Golden grass and dry leaves', perf: 'Light' },
    { name: 'Cinematic Realism', ico: '🎬', top: 0x2560b8, mid: 0x90b8dc, bot: 0xe2e4ea, fog: 0xcad6dc, fogNear: 340, fogFar: 6200,
      hemiSky: 0xe4e8ec, hemiGnd: 0x54603a, hemiInt: 0.66, sunCol: 0xfff0d8, sunInt: 1.35, sunY: 640, rain: false,
      sunEl: 38, sunAz: 150, sunGlow: 0xfff2d4, sunSize: 0.000034, moon: false, cloud: 0.35, cloudDark: 0.15, cloudTint: 0xf6f6f8,
      stars: 0, windowGlow: 0, lights: 0, exposure: 0.92, water: 0x2e7fa8, ground: 0xf2f2ec,
      clock: 540, wet: 0.05, wind: 0.3, birds: 0.8, veg: 0xd4e2c0, cine: true, desc: 'Filmic grading, soft contrast', perf: 'Heavy' }
  ];


  // Shared Materials (Declared Top-Level Before Any Geometry Creation)
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x2b2d30 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.7, roughness: 0.35 });
  const oheWireMat = new THREE.LineBasicMaterial({ color: 0x1f2937 });
  const redBeamMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
  const yellowMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
  const whiteMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
  const concreteMat = new THREE.MeshLambertMaterial({ color: 0x9ca3af });
  const canopyRoofMat = new THREE.MeshLambertMaterial({ color: 0x8c4a2f });
  const buildingCreamMat = new THREE.MeshLambertMaterial({ color: 0xf2e8cf });
  const irBlueMat = new THREE.MeshLambertMaterial({ color: 0x1d4f9e });
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c4033 });
  const waterMat = new THREE.MeshLambertMaterial({ color: 0x0284c7 });
  const foliageMats = [
    new THREE.MeshLambertMaterial({ color: 0x2f6b2f }),
    new THREE.MeshLambertMaterial({ color: 0x3f7d32 }),
    new THREE.MeshLambertMaterial({ color: 0x4d8b3b })
  ];

  // =========================================================================
  // 2. THREE.JS RENDERER, SCENE, CAMERA, SKY DOME & MONSOON RAIN SETUP
  // =========================================================================
  const canvas = $('gameCanvas');

  // ---- Graphics quality presets (saved). Mobile defaults to Medium, desktop to High ----
  // perf extension fields (v4.2): rainMul particle scale · aiVis visible-AI budget ·
  // trafficMul/crowdMul/vegMul density scales · resMin adaptive-resolution floor ·
  // shadowThrottle halves shadow-map refresh rate. Order of existing fields unchanged.
  const GFX_PRESETS = [
    { aiNear: 0, name: 'Ultra Low', ico: '🪫', pr: 0.55, shadows: false, smap: 512,  shadowBox: 55,  trees: 0.25, treeShadows: false, aa: false, cullMul: 0.55, glow: false, rainMul: 0.35, aiVis: 2,  trafficMul: 0.55, crowdMul: 0.55, vegMul: 0.8, resMin: 0.55,  shadowThrottle: true },
    { aiNear: 0, name: 'Low',    ico: '🔋', pr: 1.0, shadows: false, smap: 1024, shadowBox: 70,  trees: 0.45, treeShadows: false, aa: true, cullMul: 0.8,  rainMul: 0.55, aiVis: 3,  trafficMul: 0.75, crowdMul: 0.75, vegMul: 0.9, resMin: 0.62, shadowThrottle: true },
    { aiNear: 1, name: 'Medium', ico: '⚖️', pr: 1.5, shadows: true,  smap: 1024, shadowBox: 75,  trees: 0.75, treeShadows: false, aa: true, cullMul: 1.0,  rainMul: 0.75, aiVis: 5,  trafficMul: 0.9,  crowdMul: 0.9,  vegMul: 1.0, resMin: 0.68,  shadowThrottle: true },
    { aiNear: 2, name: 'High',   ico: '💎', pr: 2.0, shadows: true,  smap: 2048, shadowBox: 95,  trees: 1.0,  treeShadows: true,  aa: true, cullMul: 1.0,  rainMul: 1.0,  aiVis: 8,  trafficMul: 1.0,  crowdMul: 1.0,  vegMul: 1.0, resMin: 0.78,  shadowThrottle: false },
    { aiNear: 3, name: 'Ultra',  ico: '🌟', pr: 2.5, shadows: true,  smap: 4096, shadowBox: 120, trees: 1.3,  treeShadows: true,  aa: true, cullMul: 1.35, rainMul: 1.0,  aiVis: 12, trafficMul: 1.0,  crowdMul: 1.0,  vegMul: 1.0, resMin: 0.85, shadowThrottle: false }
  ];
  // Effective performance state (preset baseline + adaptive degradation ladder)
  const _eff = { vegMul: 1, rainMul: 1, aiVisMul: 1, trafficMul: 1, crowdMul: 1, envAnim: 1, shadowSmall: false };
  const NATIVE_ANDROID = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform() && (typeof window.Capacitor.getPlatform !== 'function' || window.Capacitor.getPlatform() === 'android'));
  // Some Android WebView/keyboard combinations report a fine primary pointer even on a phone.
  // Native Android is always treated as touch so Lite rendering/HUD and mobile GPU caps cannot be missed.
  const IS_TOUCH = NATIVE_ANDROID || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window);
  if (typeof save.gfx !== 'number' || save.gfx < 0 || save.gfx > GFX_PRESETS.length - 1) save.gfx = IS_TOUCH ? 2 : 3;
  // UPDATE-07 (4.9.0): touch phones (2–4 GB class, e.g. Snapdragon 636 / Adreno 509 at 1080p) get presets tuned for
  // a 60 fps budget. pr is a CAP on the device pixel ratio (a 1080p phone reports ~2.75).
  var MOBILE_LITE = /[?&]lite=0/.test(location.search) ? false : (IS_TOUCH || /[?&]lite=1/.test(location.search));
  var LOW_MEM = (navigator.deviceMemory || 4) <= 2;
  if (MOBILE_LITE) {
    const M = [
      { pr: 0.8,  aa: false, shadows: false, trees: 0.3,  treeShadows: false, cullMul: 0.6,  aiVis: 2, aiNear: 0, resMin: 0.8 },
      { pr: 0.95, shadows: false, trees: 0.45, treeShadows: false, cullMul: 0.75, aiVis: 3, aiNear: 0, resMin: 0.8 },
      { pr: 1.0,  shadows: true, smap: 1024, shadowBox: 60, trees: 0.6, treeShadows: false, cullMul: 0.9, aiVis: 4, aiNear: 1, resMin: 0.78, shadowThrottle: true },
      { pr: 1.15, shadows: true, smap: 1024, shadowBox: 72, trees: 0.8, treeShadows: false, cullMul: 1.0, aiVis: 5, aiNear: 1, resMin: 0.75, shadowThrottle: true },
      { pr: 1.3,  shadows: true, smap: LOW_MEM ? 1024 : 2048, shadowBox: 90, trees: 1.0, treeShadows: true, cullMul: 1.1, aiVis: 6, aiNear: 2, resMin: 0.72, shadowThrottle: true }
    ];
    M.forEach((m, i) => { Object.assign(GFX_PRESETS[i], m); if (LOW_MEM) GFX_PRESETS[i].pr = +(GFX_PRESETS[i].pr * 0.9).toFixed(2); });
  }

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: GFX_PRESETS[save.gfx].aa !== false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GFX_PRESETS[save.gfx].pr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = GFX_PRESETS[save.gfx].shadows;
  renderer.shadowMap.type = MOBILE_LITE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;   // 4.9.0: soft PCF is ~2x the shadow cost on mobile GPUs
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfe6f2, 500, 4500);
  scene.background = new THREE.Color(0xcfe6f2);

  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.4, 9000);
  camera.position.set(60, 20, 60);

  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x4d7c0f, 0.85);
  scene.add(hemiLight);

  // Shared sun/moon direction (world space, normalized) — drives sky shader, shadows & water glints
  const sunDir = new THREE.Vector3(0.45, 0.42, -0.78).normalize();

  const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.15);
  sunLight.position.set(280, 480, 220);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(GFX_PRESETS[save.gfx].smap, GFX_PRESETS[save.gfx].smap);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 1400;
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.04;
  const dCam = GFX_PRESETS[save.gfx].shadowBox;
  sunLight.shadow.camera.left = -dCam;
  sunLight.shadow.camera.right = dCam;
  sunLight.shadow.camera.top = dCam;
  sunLight.shadow.camera.bottom = -dCam;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // ---- Procedural Atmospheric Sky: gradient + sun disk/halo + moon + drifting FBM clouds + twinkling stars ----
  const SKY_VERT = `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_Position.z = gl_Position.w * 0.99999;
    }
  `;
  const SKY_FRAG = `
    uniform vec3 topColor;
    uniform vec3 midColor;
    uniform vec3 botColor;
    uniform vec3 fogColor2;
    uniform vec3 sunDirU;
    uniform vec3 sunColorU;
    uniform float sunSize;
    uniform float moonMode;
    uniform float cloudCover;
    uniform float cloudDark;
    uniform vec3 cloudTint;
    uniform float starAmt;
    uniform float time;
    uniform float flash;
    varying vec3 vDir;

    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise(vec2 p) {
      vec2 i = floor(p); vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float v = 0.0; float a = 0.5;
      for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
      return v;
    }
    void main() {
      vec3 dir = normalize(vDir);
      float h = dir.y;
      // gentle S-curve through the whole dome: no flat bands, no hard gradient stops
      vec3 col = h > 0.0
        ? mix(midColor, topColor, pow(smoothstep(0.0, 0.85, h), 1.12))
        : mix(botColor, midColor, smoothstep(-0.04, 0.02, h));
      // horizon haze blends into scene fog so terrain never shows a seam
      // (kept soft but not bleaching: 0.62 instead of 0.80)
      col = mix(col, fogColor2, (1.0 - smoothstep(-0.04, 0.10, h)) * 0.62);

      float sd = max(dot(dir, normalize(sunDirU)), 0.0);
      float halo = pow(sd, 6.0) * 0.28 + pow(sd, 48.0) * 0.45;
      float disk = smoothstep(1.0 - sunSize * 1.15, 1.0 - sunSize, sd);
      if (moonMode > 0.5) {
        halo *= 0.35;
        float mdisk = smoothstep(1.0 - sunSize * 0.62, 1.0 - sunSize * 0.55, sd);
        col += vec3(0.85, 0.9, 1.0) * mdisk * 1.4 + sunColorU * halo;
      } else {
        col += sunColorU * halo + vec3(1.0, 0.97, 0.88) * disk * 3.0;
      }

      // stars
      if (starAmt > 0.0 && h > 0.0) {
        vec3 q = floor(dir * 320.0);
        float st = hash3(q);
        float tw = 0.6 + 0.4 * sin(time * 2.5 + st * 60.0);
        col += vec3(0.85, 0.9, 1.0) * step(0.9975, st) * tw * starAmt * smoothstep(0.02, 0.25, h);
      }

      // clouds (projected onto a high flat layer)
      if (h > 0.0) {
        vec2 uv = dir.xz / (h + 0.12) * 1.6 + vec2(time * 0.010, time * 0.004);
        float n = fbm(uv);
        float c = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.32, n);
        float thick = smoothstep(0.35, 0.95, n);
        vec3 lit = mix(cloudTint, sunColorU * 1.1 + 0.25, pow(sd, 4.0) * 0.6);
        vec3 cc = mix(lit, lit * (1.0 - cloudDark), thick);
        float fade = smoothstep(0.0, 0.12, h);
        col = mix(col, cc, c * fade * 0.92);
      }
      col += vec3(0.75, 0.8, 1.0) * flash;
      // screen-door dithering: breaks 8-bit gradient banding ("sky seams")
      float dth = hash(gl_FragCoord.xy) - 0.5;
      col += (dth / 255.0) * 2.0;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <encodings_fragment>
    }
  `;
  function makeSkyUniforms() {
    return {
      topColor: { value: new THREE.Color(0x1d4ed8) },
      midColor: { value: new THREE.Color(0x60a5fa) },
      botColor: { value: new THREE.Color(0xdbeafe) },
      fogColor2: { value: new THREE.Color(0xcfe6f2) },
      sunDirU: { value: sunDir },
      sunColorU: { value: new THREE.Color(0xfff2d0) },
      sunSize: { value: 0.0009 },
      moonMode: { value: 0 },
      cloudCover: { value: 0.42 },
      cloudDark: { value: 0.25 },
      cloudTint: { value: new THREE.Color(0xffffff) },
      starAmt: { value: 0 },
      time: { value: 0 },
      flash: { value: 0 }
    };
  }
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    uniforms: makeSkyUniforms(), vertexShader: SKY_VERT, fragmentShader: SKY_FRAG
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  // Sky-only scene used to bake a reflection cubemap (water, glass, polished rails)
  const envScene = new THREE.Scene();
  const envSkyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: skyMat.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), envSkyMat));
  const envGround = new THREE.Mesh(new THREE.CircleGeometry(90, 24), new THREE.MeshBasicMaterial({ color: 0x4a5d3a }));
  envGround.rotation.x = -Math.PI / 2; envGround.position.y = -6;
  envScene.add(envGround);
  const envRT = new THREE.WebGLCubeRenderTarget(128, { format: THREE.RGBAFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, encoding: THREE.sRGBEncoding });
  const envCam = new THREE.CubeCamera(1, 500, envRT);
  envScene.add(envCam);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envPmrem = null;
  function bakeEnvironment() {
    const prevTM = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    envCam.update(renderer, envScene);
    renderer.toneMapping = prevTM;
    if (envPmrem) envPmrem.dispose();
    envPmrem = pmrem.fromCubemap(envRT.texture);
    scene.environment = envPmrem.texture;
  }

  // Legacy sun sprite (kept for compatibility; the sky shader now draws the sun)
  const sunTex = makeTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, 62);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,250,225,0.55)');
    g.addColorStop(1, 'rgba(255,250,210,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  const sunSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: sunTex, transparent: true, opacity: 0.85, fog: false })
  );
  sunSprite.visible = false;
  scene.add(sunSprite);

  // Soft additive glow texture shared by lamps, headlights and village lights
  const glowTex = makeTex(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  // Night-light materials; opacity is driven by the theme (0 in daylight)
  const nightGlowMats = [];
  let currentWindowGlow = 0;
  function makeGlowPointsMat(color, size) {
    const m = new THREE.PointsMaterial({
      map: glowTex, color, size, sizeAttenuation: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    });
    nightGlowMats.push(m);
    return m;
  }

  // Monsoon Rain: slanted streaks (LineSegments) around the camera
  const RAIN_COUNT = 2600;
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(RAIN_COUNT * 6);
  const rainSpeed = new Float32Array(RAIN_COUNT);
  for (let i = 0; i < RAIN_COUNT; i++) {
    const x = rand(-70, 70), y = rand(0, 50), z = rand(-70, 70);
    rainPos.set([x, y, z, x + 0.12, y + 1.1, z + 0.05], i * 6);
    rainSpeed[i] = rand(34, 46);
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainSystem = new THREE.LineSegments(
    rainGeo,
    new THREE.LineBasicMaterial({ color: 0xc7d2e0, transparent: true, opacity: 0.38, depthWrite: false })
  );
  rainSystem.frustumCulled = false;
  rainSystem.visible = false;
  scene.add(rainSystem);
  let lightningT = 0, lightningCd = 8, lightningFlash = 0;

  // =========================================================================
  // ENV ENGINE — continuous 24-hour day cycle + weather manager.
  // Time-of-day visuals (sky/sun/stars/lights) flow through DAY_KEYS from the
  // game clock; the active theme contributes its weather identity (cloud cover,
  // rain, fog distance, wetness, wind, vegetation grade) and a mild sky tint so
  // every theme keeps its character at every hour. All values are smoothly
  // lerped (envCurrent -> envTarget) so nothing ever snaps.
  // =========================================================================
  const DAY_KEYS = [
    { h: 0.0, el: -34, az: -40, top: 0x02040c, mid: 0x0a1426, bot: 0x1b2b46, fog: 0x0f1828, sunCol: 0x9fb8e0, sunInt: 0.42, hemiSky: 0x3d5078, hemiGnd: 0x0b1220, hemiInt: 0.5, stars: 1, moon: 1, lights: 1, wg: 1, exp: 1.15, water: 0x1a2a3a },
    { h: 4.6, el: -20, az: -30, top: 0x040814, mid: 0x0e1a30, bot: 0x22304a, fog: 0x121c30, sunCol: 0x9fb8e0, sunInt: 0.44, hemiSky: 0x42526e, hemiGnd: 0x0e1420, hemiInt: 0.5, stars: 1, moon: 1, lights: 1, wg: 1, exp: 1.13, water: 0x1a2a3a },
    { h: 6.0, el: -1, az: 70, top: 0x24406e, mid: 0x9a5a48, bot: 0xffb874, fog: 0xc9a184, sunCol: 0xffb36b, sunInt: 1.2, hemiSky: 0xe8c8a8, hemiGnd: 0x4a4a2a, hemiInt: 0.52, stars: 0.25, moon: 0, lights: 0.8, wg: 0.6, exp: 1.0, water: 0x6a5a5a },
    { h: 7.3, el: 14, az: 105, top: 0x2a63c9, mid: 0x86b4e2, bot: 0xd6e4ec, fog: 0xc6d8e3, sunCol: 0xfff0d2, sunInt: 1.35, hemiSky: 0xd6e6fa, hemiGnd: 0x5a6a32, hemiInt: 0.62, stars: 0, moon: 0, lights: 0.2, wg: 0.05, exp: 0.9, water: 0x3d7a8f },
    { h: 12.0, el: 58, az: 160, top: 0x1e6ae0, mid: 0x9ec8ee, bot: 0xe6eef5, fog: 0xd4e2ea, sunCol: 0xffffff, sunInt: 1.5, hemiSky: 0xdfeaf8, hemiGnd: 0x5a6a32, hemiInt: 0.72, stars: 0, moon: 0, lights: 0, wg: 0, exp: 0.85, water: 0x2e7fa8 },
    { h: 16.8, el: 22, az: 210, top: 0x2a5ab8, mid: 0x9ab8d8, bot: 0xf0e2cc, fog: 0xdcd2c0, sunCol: 0xffedc4, sunInt: 1.45, hemiSky: 0xe8dcc0, hemiGnd: 0x5e6230, hemiInt: 0.64, stars: 0, moon: 0, lights: 0.1, wg: 0.05, exp: 0.92, water: 0x3d7a8f },
    { h: 18.3, el: 6, az: 232, top: 0x22306a, mid: 0xe07a45, bot: 0xffb874, fog: 0xe3a273, sunCol: 0xffa04d, sunInt: 1.7, hemiSky: 0xffd2a0, hemiGnd: 0x4a5a22, hemiInt: 0.58, stars: 0, moon: 0, lights: 0.45, wg: 0.35, exp: 1.0, water: 0x6a5a6a },
    { h: 19.3, el: -3, az: 242, top: 0x1c2350, mid: 0x8a4a6e, bot: 0xe07a5a, fog: 0x8a6a78, sunCol: 0xff9a6a, sunInt: 0.85, hemiSky: 0x8a6a90, hemiGnd: 0x2a1a28, hemiInt: 0.46, stars: 0.3, moon: 0, lights: 0.85, wg: 0.75, exp: 1.06, water: 0x4a3a4a },
    { h: 20.6, el: -14, az: 250, top: 0x0a1030, mid: 0x1c2c54, bot: 0x3a4468, fog: 0x232c44, sunCol: 0x9fb8e0, sunInt: 0.5, hemiSky: 0x3d5078, hemiGnd: 0x0e1420, hemiInt: 0.5, stars: 0.8, moon: 0.6, lights: 1, wg: 1, exp: 1.12, water: 0x1a2a3a },
    { h: 24.0, el: -34, az: -40, top: 0x02040c, mid: 0x0a1426, bot: 0x1b2b46, fog: 0x0f1828, sunCol: 0x9fb8e0, sunInt: 0.42, hemiSky: 0x3d5078, hemiGnd: 0x0b1220, hemiInt: 0.5, stars: 1, moon: 1, lights: 1, wg: 1, exp: 1.15, water: 0x1a2a3a }
  ];
  const _dkCols = ['top', 'mid', 'bot', 'fog', 'sunCol', 'hemiSky', 'hemiGnd', 'water'];
  DAY_KEYS.forEach(function (k) {
    _dkCols.forEach(c => { if (!(k[c] instanceof THREE.Color)) k[c] = new THREE.Color(k[c]); });
  });
  const _dayOut = { el: 0, az: 0, sunInt: 0, hemiInt: 0, stars: 0, moon: 0, lights: 0, wg: 0, exp: 0 };
  _dkCols.forEach(c => { _dayOut[c] = new THREE.Color(); });
  function daySample(hour) {
    const h = ((hour % 24) + 24) % 24;
    let a = DAY_KEYS[0], b = DAY_KEYS[DAY_KEYS.length - 1];
    for (let i = 0; i < DAY_KEYS.length - 1; i++) {
      if (h >= DAY_KEYS[i].h && h <= DAY_KEYS[i + 1].h) { a = DAY_KEYS[i]; b = DAY_KEYS[i + 1]; break; }
    }
    const t = clamp((h - a.h) / Math.max(0.001, b.h - a.h), 0, 1);
    const w2 = t * t * (3 - 2 * t);
    _dayOut.el = a.el + (b.el - a.el) * w2;
    _dayOut.az = a.az + (b.az - a.az) * w2;
    _dayOut.sunInt = a.sunInt + (b.sunInt - a.sunInt) * w2;
    _dayOut.hemiInt = a.hemiInt + (b.hemiInt - a.hemiInt) * w2;
    _dayOut.stars = a.stars + (b.stars - a.stars) * w2;
    _dayOut.moon = a.moon + (b.moon - a.moon) * w2;
    _dayOut.lights = a.lights + (b.lights - a.lights) * w2;
    _dayOut.wg = a.wg + (b.wg - a.wg) * w2;
    _dayOut.exp = a.exp + (b.exp - a.exp) * w2;
    _dkCols.forEach(c => { _dayOut[c].copy(a[c]).lerp(b[c], w2); });
    return _dayOut;
  }

  // Weather phases for the optional auto-weather manager
  const WEATHER_PHASES = {
    clear:    { cloud: 0.15, rain: 0,   fogMul: 1.05, wet: 0,   wind: 0.25 },
    cloudy:   { cloud: 0.7,  rain: 0,   fogMul: 1.0,  wet: 0,   wind: 0.5 },
    overcast: { cloud: 0.9,  rain: 0,   fogMul: 0.9,  wet: 0.1, wind: 0.6 },
    drizzle:  { cloud: 0.85, rain: 0.4, fogMul: 0.85, wet: 0.5, wind: 0.5 },
    monsoon:  { cloud: 1.0,  rain: 1,   fogMul: 0.62, wet: 1,   wind: 0.85 },
    fogbank:  { cloud: 0.4,  rain: 0,   fogMul: 0.45, wet: 0.15, wind: 0.1 }
  };
  const WEATHER_SEQ = ['clear', 'clear', 'cloudy', 'overcast', 'drizzle', 'monsoon', 'monsoon', 'cloudy', 'clear', 'fogbank'];
  const weatherW = { phase: 'clear', next: 150, from: WEATHER_PHASES.clear, to: WEATHER_PHASES.clear, t: 1, T: 60 };
  function updateWeather(dt) {
    if (!save.autoWeather) return;
    weatherW.next -= dt;
    if (weatherW.next <= 0) {
      weatherW.next = rand(140, 260);
      let ph = WEATHER_SEQ[randi(0, WEATHER_SEQ.length - 1)];
      if (ph === weatherW.phase) ph = WEATHER_SEQ[(WEATHER_SEQ.indexOf(ph) + 3) % WEATHER_SEQ.length];
      weatherW.from = WEATHER_PHASES[weatherW.phase];
      weatherW.to = WEATHER_PHASES[ph];
      weatherW.phase = ph;
      weatherW.t = 0;
      msg(`🌦 Weather ahead: ${ph === 'fogbank' ? 'fog banks' : ph}`, 3600);
    }
    if (weatherW.t < 1) weatherW.t = Math.min(1, weatherW.t + dt / 60);
  }
  function weatherBlend(key) {
    const w = weatherW;
    const ws = w.t * w.t * (3 - 2 * w.t);
    return w.from[key] + (w.to[key] - w.from[key]) * ws;
  }

  // envCurrent / envTarget: complete blended environment state
  const envFieldsNum = ['sunEl', 'sunAz', 'sunInt', 'hemiInt', 'fogNear', 'fogFar', 'sunSize', 'cloud', 'cloudDark', 'stars', 'moon', 'lights', 'wg', 'exp', 'wet', 'wind', 'birds', 'rainAmt'];
  const envFieldsCol = ['top', 'mid', 'bot', 'fog', 'sunCol', 'sunGlow', 'hemiSky', 'hemiGnd', 'cloudTint', 'water', 'ground', 'veg'];
  function blankEnv() {
    const e = {};
    envFieldsNum.forEach(k => e[k] = 0);
    envFieldsCol.forEach(k => e[k] = new THREE.Color(0xffffff));
    return e;
  }
  const envE = blankEnv();
  const envT = blankEnv();
  const _thC = new THREE.Color();
  function computeEnvTarget() {
    const th = IR_THEMES[save.theme];
    const D = daySample(gameClock / 60);
    // time layer
    envT.top.copy(D.top); envT.mid.copy(D.mid); envT.bot.copy(D.bot); envT.fog.copy(D.fog);
    envT.sunCol.copy(D.sunCol); envT.hemiSky.copy(D.hemiSky); envT.hemiGnd.copy(D.hemiGnd); envT.water.copy(D.water);
    envT.sunEl = D.el; envT.sunAz = D.az; envT.sunInt = D.sunInt; envT.hemiInt = D.hemiInt;
    envT.stars = D.stars; envT.moon = D.moon; envT.lights = D.lights; envT.wg = D.wg; envT.exp = D.exp;
    // weather identity from theme (with mild sky tint to keep theme character)
    _thC.setHex(th.top); envT.top.lerp(_thC, 0.3);
    _thC.setHex(th.mid); envT.mid.lerp(_thC, 0.3);
    _thC.setHex(th.bot); envT.bot.lerp(_thC, 0.3);
    _thC.setHex(th.fog); envT.fog.lerp(_thC, 0.35);
    envT.sunGlow.setHex(th.sunGlow); envT.sunSize = th.sunSize;
    envT.fogNear = th.fogNear; envT.fogFar = th.fogFar;
    envT.cloud = th.cloud; envT.cloudDark = th.cloudDark; envT.cloudTint.setHex(th.cloudTint);
    envT.ground.setHex(th.ground); envT.veg.setHex(th.veg || 0xffffff);
    envT.wet = th.wet; envT.wind = th.wind; envT.birds = th.birds;
    envT.rainAmt = th.rain ? 1 : 0;
    if (th.fest) envT.lights = Math.max(envT.lights, 1.35);
    // optional auto-weather blends over the theme's weather
    if (save.autoWeather) {
      envT.cloud = Math.max(envT.cloud, weatherBlend('cloud'));
      envT.rainAmt = Math.max(envT.rainAmt, weatherBlend('rain'));
      envT.fogFar = th.fogFar * weatherBlend('fogMul');
      envT.wet = Math.max(envT.wet, weatherBlend('wet'));
      envT.wind = Math.max(envT.wind, weatherBlend('wind'));
    }
    // heavy rain dims the sun
    const dim = Math.max(0, envT.rainAmt - 0.3);
    envT.sunInt *= 1 - 0.55 * dim;
    envT.hemiInt *= 1 - 0.3 * dim;
    envT.fog.lerp(_thC.setHex(0x8a929c), dim * 0.25);
  }
  let envBakeT = 0;
  function updateEnv(dt) {
    computeEnvTarget();
    const k = 1 - Math.exp(-dt * 0.85);
    envFieldsNum.forEach(f => { envE[f] += (envT[f] - envE[f]) * k; });
    envFieldsCol.forEach(f => { envE[f].lerp(envT[f], k); });
    applyEnvToScene(dt);
    // re-bake reflections periodically while the sky is visibly changing
    envBakeT -= dt;
    if (envBakeT <= 0) {
      let delta = 0;
      delta += Math.abs(envE.sunInt - envT.sunInt) + Math.abs(envE.lights - envT.lights);
      delta += envE.top.getHex() !== envT.top.getHex() ? 0.05 : 0;
      if (delta > 0.02) { try { bakeEnvironment(); } catch (e) {} envBakeT = 2.2; }
      else envBakeT = 0.8;
    }
  }
  function applyEnvToScene(dt) {
    const U = skyMat.uniforms;
    // sky/fog uniforms are set below with convertSRGBToLinear (r128 wash fix)
    scene.fog.near = envE.fogNear;
    scene.fog.far = envE.fogFar;
    scene.background.copy(envE.fog);
    hemiLight.color.copy(envE.hemiSky);
    hemiLight.groundColor.copy(envE.hemiGnd);
    hemiLight.intensity = envE.hemiInt;
    sunLight.color.copy(envE.sunCol);
    sunLight.intensity = envE.sunInt;
    const el = THREE.MathUtils.degToRad(envE.sunEl), az = THREE.MathUtils.degToRad(envE.sunAz);
    sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize();
    // r128 colour pipeline: hex colours are raw sRGB values; outputEncoding
    // re-encodes them → washed pale sky/fog. Convert once here (theme hexes
    // are authored in sRGB) so the sky shader outputs the intended colours.
    U.topColor.value.copy(envE.top).convertSRGBToLinear();
    U.midColor.value.copy(envE.mid).convertSRGBToLinear();
    U.botColor.value.copy(envE.bot).convertSRGBToLinear();
    U.fogColor2.value.copy(envE.fog).convertSRGBToLinear();
    scene.fog.color.copy(envE.fog).convertSRGBToLinear();
    U.sunColorU.value.copy(envE.sunGlow).convertSRGBToLinear();
    U.sunSize.value = envE.sunSize;
    U.moonMode.value = envE.moon > 0.5 ? 1 : 0;
    U.cloudCover.value = envE.cloud;
    U.cloudDark.value = envE.cloudDark;
    U.cloudTint.value.copy(envE.cloudTint).convertSRGBToLinear();
    U.starAmt.value = envE.stars;
    renderer.toneMappingExposure = envE.exp;
    // rain system (drawRange scales particle count with intensity)
    rainSystem.visible = envE.rainAmt > 0.02;
    rainSystem.material.opacity = 0.38 * envE.rainAmt;
    const dropCount = Math.floor(RAIN_COUNT * envE.rainAmt);
    rainGeo.setDrawRange(0, dropCount * 2);
    if (CAB) {   // I13: wiper mode → sweep rate (Auto follows the rain)
      cabWiperRate = CAB.wiperRate(envE.rainAmt);
      if ((cabWiperRate > 0) !== wiperOn) { wiperOn = cabWiperRate > 0; updateCabDeskUI(); }
    } else if (envE.rainAmt > 0.4 && !wiperOn) { wiperOn = true; updateCabDeskUI(); }
    // coach windows / station lights / tail glow
    currentWindowGlow = CAB ? CAB.windowGlow(envE.wg, envE.lights > 0.3) : envE.wg;   // I13 coach lights
    const glowK = Math.min(1.4, envE.lights);
    nightGlowMats.forEach(m => { m.opacity = glowK * (m === poolMat ? 0.5 : 1); m.visible = glowK > 0.02; });
    tailGlowMat.opacity = 0.25 + glowK * 0.7;
    // ground / water / vegetation grading (+ wetness darkening)
    groundMat.color.copy(envE.ground).multiplyScalar(1 - 0.28 * envE.wet);
    waterMatHD.color.copy(envE.water).multiplyScalar(1 - 0.3 * envE.wet);
    leafMat.color.copy(envE.veg);
    palmLeafMat.color.copy(envE.veg);
    const fogC2 = envE.fog;
    ridgeMats.forEach(m => { m.color.copy(m.userData.baseTint).lerp(fogC2, m.userData.haze + (envE.rainAmt > 0.4 ? 0.3 : 0)); });
    envGround.material.color.copy(envE.moon > 0.5 ? _thC.setHex(0x0c1220) : _thC.setHex(0x4a5d3a));
    // headlights come on automatically as natural light falls
    if (envE.lights > 0.3 && !_duskLit) {   // I13: switched on once as dusk falls; the driver can still turn them off
      _duskLit = true;
      if (!headlightOn) { if (CAB) CAB.set('extLights', 'bright', 'auto'); else { headlightOn = true; if (headlight) headlight.intensity = 2.2; updateCabDeskUI(); } }
    } else if (envE.lights < 0.2) _duskLit = false;
    // birds flock by day
    updateBirds(dt);
  }

  // ---- Birds: lightweight Points flock circling ahead of the camera by day ----
  const BIRD_N = 26;
  const birdGeo = new THREE.BufferGeometry();
  const birdPos = new Float32Array(BIRD_N * 3);
  const birdSeed = [];
  for (let i = 0; i < BIRD_N; i++) birdSeed.push({ a: rand(0, 6.28), r: rand(14, 55), h: rand(18, 46), sp: rand(0.25, 0.6), ph: rand(0, 6.28) });
  birdGeo.setAttribute('position', new THREE.BufferAttribute(birdPos, 3));
  const birdMat = new THREE.PointsMaterial({ map: glowTex, color: 0x2a2f38, size: 1.6, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, fog: true });
  const birdPts = new THREE.Points(birdGeo, birdMat);
  birdPts.frustumCulled = false;
  birdPts.visible = false;
  scene.add(birdPts);
  function updateBirds(dt) {
    birdMat.opacity = envE.birds * 0.85;
    birdPts.visible = envE.birds > 0.15;
    if (!birdPts.visible) return;
    for (let i = 0; i < BIRD_N; i++) {
      const b = birdSeed[i];
      b.a += b.sp * dt;
      const x = camera.position.x + Math.cos(b.a) * b.r + Math.sin(simTime * 0.7 + b.ph) * 3;
      const y = b.h + Math.sin(simTime * 1.3 + b.ph) * 2.2;
      const z = camera.position.z + Math.sin(b.a) * b.r + Math.cos(simTime * 0.6 + b.ph) * 3;
      birdPos[i * 3] = x; birdPos[i * 3 + 1] = y; birdPos[i * 3 + 2] = z;
    }
    birdGeo.attributes.position.needsUpdate = true;
  }

  // Per-frame distance culling registry {obj, c: Vector3, r: range}
  const distCull = [];
  function registerCull(obj, center, range) {
    obj.frustumCulled = obj.isInstancedMesh ? false : obj.frustumCulled;
    distCull.push({ obj, c: center.clone(), r2: range * range });
  }

  // =========================================================================
  // 2b. REGIONAL NETWORK — 139-STATION JHARKHAND & BIHAR GAME GRAPH + JOURNEY MODE
  // The full network is lightweight data; only the selected journey is generated in 3D.
  // =========================================================================
  const NET_RAW = [
    // ---- JHARKHAND (54) ---- id, en, hi, stCode, bio, cat(T=junction/terminal,J=junction,S=halt)
    ['tatanagar', 'Tatanagar Jn', 'टाटानगर जं.', 'JH', 'steel', 'T'],
    ['adityapur', 'Adityapur', 'आदित्यपुर', 'JH', 'steel', 'S'],
    ['gamharia', 'Gamharia', 'गम्हरिया', 'JH', 'steel', 'S'],
    ['chandil', 'Chandil Jn', 'चांडिल जं.', 'JH', 'plateau', 'J'],
    ['salgajhari', 'Salgajhari', 'सालगाझरी', 'JH', 'forest', 'S'],
    ['govindpur', 'Govindpur PH', 'गोविंदपुर', 'JH', 'forest', 'S'],
    ['asanboni', 'Asanboni', 'असनबोनी', 'JH', 'steel', 'S'],
    ['rakha_mines', 'Rakha Mines', 'राखा माइंस', 'JH', 'forest', 'S'],
    ['ghatsila', 'Ghatsila', 'घाटशिला', 'JH', 'forest', 'S'],
    ['sini', 'Sini Jn', 'सिनी जं.', 'JH', 'forest', 'J'],
    ['rajkharsawan', 'Rajkharsawan Jn', 'राजखरसावाँ जं.', 'JH', 'forest', 'J'],
    ['chakradharpur', 'Chakradharpur', 'चक्रधरपुर', 'JH', 'forest', 'J'],
    ['goilkera', 'Goilkera', 'गोइलकेरा', 'JH', 'forest', 'S'],
    ['manoharpur', 'Manoharpur', 'मनोहरपुर', 'JH', 'forest', 'S'],
    ['chaibasa', 'Chaibasa', 'चाईबासा', 'JH', 'forest', 'J'],
    ['dangoaposi', 'Dangoaposi', 'डंगोआपोसी', 'JH', 'forest', 'S'],
    ['noamundi', 'Noamundi', 'नोआमुंडी', 'JH', 'forest', 'S'],
    ['barajamda', 'Barajamda', 'बरजामडा', 'JH', 'forest', 'S'],
    ['muri', 'Muri Jn', 'मुरी जं.', 'JH', 'plateau', 'J'],
    ['tatisilwai', 'Tatisilwai', 'टाटीसिलवई', 'JH', 'plateau', 'S'],
    ['namkom', 'Namkom', 'नामकुम', 'JH', 'plateau', 'S'],
    ['ranchi', 'Ranchi Jn', 'रांची जं.', 'JH', 'plateau', 'T'],
    ['hatia', 'Hatia', 'हटिया', 'JH', 'plateau', 'J'],
    ['barkakana', 'Barkakana Jn', 'बरकाकाना जं.', 'JH', 'plateau', 'J'],
    ['ramgarh', 'Ramgarh Cantt', 'रामगढ़ छावनी', 'JH', 'plateau', 'J'],
    ['patratu', 'Patratu', 'पटरातू', 'JH', 'plateau', 'S'],
    ['hazaribagh_town', 'Hazaribagh Town', 'हजारीबाग टाउन', 'JH', 'plateau', 'J'],
    ['koderma', 'Koderma Jn', 'कोडरमा जं.', 'JH', 'south', 'J'],
    ['bokaro', 'Bokaro Steel City', 'बोकारो स्टील सिटी', 'JH', 'coal', 'J'],
    ['chandrapura', 'Chandrapura Jn', 'चंद्रपुरा जं.', 'JH', 'coal', 'J'],
    ['gomoh', 'Gomoh Jn', 'गोमोह जं.', 'JH', 'coal', 'J'],
    ['dhanbad', 'Dhanbad Jn', 'धनबाद जं.', 'JH', 'coal', 'T'],
    ['sindri', 'Sindri Town', 'सिंदरी टाउन', 'JH', 'coal', 'S'],
    ['bokaro_thermal', 'Bokaro Thermal', 'बोकारो थर्मल', 'JH', 'coal', 'S'],
    ['parasnath', 'Parasnath', 'पारसनाथ', 'JH', 'coal', 'S'],
    ['hazaribagh_road', 'Hazaribagh Road', 'हजारीबाग रोड', 'JH', 'south', 'S'],
    ['ray', 'Ray', 'राय', 'JH', 'dry', 'S'],
    ['khalari', 'Khalari', 'खलारी', 'JH', 'dry', 'S'],
    ['tori', 'Tori Jn', 'टोरी जं.', 'JH', 'dry', 'J'],
    ['latehar', 'Latehar', 'लतेहार', 'JH', 'dry', 'S'],
    ['barwadih', 'Barwadih Jn', 'बरवाडीह जं.', 'JH', 'dry', 'J'],
    ['daltonganj', 'Daltonganj', 'डालटनगंज', 'JH', 'dry', 'J'],
    ['garhwa_road', 'Garhwa Road Jn', 'गढ़वा रोड जं.', 'JH', 'dry', 'J'],
    ['garhwa_town', 'Garhwa Town', 'गढ़वा टाउन', 'JH', 'dry', 'S'],
    ['jamtara', 'Jamtara', 'जामताड़ा', 'JH', 'santhal', 'S'],
    ['madhupur', 'Madhupur Jn', 'मधुपुर जं.', 'JH', 'santhal', 'J'],
    ['jasidih', 'Jasidih Jn', 'जसिडीह जं.', 'JH', 'santhal', 'J'],
    ['deoghar', 'Deoghar', 'देवघर', 'JH', 'santhal', 'S'],
    ['dumka', 'Dumka', 'डुमका', 'JH', 'santhal', 'J'],
    ['hansdiha', 'Hansdiha', 'हांसडीहा', 'JH', 'santhal', 'S'],
    ['godda', 'Godda', 'गोड्डा', 'JH', 'santhal', 'S'],
    ['pakur', 'Pakur', 'पाकुड़', 'JH', 'santhal', 'S'],
    ['barharwa', 'Barharwa Jn', 'बरहरवा जं.', 'JH', 'santhal', 'J'],
    ['sahibganj', 'Sahibganj', 'साहिबगंज', 'JH', 'east', 'T'],
    // ---- BIHAR (85) ----
    ['patna', 'Patna Jn', 'पटना जं.', 'BR', 'city', 'T'],
    ['phulwari', 'Phulwari Sharif', 'फुलवारी शरीफ', 'BR', 'city', 'S'],
    ['danapur', 'Danapur', 'दानापुर', 'BR', 'city', 'J'],
    ['bihta', 'Bihta', 'बिहटा', 'BR', 'farm', 'S'],
    ['rajendra_nagar', 'Rajendra Nagar Tml', 'राजेंद्र नगर टर्मिनल', 'BR', 'city', 'T'],
    ['patna_saheb', 'Patna Saheb', 'पटना साहेब', 'BR', 'city', 'S'],
    ['fatuha', 'Fatuha Jn', 'फतुहा जं.', 'BR', 'farm', 'J'],
    ['bakhtiyarpur', 'Bakhtiyarpur Jn', 'बख्तियारपुर जं.', 'BR', 'south', 'J'],
    ['patliputra', 'Patliputra Tml', 'पाटलिपुत्र टर्मिनल', 'BR', 'city', 'T'],
    ['paharpur', 'Paharpur', 'पहाड़पुर', 'BR', 'south', 'S'],
    ['gaya', 'Gaya Jn', 'गया जं.', 'BR', 'south', 'T'],
    ['jehanabad', 'Jehanabad', 'जहानाबाद', 'BR', 'south', 'J'],
    ['punpun', 'Punpun', 'पुनपुन', 'BR', 'south', 'S'],
    ['guraru', 'Guraru', 'गुरुआ', 'BR', 'south', 'S'],
    ['rafiganj', 'Rafiganj', 'राफीगंज', 'BR', 'south', 'S'],
    ['dehri', 'Dehri-on-Sone', 'डेहरी ऑन सोन', 'BR', 'south', 'J'],
    ['sasaram', 'Sasaram', 'सासाराम', 'BR', 'south', 'J'],
    ['bikramganj', 'Bikramganj', 'बिक्रमगंज', 'BR', 'farm', 'S'],
    ['ara', 'Ara Jn', 'आरा जं.', 'BR', 'farm', 'J'],
    ['bihiya', 'Bihiya', 'बिहिया', 'BR', 'farm', 'S'],
    ['dumraon', 'Dumraon', 'डुमराँव', 'BR', 'farm', 'S'],
    ['buxar', 'Buxar', 'बक्सर', 'BR', 'farm', 'J'],
    ['harnaut', 'Harnaut', 'हरनौत', 'BR', 'south', 'S'],
    ['bihar_sharif', 'Bihar Sharif', 'बिहार शरीफ', 'BR', 'south', 'J'],
    ['rajgir', 'Rajgir', 'राजगीर', 'BR', 'south', 'S'],
    ['tilaiya', 'Tilaiya Jn', 'टिलैया जं.', 'BR', 'south', 'J'],
    ['nawada', 'Nawada', 'नवादा', 'BR', 'south', 'S'],
    ['warisaliganj', 'Warisaliganj', 'वरीसलीगंज', 'BR', 'south', 'S'],
    ['barh', 'Barh', 'बारह', 'BR', 'farm', 'S'],
    ['mokama', 'Mokama', 'मोकामा', 'BR', 'farm', 'J'],
    ['barhiya', 'Barhiya', 'बरहिया', 'BR', 'farm', 'S'],
    ['lakhisarai', 'Lakhisarai', 'लखीसराय', 'BR', 'south', 'J'],
    ['kiul', 'Kiul Jn', 'किऊल जं.', 'BR', 'south', 'J'],
    ['jamui', 'Jamui', 'जमुई', 'BR', 'south', 'S'],
    ['gidhaur', 'Gidhaur', 'गिधौर', 'BR', 'south', 'S'],
    ['jhajha', 'Jhajha', 'झाझा', 'BR', 'south', 'J'],
    ['jamalpur', 'Jamalpur Jn', 'जमालपुर जं.', 'BR', 'east', 'J'],
    ['munger', 'Munger', 'मुंगेर', 'BR', 'east', 'S'],
    ['sultanganj', 'Sultanganj', 'सुल्तानगंज', 'BR', 'east', 'S'],
    ['bhagalpur', 'Bhagalpur Jn', 'भागलपुर जं.', 'BR', 'east', 'T'],
    ['kahalgaon', 'Kahalgaon', 'कहलगाँव', 'BR', 'east', 'S'],
    ['barahat', 'Barahat Jn', 'बरहट जं.', 'BR', 'east', 'J'],
    ['banka', 'Banka', 'बांका', 'BR', 'east', 'S'],
    ['mandar_hill', 'Mandar Hill', 'मंदार हिल', 'BR', 'east', 'S'],
    ['sonpur', 'Sonpur Jn', 'सोनपुर जं.', 'BR', 'farm', 'J'],
    ['hajipur', 'Hajipur Jn', 'हाजीपुर जं.', 'BR', 'farm', 'J'],
    ['dighwara', 'Dighwara', 'डीघवारा', 'BR', 'farm', 'S'],
    ['chhapra', 'Chhapra Jn', 'छपरा जं.', 'BR', 'farm', 'T'],
    ['ekma', 'Ekma', 'एकमा', 'BR', 'farm', 'S'],
    ['siwan', 'Siwan Jn', 'सीवान जं.', 'BR', 'farm', 'J'],
    ['shahpur', 'Shahpur Patoree', 'शाहपुर पटोरी', 'BR', 'farm', 'S'],
    ['muzaffarpur', 'Muzaffarpur Jn', 'मुजफ्फरपुर जं.', 'BR', 'farm', 'T'],
    ['dholi', 'Dholi', 'ढोली', 'BR', 'farm', 'S'],
    ['samastipur', 'Samastipur Jn', 'समस्तीपुर जं.', 'BR', 'farm', 'J'],
    ['dalsinghsarai', 'Dalsinghsarai', 'दलसिंहसराय', 'BR', 'farm', 'S'],
    ['motipur', 'Motipur', 'मोतीपुर', 'BR', 'farm', 'S'],
    ['barauni', 'Barauni Jn', 'बरौनी जं.', 'BR', 'farm', 'J'],
    ['begusarai', 'Begusarai', 'बेगूसराय', 'BR', 'farm', 'S'],
    ['lakhminia', 'Lakhminia', 'लखमीनिया', 'BR', 'farm', 'S'],
    ['khagaria', 'Khagaria Jn', 'खगड़िया जं.', 'BR', 'east', 'J'],
    ['mansi', 'Mansi Jn', 'मनसी जं.', 'BR', 'east', 'J'],
    ['bapudham_motihari', 'Bapudham Motihari', 'बापूधाम मोतिहारी', 'BR', 'farm', 'J'],
    ['sagauli', 'Sagauli Jn', 'सगौली जं.', 'BR', 'farm', 'J'],
    ['bettiah', 'Bettiah', 'बेतिया', 'BR', 'farm', 'S'],
    ['narkatiaganj', 'Narkatiaganj Jn', 'नरकाटियागंज जं.', 'BR', 'farm', 'J'],
    ['raxaul', 'Raxaul Jn', 'रक्सौल जं.', 'BR', 'farm', 'T'],
    ['sitamarhi', 'Sitamarhi Jn', 'सीतामढ़ी जं.', 'BR', 'mithila', 'J'],
    ['janakpur_road', 'Janakpur Road', 'जनकपुर रोड', 'BR', 'mithila', 'S'],
    ['darbhanga', 'Darbhanga Jn', 'दरभंगा जं.', 'BR', 'mithila', 'T'],
    ['sakri', 'Sakri Jn', 'सकरी जं.', 'BR', 'mithila', 'J'],
    ['madhubani', 'Madhubani', 'मधुबनी', 'BR', 'mithila', 'S'],
    ['jaynagar', 'Jaynagar', 'जयनगर', 'BR', 'mithila', 'T'],
    ['jhanjharpur', 'Jhanjharpur Jn', 'झंझारपुर जं.', 'BR', 'mithila', 'J'],
    ['supaul', 'Supaul', 'सुपौल', 'BR', 'east', 'S'],
    ['saharsha', 'Saharsa Jn', 'सहरसा जं.', 'BR', 'east', 'J'],
    ['madhepura', 'Dauram Madhepura', 'दौराम मधेपुरा', 'BR', 'east', 'S'],
    ['banmankhi', 'Banmankhi Jn', 'बनमनखी जं.', 'BR', 'east', 'J'],
    ['purnea', 'Purnea Jn', 'पूर्णिया जं.', 'BR', 'east', 'J'],
    ['katihar', 'Katihar Jn', 'कटिहार जं.', 'BR', 'east', 'T'],
    ['naugachia', 'Naugachia', 'नौगाछिया', 'BR', 'east', 'S'],
    ['kursela', 'Kursela', 'कुरसेला', 'BR', 'east', 'S'],
    ['araria', 'Araria Court', 'अररिया कोर्ट', 'BR', 'east', 'J'],
    ['forbesganj', 'Forbesganj Jn', 'फॉर्ब्सगंज जं.', 'BR', 'east', 'J'],
    ['jogbani', 'Jogbani', 'जोगबनी', 'BR', 'east', 'T'],
    ['kishanganj', 'Kishanganj', 'किशनगंज', 'BR', 'east', 'J']
  ];
  const NET_EDGES_RAW = [
    // Jamshedpur & Singhbhum
    ['tatanagar', 'adityapur'], ['adityapur', 'gamharia'], ['gamharia', 'asanboni'],
    ['asanboni', 'govindpur'], ['govindpur', 'salgajhari'], ['salgajhari', 'chandil'],
    ['ghatsila', 'rakha_mines'], ['rakha_mines', 'tatanagar'],
    ['tatanagar', 'sini'], ['sini', 'rajkharsawan'], ['rajkharsawan', 'chakradharpur'],
    ['chakradharpur', 'goilkera'], ['goilkera', 'manoharpur'],
    ['chakradharpur', 'chaibasa'], ['chaibasa', 'dangoaposi'], ['dangoaposi', 'noamundi'], ['noamundi', 'barajamda'],
    // Ranchi & plateau
    ['chandil', 'muri'], ['muri', 'tatisilwai'], ['tatisilwai', 'ranchi'], ['ranchi', 'namkom'],
    ['ranchi', 'hatia'], ['hatia', 'barkakana'], ['muri', 'barkakana'],
    ['barkakana', 'patratu'], ['patratu', 'ramgarh'], ['ramgarh', 'hazaribagh_town'],
    ['hazaribagh_town', 'koderma'],
    // Palamu
    ['patratu', 'ray'], ['ray', 'tori'], ['tori', 'khalari'], ['tori', 'latehar'],
    ['latehar', 'barwadih'], ['barwadih', 'daltonganj'], ['daltonganj', 'garhwa_road'], ['garhwa_road', 'garhwa_town'],
    // Dhanbad & Bokaro
    ['bokaro', 'chandrapura'], ['chandrapura', 'bokaro_thermal'], ['chandrapura', 'gomoh'],
    ['bokaro', 'gomoh'], ['gomoh', 'dhanbad'], ['dhanbad', 'sindri'],
    ['gomoh', 'parasnath'], ['dhanbad', 'hazaribagh_road'], ['hazaribagh_road', 'koderma'],
    // Santhal Pargana
    ['dhanbad', 'jamtara'], ['jamtara', 'madhupur'], ['madhupur', 'jasidih'],
    ['jasidih', 'deoghar'], ['jasidih', 'dumka'], ['dumka', 'hansdiha'], ['hansdiha', 'godda'],
    ['hansdiha', 'barharwa'], ['barharwa', 'sahibganj'], ['barharwa', 'pakur'],
    // Gaya & south Bihar
    ['koderma', 'paharpur'], ['paharpur', 'gaya'],
    ['gaya', 'jehanabad'], ['jehanabad', 'punpun'], ['punpun', 'patna'],
    ['gaya', 'guraru'], ['guraru', 'rafiganj'], ['rafiganj', 'dehri'], ['dehri', 'sasaram'],
    ['sasaram', 'bikramganj'], ['bikramganj', 'bihiya'],
    ['bihiya', 'dumraon'], ['dumraon', 'buxar'],
    // Patna metro
    ['patna', 'rajendra_nagar'], ['patna', 'phulwari'], ['phulwari', 'danapur'],
    ['danapur', 'bihta'], ['bihta', 'ara'],
    ['rajendra_nagar', 'patliputra'], ['patna', 'patna_saheb'], ['patna_saheb', 'fatuha'],
    // Nalanda & Nawada
    ['fatuha', 'bakhtiyarpur'], ['bakhtiyarpur', 'barh'], ['bakhtiyarpur', 'bihar_sharif'],
    ['bihar_sharif', 'harnaut'], ['harnaut', 'patna'], ['bihar_sharif', 'rajgir'],
    ['rajgir', 'tilaiya'], ['tilaiya', 'koderma'], ['rajgir', 'nawada'],
    ['nawada', 'warisaliganj'], ['warisaliganj', 'kiul'],
    // Lakhisarai & Jamui
    ['barh', 'mokama'], ['mokama', 'barhiya'], ['barhiya', 'lakhisarai'], ['lakhisarai', 'kiul'],
    ['kiul', 'jamui'], ['jamui', 'gidhaur'], ['gidhaur', 'jhajha'], ['jhajha', 'jasidih'], ['jhajha', 'jamalpur'],
    // Bhagalpur, Munger & Banka
    ['kiul', 'jamalpur'], ['jamalpur', 'munger'], ['munger', 'bhagalpur'],
    ['bhagalpur', 'sultanganj'], ['bhagalpur', 'kahalgaon'], ['kahalgaon', 'sahibganj'],
    ['bhagalpur', 'barahat'], ['barahat', 'banka'], ['banka', 'mandar_hill'],
    // Vaishali & Saran
    ['patliputra', 'sonpur'], ['sonpur', 'hajipur'], ['hajipur', 'dighwara'],
    ['dighwara', 'chhapra'], ['chhapra', 'ekma'], ['ekma', 'siwan'], ['siwan', 'shahpur'],
    // Muzaffarpur & Samastipur
    ['hajipur', 'muzaffarpur'], ['muzaffarpur', 'motipur'], ['motipur', 'narkatiaganj'],
    ['narkatiaganj', 'bettiah'], ['bettiah', 'sagauli'], ['sagauli', 'bapudham_motihari'],
    ['bapudham_motihari', 'raxaul'],
    ['muzaffarpur', 'sitamarhi'], ['sitamarhi', 'janakpur_road'],
    ['muzaffarpur', 'dholi'], ['dholi', 'samastipur'], ['samastipur', 'darbhanga'],
    ['sitamarhi', 'darbhanga'],
    // Mithila
    ['darbhanga', 'sakri'], ['sakri', 'jaynagar'], ['sakri', 'madhubani'], ['darbhanga', 'jhanjharpur'], ['jhanjharpur', 'jaynagar'], ['madhubani', 'jaynagar'],
    // Begusarai & Kosi
    ['samastipur', 'dalsinghsarai'], ['dalsinghsarai', 'barauni'],
    ['barauni', 'begusarai'], ['begusarai', 'lakhminia'], ['lakhminia', 'mansi'],
    ['mansi', 'khagaria'], ['mansi', 'saharsha'], ['saharsha', 'supaul'], ['supaul', 'forbesganj'],
    ['saharsha', 'madhepura'], ['madhepura', 'banmankhi'], ['banmankhi', 'purnea'],
    // Seemanchal & east
    ['khagaria', 'naugachia'], ['naugachia', 'katihar'],
    ['katihar', 'kursela'], ['kursela', 'araria'], ['araria', 'forbesganj'], ['forbesganj', 'jogbani'],
    ['katihar', 'kishanganj'], ['katihar', 'purnea']
  ];
  // Build station metadata map (deduplicated by id) + adjacency map
  const NET = new Map();
  NET_RAW.forEach(r => {
    if (NET.has(r[0])) return;
    NET.set(r[0], { id: r[0], en: r[1], hi: r[2], stCode: r[3], bio: r[4], cat: r[5], term: r[5] === 'T', code: u6CodeOf(r[0]) });
  });
  const ADJ = new Map();
  NET.forEach((st, id) => ADJ.set(id, []));
  const NET_EDGES = [];
  const _edgeSeen = new Set();
  NET_EDGES_RAW.forEach(([a, b]) => {
    if (!NET.has(a) || !NET.has(b) || a === b) return;
    const key = a < b ? a + '|' + b : b + '|' + a;
    if (_edgeSeen.has(key)) return;
    _edgeSeen.add(key);
    NET_EDGES.push([a, b]);
    ADJ.get(a).push(b);
    ADJ.get(b).push(a);
  });

  // BFS pathfinding over the game graph (fewest game connections)
  // =========================================================================
  // 2c. PERSISTENT WORLD LAYOUT & SEGMENT REGISTRY
  // Every fictional station owns a FIXED game-world coordinate; every railway
  // segment (graph edge) owns a FIXED curve. Journeys assemble these segments;
  // they never regenerate the world. The same station is at the same place in
  // every session, in every journey, from either travel direction.
  // =========================================================================
  const WORLD_NET_ANCHORS = {
    tatanagar: [330, 458], chakradharpur: [372, 412], ranchi: [190, 428], dhanbad: [432, 385],
    daltonganj: [108, 345], godda: [565, 250], gaya: [255, 328], patna: [285, 252],
    mokama: [400, 268], bhagalpur: [518, 298], jamalpur: [452, 320], katihar: [628, 272],
    jogbani: [640, 218], saharsa: [520, 188], darbhanga: [428, 128], jaynagar: [455, 78],
    muzaffarpur: [350, 163], hajipur: [310, 203], raxaul: [238, 72]
  };
  const WORLD_LAYOUT = (function () {
    const pos = new Map();
    const rngL = mulberry32(hashStr('br3d-world-layout-v1'));
    const rl = (a, b) => a + rngL() * (b - a);
    NET.forEach((st, id) => {
      if (WORLD_NET_ANCHORS[id]) pos.set(id, { x: WORLD_NET_ANCHORS[id][0], y: WORLD_NET_ANCHORS[id][1], a: true });
      else pos.set(id, { x: 360 + rl(-140, 140), y: 250 + rl(-120, 120), a: false });
    });
    const ids = [...NET.keys()];
    for (let it = 0; it < 160; it++) {
      const fx = new Map();
      ids.forEach(id => fx.set(id, { x: 0, y: 0 }));
      NET_EDGES.forEach(([a, b]) => {
        const pa = pos.get(a), pb = pos.get(b);
        let dx = pb.x - pa.x, dy = pb.y - pa.y;
        const d = Math.max(20, Math.hypot(dx, dy));
        const f = (d - 52) * 0.028;
        dx /= d; dy /= d;
        fx.get(a).x += dx * f; fx.get(a).y += dy * f;
        fx.get(b).x -= dx * f; fx.get(b).y -= dy * f;
      });
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const pa = pos.get(ids[i]), pb = pos.get(ids[j]);
          let dx = pb.x - pa.x, dy = pb.y - pa.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > 26000) continue;
          if (d2 < 1) d2 = 1;
          const d = Math.sqrt(d2);
          const f = 620 / d2;
          dx /= d; dy /= d;
          fx.get(ids[i]).x -= dx * f; fx.get(ids[i]).y -= dy * f;
          fx.get(ids[j]).x += dx * f; fx.get(ids[j]).y += dy * f;
        }
      }
      ids.forEach(id => {
        const p2 = pos.get(id);
        if (p2.a) return;
        p2.x = clamp(p2.x + Math.max(-9, Math.min(9, fx.get(id).x)), 40, 680);
        p2.y = clamp(p2.y + Math.max(-9, Math.min(9, fx.get(id).y)), 34, 462);
      });
    }
    return pos;
  })();
  const WORLD_SCALE = 74; // layout units -> world metres (average leg ≈ 3.8 km)
  const _worldPosCache = new Map();
  function netWorldPos(id) {
    let v = _worldPosCache.get(id);
    if (!v) {
      const l = WORLD_LAYOUT.get(id);
      v = new THREE.Vector3((l.x - 360) * WORLD_SCALE, 0, (l.y - 260) * WORLD_SCALE);
      _worldPosCache.set(id, v);
    }
    return v;
  }
  const NET_DEGREE = new Map();
  NET_EDGES.forEach(([a, b]) => {
    NET_DEGREE.set(a, (NET_DEGREE.get(a) || 0) + 1);
    NET_DEGREE.set(b, (NET_DEGREE.get(b) || 0) + 1);
  });

  // ---- fixed per-segment curves (cached for the whole session) ----
  const EDGE_CURVES = new Map();
  function edgeKey(a, b) { return a < b ? a + '~' + b : b + '~' + a; }
  // ROOT-CAUSE FIX (defects #1/#4/#5 — hairpins, cusps, misaligned train):
  //  (1) The old Catmull-Rom put its 3rd control point at pb + dirB·(−0.30·L)
  //      where dirB already pointed BACK toward a → the control sat PAST the
  //      station; every leg overshot its destination by 30 % of its length,
  //      U-turned and ran back in (130° of turn in 50 m, 1.8 km before
  //      Adityapur). Rails, wires, platforms and the train all folded there.
  //  (2) Curves were cached under an orientation-free key but built in the
  //      direction first requested; traversing an edge the other way sampled
  //      it BACKWARDS (path jumped to the far node). Now every edge is built
  //      canonically lo→hi and route segments carry a `rev` flag.
  //  (3) Node tangents differed per edge (neighbour-sum + 1.6·target) → kinks
  //      at every station. Each node now has ONE track axis (through its two
  //      most-opposed neighbours); every edge leaves along ±axis → through
  //      routes are tangent-continuous at stations and junction branches
  //      leave parallel to the main line before diverging, as real ones do.
  const NODE_AXIS = new Map();
  function nodeAxis(id) {
    let ax = NODE_AXIS.get(id);
    if (ax) return ax;
    const p0 = netWorldPos(id);
    const us = (ADJ.get(id) || []).map(nb => netWorldPos(nb).clone().sub(p0).setY(0).normalize());
    if (us.length === 0) ax = new THREE.Vector3(1, 0, 0);
    else if (us.length === 1) ax = us[0].clone();
    else {
      let bi = 0, bj = 1, bd = Infinity;
      for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
        const d = us[i].dot(us[j]); if (d < bd) { bd = d; bi = i; bj = j; }
      }
      ax = us[bj].clone().sub(us[bi]);
      if (ax.lengthSq() < 1e-6) ax = new THREE.Vector3(-us[bi].z, 0, us[bi].x);
      ax.normalize();
    }
    NODE_AXIS.set(id, ax);
    return ax;
  }
  // unit tangent at node `id` pointing INTO the edge toward `towards`
  function edgeTan(id, towards) {
    const ax = nodeAxis(id);
    const u = netWorldPos(towards).clone().sub(netWorldPos(id)).setY(0).normalize();
    return u.dot(ax) >= 0 ? ax.clone() : ax.clone().negate();
  }
  function getEdge(a, b) {
    const k = edgeKey(a, b);
    let rec = EDGE_CURVES.get(k);
    if (rec) return rec;
    const lo = a < b ? a : b, hi = a < b ? b : a;          // canonical lo → hi
    const pa = netWorldPos(lo), pb = netWorldPos(hi);
    const rng = mulberry32(hashStr('edge:' + k));
    const straight = pa.distanceTo(pb);
    const tA = edgeTan(lo, hi);   // leaving lo, into the edge
    const tB = edgeTan(hi, lo);   // leaving hi, into the edge (≈ −travel at hi)
    // handle length: gentle variety (0.30–0.40·L), never long enough to cross
    const d1 = straight * (0.30 + rng() * 0.10), d2 = straight * (0.30 + rng() * 0.10);
    const curve = new THREE.CubicBezierCurve3(
      pa.clone(),
      pa.clone().addScaledVector(tA, d1),
      pb.clone().addScaledVector(tB, d2),   // control on the a-side of b (was past b)
      pb.clone()
    );
    curve.arcLengthDivisions = Math.min(2048, Math.max(256, Math.round(straight / 3)));
    rec = { key: k, a: lo, b: hi, curve, len: curve.getLength(), straight, tracks: (NET_DEGREE.get(a) >= 3 && NET_DEGREE.get(b) >= 3) || straight < 5200 ? 2 : 1 };
    EDGE_CURVES.set(k, rec);
    return rec;
  }
  // ROUTE-SPECIFIC edge geometry. Only the current journey's route is ever
  // built into the world, so node tangents are chosen PER ROUTE: interior
  // node tangent = bisector of (dir to next) and (dir from prev). It is
  // always < 90° from both chords → no cusp, no reversal, C1 continuity at
  // every station and junction on every possible route.
  function routeNodeTangents(pathIds) {
    const n = pathIds.length, out = [];
    for (let i = 0; i < n; i++) {
      const p = netWorldPos(pathIds[i]);
      const uN = i < n - 1 ? netWorldPos(pathIds[i + 1]).clone().sub(p).setY(0).normalize() : null;
      const uP = i > 0 ? p.clone().sub(netWorldPos(pathIds[i - 1])).setY(0).normalize() : null;
      let t;
      if (uN && uP) { t = uN.clone().add(uP); if (t.lengthSq() < 1e-6) t = uN.clone(); }
      else t = (uN || uP).clone();
      out.push(t.normalize());
    }
    return out;
  }
  const ROUTE_EDGE_CACHE = new Map();
  function buildRouteEdge(a, b, tA, tB) {
    const ck = a + '>' + b + '|' + tA.x.toFixed(4) + ',' + tA.z.toFixed(4) + '|' + tB.x.toFixed(4) + ',' + tB.z.toFixed(4);
    let rec = ROUTE_EDGE_CACHE.get(ck);
    if (rec) return rec;
    const base = getEdge(a, b);                       // keeps key / tracks metadata
    const pa = netWorldPos(a), pb = netWorldPos(b);
    const straight = pa.distanceTo(pb);
    const rng = mulberry32(hashStr('edge:' + base.key));
    const h1 = 0.30 + rng() * 0.10, h2 = 0.30 + rng() * 0.10;
    const [dA, dB] = a < b ? [h1, h2] : [h2, h1];       // same variety either direction
    const curve = new THREE.CubicBezierCurve3(
      pa.clone(), pa.clone().addScaledVector(tA, straight * dA),
      pb.clone().addScaledVector(tB, -straight * dB), pb.clone());
    curve.arcLengthDivisions = Math.min(2048, Math.max(256, Math.round(straight / 3)));
    rec = { key: base.key, a, b, curve, len: curve.getLength(), straight, tracks: base.tracks, routeBuilt: true };
    ROUTE_EDGE_CACHE.set(ck, rec);
    return rec;
  }
  let _routeRecs = [];
  // point/tangent along an edge in TRAVEL direction from→to (handles reversal)
  function edgeTanAtEnd(rec, from, atEnd) {
    const rev = rec.a !== from;
    const u = atEnd ? (rev ? 0 : 1) : (rev ? 1 : 0);
    const t = rec.curve.getTangentAt(u).normalize();
    return rev ? t.negate() : t;
  }

  function findGamePath(fromId, toId) {
    if (!NET.has(fromId) || !NET.has(toId) || fromId === toId) return [];
    const prev = new Map([[fromId, null]]);
    const queue = [fromId];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === toId) {
        const path = [];
        let n = toId;
        while (n !== null) { path.unshift(n); n = prev.get(n); }
        return path;
      }
      for (const nb of ADJ.get(cur) || []) {
        if (!prev.has(nb)) { prev.set(nb, cur); queue.push(nb); }
      }
    }
    return [];
  }

  // Deterministic RNG for consistent world generation per journey (seeded by path)
  function mulberry32(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // ---- URL-hash journey loading: #from=tatanagar&to=patna ----
  const routeParams = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  let regionalPath = [];
  const _rqFrom = routeParams.get('from'), _rqTo = routeParams.get('to');
  if (_rqFrom && _rqTo && NET.has(_rqFrom) && NET.has(_rqTo) && _rqFrom !== _rqTo) {
    regionalPath = findGamePath(_rqFrom, _rqTo);
  }
  const REGIONAL_RUN = regionalPath.length > 1;
  // Stable id of the selected destination (never inferred from array position)
  const regionalDestId = REGIONAL_RUN ? _rqTo : null;

  // =========================================================================
  // 3. ROUTE ASSEMBLY — a journey is a sequence of FIXED railway segments.
  // The composite route curve joins per-edge curves end to end. Selecting a
  // different journey (or continuing past a junction onto another branch)
  // re-uses the same segment geometry: persistent world, no regeneration.
  // =========================================================================
  let routeNodes = [];       // station ids along the active route
  let routeEdges = [];       // [{rec, s0, s1}] cumulative composite
  let routeCurve = null;     // RouteCurve composite (getPointAt/getTangentAt/getLength)
  let TRACK_LEN = 0;
  let STDEF = [];
  // UPDATE-02: canonical journey frame — fractions u of a journey are mirrored when the journey runs
  // "backwards" (first station id > last), so A→B and B→A share crossings, overbridges and relief
  function _jflip() { return STDEF.length > 1 && String(STDEF[0].id) > String(STDEF[STDEF.length - 1].id); }
  function _ju(u) { return _jflip() ? 1 - u : u; }
  var ENV = null;   // UPDATE-02 I07: environment extension (core/u2/environment.js), created before the first segment plan
  // deterministic per-item hash (replaces Math.random colour picks inside chunk generation)
  function _dhash(key, i, salt) { let h = 2166136261 ^ salt; for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619); h = Math.imul(h ^ (i + 1) * 2654435761, 16777619); return ((h >>> 0) % 100000) / 100000; }
  // canonical segment frame: a segment is generated in the order of its sorted station ids, so a
  // reversed journey builds the same world
  function _canS(plan, sv) { return plan.rev ? plan.sA + plan.sB - sv : sv; }
  let NUM_CTRL = 84;         // debug-HUD analogue: control-point count
  _wrand = mulberry32(20231207);
  // ---- simulation clock & timetable consistency ----
  // gameClock counts game-MINUTES. TIME_BASE = game-min per real second at 1×.
  // Timetable entries are computed from real leg distances (reference pace
  // 21 m/s cruise + 25 s dwell per intermediate stop) in the SAME units, then
  // scaled when the player changes time acceleration — schedules can never
  // diverge from the clock.
  // ---- UPDATE-01 TIME MODEL (replaces the v4.3 TIME_BASE/computeSchedule pair) ----
  // ROOT CAUSE (v4.3): the clock advanced dt*TIME_BASE game-MINUTES per real second
  // while computeSchedule() converted leg run time with "/60" (seconds→minutes),
  // so every leg was scheduled 60x too short; the schedule was also anchored at
  // 06:00 while the clock started at the theme time, and random events jumped the
  // clock forward. Units now:
  //   realDt      wall-clock seconds between rendered frames (visual smoothing only)
  //   SIM_STEP    fixed 1/60 s simulation step; only advances while the game runs
  //   journeySec  simulated seconds since the journey started (pause, menus and
  //               background tabs do not step the simulation, so it cannot grow)
  //   ttNow()     timetable time of day = TT.start + journeySec/60 (absolute minutes,
  //               may pass 1440 = after midnight). 1 game-second per simulated second.
  //   gameClock   PRESENTATION time of day (sun, sky, lamps), wraps at 1440 and moves
  //               SIM_STEP * skySpeed / 60 per step. skySpeed 0 = frozen sky. It never
  //               feeds the timetable, so day-night acceleration cannot cause lateness.
  //   TT.rows     scheduled {arr, dep} per stop in minutes after TT.start
  //   ETA         ttNow() + kinematic run time from the CURRENT position and speed,
  //               computed with the same model that generated the timetable.
  let SCHED = [];   // legacy view: SCHED[stationIdx] = scheduled arrival, minutes after TT.start
  function computeSchedule() { /* kept for call-site compatibility: the timetable is built per journey (buildTimetable) */ }
  const TT_MODES = {
    relaxed:  { label: 'Relaxed',  pace: 0.80, pct: 0.20, legPad: 45, dwell: 60, tolMin: 3.0 },
    standard: { label: 'Standard', pace: 0.88, pct: 0.09, legPad: 20, dwell: 40, tolMin: 1.5 },
    strict:   { label: 'Strict',   pace: 0.93, pct: 0.035, legPad: 8, dwell: 30, tolMin: 0.75 }
  };
  const TT = { start: 360, rows: [], byIdx: new Map(), creditSec: 0, mode: 'standard', dir: 1, startIdx: 0, destIdx: 0, eta: null, etaAt: -1 };
  let journeySec = 0;
  function ttNow() { return TT.start + journeySec / 60; }
  function ttMode() { return TT_MODES[save.ttMode] ? save.ttMode : 'standard'; }
  function skySpeed() { const v = save.timeScale; return (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 120) ? v : 1; }
  function fmtHM(min) {
    const m = Math.floor(min + 1e-6), d = Math.floor(m / 1440), mm = ((m % 1440) + 1440) % 1440;
    return String(Math.floor(mm / 60)).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0') + (d > 0 ? ' +' + d : '');
  }
  // reference driving model shared by the timetable generator and the ETA
  let _ttStS = [];
  const _rtV = new Float32Array(4100);
  function runTimeSec(sFrom, sTo, v0, spec, pace, stopAtEnd) {
    const L = Math.abs(sTo - sFrom), dir = Math.sign(sTo - sFrom) || 1;
    if (L < 0.5) return 0;
    const n = Math.min(4000, Math.max(8, Math.ceil(L / 6))), ds = L / n;
    const vLine = spec.max * pace, vSt = Math.min(vLine, 75 / 3.6 * 0.95);
    const lo = Math.min(sFrom, sTo) - 260, hi = Math.max(sFrom, sTo) + 260;
    const near = _ttStS.filter(x => x > lo && x < hi);
    for (let i = 0; i <= n; i++) {
      const sv = sFrom + dir * i * ds;
      let lim = vLine;
      for (let k = 0; k < near.length; k++) if (Math.abs(sv - near[k]) < 250) { lim = vSt; break; }
      _rtV[i] = lim;
    }
    if (stopAtEnd) _rtV[n] = 0;
    let v = Math.min(Math.max(0, v0), Math.max(_rtV[0], v0)); _rtV[0] = v;
    for (let i = 1; i <= n; i++) {
      const a = Math.max(0.04, spec.accel * 0.6 * 0.85 * (1 - v / (spec.max + 1.5)) + 0.02);
      v = Math.min(_rtV[i], Math.sqrt(v * v + 2 * a * ds)); _rtV[i] = v;
    }
    for (let i = n - 1; i >= 0; i--) _rtV[i] = Math.min(_rtV[i], Math.sqrt(_rtV[i + 1] * _rtV[i + 1] + 2 * 0.5 * ds));
    let t = 0;
    for (let i = 0; i < n; i++) t += 2 * ds / Math.max(0.25, _rtV[i] + _rtV[i + 1]);
    return t;
  }
  // computeSchedule() runs inside assembleRoute once STDEF/TRACK_LEN exist;

  // High-resolution arc-length handling lives per segment (256–2048 divisions
  // over a 2–6 km curve = same per-metre precision as the old 4096 over 69 km),
  // so coach spacing stays exact across segment transitions.
  class RouteCurve {
    constructor(edges) {
      this.edges = edges;
      this.len = edges.length ? edges[edges.length - 1].s1 : 0;
      this.arcLengthDivisions = 4096;
    }
    getLength() { return this.len; }
    getPointAt(u, out) { return this._sample(u * this.len, out, true); }
    getTangentAt(u, out) { return this._sample(u * this.len, out, false); }
    getPointAndTangentAt(u, outP, outT) {
      const E = this.edges, s = u * this.len;
      if (!E.length) { outP.set(0, 0, 0); outT.set(0, 0, 0); return; }
      let lo = 0, hi = E.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (s >= E[mid].s1) lo = mid + 1; else hi = mid; }
      const e = E[lo];
      let eu = clamp((s - e.s0) / Math.max(0.001, e.rec.len), 0, 1);
      if (e.rev) eu = 1 - eu;
      // getPointAt/getTangentAt perform this same deterministic u→t mapping
      // separately. Sharing it plus the edge lookup is byte-identical.
      const curve = e.rec.curve, t = curve.getUtoTmapping(eu);
      curve.getPoint(t, outP); curve.getTangent(t, outT);
      if (e.rev) outT.negate();
    }
    getPoint(u, out) { return this.getPointAt(u, out); }
    _sample(s, out, wantPt) {
      const E = this.edges;
      if (!E.length) { if (out) out.set(0, 0, 0); return out || new THREE.Vector3(); }
      let lo = 0, hi = E.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (s >= E[mid].s1) lo = mid + 1; else hi = mid; }
      const e = E[lo];
      let u = clamp((s - e.s0) / Math.max(0.001, e.rec.len), 0, 1);
      if (e.rev) u = 1 - u;
      if (wantPt) return e.rec.curve.getPointAt(u, out);
      const t = e.rec.curve.getTangentAt(u, out);
      return e.rev ? t.negate() : t;
    }
  }

  // Terminal throat stubs: the composite route extends 450 m beyond each
  // terminal station (over-runner to the end buffer stops), exactly like a
  // real terminal. Keeps every legacy end-of-route offset (clamps at ±50,
  // boarding gates, junction bounds) valid while stations sit on real edges.
  const ROUTE_END_STUB = 450;

  function buildStDef(pathIds) {
    const cum = [ROUTE_END_STUB];
    for (let i = 0; i < pathIds.length - 1; i++) {
      const rec = _routeRecs[i] || getEdge(pathIds[i], pathIds[i + 1]);   // same lengths as routeCurve
      cum.push(cum[i] + rec.len);
    }
    return pathIds.map((id, i) => {
      const st = NET.get(id);
      const legacy = LEGACY_STATIONS.find(d => d.id === id);
      const big = st.term || st.cat === 'J';
      return {
        u: cum[i] / TRACK_LEN, stCode: st.stCode, en: st.en, hi: st.hi, bio: st.bio,
        term: st.term, id, code: st.code, ncat: st.cat,
        p1: legacy ? legacy.p1 : (big ? 230 : 150),
        p2: legacy ? legacy.p2 : (big ? 210 : 130),
        pp: legacy ? legacy.pp : (big ? 44 : 26)
      };
    });
  }

  function assembleRoute(pathIds) {
    routeNodes = pathIds.slice();
    routeEdges = [];
    const _tans = routeNodeTangents(pathIds);
    _routeRecs = [];
    for (let i = 0; i < pathIds.length - 1; i++) _routeRecs.push(buildRouteEdge(pathIds[i], pathIds[i + 1], _tans[i], _tans[i + 1]));
    // entry throat stub: straight run-in along the first edge's start tangent
    const pA = netWorldPos(pathIds[0]);
    const t0 = _tans[0].clone();
    const stubIn = { curve: new THREE.LineCurve3(pA.clone().addScaledVector(t0, -ROUTE_END_STUB), pA.clone()), len: ROUTE_END_STUB, stub: true };
    routeEdges.push({ rec: stubIn, s0: 0, s1: ROUTE_END_STUB });
    let acc = ROUTE_END_STUB;
    let lastRec = null;
    for (let i = 0; i < pathIds.length - 1; i++) {
      const rec = _routeRecs[i];   // built in travel direction (rev = false)
      routeEdges.push({ rec, s0: acc, s1: acc + rec.len, rev: false });
      acc += rec.len;
      lastRec = rec;
    }
    // exit throat stub: straight over-runner along the last edge's end tangent
    const pB = netWorldPos(pathIds[pathIds.length - 1]);
    const tN = _tans[pathIds.length - 1].clone();
    const stubOut = { curve: new THREE.LineCurve3(pB.clone(), pB.clone().addScaledVector(tN, ROUTE_END_STUB)), len: ROUTE_END_STUB, stub: true };
    routeEdges.push({ rec: stubOut, s0: acc, s1: acc + ROUTE_END_STUB });
    acc += ROUTE_END_STUB;
    routeCurve = new RouteCurve(routeEdges);
    TRACK_LEN = routeCurve.len;
    NUM_CTRL = Math.max(10, (pathIds.length - 1) * 4 + 5);
    _wrand = mulberry32(hashStr('route:' + pathIds.join('>')));
    STDEF = buildStDef(pathIds);
    _landSeq.length = 0;
    rebuildRouteSampling();
    rebuildMapSamples();
    if (typeof computeSchedule === 'function') computeSchedule();
  }

  const _tmpP = new THREE.Vector3();
  const _tmpT = new THREE.Vector3();
  const _tmpR = new THREE.Vector3();
  const UP_VEC = new THREE.Vector3(0, 1, 0);

  // Curvature-adaptive sampling: returns s-values from s0 to s1 so that every
  // straight piece between consecutive values deviates from the true curved
  // track by at most maxErr metres (mid-chord test). Long pieces on straights,
  // short pieces on curves. Used by cess, ballast and rails so no track-bed
  // layer can drift off the track on curves (image-9 defect).
  const _slA = new THREE.Vector3(), _slB = new THREE.Vector3(), _slM = new THREE.Vector3(), _slT = new THREE.Vector3(), _slR = new THREE.Vector3();
  function trackSList(s0, s1, maxErr, maxStep, minStep) {
    const out = [s0];
    if (!(s1 > s0)) return out;
    minStep = minStep || 1.5;
    let s = s0;
    while (s < s1 - 1e-6) {
      let L = Math.min(maxStep, s1 - s);
      while (L > minStep) {
        getPointRight(s, _slA, _slT, _slR);
        getPointRight(s + L, _slB, _slT, _slR);
        getPointRight(s + L * 0.5, _slM, _slT, _slR);
        const dev = Math.hypot((_slA.x + _slB.x) * 0.5 - _slM.x, (_slA.z + _slB.z) * 0.5 - _slM.z);
        if (dev <= maxErr) break;
        L = Math.max(minStep, L * 0.6);
      }
      s = Math.min(s1, s + L);
      out.push(s);
    }
    return out;
  }
  function getPointRight(s, outP, outT, outR) {
    const u = clamp(s / TRACK_LEN, 0, 1);
    routeCurve.getPointAndTangentAt(u, outP, outT);
    outR.crossVectors(outT, UP_VEC).normalize();
  }

  // ---- Value-noise helper for terrain colouring/height (CPU side) ----
  const _nhRaw = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
  // UPDATE-02: direct-mapped lattice cache (exact values of _nhRaw; integer lattice coordinates only)
  const _NHC = 1 << 15, _nhX = new Float64Array(_NHC).fill(NaN), _nhY = new Float64Array(_NHC), _nhV = new Float64Array(_NHC);
  const _nh = (x, y) => {
    const i = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663)) & (_NHC - 1);
    if (_nhX[i] === x && _nhY[i] === y) return _nhV[i];
    const v = _nhRaw(x, y); _nhX[i] = x; _nhY[i] = y; _nhV[i] = v; return v;
  };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = _nh(xi, yi), b = _nh(xi + 1, yi), c = _nh(xi, yi + 1), d = _nh(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm2(x, y, oct = 4) {
    let s = 0, a = 0.5;
    for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); x = x * 2.03 + 11.3; y = y * 2.03 + 5.7; a *= 0.5; }
    return s;
  }

  // Route bounds & coarse samples (for terrain shaping) — rebuilt with the route
  const routeSamples = [];
  let rbMinX = Infinity, rbMaxX = -Infinity, rbMinZ = Infinity, rbMaxZ = -Infinity;
  function rebuildRouteSampling() {
    routeSamples.length = 0;
    rbMinX = Infinity; rbMaxX = -Infinity; rbMinZ = Infinity; rbMaxZ = -Infinity;
    for (let i = 0; i <= 240; i++) {
      const pt = routeCurve.getPointAt(i / 240);
      routeSamples.push(pt);
      rbMinX = Math.min(rbMinX, pt.x); rbMaxX = Math.max(rbMaxX, pt.x);
      rbMinZ = Math.min(rbMinZ, pt.z); rbMaxZ = Math.max(rbMaxZ, pt.z);
    }
    buildRouteGrid();
    // dense polyline (~30 m) for TRUE distance-to-track queries
    RD_K = Math.max(1, Math.ceil(TRACK_LEN / 240 / 30));
    routeDense.length = 0;
    const nD = 240 * RD_K;
    for (let j = 0; j <= nD; j++) routeDense.push(routeCurve.getPointAt(j / nD));
  }
  const routeDense = [];
  let RD_K = 1;
  // ROOT-CAUSE FIX (image 9): hill masks used the distance to the nearest of
  // only 241 route SAMPLE POINTS (one per ~0.9 km on a 214 km route). Midway
  // between samples that overestimates the distance to the track by up to
  // ~445 m, so hills began ~110 m from the line instead of the intended 460 m.
  // Now: exact projection onto the dense polyline around the nearest sample.
  const _rtd = { d: 0, u: 0 };
  const _rtdCand = [];
  let _rtdLastX = NaN, _rtdLastZ = NaN, _rtdLastD = 0, _rtdLastU = 0;
  function routeTrueDist(x, z) {
    // hillHeightBase() → reliefAtXZ() queries the same point back to back.
    // Reuse the exact last projection without changing the shared return object API.
    if (x === _rtdLastX && z === _rtdLastZ) { _rtd.d = _rtdLastD; _rtd.u = _rtdLastU; return _rtd; }
    const bi = routeGridNearest(x, z);
    const N = routeDense.length - 1;
    const s0 = routeSamples[bi];
    const dmin = Math.hypot(s0.x - x, s0.z - z);
    if (N < 1) { _rtd.d = _rtdLastD = dmin; _rtd.u = _rtdLastU = bi / 240; _rtdLastX = x; _rtdLastZ = z; return _rtd; }
    // Every coarse sample that could neighbour the true nearest track point:
    // the nearest point lies within dmin; its bracketing samples lie within
    // dmin + one sample spacing. Search the dense polyline around ALL of them
    // (handles the route passing close to another part of itself).
    const spacing = TRACK_LEN / 240;
    const lim = dmin + spacing, lim2 = lim * lim;
    _rtdCand.length = 0;
    const c0x = Math.floor((x - lim) / ROUTE_GRID_CELL), c1x = Math.floor((x + lim) / ROUTE_GRID_CELL);
    const c0z = Math.floor((z - lim) / ROUTE_GRID_CELL), c1z = Math.floor((z + lim) / ROUTE_GRID_CELL);
    for (let gx = c0x; gx <= c1x; gx++) for (let gz = c0z; gz <= c1z; gz++) {
      const arr = _routeGrid.get(_rgKey(gx, gz));
      if (!arr) continue;
      for (let a = 0; a < arr.length; a++) {
        const p = routeSamples[arr[a]], dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz <= lim2) _rtdCand.push(arr[a]);
      }
    }
    if (!_rtdCand.length) _rtdCand.push(bi);
    let best = Infinity, bu = bi / 240, lastJ1 = -1;
    _rtdCand.sort((p, q) => p - q);
    for (let c = 0; c < _rtdCand.length; c++) {
      const k = _rtdCand[c];
      const j0 = Math.max(0, (k - 1) * RD_K, lastJ1), j1 = Math.min(N, (k + 1) * RD_K);
      for (let j = j0; j < j1; j++) {
        const A = routeDense[j], B = routeDense[j + 1];
        const ex = B.x - A.x, ez = B.z - A.z, L2 = ex * ex + ez * ez || 1e-9;
        let t = ((x - A.x) * ex + (z - A.z) * ez) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = A.x + ex * t - x, pz = A.z + ez * t - z, d2 = px * px + pz * pz;
        if (d2 < best) { best = d2; bu = (j + t) / N; }
      }
      if (j1 > lastJ1) lastJ1 = j1;
    }
    _rtd.d = _rtdLastD = Math.sqrt(best); _rtd.u = _rtdLastU = bu;
    _rtdLastX = x; _rtdLastZ = z;
    return _rtd;
  }
  // ---- spatial index over route samples (uniform grid, expanding rings) ----
  // Terrain vertices / road cars / buildings query the nearest route sample
  // constantly; the grid turns an O(241) linear scan into a handful of cell
  // lookups with IDENTICAL nearest-sample results (expanding-ring guarantee).
  const ROUTE_GRID_CELL = 1500;
  const _routeGrid = new Map();
  function _rgKey(gx, gz) { return (gx + 16000) * 32000 + (gz + 16000); }   // UPDATE-03 I16: numeric key < 2^30 (V8 Smi: no heap-number allocation); |cell| < 16000 (route ≪ 24 000 km)
  function buildRouteGrid() {
    _routeGrid.clear();
    _rgLastX = _rtdLastX = NaN; _rgLastZ = _rtdLastZ = NaN;
    for (let i = 0; i < routeSamples.length; i++) {
      const p = routeSamples[i];
      const k = _rgKey(Math.floor(p.x / ROUTE_GRID_CELL), Math.floor(p.z / ROUTE_GRID_CELL));
      const arr = _routeGrid.get(k);
      if (arr) arr.push(i); else _routeGrid.set(k, [i]);
    }
  }
  const _rgCand = [];
  let _rgLastX = NaN, _rgLastZ = NaN, _rgLastBi = 0;
  function routeGridNearest(x, z) {
    // returns the index of the nearest route sample (same tie behaviour as the
    // previous linear scan: strictly-less comparison over ascending sample order)
    if (x === _rgLastX && z === _rgLastZ) return _rgLastBi;
    const cx = Math.floor(x / ROUTE_GRID_CELL), cz = Math.floor(z / ROUTE_GRID_CELL);
    let best = Infinity, bi = 0;
    for (let ring = 0; ring <= 8; ring++) {
      _rgCand.length = 0;
      for (let gx = cx - ring; gx <= cx + ring; gx++) {
        for (let gz = cz - ring; gz <= cz + ring; gz++) {
          if (ring > 0 && Math.abs(gx - cx) !== ring && Math.abs(gz - cz) !== ring) continue;
          const arr = _routeGrid.get(_rgKey(gx, gz));
          if (arr) for (let a = 0; a < arr.length; a++) _rgCand.push(arr[a]);
        }
      }
      for (let c = 0; c < _rgCand.length; c++) {
        const idx = _rgCand[c];
        const s = routeSamples[idx];
        const dx = s.x - x, dz = s.z - z;
        const d = dx * dx + dz * dz;
        if (d < best) { best = d; bi = idx; }
      }
      // samples in farther rings are ≥ ring*CELL away — done if we already beat that
      if (best < (ring * ROUTE_GRID_CELL) * (ring * ROUTE_GRID_CELL)) break;
    }
    _rgLastX = x; _rgLastZ = z; _rgLastBi = bi;
    return bi;
  }
  function distToRoute2D(x, z) {
    return routeTrueDist(x, z).d;
  }

  // ---- 11 regional landscape profiles (hills / tree density / urbanisation / soil & veg palette) ----
  // Natural earth palettes: laterite reds, alluvial browns, sandy tans, olive agri greens.
  // (V2 correction — the round-10 spec values produced purple/blue/neon soil.)
  const REGION = {
    steel:   { name: 'Steel & Industrial Belt', hills: 0.25, trees: 0.30, urban: 0.95, soil: [0.42, 0.36, 0.30], veg: [0.30, 0.42, 0.26] },
    forest:  { name: 'Saranda Forest',          hills: 0.85, trees: 1.00, urban: 0.05, soil: [0.26, 0.30, 0.20], veg: [0.14, 0.32, 0.14] },
    plateau: { name: 'Ranchi Plateau',          hills: 0.55, trees: 0.55, urban: 0.28, soil: [0.58, 0.34, 0.22], veg: [0.36, 0.46, 0.26] },
    coal:    { name: 'Coal Mining Belt',        hills: 0.48, trees: 0.30, urban: 0.62, soil: [0.34, 0.28, 0.24], veg: [0.32, 0.40, 0.26] },
    dry:     { name: 'Palamu Dry Belt',         hills: 0.18, trees: 0.18, urban: 0.12, soil: [0.62, 0.52, 0.34], veg: [0.50, 0.46, 0.28] },
    santhal: { name: 'Santhal Pargana',         hills: 0.38, trees: 0.55, urban: 0.15, soil: [0.52, 0.36, 0.26], veg: [0.28, 0.44, 0.22] },
    south:   { name: 'Chotanagpur South',       hills: 0.62, trees: 0.72, urban: 0.22, soil: [0.38, 0.34, 0.24], veg: [0.20, 0.38, 0.18] },
    city:    { name: 'Patna Metro',             hills: 0.05, trees: 0.12, urban: 1.00, soil: [0.44, 0.40, 0.32], veg: [0.36, 0.44, 0.28] },
    farm:    { name: 'Gangetic Farmland',       hills: 0.06, trees: 0.22, urban: 0.18, soil: [0.40, 0.36, 0.24], veg: [0.28, 0.48, 0.22] },
    mithila: { name: 'Mithila Wetlands',        hills: 0.04, trees: 0.30, urban: 0.16, soil: [0.36, 0.38, 0.24], veg: [0.22, 0.46, 0.24] },
    east:    { name: 'Kosi & Seemanchal',       hills: 0.09, trees: 0.28, urban: 0.15, soil: [0.46, 0.42, 0.30], veg: [0.26, 0.46, 0.22] }
  };
  const _landSeq = [];
  function landSeq() {
    if (!_landSeq.length) {
      STDEF.forEach(st => _landSeq.push({ s: st.u * TRACK_LEN, bio: REGION[st.bio] ? st.bio : 'farm', id: String(st.id || '') }));
      _landSeq.sort((p, q) => p.s - q.s);
    }
    return _landSeq;
  }
  const _landA = new THREE.Color(), _landB = new THREE.Color(), _vegA = new THREE.Color(), _vegB = new THREE.Color();
  function landscapeAt(s, out) {
    const seq = landSeq();
    const L = REGION;
    let A, B, w = 0, _bioK;
    if (s <= seq[0].s) { A = L[seq[0].bio]; B = A; _bioK = seq[0].bio; }
    else if (s >= seq[seq.length - 1].s) { A = L[seq[seq.length - 1].bio]; B = A; _bioK = seq[seq.length - 1].bio; }
    else {
      let i = 0;
      while (i < seq.length - 1 && seq[i + 1].s < s) i++;
      const t = clamp((s - seq[i].s) / Math.max(1, seq[i + 1].s - seq[i].s), 0, 1);
      w = t * t * (3 - 2 * t);
      A = L[seq[i].bio]; B = L[seq[i + 1].bio];
      _bioK = Math.abs(w - 0.5) < 1e-9 ? (seq[i].id < seq[i + 1].id ? seq[i].bio : seq[i + 1].bio) : (w < 0.5 ? seq[i].bio : seq[i + 1].bio);   // UPDATE-02: canonical tie
    }
    _landA.setRGB(A.soil[0], A.soil[1], A.soil[2]);
    _landB.setRGB(B.soil[0], B.soil[1], B.soil[2]);
    _landA.lerp(_landB, w);
    _vegA.setRGB(A.veg[0], A.veg[1], A.veg[2]);
    _vegB.setRGB(B.veg[0], B.veg[1], B.veg[2]);
    _vegA.lerp(_vegB, w);
    const O = out || {};
    O.name = w < 0.5 ? A.name : B.name; O.bio = _bioK;
    O.hills = A.hills + (B.hills - A.hills) * w;
    O.trees = A.trees + (B.trees - A.trees) * w;
    O.urban = A.urban + (B.urban - A.urban) * w;
    O.soil = _landA; O.veg = _vegA;
    return O;
  }
  const _landHot = {}, _hillLand = {};
  function hillHeightRaw(x, z, d, hills, hnPre) {
    const hn = hnPre !== undefined ? hnPre : fbm2(x / 1400, z / 1400, 4);   // UPDATE-03 I16: hnPre = the same value from the terrain worker
    const hillMask = clamp((d - 460) / 820, 0, 1);
    const hm = hillMask * hillMask * (3 - 2 * hillMask);
    const hf = (hm > 0 && ENV) ? ENV.hillFlat(x, z) : 1;   // UPDATE-02: river valleys through the hills
    return -0.06 + hm * hf * Math.max(0, hn - 0.30) * 300 * (0.12 + 1.05 * hills);
  }
  const _rrObj = { d: 0, u: 0 }; // shared result object: callers read it immediately
  function distToRoute2Du(x, z) {
    const r = routeTrueDist(x, z);
    _rrObj.d = r.d;
    _rrObj.u = r.u;
    return _rrObj;
  }
  function hillHeightBase(x, z, hnPre) {
    // Exact shortcut: nearest-sample distance ≥ true distance, and hills are
    // zero within 460 m, so a sample within 460 m means flat base level.
    const bi = routeGridNearest(x, z), s0 = routeSamples[bi];
    const dx = s0.x - x, dz = s0.z - z;
    if (dx * dx + dz * dz <= 460 * 460) return -0.06;   // == hillHeightRaw(…, d ≤ 460, …)
    const rr = distToRoute2Du(x, z);
    return hillHeightRaw(x, z, rr.d, landscapeAt(rr.u * TRACK_LEN, _hillLand).hills, hnPre);
  }
  // =========================================================================
  // STAGE 3 — LINE-SIDE RELIEF: hills the railway CUTS through and mountains
  // it TUNNELS under. One authoritative height function in track space (s =
  // station along the route, l = lateral offset on the R axis, same axis the
  // cess/rails/OHE use). The formation corridor (c ± W) is never above base
  // level outside a bore; inside a bore the mountain stays whole over the
  // track and a lined tube carries the line. Everything that stands on the
  // ground (fine terrain, trees, huts, roads, camera floor) reads this.
  // =========================================================================
  var RELIEF = [];                       // { kind:'cut'|'tunnel', sc, A, H, wide, seed, s0, s1, no }
  var RELIEF_C = -2.6, RELIEF_W = 16, RELIEF_SLOPE = 1.45;
  var _RJF = false;   // UPDATE-02: journey flip cached when the relief sites are built (canonical noise frame)
  var BORE_HW = 7.0, BORE_WALL = 4.6, BORE_ARCH = 3.6;   // double-line bore: 14 m wide, crown 8.2 m
  function _sstep(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function reliefSiteAt(s, pad) {
    pad = pad || 0;
    for (let i = 0; i < RELIEF.length; i++) { const R = RELIEF[i]; if (Math.abs(s - R.sc) < R.A + pad) return R; }
    return null;
  }
  function inBore(s, pad) {
    pad = pad || 0;
    for (let i = 0; i < RELIEF.length; i++) { const R = RELIEF[i]; if (R.kind === 'tunnel' && s > R.s0 - pad && s < R.s1 + pad) return R; }
    return null;
  }
  function reliefRidge(R, s, l) {
    const f = _sstep(1 - Math.abs(s - R.sc) / R.A);
    if (f <= 0) return 0;
    if (R.kind === 'side') {
      // a hill BESIDE the line (centre lc, half-width wl); the corridor clamp in
      // reliefAt() still keeps its near flank off the formation
      const gs = 1 - _sstep(Math.abs(l - R.lc) / R.wl);
      if (gs <= 0) return 0;
      const ns = (fbm2((_RJF ? TRACK_LEN - s : s) / 130 + R.seed, (_RJF ? -l : l) / 130 + 1.3, 3) - 0.5) * 0.9;
      return R.H * Math.sqrt(f) * gs * (1 + ns);
    }
    const g = 1 - _sstep((Math.abs(l) - R.wide) / (440 - R.wide));
    if (g <= 0) return 0;
    // natural knobbliness only well away from the corridor: portals and cut
    // edges stay clean and straight
    const wn = _sstep((Math.abs(l) - 47.6) / 80);   // UPDATE-02: symmetric about the player's line
    const n = wn > 0 ? (fbm2((_RJF ? TRACK_LEN - s : s) / 150 + R.seed, (_RJF ? -l : l) / 150 + 3.7, 3) - 0.5) * 0.8 * wn : 0;
    return R.H * f * g * (1 + n);
  }
  function cutProfile(l) { const e = Math.abs(l - RELIEF_C) - RELIEF_W; return e > 0 ? e * RELIEF_SLOPE : 0; }
  // relief height above base level at (s, l); 0 = untouched plain
  function reliefAt(s, l, activeSites, inAnyBore) {
    let h = 0, R = null;
    const sites = activeSites || RELIEF;
    for (let i = 0; i < sites.length; i++) {
      const Q = sites[i];
      if (!activeSites && Math.abs(s - Q.sc) >= Q.A) continue;
      const v = reliefRidge(Q, s, l);
      if (v > h) { h = v; R = Q; }
    }
    if (h <= 0) return 0;
    // inside ANY bore the mountain stays whole over the track (whichever site
    // is highest there); everywhere else the formation corridor is cut clear
    let bore = inAnyBore === undefined ? false : inAnyBore;
    if (inAnyBore === undefined) {
      for (let i = 0; i < RELIEF.length; i++) { const Q = RELIEF[i]; if (Q.kind === 'tunnel' && s > Q.s0 && s < Q.s1) { bore = true; break; } }
    }
    if (!bore) h = Math.min(h, cutProfile(l));
    void R;
    return h;
  }
  const _rlP = new THREE.Vector3(), _rlT = new THREE.Vector3(), _rlR = new THREE.Vector3();
  function reliefAtXZ(x, z) {
    if (!RELIEF.length) return 0;
    const bi = routeGridNearest(x, z), sApprox = bi / 240 * TRACK_LEN, sp = TRACK_LEN / 240;
    let near = false;
    for (let i = 0; i < RELIEF.length; i++) if (Math.abs(sApprox - RELIEF[i].sc) < RELIEF[i].A + sp + 480) { near = true; break; }
    if (!near) return 0;
    const rr = routeTrueDist(x, z);
    if (rr.d > 462) return 0;
    const s = rr.u * TRACK_LEN;
    getPointRight(s, _rlP, _rlT, _rlR);
    const l = (x - _rlP.x) * _rlR.x + (z - _rlP.z) * _rlR.z;
    return reliefAt(s, l);
  }
  function hillHeightAtDry(x, z) {
    const b = hillHeightBase(x, z);
    if (!RELIEF.length) return b;
    const r = reliefAtXZ(x, z);
    return r > 0 ? Math.max(b, r - 0.06) : b;
  }
  // UPDATE-02 I07: ONE authoritative ground height = terrain + relief + river channels / pond basins
  function hillHeightAt(x, z) {
    const y = hillHeightAtDry(x, z);
    return ENV ? ENV.applyCarve(x, z, y) : y;
  }

  const LEGACY_STATIONS = [
    // --- JHARKHAND STATIONS (0..10) ---
    { u: 0.015, stCode: 'JH', en: 'Tatanagar Jn', hi: 'टाटानगर जं.', p1: 240, p2: 220, pp: 44, term: true },
    { u: 0.055, stCode: 'JH', en: 'Adityapur', hi: 'आदित्यपुर', p1: 150, p2: 130, pp: 26, term: false },
    { u: 0.095, stCode: 'JH', en: 'Chandil Jn', hi: 'चांडिल जं.', p1: 165, p2: 145, pp: 28, term: false },
    { u: 0.138, stCode: 'JH', en: 'Muri Jn', hi: 'मुरी जं.', p1: 185, p2: 165, pp: 32, term: false },
    { u: 0.180, stCode: 'JH', en: 'Ranchi Jn', hi: 'रांची जं.', p1: 230, p2: 210, pp: 42, term: true },
    { u: 0.220, stCode: 'JH', en: 'Hatia', hi: 'हटिया', p1: 190, p2: 170, pp: 34, term: false },
    { u: 0.265, stCode: 'JH', en: 'Bokaro Steel City', hi: 'बोकारो स्टील सिटी', p1: 190, p2: 170, pp: 34, term: false },
    { u: 0.308, stCode: 'JH', en: 'Chandrapura Jn', hi: 'चंद्रपुरा जं.', p1: 155, p2: 135, pp: 26, term: false },
    { u: 0.352, stCode: 'JH', en: 'Barkakana Jn', hi: 'बरकाकाना जं.', p1: 180, p2: 160, pp: 32, term: false },
    { u: 0.396, stCode: 'JH', en: 'Hazaribagh Town', hi: 'हजारीबाग टाउन', p1: 160, p2: 140, pp: 28, term: false },
    { u: 0.440, stCode: 'JH', en: 'Koderma Jn', hi: 'कोडरमा जं.', p1: 175, p2: 155, pp: 30, term: false },

    // --- BIHAR STATIONS (11..23) ---
    { u: 0.486, stCode: 'BR', en: 'Gaya Jn', hi: 'गया जं.', p1: 210, p2: 190, pp: 38, term: true },
    { u: 0.530, stCode: 'BR', en: 'Jehanabad', hi: 'जहानाबाद', p1: 145, p2: 125, pp: 24, term: false },
    { u: 0.575, stCode: 'BR', en: 'Patna Jn', hi: 'पटना जं.', p1: 250, p2: 230, pp: 48, term: true },
    { u: 0.618, stCode: 'BR', en: 'Danapur', hi: 'दानापुर', p1: 185, p2: 165, pp: 32, term: false },
    { u: 0.660, stCode: 'BR', en: 'Ara Jn', hi: 'आरा जं.', p1: 165, p2: 145, pp: 28, term: false },
    { u: 0.702, stCode: 'BR', en: 'Buxar', hi: 'बक्सर', p1: 160, p2: 140, pp: 28, term: false },
    { u: 0.745, stCode: 'BR', en: 'Hajipur Jn', hi: 'हाजीपुर जं.', p1: 180, p2: 160, pp: 32, term: false },
    { u: 0.788, stCode: 'BR', en: 'Muzaffarpur Jn', hi: 'मुजफ्फरपुर जं.', p1: 205, p2: 185, pp: 36, term: true },
    { u: 0.830, stCode: 'BR', en: 'Samastipur Jn', hi: 'समस्तीपुर जं.', p1: 185, p2: 165, pp: 32, term: false },
    { u: 0.872, stCode: 'BR', en: 'Barauni Jn', hi: 'बरौनी जं.', p1: 190, p2: 170, pp: 34, term: false },
    { u: 0.914, stCode: 'BR', en: 'Kiul Jn', hi: 'किऊल जं.', p1: 175, p2: 155, pp: 30, term: false },
    { u: 0.955, stCode: 'BR', en: 'Bhagalpur Jn', hi: 'भागलपुर जं.', p1: 200, p2: 180, pp: 36, term: false },
    { u: 0.990, stCode: 'BR', en: 'Katihar Jn', hi: 'कटिहार जं.', p1: 225, p2: 205, pp: 42, term: true }
  ];
  // Legacy campaign landscape tags (station-index based, fixed order preserved)
  {
    const legacyBio = ['steel', 'steel', 'plateau', 'plateau', 'plateau', 'plateau', 'coal', 'coal', 'plateau', 'plateau', 'south',
      'south', 'south', 'city', 'city', 'farm', 'farm', 'farm', 'farm', 'farm', 'farm', 'south', 'east', 'east'];
    LEGACY_STATIONS.forEach((d, i) => { d.bio = legacyBio[i] || 'farm'; d.id = ['tatanagar', 'adityapur', 'chandil', 'muri', 'ranchi', 'hatia', 'bokaro', 'chandrapura', 'barkakana', 'hazaribagh_town', 'koderma', 'gaya', 'jehanabad', 'patna', 'danapur', 'ara', 'buxar', 'hajipur', 'muzaffarpur', 'samastipur', 'barauni', 'kiul', 'bhagalpur', 'katihar'][i]; });
  }
  // Station architecture category — drives which modular detail packs are built
  function stCat(def) {
    if (def.term) return 'major';        // big terminus: everything + clock tower + shops
    if (def.cat === 'J') return 'city';  // junction: full canopy set + second canopy
    if (def.p1 >= 165) return 'rural';   // standard rural station
    return 'halt';                       // passenger halt: shelter + nameboard only
  }

  // Active route: the regional journey selected in the planner, or the fixed
  // campaign corridor. Both assemble from the same persistent segment registry.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const mapSamples = [];
  assembleRoute(REGIONAL_RUN ? regionalPath : LEGACY_STATIONS.map(d => d.id));

  // LIVE REROUTE — assemble a different journey from the persistent segment
  // registry without reloading or regenerating the world. fullRebuild also
  // swaps the route-spanning track geometry and terrain plans in place.
  // Only real network connections are accepted; nothing is mutated on reject.
  function rebuildRoute(path, fullRebuild) {
    if (!path || path.length < 2) return false;
    for (let i = 0; i < path.length - 1; i++) {
      if (!(ADJ.get(path[i]) || []).includes(path[i + 1])) return false;
    }
    const changed = path.join('>') !== routeNodes.join('>');
    if (!changed && !fullRebuild) return false;
    assembleRoute(path);
    rebuildBigStations();
    rebuildStationIndex();
    if (!fullRebuild) return true;
    buildStations();
    buildYardPlans();
    buildSegPlan();
    buildYardPlans();   // UPDATE-01: corridors check the new route's tunnels/bridges
    rebuildTrackDyn();
    buildCess();
    rebuildCoarseGround();
    for (const off of YARD_OFFS) {
      buildBallastRibbon(off, mainOf(off) !== null ? 3.8 : 3.6);
      buildTrackRails(off);
    }
    buildSleepers();
    buildOhe();
    buildEndStops();
    buildAllBoards();
    buildInterlockings();
    // STAGE 2: new yards -> new stabled rakes, AI re-seated, player claims dropped
    if (typeof buildParkedRakes === 'function' && aiTrains.length) { buildParkedRakes(); seatTrainsInYards(); }
    playerGrant = null; playerYard = null; kavachLock = null; laneTrans = null;
    bumpChunkRevision('reroute');   // UPDATE-03 I16: in-flight builds of the old route are cancelled, never attached
    Array.from(worldChunks.keys()).forEach(k => disposeChunk(k));
    _activeSeg = -1;
    sPos = stations[0].s;
    updateWorldChunks(sPos, true);
    return true;
  }

  // Detailed multi-scale grass texture (soft patches + blades + dry specks)
  const grassTex = makeTex(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#5f7f45';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const x = rand(0, w), y = rand(0, h), r = rand(30, 120);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const pick = Math.random();
      const c = pick < 0.4 ? '74,104,52' : pick < 0.75 ? '112,138,70' : '130,128,78';
      g.addColorStop(0, `rgba(${c},0.35)`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g;
      for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
        ctx.save(); ctx.translate(ox, oy); ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore();
      }
    }
    for (let i = 0; i < 26000; i++) {
      const x = rand(0, w), y = rand(0, h);
      const t = Math.random();
      ctx.strokeStyle = t < 0.45 ? 'rgba(60,90,40,0.55)' : t < 0.85 ? 'rgba(118,150,76,0.5)' : 'rgba(170,160,100,0.45)';
      ctx.lineWidth = rand(0.8, 1.8);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + rand(-2, 2), y - rand(3, 8)); ctx.stroke();
    }
  }, 1, 1);
  grassTex.anisotropy = 8;

  // Large terrain: vertex-coloured (lush / dry / earth patches) with rolling hills far from the line.
  // CORRIDOR GUARANTEE: this mesh has ~200-300 m cells, and a triangle's
  // surface is a blend of its 3 corners, so any corner within (corridor +
  // cell·√2) of the track can drag the surface over the track bed. Those
  // corners are held at base level: hills start just beyond that reach, and
  // the coarse ground can never rise above the fine terrain or the formation.
  // Rebuilt with the route (was built once at startup only).
  const TERR_SEG = 220;
  function buildCoarseGroundGeo() {
    const TERR_SIZE = Math.max(rbMaxX - rbMinX, rbMaxZ - rbMinZ) + 18000;
    const geo = new THREE.PlaneGeometry(TERR_SIZE, TERR_SIZE, TERR_SEG, TERR_SEG);
    geo.rotateX(-Math.PI / 2);
    const cxT = (rbMinX + rbMaxX) / 2, czT = (rbMinZ + rbMaxZ) / 2;
    geo.translate(cxT, 0, czT);
    const cell = TERR_SIZE / TERR_SEG;
    const reach = cell * Math.SQRT2 + 30;
    const tp = geo.attributes.position;
    const cols = new Float32Array(tp.count * 3);
    const uvA = geo.attributes.uv;
    const dry = new THREE.Color(0xb3a97c), earth = new THREE.Color(0x9a8260);
    const tmpC = new THREE.Color(), vegC = new THREE.Color();
    const _envOn = !!(ENV && ENV.finalized), _refH = new Float32Array(tp.count);
    if (_envOn) ENV.coarsePrep(cell);
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i);
      const rr = distToRoute2Du(x, z);
      const P = landscapeAt(rr.u * TRACK_LEN);
      const _y0 = rr.d < 462 + reach ? 0 : hillHeightRaw(x, z, rr.d - reach, P.hills);
      _refH[i] = _y0;
      tp.setY(i, _envOn ? ENV.coarseLower(x, z, _y0) : _y0);
      const n1 = fbm2(x / 260 + 40, z / 260, 3), n2 = fbm2(x / 90, z / 90 + 9, 2);
      vegC.copy(P.veg);
      tmpC.copy(vegC).lerp(dry, clamp((n1 - 0.45) * 2.4, 0, 1));
      tmpC.lerp(earth, clamp((n2 - 0.62) * 3.0, 0, 0.6) * (0.4 + 0.6 * P.urban));
      tmpC.lerp(P.soil, clamp((0.42 - n1) * 2.5, 0, 0.7));
      if (rr.d > 500) tmpC.lerp(P.soil, clamp((P.hills - 0.25) * 0.85, 0, 0.55));
      if (_envOn) ENV.tint(tmpC, x, z);
      cols[i * 3] = tmpC.r; cols[i * 3 + 1] = tmpC.g; cols[i * 3 + 2] = tmpC.b;
      uvA.setXY(i, x / 22, z / 22);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    geo.userData.reach = reach; geo.userData.cell = cell;
    if (ENV) ENV.setCoarseRef({ h: _refH, c: cols, seg: TERR_SEG, cell, x0: cxT - TERR_SIZE / 2, z0: czT - TERR_SIZE / 2 });
    return geo;
  }
  const terrGeo = buildCoarseGroundGeo();
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.anisotropy = renderer.capabilities.getMaxAnisotropy ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  const groundMat = new THREE.MeshLambertMaterial({ map: grassTex, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4 }); // same bias as fine terrain (see fineTerrMat)
  const groundMesh = new THREE.Mesh(terrGeo, groundMat);
  groundMesh.receiveShadow = true;
  groundMesh.position.y = -0.55; // fine per-chunk terrain patches sit above it
  scene.add(groundMesh);
  function rebuildCoarseGround() {
    if (ENV) ENV.ensureFinal();
    const old = groundMesh.geometry;
    groundMesh.geometry = buildCoarseGroundGeo();
    if (old) old.dispose();
  }

  // Trodden earth "cess" / formation under all four tracks
  const cessTex = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#76684f'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 3000; i++) {
      const sh = randi(100, 160);
      ctx.fillStyle = `rgba(${sh},${sh - 18},${sh - 40},0.5)`;
      ctx.fillRect(rand(0, w), rand(0, h), rand(1, 4), rand(1, 4));
    }
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = 'rgba(90,120,60,0.35)';
      ctx.fillRect(rand(0, w), rand(0, h), rand(2, 6), rand(2, 6));
    }
  });
  cessTex.wrapS = cessTex.wrapT = THREE.RepeatWrapping;
  cessTex.anisotropy = grassTex.anisotropy;
  // Formation / cess strip. ROOT-CAUSE FIX (image 9): it used a FIXED 1600
  // segments over the whole route (134 m straight pieces on a 214 km route),
  // so on curves the brown bed cut chords and the track ran off it onto grass.
  // It was also built once at startup and never rebuilt with the track.
  // Now: curvature-adaptive pieces (≤ 4 cm off the curve), part of the dynamic
  // track group (rebuilt with every route), plus strips under the big-station
  // outer loops (+10.4 / +15.6) which previously had no bed at all.
  // NOTE: no polygonOffset — at grazing angles a positive offset grows large and
  // pushes the strip behind the terrain 9.5 cm below it (bed vanished mid-distance).
  const cessMat = new THREE.MeshLambertMaterial({ map: cessTex });
  function buildCessStrip(s0, s1, x0, x1) {
    const sv = trackSList(s0, s1, 0.08, 40, 1.5);
    const positions = [], uvs = [], indices = [];
    for (let i = 0; i < sv.length; i++) {
      const s = sv[i];
      getPointRight(s, _tmpP, _tmpT, _tmpR);
      positions.push(_tmpP.x + _tmpR.x * x0, 0.035, _tmpP.z + _tmpR.z * x0, _tmpP.x + _tmpR.x * x1, 0.035, _tmpP.z + _tmpR.z * x1);
      uvs.push(0, s / 8, (x1 - x0) / 8, s / 8);
      if (i < sv.length - 1) { const q = i * 2; indices.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices); geo.computeVertexNormals();
    const cess = new THREE.Mesh(geo, cessMat);
    cess.receiveShadow = true;
    cess.frustumCulled = false;
    cess.__dynTrack = true;
    cess.userData.bedRuns = [{ off: (x0 + x1) / 2, sv }];
    cess.userData.bedLayer = 'cess';
    dynTrackMesh(cess, true);
  }
  function buildCess() {
    buildCessStrip(0, TRACK_LEN, -16.5, 11.2);
    // STAGE 2: formation under each numbered yard (full width, throat to throat)
    stations.forEach(st => {
      const Y = st.yard; if (!Y) return;
      const a = Math.max(0, Y.lo - 10), b = Math.min(TRACK_LEN, Y.hi + 10);
      const lo = Y.offs[0] - 4.2, hi = Y.offs[Y.n - 1] + 4.2;
      if (lo < -16.5) buildCessStrip(a, b, lo, -16.5);
      if (hi > 11.2) buildCessStrip(a, b, 11.2, hi);
    });
    CORR.outer.forEach(o => {
      const Y = o.st.yard;
      let a = o.a, b = o.b;
      if (o.e > 0) a = Math.max(a, Y.hi + 10); else b = Math.min(b, Y.lo - 10);
      if (b - a < 2) return;
      if (o.hi + 4.2 > 11.2) buildCessStrip(a, b, 11.2, o.hi + 4.2);
      if (o.lo - 4.2 < -16.5) buildCessStrip(a, b, o.lo - 4.2, -16.5);
    });
  }

  // Gravel Ballast (trapezoid profile with sloped shoulders, world-space UVs)
  const ballastTex = makeTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#5b5752';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const shade = randi(60, 150);
      const x = rand(0, w), y = rand(0, h), r = rand(1.5, 4.5);
      ctx.fillStyle = `rgb(${shade},${shade - 4},${shade - 9})`;
      ctx.beginPath(); ctx.ellipse(x, y, r, r * rand(0.6, 1), rand(0, 3.14), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(20,18,16,0.35)';
      ctx.fillRect(x + r * 0.4, y + r * 0.4, r * 0.8, r * 0.5);
    }
    // faint rust stain band where brake dust settles
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0.25, 'rgba(120,70,40,0)'); g.addColorStop(0.5, 'rgba(120,70,40,0.18)'); g.addColorStop(0.75, 'rgba(120,70,40,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  ballastTex.wrapS = ballastTex.wrapT = THREE.RepeatWrapping;
  ballastTex.anisotropy = 8;
  const ballastMat = new THREE.MeshLambertMaterial({ map: ballastTex });
  const dummy = new THREE.Object3D();

  // ---- rebuildable route-spanning track geometry ----
  // Ballast, rails, sleepers, OHE, boards and interlockings live under one
  // root group so a live reroute can rebuild them without touching the
  // persistent world (terrain chunks, station scenery, segment curves).
  const trackDynRoot = new THREE.Group();
  scene.add(trackDynRoot);
  const trackDynDisposables = new Set();
  function dynTrackMesh(mesh, disposeGeo) {
    trackDynRoot.add(mesh);
    if (disposeGeo && mesh.geometry) trackDynDisposables.add(mesh.geometry);
    return mesh;
  }
  function rebuildTrackDyn() {
    [...trackDynRoot.children].forEach(o => trackDynRoot.remove(o));
    for (let i = distCull.length - 1; i >= 0; i--) {
      if (distCull[i].obj && distCull[i].obj.__dynTrack) distCull.splice(i, 1);
    }
    sleeperChunks.length = 0;
    JUNCTIONS.length = 0;
    trackDynDisposables.forEach(g => g.dispose());
    trackDynDisposables.clear();
  }

  function buildBallastRibbon(offsetSide, width, segsPerKm = 44) {
    const positions = [];
    const uvs = [];
    const indices = [];
    const prof = [[-width * 0.5 - 0.75, 0.04, 0], [-width * 0.5, 0.17, 0.25], [width * 0.5, 0.17, 0.75], [width * 0.5 + 0.75, 0.04, 1]];
    let base = 0;
    const bedRuns = [];
    laneRangesFor(offsetSide).forEach(([r0, r1]) => {
      // adaptive pieces ≤ 2 cm off the curve (was a fixed 44 per km ≈ 23 m)
      const sv = trackSList(Math.max(0, r0), Math.min(TRACK_LEN, r1), 0.04, 1000 / segsPerKm, 1.0);
      bedRuns.push({ off: offsetSide, sv });
      const segs = sv.length - 1;
      for (let i = 0; i <= segs; i++) {
        const s = sv[i];
        getPointRight(s, _tmpP, _tmpT, _tmpR);
        prof.forEach(([o, y, u]) => {
          positions.push(_tmpP.x + _tmpR.x * (offsetSide + o), y, _tmpP.z + _tmpR.z * (offsetSide + o));
          uvs.push(u * (width + 1.5) / 3.2, s / 3.2);
        });
        if (i < segs) {
          const b0 = base + i * 4, b1 = b0 + 4;
          for (let k = 0; k < 3; k++) indices.push(b0 + k, b0 + k + 1, b1 + k, b0 + k + 1, b1 + k + 1, b1 + k);
        }
      }
      base += (segs + 1) * 4;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, ballastMat);
    mesh.receiveShadow = true;
    mesh.userData.bedRuns = bedRuns;
    mesh.userData.bedLayer = 'ballast';
    dynTrackMesh(mesh, true);
  }
  const mastMat = new THREE.MeshLambertMaterial({ color: 0x6b7280 }); // shared: OHE masts + junction signal posts
  function buildOhe() {
  // OHE Catenary Masts, Contact Wire, Catenary Wire & Droppers
  const mastSpacing = 60;
  const mastCount = Math.floor(TRACK_LEN / mastSpacing);
  const mastGeo = new THREE.BoxGeometry(0.22, 6.8, 0.22);
  const armGeo = new THREE.BoxGeometry(8.5, 0.12, 0.12); // spans mast→outer main (both lanes on its side)
  const mastInst = new THREE.InstancedMesh(mastGeo, mastMat, mastCount * 2);
  const armInst = new THREE.InstancedMesh(armGeo, darkMat, mastCount * 2);
  // STAGE 2: inside a numbered yard single masts would stand on the yard tracks,
  // so there a portal (two masts outside the outermost tracks + one beam) is used
  const portalGeo = new THREE.BoxGeometry(1, 0.24, 0.24);
  const portalInst = new THREE.InstancedMesh(portalGeo, darkMat, mastCount);
  let mIdx = 0, aIdx = 0, pIdx = 0;
  for (let i = 0; i < mastCount; i++) {
    const s = i * mastSpacing + 25;
    getPointRight(s, _tmpP, _tmpT, _tmpR);
    const yaw = Math.atan2(_tmpT.x, _tmpT.z);
    const env = yardEnvelopeAt(s, 25);
    if (env) {
      let xa = Math.max(8.1, env.hi + 2.6), xb = Math.min(-13.3, env.lo - 2.6);
      for (let g = 0; g < 12 && corrBranchNear(s, xa, 2.3); g++) xa += 1.2;
      for (let g = 0; g < 12 && corrBranchNear(s, xb, 2.3); g++) xb -= 1.2;
      [xa, xb].forEach(x => {
        dummy.position.set(_tmpP.x + _tmpR.x * x, 3.4, _tmpP.z + _tmpR.z * x);
        dummy.rotation.set(0, yaw, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        mastInst.setMatrixAt(mIdx++, dummy.matrix);
      });
      const xc = (xa + xb) / 2;
      dummy.position.set(_tmpP.x + _tmpR.x * xc, 6.45, _tmpP.z + _tmpR.z * xc);
      dummy.rotation.set(0, yaw, 0); dummy.scale.set(xa - xb, 1, 1); dummy.updateMatrix();
      portalInst.setMatrixAt(pIdx++, dummy.matrix);
      dummy.scale.set(1, 1, 1);
      continue;
    }

    dummy.position.set(_tmpP.x + _tmpR.x * 8.1, 3.4, _tmpP.z + _tmpR.z * 8.1);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    mastInst.setMatrixAt(mIdx, dummy.matrix);
    mIdx++;
    dummy.position.set(_tmpP.x + _tmpR.x * 3.85, 6.45, _tmpP.z + _tmpR.z * 3.85); // covers +8.1 → −0.4 (lanes +5.2, 0)
    dummy.updateMatrix();
    armInst.setMatrixAt(aIdx++, dummy.matrix);

    dummy.position.set(_tmpP.x + _tmpR.x * -13.3, 3.4, _tmpP.z + _tmpR.z * -13.3);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    mastInst.setMatrixAt(mIdx, dummy.matrix);
    mIdx++;
    dummy.position.set(_tmpP.x + _tmpR.x * -9.05, 6.45, _tmpP.z + _tmpR.z * -9.05); // covers −13.3 → −4.8 (lanes −10.4, −5.2)
    dummy.updateMatrix();
    armInst.setMatrixAt(aIdx++, dummy.matrix);
  }
  mastInst.count = mIdx; armInst.count = aIdx; portalInst.count = pIdx;
  mastInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  portalInst.instanceMatrix.needsUpdate = true;
  mastInst.frustumCulled = false;
  armInst.frustumCulled = false;
  portalInst.frustumCulled = false;
  mastInst.castShadow = true;
  mastInst.__dynTrack = true; armInst.__dynTrack = true; portalInst.__dynTrack = true;
  dynTrackMesh(mastInst, false); dynTrackMesh(armInst, false); dynTrackMesh(portalInst, true);

  // Open OHE Contact + Catenary Wires + Vertical Droppers (THREE.Line)
  // Wires follow the SAME lane gating as rails/ballast/sleepers: the two mains
  // are wired end-to-end, but loop/siding wires only exist where that loop
  // track exists (near stations) — never floating over empty terrain.
  // ROOT-CAUSE FIX (image-8 wire fan / defect #1): wires were sampled with a
  // FIXED 950 points over the WHOLE route (TRACK_LEN/950 ≈ hundreds of metres
  // per vertex) while rails use 42 m and ballast ~23 m per lane range. Wires
  // were therefore long straight chords cutting across every curve, and a
  // 920 m station loop got only 2–3 vertices. Now: identical per-range gating
  // as the rails, 20 m steps locked to the mast grid (s = 60i+25), exact
  // range endpoints included so wires start/stop exactly where track does.
  const WIRE_STEP = mastSpacing / 3; // 20 m: mast points are vertices → zero sag at masts
  const MAST_PHASE = 25;
  YARD_OFFS.forEach(trackOff => {
    const cSegs = [], kSegs = [], dropperPts = [], cS = [], kS = [], dS = [];
    laneRangesFor(trackOff).forEach(([r0, r1]) => {
      const s0 = Math.max(0, r0), s1 = Math.min(TRACK_LEN, r1);
      if (s1 - s0 < 2) return;
      const sList = [s0];
      let sg = Math.ceil((s0 - MAST_PHASE) / WIRE_STEP) * WIRE_STEP + MAST_PHASE;
      if (sg - s0 < 0.5) sg += WIRE_STEP;
      for (; sg < s1 - 0.5; sg += WIRE_STEP) sList.push(sg);
      sList.push(s1);
      let pc = null, pk = null, ps = 0;
      for (const s of sList) {
        getPointRight(s, _tmpP, _tmpT, _tmpR);
        const wx = _tmpP.x + _tmpR.x * trackOff;
        const wz = _tmpP.z + _tmpR.z * trackOff;
        const ph = (((s - MAST_PHASE) % mastSpacing) + mastSpacing) % mastSpacing / mastSpacing;
        const catY = 6.25 - Math.sin(ph * Math.PI) * 0.45;
        const c = new THREE.Vector3(wx, 5.55, wz), k = new THREE.Vector3(wx, catY, wz);
        if (pc) { cSegs.push(pc, c); kSegs.push(pk, k); cS.push(ps, s); kS.push(ps, s); }
        if (ph > 0.05 && ph < 0.95) { dropperPts.push(c, k); dS.push(s, s); }
        pc = c; pk = k; ps = s;
      }
    });
    if (cSegs.length < 2) return;
    const wireA = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cSegs), oheWireMat);
    const wireB = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(kSegs), oheWireMat);
    const wireC = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(dropperPts), oheWireMat);
    wireA.__dynTrack = wireB.__dynTrack = wireC.__dynTrack = true;
    wireA.__ohe = wireB.__ohe = wireC.__ohe = trackOff;
    wireA.userData.sv = cS; wireB.userData.sv = kS; wireC.userData.sv = dS; // per-vertex s (integrity probe)
    wireA.frustumCulled = wireB.frustumCulled = wireC.frustumCulled = false;
    dynTrackMesh(wireA, true); dynTrackMesh(wireB, true); dynTrackMesh(wireC, true);
  });
  // (big-station outer-loop masts are replaced by the yard portals above)
  }

  // End Buffer Stops at s = 50 and s = TRACK_LEN - 50
  function buildBufferStop(sPos, faceSign, off = 0) {
    getPointRight(sPos, _tmpP, _tmpT, _tmpR);
    const bg = new THREE.Group();
    bg.position.copy(_tmpP).addScaledVector(_tmpR, off);
    bg.rotation.y = Math.atan2(_tmpT.x, _tmpT.z) + (faceSign < 0 ? Math.PI : 0);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.45, 0.35), redBeamMat);
    beam.position.set(0, 1.05, 0);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.1, 1.2), darkMat);
    legL.position.set(-0.85, 0.55, 0.4);
    const legR = legL.clone();
    legR.position.x = 0.85;
    const bufL = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 10), darkMat);
    bufL.rotation.x = Math.PI / 2;
    bufL.position.set(-0.85, 1.05, -0.25);
    const bufR = bufL.clone();
    bufR.position.x = 0.85;
    bg.add(beam, legL, legR, bufL, bufR);
    bg.__dynTrack = true;
    dynTrackMesh(bg, false);
  }
  function buildEndStops() {
    // every track that reaches the end of the line (mains + terminal yard tracks)
    laneOffsetsAt(50).forEach(o => buildBufferStop(50, 1, o));
    laneOffsetsAt(TRACK_LEN - 50).forEach(o => buildBufferStop(TRACK_LEN - 50, -1, o));
  }
  // (buildEndStops runs after the yard plans exist — see rebuildBigStations call)

  // Trackside Signage Helper
  function placeTrackBoard(s, sideOffset, tex, w, h, postH = 2.6) {
    if (s < 80 || s > TRACK_LEN - 80) return;
    if (inYardBand(s, sideOffset, 2)) return; // never stand a line-side board on a yard track
    getPointRight(s, _tmpP, _tmpT, _tmpR);
    const g = new THREE.Group();
    g.position.set(_tmpP.x + _tmpR.x * sideOffset, 0, _tmpP.z + _tmpR.z * sideOffset);
    g.rotation.y = Math.atan2(_tmpT.x, _tmpT.z) + Math.PI;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, postH, 6), darkMat);
    post.position.y = postH * 0.5;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 0.08),
      new THREE.MeshLambertMaterial({ map: tex })
    );
    board.position.y = postH;
    g.add(post, board);
    g.__dynTrack = true;
    dynTrackMesh(g, false);
  }

  const neutralTex = makeTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#111827';
    ctx.beginPath(); ctx.moveTo(w / 2, 22); ctx.lineTo(w - 24, 56); ctx.lineTo(w / 2, 90); ctx.lineTo(24, 56); ctx.closePath(); ctx.fill();
    ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('500m', w / 2, 114);
  });
  const gradUpTex = makeTex(160, 96, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▲ 1 in 100', w / 2, 56);
  });
  const gradDnTex = makeTex(160, 96, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▼ 1 in 100', w / 2, 56);
  });
  const telTex = makeTex(112, 112, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 54px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('☎', w / 2, 74);
  });
  const stopTex = makeTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('STOP', w / 2, 76);
  });

  function buildAllBoards() {
  for (let s = 2600; s < TRACK_LEN - 200; s += 2600) placeTrackBoard(s, 7.6, neutralTex, 0.9, 0.9, 2.7);
  let gradAlt = true;
  for (let s = 1900; s < TRACK_LEN - 200; s += 2100) {
    placeTrackBoard(s, gradAlt ? 7.6 : -12.6, gradAlt ? gradUpTex : gradDnTex, 1.15, 0.7, 2.4);
    gradAlt = !gradAlt;
  }
  for (let s = 3100; s < TRACK_LEN - 200; s += 3100) placeTrackBoard(s, 7.6, telTex, 0.8, 0.8, 2.5);
  for (let s = 4200; s < TRACK_LEN - 200; s += 4200) placeTrackBoard(s, 7.6, stopTex, 0.95, 0.95, 2.8);

  // Kilometer Markers every 1000 m
  for (let km = 1; km * 1000 < TRACK_LEN - 100; km++) {
    const kmTex = makeTex(96, 64, (ctx, w, h) => {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
      ctx.fillStyle = '#111827'; ctx.font = 'bold 24px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${30 + km}/4`, w / 2, 40);
    });
    placeTrackBoard(km * 1000, 7.4, kmTex, 0.65, 0.45, 2.9);
  }

  // Indian Railways W/L (Whistle / सीटी) & Caution 75 km/h Boards
  const wlBoardTex = makeTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('W/L', w / 2, 54);
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('सीटी', w / 2, 98);
  });
  const cautionTex = makeTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#111827';
    ctx.beginPath(); ctx.moveTo(w / 2, 12); ctx.lineTo(w - 12, h - 14); ctx.lineTo(12, h - 14); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#facc15'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('75', w / 2, 94);
  });
  for (let s = 1400; s < TRACK_LEN - 400; s += 2900) placeTrackBoard(s, 7.5, wlBoardTex, 0.85, 0.85, 2.6);
  for (let s = 3400; s < TRACK_LEN - 400; s += 4700) placeTrackBoard(s, 7.5, cautionTex, 0.9, 0.9, 2.7);
  }
  // (buildAllBoards runs after the yard plans exist)

  // Level Crossings (3 at 20%, 56%, 80% of Route)
  const crossings = [];
  const barrierTex = makeTex(256, 32, (ctx, w, h) => {
    for (let x = 0; x < w; x += 32) {
      ctx.fillStyle = (x / 32) % 2 === 0 ? '#dc2626' : '#ffffff';
      ctx.fillRect(x, 0, 32, h);
    }
  });
  const barrierMat = new THREE.MeshLambertMaterial({ map: barrierTex });

  [0.20, 0.56, 0.80].forEach(u => {
    let s = _ju(u) * TRACK_LEN;
    // STAGE 2: never put a road crossing inside a station yard (zones reach ~±500 m)
    for (const def of STDEF) {
      const sd = def.u * TRACK_LEN;
      if (Math.abs(s - sd) < 700) s = sd + (s >= sd ? 700 : -700);
    }
    getPointRight(s, _tmpP, _tmpT, _tmpR);
    const cg = new THREE.Group();
    cg.position.copy(_tmpP);
    cg.rotation.y = Math.atan2(_tmpT.x, _tmpT.z) + (_jflip() ? Math.PI : 0);   // same world orientation both ways

    // Asphalt Road across 4 Tracks
    const road = new THREE.Mesh(
      new THREE.BoxGeometry(44, 0.16, 6.2),
      new THREE.MeshLambertMaterial({ color: 0x374151 })
    );
    road.position.set(-2.6, 0.15, 0);
    cg.add(road);

    // Gate Keeper Cabin
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.8, 3.0), buildingCreamMat);
    cabin.position.set(10.5, 1.4, -4.8);
    const cRoof = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.35, 3.4), canopyRoofMat);
    cRoof.position.set(10.5, 2.95, -4.8);
    cg.add(cabin, cRoof);

    // Lifting Striped Boom Arms (Right & Left)
    const pivotR = new THREE.Group();
    pivotR.position.set(7.4, 1.1, 3.3);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 0.16), barrierMat);
    armR.position.set(-3.4, 0, 0);
    pivotR.add(armR);

    const pivotL = new THREE.Group();
    pivotL.position.set(-12.6, 1.1, -3.3);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 0.16), barrierMat);
    armL.position.set(3.4, 0, 0);
    pivotL.add(armL);
    cg.add(pivotR, pivotL);

    // Blinking Red Warning Lamps
    const lampMat1 = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const lampMat2 = new THREE.MeshBasicMaterial({ color: 0x440000 });
    lampMat1.userData.dyn = lampMat2.userData.dyn = true;
    pivotR.userData.noMerge = pivotL.userData.noMerge = true;
    const lamp1 = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), lampMat1);
    lamp1.position.set(7.7, 2.5, 3.4);
    const lamp2 = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), lampMat2);
    lamp2.position.set(-12.9, 2.5, -3.4);
    cg.add(lamp1, lamp2);

    // Waiting Indian Truck, Yellow-Green Auto Rickshaw, Tractor & Cow
    const truck = new THREE.Group();
    const tCab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.3, 2.2), new THREE.MeshLambertMaterial({ color: 0xd97706 }));
    tCab.position.set(0, 1.35, 0);
    const tBody = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.6, 2.3), new THREE.MeshLambertMaterial({ color: 0x1e40af }));
    tBody.position.set(3.4, 1.55, 0);
    truck.add(tCab, tBody);
    truck.position.set(14.5, 0, -2.0);
    cg.add(truck);

    const autoRickshaw = new THREE.Group();
    const arLow = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.75, 1.3), new THREE.MeshLambertMaterial({ color: 0x15803d }));
    arLow.position.set(0, 0.55, 0);
    const arTop = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.85, 1.25), yellowMat);
    arTop.position.set(-0.1, 1.3, 0);
    autoRickshaw.add(arLow, arTop);
    autoRickshaw.position.set(10.8, 0, -2.2);
    cg.add(autoRickshaw);

    const tractor = new THREE.Group();
    const trBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.2, 1.5), new THREE.MeshLambertMaterial({ color: 0xdc2626 }));
    trBody.position.set(0, 0.9, 0);
    tractor.add(trBody);
    tractor.position.set(19.2, 0, -2.2);
    cg.add(tractor);

    const cow = new THREE.Group();
    const cowBody = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.95, 0.7), whiteMat);
    cowBody.position.set(0, 0.9, 0);
    const cowHead = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.48), whiteMat);
    cowHead.position.set(0.95, 1.15, 0);
    cow.add(cowBody, cowHead);
    cow.position.set(9.5, 0, 5.2);
    cg.add(cow);

    const car1 = new THREE.Mesh(
      new THREE.BoxGeometry(3.6, 1.35, 1.8),
      new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
    );
    car1.position.set(-18, 0.85, 2.0);
    car1.userData.noMerge = true;
    cow.userData.noMerge = true;
    cg.add(car1);

    scene.add(cg);
    crossings.push({ s, pivotR, pivotL, lampMat1, lampMat2, car1, cow, gateAngle: 0, carX: -18 });
  });

  // Brick-Lined Chota Nagpur Mountain Tunnels at 30% and 64%
  // =========================================================================
  // 4. 24 INDIAN RAILWAYS STATIONS — FULL JHARKHAND & BIHAR NETWORK
  // =========================================================================
  // Tunnels & bridges are sited per game segment with a stable seeded plan (section 3c).
  // The data lives here (used by tunnel darkness + generation clearance);
  // their meshes are built into the streamed world chunks around the train.
  const tunnels = [];




  const stations = [];

  let clockFaceTex = null;
  const clockGeo = new THREE.CircleGeometry(0.55, 20);
  const ledBoardTex = makeTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#090d16'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#fb923c'; ctx.font = 'bold 17px monospace'; ctx.textAlign = 'center';
    ctx.fillText('12365 TATA-PNBE-KIR  PF-1', w / 2, 26);
    ctx.fillStyle = '#4ade80';
    ctx.fillText('ON TIME  ·  समय पर', w / 2, 50);
  });

  const cgdBoardTex = makeTex(128, 64, (ctx, w, h) => {
    ctx.fillStyle = '#090d16'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#facc15'; ctx.font = 'bold 28px monospace'; ctx.textAlign = 'center';
    ctx.fillText('B1  ·  A1', w / 2, 42);
  });

  const railNeerTex = makeTex(128, 192, (ctx, w, h) => {
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(14, 18, w - 28, 42);
    ctx.fillStyle = '#0369a1'; ctx.font = 'bold 18px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('RAIL NEER', w / 2, 45);
    ctx.fillStyle = '#e0f2fe'; ctx.font = 'bold 14px sans-serif';
    ctx.fillText('RO WATER ₹5', w / 2, 92);
  });

  const atvmTex = makeTex(128, 192, (ctx, w, h) => {
    ctx.fillStyle = '#b91c1c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(18, 28, w - 36, 68);
    ctx.fillStyle = '#facc15'; ctx.font = 'bold 18px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('ATVM TICKET', w / 2, 128);
  });

  const bookstallTex = makeTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#1e3a8a'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, 34);
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 19px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('A.H. WHEELER BOOKSTALL', w / 2, 24);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 15px sans-serif';
    ctx.fillText('MAGAZINES · NEWSPAPERS', w / 2, 76);
  });

  // Station night lighting assets (shared)
  const lampPoleGeo = new THREE.CylinderGeometry(0.07, 0.09, 5.2, 6);
  const lampArmGeo = new THREE.BoxGeometry(0.7, 0.08, 0.08);
  const lampHeadGeo = new THREE.BoxGeometry(0.5, 0.12, 0.28);
  const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xfff1c9 });
  const tubeGeo = new THREE.BoxGeometry(0.12, 0.08, 1.4);
  const lampGlowMat = makeGlowPointsMat(0xffd89a, 5.5);
  const poolTex = makeTex(64, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.62);
    g.addColorStop(0, 'rgba(255,214,150,0.9)');
    g.addColorStop(0.5, 'rgba(255,200,130,0.35)');
    g.addColorStop(1, 'rgba(255,200,130,0)');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  poolTex.wrapT = THREE.RepeatWrapping;
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  poolMat.userData.dyn = true;
  nightGlowMats.push(poolMat);
  function makePoolPlane(width, len, spacing) {
    const geo = new THREE.PlaneGeometry(width, len);
    geo.rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * len / spacing);
    const m = new THREE.Mesh(geo, poolMat);
    m.userData.noMerge = true;
    m.renderOrder = 2;
    return m;
  }

  const passColors = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xa855f7, 0xec4899, 0xf97316, 0x06b6d4];

  const stationGroupReg = new Map(); // persistent station scenery by node id
  const U6_BANDS = new Map();          // UPDATE-06: scenery-free depth behind PF-1 (building + forecourt), by station id

  // ---- camera collision blockers (P0/point 10): station structures that must
  // never sit between the chase camera and the train (FOB decks/stairs) ----
  const _camBoxList = [];
  let _camBoxesDirty = true;
  function markCamBoxesDirty() { _camBoxesDirty = true; }
  function collectCamBoxes() {
    _camBoxList.length = 0;
    stations.forEach(st => {
      if (st.group) st.group.traverse(o => {
        if (o.__camBlock && o.isMesh) {
          const b = new THREE.Box3().setFromObject(o);
          if (b.max.y - b.min.y > 0.2 && b.max.x - b.min.x > 0.2) _camBoxList.push(b);
        }
      });
    });
    _camBoxesDirty = false;
  }
  // =========================================================================
  // STAGE 2 — NUMBERED STATION YARDS (layout part; intrinsic per station so the
  // persistent station scenery and the per-route track geometry always agree)
  //   * between stations: 2 mains (UP at offset 0, DN at -5.2)
  //   * at stations: 3-5 numbered tracks (small) / 6-10 (junctions, termini)
  //   * track 1 is next to the station building (PF-1); numbers rise across the yard
  //   * pairs of tracks 5.2 m apart, island platforms between pairs (7.6 m centres)
  // =========================================================================
  var YARD_PAIR = 5.2, YARD_ISL = 10.0, YARD_CLR = 1.62, MAIN_UP = 0, MAIN_DN = -5.2;   // UPDATE-01: islands 4.4 -> 6.8 m wide
  var LADDER_K = 0.11, LADDER_B = 30;           // ladder slope (1 in 9) and turnout curve length
  var _yardLayoutCache = new Map();
  function yardTrackCount(def) {
    const deg = NET_DEGREE.get(def.id) || 0;
    if (def.term) return 10;
    if (deg >= 4) return 8;
    if (deg >= 3) return 6;
    if ((def.p1 || 0) >= 185) return 5;
    if ((def.p1 || 0) >= 160) return 4;
    return 3;
  }
  // UPDATE-01 I02: platform length follows the station category and the fleet:
  // major/city platforms take the longest passenger rake (WAP-4 Express, about 304 m)
  // with margin; rural and halt platforms are shorter — long trains get a warning
  // and the picker names a track whose platform fits.
  const PF_LEN = { major: [340, 320], city: [320, 300], rural: [270, 240], halt: [210, 190] };
  function platformLengthsFor(def) {
    const c = PF_LEN[stCat(def)] || PF_LEN.halt;
    return { main: Math.max(def.p1 || 0, c[0]), isl: Math.max(def.p2 || 0, c[1]) };
  }
  function yardLayoutFor(def) {
    const key = def.id || def.en;
    if (_yardLayoutCache.has(key)) return _yardLayoutCache.get(key);
    const n = yardTrackCount(def);
    const a = Math.ceil((n - 2) / 2), b = Math.floor((n - 2) / 2);
    const step = k => YARD_ISL * Math.ceil(k / 2) + YARD_PAIR * Math.floor(k / 2);
    const offs = [MAIN_DN, MAIN_UP];
    for (let k = 1; k <= a; k++) offs.push(MAIN_DN - step(k));
    for (let k = 1; k <= b; k++) offs.push(MAIN_UP + step(k));
    for (let i = 0; i < offs.length; i++) offs[i] = Math.round(offs[i] * 100) / 100;
    offs.sort((x, y) => x - y);
    const pfs = [];
    for (let i = 0; i + 1 < offs.length; i++) {
      if (offs[i + 1] - offs[i] > YARD_PAIR + 1) {
        const x0 = offs[i] + YARD_CLR, x1 = offs[i + 1] - YARD_CLR;
        pfs.push({ x: (x0 + x1) / 2, w: x1 - x0, faces: [i + 1, i + 2], kind: 'island' });
      }
    }
    const pf1W = 8.0, pf1X = offs[0] - YARD_CLR - pf1W / 2;
    pfs.unshift({ x: pf1X, w: pf1W, faces: [1], kind: 'main' });
    if (!pfs.some(p => p.faces.includes(n))) pfs.push({ x: offs[n - 1] + YARD_CLR + 2.3, w: 4.6, faces: [n], kind: 'side' });
    const PFL = platformLengthsFor(def);
    pfs.forEach(p => { p.len = p.kind === 'main' ? PFL.main : PFL.isl; });
    const L = { n, offs, pfs, pf1X, pf1W, upNo: offs.indexOf(MAIN_UP) + 1, dnNo: offs.indexOf(MAIN_DN) + 1,
      pfLen: PFL, P: Math.max(PFL.main, PFL.isl) / 2 + 30 };
    _yardLayoutCache.set(key, L);
    return L;
  }
  const _pfNumTex = new Map();
  function pfNumberTex(txt) {
    if (_pfNumTex.has(txt)) return _pfNumTex.get(txt);
    const t = makeTex(256, 96, (ctx, w, h) => {
      ctx.fillStyle = '#123f86'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.strokeRect(5, 5, w - 10, h - 10);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 26px sans-serif'; ctx.fillText('TRACK', w / 2, 26);
      ctx.font = 'bold 44px sans-serif'; ctx.fillText(txt, w / 2, 64);
    });
    _pfNumTex.set(txt, t);
    return t;
  }

  // =========================================================================
  // 4.8.1 — STATION SCENERY FOLLOWS THE TRACK CURVE
  // Rails, ballast and wires are swept along the route curve, but the station
  // group used to be one rigid frame aligned with the tangent at the station
  // centre: on a curve the 200–340 m platforms (edges, shelters, lights…) ran
  // straight while the tracks bent away, so trains drove *through* platform
  // ends. cvBendStation() maps the group into curve coordinates:
  //   group-local (x, y, z)  ->  route arclength s = s0 - z, lateral offset x
  //   * long pieces (z-extent > CV_LONG) are re-meshed (≤ CV_SEG slices) and
  //     every vertex is bent onto the curve — a platform edge stays exactly
  //     YARD_CLR from its track centre along its whole length
  //   * short pieces (boards, benches, poles, groups) move rigidly to their
  //     curve position and turn with the local heading
  // =========================================================================
  var CV_SEG = 3.0, CV_LONG = 6.0, CV_EPS = 0.02, CV_CHORD = 0.03;   // CV_SEG: shortest slice; slices grow on gentle curves (chord error ≤ CV_CHORD)
  const CV_STATS = [], CV_PLAT = [];   // CV_PLAT: platform-body geometry per station (kept for the clearance probe; the static merge empties the groups)          // per station: { id, dev (m, straight-vs-curve at the platform ends), baked, moved }
  const _cvP = new THREE.Vector3(), _cvT = new THREE.Vector3(), _cvR = new THREE.Vector3();
  // world frame at arclength s (linear extrapolation beyond the route ends)
  function cvFrame(s, o) {
    const sc = clamp(s, 0, TRACK_LEN);
    getPointRight(sc, _cvP, _cvT, _cvR);
    const ex = s - sc;
    o.x = _cvP.x + _cvT.x * ex; o.y = _cvP.y; o.z = _cvP.z + _cvT.z * ex;
    o.rx = _cvR.x; o.rz = _cvR.z; o.psi = Math.atan2(_cvT.x, _cvT.z) + Math.PI;
    return o;
  }
  function cvWrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  // Slice triangles (non-indexed) by the planes z = k·seg of one fixed grid. A cut point on an edge depends
  // only on that edge and the plane, so neighbouring triangles get identical points (no cracks); each slab
  // piece is convex and is fanned into triangles (≈ 2 per slab per face). Flat typed-array pool, no
  // per-vertex JS objects (phones have little heap).
  function cvSubdivide(geo, seg, dropFloor) {
    const names = Object.keys(geo.attributes), A = names.map(n => geo.attributes[n]);
    const sz = A.map(a => a.itemSize), off = []; let stride = 0; sz.forEach(k => { off.push(stride); stride += k; });
    const zo = off[names.indexOf('position')] + 2, no = names.indexOf('normal') >= 0 ? off[names.indexOf('normal')] : -1;
    const src = geo.attributes.position.count;
    let pool = new Float64Array(Math.max(96, src * 3) * stride), pn = 0;
    const room = () => { if ((pn + 1) * stride > pool.length) { const np = new Float64Array(pool.length * 2); np.set(pool); pool = np; } };
    for (let i = 0; i < src; i++) { room(); for (let ai = 0; ai < A.length; ai++) for (let k = 0; k < sz[ai]; k++) pool[pn * stride + off[ai] + k] = A[ai].array[i * sz[ai] + k]; pn++; }
    const cut = (i, j, zc) => {   // point on edge i-j at z = zc (interpolates every attribute)
      room(); const bi = i * stride, bj = j * stride, t = (zc - pool[bi + zo]) / (pool[bj + zo] - pool[bi + zo]), b = pn * stride;
      for (let k = 0; k < stride; k++) pool[b + k] = pool[bi + k] + (pool[bj + k] - pool[bi + k]) * t;
      pool[b + zo] = zc; return pn++;
    };
    let outI = new Int32Array(Math.max(48, src * 3)), on = 0;
    const push3 = (a, b, c) => { if (on + 3 > outI.length) { const n2 = new Int32Array(outI.length * 2); n2.set(outI); outI = n2; } outI[on++] = a; outI[on++] = b; outI[on++] = c; };
    const fan = P => { for (let k = 1; k + 1 < P.length; k++) push3(P[0], P[k], P[k + 1]); };
    const groups = geo.groups && geo.groups.length ? geo.groups : null, newGroups = [];
    let curG = -1, gStart = 0;
    for (let t = 0; t < src / 3; t++) {
      if (groups) {
        let gi = -1; for (let q = 0; q < groups.length; q++) if (t * 3 >= groups[q].start && t * 3 < groups[q].start + groups[q].count) { gi = q; break; }
        if (gi !== curG) { if (curG >= 0) newGroups.push({ start: gStart, count: on - gStart, materialIndex: groups[curG].materialIndex }); curG = gi; gStart = on; }
      }
      let poly = [t * 3, t * 3 + 1, t * 3 + 2];
      if (dropFloor && no >= 0) {   // downward faces lying on the ground are never visible
        const yo = zo - 1; let flo = true;
        for (const v of poly) if (pool[v * stride + no + 1] > -0.99 || pool[v * stride + yo] > 0.02) { flo = false; break; }
        if (flo) continue;
      }
      const zs = poly.map(v => pool[v * stride + zo]), z0 = Math.min(...zs), z1 = Math.max(...zs);
      if (z1 - z0 <= seg) { fan(poly); continue; }
      for (let k = Math.floor(z0 / seg) + 1; k * seg < z1 - 1e-6; k++) {
        const zc = k * seg; if (zc <= z0 + 1e-6) continue;
        const lo = [], hi = [];
        for (let q = 0; q < poly.length; q++) {
          const v = poly[q], w = poly[(q + 1) % poly.length], zv = pool[v * stride + zo], zw = pool[w * stride + zo];
          if (zv <= zc) lo.push(v); if (zv >= zc) hi.push(v);
          if ((zv < zc && zw > zc) || (zv > zc && zw < zc)) { const c = cut(v, w, zc); lo.push(c); hi.push(c); }
        }
        if (lo.length >= 3) fan(lo);
        poly = hi; if (poly.length < 3) break;
      }
      if (poly.length >= 3) fan(poly);
    }
    if (groups && curG >= 0) newGroups.push({ start: gStart, count: on - gStart, materialIndex: groups[curG].materialIndex });
    const ng = new THREE.BufferGeometry();
    for (let ai = 0; ai < A.length; ai++) {
      const k = sz[ai], arr = new Float32Array(on * k), o0 = off[ai];
      for (let v = 0; v < on; v++) { const b = outI[v] * stride + o0; for (let q = 0; q < k; q++) arr[v * k + q] = pool[b + q]; }
      if (o0 === no) for (let v = 0; v < on; v++) { const x = arr[v * 3], y = arr[v * 3 + 1], z = arr[v * 3 + 2], L = Math.hypot(x, y, z) || 1; arr[v * 3] = x / L; arr[v * 3 + 1] = y / L; arr[v * 3 + 2] = z / L; }
      ng.setAttribute(names[ai], new THREE.BufferAttribute(arr, k));
    }
    newGroups.forEach(g => ng.addGroup(g.start, g.count, g.materialIndex));
    return ng;
  }
  function cvBendStation(g, s0, id) {
    const F0 = cvFrame(s0, {}), c0 = Math.cos(F0.psi), s0n = Math.sin(F0.psi);
    const F = {};
    // group-local point -> bent group-local point (writes into out); returns heading delta
    const map = (x, y, z, out) => {
      cvFrame(s0 - z, F);
      const wx = F.x + F.rx * x - F0.x, wz = F.z + F.rz * x - F0.z;
      out.x = wx * c0 - wz * s0n; out.y = y + (F.y - F0.y); out.z = wx * s0n + wz * c0;
      return cvWrap(F.psi - F0.psi);
    };
    // how far a straight line drifts from the curve over the station's extent
    const box = new THREE.Box3(), tmp = new THREE.Vector3();
    const savedP = g.position.clone(), savedQ = g.quaternion.clone();
    g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
    let zMax = 0;
    g.children.forEach(c => { box.setFromObject(c); if (!box.isEmpty()) zMax = Math.max(zMax, Math.abs(box.min.z), Math.abs(box.max.z)); });
    let dev = 0;
    for (const z of [-zMax, -zMax / 2, zMax / 2, zMax]) { map(0, 0, z, tmp); dev = Math.max(dev, Math.hypot(tmp.x, tmp.z - z)); }
    // sharpest heading change over the station → slice length with chord error ≤ CV_CHORD
    let kap = 0;
    for (let z = -zMax; z < zMax; z += 5) { cvFrame(s0 - z, F); const a = F.psi; cvFrame(s0 - z - 5, F); kap = Math.max(kap, Math.abs(cvWrap(F.psi - a)) / 5); }
    const seg = kap > 1e-7 ? clamp(Math.sqrt(8 * CV_CHORD / kap), CV_SEG, 40) : 40;
    const st = { id: id || null, R: kap > 1e-7 ? Math.round(1 / kap) : null, seg: Math.round(seg * 10) / 10, s: s0, dev: Math.round(dev * 100) / 100, zMax: Math.round(zMax), baked: 0, moved: 0, tris: 0 };
    CV_STATS.push(st);
    const keepPlat = () => g.children.forEach(m => { if (m.userData.cvPlat) { m.updateMatrix(); CV_PLAT.push({ id, g, geo: m.geometry, mtx: m.matrix.clone() }); } });
    if (dev < CV_EPS || window.BR3D_NOCURVE) { keepPlat(); g.position.copy(savedP); g.quaternion.copy(savedQ); g.updateMatrixWorld(true); return st; }

    const qY = new THREE.Quaternion(), yAx = new THREE.Vector3(0, 1, 0), inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
    const bakeMesh = (m, matrix) => {
      let geo = m.geometry.clone();
      geo.applyMatrix4(matrix);
      if (geo.index) geo = geo.toNonIndexed();
      if (!m.isPoints) geo = cvSubdivide(geo, seg, true);
      st.tris += Math.round(geo.attributes.position.count / 3);
      const p = geo.attributes.position, n = geo.attributes.normal;
      for (let i = 0; i < p.count; i++) {
        const d = map(p.getX(i), p.getY(i), p.getZ(i), tmp);
        p.setXYZ(i, tmp.x, tmp.y, tmp.z);
        if (n) { const cs = Math.cos(d), sn = Math.sin(d), nx = n.getX(i), nz = n.getZ(i); n.setXYZ(i, nx * cs + nz * sn, n.getY(i), -nx * sn + nz * cs); }
      }
      p.needsUpdate = true; if (n) n.needsUpdate = true;
      geo.computeBoundingBox(); geo.computeBoundingSphere();
      m.geometry = geo;
      m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); m.updateMatrix();
      st.baked++;
    };
    const kids = g.children.slice();
    kids.forEach(c => {
      box.setFromObject(c);
      if (box.isEmpty()) return;
      const zl = box.max.z - box.min.z, long = zl > CV_LONG && zl < 2400;   // (> 2.4 km: not station scenery — leave it)
      if (!long) {   // rigid: move to the curve, turn with the heading
        const d = map(c.position.x, c.position.y, c.position.z, tmp);
        c.position.copy(tmp);
        qY.setFromAxisAngle(yAx, d); c.quaternion.premultiply(qY);
        st.moved++;
        return;
      }
      if ((c.isMesh || c.isPoints) && !c.isInstancedMesh && c.children.length === 0) { c.updateMatrix(); bakeMesh(c, c.matrix); return; }
      // a long group: flatten its meshes into the station group, bend each, drop the empty shell
      c.updateMatrixWorld(true);
      const leaves = [];
      c.traverse(o => { if ((o.isMesh || o.isPoints) && !o.isInstancedMesh) leaves.push(o); });
      leaves.forEach(o => {
        rel.copy(o.matrixWorld);           // g is at identity, so matrixWorld == group-local
        const flags = { cast: o.castShadow, recv: o.receiveShadow, ro: o.renderOrder, vis: o.visible };
        o.parent.remove(o);
        bakeMesh(o, rel);
        o.castShadow = flags.cast; o.receiveShadow = flags.recv; o.renderOrder = flags.ro; o.visible = flags.vis;
        g.add(o);
      });
      if (c.parent) c.parent.remove(c);
    });
    void inv;
    keepPlat();
    g.position.copy(savedP); g.quaternion.copy(savedQ); g.updateMatrixWorld(true);
    return st;
  }
  // probe: lateral distance from a platform-edge point to its track, measured in the WORLD
  // (positive = clear of the track); used by tests/u6/curve-platforms.js
  function cvPlatformClearance() {
    const res = [];
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3(), F = {};
    stations.forEach(st => {
      if (!st.group || !st.yard) return;
      st.group.updateMatrixWorld(true);
      const meshes = CV_PLAT.filter(k => k.g === st.group).map(k => {
        const m = new THREE.Mesh(k.geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        m.matrixAutoUpdate = false; m.matrixWorld.multiplyMatrices(st.group.matrixWorld, k.mtx); return m;
      });
      if (!meshes.length) return;
      let worst = Infinity, n = 0, inside = 0;
      const dir = new THREE.Vector3();
      st.yard.offs.forEach(off => {
        const plen = Math.max(st.yard.pfLen.main, st.yard.pfLen.isl);
        for (let k = -1; k <= 1.0001; k += 0.0625) {
          const sq = st.s + k * (plen / 2 - 2);
          cvFrame(sq, F);
          // the track centre itself must not be under a platform
          o.set(F.x + F.rx * off, F.y + 5, F.z + F.rz * off); ray.set(o, down); ray.far = 4.5;
          if (ray.intersectObjects(meshes, false).length) { inside++; worst = 0; continue; }
          // sideways from the track centre at coping height - 0.35 m: distance to the platform face
          for (const sd of [-1, 1]) {
            o.set(F.x + F.rx * off, F.y + 0.7, F.z + F.rz * off); dir.set(F.rx * sd, 0, F.rz * sd);
            ray.set(o, dir); ray.far = 3.0;
            const h = ray.intersectObjects(meshes, false)[0];
            if (h) { n++; worst = Math.min(worst, h.distance); }
          }
        }
      });
      res.push({ id: st.id, en: st.en, n, inside, worst: worst === Infinity ? null : Math.round(worst * 100) / 100, dev: (CV_STATS.find(c => Math.abs(c.s - st.s) < 1) || {}).dev });
    });
    return res;
  }

  function buildStations() {
    stations.length = 0;
  STDEF.forEach((def, idx) => {
    const s = def.u * TRACK_LEN;
    const regHit = stationGroupReg.get(def.id);
    if (regHit) {
      // same station, same world scenery (persistent world) — reuse the group
      stations.push({ ...def, idx, s, pos: regHit.pos.clone(), group: regHit.g, redLampMat: regHit.r, yelLampMat: regHit.y, grnLampMat: regHit.grn, vendor: regHit.v, arrTime: null, announcedApproach: false });
      return;
    }
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    routeCurve.getPointAt(def.u, p);
    routeCurve.getTangentAt(def.u, t);

    const cat = stCat(def);
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = Math.atan2(t.x, t.z) + Math.PI;

    // STAGE 2: every numbered yard track has a platform face. Edges sit 1.62 m
    // from the track centre (train half-width 1.45 m + sway), so nothing clips.
    const YL = yardLayoutFor(def);
    const pf1W = YL.pf1W;
    const pf1X = YL.pf1X;
    const pf2Def = YL.pfs.find(pp => pp.kind !== 'main' && pp.x > 0) || YL.pfs.find(pp => pp.kind !== 'main') || YL.pfs[0];
    const pf2W = pf2Def.w, pf2X = pf2Def.x;
    YL.pfs.forEach(pp => {
      const plen = pp.len;
      const pm = new THREE.Mesh(new THREE.BoxGeometry(pp.w, 1.05, plen), concreteMat);
      pm.position.set(pp.x, 0.52, 0);
      pm.receiveShadow = true;
      pm.userData.cvPlat = true;
      g.add(pm);
      [-1, 1].forEach(sd => {
        const edgeX = pp.x + sd * pp.w * 0.5;
        if (!YL.offs.some(o => Math.abs(o - (edgeX + sd * YARD_CLR)) < 0.3)) return; // edge faces no track
        const yl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, plen), yellowMat);
        yl.position.set(edgeX - sd * 0.72, 1.06, 0);
        const cp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, plen), whiteMat);
        cp.position.set(edgeX - sd * 0.21, 1.07, 0);
        g.add(yl, cp);
      });
      // track-number boards at both platform ends, facing the approaching drivers
      const numTxt = pp.faces.join('  |  ');
      const nMat = new THREE.MeshBasicMaterial({ map: pfNumberTex(numTxt) });
      [-1, 1].forEach(ez => {
        const z = ez * (plen * 0.5 - 6);
        const bx = pp.kind === 'main' ? pp.x + pp.w * 0.5 - 1.4 : pp.x;
        const board = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 0.07), nMat);
        board.position.set(bx, 3.35, z);
        const bp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 6), darkMat);
        bp.position.set(bx, 2.15, z);
        g.add(board, bp);
      });
    });

    const canopyLen = cat !== 'halt' ? def.p1 * 0.62 : 0;
    if (cat !== 'halt' && !U6ON) {
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(pf1W - 0.6, 0.25, canopyLen), canopyRoofMat);
      canopy.position.set(pf1X, 4.4, 0);
      canopy.castShadow = true;
      g.add(canopy);

      for (let z = -canopyLen * 0.44; z <= canopyLen * 0.44; z += 14) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.4, 8), irBlueMat);
        col.position.set(pf1X, 2.7, z);
        g.add(col);
      }
    }

    if (!U6ON) {
    const bldgLen = def.term ? 44 : 26;
    const bldg = new THREE.Mesh(new THREE.BoxGeometry(7.5, 5.2, bldgLen), buildingCreamMat);
    bldg.position.set(pf1X - 5.4, 2.6, 0);
    bldg.castShadow = true;
    const bldgTrim = new THREE.Mesh(new THREE.BoxGeometry(7.7, 0.55, bldgLen + 0.2), irBlueMat);
    bldgTrim.position.set(pf1X - 5.4, 4.95, 0);
    g.add(bldg, bldgTrim);

    const nameTex = makeTex(512, 160, (ctx, w, h) => {
      ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 10; ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#111827'; ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(def.hi, w / 2, 64);
      ctx.font = 'bold 31px sans-serif';
      ctx.fillText(`${def.en.toUpperCase()} (${def.stCode})`, w / 2, 120);
    });
    const nameMat = new THREE.MeshLambertMaterial({ map: nameTex });
    [-def.p1 * 0.38, def.p1 * 0.38].forEach(zOff => {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.35, 4.4), nameMat);
      sb.position.set(pf1X + 1.2, 2.75, zOff);
      const pA = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 6), darkMat);
      pA.position.set(pf1X + 1.2, 1.6, zOff - 1.8);
      const pB = pA.clone();
      pB.position.z = zOff + 1.8;
      g.add(sb, pA, pB);
    });
    }

    if (cat !== 'halt' && !U6ON) {
      const fx0 = Math.min(...YL.pfs.map(pp => pp.x)), fx1 = Math.max(...YL.pfs.map(pp => pp.x));
      const fobLen = fx1 - fx0 + 2.6, fobC = (fx0 + fx1) / 2;
      const fobDeck = new THREE.Mesh(new THREE.BoxGeometry(fobLen, 0.35, 3.2), steelMat);
      fobDeck.position.set(fobC, 6.6, 12);
      const fobRail1 = new THREE.Mesh(new THREE.BoxGeometry(fobLen, 1.1, 0.14), irBlueMat);
      fobRail1.position.set(fobC, 7.2, 13.5);
      const fobRail2 = fobRail1.clone();
      fobRail2.position.z = 10.5;
      fobDeck.__camBlock = fobRail1.__camBlock = fobRail2.__camBlock = true;
      g.add(fobDeck, fobRail1, fobRail2);
      YL.pfs.forEach(pp => {
        const stair = new THREE.Mesh(new THREE.BoxGeometry(Math.min(2.6, pp.w - 1.2), 5.6, 2.4), concreteMat);
        stair.position.set(pp.x, 3.8, 12);
        stair.__camBlock = true;
        g.add(stair);
      });
    }

    if (cat !== 'halt') {
    const chaiKiosk = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.5, 3.2), new THREE.MeshLambertMaterial({ color: 0xd97706 }));
    chaiKiosk.position.set(pf1X - 1.1, 2.3, -16);
    const bookstall = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.5, 3.6), new THREE.MeshLambertMaterial({ map: bookstallTex }));
    bookstall.position.set(pf1X - 1.1, 2.3, 22);
    const railNeer = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.0, 1.2), new THREE.MeshLambertMaterial({ map: railNeerTex }));
    railNeer.position.set(pf1X - 1.2, 2.05, -8);
    const atvm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.9, 1.0), new THREE.MeshLambertMaterial({ map: atvmTex }));
    atvm.position.set(pf1X - 1.2, 2.0, -4);
    const ledBoard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.85, 3.6), new THREE.MeshBasicMaterial({ map: ledBoardTex }));
    ledBoard.position.set(pf1X + 0.6, 3.8, 0);
    const cgd1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.65, 1.4), new THREE.MeshBasicMaterial({ map: cgdBoardTex }));
    cgd1.position.set(pf1X + 0.8, 3.6, -24);
    const cgd2 = cgd1.clone();
    cgd2.position.z = 24;
    g.add(chaiKiosk, bookstall, railNeer, atvm, ledBoard, cgd1, cgd2);
    }

    for (let bz = -24; bz <= 24; bz += 12) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.55, 2.2), woodMat);
      bench.position.set(pf1X - 0.5, 1.32, bz);
      g.add(bench);
    }

    if (cat === 'halt') {
      // compact halt shelter instead of a full canopy
      const shelter = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 10), canopyRoofMat);
      shelter.position.set(pf1X + 0.6, 3.0, 0);
      shelter.castShadow = true;
      const sLeg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.0, 6), darkMat);
      sLeg1.position.set(pf1X + 1.8, 2.0, -4.4);
      const sLeg2 = sLeg1.clone();
      sLeg2.position.z = 4.4;
      g.add(shelter, sLeg1, sLeg2);
    }

    const numPass = def.term ? 34 : 20;
    for (let pi = 0; pi < numPass; pi++) {
      const onPf1 = pi % 3 !== 0;
      const pfO = YL.pfs.length > 1 ? YL.pfs[1 + (pi % (YL.pfs.length - 1))] : YL.pfs[0];
      const px = onPf1 ? pf1X + rand(-1.5, 1.8) : pfO.x + rand(-pfO.w * 0.22, pfO.w * 0.22);
      const pz = rand(-def.p1 * 0.35, def.p1 * 0.35);
      const pMat = new THREE.MeshLambertMaterial({ color: passColors[pi % passColors.length] });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 1.25, 7), pMat);
      body.position.set(px, 1.68, pz);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 7, 7), new THREE.MeshLambertMaterial({ color: 0x8d5524 }));
      head.position.set(px, 2.45, pz);
      g.add(body, head);
    }

    if (def.term && !U6ON) {
      const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 16, 8), steelMat);
      flagPole.position.set(pf1X - 10, 8, 18);
      const flagTex = makeTex(192, 128, (ctx, w, h) => {
        ctx.fillStyle = '#ff9933'; ctx.fillRect(0, 0, w, h / 3);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, h / 3, w, h / 3);
        ctx.fillStyle = '#138808'; ctx.fillRect(0, (h * 2) / 3, w, h / 3);
        ctx.strokeStyle = '#000080'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2); ctx.stroke();
      });
      const flagMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.2, 4.8), new THREE.MeshBasicMaterial({ map: flagTex }));
      flagMesh.position.set(pf1X - 10, 14.2, 20.4);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 11), concreteMat);
      plinth.position.set(pf1X - 11, 0.55, -20);
      const steamBody = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 8.2, 12), darkMat);
      steamBody.rotation.x = Math.PI / 2;
      steamBody.position.set(pf1X - 11, 2.35, -20);
      const steamCab = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.6, 2.4), redBeamMat);
      steamCab.position.set(pf1X - 11, 2.5, -16);
      g.add(flagPole, flagMesh, plinth, steamBody, steamCab);
    }

    if (cat !== 'halt' && !U6ON) {
      const wtLegs = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 9, 8), concreteMat);
      wtLegs.position.set(pf1X - 12, 4.5, -34);
      const wtTank = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 3.4, 12), irBlueMat);
      wtTank.position.set(pf1X - 12, 10.5, -34);
      g.add(wtLegs, wtTank);
    }

    if ((cat === 'city' || cat === 'major' || cat === 'rural') && !U6ON) {
      // canopies over the island/side platforms (kept inside the platform edge so
      // they can never touch a train): all of them at junctions & termini, the
      // first island only at rural stations
      const others = YL.pfs.filter(pp => pp.kind !== 'main');
      (cat === 'rural' ? others.slice(0, 1) : others).forEach(pp => {
        const canopyLen2 = def.p2 * (cat === 'rural' ? 0.32 : 0.5);
        const canopy2 = new THREE.Mesh(new THREE.BoxGeometry(pp.w - 0.5, 0.22, canopyLen2), canopyRoofMat);
        canopy2.position.set(pp.x, 4.2, 0);
        canopy2.castShadow = true;
        g.add(canopy2);
        for (let z = -canopyLen2 * 0.44; z <= canopyLen2 * 0.44; z += 12) {
          const col2 = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 3.2, 8), irBlueMat);
          col2.position.set(pp.x, 2.6, z);
          g.add(col2);
        }
      });
    }
    if (cat === 'major' && !U6ON) {
      // terminus extras: station clock tower + market row behind the main building
      const tower = new THREE.Mesh(new THREE.BoxGeometry(3.4, 12.5, 3.4), buildingCreamMat);
      tower.position.set(pf1X - 11.5, 6.25, 26);
      tower.castShadow = true;
      const clockFace = new THREE.Mesh(new THREE.CircleGeometry(1.5, 20), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
      clockFace.position.set(pf1X - 11.5, 10.8, 27.75);
      const clockHandV = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.05), darkMat);
      clockHandV.position.set(pf1X - 11.5, 11.1, 27.8);
      const clockHandH = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 0.05), darkMat);
      clockHandH.position.set(pf1X - 11.3, 10.8, 27.8);
      g.add(tower, clockFace, clockHandV, clockHandH);
      for (let si = 0; si < 3; si++) {
        const shop = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.4, 5.2), si % 2 ? buildingCreamMat : concreteMat);
        shop.position.set(pf1X - 11 - si * 7.6, 1.7, -30);
        shop.castShadow = true;
        const awning = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 1.4), canopyRoofMat);
        awning.position.set(pf1X - 11 - si * 7.6, 3.2, -27.2);
        g.add(shop, awning);
      }
    }

    const sigPost = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 5.6, 8), darkMat);
    sigPost.position.set(-2.4, 2.8, -def.p1 * 0.5 - 8);
    const sigHead = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.35, 0.35), darkMat);
    sigHead.position.set(-2.4, 5.25, -def.p1 * 0.5 - 8);
    const redLampMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const yelLampMat = new THREE.MeshBasicMaterial({ color: 0x332200 });
    const grnLampMat = new THREE.MeshBasicMaterial({ color: 0x003311 });
    redLampMat.userData.dyn = yelLampMat.userData.dyn = grnLampMat.userData.dyn = true;
    const redBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), redLampMat);
    redBulb.position.set(-2.4, 5.6, -def.p1 * 0.5 - 7.8);
    const yelBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), yelLampMat);
    yelBulb.position.set(-2.4, 5.25, -def.p1 * 0.5 - 7.8);
    const grnBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), grnLampMat);
    grnBulb.position.set(-2.4, 4.9, -def.p1 * 0.5 - 7.8);
    g.add(sigPost, sigHead, redBulb, yelBulb, grnBulb);

    const vendor = new THREE.Group();
    const vBody = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.65, 8), new THREE.MeshLambertMaterial({ color: 0xdc2626 }));
    vBody.position.y = 0.85;
    const vCrate = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 0.45), new THREE.MeshLambertMaterial({ color: 0x92400e }));
    vCrate.position.set(0, 1.85, 0);
    vendor.add(vBody, vCrate);
    vendor.position.set(pf1X + 1.4, 1.05, 0);
    vendor.userData.noMerge = true;
    g.add(vendor);

    // Platform lighting: tube lights under canopy, lamp posts beyond it, glow sprites & light pools
    const glowPos = [];
    for (let z = -def.p1 * 0.47; z <= def.p1 * 0.47; z += 12) {
      if (Math.abs(z) < canopyLen * 0.5 - 1) {
        const tube = new THREE.Mesh(tubeGeo, lampHeadMat);
        tube.position.set(pf1X + 1.4, 4.22, z);
        g.add(tube);
        glowPos.push(pf1X + 1.4, 4.1, z);
      } else {
        const pole = new THREE.Mesh(lampPoleGeo, darkMat);
        pole.position.set(pf1X + 2.3, 1.05 + 2.6, z);
        const arm = new THREE.Mesh(lampArmGeo, darkMat);
        arm.position.set(pf1X + 2.0, 6.2, z);
        const head = new THREE.Mesh(lampHeadGeo, lampHeadMat);
        head.position.set(pf1X + 1.75, 6.12, z);
        g.add(pole, arm, head);
        glowPos.push(pf1X + 1.75, 6.0, z);
      }
    }
    for (let z = -def.p2 * 0.45; z <= def.p2 * 0.45; z += 20) {
      const pole = new THREE.Mesh(lampPoleGeo, darkMat);
      pole.position.set(pf2X + 0.7, 1.05 + 2.6, z);
      const head = new THREE.Mesh(lampHeadGeo, lampHeadMat);
      head.position.set(pf2X + 0.35, 6.12, z);
      g.add(pole, head);
      glowPos.push(pf2X + 0.35, 6.0, z);
    }
    {
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
      const glow = new THREE.Points(gg, lampGlowMat);
      glow.userData.noMerge = true;
      g.add(glow);
      const pool1 = makePoolPlane(pf1W, def.p1 * 0.96, 12);
      pool1.position.set(pf1X + 0.6, 1.075, 0);
      const pool2 = makePoolPlane(pf2W, def.p2 * 0.92, 20);
      pool2.position.set(pf2X, 1.075, 0);
      g.add(pool1, pool2);
    }
    // Platform edge coping + tactile strip for realism
    // (edge copings are built per platform edge above)

    // ---- platform amenities: benches (every tier) + stalls/clock (non-halt) ----
    for (let bi = 0; bi < 2; bi++) {
      const zb = def.p1 * (0.22 + bi * 0.56) - def.p1 * 0.5;
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.07, 0.42), redBeamMat);
      seat.position.y = 0.42;
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.38, 0.07), redBeamMat);
      back.position.set(0, 0.62, -0.18);
      for (let li = 0; li < 2; li++) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.4), darkMat);
        leg.position.set(li ? 0.72 : -0.72, 0.2, 0);
        bench.add(leg);
      }
      bench.add(seat, back);
      bench.position.set(pf1X + pf1W * 0.5 - 2.4, 1.05, zb);   // behind the yellow line, clear of doors
      bench.rotation.y = Math.PI; // face the track
      g.add(bench);
    }
    if (!def.halt) {
      // two stalls near the platform ends (stall body + striped awning + counter)
      const stallYaw = Math.PI; // face the platform
      for (let si = 0; si < 2; si++) {
        const zs = def.p1 * (0.32 + si * 0.36) - def.p1 * 0.5;
        const stall = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.75, 1.5), si % 2 ? redBeamMat : darkMat);
        body.position.y = 0.88;
        const awn = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.1, 1.9), si % 2 ? canopyRoofMat : whiteMat);
        awn.position.y = 1.86;
        const counter = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.5), whiteMat);
        counter.position.set(0, 1.08, 0.75);
        stall.add(body, awn, counter);
        // was pf1X + pf1W/2 + 1.6 = exactly on the track beside PF-1; now on the back half, facing the track
        stall.position.set(pf1X - pf1W * 0.5 + 1.15, 1.05, zs);
        stall.rotation.y = Math.PI / 2; void stallYaw;
        g.add(stall);
      }
      // analogue station clock hanging under the canopy near the centre
      if (!clockFaceTex) {
        clockFaceTex = makeTex(128, 128, (ctx, w, h) => {
          ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(64, 64, 58, 0, 6.3); ctx.fill();
          ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 5; ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('12', 64, 26); ctx.fillText('3', 108, 70); ctx.fillText('6', 64, 116); ctx.fillText('9', 20, 70);
          ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(64, 26); ctx.stroke();
          ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(92, 78); ctx.stroke();
        });
      }
      const clock = new THREE.Mesh(clockGeo, new THREE.MeshBasicMaterial({ map: clockFaceTex }));
      clock.position.set(pf1X + 1.4, 4.0, def.p1 * 0.12);
      clock.rotation.y = Math.PI / 2;
      g.add(clock);
    }

    if (U6ON) { try { const r6 = u6DressStation(def, g, YL, cat, canopyLen); U6_BANDS.set(def.id || def.en, r6.band); } catch (e) { console.warn('[u6] station dress failed', def.id, e); } }
    { try { cvBendStation(g, s, def.id); } catch (e) { console.warn('[u6] curve bend failed', def.id, e); } }
    scene.add(g);
    stationGroupReg.set(def.id, { g, pos: p.clone(), r: redLampMat, y: yelLampMat, grn: grnLampMat, v: vendor });
    stations.push({ ...def, idx, s, pos: p.clone(), group: g, redLampMat, yelLampMat, grnLampMat, vendor, arrTime: null, announcedApproach: false });
  });
  }
  buildStations();
  // Stable game-station-id -> live index (missions & zones reference NET ids)
  const STATION_INDEX_BY_ID = new Map();
  function rebuildStationIndex() {
    STATION_INDEX_BY_ID.clear();
    stations.forEach(st => { if (st.id) STATION_INDEX_BY_ID.set(st.id, st.idx); });
  }
  rebuildStationIndex();
  function stIdxOf(ref, fallback) {
    if (typeof ref === 'number') return ref;
    const i = STATION_INDEX_BY_ID.get(ref);
    return i !== undefined ? i : fallback;
  }

  // =========================================================================
  // 5. BIHAR–JHARKHAND ENVIRONMENT (PLATEAU MOUNTAINS, 2000+ FOREST, VILLAGES)
  // =========================================================================
  // Distant Chota Nagpur plateau ridges — a camera-following "horizon" layer with natural FBM silhouettes
  const horizonGroup = new THREE.Group();
  horizonGroup.userData.noMerge = true;
  scene.add(horizonGroup);
  const ridgeMats = [];
  function buildMountainRing(radius, minH, maxH, tintHex, seed) {
    const segs = 220;
    const positions = [], colors = [], indices = [];
    for (let i = 0; i <= segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const nx = Math.cos(ang), nz = Math.sin(ang);
      // FBM along the ring (periodic via circle sampling) with flat-topped plateau mesas
      let n = fbm2(nx * 3.2 + seed, nz * 3.2 - seed, 5);
      n = Math.min(n, 0.62 + (n - 0.62) * 0.25);
      const hgt = minH + Math.max(0, n - 0.3) * (maxH - minH) * 2.6;
      positions.push(nx * radius, -60, nz * radius, nx * radius, hgt, nz * radius);
      colors.push(0.78, 0.8, 0.82, 1, 1, 1);
      if (i < segs) { const q = i * 2; indices.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, color: 0xffffff });
    mat.userData.baseTint = new THREE.Color(tintHex);
    mat.userData.haze = radius > 3500 ? 0.62 : 0.42;
    ridgeMats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -5;
    horizonGroup.add(mesh);
  }
  buildMountainRing(4300, 60, 420, 0x6f8494, 3.1);
  buildMountainRing(3500, 20, 250, 0x55704f, 8.7);

  // Animated water material (Phong + scrolling ripple normal map + sky reflection)
  const waterNormal = (() => {
    const N = 256;
    const c = document.createElement('canvas'); c.width = c.height = N;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(N, N);
    const hgt = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N * Math.PI * 2, v = y / N * Math.PI * 2;
      hgt[y * N + x] = Math.sin(u * 3 + v * 2) * 0.5 + Math.sin(u * 7 - v * 5) * 0.25 + Math.sin(u * 13 + v * 11) * 0.12 + Math.cos(v * 9 + u) * 0.18;
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const l = hgt[y * N + ((x - 1 + N) % N)], r = hgt[y * N + ((x + 1) % N)];
      const d = hgt[((y - 1 + N) % N) * N + x], u2 = hgt[((y + 1) % N) * N + x];
      const nx = (l - r) * 1.2, ny = (d - u2) * 1.2, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (y * N + x) * 4;
      img.data[k] = (nx / len * 0.5 + 0.5) * 255;
      img.data[k + 1] = (ny / len * 0.5 + 0.5) * 255;
      img.data[k + 2] = (nz / len * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(10, 10);
    return t;
  })();
  waterMat.dispose();
  const waterMatHD = new THREE.MeshPhongMaterial({
    color: 0x2f6f86, specular: 0xbfd8e8, shininess: 90, normalMap: waterNormal,
    normalScale: new THREE.Vector2(0.35, 0.35), envMap: envRT.texture, reflectivity: 0.35,
    combine: THREE.MixOperation, transparent: true, opacity: 0.92
  });
  waterMatHD.userData.dyn = true;

  // River & ravine through-girder bridges — built into streamed world chunks
  function buildRiverBridge(sRiver, kind, into, disposables) {
    getPointRight(sRiver, _tmpP, _tmpT, _tmpR);
    const rg = new THREE.Group();
    rg.position.copy(_tmpP);
    rg.rotation.y = Math.atan2(_tmpT.x, _tmpT.z);
    if (kind !== 'ravine') {
      const sandMat = new THREE.MeshLambertMaterial({ color: 0xc8b48a });
      const bankGeo = new THREE.PlaneGeometry(520, 120);
      const bank = new THREE.Mesh(bankGeo, sandMat);
      bank.rotation.x = -Math.PI / 2;
      bank.position.set(0, 0.0, 0);
      bank.receiveShadow = true;
      rg.add(bank);
      disposables.push(bankGeo);
      const riverGeo = new THREE.PlaneGeometry(500, 70, 1, 1);
      const riverPlane = new THREE.Mesh(riverGeo, waterMatHD);
      riverPlane.rotation.x = -Math.PI / 2;
      riverPlane.position.set(0, 0.09, 0);
      riverPlane.receiveShadow = true;
      rg.add(riverPlane);
      disposables.push(riverGeo);
    }

    [-13.0, 8.0].forEach(gx => {
      const girderGeo = new THREE.BoxGeometry(0.45, 3.8, 76);
      const girder = new THREE.Mesh(girderGeo, redBeamMat);
      girder.position.set(gx, 2.0, 0);
      girder.castShadow = true;
      rg.add(girder);
      disposables.push(girderGeo);
    });
    // diagonal truss members
    for (let z = -36; z <= 30; z += 6) {
      [-13.0, 8.0].forEach(gx => {
        const diagGeo = new THREE.BoxGeometry(0.22, 4.6, 0.22);
        const diag = new THREE.Mesh(diagGeo, redBeamMat);
        diag.position.set(gx, 2.0, z + 3);
        diag.rotation.x = (z / 6) % 2 === 0 ? 0.65 : -0.65;
        rg.add(diag);
        disposables.push(diagGeo);
      });
    }
    for (let z = -30; z <= 30; z += 20) {
      const pierGeo = new THREE.BoxGeometry(24, 2.2, 3.2);
      const pier = new THREE.Mesh(pierGeo, concreteMat);
      pier.position.set(-2.6, -0.4, z);
      rg.add(pier);
      disposables.push(pierGeo);
    }
    into.add(rg);
  }

  // ---- Vegetation: lumpy broadleaf trees (mango/sal/neem), tall toddy palms & bushes ----
  // Instanced per 1 km chunk with per-instance colour variation & distance culling
  function lumpyGeo(radius, detail, amp, seed) {
    const g = new THREE.IcosahedronGeometry(radius, detail);
    const pa = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      const n = vnoise(v.x * 0.9 + seed, v.y * 0.9 + v.z * 0.7);
      v.multiplyScalar(1 + (n - 0.5) * amp);
      if (v.y < 0) v.y *= 0.55;
      pa.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  }
  function* mergeGeosUnits(list, due) {
    // list of {geo, m: Matrix4}; returns merged non-indexed BufferGeometry (position/normal/uv).
    // Write each transformed vertex straight into the final arrays: no per-part clone /
    // toNonIndexed geometry, attribute arrays, or dispose event is allocated. Operation order
    // matches r128 Vector3.applyMatrix4 + Matrix3.getNormalMatrix + applyNormalMatrix exactly.
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const geo = list[i].geo;
      total += geo.index ? geo.index.count : geo.attributes.position.count;
    }
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
    const nm = new THREE.Matrix3();
    let o = 0;
    for (let i = 0; i < list.length; i++) {
      const { geo, m } = list[i];
      const count = geo.index ? geo.index.count : geo.attributes.position.count;
      const pa = geo.attributes.position.array;
      const na = geo.attributes.normal && geo.attributes.normal.array;
      const ua = geo.attributes.uv && geo.attributes.uv.array;
      const ia = geo.index && geo.index.array;
      const e = m && m.elements;
      const ne = e && na ? nm.getNormalMatrix(m).elements : null;
      for (let j = 0; j < count; j++, o++) {
        const si0 = ia ? ia[j] : j, s3 = si0 * 3, d3 = o * 3;
        const x = pa[s3], y = pa[s3 + 1], z = pa[s3 + 2];
        if (e) {
          const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
          pos[d3] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
          pos[d3 + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
          pos[d3 + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
        } else { pos[d3] = x; pos[d3 + 1] = y; pos[d3 + 2] = z; }
        if (na) {
          const nx = na[s3], ny = na[s3 + 1], nz = na[s3 + 2];
          if (ne) {
            const a = ne[0] * nx + ne[3] * ny + ne[6] * nz;
            const b = ne[1] * nx + ne[4] * ny + ne[7] * nz;
            const c = ne[2] * nx + ne[5] * ny + ne[8] * nz;
            const q = 1 / (Math.sqrt(a * a + b * b + c * c) || 1);
            nor[d3] = a * q; nor[d3 + 1] = b * q; nor[d3 + 2] = c * q;
          } else { nor[d3] = nx; nor[d3 + 1] = ny; nor[d3 + 2] = nz; }
        }
        if (ua) { const s2 = si0 * 2, d2 = o * 2; uv[d2] = ua[s2]; uv[d2 + 1] = ua[s2 + 1]; }
      }
      if (due && (i & 7) === 7 && due()) yield 'cluster';
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return out;
  }
  function mergeGeos(list) {
    const it = mergeGeosUnits(list, null);
    let r; while (!(r = it.next()).done) { /* synchronous callers drain the same exact path */ }
    return r.value;
  }
  const _m4 = new THREE.Matrix4();
  // Broadleaf canopy: 3 merged lumps
  const canopyGeo = mergeGeos([
    { geo: lumpyGeo(2.5, 1, 0.45, 1.3), m: new THREE.Matrix4().makeTranslation(0, 0.2, 0) },
    { geo: lumpyGeo(1.8, 1, 0.5, 4.1), m: new THREE.Matrix4().makeTranslation(1.6, -0.4, 0.6) },
    { geo: lumpyGeo(1.7, 1, 0.5, 7.7), m: new THREE.Matrix4().makeTranslation(-1.3, -0.3, -0.9) }
  ]);
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.38, 4.2, 6);
  // Palm: slender curved trunk + drooping frond crown
  const palmTrunkGeo = (() => {
    const g = new THREE.CylinderGeometry(0.18, 0.3, 11, 6, 6);
    const pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i) + 5.5;
      pa.setX(i, pa.getX(i) + Math.pow(y / 11, 2) * 0.9);
      pa.setY(i, y);
    }
    g.computeVertexNormals();
    return g;
  })();
  const palmCrownGeo = (() => {
    const parts = [];
    for (let k = 0; k < 11; k++) {
      const leaf = new THREE.PlaneGeometry(0.9, 4.2, 1, 4);
      const pa = leaf.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const y = pa.getY(i) + 2.1;
        const w = Math.sin((y / 4.2) * Math.PI) * 1.0;
        pa.setX(i, pa.getX(i) * w);
        pa.setZ(i, -Math.pow(y / 4.2, 2) * 1.8);
        pa.setY(i, y);
      }
      const m = new THREE.Matrix4().makeRotationY((k / 11) * Math.PI * 2 + rand(-0.2, 0.2))
        .multiply(new THREE.Matrix4().makeRotationX(-1.05 + rand(-0.25, 0.2)));
      parts.push({ geo: leaf, m });
    }
    const g = mergeGeos(parts);
    g.computeVertexNormals();
    return g;
  })();
  const bushGeo = lumpyGeo(1.15, 1, 0.5, 2.2);

  const leafMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const palmLeafMat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const barkMat = new THREE.MeshLambertMaterial({ color: 0x5c4636 });
  const leafPalette = [0x2b5a22, 0x386a28, 0x22501f, 0x46702a, 0x557a2e, 0x2a5530, 0x627d32];
  // =========================================================================
  // 3c. SEGMENT-SEEDED STREAMING WORLD CHUNKS
  // Every stretch of track between two game stations is a "segment" with a
  // stable fictional key (<idA>~<idB>). All scenery, vegetation, fields,
  // industrial clusters, tunnels and bridges for a segment are generated from
  // mulberry32(hash(segment key)) — so the same game location looks identical
  // in every journey that passes through it. Chunks are built near the train
  // and disposed far away (bounded memory).
  // =========================================================================
  const worldChunks = new Map();   // segIdx -> chunk record
  const treeChunks = [];           // active instanced vegetation (for gfx preset)
  const BRIDGE_SITES = [];         // data-only bridge sites (meshes live in chunks)
  const chunkRoot = new THREE.Group();
  chunkRoot.userData.noMerge = true;
  scene.add(chunkRoot);
  let _activeSeg = -1;
  let _chunksBooted = false;

  function segKey(i) {
    const a = STDEF[i].id || ('st' + i), b = STDEF[i + 1].id || ('st' + (i + 1));
    return a < b ? a + '~' + b : b + '~' + a;
  }

  // ---- stable per-segment plan: tunnels & bridges ----
  const SEG_PLAN = [];
  function buildSegPlan() {
    SEG_PLAN.length = 0;
    tunnels.length = 0;
    BRIDGE_SITES.length = 0;
    let tunCount = 0, brgCount = 0;
    for (let i = 0; i < STDEF.length - 1; i++) {
      const rng = mulberry32(hashStr('plan:' + segKey(i)));
      const sA = STDEF[i].u * TRACK_LEN, sB = STDEF[i + 1].u * TRACK_LEN;
      const P = landscapeAt((sA + sB) / 2);
      const plan = { key: segKey(i), sA, sB, len: Math.max(300, sB - sA), tunnel: null, bridge: null };
      plan.rev = !((STDEF[i].id || ('st' + i)) < (STDEF[i + 1].id || ('st' + (i + 1))));   // UPDATE-02 canonical frame
      if (P.hills >= 0.5 && rng() < 0.5) {
        const _tf = 0.35 + rng() * 0.3, sT = plan.rev ? sB - plan.len * _tf : sA + plan.len * _tf;
        // STAGE 3: this only reserves the slot (bridges keep their old seeds);
        // buildReliefSites() sites the real mountain where it fits
        if (sT - sA > 340 && sB - sT > 340) plan._tunCand = sT;   // UPDATE-02: cap applied below in key order
      }
      // UPDATE-02 I07: no random bridges any more — bridges exist exactly where a river / stream
      // crosses the line (ENV.planWater, data: terrain-reference.json + profile stream density)
      void brgCount;
      SEG_PLAN.push(plan);
    }
    SEG_PLAN.filter(p => p._tunCand).sort((p, q) => (p.key < q.key ? -1 : 1)).forEach(p => { if (tunCount < 4) { p.tunSlot = p._tunCand; tunCount++; } });
    if (!SEG_PLAN.length) SEG_PLAN.push({ key: 'solo', sA: 200, sB: TRACK_LEN - 200, len: TRACK_LEN - 400, tunnel: null, bridge: null });
    if (ENV) ENV.planWater(SEG_PLAN).forEach(sb => BRIDGE_SITES.push(sb));
    buildReliefSites();
  }
  // STAGE 3: tunnel mountains (from the plan) + cuttings through smaller hills
  // in hilly country. Seeded per segment, never inside a yard (≥ 750 m from a
  // station), never over a level crossing, road overbridge or bridge.
  function buildReliefSites() {
    _RJF = _jflip();
    RELIEF.length = 0;
    const avoid = [];
    STDEF.forEach(d => avoid.push([d.u * TRACK_LEN, 750]));
    BRIDGE_SITES.forEach(b => avoid.push([b, ENV ? ENV.bridgeAvoid(b) : 260]));
    [0.16, 0.42, 0.68, 0.89].forEach(u => avoid.push([_ju(u) * TRACK_LEN, 320]));   // road overbridges
    if (typeof crossings !== 'undefined') crossings.forEach(c => avoid.push([c.s, 420]));
    const clear = (a, b) => avoid.every(([x, r]) => b < x - r || a > x + r) && RELIEF.every(R => b < R.sc - R.A - 120 || a > R.sc + R.A + 120);
    // The assembled route can pass close to ANOTHER part of itself (the
    // network is drawn compactly: e.g. s≈22 km runs ~50 m from Gaya Jn at
    // s≈95 km). A hill there would bury that other line, so a site needs
    // ≥ SELF_CLEAR m to any route point more than (A + 1.5 km) away along track.
    const SELF_CLEAR = 750, GC = 1000, grid = new Map(), PT = new THREE.Vector3(), TT = new THREE.Vector3(), RT = new THREE.Vector3();
    for (let t = 0; t <= TRACK_LEN; t += 25) {
      getPointRight(t, PT, TT, RT);
      const k = Math.floor(PT.x / GC) + '|' + Math.floor(PT.z / GC);
      (grid.get(k) || grid.set(k, []).get(k)).push([t, PT.x, PT.z]);
    }
    const selfClear = (a, b) => {
      const nS = Math.max(1, Math.ceil((b - a) / 30));
      for (let si = 0; si <= nS; si++) {
        const t = a + (b - a) * si / nS;
        getPointRight(t, PT, TT, RT);
        const gx = Math.floor(PT.x / GC), gz = Math.floor(PT.z / GC);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          const arr = grid.get((gx + dx) + '|' + (gz + dz)); if (!arr) continue;
          for (const q of arr) {
            if (q[0] > a - 1500 && q[0] < b + 1500) continue;
            if ((q[1] - PT.x) * (q[1] - PT.x) + (q[2] - PT.z) * (q[2] - PT.z) < SELF_CLEAR * SELF_CLEAR) return false;
          }
        }
      }
      return true;
    };
    let no = 0;
    tunnels.length = 0;
    SEG_PLAN.forEach(p => { p.tunnel = null; });
    // tunnel mountains: reserved slots first, then the hilliest bridge-free segments
    const cand = SEG_PLAN.filter(p => p.key !== 'solo' && !p.bigRiver).map(p => ({ p, h: landscapeAt((p.sA + p.sB) / 2).hills }))
      .filter(c => c.p.tunSlot || c.h >= 0.45)
      .sort((x, y) => (y.p.tunSlot ? 1 : 0) - (x.p.tunSlot ? 1 : 0) || y.h - x.h || (x.p.key < y.p.key ? -1 : 1));
    for (const c of cand) {
      if (RELIEF.length >= 4) break;
      const plan = c.p, r2 = mulberry32(hashStr('tun:' + plan.key));
      const Lb = 260 + Math.round(r2() * 220), A = Lb / 2 + 175;
      const H = 46 + Math.round(r2() * 26) * (0.7 + 0.3 * c.h), seed = r2() * 50;
      const lo = plan.sA + 750 + A, hi = plan.sB - 750 - A;
      if (hi <= lo) continue;
      for (let k = 0; k < 10; k++) {
        const sT = k === 0 && plan.tunSlot ? clamp(plan.tunSlot, lo, hi) : (plan.rev ? hi - r2() * (hi - lo) : lo + r2() * (hi - lo));
        if (!clear(sT - A, sT + A) || !selfClear(sT - A, sT + A)) continue;
        plan.tunnel = { s: sT, len: Lb, A, H, seed };
        RELIEF.push({ kind: 'tunnel', sc: sT, A, H, wide: 210, seed, s0: sT - Lb / 2, s1: sT + Lb / 2, no: 0 });
        tunnels.push({ sStart: sT - Lb / 2, sEnd: sT + Lb / 2 });
        break;
      }
    }
    RELIEF.sort((a, b) => a.sc - b.sc).forEach(R => { R.no = ++no; });
    SEG_PLAN.forEach((plan, i) => {
      if (plan.key === 'solo') return;
      const r = mulberry32(hashStr('cut:' + plan.key));
      const Pm = landscapeAt((plan.sA + plan.sB) / 2);
      if (Pm.hills < 0.26) return;
      const want = Pm.hills >= 0.5 ? 2 : 1;
      for (let k = 0, tries = 0; k < want && tries < 14; tries++) {
        const A = 170 + r() * 150;
        const _cf = 0.12 + r() * 0.76, sc = plan.rev ? plan.sB - plan.len * _cf : plan.sA + plan.len * _cf;
        const Ph = landscapeAt(sc).hills;
        const H = clamp((9 + r() * 14) * (0.55 + 0.7 * Ph), 7, 26);
        if (Ph < 0.22 || !clear(sc - A, sc + A) || !selfClear(sc - A, sc + A)) continue;
        RELIEF.push({ kind: 'cut', sc, A, H, wide: 150 + r() * 90, seed: r() * 50, s0: 0, s1: 0, no: 0 });
        k++;
      }
    });
    // STAGE 3 terrain-matched country: hills beside the line wherever the
    // landscape is hilly (none on the plains). Same yard / crossing / bridge /
    // self-proximity rules; they may overlap cuttings (heights take the max).
    const clearSide = (a, b) => avoid.every(([x, r]) => b < x - r || a > x + r) && selfClear(a, b);
    SEG_PLAN.forEach(plan => {
      if (plan.key === 'solo') return;
      const r = mulberry32(hashStr('side:' + plan.key));
      const n = Math.floor(plan.len / 650);
      let side = r() < 0.5 ? 1 : -1;
      for (let k = 0; k < n; k++) {
        const _sf = (k + 0.2 + r() * 0.6) / n, sc = plan.rev ? plan.sB - plan.len * _sf : plan.sA + plan.len * _sf;
        const Ph = landscapeAt(sc).hills;
        const A = 200 + r() * 220, wl = 90 + r() * 110;
        const lc = (plan.rev ? -side : side) * Math.min(430 - wl, RELIEF_W + 55 + r() * 130);   // UPDATE-02: from the player's line
        const H = (Ph >= 0.45 ? 26 + r() * 34 : 10 + r() * 16) * (0.6 + 0.6 * Ph);
        side = r() < 0.75 ? -side : side;
        if (Ph < 0.24 || !clearSide(sc - A, sc + A)) continue;
        RELIEF.push({ kind: 'side', sc, A, H, wide: 0, seed: r() * 50, s0: 0, s1: 0, no: 0, lc, wl });
      }
    });
    RELIEF.sort((a, b) => a.sc - b.sc);
  }
  // UPDATE-02 I07: the environment extension (data-driven profiles, rivers, ponds, bridges, landmarks)
  if (window.BR3D_U2 && window.BR3D_U2.createEnvironment) {
    try {
      let _rockGeo = null;
      ENV = window.BR3D_U2.createEnvironment({
        THREE, mulberry32, hashStr, fbm2, gp: getPointRight,
        trackLen: () => TRACK_LEN, stdef: () => STDEF, stations: () => stations, segPlans: () => SEG_PLAN,
        landscapeAt, routeTrueDist,
        routeDistFast: (x, z) => { const bi = routeGridNearest(x, z), q = routeSamples[bi]; const d0 = Math.hypot(q.x - x, q.z - z); return d0 > 1400 ? d0 : routeTrueDist(x, z).d; },
        corrFootAt: (sv, off, pad) => corrFootAt(sv, off, pad), inYardBand: (sv, off, pad) => inYardBand(sv, off, pad),
        reliefAt: (sv, l) => reliefAt(sv, l), reliefBlocks: (sv, off, pad) => reliefBlocks(sv, off, pad),
        laneOffsetsAt: (sv) => laneOffsetsAt(sv), nearTunnelOrBridge: (sv) => nearTunnelOrBridge(sv),
        hillHeightAt: (x, z) => hillHeightAt(x, z),
        crossingsS: () => crossings.map(c => c.s), robS: () => [0.16, 0.42, 0.68, 0.89].map(u => _ju(u) * TRACK_LEN),
        coarseCell: () => (Math.max(rbMaxX - rbMinX, rbMaxZ - rbMinZ) + 18000) / TERR_SEG,
        roadSide: (plan) => {   // mirrors addChunkRoad's deterministic choice (incl. the canonical flip)
          const rng = mulberry32(hashStr('road:' + plan.key));
          const P = landscapeAt((plan.sA + plan.sB) / 2);
          if (P.urban < 0.14 && rng() > 0.55) return 0;
          return (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
        },
        mergeGeos: (arr) => mergeGeos(arr), grassTex: () => grassTex,
        mats: () => ({ concrete: concreteMat, galv: galvMat, brick: brickMat2, glass: glassMat, walls: wallMats, awn: awnMats, crops: cropMats, mud: mudMat, hay: hayMat2, leaf: leafMat, bark: barkMat }),
        treeGeos: () => ({ trunk: trunkGeo, canopy: canopyGeo }),
        rockGeo: () => _rockGeo || (_rockGeo = lumpyGeo(1, 1, 0.55, 3.7)),
        addSmoke: (chunk, x, z, y, ry, rng) => addChunkSmoke(chunk, x, z, y, ry, rng),
        gfx: () => GFX_PRESETS[save.gfx], registerTrees: (im) => treeChunks.push(im),
        registerCullEntry: (obj, c, r) => { const e = { obj, c: c.clone(), r2: r * r }; distCull.push(e); return e; }
      });
    } catch (e) { console.error('[u2] environment init failed — legacy world only', e); ENV = null; }
  }
  // does a relief site block (s, off)? side hills only block their own side
  function reliefBlocks(s, off, pad) {
    for (let i = 0; i < RELIEF.length; i++) {
      const R = RELIEF[i];
      if (Math.abs(s - R.sc) >= R.A + pad) continue;
      if (R.kind !== 'side') return true;
      if (Math.sign(off - RELIEF_C) === Math.sign(R.lc - RELIEF_C) && Math.abs(off - R.lc) < R.wl + pad) return true;
    }
    return false;
  }
  buildSegPlan();

  function nearStationS(s, padMul) {
    for (const st of stations) if (Math.abs(s - st.s) < st.p1 * padMul) return true;
    return false;
  }
  function nearTunnelOrBridge(s) {
    for (const t of tunnels) if (s > t.sStart - 110 && s < t.sEnd + 110) return true;
    for (const b of BRIDGE_SITES) if (Math.abs(s - b) < (ENV ? ENV.bridgeHalf(b) + 40 : 120)) return true;
    return false;
  }

  // ---- shared unit geometries & merge helpers ----
  const UB = new THREE.BoxGeometry(1, 1, 1);
  const UC8 = new THREE.CylinderGeometry(1, 1, 1, 8);
  const UC10 = new THREE.CylinderGeometry(1, 1, 1, 10);
  const UCONE4 = new THREE.ConeGeometry(1, 1, 4);
  const UCONE8 = new THREE.ConeGeometry(1, 1, 8);
  const UPXZ = new THREE.PlaneGeometry(1, 1); UPXZ.rotateX(-Math.PI / 2);
  const UCIRC = new THREE.CircleGeometry(1, 20); UCIRC.rotateX(-Math.PI / 2);
  const URING = new THREE.RingGeometry(0.86, 1, 20); URING.rotateX(-Math.PI / 2);
  const UARCH = new THREE.CylinderGeometry(10.5, 10.5, 12.6, 14, 1, true, 0, Math.PI);
  const UHILL = new THREE.DodecahedronGeometry(18, 1);

  const _cw = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _ce = new THREE.Euler(), _cv = new THREE.Vector3(), _cs = new THREE.Vector3();
  function put(lists, geo, mat, x, y, z, sx, sy, sz, ry = 0, rx = 0) {
    if (!lists.has(mat)) lists.set(mat, []);
    _ce.set(rx, ry, 0); _cq.setFromEuler(_ce);
    _cw.compose(_cv.set(x, y, z), _cq, _cs.set(sx, sy, sz));
    lists.get(mat).push({ geo, m: _cw.clone() });
  }
  function addMergedBucket(mat, group, disposables, g) {
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.userData.noMerge = true;
    group.add(mesh);
    disposables.push(g);
  }
  function mergeBuckets(lists, group, disposables) {
    lists.forEach((arr, mat) => {
      if (arr.length) addMergedBucket(mat, group, disposables, mergeGeos(arr));
    });
    lists.clear();
  }
  function* mergeBucketsUnits(lists, group, disposables, due) {
    for (const [mat, arr] of lists) {
      if (!arr.length) continue;
      const g = yield* mergeGeosUnits(arr, due);
      addMergedBucket(mat, group, disposables, g);
      if (due && due()) yield 'cluster';
    }
    lists.clear();
  }
  function rotXZ(cx, cz, lx, lz, c, s2) { return [cx + lx * c + lz * s2, cz - lx * s2 + lz * c]; }

  // ---- materials & crop textures for chunk content ----
  const wallMats = [0xf2e8cf, 0xe7d5c0, 0xd9e2e8, 0xefe0cb, 0xf5d9b8].map(c => new THREE.MeshLambertMaterial({ color: c }));
  const glassMat = new THREE.MeshLambertMaterial({ color: 0x27435c });
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x6b4423 });
  const mudMat = new THREE.MeshLambertMaterial({ color: 0x8a6f4d });
  const galvMat = new THREE.MeshLambertMaterial({ color: 0x9aa7b0 });
  const siloMat = new THREE.MeshLambertMaterial({ color: 0xe5e7eb });
  const brickMat2 = new THREE.MeshLambertMaterial({ color: 0x9a3412 });
  const hayMat2 = new THREE.MeshLambertMaterial({ color: 0xd97706 });
  const solarMat2 = new THREE.MeshLambertMaterial({ color: 0x1e3a8a });
  const awnMats = [0xdc2626, 0x16a34a, 0x2563eb, 0xf59e0b].map(c => new THREE.MeshLambertMaterial({ color: c }));
  function cropTex(base, stroke, speck) {
    const t = makeTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 260; i++) {
        ctx.strokeStyle = stroke; ctx.lineWidth = 1 + Math.random() * 1.6;
        const x = Math.random() * w;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + rand(-3, 3), h); ctx.stroke();
      }
      for (let i = 0; i < 70; i++) { ctx.fillStyle = speck; ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    }, 1, 1);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 8); t.anisotropy = 4;
    return t;
  }
  const cropMats = [
    cropTex('#c9a84c', 'rgba(150,110,40,0.55)', 'rgba(240,215,140,0.7)'),  // wheat
    cropTex('#dfc538', 'rgba(180,150,30,0.5)', 'rgba(255,240,170,0.6)'),   // mustard
    cropTex('#79a03e', 'rgba(60,110,45,0.55)', 'rgba(160,200,110,0.5)'),   // rice
    cropTex('#4f7a2e', 'rgba(35,80,30,0.6)', 'rgba(120,170,80,0.45)')      // sugarcane
  ].map(t => new THREE.MeshLambertMaterial({ map: t }));

  // ---- procedural Indian buildings (windows / doors / balconies / rooftops) ----
  function cityBuilding(lists, cx, cz, y0, ry, rng, tall) {
    const c = Math.cos(ry), s2 = Math.sin(ry);
    const R = (lx, lz) => rotXZ(cx, cz, lx, lz, c, s2);
    const w = 6.5 + rng() * 6, d = 6 + rng() * 5;
    const nF = 2 + Math.floor(rng() * (tall ? 6 : 3));
    const h = nF * 3.05;
    const wallMat = wallMats[Math.floor(rng() * wallMats.length)];
    let p = R(0, 0);
    put(lists, UB, wallMat, p[0], y0 + h / 2, p[1], w, h, d, ry);
    put(lists, UB, concreteMat, p[0], y0 + h + 0.3, p[1], w + 0.4, 0.6, d + 0.4, ry); // parapet
    const nx = Math.max(2, Math.round(w / 2.3));
    for (let f = 0; f < nF; f++) {
      const wy = y0 + 1.75 + f * 3.05;
      for (let i = 0; i < nx; i++) {
        const lx = -w / 2 + 1.1 + i * ((w - 2.2) / Math.max(1, nx - 1));
        p = R(lx, d / 2 + 0.06); put(lists, UB, glassMat, p[0], wy, p[1], 0.62, 0.85, 0.12, ry);
        if (rng() < 0.7) { p = R(lx, -d / 2 - 0.06); put(lists, UB, glassMat, p[0], wy, p[1], 0.62, 0.85, 0.12, ry); }
      }
      if (f > 0 && rng() < 0.45) { // balcony: slab + railing
        p = R(0, d / 2 + 0.55);
        put(lists, UB, concreteMat, p[0], wy - 0.45, p[1], w * 0.42, 0.14, 1.0, ry);
        p = R(0, d / 2 + 1.02);
        put(lists, UB, concreteMat, p[0], wy - 0.18, p[1], w * 0.42, 0.55, 0.09, ry);
      }
    }
    p = R(0, d / 2 + 0.09);
    put(lists, UB, doorMat, p[0], y0 + 1.0, p[1], 1.0, 2.0, 0.16, ry);
    p = R(0, d / 2 + 0.3);
    put(lists, UB, concreteMat, p[0], y0 + 0.09, p[1], 1.6, 0.18, 0.7, ry);
    if (rng() < 0.4) {
      const am = awnMats[Math.floor(rng() * awnMats.length)];
      p = R(0, d / 2 + 0.55);
      put(lists, UB, am, p[0], y0 + 2.4, p[1], w * 0.85, 0.14, 0.9, ry);
    }
    if (rng() < 0.5) { p = R(w * 0.22, -d * 0.2); put(lists, UC10, concreteMat, p[0], y0 + h + 0.85, p[1], 0.75, 1.1, 0.75); }
    if (rng() < 0.55) { p = R(-w * 0.25, d * 0.15); put(lists, UB, wallMat, p[0], y0 + h + 0.9, p[1], 2.2, 1.8, 2.6, ry); }
    if (rng() < 0.3) { p = R(w * 0.3, d * 0.28); put(lists, UC8, concreteMat, p[0], y0 + h + 1.3, p[1], 0.045, 2.6, 0.045); }
  }

  function villageHut(lists, x, y0, z, rng) {
    put(lists, UB, buildingCreamMat, x, y0 + 1.5, z, 4.5, 3.0, 4.0, rng() * 0.6 - 0.3);
    put(lists, UCONE4, canopyRoofMat, x, y0 + 3.85, z, 3.7, 1.9, 3.7, Math.PI / 4);
  }

  // ---- industrial clusters: warehouses / workshops / factories / townships ----
  const pondMat = new THREE.MeshLambertMaterial({ color: 0x3f6f92 });
  function industrialCluster(lists, cx, cz, y0, ry, rng) {
    const c = Math.cos(ry), s2 = Math.sin(ry);
    const R = (lx, lz) => rotXZ(cx, cz, lx, lz, c, s2);
    const kind = rng() < 0.42 ? 'warehouse' : rng() < 0.62 ? 'factory' : rng() < 0.55 ? 'workshop' : 'township';
    let p;
    if (kind === 'warehouse') {
      p = R(0, 0);
      put(lists, UB, galvMat, p[0], y0 + 4.2, p[1], 22, 8.4, 13, ry);
      p = R(0, 3.05); put(lists, UB, concreteMat, p[0], y0 + 9.15, p[1], 22.6, 0.26, 7.8, ry, 0.42);
      p = R(0, -3.05); put(lists, UB, concreteMat, p[0], y0 + 9.15, p[1], 22.6, 0.26, 7.8, ry, -0.42);
      p = R(0, 6.7); put(lists, UB, glassMat, p[0], y0 + 6.3, p[1], 18, 1.0, 0.12, ry);
      p = R(-6, 6.78); put(lists, UB, doorMat, p[0], y0 + 1.7, p[1], 3.4, 3.4, 0.18, ry);
      p = R(6, 6.78); put(lists, UB, doorMat, p[0], y0 + 1.7, p[1], 3.4, 3.4, 0.18, ry);
    } else if (kind === 'factory') {
      p = R(0, 0);
      put(lists, UB, galvMat, p[0], y0 + 5.0, p[1], 26, 10, 15, ry);
      p = R(0, 0); put(lists, UB, concreteMat, p[0], y0 + 10.6, p[1], 26.5, 0.5, 15.5, ry);
      p = R(-8, 9.5); put(lists, UB, glassMat, p[0], y0 + 7.4, p[1], 16, 1.1, 0.12, ry);
      p = R(-10, 11.5); put(lists, UC8, brickMat2, p[0], y0 + 13, p[1], 1.6, 26, 1.6);
      p = R(-14, 11.0); put(lists, UC8, brickMat2, p[0], y0 + 11, p[1], 1.2, 22, 1.2);
      p = R(10, 10.5); put(lists, UC10, siloMat, p[0], y0 + 5.5, p[1], 2.6, 11, 2.6);
      p = R(14, 10.5); put(lists, UC10, siloMat, p[0], y0 + 5.5, p[1], 2.6, 11, 2.6);
      p = R(12, 8.2); put(lists, UB, concreteMat, p[0], y0 + 8.6, p[1], 6.5, 0.35, 4.6, ry);
      p = R(0, 8.6); put(lists, UB, doorMat, p[0], y0 + 2.0, p[1], 5.0, 4.0, 0.2, ry);
    } else if (kind === 'workshop') {
      p = R(0, 0);
      put(lists, UB, galvMat, p[0], y0 + 2.75, p[1], 14, 5.5, 10, ry);
      p = R(0, 0); put(lists, UB, concreteMat, p[0], y0 + 5.9, p[1], 14.4, 0.4, 10.4, ry);
      p = R(0, 5.3); put(lists, UB, doorMat, p[0], y0 + 1.6, p[1], 3.6, 3.2, 0.18, ry);
      p = R(-5, 6.0); put(lists, UB, glassMat, p[0], y0 + 3.6, p[1], 6, 0.9, 0.12, ry);
      p = R(6, -4); put(lists, UC8, brickMat2, p[0], y0 + 6.5, p[1], 0.9, 13, 0.9);
      if (rng() < 0.5) { p = R(-7.5, -3); put(lists, UB, steelMat, p[0], y0 + 1.1, p[1], 3.2, 0.35, 2.0, ry); } // parts stack
    } else {
      // industrial township: tidy rows of identical quarters + water tower + boundary wall
      for (let rI = 0; rI < 2; rI++) {
        for (let qI = 0; qI < 3; qI++) {
          p = R(-11 + qI * 11, rI * 12 - 6);
          put(lists, UB, buildingCreamMat, p[0], y0 + 1.6, p[1], 9, 3.2, 6.5, ry);
          put(lists, UB, concreteMat, p[0], y0 + 3.35, p[1], 9.3, 0.3, 6.8, ry);
          const pq = R(-11 + qI * 11, rI * 12 - 2.6);
          put(lists, UB, doorMat, pq[0], y0 + 0.95, pq[1], 0.9, 1.9, 0.14, ry);
          for (let wi = 0; wi < 2; wi++) {
            const wp = R(-13.4 + qI * 11 + wi * 2.2, rI * 12 - 2.62);
            put(lists, UB, glassMat, wp[0], y0 + 1.8, wp[1], 0.8, 0.8, 0.12, ry);
          }
        }
      }
      p = R(14, 0);
      put(lists, UC8, concreteMat, p[0], y0 + 4.5, p[1], 0.22, 9, 0.22);
      put(lists, UC10, irBlueMat, p[0], y0 + 10.2, p[1], 2.4, 2.6, 2.4);
      p = R(14, 6); put(lists, UB, concreteMat, p[0], y0 + 0.1, p[1], 30, 0.2, 0.25, ry);
      p = R(14, -6.2); put(lists, UB, concreteMat, p[0], y0 + 0.1, p[1], 30, 0.2, 0.25, ry);
    }
    // dead siding: parked locomotive + coach silhouettes (static, merged — cheap)
    if (kind === 'township' || rng() < 0.30) {
      const sideX = rng() < 0.5 ? -25 : 25;
      p = R(sideX, 14); put(lists, UB, irBlueMat, p[0], y0 + 1.55, p[1], 2.9, 3.1, 16, ry);
      p = R(sideX, 14); put(lists, UB, concreteMat, p[0], y0 + 3.25, p[1], 2.7, 0.3, 15.4, ry);
      p = R(sideX, 14); put(lists, UB, glassMat, p[0], y0 + 2.6, p[1], 2.95, 0.75, 3.0, ry);
      for (let ci = 0; ci < 2; ci++) {
        p = R(sideX, 2 - ci * 24); put(lists, UB, irBlueMat, p[0], y0 + 1.45, p[1], 2.9, 2.9, 22, ry);
        p = R(sideX, 2 - ci * 24); put(lists, UB, concreteMat, p[0], y0 + 3.0, p[1], 2.6, 0.3, 21.4, ry);
      }
      p = R(sideX, -24); put(lists, UB, redBeamMat, p[0], y0 + 0.9, p[1], 3.0, 0.5, 0.7, ry); // buffer stop
    }
    // staff cooling pond / water storage (colour-only water body)
    if (rng() < 0.5) {
      p = R(rng() < 0.5 ? -20 : 20, -16);
      put(lists, UC10, pondMat, p[0], y0 + 0.15, p[1], 18, 0.5, 14);
    }
  }

  // ---- agricultural clusters: crops, bunds, ponds, settlements, kilns, solar ----
  function* agriCluster(chunk, cx, cz, y0, ry, rng) {
    const c = Math.cos(ry), s2 = Math.sin(ry);
    const R = (lx, lz) => rotXZ(cx, cz, lx, lz, c, s2);
    const lists = new Map();
    const nP = 2 + Math.floor(rng() * 3);
    for (let pi = 0; pi < nP; pi++) {
      const fw = 16 + rng() * 16, fd = 11 + rng() * 10;
      const lx = (pi % 2 === 0 ? -1 : 1) * (10 + rng() * 8), lz = (pi < 2 ? -1 : 1) * (8 + rng() * 7);
      const [fx, fz] = R(lx, lz);
      const crop = cropMats[Math.floor(rng() * cropMats.length)];
      const field = new THREE.Mesh(UPXZ, crop);
      field.scale.set(fw, 1, fd);
      field.rotation.y = ry;
      field.position.set(fx, hillHeightAt(fx, fz) + 0.05, fz);
      field.receiveShadow = true;
      field.userData.noMerge = true;
      chunk.group.add(field);
      // mud bunds around the plot
      const b1 = R(lx, lz + fd / 2), b2 = R(lx, lz - fd / 2), b3 = R(lx - fw / 2, lz), b4 = R(lx + fw / 2, lz);
      put(lists, UB, mudMat, b1[0], hillHeightAt(b1[0], b1[1]) + 0.3, b1[1], fw + 1, 0.55, 0.8, ry);
      put(lists, UB, mudMat, b2[0], hillHeightAt(b2[0], b2[1]) + 0.3, b2[1], fw + 1, 0.55, 0.8, ry);
      put(lists, UB, mudMat, b3[0], hillHeightAt(b3[0], b3[1]) + 0.3, b3[1], 0.8, 0.55, fd + 1, ry);
      put(lists, UB, mudMat, b4[0], hillHeightAt(b4[0], b4[1]) + 0.3, b4[1], 0.8, 0.55, fd + 1, ry);
      if (unitDue()) yield 'cluster';
    }
    if (rng() < 0.32) { // (UPDATE-02: legacy flat pond disc removed — carved ponds come from ENV)
      R((rng() - 0.5) * 34, (rng() - 0.5) * 26);
      void (8 + rng() * 7);
    }
    if (rng() < 0.42) { // rural settlement
      const nH = 4 + Math.floor(rng() * 4);
      for (let hI = 0; hI < nH; hI++) {
        const [hx, hz] = R(-14 + rng() * 28, -12 + rng() * 24);
        villageHut(lists, hx, hillHeightAt(hx, hz), hz, rng);
        if (unitDue()) yield 'cluster';
      }
      const [tx, tz] = R(0, 0);
      put(lists, UC8, concreteMat, tx, y0 + 0.6, tz, 0.28, 1.2, 0.28);
      put(lists, UC10, concreteMat, tx, y0 + 0.15, tz, 1.6, 0.3, 1.6);
      for (let k = 0; k < 3; k++) {
        const [kx, kz] = R(-10 + rng() * 20, 10 + rng() * 8);
        put(lists, UCONE4, hayMat2, kx, y0 + 1.5, kz, 1.7, 3.0, 1.7);
      }
    }
    const rr = rng();
    if (rr < 0.12) { // brick kiln
      const [kx, kz] = R(16, -12);
      put(lists, UC10, brickMat2, kx, y0 + 1.75, kz, 9, 3.5, 9);
      put(lists, UC8, brickMat2, kx, y0 + 11, kz, 1.1, 22, 1.1);
    } else if (rr < 0.24) { // solar pumps
      for (let sp = 0; sp < 4; sp++) {
        const [sx2, sz2] = R(12 + sp * 4.5, 10);
        put(lists, UB, solarMat2, sx2, y0 + 1.5, sz2, 5.5, 0.16, 3.2, 0, 0.35);
      }
    }
    yield* mergeBucketsUnits(lists, chunk.group, chunk.disposables, unitDue);
  }

  // ---- factory smoke (2 drifting sprites per industrial cluster, cheap) ----
  let smokeTexShared = null;
  function getSmokeTex() {
    if (!smokeTexShared) {
      smokeTexShared = makeTex(64, 64, (ctx, w, h) => {
        const gr = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
        gr.addColorStop(0, 'rgba(200,200,205,0.75)');
        gr.addColorStop(0.55, 'rgba(190,190,196,0.32)');
        gr.addColorStop(1, 'rgba(190,190,196,0)');
        ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
      });
    }
    return smokeTexShared;
  }
  const smokePuffs = [];
  const MAX_SMOKE = 80;
  function addChunkSmoke(chunk, cx, cz, y0, ry, rngUnused) {
    void rngUnused;
    const rng = mulberry32(hashStr('smoke:' + Math.round(cx) + ':' + Math.round(cz)));   // UPDATE-02 determinism
    if (smokePuffs.length >= MAX_SMOKE) return; // per-sprite draw calls: hard cap
    if (save.gfx === 0 && rng() < 0.5) return; // Ultra Low: skip most
    if (!chunk.smoke) chunk.smoke = [];
    const n = 2;
    for (let k = 0; k < n; k++) {
      const lx = -10 + rng() * 8, lz = 9 + rng() * 5;
      const c = Math.cos(ry), s2 = Math.sin(ry);
      const wx = cx + lx * c - lz * s2, wz = cz + lx * s2 + lz * c;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getSmokeTex(), transparent: true, opacity: 0.5, depthWrite: false, fog: true
      }));
      spr.position.set(wx, y0 + 15 + rng() * 3, wz);
      spr.scale.set(7, 7, 1);
      chunk.group.add(spr);
      const puff = { spr, phase: rng() * 6.28, baseY: spr.position.y, spd: 0.25 + rng() * 0.2 };
      chunk.smoke.push(puff);
      smokePuffs.push(puff);
    }
  }

  // ---- tunnel mesh (into chunk) ----
  // STAGE 3: real tunnels. The mountain itself is the fine terrain (whole over
  // the bore, cut back to a portal cutting at each end). Here: a masonry
  // headwall with a horseshoe opening and a projecting arch ring at each
  // portal, a lined double-line bore following the curved track exactly, wall
  // lamps every 30 m, and a number plate. A warm light travels with the train
  // inside so the train stays visible in the dark bore.
  const _stoneTex = makeTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#7d756a'; ctx.fillRect(0, 0, w, h);
    const rowH = 32;
    for (let y = 0, r = 0; y < h; y += rowH, r++) {
      let x = (r % 2) * -40;
      while (x < w) {
        const bw = 60 + Math.floor(Math.random() * 50);
        const sh = 105 + Math.floor(Math.random() * 45);
        ctx.fillStyle = `rgb(${sh},${sh - 7},${sh - 18})`;
        ctx.fillRect(x + 2, y + 2, bw - 4, rowH - 4);
        for (let k = 0; k < 18; k++) { ctx.fillStyle = `rgba(40,35,30,${Math.random() * 0.18})`; ctx.fillRect(x + Math.random() * bw, y + Math.random() * rowH, 3, 2); }
        x += bw;
      }
    }
  });
  _stoneTex.wrapS = _stoneTex.wrapT = THREE.RepeatWrapping;
  _stoneTex.repeat.set(0.16, 0.16);
  const _boreTex = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6e6a62'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { const v = 80 + Math.random() * 50; ctx.fillStyle = `rgba(${v},${v - 3},${v - 8},0.45)`; ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    ctx.fillStyle = 'rgba(30,28,25,0.55)'; ctx.fillRect(0, 0, w, 4);            // lining ring joint
    ctx.fillStyle = 'rgba(40,52,38,0.25)'; ctx.fillRect(0, h * 0.82, w, h * 0.18); // damp streaks near the floor
  });
  _boreTex.wrapS = _boreTex.wrapT = THREE.RepeatWrapping;
  const _portalMat = new THREE.MeshLambertMaterial({ map: _stoneTex, color: 0xcfc6b6 });
  const _ringMat = new THREE.MeshLambertMaterial({ map: _stoneTex, color: 0x9c8f7c });
  const _boreMat = new THREE.MeshLambertMaterial({ map: _boreTex, color: 0x9a948a, side: THREE.DoubleSide });
  const _tunLampMat = new THREE.MeshBasicMaterial({ color: 0xffd283 });
  const _tunLampGeo = new THREE.BoxGeometry(0.28, 0.24, 0.9);
  const _tunLight = new THREE.PointLight(0xffd9a6, 0, 52, 1.1);
  scene.add(_tunLight);
  function horseshoePts(hw, wall, arch, yb, seg) {
    const pts = [[-hw, yb], [-hw, wall]];
    for (let i = 1; i < seg; i++) { const th = Math.PI - (i / seg) * Math.PI; pts.push([hw * Math.cos(th), wall + arch * Math.sin(th)]); }
    pts.push([hw, wall], [hw, yb]);
    return pts;
  }
  const _tbM = new THREE.Matrix4(), _tbX = new THREE.Vector3(), _tbUp = new THREE.Vector3(0, 1, 0);
  function placeOnTrack(obj, s, along) {
    const p = new THREE.Vector3(), t = new THREE.Vector3(), r = new THREE.Vector3();
    getPointRight(s, p, t, r);
    _tbX.copy(r).negate();                        // (−R, UP, T) is right-handed
    _tbM.makeBasis(_tbX, _tbUp, t);
    obj.quaternion.setFromRotationMatrix(_tbM);
    obj.position.set(p.x + r.x * RELIEF_C + t.x * along, 0, p.z + r.z * RELIEF_C + t.z * along);
  }
  function tunnelPlateTex(no, len) {
    return makeTex(256, 64, (ctx, w, h) => {
      ctx.fillStyle = '#f4f1e8'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1f2937'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.fillStyle = '#111827'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('TUNNEL No. ' + no, w / 2, 30);
      ctx.font = 'bold 17px sans-serif'; ctx.fillText(Math.round(len) + ' m', w / 2, 53);
    });
  }
  function* buildChunkTunnelUnits(chunk, tun, due) {
    const R = RELIEF.find(q => q.kind === 'tunnel' && Math.abs(q.sc - tun.s) < 1);
    if (!R) return;
    const disp = chunk.disposables;
    // ---- lined bore (tube following the curved track) ----
    const prof = horseshoePts(BORE_HW, BORE_WALL, BORE_ARCH, -0.4, 14);
    const plen = [0]; for (let i = 1; i < prof.length; i++) plen.push(plen[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    const sv = trackSList(R.s0 - 0.4, R.s1 + 0.4, 0.04, 6, 1);
    const pos = [], uv = [], idx = [];
    const p = new THREE.Vector3(), t = new THREE.Vector3(), r = new THREE.Vector3();
    const np = prof.length;
    for (let i = 0; i < sv.length; i++) {
      const sv1 = sv[i];
      getPointRight(sv1, p, t, r);
      for (let k = 0; k < np; k++) {
        const l = RELIEF_C + prof[k][0];
        pos.push(p.x + r.x * l, prof[k][1], p.z + r.z * l);
        uv.push(plen[k] / 3.2, sv1 / 2.4);
      }
      if (i > 0) for (let k = 0; k < np - 1; k++) { const a = (i - 1) * np + k, b = a + np; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      if (due && due()) yield 'tunnel-bore';
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    bg.setIndex(idx); bg.computeVertexNormals();
    const bore = new THREE.Mesh(bg, _boreMat);
    bore.name = 'tunnelBore'; bore.receiveShadow = false; bore.userData.noMerge = true;
    chunk.group.add(bore); disp.push(bg);
    yield 'tunnel-bore';
    // ---- wall lamps every 30 m, alternating sides ----
    const nL = Math.max(1, Math.floor((R.s1 - R.s0 - 10) / 15));
    const lamps = new THREE.InstancedMesh(_tunLampGeo, _tunLampMat, nL);
    for (let i = 0; i < nL; i++) {
      const sl = R.s0 + 8 + i * 15, side = i % 2 ? 1 : -1;
      getPointRight(sl, p, t, r);
      const l = RELIEF_C + side * (BORE_HW - 0.16);
      dummy.position.set(p.x + r.x * l, 3.7, p.z + r.z * l);
      dummy.rotation.set(0, Math.atan2(t.x, t.z), 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      lamps.setMatrixAt(i, dummy.matrix);
    }
    lamps.instanceMatrix.needsUpdate = true; lamps.name = 'tunnelLamps';
    chunk.group.add(lamps);
    // ---- portals: masonry headwall + arch ring + coping + plate ----
    yield 'tunnel-lamps';
    const plateTex = tunnelPlateTex(R.no, R.s1 - R.s0);
    const plateMat = new THREE.MeshBasicMaterial({ map: plateTex });
    disp.push(plateTex); disp.push(plateMat);
    yield 'tunnel-plate';
    for (const [sp, dir] of [[R.s0, -1], [R.s1, 1]]) {
      const Hp = reliefRidge(R, sp, RELIEF_C);
      const Wt = RELIEF_W + Hp / RELIEF_SLOPE + 3.5, Ht = Hp + 0.8;
      const hole = horseshoePts(BORE_HW, BORE_WALL, BORE_ARCH, -0.8, 16);
      const sh = new THREE.Shape();
      sh.moveTo(-Wt, -0.8);
      hole.forEach(q => sh.lineTo(q[0], q[1]));
      sh.lineTo(Wt, -0.8); sh.lineTo(Wt, Ht); sh.lineTo(-Wt, Ht); sh.closePath();
      const wg = new THREE.ExtrudeGeometry(sh, { depth: 2.4, bevelEnabled: false });
      const wall = new THREE.Mesh(wg, _portalMat);
      // entry: face at s0−1.8 → back at s0+0.6; exit: s1−0.6 → face at s1+1.8
      placeOnTrack(wall, sp, dir < 0 ? -1.8 : -0.6);
      wall.name = 'tunnelPortal'; wall.userData.noMerge = true;
      chunk.group.add(wall); disp.push(wg);
      yield 'tunnel-portal';
      // projecting voussoir ring around the opening
      const outer = horseshoePts(BORE_HW + 1.0, BORE_WALL, BORE_ARCH + 1.0, -0.8, 16);
      const inner = horseshoePts(BORE_HW, BORE_WALL, BORE_ARCH, -0.8, 16).reverse();
      const rs = new THREE.Shape();
      rs.moveTo(outer[0][0], outer[0][1]);
      outer.slice(1).forEach(q => rs.lineTo(q[0], q[1]));
      inner.forEach(q => rs.lineTo(q[0], q[1]));
      rs.closePath();
      const rg = new THREE.ExtrudeGeometry(rs, { depth: 0.55, bevelEnabled: false });
      const ring = new THREE.Mesh(rg, _ringMat);
      placeOnTrack(ring, sp, dir < 0 ? -2.25 : 1.7);
      chunk.group.add(ring); disp.push(rg);
      yield 'tunnel-ring';
      // coping along the top of the headwall
      const cg = new THREE.BoxGeometry(Wt * 2 + 1.2, 0.7, 3.2);
      const cop = new THREE.Mesh(cg, _ringMat);
      placeOnTrack(cop, sp, dir < 0 ? -0.6 : 0.6);
      cop.position.y = Ht + 0.35;
      chunk.group.add(cop); disp.push(cg);
      // number plate above the crown
      const pg = new THREE.PlaneGeometry(3.6, 0.9);
      const plate = new THREE.Mesh(pg, plateMat);
      placeOnTrack(plate, sp, dir < 0 ? -1.86 : 1.86);
      if (dir < 0) plate.rotateY(Math.PI);
      plate.position.y = BORE_WALL + BORE_ARCH + 2.0;
      chunk.group.add(plate); disp.push(pg);
      yield 'tunnel-portal';
    }
  }

  // ---- chunk builder ----
  // UPDATE-03 I16: one chunk = a generator of small units (≈1 ms, see unitDue). Statements and their order are those
  // of the v4.5 buildWorldChunk + fine-terrain/road/crowd wrapper, so every RNG stream is consumed identically and
  // the finished chunk is the same. J = scheduler job context (null = synchronous drain without workers).
  function* buildWorldChunkUnits(pi, J, useTerrainCache) {
    const plan = SEG_PLAN[pi];
    const rng = mulberry32(hashStr('world:' + plan.key));
    const group = new THREE.Group();
    group.userData.noMerge = true;
    const chunk = { key: plan.key, group, imList: [], disposables: [], cull: null, cacheTerrain: useTerrainCache !== false };
    if (J) { J.chunk = chunk; if (J.failInject) throw new Error('test-induced chunk build failure'); }
    chunk.terrainKey = terrainChunkKey(plan);
    chunk.terrainRev = chunkSys().sched.rev;
    chunk.terrainGeo = chunk.cacheTerrain ? takeTerrainGeometry(chunk.terrainKey) : null;
    if (chunk.terrainGeo) chunk.disposables.push(chunk.terrainGeo);   // owned by this chunk even if cancelled before the mesh unit
    // A cached terrain geometry already includes its noise, colours, normals and bounds;
    // otherwise start the grid + worker while the scenery units below run.
    const TG = chunk.terrainGeo ? null : yield* terrainJobStart(plan, J);
    yield chunk.terrainGeo ? 'terrain-cache' : 'terrain-grid';
    if (ENV) ENV.planDecor(chunk, plan);   // UPDATE-02: landmark footprints first (trees/huts avoid them)
    yield 'plan';

    // ---- vegetation (instanced, density follows the landscape profile) ----
    const trees = [], palms = [], bushes = [];
    const nG = Math.max(1, Math.round(plan.len / 620));
    for (let g = 0; g < nG; g++) {
      if (g) yield 'veg-plan';
      const s0 = _canS(plan, plan.sA + ((g + 0.3 + rng() * 0.4) / nG) * plan.len);
      const side = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
      const d0 = 26 + rng() * 300;
      const n = 6 + Math.floor(rng() * 18);
      for (let k = 0; k < n; k++) {
        const s = clamp(s0 + (rng() - 0.5) * 120 * (plan.rev ? -1 : 1), 20, TRACK_LEN - 20);
        const d = Math.max(23, d0 + (rng() - 0.5) * 70);   // UPDATE-02: symmetric clearance (direction-independent)
        if (nearStationS(s, 0.62) || nearTunnelOrBridge(s)) continue;
        const Pg = landscapeAt(s, _landHot);
        if (rng() > Pg.trees * (1 - Pg.urban * 0.5)) continue;
        trees.push({ s, off: side > 0 ? d : -d, sc: 0.75 + rng() * 0.85, rot: rng() * 6.28, sx: 0.85 + rng() * 0.4, sy: 0.8 + rng() * 0.5, col: leafPalette[Math.floor(rng() * leafPalette.length)], tint: 0.85 + rng() * 0.27 });
      }
    }
    const nS = Math.max(2, Math.round(plan.len / 25));
    yield 'veg-plan';
    for (let i = 0; i < nS; i++) {
      if (unitDue()) yield 'veg-plan';
      const s = clamp(_canS(plan, plan.sA + rng() * plan.len), 20, TRACK_LEN - 20);
      const side = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
      const d = 24 + rng() * 236;   // UPDATE-02: symmetric clearance
      if (nearStationS(s, 0.62) || nearTunnelOrBridge(s)) continue;
      const Ps = landscapeAt(s, _landHot);
      if (rng() > Ps.trees) continue;
      const rot = rng() * 6.28, sc2 = 0.7 + rng() * 0.7, tilt = (rng() - 0.5) * 0.16;
      if (rng() < 0.22 + 0.30 * (1 - Ps.hills)) palms.push({ s, off: side * d, sc: 0.8 + rng() * 0.45, rot, tilt, sc2 });
      else trees.push({ s, off: side * d, sc: sc2, rot, sx: 0.85 + rng() * 0.4, sy: 0.8 + rng() * 0.5, col: leafPalette[Math.floor(rng() * leafPalette.length)], tint: 0.85 + rng() * 0.27 });
    }
    const nB = Math.max(2, Math.round(plan.len / 14));
    for (let i = 0; i < nB; i++) {
      if (unitDue()) yield 'veg-plan';
      const s = clamp(_canS(plan, plan.sA + rng() * plan.len), 20, TRACK_LEN - 20);
      const side = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
      const d = 19 + rng() * 101;   // UPDATE-02: symmetric clearance
      if (nearStationS(s, 0.55)) continue;
      if (rng() > landscapeAt(s, _landHot).trees * 0.9 + 0.1) continue;
      bushes.push({ s, off: side * d, sc: 0.6 + rng() * 0.9, rot: rng() * 6.28 });
    }
    yield 'veg-plan';
    // STAGE 3: forest on the hills the line cuts through / tunnels under
    {
      for (const R of RELIEF) {
        if (R.sc + R.A < plan.sA || R.sc - R.A > plan.sB) continue;
        const fr = mulberry32(hashStr('forest:' + plan.key + ':' + Math.round(R.seed * 1000)));   // per-site stream: order-independent
        const nF = Math.round(R.A * R.H / (R.kind === 'side' ? 42 : 34));
        for (let k = 0; k < nF; k++) {
          if (unitDue()) yield 'veg-plan';
          const _rv = plan.rev ? -1 : 1;
          const s = R.sc + (fr() * 2 - 1) * R.A * 0.95 * _rv;
          const side = (fr() < 0.5 ? 1 : -1) * _rv;
          const off = R.kind === 'side' ? R.lc + (fr() * 2 - 1) * R.wl * 0.9 * _rv + side * 0 : side * (RELIEF_W + 8.6 + fr() * 330);   // UPDATE-02: symmetric band
          const sc = 0.8 + fr() * 0.8, rot = fr() * 6.28, sx = 0.85 + fr() * 0.4, sy = 0.8 + fr() * 0.5, col = leafPalette[Math.floor(fr() * leafPalette.length)], tint = 0.75 + fr() * 0.3;
          if (s < plan.sA || s > plan.sB || s < 20 || s > TRACK_LEN - 20) continue;
          if (reliefAt(s, off) < 2.5) continue;          // only on the hill itself
          if (R.kind === 'tunnel' && Math.abs(off - RELIEF_C) < 48 && Math.abs(s - R.s0) < 12) continue; // portal face clear
          if (R.kind === 'tunnel' && Math.abs(off - RELIEF_C) < 48 && Math.abs(s - R.s1) < 12) continue;
          trees.push({ s, off, sc, rot, sx, sy, col, tint });
        }
      }
    }
    yield 'veg-plan';
    // STAGE 2: nothing grows on the numbered yards (tracks, ladders, platforms, building)
    for (const arr of [trees, palms, bushes]) {
      // Stable in-place compaction: backward splice() shifted the tail for every
      // rejected tree (O(n²) in forests). Retained item order stays byte-identical.
      let keep = 0;
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (!(inYardBand(it.s, it.off, 5) || (ENV && (ENV.occupied(chunk, it.s, it.off, 3) || ENV.wetTrack(it.s, it.off, 3))))) arr[keep++] = it;
        if (unitDue()) yield 'veg-filter';
      }
      arr.length = keep;
    }
    yield 'veg-filter';
    const addChunkInst = function* (geo, mat, items, place, colorFn, castSh, isTreePart) {
      if (!items.length) return;
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        getPointRight(it.s, _tmpP, _tmpT, _tmpR);
        const x = _tmpP.x + _tmpR.x * it.off, z = _tmpP.z + _tmpR.z * it.off;
        it.y0 = hillHeightAt(x, z);
        place(it, x, z);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
        if (colorFn) im.setColorAt(i, colorFn(it, i));
        if (unitDue()) yield 'veg';
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = !!castSh;
      im.userData.full = items.length;
      im.userData.isTreePart = isTreePart;
      im.count = Math.max(1, Math.floor(items.length * GFX_PRESETS[save.gfx].trees));
      chunk.group.add(im);
      chunk.imList.push(im);
      treeChunks.push(im);
    };
    yield* addChunkInst(trunkGeo, barkMat, trees, (it, x, z) => {
      dummy.position.set(x, 2.0 * it.sc + it.y0, z); dummy.rotation.set(0, it.rot, 0); dummy.scale.set(it.sc, it.sc, it.sc);
    }, null, true, true);
    yield* addChunkInst(canopyGeo, leafMat, trees, (it, x, z) => {
      dummy.position.set(x, 5.0 * it.sc + it.y0, z); dummy.rotation.set(0, it.rot, 0); dummy.scale.set(it.sc * it.sx, it.sc * it.sy, it.sc * it.sx);
    }, (it) => _vc.setHex(it.col).multiplyScalar(it.tint), true, true);
    yield* addChunkInst(palmTrunkGeo, barkMat, palms, (it, x, z) => {
      dummy.position.set(x, it.y0, z); dummy.rotation.set(it.tilt, it.rot, 0); dummy.scale.set(it.sc, it.sc, it.sc);
    }, null, true, true);
    yield* addChunkInst(palmCrownGeo, palmLeafMat, palms, (it, x, z) => {
      const topX = Math.cos(it.rot) * 0.9 * it.sc, topZ = -Math.sin(it.rot) * 0.9 * it.sc;
      dummy.position.set(x + topX, 11 * it.sc + it.y0, z + topZ); dummy.rotation.set(0, it.rot * 1.7, 0); dummy.scale.set(it.sc, it.sc, it.sc);
    }, (it, i) => _vc.setHex(leafPalette[Math.floor(_dhash(plan.key, i, 11) * 5)]).multiplyScalar(0.9 + _dhash(plan.key, i, 12) * 0.25), true, true);
    yield* addChunkInst(bushGeo, leafMat, bushes, (it, x, z) => {
      dummy.position.set(x, 0.55 * it.sc + it.y0, z); dummy.rotation.set(0, it.rot, 0); dummy.scale.set(it.sc, it.sc * 0.75, it.sc);
    }, (it, i) => _vc.setHex(leafPalette[Math.floor(_dhash(plan.key, i, 21) * 5)]).multiplyScalar(0.8 + _dhash(plan.key, i, 22) * 0.25), false, false);

    // ---- scenery clusters ----
    const nC = Math.max(1, Math.round(plan.len / 220));
    yield 'veg';
    for (let k = 0; k < nC; k++) {
      if (k) yield 'cluster';
      const sC = _canS(plan, plan.sA + ((k + 0.5 + (rng() - 0.5) * 0.5) / nC) * plan.len);
      if (sC < 60 || sC > TRACK_LEN - 60) continue;
      if (nearStationS(sC, 0.72) || nearTunnelOrBridge(sC)) continue;
      const P = landscapeAt(sC);
      const side = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
      getPointRight(sC, _tmpP, _tmpT, _tmpR);
      const off = side * (55 + rng() * 75);
      if (reliefBlocks(sC, off, 70)) continue;
      if (ENV && (ENV.occupied(chunk, sC, off, 45) || ENV.wetTrack(sC, off, 50))) continue;   // UPDATE-02
      if (inYardBand(sC, off, 16) || corrFootAt(sC, off, 46)) continue;   // clusters spread ~40 m
      const cx = _tmpP.x + _tmpR.x * off, cz = _tmpP.z + _tmpR.z * off;
      const y0 = hillHeightAt(cx, cz);
      (chunk.envLog || (chunk.envLog = [])).push({ kind: 'cluster', x: cx, z: cz, y: y0 });
      const ry = Math.atan2(_tmpT.x, _tmpT.z) + (rng() < 0.5 ? 0 : Math.PI) + (plan.rev ? Math.PI : 0);
      let type;
      if (P.bio === 'steel' || P.bio === 'coal') type = rng() < 0.62 ? 'industrial' : 'urban';
      else if (P.bio === 'city') type = rng() < 0.85 ? 'urban' : 'industrial';
      else if (P.hills < 0.15 && P.urban < 0.35) type = rng() < 0.62 ? 'agri' : 'village';
      else type = rng() < 0.5 ? 'village' : (rng() < 0.55 ? 'agri' : 'urban');
      if (type === 'urban') {
        const lists = new Map();
        const nBld = 3 + Math.floor(rng() * 3);
        for (let b = 0; b < nBld; b++) {
          const bx = cx + (b - nBld / 2) * 13 + (rng() - 0.5) * 4, bz = cz + (rng() - 0.5) * 20;
          cityBuilding(lists, bx, bz, hillHeightAt(bx, bz), ry, rng, P.urban > 0.8);
          if (unitDue()) yield 'cluster';
        }
        yield* mergeBucketsUnits(lists, chunk.group, chunk.disposables, unitDue);
      } else if (type === 'industrial') {
        const lists = new Map();
        industrialCluster(lists, cx, cz, y0, ry, rng);
        if (rng() < 0.35) cityBuilding(lists, cx + 24, cz + 8, y0, ry, rng, false); // staff quarters / office
        yield* mergeBucketsUnits(lists, chunk.group, chunk.disposables, unitDue);
        addChunkSmoke(chunk, cx, cz, y0, ry, rng);
      } else if (type === 'agri') {
        yield* agriCluster(chunk, cx, cz, y0, ry, rng);
      } else {
        const lists = new Map();
        const nH = 4 + Math.floor(rng() * 4);
        for (let h = 0; h < nH; h++) {
          const hx = cx + (h - nH / 2) * 7 + (rng() - 0.5) * 4, hz = cz + (rng() - 0.5) * 14;
          villageHut(lists, hx, hillHeightAt(hx, hz), hz, rng);
          if (unitDue()) yield 'cluster';
        }
        if (rng() < 0.3) put(lists, UC10, concreteMat, cx + 6, y0 + 4.5, cz + 5, 1.8, 9, 1.8); // village water tank
        yield* mergeBucketsUnits(lists, chunk.group, chunk.disposables, unitDue);
      }
    }

    yield 'cluster';
    // ---- industrial fringe: small godowns/sheds close to the corridor so the
    //      Jamshedpur–Adityapur belt reads as a dense industrial city ----
    {
      const Pf = landscapeAt((plan.sA + plan.sB) / 2);
      if (Pf.bio === 'steel' || Pf.bio === 'coal' || Pf.bio === 'city') {
        const nF = 2;
        for (let f = 0; f < nF; f++) {
          const sF = _canS(plan, plan.sA + rng() * plan.len);
          if (sF < 60 || sF > TRACK_LEN - 60) continue;
          if (nearStationS(sF, 0.55) || nearTunnelOrBridge(sF)) continue;
          const sideF = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
          getPointRight(sF, _tmpP, _tmpT, _tmpR);
          const offF = sideF * (30 + rng() * 26);
          if (reliefBlocks(sF, offF, 40)) continue;
          if (ENV && (ENV.occupied(chunk, sF, offF, 18) || ENV.wetTrack(sF, offF, 20))) continue;
          if (inYardBand(sF, offF, 9) || corrFootAt(sF, offF, 34)) continue;
          const fx = _tmpP.x + _tmpR.x * offF, fz = _tmpP.z + _tmpR.z * offF;
          const fy = hillHeightAt(fx, fz);
          const fry = Math.atan2(_tmpT.x, _tmpT.z) + (rng() < 0.5 ? 0 : Math.PI) + (plan.rev ? Math.PI : 0);
          const lists = new Map();
          put(lists, UB, galvMat, fx, fy + 2.2, fz, 12, 4.4, 8, fry);
          put(lists, UB, concreteMat, fx, fy + 4.55, fz, 12.4, 0.3, 8.4, fry);
          if (rng() < 0.5) {
            const px = fx + Math.cos(fry) * 8, pz = fz - Math.sin(fry) * 8;
            put(lists, UB, steelMat, px, fy + 1.0, pz, 3, 2, 1.6, fry); // scrap / container stack
          }
          yield* mergeBucketsUnits(lists, chunk.group, chunk.disposables, unitDue);
        }
      }
    }

    yield 'fringe';
    // ---- planned structures on this segment ----
    if (plan.tunnel) { yield* buildChunkTunnelUnits(chunk, plan.tunnel, unitDue); yield 'tunnel'; }
    // UPDATE-02 I07: bridges only at real water (slab / PSC girder / plate girder / steel truss),
    // animated rivers in carved channels with sandbanks, valley strips, ponds, then landmarks
    if (ENV) { const _n0 = chunk.group.children.length; yield* ENV.buildChunkWaterUnits(chunk, plan, unitDue); yield* ENV.buildDecorUnits(chunk, plan, unitDue);
      for (let _i = _n0; _i < chunk.group.children.length; _i++) chunk.group.children[_i].traverse(o => { o.userData.u2env = true; });   // environment layer (determinism tests)
    }
    else if (plan.bridge) buildRiverBridge(plan.bridge.s, plan.bridge.kind, chunk.group, chunk.disposables);
    yield 'decor';
    // v4.5 wrapper stages (same order): fine terrain, parallel road + traffic, platform crowd
    yield* addChunkTerrainUnits(chunk, plan, TG);
    addChunkRoad(chunk, plan);
    yield 'road';
    addChunkCrowd(chunk, plan);
    yield 'crowd';
    // attach: the chunk becomes visible only when complete (no half-built chunk is ever shown)
    chunkRoot.add(group);
    const mid = (plan.sA + plan.sB) / 2;
    const cV = new THREE.Vector3();
    getPointRight(mid, cV, _tmpT, _tmpR);
    chunk.cull = { obj: group, c: cV, r2: 3600 * 3600 };
    distCull.push(chunk.cull);
    return chunk;
  }
  // synchronous build: drains the same units without workers (legacy callers, __dbg.rebuildChunk, determinism reference)
  function buildWorldChunk(pi, useTerrainCache) {
    const it = buildWorldChunkUnits(pi, null, useTerrainCache);
    let r;
    while (!(r = it.next()).done) { /* drain */ }
    return r.value;
  }

  function disposeChunk(key) {
    const ch = worldChunks.get(key);
    if (!ch) return;
    releaseChunkObj(ch);
    worldChunks.delete(key);
  }
  // UPDATE-03 I16: frees a finished OR partially built chunk (cancelled / failed build). Shared geometries and
  // materials are protected by world/ChunkResourceManager; per-puff smoke materials are now freed too.
  function releaseChunkObj(ch) {
    const S = chunkSys();
    const oldTerrain = ch && ch.terrainGeo;
    if (!retainChunkTerrainGeometry(ch) && oldTerrain) _recycleTerrainGeo(oldTerrain);
    if (ENV && ENV.sharedResources) S.res.protect(ENV.sharedResources());
    S.res.release(ch, {
      instanced: im => { const t = treeChunks.indexOf(im); if (t >= 0) treeChunks.splice(t, 1); },
      registrations: c => {
        if (c.cull) { const k = distCull.indexOf(c.cull); if (k >= 0) distCull.splice(k, 1); }
        if (c.extraCull) { c.extraCull.forEach(e => { const k = distCull.indexOf(e); if (k >= 0) distCull.splice(k, 1); }); c.extraCull.length = 0; }
        if (c.smoke) {
          c.smoke.forEach(p => { const i = smokePuffs.indexOf(p); if (i >= 0) smokePuffs.splice(i, 1); if (p.spr && p.spr.material) p.spr.material.dispose(); });
          c.smoke.length = 0;
        }
      }
    });
  }
  function segIndexAt(sNow) {
    for (let i = 0; i < SEG_PLAN.length; i++) if (sNow <= SEG_PLAN[i].sB) return i;
    return SEG_PLAN.length - 1;
  }
  // UPDATE-03 I16 — ASYNC / INCREMENTAL STREAMING (world/ChunkScheduler.js + workers/*). Every chunk is a builder
  // of sub-ms units; the scheduler checks a 2.25 ms driving / 9 ms urgent budget BEFORE every unit (30 ms only while
  // the loading screen covers the game), terrain noise + normals run in workers, and the wanted window is prioritised by
  // distance along the line, direction of travel, a 20 s position prediction and the free camera.
  const CHUNK_BUDGET_MS = 2.25, CHUNK_BUDGET_URGENT_MS = 9, CHUNK_BUDGET_LOADING_MS = 30, CHUNK_UNIT_MS = 0.5, CHUNK_PREDICT_S = 20;
  let _chUrgentFrames = 0; const _chCls = { drive: [], urgent: [], loading: [] };   // per-budget-class chunk ms of frames with work (bounded)   // frames run with the urgent budget (chunk under the train / free camera missing after a jump)
  let _cuT0 = 0, _chunkLoading = true, _chAttached = 0, _renEma = 0, _chLoadT0 = 0, _chLoadTimedOut = false, _lsMaxW = 0;
  function unitDue() { const n = performance.now(); if (n - _cuT0 >= CHUNK_UNIT_MS) { _cuT0 = n; return true; } return false; }
  let _chSys = null, _chFailInject = null;
  function chunkSys() {
    if (_chSys) return _chSys;
    const WD = window.BR3D_WORLD;
    const res = new WD.ChunkResourceManager({ cacheEntries: 12, cacheBytes: 8 * 1048576 });
    // shared resources referenced by every chunk — never disposed with a chunk
    res.protect(trunkGeo, canopyGeo, palmTrunkGeo, palmCrownGeo, bushGeo, bodyGeo, headGeo, UB, UC10, Object.values(roadCarGeos),
      leafMat, palmLeafMat, barkMat, crowdBodyMat, crowdHeadMat, roadCarMats, roadPlaneMat, fineTerrMat, concreteMat, steelMat, galvMat);
    const noWorkers = /[?&]noworkers=1/.test(location.search);
    const tw = new WD.WorkerChannel('./workers/terrain-worker.js', { name: 'terrain', create: noWorkers ? () => { throw new Error('disabled (?noworkers=1)'); } : undefined });
    const sw = new WD.WorkerChannel('./workers/scenery-worker.js', { name: 'scenery', create: noWorkers ? () => { throw new Error('disabled (?noworkers=1)'); } : undefined });
    const sched = new WD.ChunkScheduler({
      budgetMs: CHUNK_BUDGET_MS, channels: [tw, sw],
      start(task) {
        const J = { attempts: task.ctx.attempts, mainOnly: task.ctx.mainOnly, failInject: _chFailInject === task.key && task.ctx.attempts === 0 };
        if (J.failInject) _chFailInject = null;
        task.ctx.J = J;
        const g = buildWorldChunkUnits(task.pi, J);
        return { next() { _cuT0 = performance.now(); return g.next(); }, return(v) { return g.return(v); } };
      },
      onDone(task) {
        const ch = task.result;
        ch.pi = task.pi;
        if (worldChunks.has(task.key)) disposeChunk(task.key);
        worldChunks.set(task.key, ch);
        _chAttached++;
        if (PERF) PERF.addChunkGen(task.busyMs);   // main-thread ms of this chunk (sum of its units)
      },
      onCancel(task) { const J = task.ctx && task.ctx.J; if (J && J.chunk) { releaseChunkObj(J.chunk); J.chunk = null; } },
      onFail(task, err, n) { console.warn('[br3d] chunk build failed (' + task.key + ', attempt ' + n + '): ' + (err && err.message || err) + (n === 1 ? ' — retrying on the main thread' : ' — backing off')); }
    });
    _chSys = { sched, res, tw, sw };
    return _chSys;
  }
  function chunkPrio(pi, sRef, vS) {
    const P = SEG_PLAN[pi];
    const ahead = vS >= 0 ? P.sA - sRef : sRef - P.sB, behind = vS >= 0 ? sRef - P.sB : P.sA - sRef;
    if (ahead <= 0 && behind <= 0) return 0;             // the reference point is inside this chunk
    if (ahead > 0) return ahead;                          // in the direction of travel
    return Math.abs(vS) > 1 ? behind * 2.5 : behind;      // behind the train: lower priority while moving
  }
  let _chWin = { lo: 0, hi: -1, klo: 0, khi: -1, flo: -9, fhi: -9 };
  function updateWorldChunks(sNow, force) {
    if (ENV && ENV.ensureFinal()) rebuildCoarseGround();   // UPDATE-02: water planned → coarse ground follows
    const S = chunkSys();
    const ci = segIndexAt(sNow);
    _activeSeg = ci;
    const last = SEG_PLAN.length - 1;
    const lo = Math.max(0, ci - 2), hi = Math.min(last, ci + 3);
    // prediction: the segment the train reaches in CHUNK_PREDICT_S at its current speed joins the window early
    const vS = trainDir * speed;
    const pi = segIndexAt(clamp(sNow + vS * CHUNK_PREDICT_S, 0, TRACK_LEN));
    const plo = Math.min(lo, pi), phi = Math.max(hi, pi);
    const want = [];
    for (let i = plo; i <= phi; i++) if (!worldChunks.has(SEG_PLAN[i].key)) want.push({ key: SEG_PLAN[i].key, pi: i, prio: chunkPrio(i, sNow, vS) });
    // UPDATE-02 Phase H: a detached free camera streams its own small window (camera segment +-1)
    let flo = -9, fhi = -9;
    if (_freeFocusS != null) {
      const fi = segIndexAt(_freeFocusS);
      if (fi < plo - 1 || fi > phi + 1) {
        flo = Math.max(0, fi - 1); fhi = Math.min(last, fi + 1);
        for (let i = flo; i <= fhi; i++) if (!worldChunks.has(SEG_PLAN[i].key) && !want.some(w => w.pi === i)) want.push({ key: SEG_PLAN[i].key, pi: i, prio: chunkPrio(i, _freeFocusS, 0) });
      }
    }
    S.sched.sync(want);
    _chWin = { lo, hi, klo: plo - 1, khi: phi + 1, flo, fhi, ci };
    // urgent: the chunk under the train (or under a detached free camera) is missing — only after a jump (teleport, resume,
    // camera jump); normal driving is covered by the 20 s prediction. Rails and coarse ground are global and stay visible.
    const urgent = !worldChunks.has(SEG_PLAN[ci].key) || (_freeFocusS != null && !worldChunks.has(SEG_PLAN[segIndexAt(_freeFocusS)].key));
    if (urgent && !_chunkLoading && !force) _chUrgentFrames++;
    const cls = _chunkLoading || force ? 'loading' : urgent ? 'urgent' : 'drive';
    const tr = S.sched.tick(cls === 'loading' ? CHUNK_BUDGET_LOADING_MS : cls === 'urgent' ? CHUNK_BUDGET_URGENT_MS : CHUNK_BUDGET_MS, cls === 'urgent');
    if (tr && tr.units > 0) { const a = _chCls[tr.waitingGrace ? 'drive' : cls]; a.push(tr.ms); if (a.length > 4000) a.splice(0, 1000); }
    // dispose chunks outside the (kept) window, or whose plan no longer exists (reroute)
    Array.from(worldChunks.entries()).forEach(([key, ch]) => {
      const stale = ch.pi == null || ((ch.pi < plo - 1 || ch.pi > phi + 1) && (ch.pi < flo - 1 || ch.pi > fhi + 1)) || !SEG_PLAN[ch.pi] || SEG_PLAN[ch.pi].key !== key;
      if (stale) disposeChunk(key);
    });
  }
  // loading screen: real progress of the chunks around the train (ci-1 … ci+1)
  function chunkLoadProgress() {
    const S = chunkSys(), ci = segIndexAt(sPos), exp = S.sched.expectedChunkMs();
    let n = 0, done = 0, frac = 0;
    for (let i = Math.max(0, ci - 1); i <= Math.min(SEG_PLAN.length - 1, ci + 1); i++) {
      n++;
      const key = SEG_PLAN[i].key;
      if (worldChunks.has(key)) { done++; frac += 1; continue; }
      const t = S.sched.queue.get(key);
      if (t) frac += t.progress(exp);
    }
    return { n, done, frac: n ? frac / n : 1, ready: done === n };
  }
  // fine-terrain grid of a chunk (rows × columns, world x/z per vertex) + the worker noise job
  function terrainGrid(plan) { const it = terrainGridUnits(plan); let r; while (!(r = it.next()).done) { /* drain */ } return r.value; }
  function* terrainGridUnits(plan) {
    const COLS = fineColumns(), ROWS = fineRows(plan), nC = COLS.length, nR = ROWS.length;
    const xz = _tbTake(Float64Array, nR * nC * 2);
    const P3 = new THREE.Vector3(), T3 = new THREE.Vector3(), R3 = new THREE.Vector3();
    let k = 0;
    for (let a = 0; a < nR; a++) {
      getPointRight(clamp(ROWS[a], 0, TRACK_LEN), P3, T3, R3);
      const yaw = Math.atan2(T3.x, T3.z), sinY = Math.sin(yaw), cosY = Math.cos(yaw);
      for (let b = 0; b < nC; b++) { const xOff = COLS[b]; xz[k++] = P3.x + cosY * xOff; xz[k++] = P3.z - sinY * xOff; }
      if (unitDue()) yield 'terrain-grid';
    }
    return { COLS, ROWS, xz, F: null, job: null, ck: null, workers: false };
  }
  function* terrainJobStart(plan, J) {
    const G = yield* terrainGridUnits(plan);
    G.viaSched = !!J;   // terrain statistics count streamed builds only (not synchronous reference builds)
    if (!J || J.mainOnly) return G;
    const S = chunkSys();
    G.workers = true;
    G.ck = plan.key + '|' + S.sched.rev + '|' + G.xz.length;   // the grid is a pure function of plan + route revision
    const hit = S.res.fieldCache.get(G.ck);
    if (hit) { G.F = hit; return G; }
    if (!S.tw.available) return G;
    const send = G.xz.slice();   // transferred copy (zero-copy hand-over); G.xz stays for the main thread
    G.job = S.tw.run({ job: 'noise', xz: send }, [send.buffer], send.byteLength);
    return G;
  }
  // Temporary grid/index buffers are recycled separately from completed terrain geometry.
  // The geometry LRU owns whole fine-terrain BufferGeometries between visits, avoiding both
  // CPU regeneration and GPU re-upload. It is NOT in ChunkResourceManager's shared set: chunk
  // hashes still include every byte, and release() removes a retained geometry from the
  // chunk's disposables so only the geometry LRU (or revision purge) disposes it.
  const TERR_TOTAL_MAX_BYTES = LOW_MEM ? 8 * 1048576 : 32 * 1048576;
  const TERR_GEO_MAX_BYTES = LOW_MEM ? 4 * 1048576 : 24 * 1048576;
  const TERR_GEO_MAX_ENTRIES = LOW_MEM ? 2 : 12;
  const _tbPools = new Map(), _tbLru = [], _tgCache = new Map();
  let _tbBytes = 0, _tgBytes = 0, _tgRev = 1;
  const _tbStats = { hits: 0, misses: 0, recycled: 0, evictions: 0 };
  const _tgStats = { hits: 0, misses: 0, evictions: 0, revisionPurges: 0 };
  function _tbBucket(n) { return Math.max(4096, Math.ceil(n / 4096) * 4096); }
  function _tbTake(C, n) {
    const cap = _tbBucket(n), byType = _tbPools.get(C), stack = byType && byType.get(cap);
    if (stack && stack.length) {
      const buf = stack.pop(), at = _tbLru.indexOf(buf);
      if (at >= 0) _tbLru.splice(at, 1);
      _tbBytes -= buf.byteLength; _tbStats.hits++;
      return new C(buf.buffer, 0, n);
    }
    _tbStats.misses++;
    return new C(new ArrayBuffer(cap * C.BYTES_PER_ELEMENT), 0, n);
  }
  function _tbEvictOldest() {
    const old = _tbLru.shift();
    if (!old) return;
    const stack = _tbPools.get(old.constructor).get(old.length), at = stack.indexOf(old);
    if (at >= 0) stack.splice(at, 1);
    _tbBytes -= old.byteLength; _tbStats.evictions++;
  }
  function _tbRecycle(view) {
    if (!view || !view.buffer || view.byteOffset !== 0 || !view.buffer.byteLength) return;
    const C = view.constructor, size = view.buffer.byteLength, cap = TERR_TOTAL_MAX_BYTES - _tgBytes;
    if (C !== Float32Array && C !== Float64Array && C !== Uint16Array && C !== Uint32Array) return;
    while (_tbLru.length && _tbBytes + size > cap) _tbEvictOldest();
    if (_tbBytes + size > cap) { _tbStats.evictions++; return; }
    const full = new C(view.buffer);
    let byType = _tbPools.get(C);
    if (!byType) _tbPools.set(C, byType = new Map());
    let stack = byType.get(full.length);
    if (!stack) byType.set(full.length, stack = []);
    stack.push(full); _tbLru.push(full); _tbBytes += size; _tbStats.recycled++;
  }
  function _terrainGeoArrays(geo) {
    const out = [], seen = new Set();
    const add = a => { if (a && a.array && !seen.has(a.array.buffer)) { seen.add(a.array.buffer); out.push(a.array); } };
    if (geo.index) add(geo.index);
    ['position', 'color', 'uv', 'normal'].forEach(k => add(geo.getAttribute(k)));
    return out;
  }
  function _terrainGeoBytes(geo) { return _terrainGeoArrays(geo).reduce((n, a) => n + a.buffer.byteLength, 0); }
  function _recycleTerrainGeo(geo) { _terrainGeoArrays(geo).forEach(_tbRecycle); }
  function _tgDrop(S, key, revision) {
    const old = _tgCache.get(key);
    if (!old) return;
    _tgCache.delete(key); _tgBytes -= old.bytes;
    S.res.disposeOne(old.geo); _recycleTerrainGeo(old.geo);
    if (revision) _tgStats.revisionPurges++; else _tgStats.evictions++;
  }
  function _tgSyncRevision() {
    const S = chunkSys(), rev = S.sched.rev;
    if (rev === _tgRev) return;
    while (_tgCache.size) _tgDrop(S, _tgCache.keys().next().value, true);
    _tgRev = rev;
  }
  function bumpChunkRevision(reason) {
    const rev = chunkSys().sched.bumpRevision(reason);
    _tgSyncRevision();   // cached GPU buffers belong to the old route and are disposed immediately
    return rev;
  }
  function terrainChunkKey(plan) { return plan.key + '|terrain|' + chunkSys().sched.rev + '|' + fineColumns().length; }
  function takeTerrainGeometry(key) {
    _tgSyncRevision();
    const e = _tgCache.get(key);
    if (!e) { _tgStats.misses++; return null; }
    _tgCache.delete(key); _tgBytes -= e.bytes; _tgStats.hits++;   // ownership moves to the building chunk
    return e.geo;
  }
  function retainChunkTerrainGeometry(ch) {
    if (!ch || !ch.terrainGeo || ch.cacheTerrain === false) return false;
    const S = chunkSys(), key = ch.terrainKey, geo = ch.terrainGeo;
    _tgSyncRevision();
    const at = ch.disposables.indexOf(geo), bytes = _terrainGeoBytes(geo);
    if (at < 0) { S.res.disposeOne(geo); _recycleTerrainGeo(geo); ch.terrainGeo = null; return true; }
    if (!key || ch.terrainRev !== S.sched.rev || _tgCache.has(key) || bytes > TERR_GEO_MAX_BYTES) return false;
    while (_tgCache.size && (_tgCache.size >= TERR_GEO_MAX_ENTRIES || _tgBytes + bytes > TERR_GEO_MAX_BYTES)) _tgDrop(S, _tgCache.keys().next().value, false);
    // Dropping a cached geometry recycles the same number of bytes, so trimming the
    // temporary LRU here always keeps geometry + temporary buffers under one hard cap.
    while (_tbLru.length && _tbBytes + _tgBytes + bytes > TERR_TOTAL_MAX_BYTES) _tbEvictOldest();
    ch.disposables.splice(at, 1);
    _tgCache.set(key, { geo, bytes }); _tgBytes += bytes;
    ch.terrainGeo = null;
    return true;
  }
  function terrainBufferPoolStats() {
    return { bytes: _tbBytes + _tgBytes, maxBytes: TERR_TOTAL_MAX_BYTES,
      arrays: _tbLru.length, tempBytes: _tbBytes, hits: _tbStats.hits + _tgStats.hits, misses: _tbStats.misses + _tgStats.misses,
      recycled: _tbStats.recycled, evictions: _tbStats.evictions + _tgStats.evictions + _tgStats.revisionPurges,
      geometryEntries: _tgCache.size, geometryBytes: _tgBytes, geometryMaxBytes: TERR_GEO_MAX_BYTES, geometryMaxEntries: TERR_GEO_MAX_ENTRIES,
      geometryHits: _tgStats.hits, geometryMisses: _tgStats.misses, revisionPurges: _tgStats.revisionPurges };
  }
  const _chCount = { noiseWorker: 0, noiseCache: 0, noiseMain: 0, normalsWorker: 0, normalsMain: 0 };
  // Main-thread fallback for the scenery worker, split with the same sub-ms clock as every
  // other terrain stage. Arithmetic and float32 writes match scenery-worker.js / three r128
  // byte for byte; urgent teleports no longer pay for a whole mesh's normals in one unit.
  function* computeTerrainNormalsUnits(pos, index) {
    const nrm = _tbTake(Float32Array, pos.length);
    nrm.fill(0);   // pooled storage is not zero-initialized; isolated vertices must stay zero
    for (let u = 0, n = index.length; u < n; u += 3) {
      const d = index[u], p = index[u + 1], m = index[u + 2];
      const ax = pos[d * 3], ay = pos[d * 3 + 1], az = pos[d * 3 + 2];
      const bx = pos[p * 3], by = pos[p * 3 + 1], bz = pos[p * 3 + 2];
      const sx = pos[m * 3], sy = pos[m * 3 + 1], sz = pos[m * 3 + 2];
      const cx = sx - bx, cy = sy - by, cz = sz - bz;
      const hx = ax - bx, hy = ay - by, hz = az - bz;
      const fx = cy * hz - cz * hy, fy = cz * hx - cx * hz, fz = cx * hy - cy * hx;
      nrm[d * 3] = nrm[d * 3] + fx; nrm[d * 3 + 1] = nrm[d * 3 + 1] + fy; nrm[d * 3 + 2] = nrm[d * 3 + 2] + fz;
      nrm[p * 3] = nrm[p * 3] + fx; nrm[p * 3 + 1] = nrm[p * 3 + 1] + fy; nrm[p * 3 + 2] = nrm[p * 3 + 2] + fz;
      nrm[m * 3] = nrm[m * 3] + fx; nrm[m * 3 + 1] = nrm[m * 3 + 1] + fy; nrm[m * 3 + 2] = nrm[m * 3 + 2] + fz;
      // 64 triangles are far below 1 ms of arithmetic; avoid a clock syscall per triangle.
      if (u % 192 === 0 && unitDue()) yield 'terrain-normals';
    }
    for (let e = 0, n = pos.length / 3; e < n; e++) {
      const x = nrm[e * 3], y = nrm[e * 3 + 1], z = nrm[e * 3 + 2];
      const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      nrm[e * 3] = x * s; nrm[e * 3 + 1] = y * s; nrm[e * 3 + 2] = z * s;
      if ((e & 127) === 0 && unitDue()) yield 'terrain-normals';
    }
    yield 'terrain-normals';
    return nrm;
  }
  function* addChunkTerrainUnits(chunk, plan, G) {
    if (!G && chunk.terrainGeo) {
      const mesh = new THREE.Mesh(chunk.terrainGeo, fineTerrMat);
      mesh.receiveShadow = true; mesh.name = 'fineTerrain';
      chunk.group.add(mesh);   // geometry was registered as a disposable when taken from the LRU
      yield 'terrain-cache';
      return;
    }
    if (!G) G = terrainGrid(plan);
    const COLS = G.COLS, ROWS = G.ROWS, xz = G.xz;
    const nS = ROWS.length - 1, nC = COLS.length, nV = (nS + 1) * nC;
    if (G.job) {
      while (!G.job.done) yield { wait: G.job, label: 'terrain-wait' };   // other chunks build meanwhile
      const fd = G.job.ok && G.job.data && G.job.data.fields;
      if (fd && fd.length === nV * 5) { G.F = fd; chunkSys().res.fieldCache.set(G.ck, fd, fd.byteLength); if (G.viaSched) _chCount.noiseWorker++; }
      G.job = null;
    } else if (G.F && G.viaSched) _chCount.noiseCache++;
    const F = G.F;
    if (!F && G.viaSched) _chCount.noiseMain++;
    const positions = _tbTake(Float32Array, nV * 3);
    const colors = _tbTake(Float32Array, nV * 3);
    const uvs = _tbTake(Float32Array, nV * 2);
    const cc = new THREE.Color();
    const rowRelief = [];
    let vi = 0;
    for (let a = 0; a <= nS; a++) {
      const s = ROWS[a];
      const P = landscapeAt(s);
      // Filter relief sites once per row, not once per vertex. Both the active-site
      // order and the bore test are identical to reliefAt's full-array scans.
      rowRelief.length = 0;
      let rowBore = false;
      for (let ri = 0; ri < RELIEF.length; ri++) {
        const Q = RELIEF[ri];
        if (Math.abs(s - Q.sc) < Q.A) rowRelief.push(Q);
        if (Q.kind === 'tunnel' && s > Q.s0 && s < Q.s1) rowBore = true;
      }
      const hasRelief = rowRelief.length > 0;
      let stD = Infinity;   // nearest station along the line: depends on the row only (v4.5 recomputed it per vertex)
      for (const st of stations) { const dd = Math.abs(s - st.s); if (dd < stD) stD = dd; }
      for (let b = 0; b < nC; b++) {
        const xOff = COLS[b];
        const x = xz[vi * 2], z = xz[vi * 2 + 1];
        const d = Math.abs(xOff);
        const rel = hasRelief ? reliefAt(s, -xOff, rowRelief, rowBore) : 0;
        const y = fineVertexY(s, x, z, xOff, F ? F[vi * 5 + 4] : undefined, rel);
        positions[vi * 3] = x; positions[vi * 3 + 1] = y; positions[vi * 3 + 2] = z;
        uvs[vi * 2] = x / 22; uvs[vi * 2 + 1] = z / 22;
        terrainVertexColour(cc, x, z, s, d, P, F, vi, stD);
        if (hasRelief && y > 0.4) {
          // cut faces read as raw laterite/rock, hill tops as dense forest floor
          const l = -xOff, onCut = y < cutProfile(l) + 0.3 && cutProfile(l) > 0.3 && !inBore(s);
          if (onCut) cc.lerp(fbm2(x / 30, z / 30, 2) > 0.5 ? _rockC : _rockC2, clamp(y / 4, 0, 0.85));
          else cc.lerp(_forestC, clamp(y / 30, 0, 0.45));
        }
        colors[vi * 3] = cc.r; colors[vi * 3 + 1] = cc.g; colors[vi * 3 + 2] = cc.b;
        vi++;
      }
      if (unitDue()) yield 'terrain-rows';
    }
    _tbRecycle(xz);
    G.xz = null;   // world x/z is now in positions; the grid buffer can serve the next chunk
    // portal step band (1.2 m, hidden inside the headwall): left out across the bore width (see v4.5 notes)
    const portals = [];
    RELIEF.forEach(R => { if (R.kind === 'tunnel') portals.push(R.s0, R.s1); });
    const idx32 = _tbTake(Uint32Array, nS * Math.max(0, nC - 1) * 6);
    let ni = 0, iMax = 0;
    for (let a = 0; a < nS; a++) {
      const band = portals.some(v => ROWS[a] < v && ROWS[a + 1] > v && ROWS[a + 1] - ROWS[a] < 2);
      for (let b = 0; b < nC - 1; b++) {
        if (band && Math.abs(-COLS[b] - RELIEF_C) <= RELIEF_W + 0.1 && Math.abs(-COLS[b + 1] - RELIEF_C) <= RELIEF_W + 0.1) continue;
        const i0 = a * nC + b, i1 = i0 + 1, i2 = i0 + nC, i3 = i2 + 1;
        idx32[ni++] = i0; idx32[ni++] = i2; idx32[ni++] = i1; idx32[ni++] = i1; idx32[ni++] = i2; idx32[ni++] = i3;
        if (i3 > iMax) iMax = i3;
      }
      if (unitDue()) yield 'terrain-index';
    }
    // same index type rule as BufferGeometry.setIndex(array): Uint16 unless an index exceeds 65535
    const index = _tbTake(iMax > 65535 ? Uint32Array : Uint16Array, ni);
    index.set(idx32.subarray(0, ni));
    _tbRecycle(idx32);
    let normals = null;
    const S = chunkSys();
    if (G.workers && S.sw.available) {
      yield 'terrain-index';
      const pS = positions.slice(), iS = index.slice();
      const job = S.sw.run({ job: 'normals', pos: pS, index: iS }, [pS.buffer, iS.buffer], pS.byteLength + iS.byteLength);
      while (!job.done) yield { wait: job, label: 'terrain-normals' };
      if (job.ok && job.data && job.data.normals && job.data.normals.length === positions.length) { normals = job.data.normals; if (G.viaSched) _chCount.normalsWorker++; }
    }
    yield 'terrain-index';
    if (!normals) {
      normals = yield* computeTerrainNormalsUnits(positions, index);
      if (G.viaSched) _chCount.normalsMain++;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    yield 'terrain-geometry';
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, fineTerrMat);
    mesh.receiveShadow = true;
    mesh.name = 'fineTerrain';
    chunk.terrainGeo = geo;
    chunk.group.add(mesh);
    chunk.disposables.push(geo);
    yield 'terrain-mesh';
  }
  // deterministic content hash of a finished chunk (static content only: animated traffic, crowds and smoke excluded)
  function chunkHash(ch) {
    let h = 0x811c9dc5 >>> 0;
    const mixBytes = (u8) => { for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619) >>> 0; } };
    const mixArr = (a) => { if (a) mixBytes(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); };
    const f = new Float32Array(1), fb = new Uint8Array(f.buffer);
    const mixNum = (v) => { f[0] = v; mixBytes(fb); };
    let meshes = 0, verts = 0, inst = 0;
    const crowd = ch.crowd ? [ch.crowd.bodies, ch.crowd.heads] : [];
    ch.group.traverse(o => {
      if (o.isSprite || (o.userData && o.userData.dyn) || crowd.indexOf(o) >= 0) return;
      if (!o.isMesh) return;
      meshes++;
      mixNum(o.position.x); mixNum(o.position.y); mixNum(o.position.z); mixNum(o.rotation.x); mixNum(o.rotation.y); mixNum(o.rotation.z); mixNum(o.scale.x); mixNum(o.scale.y); mixNum(o.scale.z);
      const g = o.geometry;
      if (g && !chunkSys().res.isShared(g)) {
        ['position', 'normal', 'color', 'uv'].forEach(n => { const at = g.getAttribute(n); if (at) { mixArr(at.array); if (n === 'position') verts += at.count; } });
        if (g.index) mixArr(g.index.array);
      }
      if (o.isInstancedMesh) { inst += o.count; mixNum(o.count); mixArr(o.instanceMatrix.array); if (o.instanceColor) mixArr(o.instanceColor.array); }
    });
    return { hash: ('0000000' + h.toString(16)).slice(-8), meshes, verts, instances: inst };
  }
  function chClsStats() {
    const o = {};
    for (const k in _chCls) {
      const a = _chCls[k].slice().sort((x, y) => x - y), n = a.length, q = f => n ? +a[Math.min(n - 1, Math.ceil(f * n) - 1)].toFixed(2) : null;
      o[k] = { frames: n, avg: n ? +(a.reduce((x, y) => x + y, 0) / n).toFixed(2) : null, p95: q(0.95), max: n ? +a[n - 1].toFixed(2) : null };
    }
    return o;
  }
  window.__BR3D_CHUNKS = {
    statsLite() { return _chSys ? Object.assign(_chSys.sched.statsLite(), { loading: _chunkLoading }) : null; },
    stats() {
      if (!_chSys) return null;
      const S = _chSys;
      return Object.assign(S.sched.stats(), { built: worldChunks.size, window: _chWin, loading: _chunkLoading, loadTimedOut: _chLoadTimedOut,
        terrain: Object.assign({}, _chCount), resources: S.res.stats(), bufferPool: terrainBufferPoolStats(),
        regs: { treeChunks: treeChunks.length, distCull: distCull.length, smoke: smokePuffs.length, geometries: renderer.info.memory.geometries }, urgentFrames: _chUrgentFrames, byBudget: chClsStats(), budgets: { drive: CHUNK_BUDGET_MS, urgent: CHUNK_BUDGET_URGENT_MS, loading: CHUNK_BUDGET_LOADING_MS, unit: CHUNK_UNIT_MS } });
    },
    keys() { return Array.from(worldChunks.keys()); },
    keyAt(s) { const P = SEG_PLAN[segIndexAt(s)]; return P ? P.key : null; },
    plans() { return SEG_PLAN.map((P, i) => ({ i, key: P.key, sA: P.sA, sB: P.sB })); },
    built(key) { return worldChunks.has(key); },
    get pending() { return _chSys ? _chSys.sched.pending : 0; },
    hash(key) { const ch = worldChunks.get(key); return ch ? chunkHash(ch) : null; },
    hashSync(key) {   // reference build of the same chunk WITHOUT scheduler/workers (built, hashed, released)
      const ch0 = worldChunks.get(key); if (!ch0) return null;
      const ch = buildWorldChunk(ch0.pi, false); const r = chunkHash(ch); releaseChunkObj(ch); return r;   // diagnostic: do not populate/reorder the runtime geometry LRU
    },
    flush() { chunkSys().sched.flush(); },
    orphans() {   // registrations whose object is no longer in the scene (a leak if > 0 while nothing is being built)
      const inScene = o => { while (o) { if (o === scene) return true; o = o.parent; } return false; };
      return { pending: _chSys ? _chSys.sched.pending : 0, treeChunks: treeChunks.filter(im => !inScene(im)).length, distCull: distCull.filter(e => e.obj && !inScene(e.obj)).length, smoke: smokePuffs.filter(p => !inScene(p.spr)).length };
    },
    revision(reason) { return bumpChunkRevision(reason || 'test'); },   // test hook: the call rebuildRoute makes
    loadProgress() { return chunkLoadProgress(); },
    failWorker() { const S = chunkSys(); if (S.tw.w) S.tw.w.postMessage({ fail: 1 }); return S.tw.available; },   // test hook: crash the terrain worker
    failBuildOnce(key) { _chFailInject = key; },   // test hook: the next build of key throws on its first unit
    resetMetrics() { if (_chSys) { const m = _chSys.sched.m; ['frames', 'framesWithWork', 'units', 'busyMs', 'maxFrameMs', 'maxUnitMs', 'overBudgetFrames'].forEach(k => { m[k] = 0; }); m.maxUnitKind = ''; m.frameMs.length = 0; m.unitMs.length = 0; m.uploadMs.length = 0; m.worst.length = 0; m.chunkBusyMs.length = 0; m.completeMs.length = 0; m.byKind = Object.create(null); } _chUrgentFrames = 0; _chCls.drive.length = 0; _chCls.urgent.length = 0; _chCls.loading.length = 0; }
  };

  function applyVegetationQuality() {
    const q = GFX_PRESETS[save.gfx];
    const mul = _eff.vegMul;
    treeChunks.forEach(im => {
      im.count = Math.max(1, Math.floor(im.userData.full * q.trees * mul));
      if (im.userData.isTreePart) im.castShadow = q.treeShadows;
    });
  }

  const _vc = new THREE.Color();

  // Road Overbridges (4 along route)
  const robSites = [];
  [0.16, 0.42, 0.68, 0.89].forEach(u => {
    const s = _ju(u) * TRACK_LEN;
    robSites.push(s);
    getPointRight(s, _tmpP, _tmpT, _tmpR);
    const rob = new THREE.Group();
    rob.position.copy(_tmpP);
    rob.rotation.y = Math.atan2(_tmpT.x, _tmpT.z) + (_jflip() ? Math.PI : 0);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(38, 0.8, 7.5), concreteMat);
    deck.position.set(-2.6, 8.6, 0);
    const pier1 = new THREE.Mesh(new THREE.BoxGeometry(1.4, 8.6, 6.8), concreteMat);
    pier1.position.set(8.5, 4.3, 0);
    const pier2 = pier1.clone();
    pier2.position.x = -13.7;
    rob.add(deck, pier1, pier2);
    scene.add(rob);
  });

  // Animated Circling Bird Flocks
  const birdFlocks = [];
  for (let f = 0; f < 10; f++) {
    const u = (f + 0.5) / 10;
    getPointRight(u * TRACK_LEN, _tmpP, _tmpT, _tmpR);
    const fg = new THREE.Group();
    fg.position.set(_tmpP.x + rand(-40, 40), rand(24, 38), _tmpP.z + rand(-40, 40));
    const birds = [];
    for (let b = 0; b < 6; b++) {
      const bm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 0.28), darkMat);
      bm.position.set(Math.cos(b) * 4, rand(-1, 1), Math.sin(b) * 4);
      fg.add(bm);
      birds.push(bm);
    }
    scene.add(fg);
    fg.userData.noMerge = true;
    birdFlocks.push({ group: fg, birds, phase: f * 1.1 });
  }

  // ---- Static batching: merge thousands of small static meshes into few draw calls per 1.2 km cell ----
  function mergeStaticWorld() {
    scene.updateMatrixWorld(true);
    const skipTop = new Set([skyDome, groundMesh, horizonGroup, rainSystem, sunSprite, trackDynRoot]);
    const buckets = new Map();
    const toRemove = [];
    const sph = new THREE.Sphere();
    const matSig = (m) => m.userData.dyn ? m.uuid :
      [m.type, m.color ? m.color.getHex() : 0, m.map ? m.map.uuid : '-', m.side, m.transparent, m.opacity, m.vertexColors, m.blending].join('|');
    const sigMat = new Map();
    function visit(obj, blocked) {
      if (obj !== scene && (skipTop.has(obj) || obj.userData.noMerge)) blocked = true;
      if (!blocked && obj.isMesh && !obj.isInstancedMesh && !Array.isArray(obj.material) && obj.geometry && obj.geometry.attributes.position) {
        const g = obj.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        sph.copy(g.boundingSphere).applyMatrix4(obj.matrixWorld);
        if (sph.radius < 400) {
          const cell = Math.floor(sph.center.x / 1200) + ',' + Math.floor(sph.center.z / 1200);
          const sig = matSig(obj.material);
          if (!sigMat.has(sig)) sigMat.set(sig, obj.material);
          const key = cell + '#' + sig;
          if (!buckets.has(key)) buckets.set(key, { mat: sigMat.get(sig), items: [], cast: false, recv: false, renderOrder: obj.renderOrder });
          const bk = buckets.get(key);
          bk.items.push({ geo: g, m: obj.matrixWorld.clone() });
          bk.cast = bk.cast || obj.castShadow;
          bk.recv = bk.recv || obj.receiveShadow;
          toRemove.push(obj);
        }
      }
      obj.children.slice().forEach(c => visit(c, blocked));
    }
    visit(scene, false);
    toRemove.forEach(o => o.parent && o.parent.remove(o));
    let made = 0;
    buckets.forEach(bk => {
      const geo = mergeGeos(bk.items);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, bk.mat);
      mesh.castShadow = bk.cast;
      mesh.receiveShadow = true;
      mesh.renderOrder = bk.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      scene.add(mesh);
      registerCull(mesh, geo.boundingSphere.center, 5200 + geo.boundingSphere.radius);
      made++;
    });
    return { removed: toRemove.length, made };
  }

  // Distant village lights (only visible at night)
  {
    const pts = [];
    for (let i = 0; i < 420; i++) {
      const s = rand(0, TRACK_LEN);
      getPointRight(s, _tmpP, _tmpT, _tmpR);
      const side = Math.random() < 0.5 ? 1 : -1;
      const d = rand(120, 1600);
      const cx0 = _tmpP.x + _tmpR.x * side * d, cz0 = _tmpP.z + _tmpR.z * side * d;
      const n = randi(1, 5);
      for (let k = 0; k < n; k++) pts.push(cx0 + rand(-25, 25), rand(1.5, 4), cz0 + rand(-25, 25));
    }
    const vg = new THREE.BufferGeometry();
    vg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const vl = new THREE.Points(vg, makeGlowPointsMat(0xffc27a, 7));
    vl.frustumCulled = false;
    scene.add(vl);
  }

  // =========================================================================
  // 6. PROCEDURAL INDIAN RAILWAYS LIVERIES & VEHICLE BUILDER (15 TRAINS)
  // =========================================================================
  // VARIABLE TRACK GEOMETRY: mains everywhere, loops & yard sidings near stations
  // (built here so the station list and materials already exist)
  // =========================================================================
  // ---- Variable track layout: 2 mains through open country, loops join before
  // ---- stations, and the big junctions get wide multi-track yards ----
  let BIG_STATIONS = new Set();
  function rebuildBigStations() {
    BIG_STATIONS = new Set(stations.filter(st => (NET_DEGREE.get(st.id) || 0) >= 3 || st.term).map(st => st.idx));
    buildYardPlans();
    markCamBoxesDirty();
  }

  // ---- STAGE 2: per-route yard plans (ladders, ranges, occupancy) ----
  // Ladder path: a train leaves a main at the anchor, curves onto a 1-in-9
  // diagonal and curves off it onto its numbered track. All paths from one
  // anchor share the same diagonal, so a single visible ladder serves them all.
  function pathLen(A) { return A < 1e-3 ? 0 : Math.max(2 * LADDER_B, A / LADDER_K + LADDER_B); }
  function _ladderProfile(A, L, x) {
    if (x <= 0) return 0; if (x >= L) return A;
    const b = Math.min(LADDER_B, L / 2), k = A / (L - b);
    if (x < b) return k * x * x / (2 * b);
    if (x <= L - b) return k * b / 2 + k * (x - b);
    const r = L - x; return A - k * r * r / (2 * b);
  }
  function _ladderSlope(A, L, x) {
    if (x <= 0 || x >= L) return 0;
    const b = Math.min(LADDER_B, L / 2), k = A / (L - b);
    if (x < b) return k * x / b;
    if (x <= L - b) return k;
    return k * (L - x) / b;
  }
  function mainOf(off) { return Math.abs(off - MAIN_DN) < 0.6 ? MAIN_DN : (Math.abs(off - MAIN_UP) < 0.6 ? MAIN_UP : null); }
  function dirMain(d) { return d > 0 ? MAIN_UP : MAIN_DN; }
  function trackNoAt(st, off) { return st.yard.offs.findIndex(o => Math.abs(o - off) < 0.6) + 1; }
  function yardAnchor(st, m, e) { return st.s + e * (m === MAIN_UP ? st.yard.E.up : st.yard.E.dn); }
  // path between main m (at station end e) and yard offset o, as a lane transition
  function ladderEntry(st, m, e, o) { const sA = yardAnchor(st, m, e), L = pathLen(Math.abs(o - m)); return { from: m, to: o, s0: sA, s1: sA - e * L }; }
  function ladderExit(st, m, e, o) { const sA = yardAnchor(st, m, e), L = pathLen(Math.abs(o - m)); return { from: o, to: m, s0: sA - e * L, s1: sA }; }
  let YARD_OFFS = [MAIN_DN, MAIN_UP];
  const _laneRanges = new Map();
  // ---- UPDATE-01 I01: station layout groups ----
  // v4.3: every numbered yard track of a big station fanned into BOTH mains at
  // both throats, so 6-10 tracks visibly collapsed to 2 right at the platform end.
  // Now each big station end gets a deterministic (per station id) layout group:
  //   * the outermost yard track on one side CONTINUES past the throat as a goods
  //     / third line, slews in to +5.2 (UP side) or -10.4 (DN side) — the slots the
  //     line OHE masts (+8.1 / -13.3) were always dimensioned for — and either runs
  //     on to the next station (joining that station's own corridor) or REJOINS its
  //     main through a separate turnout 0.6-2.5 km out (passenger / freight loop);
  //   * junctions / termini add a non-electrified BRANCH that curves away to a
  //     fictional two-road goods shed;
  //   * small stations (3 tracks) keep their simple loop.
  // Routable platform paths (ladderEntry/Exit, occupancy, grants) are unchanged.
  var CORR = { items: [], pieces: [], outer: [], foot: [], branches: [], ranges: new Map(), owned: new Map() };
  var CORR_UP = MAIN_UP + 5.2, CORR_DN = MAIN_DN - 5.2;
  const _cP = new THREE.Vector3(), _cT = new THREE.Vector3(), _cR = new THREE.Vector3();
  function _corrBlocked(a, b, outer) {
    if (a > b) { const t = a; a = b; b = t; }
    if (a < 300 || b > TRACK_LEN - 300) return true;
    for (const R of RELIEF) {
      if (R.kind === 'tunnel' && b > R.sc - R.A - 110 && a < R.sc + R.A + 110) return true;
      if ((outer || R.kind === 'side') && b > R.sc - R.A - 40 && a < R.sc + R.A + 40) return true;
    }
    for (const x of BRIDGE_SITES) { const _bh = ENV ? ENV.bridgeHalf(x) + 60 : 180; if (b > x - _bh && a < x + _bh) return true; }
    for (const c of crossings) if (b > c.s - 70 && a < c.s + 70) return true;
    for (const u of [0.16, 0.42, 0.68, 0.89]) { const x = _ju(u) * TRACK_LEN; if (b > x - 60 && a < x + 60) return true; }
    return false;
  }
  function _corrFirstBlock(a, b) {
    const d = Math.sign(b - a) || 1;
    for (let q = a; (b - q) * d > 0; q += d * 20) if (_corrBlocked(q, q + d * 20, false)) return q;
    return null;
  }
  function _transPts(sA, d, from, to, x0, x1) {
    const A = Math.abs(to - from), L = pathLen(A), sg = Math.sign(to - from) || 1;
    const out = [], n = Math.max(2, Math.ceil((x1 - x0) / 2.5));
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n;
      out.push({ s: sA + d * x, off: from + sg * _ladderProfile(A, L, x), slope: d * sg * _ladderSlope(A, L, x) });
    }
    return out;
  }
  function _straightPts(s0, s1, off) {
    const out = [], n = Math.max(2, Math.ceil(Math.abs(s1 - s0) / 2.5));
    for (let i = 0; i <= n; i++) out.push({ s: s0 + (s1 - s0) * i / n, off, slope: 0 });
    return out;
  }
  // another part of the (compactly drawn) network must not pass under a branch
  function _selfClear(sv, off) {
    getPointRight(clamp(sv, 0, TRACK_LEN), _cP, _cT, _cR);
    const rr = distToRoute2Du(_cP.x + _cR.x * off, _cP.z + _cR.z * off);
    return !(Math.abs(rr.u * TRACK_LEN - sv) > 900 && rr.d < Math.abs(off) + 40);
  }
  function _footAdd(pts, half) {
    for (let i = 0; i < pts.length; i += 12) {
      const seg = pts.slice(i, i + 13);
      let a = Infinity, b = -Infinity, lo = Infinity, hi = -Infinity;
      seg.forEach(p => { a = Math.min(a, p.s); b = Math.max(b, p.s); lo = Math.min(lo, p.off); hi = Math.max(hi, p.off); });
      _footPush({ a, b, lo: lo - half, hi: hi + half });
    }
  }
  const CORR_FB = 250, _footIdx = new Map();
  function _footPush(f) {
    CORR.foot.push(f);
    for (let k = Math.floor(f.a / CORR_FB); k <= Math.floor(f.b / CORR_FB); k++) (_footIdx.get(k) || _footIdx.set(k, []).get(k)).push(f);
  }
  function planCorridors() {
    CORR.items.length = 0; CORR.pieces.length = 0; CORR.outer.length = 0; CORR.foot.length = 0; CORR.branches.length = 0;
    CORR.ranges.clear(); CORR.owned.clear(); _footIdx.clear();
    const addRange = (o, a, b, own) => {
      if (a > b) { const t = a; a = b; b = t; }
      if (b - a < 1) return;
      (CORR.ranges.get(o) || CORR.ranges.set(o, []).get(o)).push([a, b]);
      if (own) (CORR.owned.get(o) || CORR.owned.set(o, []).get(o)).push([a, b]);
    };
    const runs = { '1': [], '-1': [] };
    stations.forEach((st, i) => {
      const Y = st.yard; if (!Y || Y.n < 4) return;           // small stations stay small
      const big = Y.n >= 6;
      [-1, 1].forEach(e => {
        if (!Y.endOk[e]) return;
        const rng = mulberry32(hashStr('lay:' + st.id + ':' + e));
        if (!(rng() < (big ? 0.85 : 0.5))) return;
        const sides = (Y.n >= 8 && rng() < 0.35) ? [1, -1] : [rng() < 0.55 ? 1 : -1];
        sides.forEach(sd => {
          const F = sd > 0 ? Y.offs[Y.n - 1] : Y.offs[0], c = sd > 0 ? CORR_UP : CORR_DN, m = sd > 0 ? MAIN_UP : MAIN_DN;
          const rs = laneRangesFor(F).find(r => st.s >= r[0] - 1 && st.s <= r[1] + 1);
          if (!rs) return;
          const sF = e > 0 ? rs[1] : rs[0];
          const sT0 = st.s + e * (Y.Emax + 95), Lt = pathLen(Math.abs(F - c)), sT1 = sT0 + e * Lt;
          const nb = stations[i + e];
          const sLim = nb && nb.yard ? nb.s - e * (nb.yard.Emax + 140) : (e > 0 ? TRACK_LEN - 320 : 320);
          const Lr = pathLen(Math.abs(c - m));
          const gap = (sLim - sT1) * e;
          if (gap < 300 + Lr) return;
          if (_corrBlocked(sF, sT1, true)) return;
          let want = (big && gap < 6500 && rng() < 0.6) ? gap - Lr : Math.min(gap - Lr, (big ? 700 : 450) + rng() * (big ? 1800 : 700));
          const blk = _corrFirstBlock(sT1, sT1 + e * (want + Lr));
          if (blk != null) want = (blk - sT1) * e - Lr - 60;
          if (want < 250) return;
          const it = { st, e, sd, F, c, m, sF, sT0, sT1, Lt, Lr, sLim, sR0: sT1 + e * want, rejoin: true, cLane: true, kind: big ? 'goods line' : 'loop' };
          CORR.items.push(it);
          runs[sd].push(it);
        });
      });
    });
    // corridors of neighbouring stations on the same side meet -> one continuous line
    [1, -1].forEach(sd => {
      const R = runs[sd].sort((x, y) => x.sT1 - y.sT1);
      for (let k = 0; k + 1 < R.length; k++) {
        const A = R[k], B = R[k + 1];
        if (A.e === 1 && B.e === -1 && B.st.idx === A.st.idx + 1 && B.sT1 - A.sT1 < 7000 && _corrFirstBlock(A.sT1, B.sT1) == null) {
          A.sR0 = B.sT1; A.rejoin = false; A.kind = 'through line'; A.joins = B.st.id;
          B.cLane = false; B.rejoin = false; B.kind = 'through line';
        }
      }
    });
    CORR.items.forEach(it => {
      const { st, e, F, c, m } = it;
      addRange(F, it.sF, it.sT0, true);
      CORR.outer.push({ st, e, a: Math.min(it.sF, it.sT1), b: Math.max(it.sF, it.sT1), lo: Math.min(F, c, MAIN_DN), hi: Math.max(F, c, MAIN_UP) });
      const tp = _transPts(it.sT0, e, F, c, 0, it.Lt);
      CORR.pieces.push({ kind: 'slew', pts: tp, elec: true });
      _footAdd(_straightPts(it.sF, it.sT0, F), 4.2); _footAdd(tp, 4.2);
      if (it.cLane) {
        addRange(c, it.sT1, it.sR0, true);
        _footAdd(_straightPts(it.sT1, it.sR0, c), 2.6);
        if (it.rejoin) {
          const rp = _transPts(it.sR0, e, c, m, 0, it.Lr);
          CORR.pieces.push({ kind: 'rejoin', pts: rp, elec: true, turnout: { s: it.sR0 + e * it.Lr, off: m, e } });
          _footAdd(rp, 2.6);
        }
      }
    });
    // junction / terminus branch to a fictional goods shed (one per station)
    const done = new Set();
    CORR.items.forEach(it => {
      const st = it.st, deg = NET_DEGREE.get(st.id) || 0;
      if (done.has(st.idx) || !(deg >= 3 || st.term) || st.yard.n < 6) return;
      const rB = mulberry32(hashStr('br:' + st.id + ':' + it.e));
      if (rB() > 0.8) return;
      const e = it.e, sd = it.sd, F = it.F;
      const Lat = 40 + rB() * 20, Fb = F + sd * Lat;
      if (Math.abs(Fb) + 5.2 + 9 > 96) return;              // parallel road runs at 118 m
      const sB0 = it.sF + e * 40, Lb = pathLen(Lat), sB1 = sB0 + e * Lb, Lp = 170 + rB() * 70, sEnd = sB1 + e * Lp;
      if ((it.sLim - sEnd) * e < 60 || _corrBlocked(sB0, sEnd, true)) return;
      const curve = _transPts(sB0, e, F, Fb, 0, Lb);
      const r1 = _straightPts(sB1, sEnd, Fb);
      const sS = sB1 + e * 20, Ls = pathLen(5.2), F2 = Fb + sd * 5.2;
      const r2a = _transPts(sS, e, Fb, F2, 0, Ls), r2b = _straightPts(sS + e * Ls, sEnd, F2);
      const all = curve.concat(r1, r2a, r2b);
      for (let k = 0; k < all.length; k += 8) if (!_selfClear(all[k].s, all[k].off + sd * 8)) return;
      done.add(st.idx);
      [curve, r1, r2a, r2b].forEach(pts => CORR.pieces.push({ kind: 'branch', pts, elec: false }));
      CORR.pieces[CORR.pieces.length - 4].turnout = { s: sB0, off: F, e };
      CORR.pieces[CORR.pieces.length - 2].turnout = { s: sS, off: Fb, e };
      CORR.branches.push({ st, e, sd, sB0, sEnd, Fb, F2, shed: { s: sEnd - e * 38, off: Fb + sd * 2.6, len: 66, w: 13.5 } });
      all.forEach(() => 0);
      _footAdd(all, 4.5);
      _footPush({ a: Math.min(sEnd - e * 75, sEnd + e * 6), b: Math.max(sEnd - e * 75, sEnd + e * 6), lo: Math.min(Fb, F2) - 9, hi: Math.max(Fb, F2) + 9 });
      it.branch = true;
    });
    // merge into the lane system
    CORR.ranges.forEach((rs, o) => {
      let key = null;
      for (const k of YARD_OFFS) if (Math.abs(k - o) < 0.01) key = k;
      if (key === null) { YARD_OFFS.push(o); key = o; _laneRanges.set(o, []); }
      const all = (_laneRanges.get(key) || []).concat(rs).sort((x, y) => x[0] - y[0]);
      const merged = [];
      all.forEach(r => { const L = merged[merged.length - 1]; if (L && r[0] <= L[1] + 0.5) L[1] = Math.max(L[1], r[1]); else merged.push([r[0], r[1]]); });
      _laneRanges.set(key, merged);
    });
    YARD_OFFS.sort((a, b) => a - b);
  }
  function corrOwnedAt(off, sv, pad) {
    for (const [k, rs] of CORR.owned) if (Math.abs(k - off) < 0.01) for (const r of rs) if (sv >= r[0] - pad && sv <= r[1] + pad) return true;
    return false;
  }
  function corrFootAt(sv, off, pad) {
    for (let k = Math.floor((sv - pad) / CORR_FB); k <= Math.floor((sv + pad) / CORR_FB); k++) {
      const arr = _footIdx.get(k); if (!arr) continue;
      for (const f of arr) if (sv >= f.a - pad && sv <= f.b + pad && off >= f.lo - pad && off <= f.hi + pad) return true;
    }
    return false;
  }
  function corrOuterAt(sv, pad) {
    for (const o of CORR.outer) if (sv >= o.a - pad && sv <= o.b + pad) return o;
    return null;
  }
  // nearest non-electrified branch rail centre near (s, off): masts must clear it
  function corrBranchNear(sv, off, r) {
    for (const p of CORR.pieces) {
      if (p.elec) continue;
      const a = Math.min(p.pts[0].s, p.pts[p.pts.length - 1].s), b = Math.max(p.pts[0].s, p.pts[p.pts.length - 1].s);
      if (sv < a - 3 || sv > b + 3) continue;
      for (const q of p.pts) if (Math.abs(q.s - sv) < 3 && Math.abs(q.off - off) < r) return true;
    }
    return false;
  }
  function buildYardPlans() {
    const offSet = new Set([MAIN_DN, MAIN_UP]);
    _laneRanges.clear();
    stations.forEach(st => {
      const L = yardLayoutFor(st);
      const lmax = m => Math.max(...L.offs.map(o => pathLen(Math.abs(o - m))));
      const E = { up: L.P + lmax(MAIN_UP), dn: L.P + lmax(MAIN_DN) };
      const Emax = Math.max(E.up, E.dn) + 5;
      const old = st.yard;
      st.yard = Object.assign({}, L, {
        occ: (old && old.n === L.n) ? old.occ : new Array(L.n + 1).fill(null),
        E, Emax, lo: st.s - Emax, hi: st.s + Emax,
        endOk: { '-1': st.s - Emax - 70 > 20, '1': st.s + Emax + 70 < TRACK_LEN - 20 },
        turnouts: []
      });
      L.offs.forEach(o => offSet.add(o));
    });
    YARD_OFFS = Array.from(offSet).sort((a, b) => a - b);
    // where each yard (non-main) track physically exists
    YARD_OFFS.forEach(o => {
      if (mainOf(o) !== null) { _laneRanges.set(o, [[0, TRACK_LEN]]); return; }
      const rs = [];
      stations.forEach(st => {
        const Y = st.yard; if (!Y.offs.some(x => Math.abs(x - o) < 0.01)) return;
        let a, b;
        if (Y.endOk['-1']) a = Math.min(...[MAIN_UP, MAIN_DN].map(m => yardAnchor(st, m, -1) + pathLen(Math.abs(o - m))));
        else a = Math.max(0, Y.lo - 10);
        if (Y.endOk['1']) b = Math.max(...[MAIN_UP, MAIN_DN].map(m => yardAnchor(st, m, 1) - pathLen(Math.abs(o - m))));
        else b = Math.min(TRACK_LEN, Y.hi + 10);
        rs.push([Math.max(0, a), Math.min(TRACK_LEN, b)]);
      });
      rs.sort((x, y) => x[0] - y[0]);
      _laneRanges.set(o, rs);
    });
    planCorridors();
  }
  function laneRangesFor(off) {
    const r = _laneRanges.get(off);
    if (r) return r;
    for (const [k, v] of _laneRanges) if (Math.abs(k - off) < 0.01) return v;
    return [];
  }
  function laneActiveAt(off, sv) {
    if (mainOf(off) !== null && Math.abs(off - mainOf(off)) < 0.01) return true;
    const rs = laneRangesFor(off);
    for (let i = 0; i < rs.length; i++) if (sv >= rs[i][0] && sv <= rs[i][1]) return true;
    return false;
  }
  function laneOffsetsAt(sv) { return YARD_OFFS.filter(o => laneActiveAt(o, sv)); }
  function stationZoneAt(s, pad) {
    for (const st of stations) { const Y = st.yard; if (Y && s >= Y.lo - pad && s <= Y.hi + pad) return st; }
    return null;
  }
  function yardEnvelopeAt(s, pad) {
    const st = stationZoneAt(s, pad || 0);
    const co = corrOuterAt(s, pad || 0);
    if (st) {
      if (co) return { lo: Math.min(st.yard.offs[0], co.lo), hi: Math.max(st.yard.offs[st.yard.n - 1], co.hi), st };
      return { lo: st.yard.offs[0], hi: st.yard.offs[st.yard.n - 1], st };
    }
    return co ? { lo: co.lo, hi: co.hi, st: co.st } : null;
  }
  // is a lateral position part of a station yard (tracks, platforms, building)?
  function inYardBand(s, off, pad) {
    if (CORR.foot.length && corrFootAt(s, off, pad || 0)) return true;
    const st = stationZoneAt(s, pad || 0); if (!st) return false;
    const Y = st.yard, p = pad || 0;
    const nearPf = Math.abs(s - st.s) < Y.P + 40;
    const lo = Y.offs[0] - (nearPf ? Math.max(16, U6_BANDS.get(st.id || st.en) || 16) : 4.5) - p, hi = Y.offs[Y.n - 1] + (nearPf ? 6.5 : 4.5) + p;
    return off >= lo && off <= hi;
  }
  rebuildBigStations();
  buildEndStops();
  buildAllBoards();
  buildOhe(); // after stations exist: loop/siding wires gate via laneRangesFor
  buildCess();
  YARD_OFFS.forEach(off => buildBallastRibbon(off, mainOf(off) !== null ? 3.8 : 3.6));

  // Steel Rails — variable layout: mains run end to end, loops & yard sidings
  // exist only around stations, exactly matching the ballast and sleepers
  function buildTrackRails(offsetSide) {
    const gaugeHalf = 0.838;
    const geos = [];
    // ROOT-CAUSE FIX: rails were 42 m tube pieces (up to ~0.85 m off the
    // sleepers on a 260 m curve). Now a swept 5-sided profile whose rings sit
    // EXACTLY on the track at curvature-adaptive spacing (≤ 1.5 cm chord error).
    const bedRuns = [];
    const SIDES = 5, RAD = 0.065;
    laneRangesFor(offsetSide).forEach(([r0, r1]) => {
      const sv = trackSList(Math.max(0, r0), Math.min(TRACK_LEN, r1), 0.03, 42, 1.0);   // 3 cm on a 6.5 cm-radius rail head
      bedRuns.push({ off: offsetSide, sv });
      [-gaugeHalf, gaugeHalf].forEach(gOff => {
        const pos = new Float32Array(sv.length * SIDES * 3), nor = new Float32Array(sv.length * SIDES * 3), uv = new Float32Array(sv.length * SIDES * 2);
        const idx = [];
        for (let i = 0; i < sv.length; i++) {
          getPointRight(sv[i], _tmpP, _tmpT, _tmpR);
          const cx = _tmpP.x + _tmpR.x * (offsetSide + gOff), cz = _tmpP.z + _tmpR.z * (offsetSide + gOff);
          for (let k = 0; k < SIDES; k++) {
            const a = (k / SIDES) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            const o = (i * SIDES + k) * 3;
            pos[o] = cx + _tmpR.x * ca * RAD; pos[o + 1] = 0.28 + sa * RAD; pos[o + 2] = cz + _tmpR.z * ca * RAD;
            nor[o] = _tmpR.x * ca; nor[o + 1] = sa; nor[o + 2] = _tmpR.z * ca;
            uv[(i * SIDES + k) * 2] = k / SIDES; uv[(i * SIDES + k) * 2 + 1] = sv[i] / 4;
            if (i < sv.length - 1) {
              const a0 = i * SIDES + k, a1 = i * SIDES + ((k + 1) % SIDES), b0 = a0 + SIDES, b1 = a1 + SIDES;
              idx.push(a0, b0, a1, a1, b0, b1);
            }
          }
        }
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        rg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        rg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        rg.setIndex(idx);
        geos.push(rg);
      });
    });
    if (!geos.length) return;
    // indexed merge (shared ring vertices)
    let nv = 0, ni = 0;
    geos.forEach(q => { nv += q.attributes.position.count; ni += q.index.count; });
    const mp = new Float32Array(nv * 3), mn = new Float32Array(nv * 3), mu = new Float32Array(nv * 2), mi = new Uint32Array(ni);
    let ov = 0, oi = 0;
    geos.forEach(q => {
      mp.set(q.attributes.position.array, ov * 3); mn.set(q.attributes.normal.array, ov * 3); mu.set(q.attributes.uv.array, ov * 2);
      const ia = q.index.array; for (let k = 0; k < ia.length; k++) mi[oi + k] = ia[k] + ov;
      ov += q.attributes.position.count; oi += ia.length; q.dispose();
    });
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    railGeo.setAttribute('normal', new THREE.BufferAttribute(mn, 3));
    railGeo.setAttribute('uv', new THREE.BufferAttribute(mu, 2));
    railGeo.setIndex(new THREE.BufferAttribute(mi, 1));
    railGeo.computeBoundingSphere();
    const railMesh = new THREE.Mesh(railGeo, steelMat);
    railMesh.userData.bedRuns = bedRuns;
    railMesh.userData.bedLayer = 'rails';
    railMesh.matrixAutoUpdate = false;
    dynTrackMesh(railMesh, true);
  }
  YARD_OFFS.forEach(off => buildTrackRails(off));

  // Instanced PSC Concrete Sleepers — split into 400 m chunks with distance culling
  const sleeperSpacing = 0.65;
  const sleeperGeo = new THREE.BoxGeometry(2.65, 0.17, 0.25);
  {
    // slight taper towards the ends like real PSC sleepers
    const sp = sleeperGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      if (sp.getY(i) > 0) sp.setZ(i, sp.getZ(i) * 0.75);
    }
    sleeperGeo.computeVertexNormals();
  }
  const sleeperTex = makeTex(128, 32, (ctx, w, h) => {
    ctx.fillStyle = '#9a958c'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) {
      const sh = randi(120, 175);
      ctx.fillStyle = `rgba(${sh},${sh - 3},${sh - 8},0.6)`;
      ctx.fillRect(rand(0, w), rand(0, h), 1.5, 1.5);
    }
    ctx.fillStyle = '#3f3a36'; ctx.fillRect(22, 0, 9, h); ctx.fillRect(w - 31, 0, 9, h); // rail-seat pads/clips
  });
  const sleeperMat = new THREE.MeshLambertMaterial({ map: sleeperTex });
  const SLEEPER_CHUNK = 400;
  const sleeperChunks = [];
  function buildSleepers() {
  for (let c0 = 0; c0 < TRACK_LEN; c0 += SLEEPER_CHUNK) {
    const nPer = Math.floor(Math.min(SLEEPER_CHUNK, TRACK_LEN - c0) / sleeperSpacing);
    if (nPer <= 0) continue;
    const mats = [];
    const c1 = c0 + nPer * sleeperSpacing;
    YARD_OFFS.forEach(trackOff => {
      const rs = laneRangesFor(trackOff);
      if (!rs.some(([a, b]) => b >= c0 && a <= c1)) return;   // fast reject: no yard track in this chunk
      for (let i = 0; i < nPer; i++) {
        const s = c0 + i * sleeperSpacing;
        if (!laneActiveAt(trackOff, s)) continue;
        getPointRight(s, _tmpP, _tmpT, _tmpR);
        dummy.position.set(_tmpP.x + _tmpR.x * trackOff, 0.2, _tmpP.z + _tmpR.z * trackOff);
        dummy.rotation.set(0, Math.atan2(_tmpT.x, _tmpT.z), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mats.push(dummy.matrix.clone());
      }
    });
    if (!mats.length) continue;
    const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, mats.length);
    let k = 0;
    mats.forEach(mm => inst.setMatrixAt(k++, mm));
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    getPointRight(c0 + SLEEPER_CHUNK / 2, _tmpP, _tmpT, _tmpR);
    inst.__dynTrack = true;
    dynTrackMesh(inst, false);
    registerCull(inst, _tmpP, 900);
    sleeperChunks.push(inst);
  }
  }
  buildSleepers();


  // =========================================================================
  function drawCoachWindows(ctx, startX, endX, y, count) {
    const step = (endX - startX) / count;
    for (let i = 0; i < count; i++) {
      const wx = startX + i * step + 10;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(wx, y, step - 22, 46);
      ctx.fillStyle = 'rgba(147,197,253,0.35)';
      ctx.fillRect(wx + 4, y + 4, step - 30, 18);
    }
  }

  // 1. WAP-4 Express Loco
  const locoSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, 128, w, 46);
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 118, w, 10);
    ctx.fillStyle = '#dc2626'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('INDIAN RAILWAYS   भारतीय रेल', w / 2, 74);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 26px monospace';
    ctx.fillText('WAP-4   30245', w / 2, 160);
  });
  const locoFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, 128, w, 52);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(34, 46, 78, 52); ctx.fillRect(144, 46, 78, 52);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 26px monospace'; ctx.textAlign = 'center';
    ctx.fillText('30245', w / 2, 163);
  });

  // 2. ICF Blue Express Coach
  const coachSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1d4f9e'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#bae6fd'; ctx.fillRect(0, 62, w, 66);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 146, w, 10);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('भारतीय रेल   INDIAN RAILWAYS', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 72, 11);
  });

  // 3. WAP-7 & LHB Rajdhani / Pantry
  const wap7Side = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f1f5f9'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b91c1c'; ctx.fillRect(0, 122, w, 52);
    ctx.fillStyle = '#1e293b'; ctx.font = 'bold 32px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('WAP-7   भारतीय रेल   37112', w / 2, 82);
  });
  const wap7Front = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f1f5f9'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b91c1c'; ctx.fillRect(0, 122, w, 56);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(36, 44, 76, 52); ctx.fillRect(144, 44, 76, 52);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px monospace'; ctx.textAlign = 'center';
    ctx.fillText('WAP-7', w / 2, 158);
  });
  const lhbSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(0, 58, w, 74);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });
  const rajdhaniSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b91c1c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e2e8f0'; ctx.fillRect(0, 58, w, 72);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 134, w, 8);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('RAJDHANI EXPRESS   राजधानी एक्सप्रेस', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });
  const pantrySide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ea580c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(0, 62, w, 66);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('PANTRY CAR   पैन्ट्री कार', w / 2, 42);
    drawCoachWindows(ctx, 90, w - 90, 72, 9);
  });

  // 4. Vande Bharat Trainset
  const vandeSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1d4ed8'; ctx.fillRect(0, 64, w, 68);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(50, 70, w - 100, 54);
    ctx.fillStyle = '#1d4ed8'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('VANDE BHARAT EXPRESS   वन्दे भारत', w / 2, 44);
  });
  const vandeFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(28, 42, w - 56, 66);
    ctx.fillStyle = '#1d4ed8'; ctx.fillRect(0, 130, w, 46);
    ctx.fillStyle = '#ff9933'; ctx.fillRect(0, 176, w, 14);
  });

  // 5. WAG-9 Freight & BOXN Wagons
  const wag9Side = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b5e20'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fdd835'; ctx.fillRect(0, 132, w, 34);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('WAG-9  ·  भारतीय रेल  ·  31521', w / 2, 84);
  });
  const wag9Front = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b5e20'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fdd835'; ctx.fillRect(0, 132, w, 42);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(36, 44, 76, 52); ctx.fillRect(144, 44, 76, 52);
    ctx.fillStyle = '#111827'; ctx.font = 'bold 24px monospace'; ctx.textAlign = 'center';
    ctx.fillText('31521', w / 2, 162);
  });
  const boxnSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8d6e63'; ctx.fillRect(0, 20, w, h - 20);
    ctx.strokeStyle = '#5d4037'; ctx.lineWidth = 6;
    for (let x = 40; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 20); ctx.lineTo(x, h); ctx.stroke(); }
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 30px monospace'; ctx.textAlign = 'center';
    ctx.fillText('BOXN   41024   INDIAN RAILWAYS', w / 2, 140);
  });
  const boxnFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8d6e63'; ctx.fillRect(0, 20, w, h - 20);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 26px monospace'; ctx.textAlign = 'center';
    ctx.fillText('BOXN', w / 2, 140);
  });

  // 6. MEMU Local
  const emuSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#eceff1'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d84315'; ctx.fillRect(0, 130, w, 36);
    ctx.fillStyle = '#f9a825'; ctx.fillRect(0, 166, w, 18);
    ctx.fillStyle = '#1e293b'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('MEMU LOCAL   मेमू लोकल', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 62, 11);
  });
  const emuFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#eceff1'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d84315'; ctx.fillRect(0, 130, w, 46);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(36, 44, 76, 52); ctx.fillRect(144, 44, 76, 52);
  });

  // 7. Shatabdi Express
  const wap5Side = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 126, w, 48);
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 118, w, 8);
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('WAP-5   SHATABDI   30088', w / 2, 82);
  });
  const wap5Front = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 126, w, 52);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(36, 44, 76, 52); ctx.fillRect(144, 44, 76, 52);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px monospace'; ctx.textAlign = 'center';
    ctx.fillText('WAP-5', w / 2, 160);
  });
  const shatabdiSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e2e8f0'; ctx.fillRect(0, 56, w, 76);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 136, w, 8);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('SHATABDI EXPRESS   शताब्दी एक्सप्रेस', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });

  // 8. Duronto Express
  const durontoSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fef08a'; ctx.fillRect(0, 56, w, 76);
    ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 148, w, 24);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('DURONTO EXPRESS   दुरंतो एक्सप्रेस', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });

  // 9. Tejas Express
  const tejasSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ea580c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 56, w, 78);
    ctx.fillStyle = '#7f1d1d'; ctx.fillRect(0, 150, w, 26);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('TEJAS EXPRESS   तेजस एक्सप्रेस', w / 2, 42);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });

  // 10. Garib Rath Express
  const garibSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#166534'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 134, w, 38);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('GARIB RATH EXPRESS   गरीब रथ', w / 2, 44);
    drawCoachWindows(ctx, 70, w - 70, 68, 12);
  });

  // 11. Humsafar Express
  const humsafarSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1e3a8a'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eab308'; ctx.fillRect(0, 136, w, 46);
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(0, 56, w, 12);
    ctx.fillStyle = '#fde047'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('HUMSAFAR EXPRESS   हमसफर एक्सप्रेस', w / 2, 44);
    drawCoachWindows(ctx, 70, w - 70, 74, 11);
  });

  // 12. WDM-3A ALCO Diesel
  const wdm3aSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ea580c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(0, 110, w, 48);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 195, w, 24);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('WDM-3A  ·  ALCO DIESEL  ·  भारतीय रेल', w / 2, 74);
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 26px monospace';
    ctx.fillText('16542  GOMOH SHED', w / 2, 144);
  });
  const wdm3aFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ea580c'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(0, 110, w, 52);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(36, 44, 76, 52); ctx.fillRect(144, 44, 76, 52);
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 26px monospace'; ctx.textAlign = 'center';
    ctx.fillText('16542', w / 2, 146);
  });

  // 13. WP Heritage Steam
  const steamSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 165, w, 34);
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 155, w, 8);
    ctx.fillStyle = '#ffd94d'; ctx.font = 'bold 30px serif'; ctx.textAlign = 'center';
    ctx.fillText('WP 7200  ·  HERITAGE STEAM  ·  भारतीय रेल', w / 2, 92);
  });
  const steamFront = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 165, w, 40);
    ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(w / 2, 100, 48, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111827'; ctx.font = 'bold 24px serif'; ctx.textAlign = 'center';
    ctx.fillText('WP 7200', w / 2, 108);
  });

  // 14. Amrit Bharat Express
  const amritSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#475569'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f97316'; ctx.fillRect(0, 134, w, 58);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 126, w, 8);
    ctx.fillStyle = '#ffedd5'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('AMRIT BHARAT EXPRESS   अमृत भारत', w / 2, 44);
    drawCoachWindows(ctx, 70, w - 70, 70, 11);
  });

  // 15. Double-Decker UDAY & Maharajas' Express
  const udaySide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ea580c'; ctx.fillRect(0, 116, w, 24);
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('UDAY DOUBLE DECKER   उदय एक्सप्रेस', w / 2, 26);
    drawCoachWindows(ctx, 70, w - 70, 42, 11);
    drawCoachWindows(ctx, 70, w - 70, 152, 11);
  });
  const maharajaSide = makeTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#7f1d1d'; ctx.fillRect(0, 145, w, 56);
    ctx.fillStyle = '#d97706'; ctx.fillRect(0, 136, w, 9);
    ctx.fillStyle = '#7f1d1d'; ctx.font = 'bold 24px serif'; ctx.textAlign = 'center';
    ctx.fillText("MAHARAJAS' EXPRESS   महाराजा एक्सप्रेस", w / 2, 44);
    drawCoachWindows(ctx, 70, w - 70, 72, 10);
  });

  // AI Container Freight Texture
  const containerTex = makeTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0369a1'; ctx.fillRect(0, 0, w / 2, h);
    ctx.fillStyle = '#b45309'; ctx.fillRect(w / 2, 0, w / 2, h);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('CONCOR', w * 0.25, 135);
    ctx.fillText('INDIAN RAIL', w * 0.75, 135);
  });

  // ---- Night window glow: derive an emissive mask from each livery's dark window panes ----
  const windowMaskCache = new Map();
  const coachGlowMats = [];
  const NO_GLOW_TEX = new Set([boxnSide, containerTex, wag9Side]);
  function getWindowMask(tex) {
    if (windowMaskCache.has(tex)) return windowMaskCache.get(tex);
    let mask = null;
    try {
      const src = tex.image;
      const c = document.createElement('canvas');
      c.width = src.width; c.height = src.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(src, 0, 0);
      const img = ctx.getImageData(0, 0, c.width, c.height);
      const d = img.data;
      let hits = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const d1 = Math.abs(r - 15) + Math.abs(g - 23) + Math.abs(b - 42);
        const d2 = Math.abs(r - 61) + Math.abs(g - 84) + Math.abs(b - 116);
        const on = d1 < 22 || d2 < 26;
        // keep only window-height band (avoid lettering near the bottom)
        const y = Math.floor((i / 4) / c.width);
        const ok = on && y > c.height * 0.12 && y < c.height * 0.72;
        d[i] = ok ? 255 : 0; d[i + 1] = ok ? 205 : 0; d[i + 2] = ok ? 140 : 0; d[i + 3] = 255;
        if (ok) hits++;
      }
      ctx.putImageData(img, 0, 0);
      if (hits > 500) {
        mask = new THREE.CanvasTexture(c);
        mask.encoding = THREE.sRGBEncoding;
      }
    } catch (e) { mask = null; }
    windowMaskCache.set(tex, mask);
    return mask;
  }

  // Shared train part assets
  // UPDATE-01 I02: wheels (r 0.46, centre 0.46 in vehicle space) used to sit with
  // their tread at y 0 — 0.345 m below the rail head (rail centre 0.28 + r 0.065),
  // so bodies looked sunk and the floor was BELOW the 1.05 m platform. Every
  // vehicle (player, AI, stabled) now rides at RIDE_Y: tread on the rail head,
  // body floor 0.2 m above the platform, roof 3.8 m above rail. Cameras use the
  // same constant; the pantograph rise is scaled to meet the 5.55 m contact wire.
  const RIDE_Y = 0.345, PANTO_UP = (5.55 - (3.95 + 0.345)) / 1.635;
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.14, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3c, metalness: 0.75, roughness: 0.45 });
  const axleGeo = new THREE.CylinderGeometry(0.07, 0.07, 1.7, 6);
  axleGeo.rotateZ(Math.PI / 2);
  const bogieFrameMat = new THREE.MeshLambertMaterial({ color: 0x1f2124 });
  const springMat = new THREE.MeshLambertMaterial({ color: 0xb45309 });
  const underMat = new THREE.MeshLambertMaterial({ color: 0x26282b });
  const bellowsMat = new THREE.MeshLambertMaterial({ color: 0x111214 });
  const roofGreyMat = new THREE.MeshStandardMaterial({ color: 0x7a838d, metalness: 0.2, roughness: 0.62, envMapIntensity: 0.5 });
  const locoRoofMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.3, roughness: 0.65, envMapIntensity: 0.5 });
  const insulatorMat = new THREE.MeshLambertMaterial({ color: 0x8b5a2b });
  const headGlowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xfff1c0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 });
  const tailGlowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xff2a2a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.0 });
  const beamTex = makeTex(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,240,200,0.95)'); g.addColorStop(0.4, 'rgba(255,240,200,0.3)'); g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true });
  const beamGeo = (() => {
    const g = new THREE.ConeGeometry(7, 60, 20, 1, true);
    g.translate(0, -30, 0);
    g.rotateX(-Math.PI / 2);
    return g;
  })();

  function makeHalfRoofGeo(len, radius, squash) {
    const g = new THREE.CylinderGeometry(radius, radius, len, 18, 1, false, -Math.PI / 2, Math.PI);
    g.rotateX(-Math.PI / 2);
    g.scale(1, squash, 1);
    return g;
  }

  // UPDATE-02 Phase C: procedural rolling stock (original geometry; legacy buildVehicle stays as the fallback)
  var STOCK = null, _stockErr = [], _stockFallbacks = 0;
  try {
    if (window.BR3D_STOCK && window.BR3D_U2_DATA && window.BR3D_U2_DATA.rollingStock) {
      STOCK = window.BR3D_STOCK.createRollingStock({
        THREE, data: window.BR3D_U2_DATA.rollingStock, makeTex, mergeGeos,
        mats: { wheel: wheelMat, dark: darkMat, steel: steelMat, red: redBeamMat, under: underMat, bellows: bellowsMat, roofGrey: roofGreyMat, locoRoof: locoRoofMat, insulator: insulatorMat, bogie: bogieFrameMat, spring: springMat },
        windowMask: (t) => getWindowMask(t), windowGlow: () => currentWindowGlow, registerGlow: (m) => coachGlowMats.push(m),
        headGlowMat, tailGlowMat, beamGeo, beamMat,
        flashGeo: new THREE.CylinderGeometry(0.18, 0.22, 0.28, 10), tailGeo: new THREE.SphereGeometry(0.15, 8, 8),
        garlandGeo: new THREE.TorusGeometry(0.75, 0.12, 8, 18, Math.PI), garlandMat: new THREE.MeshLambertMaterial({ color: 0xf97316 })
      });
    }
  } catch (e) { STOCK = null; _stockErr.push('init: ' + (e && e.message)); console.warn('[stock] disabled:', e); }
  // per-vehicle stock plan for a predefined train: [{id, livery, flip, cabEnd}] aligned with TRAINS[id].consist
  function stockPlanFor(trainId, spec) {
    if (spec && spec.plan) return spec.plan.length === spec.consist.length ? spec.plan : null;   // custom train
    const D = STOCK && STOCK.catalog && STOCK.catalog.predefined && STOCK.catalog.predefined[trainId];
    if (!D) return null;
    const plan = [];
    if (D.loco) plan.push({ id: D.loco[0], livery: D.loco[1] });
    const n = D.cars.length;
    D.cars.forEach((c, i) => plan.push({ id: c[0], livery: c[1], cabEnd: D.unit ? (i === 0 ? 1 : i === n - 1 ? -1 : 0) : 0, variant: i }));
    if (D.rearLoco) plan.push({ id: D.rearLoco[0], livery: D.rearLoco[1], flip: true });
    return plan.length === spec.consist.length ? plan : null;
  }
  function buildStockVehicle(pl, len, garland) {
    try { return STOCK.build(pl.id, { len, livery: pl.livery, flip: !!pl.flip, cabEnd: pl.cabEnd || 0, variant: pl.variant || 0, garland: !!garland }); }
    catch (e) { _stockFallbacks++; if (_stockErr.length < 20) _stockErr.push(pl.id + ': ' + (e && e.message)); console.warn('[stock] fallback for', pl.id, e); return null; }
  }

  // Vehicle Builder Function (HD: curved roofs, bogies with rolling wheels, skirts, bellows, glowing windows)
  function buildVehicle(len, sideTex, frontTex, isLoco, flipFront, hasGarland = false, detail = true) {
    const grp = new THREE.Group();
    const glowMask = (!isLoco && !NO_GLOW_TEX.has(sideTex)) ? getWindowMask(sideTex) : null;
    const sideMat = new THREE.MeshPhongMaterial({ map: sideTex, shininess: 18, specular: 0x101010 }); // soft: low sun was blowing out light liveries
    if (glowMask) {
      sideMat.emissive = new THREE.Color(0xffffff);
      sideMat.emissiveMap = glowMask;
      sideMat.emissiveIntensity = currentWindowGlow;
      coachGlowMats.push(sideMat);
    }
    const roofMat = isLoco ? locoRoofMat : roofGreyMat;
    const fTex = frontTex || sideTex;
    const fMat = new THREE.MeshPhongMaterial({ map: fTex, shininess: 38, specular: 0x2a2a2a });
    const rMat = fMat;
    const mats = flipFront
      ? [sideMat, sideMat, roofMat, darkMat, rMat, fMat]
      : [sideMat, sideMat, roofMat, darkMat, fMat, rMat];

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.9, 2.9, len), mats);
    body.position.y = 2.35;
    body.castShadow = true;
    body.receiveShadow = true;
    grp.add(body);

    // Curved roof (flatter on locomotives)
    const roof = new THREE.Mesh(makeHalfRoofGeo(len - 0.05, 1.45, isLoco ? 0.12 : 0.3), roofMat);
    roof.position.y = 3.8;
    roof.castShadow = true;
    grp.add(roof);
    const ventCount = detail ? (isLoco ? 2 : 4) : 0;
    for (let vi = 0; vi < ventCount; vi++) {
      const vz = -len * 0.36 + (vi / (ventCount - 1)) * len * 0.72;
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 1.0), darkMat);
      vent.position.set(0, isLoco ? 3.98 : 4.2, vz);
      grp.add(vent);
    }

    // Underframe skirt + equipment boxes
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.55, Math.max(2, len - 9.4)), underMat);
    skirt.position.y = 0.72;
    grp.add(skirt);
    for (let k = 0; detail && k < 3; k++) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.45, 1.6), darkMat);
      box.position.set(0, 0.5, (k - 1) * len * 0.18);
      grp.add(box);
    }

    const wheels = [];
    [-1, 1].forEach(endSign => {
      const bz = endSign * (len * 0.5 - 2.6);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.35, 3.3), bogieFrameMat);
      frame.position.set(0, 0.62, bz);
      frame.castShadow = true;
      grp.add(frame);
      [-1, 1].forEach(sx => {
        if (!detail) return;
        const sideFrame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 3.4), bogieFrameMat);
        sideFrame.position.set(sx * 1.0, 0.56, bz);
        const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.32, 8), springMat);
        spring.position.set(sx * 1.0, 0.9, bz);
        grp.add(sideFrame, spring);
      });
      [-1.05, 1.05].forEach(az => {
        const axle = new THREE.Mesh(axleGeo, darkMat);
        axle.position.set(0, 0.46, bz + az);
        grp.add(axle);
        [-0.76, 0.76].forEach(wx => {
          const wh = new THREE.Mesh(wheelGeo, wheelMat);
          wh.position.set(wx, 0.46, bz + az);
          grp.add(wh);
          wheels.push(wh);
        });
      });

      [-0.85, 0.85].forEach(bx => {
        const buf = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.28, 8), darkMat);
        buf.rotation.x = Math.PI / 2;
        buf.position.set(bx, 1.05, endSign * (len * 0.5 + 0.10));
        grp.add(buf);
      });
      // Gangway bellows on coaches
      if (!isLoco) {
        const bel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.3, 0.14), bellowsMat);
        bel.position.set(0, 2.35, endSign * (len * 0.5 + 0.06));
        grp.add(bel);
      }
    });
    grp.userData.wheels = wheels;
    grp.userData.wheelRot = 0;

    const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.3), darkMat);
    coupler.position.set(0, 1.02, -len * 0.5 - 0.15);
    grp.add(coupler);

    if (isLoco) {
      const pantoGrp = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 1.6), redBeamMat);
      const arm1 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.08), darkMat);
      arm1.position.set(0, 0.52, -0.2);
      arm1.rotation.x = 0.48;
      const arm2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.08), darkMat);
      arm2.position.set(0, 1.15, 0.1);
      arm2.rotation.x = -0.52;
      const panStrip = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.07, 0.16), steelMat);
      panStrip.position.set(0, 1.6, -0.1);
      pantoGrp.add(base, arm1, arm2, panStrip);
      pantoGrp.position.set(0, 3.95, len * 0.25);
      grp.add(pantoGrp);
      grp.userData.panto = pantoGrp;
      // roof insulators & HT bus bar
      [-0.5, 0.5].forEach(ix => {
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.3, 8), insulatorMat);
        ins.position.set(ix, 4.05, len * 0.25 - 1.2);
        grp.add(ins);
      });
      const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len * 0.5, 6), steelMat);
      bus.rotation.x = Math.PI / 2;
      bus.position.set(0, 4.15, 0);
      grp.add(bus);
      // roof transformer block & main circuit breaker
      const trBox = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.34, len * 0.3), locoRoofMat);
      trBox.position.set(0, 3.96, -len * 0.18);
      trBox.castShadow = true;
      grp.add(trBox);
      const breaker = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.5, 10), darkMat);
      breaker.position.set(0.55, 4.0, -len * 0.42);
      grp.add(breaker);
      // side ventilation grilles
      [-1, 1].forEach(sx => {
        for (let g = 0; g < 3; g++) {
          const gr = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 1.4), darkMat);
          gr.position.set(sx * 1.46, 2.85, -len * 0.32 + g * len * 0.3);
          grp.add(gr);
        }
      });
      // roof horn cluster (three chimes forward-facing)
      for (let h = 0; h < 3; h++) {
        const hn = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.52, 8), steelMat);
        hn.rotation.x = Math.PI / 2 - 0.14;
        hn.position.set(-0.32 + h * 0.32, 3.72, len * 0.5 - 1.3);
        grp.add(hn);
      }
      // windshield frame strip, front handrails, marker lights
      const ws = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.5, 0.06), darkMat);
      ws.position.set(0, 3.15, len / 2 + 0.03);
      ws.userData.cabHide = true;
      grp.add(ws);
      [-1.35, 1.35].forEach(hx => {
        const hr = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6), steelMat);
        hr.position.set(hx, 2.3, len / 2 + 0.16);
        grp.add(hr);
      });
      [-0.95, 0.95].forEach(mx => {
        const mk = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xfff1c0 }));
        mk.position.set(mx, 1.8, len / 2 + 0.06);
        mk.userData.cabHide = true;
        grp.add(mk);
      });

      const hlMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
      [-0.65, 0.65].forEach(hx => {
        const hl = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), hlMat);
        hl.position.set(hx, 1.55, len / 2 + 0.04);
        grp.add(hl);
      });
      // headlight glow sprites + roof-centre headlight like Indian locos
      const glows = [];
      [[-0.65, 1.55, 1.6], [0.65, 1.55, 1.6], [0, 3.55, 2.4]].forEach(([gx, gy, gs]) => {
        const sp = new THREE.Sprite(headGlowMat);
        sp.position.set(gx, gy, len / 2 + 0.15);
        sp.scale.set(gs, gs, 1);
        sp.userData.cabHide = true;
        grp.add(sp);
        glows.push(sp);
      });
      const roofLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 10), hlMat);
      roofLamp.rotation.x = Math.PI / 2;
      roofLamp.position.set(0, 3.55, len / 2 + 0.06);
      roofLamp.userData.cabHide = true;
      grp.add(roofLamp);
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(0, 2.2, len / 2 + 0.3);
      beam.renderOrder = 3;
      grp.add(beam);
      grp.userData.headGlows = glows;
      grp.userData.beam = beam;

      const rBeam = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.32, 0.18), redBeamMat);
      rBeam.position.set(0, 1.05, len / 2 + 0.05);
      grp.add(rBeam);

      const flashMat = new THREE.MeshBasicMaterial({ color: 0x451a03 });
      const flashLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.28, 10), flashMat);
      flashLamp.position.set(0, 3.96, len * 0.28);
      grp.add(flashLamp);
      grp.userData.flashMat = flashMat;

      if (hasGarland) {
        const garland = new THREE.Mesh(
          new THREE.TorusGeometry(0.75, 0.12, 8, 18, Math.PI),
          new THREE.MeshLambertMaterial({ color: 0xf97316 })
        );
        garland.rotation.z = Math.PI;
        garland.position.set(0, 2.25, len / 2 + 0.08);
        grp.add(garland);
      }

      [-1, 1].forEach(sx => {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len - 2.4, 6), steelMat);
        rail.rotation.x = Math.PI / 2;
        rail.position.set(sx * 1.48, 2.1, 0);
        grp.add(rail);
        [-len * 0.36, len * 0.36].forEach(sz => {
          const step = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 0.45), darkMat);
          step.position.set(sx * 1.48, 0.85, sz);
          grp.add(step);
        });
      });
    } else {
      const tail = new THREE.Mesh(
        new THREE.SphereGeometry(0.15, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xff1e1e })
      );
      tail.position.set(0, 1.45, -len / 2 - 0.04);
      grp.add(tail);
      const tg = new THREE.Sprite(tailGlowMat);
      tg.position.set(0, 1.45, -len / 2 - 0.2);
      tg.scale.set(1.2, 1.2, 1);
      grp.add(tg);
    }

    return grp;
  }

  // Wheel spin helper (distance travelled / radius)
  function spinWheels(v, ds) {
    const w = v.userData.wheels;
    if (!w || !w.length) return;
    v.userData.wheelRot += ds / 0.46;
    for (let i = 0; i < w.length; i++) w[i].rotation.x = v.userData.wheelRot * (w[i].userData.rf || 1);   // UPDATE-02: per-wheel radius / facing
  }

  // 15 Drivable Player Trains
  // repeat a coach entry n times for long realistic rakes
  const rep = (n, c) => Array.from({ length: n }, () => c.slice());

  const TRAINS = {
    wap4: {
      name: 'WAP-4 Express', ico: '🚂', max: 33, rev: 6, accel: 1.9, freight: false,
      desc: 'Classic Indian Railways workhorse hauling a 16-coach ICF blue express rake.',
      consist: [
        [18, locoSide, locoFront, true, false],
        ...rep(16, [16.5, coachSide, null, false, false])
      ]
    },
    vande: {
      name: 'Vande Bharat', ico: '🚄', max: 45, rev: 9, accel: 2.7, freight: false,
      desc: 'Semi-high-speed indigenous EMU trainset (162 km/h) with aerodynamic cabs at both ends.',
      consist: [
        [16.5, vandeSide, vandeFront, false, false],
        ...rep(6, [16.5, vandeSide, null, false, false]),
        [16.5, vandeSide, vandeFront, false, true]
      ]
    },
    rajdhani: {
      name: 'Rajdhani Express', ico: '🔴', max: 31, rev: 6, accel: 2.0, freight: false,
      desc: 'Flagship WAP-7 + LHB red/grey Rajdhani rake with hot catering Pantry Car.',
      consist: [
        [18, wap7Side, wap7Front, true, false],
        ...rep(6, [16.5, rajdhaniSide, null, false, false]),
        [16.5, pantrySide, null, false, false],
        ...rep(4, [16.5, rajdhaniSide, null, false, false]),
        ...rep(4, [16.5, lhbSide, null, false, false])
      ]
    },
    shatabdi: {
      name: 'Shatabdi Express', ico: '💠', max: 39, rev: 8, accel: 2.4, freight: false,
      desc: 'High-speed intercity WAP-5 express with Anubhuti blue & silver LHB chair cars.',
      consist: [
        [18, wap5Side, wap5Front, true, false],
        ...rep(11, [16.5, shatabdiSide, null, false, false])
      ]
    },
    duronto: {
      name: 'Duronto Express', ico: '🟢', max: 35, rev: 7, accel: 2.2, freight: false,
      desc: 'Vibrant green-and-yellow non-stop superfast LHB rake hauled by WAP-7.',
      consist: [
        [18, wap7Side, wap7Front, true, false],
        ...rep(6, [16.5, durontoSide, null, false, false]),
        [16.5, pantrySide, null, false, false],
        ...rep(6, [16.5, durontoSide, null, false, false])
      ]
    },
    tejas: {
      name: 'Tejas Express', ico: '🟠', max: 40, rev: 8, accel: 2.5, freight: false,
      desc: 'Saffron-gold luxury semi-high-speed LHB rake with automatic plug doors.',
      consist: [
        [18, wap5Side, wap5Front, true, false],
        ...rep(11, [16.5, tejasSide, null, false, false])
      ]
    },
    garibrath: {
      name: 'Garib Rath', ico: '💚', max: 30, rev: 6, accel: 1.9, freight: false,
      desc: 'Iconic emerald-green & yellow high-capacity AC-3 Tier superfast express.',
      consist: [
        [18, locoSide, locoFront, true, false],
        ...rep(13, [16.5, garibSide, null, false, false])
      ]
    },
    humsafar: {
      name: 'Humsafar Express', ico: '🔵', max: 32, rev: 6, accel: 2.1, freight: false,
      desc: 'Royal navy & gold vinyl-wrapped modern LHB overnight express rake.',
      consist: [
        [18, wap7Side, wap7Front, true, false],
        ...rep(6, [16.5, humsafarSide, null, false, false]),
        [16.5, pantrySide, null, false, false],
        ...rep(6, [16.5, humsafarSide, null, false, false])
      ]
    },
    wag9: {
      name: 'WAG-9 Freight', ico: '📦', max: 17, rev: 4, accel: 1.4, freight: true,
      desc: 'Heavy 6000 HP electric freight locomotive hauling 20 loaded BOXN mineral wagons.',
      consist: [
        [18, wag9Side, wag9Front, true, false],
        ...rep(10, [14.5, boxnSide, boxnFront, false, false]),
        ...rep(10, [14.5, boxnSide, null, false, false])
      ]
    },
    emu: {
      name: 'MEMU Local', ico: '🚃', max: 26, rev: 8, accel: 2.4, freight: false,
      desc: 'Rapid-acceleration suburban commuter rake ideal for frequent station stops.',
      consist: [
        [16.5, emuSide, emuFront, true, false],
        ...rep(10, [16.5, emuSide, null, false, false]),
        [16.5, emuSide, emuFront, false, true]
      ]
    },
    wdm3a: {
      name: 'WDM-3A Diesel', ico: '🛢️', max: 30, rev: 6, accel: 1.8, freight: false, diesel: true,
      desc: 'Iconic ALCO chugging diesel locomotive hauling classic ICF Express coaches.',
      consist: [
        [18, wdm3aSide, wdm3aFront, false, false],
        ...rep(10, [16.5, coachSide, null, false, false])
      ]
    },
    steam: {
      name: 'WP Heritage Steam', ico: '🚂', max: 22, rev: 5, accel: 1.3, freight: false, diesel: true,
      desc: 'Royal black & crimson WP-7200 steam locomotive on special heritage excursion.',
      consist: [
        [17.5, steamSide, steamFront, false, false],
        ...rep(5, [16.5, maharajaSide, null, false, false])
      ]
    },
    amrit: {
      name: 'Amrit Bharat', ico: '🧡', max: 36, rev: 8, accel: 2.5, freight: false,
      desc: 'Saffron-grey push-pull LHB express with WAP-5 locomotives at both ends.',
      consist: [
        [18, wap5Side, wap5Front, true, false],
        ...rep(12, [16.5, amritSide, null, false, false]),
        [18, wap5Side, wap5Front, true, true]
      ]
    },
    uday: {
      name: 'UDAY Double-Decker', ico: '🏢', max: 34, rev: 7, accel: 2.1, freight: false,
      desc: 'High-capacity yellow & orange bi-level AC chair car intercity express.',
      consist: [
        [18, wap7Side, wap7Front, true, false],
        ...rep(10, [16.5, udaySide, null, false, false])
      ]
    },
    maharaja: {
      name: "Maharajas' Express", ico: '👑', max: 32, rev: 6, accel: 2.0, freight: false,
      desc: 'Ultra-luxury royal tourist train in cream & maroon heritage livery.',
      consist: [
        [18, wap7Side, wap7Front, true, false],
        [16.5, pantrySide, null, false, false],
        ...rep(9, [16.5, maharajaSide, null, false, false])
      ]
    }
  };

  // UPDATE-02 Phase D: custom trains from the builder -> TRAINS['c_<id>']
  var _customProblems = [];
  function legacyTexForVehicle(v) {
    if (v.kind === 'loco') return v.traction === 'diesel' ? [wdm3aSide, wdm3aFront] : v.traction === 'steam' ? [steamSide, steamFront] : [wap7Side, wap7Front];
    if (v.kind === 'wagon') return [boxnSide, null];
    return v.family === 'lhb' ? [lhbSide, null] : [coachSide, null];
  }
  function registerCustomTrains() {
    Object.keys(TRAINS).forEach(k => { if (TRAINS[k] && TRAINS[k].custom) delete TRAINS[k]; });
    const cat = STOCK && STOCK.catalog;
    if (!cat || !window.BR3D_BUILDER) { _customProblems = save.customTrains && save.customTrains.length ? ['builder unavailable'] : []; return; }
    const r = window.BR3D_BUILDER.sanitize(save.customTrains, cat);
    _customProblems = r.problems;
    save.customTrains = r.list;
    r.list.forEach(c => {
      const sp = window.BR3D_BUILDER.specFor(c, cat);
      TRAINS[sp.key] = { name: sp.name, ico: sp.ico, max: sp.max, rev: sp.rev, accel: sp.accel, freight: sp.freight, diesel: sp.diesel, traction: sp.traction,
        desc: sp.desc, custom: c.id, plan: sp.plan, lengthM: sp.lengthM,
        consist: sp.consist.map(v => { const t = legacyTexForVehicle(v); return [v.len, t[0], v.isLoco ? t[1] : (v.kind === 'wagon' ? boxnFront : null), v.isLoco, v.flip]; }) };
    });
  }
  try { registerCustomTrains(); } catch (e) { _customProblems = ['register: ' + (e && e.message)]; console.warn('[builder]', e); }
  if (_customProblems.length) console.warn('[builder] custom trains repaired:', _customProblems);
  let currentTrainId = save.selTrain in TRAINS ? save.selTrain : 'wap4';
  let vehicles = [];
  let centers = [];
  var cplConsist = [];   // UPDATE-05: live consist entries [len, sTex, fTex, isLoco, flip], parallel to vehicles / centers
  let headlight = null;
  let headlightTarget = null;
  let headlightOn = false;
  let trainDir = 1;

  // Multi-Track Switching & Smooth Lateral Track Offset
  const TRACK_LANES = [
    { off: 5.2, code: 'PF-1 LOOP', name: 'Platform 1 Loop Line', lim: 54 },
    { off: 0.0, code: 'UP MAIN', name: 'UP Main Line (High Speed)', lim: 0 },
    { off: -5.2, code: 'DN MAIN', name: 'DOWN Main Line', lim: 0 },
    { off: -10.4, code: 'LOOP-2', name: 'Overtake / Freight Loop', lim: 40 }
  ];
  let playerLaneIdx = 1;
  let playerSideOff = 0.0;
  let targetSideOff = 0.0;
  let overtakeActive = false;
  let laneTrans = null; // active track change: the train physically traverses the turnout
  // STAGE 2 player yard state
  const PLAYER_TOKEN = { label: 'your train', isPlayer: true };
  let playerYard = null;   // { st, no } while the train is inside a station yard
  let playerGrant = null;  // { jn, no } route locked at the next approach signal
  let kavachLock = null;   // { st, no } emergency hold after passing a signal at danger
  // STAGE 2: lane transitions follow the ladder profile (curve - 1:9 diagonal -
  // curve), identical to the drawn ladder rails, so every car rides ON the rails.
  // a path may chain onto the one before it (exit ladder starts while the tail of a
  // long train is still on the entry ladder): positions behind tr.s0 follow tr.prev
  function laneOffsetAt(tr, s) {
    const d = Math.sign(tr.s1 - tr.s0) || 1;
    if (tr.prev && (s - tr.s0) * d < 0) return laneOffsetAt(tr.prev, s);
    const L = Math.abs(tr.s1 - tr.s0), D = tr.to - tr.from;
    return tr.from + Math.sign(D) * _ladderProfile(Math.abs(D), L, (s - tr.s0) * d);
  }
  function laneSlopeAt(tr, s) { // d(offset)/ds along increasing s
    const d = Math.sign(tr.s1 - tr.s0) || 1;
    if (tr.prev && (s - tr.s0) * d < 0) return laneSlopeAt(tr.prev, s);
    const L = Math.abs(tr.s1 - tr.s0), D = tr.to - tr.from;
    return Math.sign(D) * _ladderSlope(Math.abs(D), L, (s - tr.s0) * d) * d;
  }

  // =========================================================================
  // TURNOUTS & INTERLOCKING: every station gets entry junctions (one per
  // direction) with animated point blades, a colour-light signal and a
  // route-setting panel. The static merge runs after this so masts merge.
  // =========================================================================
  const JUNCTIONS = [];
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x565c64, metalness: 0.72, roughness: 0.5 });
  bladeMat.userData.dyn = true;
  const bladeGeo = new THREE.BoxGeometry(0.09, 0.14, 11);
  bladeGeo.translate(0, 0, 5.5);
  const tieGeo = new THREE.BoxGeometry(1.9, 0.1, 0.5);
  const machineGeo = new THREE.BoxGeometry(0.7, 0.9, 1.4);
  const machineMat = new THREE.MeshLambertMaterial({ color: 0x23262b });
  machineMat.userData.dyn = true;
  const sigPostGeo = new THREE.CylinderGeometry(0.08, 0.11, 4.8, 8);
  function makeAspectTex(lit) {
    const cols = { r: '#ff3b30', y: '#ffb300', g: '#22e06c' };
    return makeTex(64, 160, (ctx, w, h) => {
      ctx.fillStyle = '#101318';
      ctx.beginPath();
      if (ctx.roundRect) { ctx.roundRect(8, 8, w - 16, h - 16, 10); } else { ctx.rect(8, 8, w - 16, h - 16); }
      ctx.fill();
      ctx.strokeStyle = '#2a3038'; ctx.lineWidth = 3; ctx.stroke();
      const lamps = [ { y: 34, c: 'r' }, { y: 80, c: 'y' }, { y: 126, c: 'g' } ];
      lamps.forEach(L => {
        if (L.c === lit) {
          ctx.shadowColor = cols[L.c]; ctx.shadowBlur = 16;
          ctx.fillStyle = cols[L.c];
          ctx.beginPath(); ctx.arc(w / 2, L.y, 13, 0, 7); ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = L.c === 'r' ? '#3a1512' : (L.c === 'y' ? '#3a2c10' : '#12301c');
          ctx.beginPath(); ctx.arc(w / 2, L.y, 12, 0, 7); ctx.fill();
          ctx.strokeStyle = '#20242b'; ctx.lineWidth = 3; ctx.stroke();
        }
      });
    });
  }
  const aspectTex = { r: makeAspectTex('r'), y: makeAspectTex('y'), g: makeAspectTex('g') };
  const _jnP = new THREE.Vector3(), _jnT = new THREE.Vector3(), _jnR = new THREE.Vector3();
  // A visible physical crossover: sleeper strip + two curved rails joining two tracks,
  // so the track change is a real piece of railway you can see and follow.
  function buildCrossoverTrack(jn, sStart, fromOff, toOff, len) {
    const N = 20;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const sv = sStart + jn.dir * t * len;
      const e = t * t * (3 - 2 * t);
      const off = fromOff + (toOff - fromOff) * e;
      getPointRight(sv, _jnP, _jnT, _jnR);
      pts.push(_jnP.clone().addScaledVector(_jnR, off).setY(0.28));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const items = [];
    for (let i = 1; i < N; i++) {
      const tan = curve.getTangent(i / N);
      const g = new THREE.BoxGeometry(2.3, 0.12, 0.24);
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(tan.x, tan.z)).setPosition(pts[i].x, 0.1, pts[i].z);
      items.push({ geo: g, m });
    }
    const slp = new THREE.Mesh(mergeGeos(items), sleeperMat);
    slp.castShadow = true;
    slp.receiveShadow = true;
    slp.__dynTrack = true;
    dynTrackMesh(slp, true);
    [-0.838, 0.838].forEach(go => {
      const rp = pts.map((pp, i) => {
        const tan = curve.getTangent(i / N);
        const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        return pp.clone().addScaledVector(right, go);
      });
      const rc = new THREE.CatmullRomCurve3(rp);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(rc, 22, 0.05, 5, false), steelMat);
      tube.castShadow = true;
      tube.__dynTrack = true;
      dynTrackMesh(tube, true);
    });
  }
  // ---- STAGE 2: station ladders (visible track), turnouts and approach signals ----
  const ladderBallastMat = ballastMat;
  function _pathPiece(st, m, e, o, x0, x1) {
    // samples of one ladder path between distance x0..x1 from the anchor
    const sA = yardAnchor(st, m, e), A = Math.abs(o - m), L = pathLen(A), sg = Math.sign(o - m);
    const out = [];
    const n = Math.max(2, Math.ceil((x1 - x0) / 2.5));
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n;
      const s = sA - e * x;
      if (s < 2 || s > TRACK_LEN - 2) continue;
      out.push({ s, off: m + sg * _ladderProfile(A, L, x), slope: -e * sg * _ladderSlope(A, L, x) });
    }
    return out;
  }
  // UPDATE-01: one swept-track builder shared by station ladders and corridors
  function makePieceSink() {
    const railPos = [], railNor = [], railIdx = [];
    const balPos = [], balUv = [], balIdx = [];
    const slp = [];
    const GA = 0.838, SIDES = 5, RAD = 0.065;
    const addPiece = (pts) => {
      if (pts.length < 2) return;
      // ballast ribbon (flat, below the plain-line ballast top so overlaps never z-fight)
      const b0 = balPos.length / 3;
      pts.forEach((p, i) => {
        getPointRight(p.s, _jnP, _jnT, _jnR);
        [-1.75, 1.75].forEach((w, k) => {
          balPos.push(_jnP.x + _jnR.x * (p.off + w), 0.115, _jnP.z + _jnR.z * (p.off + w));
          balUv.push(k * 1.1, p.s / 3.2);
        });
        if (i < pts.length - 1) { const q = b0 + i * 2; balIdx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      });
      // sleepers square to the path
      const sMin = Math.min(pts[0].s, pts[pts.length - 1].s), sMax = Math.max(pts[0].s, pts[pts.length - 1].s);
      for (let s = Math.ceil(sMin / 0.72) * 0.72; s <= sMax; s += 0.72) {
        // interpolate offset/slope between samples
        let j = 0; while (j < pts.length - 2 && (pts[j + 1].s - s) * (pts[1].s - pts[0].s) < 0) j++;
        const pa = pts[j], pb = pts[j + 1], t = clamp((s - pa.s) / ((pb.s - pa.s) || 1), 0, 1);
        const off = pa.off + (pb.off - pa.off) * t, sl = pa.slope + (pb.slope - pa.slope) * t;
        getPointRight(s, _jnP, _jnT, _jnR);
        dummy.position.set(_jnP.x + _jnR.x * off, 0.2, _jnP.z + _jnR.z * off);
        dummy.rotation.set(0, Math.atan2(_jnT.x, _jnT.z) - Math.atan(sl), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        slp.push(dummy.matrix.clone());
      }
      // two swept rails (same 5-sided profile as the plain line -> seamless joins)
      [-GA, GA].forEach(gOff => {
        const base = railPos.length / 3;
        pts.forEach((p, i) => {
          getPointRight(p.s, _jnP, _jnT, _jnR);
          const cx = _jnP.x + _jnR.x * (p.off + gOff), cz = _jnP.z + _jnR.z * (p.off + gOff);
          for (let k = 0; k < SIDES; k++) {
            const a = (k / SIDES) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            railPos.push(cx + _jnR.x * ca * RAD, 0.28 + sa * RAD, cz + _jnR.z * ca * RAD);
            railNor.push(_jnR.x * ca, sa, _jnR.z * ca);
          }
          if (i < pts.length - 1) {
            for (let k = 0; k < SIDES; k++) {
              const a0 = base + i * SIDES + k, a1 = base + i * SIDES + (k + 1) % SIDES;
              const b0 = a0 + SIDES, b1 = a1 + SIDES;
              railIdx.push(a0, b0, a1, a1, b0, b1);
            }
          }
        });
      });
    };
    const flush = (cullC, cullR) => {
      if (railIdx.length) {
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
        rg.setAttribute('normal', new THREE.Float32BufferAttribute(railNor, 3));
        rg.setIndex(railIdx);
        rg.computeBoundingSphere();
        const rm = new THREE.Mesh(rg, steelMat);
        rm.castShadow = true;
        rm.userData.bedLayer = 'ladderRails';
        dynTrackMesh(rm, true);
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.Float32BufferAttribute(balPos, 3));
        bg.setAttribute('uv', new THREE.Float32BufferAttribute(balUv, 2));
        bg.setIndex(balIdx);
        bg.computeVertexNormals();
        const bm = new THREE.Mesh(bg, ladderBallastMat);
        bm.receiveShadow = true;
        dynTrackMesh(bm, true);
      }
      if (slp.length) {
        const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, slp.length);
        slp.forEach((mm, k) => inst.setMatrixAt(k, mm));
        inst.instanceMatrix.needsUpdate = true;
        inst.receiveShadow = true;
        inst.__dynTrack = true;
        dynTrackMesh(inst, false);
        registerCull(inst, cullC, cullR || 1400);
      }
    };
    return { addPiece, flush, count: () => slp.length };
  }
  function buildStationLadders(st) {
    const Y = st.yard;
    const SINK = makePieceSink(), addPiece = SINK.addPiece;
    const addTurnout = (s, off, slopeAfter, e, key) => {
      getPointRight(s, _jnP, _jnT, _jnR);
      const grp = new THREE.Group();
      grp.matrixAutoUpdate = false;
      const fwd = e < 0 ? 1 : -1; // blades point along the direction the path runs (away from the anchor)
      const T = _jnT.clone().multiplyScalar(fwd), Rr = _jnR.clone().multiplyScalar(fwd);
      grp.matrix.makeBasis(Rr, UP_VEC, T).setPosition(_jnP.x + _jnR.x * off, 0, _jnP.z + _jnR.z * off);
      grp.matrixWorldNeedsUpdate = true;
      [-0.72, 0.72].forEach(bx => {
        const bl = new THREE.Mesh(bladeGeo, bladeMat);
        bl.position.set(bx, 0.08, 0);
        bl.castShadow = true;
        grp.add(bl);
      });
      const tie = new THREE.Mesh(tieGeo, machineMat);
      tie.position.set(0, 0.1, 0.35);
      grp.add(tie);
      grp.userData.noMerge = true;
      grp.__dynTrack = true;
      dynTrackMesh(grp, false);
      registerCull(grp, _jnP.clone(), 750);
      // positive rotation swings the blade tips towards local +x (= fwd * R)
      const tn = { grp, angle: 0, target: 0, maxAngle: Math.sign(slopeAfter || 1) * fwd * Math.atan(LADDER_K) * 0.9, key, s };
      Y.turnouts.push(tn);
      return tn;
    };
    Y.ladders = {};
    [-1, 1].forEach(e => {
      if (!Y.endOk[e]) return;
      [MAIN_UP, MAIN_DN].forEach(m => {
        const lad = { start: {}, branch: {} };
        Y.ladders[m + '|' + e] = lad;
        [-1, 1].forEach(sg => {
          const tg = Y.offs.filter(o => Math.sign(o - m) === sg && Math.abs(o - m) > 0.5).sort((a, b) => Math.abs(a - m) - Math.abs(b - m));
          if (!tg.length) return;
          const far = tg[tg.length - 1];
          addPiece(_pathPiece(st, m, e, far, 0, pathLen(Math.abs(far - m))));
          tg.slice(0, -1).forEach(o => {
            const L = pathLen(Math.abs(o - m));
            addPiece(_pathPiece(st, m, e, o, Math.max(0, L - LADDER_B - 1.5), L));
          });
          const sA = yardAnchor(st, m, e);
          lad.start[sg] = addTurnout(sA, m, sg, e, 'start');
          tg.slice(0, -1).forEach(o => {
            const L = pathLen(Math.abs(o - m)), x = L - LADDER_B;
            const A = Math.abs(o - m);
            const off = m + sg * _ladderProfile(A, L, x);
            lad.branch[o] = addTurnout(sA - e * x, off, sg, e, 'branch');
          });
        });
      });
    });
    SINK.flush(st.pos.clone(), 1400);
  }
  // ---- UPDATE-01 I01: corridor / loop / branch geometry (one sink per corridor item) ----
  const shedWallMat = new THREE.MeshLambertMaterial({ color: 0xb9a98a });
  function staticTurnout(sv, off, e) {
    getPointRight(sv, _jnP, _jnT, _jnR);
    const grp = new THREE.Group();
    grp.position.set(_jnP.x + _jnR.x * off, 0, _jnP.z + _jnR.z * off);
    grp.rotation.y = Math.atan2(_jnT.x, _jnT.z);
    [-0.72, 0.72].forEach(bx => { const bl = new THREE.Mesh(bladeGeo, bladeMat); bl.position.set(bx, 0.08, -e * 5); grp.add(bl); });
    const tie = new THREE.Mesh(tieGeo, machineMat); tie.position.set(1.6, 0.1, -e * 9.5); grp.add(tie);
    grp.__dynTrack = true;
    dynTrackMesh(grp, false);
    registerCull(grp, grp.position.clone(), 750);
  }
  function corrWires(pts) {
    // contact + catenary along a slewing corridor, sag locked to the 60 m mast grid
    const cS = [], kS = [];
    let pc = null, pk = null;
    for (let i = 0; i < pts.length; i += 4) {
      const p = pts[Math.min(i, pts.length - 1)];
      getPointRight(p.s, _jnP, _jnT, _jnR);
      const wx = _jnP.x + _jnR.x * p.off, wz = _jnP.z + _jnR.z * p.off;
      const ph = ((((p.s - 25) % 60) + 60) % 60) / 60;
      const c = new THREE.Vector3(wx, 5.55, wz), k = new THREE.Vector3(wx, 6.25 - Math.sin(ph * Math.PI) * 0.45, wz);
      if (pc) { cS.push(pc, c); kS.push(pk, k); }
      pc = c; pk = k;
    }
    if (cS.length < 2) return;
    [cS, kS].forEach(arr => {
      const w = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(arr), oheWireMat);
      w.__dynTrack = true; w.__ohe = 'corr'; w.frustumCulled = false;
      dynTrackMesh(w, true);
    });
  }
  function buildGoodsShed(B) {
    const sh = B.shed;
    getPointRight(sh.s, _jnP, _jnT, _jnR);
    const g = new THREE.Group();
    g.position.set(_jnP.x + _jnR.x * sh.off, 0, _jnP.z + _jnR.z * sh.off);
    g.rotation.y = Math.atan2(_jnT.x, _jnT.z);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(sh.w + 1.2, 0.35, sh.len), canopyRoofMat);
    roof.position.y = 7.6; roof.castShadow = true;
    [-1, 1].forEach(k => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.4, sh.len), shedWallMat);
      wall.position.set(k * (sh.w / 2), 3.7, 0); wall.castShadow = true; g.add(wall);
    });
    const back = new THREE.Mesh(new THREE.BoxGeometry(sh.w, 7.4, 0.45), shedWallMat);
    back.position.set(0, 3.7, B.e * sh.len / 2);
    const dock = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.05, sh.len - 6), concreteMat);
    dock.position.set(-B.sd * (sh.w / 2 - 1.35), 0.52, 0);
    g.add(roof, back, dock);
    g.__dynTrack = true;
    g.userData.noMerge = true;
    dynTrackMesh(g, false);
    registerCull(g, g.position.clone(), 1500);
    [B.Fb, B.F2].forEach(o => buildBufferStop(B.sEnd - B.e * 2.5, -B.e, o));
  }
  function buildCorridorGeometry() {
    if (!CORR.pieces.length) return;
    let sink = makePieceSink(), n0 = 0, cx = 0, cz = 0, k = 0;
    const flushIf = (force) => {
      if (!force && sink.count() < 2500) return;
      if (sink.count()) sink.flush(new THREE.Vector3(cx / Math.max(1, k), 0, cz / Math.max(1, k)), 1500);
      sink = makePieceSink(); cx = cz = k = 0;
    };
    CORR.pieces.forEach(p => {
      sink.addPiece(p.pts);
      const mid = p.pts[Math.floor(p.pts.length / 2)];
      getPointRight(mid.s, _jnP, _jnT, _jnR); cx += _jnP.x; cz += _jnP.z; k++;
      if (p.elec) corrWires(p.pts);
      if (p.turnout) staticTurnout(p.turnout.s, p.turnout.off, p.turnout.e);
      n0++;
      flushIf(false);
    });
    flushIf(true);
    CORR.branches.forEach(buildGoodsShed);
  }
  // one approach signal per station per direction, beyond every ladder
  function buildApproachSignal(st, dir) {
    const Y = st.yard, e = -dir;
    if (!Y.endOk[e]) return;
    const sE = st.s + e * Y.Emax;           // outermost points of this end
    const sigS = sE + e * 55;
    getPointRight(sigS, _jnP, _jnT, _jnR);
    const jn = { st, dir, e, sE, sigS, pairs: [], sprite: null, aspect: 'r', ang: Math.atan2(_jnT.x, _jnT.z) };
    const post = new THREE.Mesh(sigPostGeo, mastMat);
    post.position.set(_jnP.x - _jnR.x * dir * 7.4, 2.4, _jnP.z - _jnR.z * dir * 7.4);
    post.castShadow = true;
    post.__dynTrack = true;
    dynTrackMesh(post, false);
    const sprMat = new THREE.SpriteMaterial({ map: aspectTex.r, transparent: true, depthWrite: false });
    sprMat.userData.dyn = true;
    const spr = new THREE.Sprite(sprMat);
    spr.position.set(_jnP.x - _jnR.x * dir * 7.4, 5.4, _jnP.z - _jnR.z * dir * 7.4);
    spr.scale.set(2.1, 5.2, 1);
    spr.__dynTrack = true;
    dynTrackMesh(spr, false);
    registerCull(spr, spr.position.clone(), 1500);
    jn.sprite = spr;
    // point machine beside the first turnout
    const machine = new THREE.Mesh(machineGeo, machineMat);
    getPointRight(sE - e * 4, _jnP, _jnT, _jnR);
    const mx = Y.offs[Y.n - 1] + 3.2;
    machine.position.set(_jnP.x + _jnR.x * mx, 0.5, _jnP.z + _jnR.z * mx);
    machine.rotation.y = Math.atan2(_jnT.x, _jnT.z);
    machine.__dynTrack = true;
    dynTrackMesh(machine, false);
    JUNCTIONS.push(jn);
  }
  function buildBufferStops() {
    // yard tracks are through tracks (ladders at both ends); only terminal stub
    // ends need stops, and buildEndStops already closes every track at the line end
  }
  function buildInterlockings() {
    stations.forEach(st => {
      if (!st.yard) return;
      st.yard.turnouts = [];
      buildStationLadders(st);
      buildApproachSignal(st, 1);
      buildApproachSignal(st, -1);
    });
    buildBufferStops();
    buildCorridorGeometry();
  }
  buildInterlockings();
  const mergeStats = mergeStaticWorld();

  const COUPLER_GAP = 1.35; // clear space between car body ends: buffers + gangway + slack margin
  function buildPlayerTrain(id) {
    if (!save._driven) save._driven = {};
    save._driven[id] = 1;
    save.stats.trainsDriven = Object.keys(save._driven).length;

    if (!TRAINS[id]) id = 'wap4';
    currentTrainId = id;
    vehicles.forEach(v => scene.remove(v));
    vehicles = [];
    centers = [];
    cplConsist = [];
    if (CPLS) cplResetRun();   // UPDATE-05: a new run — detached rakes go, stabled yards come back

    const spec = TRAINS[id];
    let accOffset = 0;
    const _plan = STOCK ? stockPlanFor(id, spec) : null;   // UPDATE-02 Phase C
    spec.consist.forEach((c, idx) => {
      const [len, sTex, fTex, isLoco, flip] = c;
      if (idx === 0) {
        accOffset = 0;
      } else {
        const prevLen = spec.consist[idx - 1][0];
        accOffset -= (prevLen * 0.5 + len * 0.5 + COUPLER_GAP);
      }
      const mesh = (_plan && buildStockVehicle(_plan[idx], len, idx === 0 && save.garland)) || buildVehicle(len, sTex, fTex, isLoco, flip, idx === 0 && save.garland, idx < 3);
      scene.add(mesh);
      vehicles.push(mesh);
      centers.push(accOffset);
      cplConsist.push(c); mesh.userData.cplTok = 'o' + idx;
    });

    headlight = new THREE.SpotLight(0xfff2c0, headlightOn ? 2.2 : 0, 120, 0.35, 0.5);
    headlight.position.set(0, 2.2, spec.consist[0][0] * 0.5);
    headlightTarget = new THREE.Object3D();
    headlightTarget.position.set(0, 0.8, 60);
    vehicles[0].add(headlight);
    vehicles[0].add(headlightTarget);
    headlight.target = headlightTarget;

    $('trainLbl').textContent = `${spec.ico} ${spec.name}`;
    attachCoachInterior();
    attachCabShell();
    if (CPLS) cplTrainBuilt();
  }

  // ---- modular coach interior (rendered only when the camera is inside) ----
  let interiorCoachIdx = -1;
  // UPDATE-02 I09: per-family interiors and cabs (core/u2/interiors.js), built lazily on first use
  var INTR = null;
  try { if (STOCK && window.BR3D_INTERIORS) INTR = window.BR3D_INTERIORS.createInteriors({ THREE, mergeGeos, data: STOCK.catalog }); }
  catch (e) { INTR = null; console.warn('[interiors] disabled:', e); }
  let _intrPending = false, _cabPending = false;
  const _intrView = { 1: 0, 7: 0, 8: 0 };
  const SUBVIEW = { 1: ['driver', 'assistant', 'back'], 7: ['window', 'window'], 8: ['aisle', 'seat', 'door'] };
  const SUBVIEW_LBL = { 1: ['Driver seat', 'Assistant seat', 'Look back'], 7: ['Left window', 'Right window'], 8: ['Aisle', 'Seat', 'Vestibule'] };
  function interiorAvailable() { return interiorCoachIdx >= 0; }
  function attachCoachInterior() {
    interiorCoachIdx = -1; _intrPending = false;
    const spec = TRAINS[currentTrainId];
    if (spec && spec.freight) return;                       // I09: no passenger interior on freight trains
    if (!INTR) { legacyAttachCoachInterior(); return; }
    let idx = -1;
    for (let i = 1; i < vehicles.length && idx < 0; i++) { const id = vehicles[i].userData.stockId; if (id && INTR.layoutFor(id)) idx = i; }
    if (idx < 0 && vehicles[0] && vehicles[0].userData.stockId && INTR.layoutFor(vehicles[0].userData.stockId)) idx = 0;
    if (idx < 0) { if (!vehicles.some(v => v.userData.stockId)) legacyAttachCoachInterior(); return; }   // legacy-built rake -> v4.4 interior
    interiorCoachIdx = idx; _intrPending = true;
  }
  function ensureInterior() {
    if (!_intrPending) return;
    _intrPending = false;
    const v = vehicles[interiorCoachIdx]; if (!v) { interiorCoachIdx = -1; return; }
    try {
      const g = INTR.coach(v.userData.stockId, { len: (cplConsist[interiorCoachIdx] || TRAINS[currentTrainId].consist[interiorCoachIdx])[0], seed: hashStr(currentTrainId + ':' + interiorCoachIdx), occupancy: paxOccFor(interiorCoachIdx) });
      if (g) { g.visible = false; v.add(g); v.userData.interior = g; } else interiorCoachIdx = -1;
    } catch (e) { console.warn('[interiors] coach failed', e); interiorCoachIdx = -1; }
  }
  function attachCabShell() {
    if (cabShell && cabShell.parent) cabShell.parent.remove(cabShell);
    cabShell = null; _cabPending = false;
    const loco = vehicles[0]; if (!loco) return;
    if (INTR && loco.userData.stockId) { _cabPending = true; return; }
    legacyAttachCabShell();
  }
  function ensureCab() {
    if (!_cabPending) return;
    _cabPending = false;
    const loco = vehicles[0];
    try { const g = loco && INTR.cab(loco.userData.stockId, { len: TRAINS[currentTrainId].consist[0][0] }); if (g) { g.visible = false; loco.add(g); cabShell = g; } }
    catch (e) { console.warn('[interiors] cab failed', e); }
    if (!cabShell) legacyAttachCabShell();
  }
  function cabState() {
    const nx = $('nextStName'), nd = $('nextStDist');
    return { kmh: Math.abs(speed) * 3.6, lim: TRAINS[currentTrainId].max * 3.6, thr: activeController() === 'assist' ? assistPct : throttleNotch / 8, brk: brakeNotch / 5, emg: emgBrake,   // same lever value as the HUD bar (assisted = speed-target lever)
      tgt: activeController() === 'assist' && assistPct > 0 ? Math.round(assistPct * TRAINS[currentTrainId].max * 3.6) : (activeController() === 'cruise' ? cruiseKmh : 0),
      sig: (_sigLast && _sigLast.a) || 'g', sigD: (_sigLast && _sigLast.d) || '', next: nx ? nx.textContent : '', nextD: nd ? nd.textContent : '',
      lim: CAB && CAB.state.speedAssist ? psrNowKmh(_hudNearD) : TRAINS[currentTrainId].max * 3.6,
      alert: emgBrake ? 'EMERGENCY BRAKE' : (vcdAlert ? 'VIGILANCE - ACKNOWLEDGE' : (cabSpeedWarn ? 'OVERSPEED - TRACTION CUT' : '')) };
  }
  function cabView() {
    if (camMode !== 1) return null;
    ensureCab();
    const V = cabShell && cabShell.userData.views; if (!V) return null;
    return V[SUBVIEW[1][_intrView[1] % 3]];
  }
  // vehicle-local point -> world, exactly as placeVehicles places vehicle i (without the cosmetic bob / sway)
  const _vlP = new THREE.Vector3(), _vlT = new THREE.Vector3(), _vlR = new THREE.Vector3();
  function vehLocalToWorld(i, sV, lx, ly, lz, out) {
    const n1 = Math.max(1, vehicles.length - 1);
    const c = centers[i] - (centers[i] < 0 ? -1 : 1) * runIn * (i / n1);
    const vs = clamp(sV + trainDir * c, 10, TRACK_LEN - 10);
    const off = laneTrans ? laneOffsetAt(laneTrans, vs) : playerSideOff;
    getPointRight(vs, _vlP, _vlT, _vlR);
    const yaw = Math.atan2(_vlT.x, _vlT.z) + (trainDir < 0 ? Math.PI : 0) + (laneTrans ? -Math.atan(laneSlopeAt(laneTrans, vs)) : 0);
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    return out.set(_vlP.x + _vlR.x * off + lx * cs + lz * sn, RIDE_Y + ly, _vlP.z + _vlR.z * off - lx * sn + lz * cs);
  }
  function cycleSubView() {
    const ok = camMode === 1 ? !!(cabShell && cabShell.userData.views) || _cabPending : (camMode === 7 || camMode === 8) && interiorAvailable();
    if (!ok) return false;
    const n = SUBVIEW[camMode].length;
    _intrView[camMode] = (_intrView[camMode] + 1) % n;
    msg('👁 ' + SUBVIEW_LBL[camMode][_intrView[camMode]], 1600);
    return true;
  }
  let _viewBtnOn = null;
  function syncViewButton() {
    const on = camMode === 1 ? !!(INTR && vehicles[0] && vehicles[0].userData.stockId) : (camMode === 7 || camMode === 8) && interiorAvailable() && !!INTR;
    if (on === _viewBtnOn) return;
    _viewBtnOn = on;
    ['btnView', 'tSeat'].forEach(id => { const el = $(id); if (el) el.classList.toggle('hidden', !on); });
  }
  function legacyAttachCoachInterior() {
    const coach = vehicles[2] || vehicles[vehicles.length - 1];
    if (!coach) return;
    interiorCoachIdx = vehicles.indexOf(coach);
    const len = 17.85;
    const g = new THREE.Group();
    // BackSide inner shell: walls/ceiling visible only from inside the coach
    const shell = new THREE.Mesh(new THREE.BoxGeometry(2.84, 2.9, len - 0.3),
      new THREE.MeshLambertMaterial({ color: 0xd8d2c8, side: THREE.BackSide }));
    shell.position.y = 2.32;
    shell.matrixAutoUpdate = false;
    shell.updateMatrix();
    g.add(shell);
    const M = (c) => new THREE.MeshLambertMaterial({ color: c });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.06, len - 0.6), M(0x4a443c));
    floor.position.y = 1.08;
    floor.matrixAutoUpdate = false;
    floor.updateMatrix();
    g.add(floor);
    const seat = M(0x8a5a3c), frame = M(0x54432e), rack = M(0x6a5a44), dark = M(0x1c1e22);
    const lightM = new THREE.MeshBasicMaterial({ color: 0xfff2d8 });
    const curtCols = [0xc23a5a, 0x2a7a4a, 0x2a5aa0, 0xc07a2a];
    const box = (w, h, d, m, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      g.add(mesh);
      return mesh;
    };
    for (let z = -7; z <= 7; z += 1.75) {
      [-1, 1].forEach(sd => {
        box(1.15, 0.16, 0.85, seat, sd * 0.82, 1.42, z);
        box(1.15, 0.62, 0.14, seat, sd * 1.28, 1.72, z + (sd > 0 ? -0.36 : 0.36));
        box(0.1, 0.42, 0.85, frame, sd * 0.28, 1.2, z);
      });
    }
    [-1, 1].forEach(sd => box(0.62, 0.05, len - 4.6, rack, sd * 1.02, 2.62, 0));
    [-5.4, 0, 5.4].forEach(z => box(0.34, 0.05, 2.6, lightM, 0, 3.4, z));
    const fans = [];
    [-3.4, 3.4].forEach(z => {
      const fan = new THREE.Mesh(new THREE.CircleGeometry(0.42, 12), dark);
      fan.position.set(0, 3.28, z); fan.rotation.x = Math.PI / 2;
      g.add(fan); fans.push(fan);
    });
    for (let z = -6.5; z <= 6.5; z += 2.6) {
      const cm = M(curtCols[Math.floor(Math.abs(z) / 2.6) % curtCols.length]);
      [-1, 1].forEach(sd => box(0.05, 0.75, 0.5, cm, sd * 1.44, 2.15, z + 0.8));
    }
    [-len / 2 + 0.4, len / 2 - 0.4].forEach(z => box(1.1, 2.0, 0.12, dark, 0, 1.9, z));
    g.userData.fans = fans;
    g.visible = false;
    coach.add(g);
    coach.userData.interior = g;
  }
  function updateInteriors(dt) {
    const inCoach = (camMode === 7 || camMode === 8) && interiorCoachIdx >= 0;
    if (inCoach) ensureInterior();
    if (camMode === 1) ensureCab();
    vehicles.forEach((v, i) => {
      if (v.userData.interior) v.userData.interior.visible = inCoach && i === interiorCoachIdx;
    });
    if (vehicles[0]) vehicles[0].children.forEach(o => { if (o.userData.cabHide) o.visible = camMode !== 1; });
    if (cabShell) cabShell.visible = camMode === 1;
    if (cabShell && camMode === 1) {
      cabApplyShellLights();
      if (cabShell.userData.update) cabShell.userData.update(cabState(), dt);
      else cabShell.userData.fans.forEach(f => { if (f.userData.spin) f.rotation.z += dt * 9; });
    }
    const ic = vehicles[interiorCoachIdx];
    if (ic && ic.userData.interior && ic.userData.interior.visible) {
      const I = ic.userData.interior;
      if (CAB) { I.userData.fanSpeed = CAB.fanSpeed(); cabApplyInteriorLights(I); }
      if (I.userData.update) I.userData.update(dt); else if (I.userData.fans) I.userData.fans.forEach(f => { f.rotation.z += dt * 11; });
    }
    syncViewButton();
  }

  // ---- 3D driver cab shell (visible only in Cab camera) ----
  let cabShell = null;
  function legacyAttachCabShell() {
    if (cabShell && cabShell.parent) cabShell.parent.remove(cabShell);
    const loco = vehicles[0];
    if (!loco) { cabShell = null; return; }
    const len = TRAINS[currentTrainId] ? TRAINS[currentTrainId].consist[0][0] : 20;
    const g = new THREE.Group();
    const dark = new THREE.MeshLambertMaterial({ color: 0x23262c });
    const mid = new THREE.MeshLambertMaterial({ color: 0x3a3f46 });
    const screen = new THREE.MeshBasicMaterial({ color: 0x1a4a3a });
    const amber = new THREE.MeshBasicMaterial({ color: 0xd08a2a });
    const box = (w, h, d, m, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    };
    const fz = len / 2 - 1.3;
    // slim dashboard band: sits at the bottom of the seated-eye view, never blocks the track
    box(2.6, 0.26, 0.5, dark, 0, 2.52, fz);
    box(2.6, 0.1, 0.14, mid, 0, 2.68, fz - 0.12);
    box(0.52, 0.3, 0.03, screen, -0.72, 2.42, fz - 0.2);
    box(0.52, 0.3, 0.03, amber, 0.02, 2.42, fz - 0.2);
    box(0.44, 0.26, 0.03, screen, 0.72, 2.42, fz - 0.2);
    box(0.14, 0.14, 0.16, dark, -1.02, 2.62, fz - 0.12);
    box(0.14, 0.14, 0.16, dark, -0.74, 2.62, fz - 0.12);
    [-1.44, 1.44].forEach(x => box(0.09, 1.7, 0.09, dark, x, 3.2, fz - 0.3));
    box(3.0, 0.1, 0.1, dark, 0, 4.05, fz - 0.35);   // roof edge above the windscreen
    box(0.06, 1.75, 0.06, dark, 0, 3.15, fz - 0.3); // centre windscreen split
    box(0.5, 0.5, 0.5, mid, -1.46, 2.4, fz - 0.7);
    box(0.5, 0.5, 0.5, mid, 1.46, 2.4, fz - 0.7);
    const fan = new THREE.Mesh(new THREE.CircleGeometry(0.14, 10), dark);
    fan.position.set(1.05, 2.75, fz - 0.4);
    fan.rotation.x = -0.5;
    fan.userData.spin = true;
    g.add(fan);
    g.userData.fans = [fan];
    g.visible = false;
    loco.add(g);
    cabShell = g;
  }

  let lastPlacedLeadS = null;
  let runIn = 0; // coupler-slack: >0 = rake bunched (braking), <0 = stretched (powering)
  function placeVehicles(leadS, timeSec = 0, spdRatio = 0, dt = 0.05) {
    const dLead = lastPlacedLeadS === null ? 0 : leadS - lastPlacedLeadS;
    let dsWheel = Math.abs(dLead);
    if (dsWheel > 40) dsWheel = 0;
    lastPlacedLeadS = leadS;
    const decel = dt > 0 ? (Math.abs(prevSpeed) - Math.abs(speed)) / dt : 0;
    const runTarget = clamp(decel * 0.45, -0.5, 0.55);
    runIn += (runTarget - runIn) * Math.min(1, dt * 1.6);
    const n1 = Math.max(1, vehicles.length - 1);
    vehicles.forEach((v, i) => {
      spinWheels(v, dsWheel);
      // each car behind the loco shifts a little more; gap never closes (max 0.55 m of 1.35 m)
      const c = centers[i] - (centers[i] < 0 ? -1 : 1) * runIn * (i / n1);
      const vs = clamp(leadS + trainDir * c, 10, TRACK_LEN - 10);
      // snake through the turnout: every car follows the crossover at its own position
      const off = laneTrans ? laneOffsetAt(laneTrans, vs) : playerSideOff;
      getPointRight(vs, _tmpP, _tmpT, _tmpR);
      v.position.set(_tmpP.x + _tmpR.x * off,
        RIDE_Y + Math.sin(timeSec * 6.4 + i * 1.7) * 0.02 * spdRatio * (save.reducedMotion ? 0 : 1),
        _tmpP.z + _tmpR.z * off);
      const yawDiv = laneTrans ? -Math.atan(laneSlopeAt(laneTrans, vs)) : 0;
      const yaw = Math.atan2(_tmpT.x, _tmpT.z) + (trainDir < 0 ? Math.PI : 0) + yawDiv;
      const swayMul = save.reducedMotion ? 0 : 1;
      v.rotation.set(
        Math.sin(timeSec * 5.1 + i * 0.9) * 0.0045 * spdRatio * swayMul,
        yaw,
        Math.sin(timeSec * 1.7 + i * 1.3) * 0.004 * (0.3 + spdRatio) * swayMul
      );
    });
  }

  // =========================================================================
  // 7. 5 BIDIRECTIONAL AI TRAINS ON MULTI-TRACK CORRIDOR (OVERTAKES & CROSSINGS)
  // =========================================================================
  const aiTrains = [];
  // Lightweight merged coach for the long AI rakes: 3 meshes instead of ~26
  function buildMergedCoach(len, sideTex, isLoco, withWheels = true) {
    const g = new THREE.Group();
    const painted = [], dark = [], wheels = [];
    const push = (arr, geo, x, y, z, ry = 0) => arr.push({ geo, m: new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z) });
    push(painted, new THREE.BoxGeometry(2.9, 2.9, len), 0, 2.35, 0);
    push(painted, makeHalfRoofGeo(len - 0.05, 1.45, isLoco ? 0.12 : 0.3), 0, 3.8, 0);
    push(dark, new THREE.BoxGeometry(2.5, 0.55, Math.max(2, len - 9.4)), 0, 0.72, 0);
    [-1, 1].forEach(e => {
      const bz = e * (len * 0.5 - 2.6);
      push(dark, new THREE.BoxGeometry(2.2, 0.35, 3.3), 0, 0.62, bz);
      [-1.05, 1.05].forEach(az => {
        push(dark, axleGeo, 0, 0.46, bz + az);
        [-0.76, 0.76].forEach(wx => {
          if (withWheels) wheels.push({ geo: wheelGeo, m: new THREE.Matrix4().setPosition(wx, 0.46, bz + az) });
        });
      });
    });
    const mk = (arr, mat) => {
      if (!arr.length) return;
      const geo = mergeGeos(arr);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      g.add(mesh);
    };
    mk(painted, new THREE.MeshPhongMaterial({ map: sideTex, shininess: 30, specular: 0x222222 }));
    mk(dark, underMat);
    mk(wheels, wheelMat);
    return g;
  }

  // ---- UPDATE-02 Phase F: AI near level of detail from the procedural stock --------------------------------
  // plan aligned 1:1 with the v4.4 AI consist (same count, same lengths) or null (= v4.4 meshes only)
  function aiStockPlan(label, consistSpec) {
    const D = STOCK && STOCK.catalog && STOCK.catalog.ai && STOCK.catalog.ai[label];
    if (!D) return null;
    const plan = [];
    if (D.loco) plan.push({ id: D.loco[0], livery: D.loco[1] });
    const n = D.cars.length;
    D.cars.forEach((c, i) => plan.push({ id: c[0], livery: c[1], cabEnd: D.unit ? (i === 0 ? 1 : i === n - 1 ? -1 : 0) : 0, variant: i }));
    if (plan.length !== consistSpec.length) { _stockErr.push('ai ' + label + ': plan ' + plan.length + ' != consist ' + consistSpec.length); return null; }
    return plan;
  }
  let _aiLodBuilds = 0, _aiLodFail = 0, _aiLodSwitches = 0, _aiNearCount = 0, _aiNearOv = null;   // _aiNearOv: test override of the near budget
  function aiBuildNear(ai) {
    if (ai.nearMeshes || !ai.stockPlan || ai._nearFailed) return !!ai.nearMeshes;
    const built = [];
    for (let i = 0; i < ai.stockPlan.length; i++) {
      const m = buildStockVehicle(ai.stockPlan[i], ai.lens[i], false);
      if (!m) { built.forEach(x => scene.remove(x)); ai._nearFailed = true; _aiLodFail++; return false; }
      m.visible = false;
      // shadow pass: only the large parts of an AI vehicle cast (body / roof / underframe); small details don't
      m.traverse(o => { if (o.isMesh && o.castShadow) { const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); if (g.boundingSphere.radius < 4) o.castShadow = false; } });
      // AI locos: lamps on (lit like the v4.4 AI loco); trailing unit cab stays dark (handled by STOCK flip / cabEnd)
      scene.add(m); built.push(m);
    }
    ai.nearMeshes = built; _aiLodBuilds++;
    return true;
  }
  function aiApplyLod(ai, vis, lod) {
    const want = lod === 0 && ai.nearMeshes ? ai.nearMeshes : ai.farMeshes;
    const other = want === ai.farMeshes ? ai.nearMeshes : ai.farMeshes;
    if (other) for (let i = 0; i < other.length; i++) other[i].visible = false;
    for (let i = 0; i < want.length; i++) want[i].visible = vis;
    if (want !== ai.meshes) {
      // carry the wheel phase so the switch doesn't jump
      const wr = ai.meshes[0] && ai.meshes[0].userData.wheelRot || 0;
      want.forEach(m => { if (m.userData.wheels) m.userData.wheelRot = wr; });
      ai.meshes = want; _aiLodSwitches++;
    }
  }
  // distance from the visual reference s to the nearest point of the rake
  function aiGap(ai, sNow) {
    const a = ai.s, b = ai.s - ai.dir * ai.len, lo = Math.min(a, b), hi = Math.max(a, b);
    return sNow < lo ? lo - sNow : sNow > hi ? sNow - hi : 0;
  }

  // UPDATE-02 F3: AI randomness from its own seeded stream (one per service) - not the world-generation stream
  const _aiRngs = new Map();
  function aiRand(ai, a, b) { let r = _aiRngs.get(ai.label); if (!r) { r = mulberry32(hashStr('ai:' + ai.label)); _aiRngs.set(ai.label, r); } return a + r() * (b - a); }
  let _aiRecoveries = 0, _aiStaleFixed = 0, _aiParkedPass = 0, _aiQueuePass = 0;
  // ===== UPDATE-07 (4.9.0) — mobile performance, clean HUD, AI LOD consistency =================================
  // ---- AI far LOD from the SAME procedural stock as the near LOD ----------------------------------------------
  // v4.8 built the far rake from the old textured boxes (flat BOXN side texture, container texture) and swapped in
  // the procedural STOCK model at ~600 m. The two did not match, so an oncoming freight visibly "turned into a coal
  // train". Now the far LOD is the near model itself, baked into one mesh per material (shared, cached per stock
  // key): identical look at every distance, ~3–6 draw calls per vehicle, one geometry per vehicle type in memory.
  const _aiFarTpl = new Map();
  const _aiFarVc = new THREE.MeshPhongMaterial({ color: 0xffffff, vertexColors: true, shininess: 14, specular: 0x111111 });
  _aiFarVc.name = 'u7aiFarVc';
  let _aiFarStock = 0, _aiFarLegacy = 0;
  function aiFarTemplate(pl, len) {
    const key = pl.id + '|' + (pl.livery || '') + '|' + len + '|' + (pl.cabEnd || 0) + '|' + (pl.flip ? 1 : 0) + '|' + ((pl.variant || 0) % 5);
    if (_aiFarTpl.has(key)) return _aiFarTpl.get(key);
    let tpl = null;
    try {
      const src = buildStockVehicle(pl, len, false);
      if (src) {
        src.position.set(0, 0, 0); src.rotation.set(0, 0, 0); src.scale.set(1, 1, 1);
        src.updateMatrixWorld(true);
        const groups = new Map(), extra = [];
        src.traverse(o => {
          if (o === src) return;
          if (o.isSprite) { const s = o.clone(); o.matrixWorld.decompose(s.position, s.quaternion, s.scale); extra.push(s); return; }
          if (!o.isMesh || o.isInstancedMesh || !o.geometry || !o.geometry.attributes.position) return;
          if (Array.isArray(o.material)) { const c = new THREE.Mesh(o.geometry, o.material); o.matrixWorld.decompose(c.position, c.quaternion, c.scale); c.castShadow = o.castShadow; extra.push(c); return; }
          const mt = o.material;
          // tiny fittings (bolts, handles, hoses) are invisible beyond a few hundred metres
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          // colour-only materials collapse into ONE vertex-coloured mesh; textured / emissive / transparent keep theirs
          const plain = !mt.map && !mt.emissiveMap && !mt.alphaMap && !mt.transparent && !(mt.opacity < 1) && !(mt.emissive && mt.emissive.getHex()) && mt.color && (mt.isMeshLambertMaterial || mt.isMeshPhongMaterial || mt.isMeshStandardMaterial);
          if (plain && o.geometry.boundingSphere.radius < 0.22) return;
          const gk = plain ? _aiFarVc : mt;
          let g = groups.get(gk); if (!g) groups.set(gk, g = []);
          g.push(o);
        });
        tpl = new THREE.Group();
        groups.forEach((list, mat) => {
          let n = 0;
          const geos = list.map(o => { const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(o.matrixWorld); n += g.attributes.position.count; return g; });
          const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
          const isVc = mat === _aiFarVc;
          const col = (mat.vertexColors || isVc) ? new Float32Array(n * 3) : null;
          let off = 0, hasNor = true;
          geos.forEach((g, gi) => {
            const a = g.attributes, c = a.position.count;
            pos.set(a.position.array, off * 3);
            if (a.normal) nor.set(a.normal.array, off * 3); else hasNor = false;
            if (a.uv && a.uv.itemSize === 2) uv.set(a.uv.array, off * 2);
            if (col) {
              if (a.color && a.color.itemSize === 3) col.set(a.color.array, off * 3); else col.fill(1, off * 3, (off + c) * 3);
              if (isVc) { const mc = list[gi].material.color; for (let k = off * 3; k < (off + c) * 3; k += 3) { col[k] *= mc.r; col[k + 1] *= mc.g; col[k + 2] *= mc.b; } }
            }
            off += c; g.dispose();
          });
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
          geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
          if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
          if (!hasNor) geo.computeVertexNormals();
          geo.computeBoundingSphere();
          const mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = list.some(o => o.castShadow) && geo.boundingSphere.radius >= 4;
          mesh.receiveShadow = false;
          tpl.add(mesh);
        });
        extra.forEach(e => tpl.add(e));
        tpl.userData.aiFar = true;
        if (!tpl.children.length) tpl = null;
      }
    } catch (e) { console.warn('[u7] far LOD bake failed', pl && pl.id, e); tpl = null; }
    _aiFarTpl.set(key, tpl);
    return tpl;
  }
  function aiFarStock(pl, len) {
    if (!pl || (typeof location !== 'undefined' && /[?&]aifar=legacy/.test(location.search))) return null;
    const t = aiFarTemplate(pl, len);
    if (!t) { _aiFarLegacy++; return null; }
    _aiFarStock++;
    const m = t.clone();
    m.userData = { aiFar: true };
    return m;
  }

  // ---- Clean HUD (touch devices): only the view, the speed, the controls ----------------------------------------
  // Station / journey / clock / mission / stop details live behind one small button; the map lives in Cab Tools.
  var _liteOn = false, _liteOdd = false, _liteAcc = 0;
  let _litePeekT = null, _liteSeen = '';
  const LITE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 10.6v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.4" r="1.25" fill="currentColor"/></svg>';
  const MAP_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 4v13.5M15 6.5V20" stroke="currentColor" stroke-width="1.7"/></svg>';
  function litePeek(on) {
    const want = on === undefined ? !document.body.classList.contains('hud-peek') : !!on;
    document.body.classList.toggle('hud-peek', want);
    const b = $('hudInfo'); if (b) { b.setAttribute('aria-expanded', want ? 'true' : 'false'); b.classList.remove('fresh'); }
    if (_litePeekT) { clearTimeout(_litePeekT); _litePeekT = null; }
    if (want) _litePeekT = setTimeout(() => litePeek(false), 8000);
  }
  function liteOpenMap() {
    try { setToolsOpen(false); } catch (e) {}
    const bm = $('bigMap'); if (bm) { bm.classList.remove('hidden'); try { drawMapCanvas(bm, true, sPos); } catch (e) {} }
  }
  function liteInit() {
    // the map button always lives in Cab Tools (all devices); the clean HUD itself is touch-only (or ?lite=1)
    const grid = $('btnSwitchTrk') && $('btnSwitchTrk').parentNode;
    if (grid && !$('btnMapOpen')) {
      const mb = document.createElement('button');
      mb.className = 'mtool'; mb.id = 'btnMapOpen'; mb.type = 'button'; mb.title = 'Route map';
      mb.innerHTML = MAP_ICON + '<span>Map</span>';
      mb.addEventListener('click', liteOpenMap);
      grid.appendChild(mb);
    }
    _liteOn = !!MOBILE_LITE;
    if (!_liteOn) return;
    document.body.classList.add('hud-lite');
    if (!$('hudInfo')) {
      const b = document.createElement('button');
      b.id = 'hudInfo'; b.type = 'button'; b.setAttribute('aria-label', 'Journey details'); b.setAttribute('aria-expanded', 'false');
      b.innerHTML = LITE_ICON + '<span id="hudInfoDist"></span>';
      b.addEventListener('click', (e) => { e.stopPropagation(); litePeek(); });
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      document.body.appendChild(b);
    }
    // a tap on any revealed card folds them away again
    ['topbar', 'missionBox', 'stopPanel', 'clockBox', 'alertStrip'].forEach(id => {
      const el = $(id); if (el) el.addEventListener('click', () => { if (document.body.classList.contains('hud-peek')) litePeek(false); });
    });
    const sp = $('speedo');
    if (sp && !$('psrDisc')) { const d = document.createElement('div'); d.id = 'psrDisc'; d.setAttribute('aria-label', 'Speed limit'); sp.appendChild(d); }
  }
  // monochrome line icons instead of emoji (buttons whose content other modules rewrite are re-checked each tick)
  const _svgI = (d) => '<svg class="lite-ico" viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
  const LITE_ICONS = {
    '📣': _svgI('<path d="M4 10v4h3l6 4V6L7 10z"/><path d="M16.5 9.2a4 4 0 0 1 0 5.6M19 7a7 7 0 0 1 0 10"/>'),
    '🎥': _svgI('<rect x="3.5" y="7" width="12" height="10" rx="2"/><path d="m15.5 10.5 5-3v9l-5-3"/>'),
    '👁': _svgI('<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>'),
    '🚶': _svgI('<circle cx="13" cy="4.6" r="1.7"/><path d="m9.5 21 2.3-6 2.7 2.2V21M8 12l2.6-4.2 3.6.4 2.3 3.6M11.8 15l1-6.6"/>'),
    '🚆': _svgI('<rect x="6" y="3.5" width="12" height="13" rx="3"/><path d="M6 10h12M9 20l1.5-3.5M15 20l-1.5-3.5"/><circle cx="9.5" cy="13.3" r=".6"/><circle cx="14.5" cy="13.3" r=".6"/>'),
    '🔗': _svgI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>')
  };
  function liteIconify(host) {
    if (!host) return;
    const n = host.firstChild;
    if (!n || n.nodeType !== 3) return;
    const t = n.nodeValue.trim().replace(/\uFE0F/g, '');
    const svg = LITE_ICONS[t]; if (!svg) return;
    const span = document.createElement('span'); span.className = 'lite-ico-wrap'; span.innerHTML = svg;
    host.replaceChild(span, n);
  }
  function liteHudTick() {
    ['tHorn', 'tCam', 'tSeat', 'tWalk'].forEach(id => liteIconify($(id)));
    const cb = $('cplBtn'); if (cb) liteIconify(cb.querySelector('i'));
    // speed-limit roundel (from the PSR pill) and the stop distance next to the info button
    const pp = $('psrPill'), d = $('psrDisc');
    if (pp && d) { const m = /(\d+)/.exec(pp.textContent || ''); const v = m ? m[1] : ''; if (d.textContent !== v) d.textContent = v; }
    const sp = $('stopPanel'), di = $('hudInfoDist'), btn = $('hudInfo');
    if (!di || !btn) return;
    let t = '';
    if (sp && !sp.classList.contains('hidden')) { const m = /(\d[\d,.]*\s?k?m)\b/.exec(($('spDist') || {}).textContent || ''); if (m) t = m[1].replace(/\s/g, ' '); }
    if (di.textContent !== t) di.textContent = t;
    btn.classList.toggle('has-dist', !!t);
    // a quiet dot when new guidance arrives while the details are folded away
    const ac = document.getElementById('assistCard'), dc = document.getElementById('dutyCard');
    const sig = (ac && !ac.classList.contains('hidden') ? ac.textContent : '') + '|' + (dc && !dc.classList.contains('hidden') ? (dc.textContent || '').slice(0, 80) : '');
    if (sig !== _liteSeen) { _liteSeen = sig; if (sig !== '|' && !document.body.classList.contains('hud-peek')) btn.classList.add('fresh'); }
  }
  // ===== end UPDATE-07 glue =====================================================================================

  function createAiTrain(startS, dir, consistSpec, sideOff, maxSpd = 24, label = 'Express') {
    const _aiFarPlan = aiStockPlan(label, consistSpec);
    const meshes = [];
    const offs = [];
    let acc = 0;
    const tmplCache = new Map();
    consistSpec.forEach((c, i) => {
      if (i > 0) acc -= (consistSpec[i - 1][0] * 0.5 + c[0] * 0.5 + COUPLER_GAP);
      let m = _aiFarPlan ? aiFarStock(_aiFarPlan[i], c[0]) : null;   // 4.9.0: far LOD = baked near model
      if (m) { /* stock far LOD */ }
      else if (i < 1) {
        m = buildVehicle(c[0], c[1], c[2], c[3], c[4], false, true);
      } else {
        const key = c[1].uuid + '_' + c[0];
        if (!tmplCache.has(key)) tmplCache.set(key, buildMergedCoach(c[0], c[1], c[3], true));
        m = tmplCache.get(key).clone();
      }
      scene.add(m);
      meshes.push(m);
      offs.push(acc);
    });
    // STAGE 2: every AI runs on the correct main for its direction (two were on
    // the opposite main = head-on with the other direction), and carries its
    // length so it can hold clear of yards / other trains
    const freight = /freight|boxn|rack|coal/i.test(label);
    aiTrains.push({
      farMeshes: meshes, nearMeshes: null, stockPlan: _aiFarPlan, lens: consistSpec.map(c => c[0]), _lod: 1,   // UPDATE-02 Phase F
      s: startS, dir, speed: maxSpd * 0.8, maxSpeed: maxSpd, sideOff: dirMain(dir), meshes, offs, label,
      dwell: 0, lastSt: -1, hornCd: 4 + (hashStr('h:' + label) >>> 0) % 800 / 100, laneT: null, lcTimer: 16 + (hashStr('l:' + label) >>> 0) % 2400 / 100,
      len: -offs[offs.length - 1] + 18, freight, yard: null, pend: null, exitGo: false, dwelled: false, hold: null
    });
    void sideOff;
  }

  createAiTrain(TRACK_LEN * 0.16, -1, [
    [18, wap7Side, wap7Front, true, false],
    ...rep(10, [16.5, lhbSide, null, false, false])
  ], -5.2, 26, 'Patna–Tatanagar Superfast');

  createAiTrain(TRACK_LEN * 0.45, -1, [
    [18, wag9Side, wag9Front, true, false],
    ...rep(8, [14.5, containerTex, boxnFront, false, false]),
    ...rep(8, [14.5, boxnSide, null, false, false])
  ], -5.2, 16, 'Bokaro Coal Freight');

  createAiTrain(TRACK_LEN * 0.78, -1, [
    [16.5, vandeSide, vandeFront, false, false],
    ...rep(6, [16.5, vandeSide, null, false, false]),
    [16.5, vandeSide, vandeFront, false, true]
  ], -5.2, 34, 'Katihar–Ranchi Vande Bharat');

  createAiTrain(TRACK_LEN * 0.04, 1, [
    [16.5, vandeSide, vandeFront, false, false],
    ...rep(6, [16.5, vandeSide, null, false, false]),
    [16.5, vandeSide, vandeFront, false, true]
  ], 0.0, 36, '22349 Ranchi–Patna Vande Bharat');

  createAiTrain(TRACK_LEN * 0.52, 1, [
    [18, wap7Side, wap7Front, true, false],
    [16.5, pantrySide, null, false, false],
    ...rep(5, [16.5, rajdhaniSide, null, false, false]),
    [16.5, pantrySide, null, false, false],
    ...rep(3, [16.5, rajdhaniSide, null, false, false])
  ], 0.0, 32, '12309 Rajdhani Express');

  createAiTrain(TRACK_LEN * 0.30, 1, [
    [18, wdm3aSide, wdm3aFront, false, false],
    ...rep(9, [16.5, coachSide, null, false, false])
  ], -5.2, 21, 'Gaya–Ranchi Passenger');

  createAiTrain(TRACK_LEN * 0.62, -1, [
    [18, wag9Side, wag9Front, true, false],
    ...rep(14, [14.5, boxnSide, null, false, false])
  ], 0.0, 15, 'Grand Chord Boxn Rack');

  createAiTrain(TRACK_LEN * 0.90, 1, [
    [16.5, emuSide, emuFront, true, false],
    ...rep(8, [16.5, emuSide, null, false, false]),
    [16.5, emuSide, emuFront, false, true]
  ], 0.0, 25, 'Danapur MEMU Local');

  // Parked (stabled) rakes on the outer numbered tracks of the big yards. They
  // occupy their track, so the traffic system routes around them.
  const parkedRakes = [];
  let parkedGroup = null;
  function buildParkedRakes() {
    if (parkedGroup) {
      const dead = new Set(parkedGroup.children);
      for (let i = distCull.length - 1; i >= 0; i--) if (dead.has(distCull[i].obj)) distCull.splice(i, 1);
      scene.remove(parkedGroup);
    }
    parkedRakes.forEach(r => { if (r.st.yard && r.st.yard.occ[r.no] === r.token) r.st.yard.occ[r.no] = null; });
    parkedRakes.length = 0;
    parkedGroup = new THREE.Group(); parkedGroup.name = 'parkedRakes';
    scene.add(parkedGroup);
    const big = stations.filter(st => st.yard && st.yard.n >= 6);
    const texs = [coachSide, lhbSide, boxnSide, coachSide, lhbSide, locoSide];
    big.forEach((st, bi) => {
      const Y = st.yard;
      const nos = Y.n >= 10 ? [Y.n, Y.n - 1] : [Y.n];
      nos.forEach((no, k) => {
        const off = Y.offs[no - 1];
        const tex = texs[(bi + k) % texs.length];
        const n = Math.max(4, Math.min(9, Math.floor((Y.P * 2 - 70) / 17.9)));
        const tmpl = buildMergedCoach(16.5, tex, false, false);
        const token = { label: `stabled rake on track ${no}`, parked: true };
        Y.occ[no] = token;
        parkedRakes.push({ st, no, token, off, kind: tex === boxnSide ? 'wagon' : tex === lhbSide ? 'lhb' : tex === locoSide ? 'memu' : 'icf', cars: [] });
        for (let i = 0; i < n; i++) {
          const car = tmpl.clone();
          const sv = clamp(st.s + (i - (n - 1) / 2) * 17.9, 40, TRACK_LEN - 40);
          getPointRight(sv, _jnP, _jnT, _jnR);
          car.position.set(_jnP.x + _jnR.x * off, RIDE_Y, _jnP.z + _jnR.z * off);
          car.rotation.y = Math.atan2(_jnT.x, _jnT.z);
          parkedGroup.add(car);
          parkedRakes[parkedRakes.length - 1].cars.push({ mesh: car, s: sv });
          registerCull(car, car.position.clone(), 1200);
        }
      });
    });
  }
  buildParkedRakes();

  // ---- STAGE 2 TRAFFIC: track occupancy + throat (points) locking ----
  // movers: every running train as {who, head, tail, off, div, claims}
  const _movers = [];
  function playerTailS() { return sPos + trainDir * (cplMinC() - 9); }
  function collectMovers() {
    _movers.length = 0;
    const pc = [];
    if (playerGrant && (playerGrant.jn.sE - sPos) * trainDir < 1100) pc.push({ st: playerGrant.jn.st, e: -trainDir });
    if (playerYard && Math.abs(speed) > 1) {
      const Y = playerYard.st.yard, m2 = dirMain(trainDir), off = Y.offs[playerYard.no - 1];
      const ex = Math.abs(off - m2) > 0.5 ? yardAnchor(playerYard.st, m2, trainDir) - trainDir * pathLen(Math.abs(off - m2)) : playerYard.st.s + trainDir * Y.P;
      if ((ex - sPos) * trainDir < 220) pc.push({ st: playerYard.st, e: trainDir });
    }
    const pDiv = !!laneTrans || mainOf(playerSideOff) === null ||
      (playerGrant && Math.abs(playerGrant.jn.st.yard.offs[playerGrant.no - 1] - (mainOf(playerSideOff) ?? dirMain(trainDir))) > 0.5);
    _movers.push({ who: PLAYER_TOKEN, head: cplHeadS(), tail: playerTailS(), off: playerSideOff, div: pDiv, claims: pc });
    cplPushMovers(_movers);   // UPDATE-05: rakes left on a running line
    for (const ai of aiTrains) {
      const c = [];
      if (ai.pend && !ai.hold && (ai.pend.st.s - ai.pend.st.yard.Emax * ai.dir - ai.s) * ai.dir < 1100) c.push({ st: ai.pend.st, e: -ai.dir });   // UPDATE-02 F2c: no claim while held
      if (ai.yard && ai.exitGo) c.push({ st: ai.yard.st, e: ai.dir });
      let div = !!ai.laneT || mainOf(ai.sideOff) === null;
      if (ai.pend && Math.abs(ai.pend.st.yard.offs[ai.pend.no - 1] - ai.sideOff) > 0.5) div = true;
      if (ai.yard && ai.exitGo && Math.abs(ai.sideOff - dirMain(ai.dir)) > 0.5) div = true;
      const parked = !!(ai.yard && !ai.exitGo && !ai.laneT && ai.speed < 0.5);   // UPDATE-02 F2: standing on its own yard track
      _movers.push(ai._mv = { who: ai, head: ai.s, tail: ai.s - ai.dir * ai.len, off: ai.sideOff, div, claims: c, parked });
    }
  }
  function throatRegion(st, e) {
    const a = st.s + e * st.yard.P, b = st.s + e * (st.yard.Emax + 20);
    return a < b ? [a, b] : [b, a];
  }
  // returns the conflicting mover (or null) for a movement through end e of st
  function throatBusy(st, e, me, meDiv, meMain, meTo) {   // UPDATE-02 F2: meTo = the yard-side track offset of this move (optional)
    const [a, b] = throatRegion(st, e);
    let _meMv = null; for (const x of _movers) if (x.who === me) { _meMv = x; break; }   // UPDATE-02 F2b
    for (const mv of _movers) {
      if (mv.who === me) continue;
      const inReg = Math.max(mv.head, mv.tail) >= a && Math.min(mv.head, mv.tail) <= b;
      const claimed = mv.claims.some(c => c.st === st && c.e === e);
      if (!inReg && !claimed) continue;
      // two straight moves on different mains never cross each other
      if (!meDiv && !mv.div && mainOf(mv.off) !== null && Math.abs(mv.off - meMain) > 0.6) continue;
      // UPDATE-02 F2: a train standing on its own (other) yard track behind its signal doesn't foul a straight move
      // generalised: it doesn't foul any move whose lateral span (main <-> target track) excludes its track
      if (mv.parked && !claimed) {
        const to = meDiv ? meTo : meMain;
        if (to !== undefined && to !== null && (mv.off < Math.min(meMain, to) - 0.6 || mv.off > Math.max(meMain, to) + 0.6)) { _aiParkedPass++; continue; }
      }
      // UPDATE-02 F2b: a train queued BEHIND me on my own track can't reach this throat before me - its claim doesn't hold me
      if (!inReg && _meMv && Math.abs(mv.off - _meMv.off) < 1.8) {
        const dm = Math.sign(_meMv.head - _meMv.tail) || 1, dv = Math.sign(mv.head - mv.tail) || 1;
        if (dm === dv && (_meMv.tail - mv.head) * dm > 0) { _aiQueuePass++; continue; }
      }
      return mv;
    }
    return null;
  }
  function occLabel(o) { return o ? (o.isPlayer ? 'your train' : (o.label || 'a train')) : ''; }
  // first station whose entry points for main m lie ahead of s in direction d
  function nextYardAhead(s, d, m) {
    let best = null, br = Infinity;
    for (const st of stations) {
      if (!st.yard || !st.yard.endOk[-d]) continue;
      const r = (yardAnchor(st, m, -d) - s) * d;
      if (r > -1 && r < br) { br = r; best = st; }
    }
    return best ? { st: best, rel: br } : null;
  }
  function aiPickTrack(ai, st, m) {
    const Y = st.yard, stopper = aiStopsAt(ai, st);   // UPDATE-02 G1
    const prec = !stopper && !!aiSvc(ai) && !aiIsTerminus(st, ai.dir) && !!aiFasterBehind(ai, st, ai.dir, 9000, 0);   // UPDATE-02 G6
    const opp = m === MAIN_UP ? MAIN_DN : MAIN_UP;
    const all = Y.offs.map((o, i) => ({ no: i + 1, o }));
    const loops = all.filter(c => mainOf(c.o) === null).sort((a, b) => Math.abs(a.o - m) - Math.abs(b.o - m));
    const own = all.filter(c => Math.abs(c.o - m) < 0.5), other = all.filter(c => Math.abs(c.o - opp) < 0.5);
    const precLoops = prec ? loops.filter(c => aiLoopFits(ai, st, ai.dir, c.o)) : [];
    const list = stopper ? loops.concat(own, other) : precLoops.length ? precLoops.concat(own, other) : own.concat(loops, other);
    if (precLoops.some(c => !Y.occ[c.no])) _aiPrec.looped++;
    for (const c of list) {
      if (Y.occ[c.no] || u7Reserved(st, c.no)) continue;   // UPDATE-06: the duty stabling line
      if (throatBusy(st, -ai.dir, ai, Math.abs(c.o - m) > 0.5, m, c.o)) continue;
      return c.no;
    }
    return 0;
  }
  function aiReleaseYard(ai) {
    if (ai.yard && ai.yard.st.yard.occ[ai.yard.no] === ai) ai.yard.st.yard.occ[ai.yard.no] = null;
    if (ai.pend && ai.pend.st.yard.occ[ai.pend.no] === ai) ai.pend.st.yard.occ[ai.pend.no] = null;
    ai.yard = null; ai.pend = null; ai.exitGo = false; ai.dwelled = false;
  }

  // ---- UPDATE-02 Phase G: AI working timetable (stop patterns, dwell, turnaround, live delay) -------------
  // times are simulated seconds on _aiClock (advances with updateAiTrains); aiTtMin() maps to the timetable clock
  var _SVC = (window.BR3D_U2_DATA && window.BR3D_U2_DATA.aiServices) || null;
  var _aiClock = 0;
  var _aiTtStats = { builds: 0, turnarounds: 0, stubReversals: 0, early: 0, skipped: 0, runRounds: 0 };
  var _aiRtV = new Float32Array(3002);
  function aiSvc(ai) {
    if (ai._svc !== undefined) return ai._svc;
    const s = _SVC && _SVC.services ? _SVC.services.find(x => x.label === ai.label) : null;
    ai._svc = s && _SVC.classes[s.cls] ? { s, c: _SVC.classes[s.cls] } : null;
    return ai._svc;
  }
  function stClassOf(st) { const n = NET.get(st.id), c = n && n.cat; return (_SVC && _SVC.stationClass[c]) || (st.term ? 'major' : 'halt'); }
  function aiIsTerminus(st, d) { return d > 0 ? st.idx === stations.length - 1 : st.idx === 0; }
  // stop set is direction independent (both directions call at the same stations)
  function aiBuildStopSet(ai) {
    const sv = aiSvc(ai), set = new Set();
    if (!sv) { ai._stopSet = set; return set; }
    const rule = sv.c.stop.rule, gap = (sv.c.stop.minGapKm || 0) * 1000, also = sv.s.also || [], skip = sv.s.skip || [];
    let lastS = -Infinity;
    stations.forEach((st, i) => {
      if (!st.yard) return;
      const end = i === 0 || i === stations.length - 1, cls = stClassOf(st);
      let stop = end || also.indexOf(st.id) >= 0;
      if (!stop && skip.indexOf(st.id) < 0) {
        const byRule = rule === 'all' || (rule === 'junction' && (cls === 'junction' || cls === 'major')) || (rule === 'major' && cls === 'major');
        stop = byRule && st.s - lastS >= gap;
      }
      if (stop) { set.add(i); lastS = st.s; }
    });
    ai._stopSet = set;
    return set;
  }
  function aiStopsAt(ai, st) {
    const sv = aiSvc(ai);
    if (!sv) return !ai.freight && (ai.maxSpeed <= 30 || st.term);     // v4.4 rule (no timetable entry)
    if (!ai._stopSet) aiBuildStopSet(ai);
    return ai._stopSet.has(st.idx) || aiIsTerminus(st, ai.dir);
  }
  function aiPlanDwell(ai, st, d) {
    const sv = aiSvc(ai);
    if (!sv) return 19;
    if (aiIsTerminus(st, d)) return st.yard && st.yard.n <= (_SVC.smallTerminusTracks || 4) ? Math.min(sv.c.turnSec, sv.c.turnSmallSec) : sv.c.turnSec;
    return sv.c.dwell[stClassOf(st)] || 0;
  }
  function aiMinDwell(ai, st, d) {
    const sv = aiSvc(ai);
    if (!sv) return 14;
    if (aiIsTerminus(st, d)) return Math.min(sv.c.minTurnSec, aiPlanDwell(ai, st, d));
    return sv.c.minDwell[stClassOf(st)] || 0;
  }
  // run time with the AI kinematics: accel 0.6, cap braking 1.6, stop curve sqrt(2*0.55*d), 40 km/h zones at both ends
  function aiLegSec(ai, s0, s1, v0, slowStartM, slowEndM, stopEnd) {
    const L = Math.abs(s1 - s0);
    if (L < 1) return 0;
    const n = Math.min(3000, Math.max(8, Math.ceil(L / 10))), ds = L / n, V = _aiRtV, vP = 40 / 3.6;
    for (let i = 0; i <= n; i++) { const x = i * ds; V[i] = (x < slowStartM || L - x < slowEndM) ? Math.min(ai.maxSpeed, vP) : ai.maxSpeed; }
    if (stopEnd) V[n] = 0;
    let v = Math.min(Math.max(0, v0 || 0), V[0]); V[0] = v;
    for (let i = 1; i <= n; i++) { v = Math.min(V[i], Math.sqrt(v * v + 2 * 0.6 * ds)); V[i] = v; }
    for (let i = n - 1; i >= 0; i--) V[i] = Math.min(V[i], Math.sqrt(V[i + 1] * V[i + 1] + 2 * 1.6 * ds));
    if (stopEnd) for (let i = 0; i <= n; i++) V[i] = Math.min(V[i], Math.sqrt(2 * 0.55 * Math.max(0, L - i * ds)));
    let t = 0;
    for (let i = 0; i < n; i++) t += 2 * ds / Math.max(0.3, V[i] + V[i + 1]);
    return t;
  }
  function aiStopS(st, d) { return st.s + d * (st.yard.P - 40); }
  function aiSlowIn(st) { return st.yard.Emax + st.yard.P - 40 + 350; }          // loop entry: 40 km/h from 350 m before the points
  function aiSlowOut(ai, st) { return st.yard.Emax - st.yard.P + 40 + ai.len; }  // loop exit: until the tail clears the points
  // build one trip: rows for every station ahead of sHead in direction d (origin row first when originIdx >= 0)
  function aiTtBuild(ai, tDep, sHead, d, v0, originIdx, originArr) {
    const sv = aiSvc(ai);
    if (!sv) return null;
    if (!ai._stopSet) aiBuildStopSet(ai);
    const allow = sv.c.allowance || 0;
    const rows = [];
    let t = tDep, sPrev = sHead, slowStart = 0, vStart = v0 || 0;
    if (originIdx >= 0) {
      const o = stations[originIdx];
      rows.push({ idx: originIdx, kind: 'orig', arr: originArr === undefined ? null : originArr, dep: tDep, run: 0, runS: 0, dwell: 0, minD: 0 });
      slowStart = o && o.yard ? Math.max(0, aiSlowOut(ai, o) - Math.abs(sHead - aiStopS(o, d))) : 0;
      vStart = 0;
    }
    const order = d > 0 ? stations : stations.slice().reverse();
    for (const st of order) {
      if (!st.yard || st.idx === originIdx) continue;
      const term = aiIsTerminus(st, d);
      const stop = term || ai._stopSet.has(st.idx);
      if (stop) {
        const sStop = aiStopS(st, d);
        if ((sStop - sHead) * d < 20) continue;
        const run = aiLegSec(ai, sPrev, sStop, vStart, slowStart, aiSlowIn(st), true);
        const runS = Math.max(15, Math.round(run * (1 + allow) / 15) * 15);      // working-timetable quarter minutes
        const dw = aiPlanDwell(ai, st, d);
        const arr = t + runS;
        rows.push({ idx: st.idx, kind: term ? 'term' : 'stop', arr, dep: arr + dw, run, runS, dwell: dw, minD: aiMinDwell(ai, st, d) });
        t = arr + dw; sPrev = sStop; slowStart = aiSlowOut(ai, st); vStart = 0;
        if (term) break;
      } else {
        if ((st.s - sHead) * d < 1) continue;
        const run = aiLegSec(ai, sPrev, st.s, vStart, slowStart, 0, false);
        rows.push({ idx: st.idx, kind: 'pass', arr: t + Math.round(run * (1 + allow)), dep: null, run, runS: Math.round(run * (1 + allow)), dwell: 0, minD: 0 });
      }
    }
    _aiTtStats.builds++;
    return { dir: d, rows, built: _aiClock };
  }
  // the next trip after the terminus (provisional, for the chart): in-place reversal at the terminal platform
  function aiTtBuildNext(ai, tt) {
    if (!tt || !tt.rows.length) return null;
    const last = tt.rows[tt.rows.length - 1];
    if (last.kind !== 'term') return null;
    const st = stations[last.idx], d = tt.dir;
    const sHead = aiStopS(st, d) + d * ai.offs[ai.offs.length - 1];
    return aiTtBuild(ai, last.dep, sHead, -d, 0, last.idx, last.arr);
  }
  function aiTtNewTrip(ai, tDep, originIdx, originArr) {
    ai.tt = aiTtBuild(ai, tDep, ai.s, ai.dir, originIdx >= 0 ? 0 : ai.speed, originIdx, originArr);
    ai.ttNext = aiTtBuildNext(ai, ai.tt);
    ai._ttK = 0; ai._ttTrip = (ai._ttTrip || 0) + 1; ai._exp = null;
  }
  function aiTtResetAll() {
    aiTrains.forEach(ai => {
      ai._stopSet = null; ai._ttTrip = 0;
      if (!aiSvc(ai)) { ai.tt = null; ai.ttNext = null; return; }
      const here = ai.yard && ai.dwelled ? ai.yard.st.idx : -1;
      aiTtNewTrip(ai, _aiClock, here, undefined);
    });
  }
  function aiTtRow(ai, idx) {
    if (!ai.tt) return null;
    for (let k = ai._ttK || 0; k < ai.tt.rows.length; k++) if (ai.tt.rows[k].idx === idx) return ai.tt.rows[k];
    return null;
  }
  // arrival at a planned stop: record, and return the dwell (never leave before the scheduled departure)
  function aiArrive(ai, st) {
    const d = ai.dir, row = aiTtRow(ai, st.idx), sv = aiSvc(ai);
    if (!sv) return aiRand(ai, 14, 24);
    const minD = aiMinDwell(ai, st, d), plan = aiPlanDwell(ai, st, d);
    let dw = plan;
    if (row) {
      row.aArr = _aiClock; row.plat = ai.yard ? ai.yard.no : null;
      dw = Math.max(minD, row.dep - _aiClock);
    }
    // passenger loading overrun (seeded per service): one stop in four runs a little over
    if (sv.c.loadOverrun > 0 && !aiIsTerminus(st, d) && aiRand(ai, 0, 1) < 0.25) dw += aiRand(ai, 0, 2 * sv.c.loadOverrun * plan);
    return dw;
  }
  // in-place reversal at the terminal platform (a run-round / cab change; not animated)
  function aiReverseInPlace(ai, st) {
    const d = ai.dir, last = ai.offs[ai.offs.length - 1];
    const row = aiTtRow(ai, st.idx);
    ai.s = ai.s + d * last; ai.dir = -d;
    ai.dwelled = true; ai.exitGo = false; ai.lastSt = st.idx; ai.laneT = null; ai.hold = null;
    _aiTtStats.turnarounds++;
    if (row) { row.turned = _aiClock; }
    if (aiSvc(ai)) aiTtNewTrip(ai, row ? row.dep : _aiClock + Math.max(0, ai.dwell), st.idx, row ? row.aArr : undefined);
  }
  function aiTerminusStep(ai, st) {
    if (!ai.dwelled) return;
    // turn round as soon as nobody is watching closely, otherwise at the end of the turnaround
    if (Math.abs(ai.s - sPos) > 1500 || ai.dwell <= 1.5) aiReverseInPlace(ai, st);
  }
  // per-step bookkeeping: departures, passing times, skipped stops
  function aiTtTrack(ai) {
    const tt = ai.tt;
    if (!tt) return;
    const d = ai.dir;
    while (ai._ttK < tt.rows.length) {
      const r = tt.rows[ai._ttK], st = stations[r.idx];
      if (!st || !st.yard) { ai._ttK++; continue; }
      if (r.kind === 'pass') {
        if ((ai.s - st.s) * d >= 0) { r.aPass = _aiClock; r.plat = trackNoAt(st, ai.sideOff) || null; ai._ttK++; continue; }
        break;
      }
      if (r.kind === 'term') break;                                  // closed by the reversal
      if (r.kind === 'orig' || r.aArr !== undefined) {
        if (r.aDep === undefined && ai.speed > 0.3 && ai.dwell <= 0) {
          r.aDep = _aiClock; if (r.plat == null && ai.yard) r.plat = ai.yard.no;
          if (r.dep != null && r.aDep < r.dep - 1) _aiTtStats.early++;
        }
        if (r.aDep !== undefined) { ai._ttK++; continue; }
        break;
      }
      // a planned stop the train has run through (should not happen) -> mark it
      if ((ai.s - d * ai.len - (st.s + d * st.yard.Emax)) * d > 0) { r.skipped = true; _aiTtStats.skipped++; ai._ttK++; continue; }
      break;
    }
  }
  // expected times with delay recovery (running allowance + dwell slack); cached per simulated second
  function aiTtExpect(ai) {
    if (!ai.tt) return null;
    const key = Math.floor(_aiClock);
    if (ai._exp && ai._exp.key === key) return ai._exp;
    const rows = ai.tt.rows, k = ai._ttK || 0, out = new Map(), nx = ai.ttNext ? ai.ttNext.rows : [];
    let delay = 0;
    const cur = rows[k];
    if (cur) {
      const st = stations[cur.idx], d = ai.tt.dir;
      if (cur.kind === 'orig' || cur.aArr !== undefined) {
        const expDep = Math.max(cur.dep, _aiClock + Math.max(0, ai.dwell));
        delay = expDep - cur.dep;
        out.set(cur, { arr: cur.aArr !== undefined ? cur.aArr : cur.arr, dep: expDep });
      } else {
        const tgt = cur.kind === 'pass' ? st.s : aiStopS(st, d);
        const run = aiLegSec(ai, ai.s, tgt, ai.speed, 0, cur.kind === 'pass' ? 0 : aiSlowIn(st), cur.kind !== 'pass');
        const expArr = _aiClock + run;
        delay = Math.max(0, expArr - cur.arr);
        let dep = null;
        if (cur.kind !== 'pass') { dep = cur.kind === 'term' ? Math.max(cur.dep, expArr + cur.minD) : Math.max(cur.dep, expArr + cur.minD); delay = Math.max(0, dep - cur.dep); }
        out.set(cur, { arr: Math.max(expArr, cur.arr - 3600), dep });
      }
    }
    const carry = (r) => {
      if (r.kind === 'pass') { out.set(r, { arr: r.arr + delay, dep: null }); return; }
      delay = Math.max(0, delay - Math.max(0, r.runS - r.run));       // running allowance recovers time
      const arr = r.arr + delay;
      const dep = r.dep == null ? null : Math.max(r.dep, arr + r.minD);
      if (r.kind === 'orig') { out.set(r, { arr: r.arr, dep: r.dep + delay }); return; }
      out.set(r, { arr, dep });
      if (dep != null) delay = Math.max(0, dep - r.dep);
    };
    for (let j = k + 1; j < rows.length; j++) carry(rows[j]);
    for (let j = 0; j < nx.length; j++) carry(nx[j]);
    ai._exp = { key, map: out, delay };
    return ai._exp;
  }
  // G6 precedence: a slower train is looped at a station and waits (max 10 min) for a faster train to overtake
  var _aiPrec = { looped: 0, holds: 0, holdSec: 0, timeouts: 0 };
  function aiFasterBehind(ai, st, d, maxGap, maxEta) {
    for (const f of aiTrains) {
      if (f === ai || f.dir !== d || f.maxSpeed < ai.maxSpeed + 4) continue;
      if (aiStopsAt(f, st)) continue;                                   // it calls here anyway: no overtake needed
      const toSt = (st.s - f.s) * d;                                    // f's head to the station centre
      if (toSt < -st.yard.Emax || toSt > maxGap) continue;
      if ((ai.s - f.s) * d < 0) continue;                               // f is not behind me
      if (!f.yard && !f.laneT && mainOf(f.sideOff) !== dirMain(d)) continue;
      if (maxEta && toSt > 1500 && toSt / Math.max(f.speed, 0.5) > maxEta) continue;
      return f;
    }
    return null;
  }
  // standing room on yard track o between the end of the entry crossover and the exit points
  function aiLoopFits(ai, st, d, o) {
    const m = dirMain(d), pl = pathLen(Math.abs(o - m));
    const inEnd = yardAnchor(st, m, -d) + d * pl, exS = yardAnchor(st, m, d) - d * pl;
    return (exS - inEnd) * d - 6 >= ai.len + 10;
  }
  function aiPrecedence(ai, st, d) {
    if (ai.laneT) return false;                                          // tail still on the entry points: never hold there
    if (ai._precY !== ai.yard) { ai._precY = ai.yard; ai._precSt = st; ai._precT0 = _aiClock; ai._precN = false; }   // per yard visit
    if (_aiClock - ai._precT0 > 600) { if (ai._precN !== 'to') { ai._precN = 'to'; _aiPrec.timeouts++; } return false; }
    const f = aiFasterBehind(ai, st, d, 6000, 300);
    if (!f) return false;
    if (!ai._precN) { ai._precN = true; _aiPrec.holds++; }
    _aiPrec.holdSec += 0.1;
    ai._precBy = f;
    return true;
  }
  function aiTtMin(t) { return ttNow() + (t - _aiClock) / 60; }
  // trains that start inside a station zone own the track they stand on
  function seatTrainsInYards() {
    aiTrains.forEach(ai => {
      aiReleaseYard(ai);
      const st = stationZoneAt(ai.s, 70);
      if (!st) return;
      const no = trackNoAt(st, ai.sideOff);
      if (no && !st.yard.occ[no]) { st.yard.occ[no] = ai; ai.yard = { st, no }; ai.dwelled = true; }
      else ai.s = ai.dir > 0 ? st.yard.lo - 260 : st.yard.hi + 260; // never start two trains on one track
    });
    aiTtResetAll();   // UPDATE-02 Phase G
  }
  seatTrainsInYards();

  const POINTS_KMH = 40;
  function updateAiTrains(dt, playerS) {
    _aiClock += dt;   // UPDATE-02 Phase G
    collectMovers();
    aiTrains.forEach(ai => {
      ai.hornCd -= dt;
      if (ai.laneT) {
        ai.sideOff = laneOffsetAt(ai.laneT, ai.s);
        // keep traversing until the LAST vehicle has cleared the points
        if ((ai.s - ai.dir * ai.len - ai.laneT.s1) * ai.dir >= 0) { ai.sideOff = ai.laneT.to; ai.laneT = null; }
      }
      const d = ai.dir;
      let stopS = null, vCap = ai.maxSpeed, heldBy = null;
      const stopAt = (s) => { if (stopS === null || (s - stopS) * d < 0) stopS = s; };
      if (!ai.yard) {
        const m = mainOf(ai.sideOff) ?? dirMain(d);
        let ny = nextYardAhead(ai.s, d, m);
        // UPDATE-02 F1: a held reservation stays the target until the train is in (no jump to the next station)
        if (ai.pend && (!ny || ny.st !== ai.pend.st)) { ny = { st: ai.pend.st, rel: (yardAnchor(ai.pend.st, m, -d) - ai.s) * d }; _aiStaleFixed++; }
        if (ny && ny.rel < 2600) {
          const st = ny.st, Y = st.yard;
          if (!ai.pend) {
            const no = aiPickTrack(ai, st, m);
            if (no) { Y.occ[no] = ai; ai.pend = { st, no }; }
          }
          const sA = yardAnchor(st, m, -d);
          if (!ai.pend) {
            stopAt(st.s - d * (Y.Emax + 55) - d * 3);           // hold at the approach signal
            ai.hold = st;
          } else {
            ai.hold = null;
            const o = Y.offs[ai.pend.no - 1];
            // track is ours, but the points may still be busy: wait at the signal until clear
            const sigS = st.s - d * (Y.Emax + 55);
            if ((sigS - ai.s) * d > 0 && throatBusy(st, -d, ai, Math.abs(o - m) > 0.5, m, o)) { stopAt(sigS - d * 3); ai.hold = st; }
            else if (ai._mv && !ai._mv.claims.some(c => c.st === st && c.e === -d)) ai._mv.claims.push({ st, e: -d });   // F2c: route set -> claim now
            if (Math.abs(o - m) > 0.5 && ny.rel < 350) vCap = Math.min(vCap, POINTS_KMH / 3.6);
            if ((ai.s - sA) * d >= 0) {                          // over the points -> into the yard
              ai.yard = ai.pend; ai.pend = null; ai.exitGo = false; ai.dwelled = false;
              if (Math.abs(o - m) > 0.5) ai.laneT = ladderEntry(st, m, -d, o);
            }
          }
        } else ai.hold = null;
      }
      if (ai.yard) {
        const st = ai.yard.st, Y = st.yard, o = Y.offs[ai.yard.no - 1];
        const stopper = aiStopsAt(ai, st), termHere = !!aiSvc(ai) && aiIsTerminus(st, d);   // UPDATE-02 G1 / G3
        if (ai.laneT) vCap = Math.min(vCap, POINTS_KMH / 3.6);
        if (stopper && !ai.dwelled) {
          const sStop = st.s + d * (Y.P - 40);
          const dist = (sStop - ai.s) * d;
          if (dist > -2) stopAt(sStop);
          if (dist < 1.5 && ai.speed < 0.4) { ai.dwelled = true; ai.dwell = aiArrive(ai, st); ai.lastSt = st.idx; }   // UPDATE-02 G2
        }
        if (termHere) aiTerminusStep(ai, st);   // UPDATE-02 G3: turnaround + in-place reversal at the route end
        else if (Y.endOk[d]) {
          const m2 = dirMain(d), div = Math.abs(o - m2) > 0.5;
          const exitStart = div ? yardAnchor(st, m2, d) - d * pathLen(Math.abs(o - m2)) : st.s + d * Y.P;
          const toExit = (exitStart - ai.s) * d;
          const _prec = !ai.exitGo && div && !!aiSvc(ai) && (ai.dwelled || !stopper) && ai.dwell <= 0 && toExit < 160 && aiPrecedence(ai, st, d);   // UPDATE-02 G6
          if (_prec) heldBy = 'precedence';
          if (!ai.exitGo && !_prec && (ai.dwelled || !stopper) && ai.dwell <= 0) {
            if (toExit < 160) {
              if (!throatBusy(st, d, ai, div, m2, o)) { ai.exitGo = true; if (ai._mv) { ai._mv.parked = false; ai._mv.claims.push({ st, e: d }); } }   // F2c: publish at once
              else { stopAt(exitStart - d * 6); heldBy = 'throat'; }
            }
          }
          if (!ai.exitGo && toExit < 160) stopAt(exitStart - d * 6);
          if (ai.exitGo && div && (!ai.laneT || !ai.laneT.exit) && toExit <= 0 && toExit > -40 && Math.abs(ai.sideOff - o) < 0.3) { const ex = ladderExit(st, m2, d, o); ex.exit = true; if (ai.laneT) { ex.prev = ai.laneT; ex.prev.prev = null; } ai.laneT = ex; }
          if (ai.exitGo && div && toExit < 300) vCap = Math.min(vCap, POINTS_KMH / 3.6);
          // released once the whole train is clear of the outer points
          if ((ai.s - d * ai.len - (st.s + d * Y.Emax)) * d > 0) aiReleaseYard(ai);
        }
      }
      // UPDATE-02 F4: never run outside a station on a loop offset
      if (!ai.yard && !ai.pend && !ai.laneT && mainOf(ai.sideOff) === null && !stationZoneAt(ai.s, 60)) {
        const to = dirMain(d), L = pathLen(Math.abs(to - ai.sideOff));
        ai.laneT = { from: ai.sideOff, to, s0: ai.s, s1: ai.s + d * L }; vCap = Math.min(vCap, POINTS_KMH / 3.6); _aiRecoveries++;
      }
      // keep clear of any train ahead on the same track (player included)
      for (const mv of _movers) {
        if (mv.who === ai) continue;
        if (Math.abs(mv.off - ai.sideOff) > 1.8) continue;
        const near = Math.min((mv.head - ai.s) * d, (mv.tail - ai.s) * d);
        if (near > 0 && near < 420) { stopAt(ai.s + d * (near - 28)); if (mv.who === PLAYER_TOKEN) heldBy = 'player'; }
      }
      if (heldBy === 'player' && ai.hornCd <= 0 && Math.abs(ai.s - playerS) < 200) { ai.hornCd = 9; playHorn(0.35, false); }
      // kinematics: brake to the stop point, otherwise accelerate to the cap
      let vT = vCap;
      if (stopS !== null) {
        const dist = (stopS - ai.s) * d;
        vT = dist <= 0.4 ? 0 : Math.min(vT, Math.sqrt(2 * 0.55 * dist));
      }
      if (ai.dwell > 0) { ai.dwell -= dt; vT = 0; ai.speed = 0; }
      ai.speed = vT > ai.speed ? Math.min(vT, ai.speed + 0.6 * dt) : Math.max(vT, ai.speed - 1.6 * dt);
      ai.s += d * ai.speed * dt;
      if (stopS !== null && (ai.s - stopS) * d > 0) { ai.s = stopS; ai.speed = 0; }
      aiTtTrack(ai);   // UPDATE-02 G4
      // end of the line: reverse (terminal yard track kept, otherwise cross to the other main)
      if ((ai.s >= TRACK_LEN - 120 && d > 0) || (ai.s <= 120 && d < 0)) {
        ai.dir = -d; ai.lastSt = -1; ai.exitGo = false; ai.dwelled = false; ai.laneT = null;
        _aiTtStats.stubReversals++; if (aiSvc(ai)) aiTtNewTrip(ai, _aiClock, -1);   // UPDATE-02 G3 fallback
        if (!ai.yard) {
          const st = stationZoneAt(ai.s, 200);
          const no = st ? trackNoAt(st, dirMain(ai.dir)) : 0;
          ai.sideOff = dirMain(ai.dir);
          if (st && no && !st.yard.occ[no]) { st.yard.occ[no] = ai; ai.yard = { st, no }; }
        }
      }
      const distPlayer = Math.abs(ai.s - playerS);
      if (distPlayer < 260 && ai.hornCd <= 0 && ai.speed > 4) {
        ai.hornCd = 16;
        const vol = clamp(1 - distPlayer / 260, 0.08, 0.45);
        playHorn(vol, false);
      }
    });
  }

  // ---- UPDATE-02 Phase G: station chart provider (rendered by core/u2/station-chart.js) ----
  function _endName(d) { const st = d > 0 ? stations[stations.length - 1] : stations[0]; return st ? st.en : ''; }
  function _trackRole(st, no) {
    const o = st.yard.offs[no - 1];
    if (Math.abs(o - MAIN_UP) < 0.5) return 'Main → ' + _endName(1);
    if (Math.abs(o - MAIN_DN) < 0.5) return 'Main → ' + _endName(-1);
    return 'Loop';
  }
  function stationBoard(stIdx) {
    const st = stations[stIdx];
    if (!st || !st.yard) return null;
    const Y = st.yard, now = _aiClock, C = (_SVC && _SVC.chart) || { windowMin: 180, keepDepartedMin: 10, maxRows: 14 };
    const rows = [];
    aiTrains.forEach(ai => {
      const sv = aiSvc(ai);
      if (!sv || !ai.tt) return;
      const exp = aiTtExpect(ai);
      const lists = [[ai.tt, true], [ai.ttNext, false]];
      for (const [tt, live] of lists) {
        if (!tt) continue;
        const r = tt.rows.find(x => x.idx === stIdx);
        if (!r) continue;
        const doneT = r.aDep !== undefined ? r.aDep : r.aPass !== undefined ? r.aPass : (r.turned !== undefined ? null : null);
        if (doneT != null && now - doneT > C.keepDepartedMin * 60) continue;
        if (r.skipped) continue;
        if (live && r.kind === 'term' && r.turned !== undefined) continue;   // shown by the new trip's origin row
        const e = exp && exp.map.get(r) || { arr: r.arr, dep: r.dep };
        const d = tt.dir;
        let plat = null, platState = '';
        if (live && ai.yard && ai.yard.st === st) { plat = ai.yard.no; platState = 'on'; }
        else if (live && ai.pend && ai.pend.st === st) { plat = ai.pend.no; platState = 'allotted'; }
        else if (r.plat != null) { plat = r.plat; platState = doneT != null ? 'done' : 'on'; }
        let status, code;
        const late = Math.round(((r.kind === 'orig' ? (e.dep - r.dep) : (r.aArr !== undefined ? r.aArr - r.arr : (r.aPass !== undefined ? r.aPass - r.arr : e.arr - r.arr)))) / 60);
        if (r.aPass !== undefined) { status = 'Passed ' + fmtHM(aiTtMin(r.aPass)); code = 'done'; }
        else if (r.aDep !== undefined) { status = 'Departed ' + fmtHM(aiTtMin(r.aDep)); code = 'done'; }
        else if (live && ai.yard && ai.yard.st === st && (r.aArr !== undefined || r.kind === 'orig')) {
          if (ai.dwell > 0) { const m = Math.ceil(ai.dwell / 60); status = (r.kind === 'term' || (r.kind === 'orig' && r.arr != null) ? 'Turning round' : r.kind === 'orig' ? 'Starts here' : 'On platform') + ' · dep in ' + (ai.dwell < 60 ? Math.ceil(ai.dwell) + ' s' : m + ' min'); code = 'on'; }
          else { status = 'Ready · waiting for the starter signal'; code = 'wait'; }
        } else if (live && ai.hold === st) { status = 'Waiting at the home signal'; code = 'wait'; }
        else if (live && ai.pend && ai.pend.st === st) { status = 'Arriving · route set'; code = 'arr'; }
        else if (!live) { status = 'Next trip'; code = 'plan'; }
        else if (late >= 2) { status = 'Late ' + late + ' min'; code = 'late'; }
        else { status = 'On time'; code = 'ok'; }
        const sortT = r.kind === 'orig' ? e.dep : e.arr;
        rows.push({ who: 'ai', label: ai.label, no: sv.s.no, name: sv.s.name, cls: sv.s.cls, clsLabel: sv.c.label, icon: sv.c.icon || '🚆',
          kind: r.kind, towards: _endName(d), from: _endName(-d),
          schArr: r.kind === 'orig' || r.arr == null ? null : aiTtMin(r.arr), schDep: r.dep == null ? null : aiTtMin(r.dep),
          expArr: r.kind === 'orig' || e.arr == null ? null : aiTtMin(r.aArr !== undefined ? r.aArr : r.aPass !== undefined ? r.aPass : e.arr),
          expDep: e.dep == null ? null : aiTtMin(r.aDep !== undefined ? r.aDep : e.dep),
          plat, platState, track: plat ? _trackRole(st, plat) : '', status, code, lateMin: Math.max(0, late), sortT: aiTtMin(sortT), done: doneT != null });
        break;
      }
    });
    // the player's own train (from its journey timetable)
    try {
      const row = TT.byIdx.get(stIdx);
      if (row && !(row.arr == null && stIdx !== TT.startIdx)) {
        const spec = TRAINS[currentTrainId], PQ = ttPunctuality();
        const schA = row.arr != null ? TT.start + row.arr : null, schD = row.dep != null ? TT.start + row.dep : null;
        const isNext = PQ.row === row;
        const lateM = isNext ? Math.max(0, PQ.lateMin || 0) : 0;
        let plat = null, platState = '';
        if (playerYard && playerYard.st === st) { plat = playerYard.no; platState = 'on'; }
        else if (playerGrant && playerGrant.jn.st === st) { plat = playerGrant.no; platState = 'allotted'; }
        else if (routeNext && routeNext.jn.st === st) { plat = routeNext.no; platState = 'allotted'; }
        const done = !!st.arrTime && (sPos - st.s) * trainDir > (st.yard.Emax || 300);
        const here = stopState && stopState.st === st && stopState.inZone && Math.abs(speed) < 0.4;
        let status, code;
        if (done) { status = 'Departed'; code = 'done'; }
        else if (here) { status = PQ.text.replace(/^[^A-Za-z]+/, ''); code = 'on'; }
        else if (st.arrTime) { status = 'Arrived ' + st.arrTime; code = 'on'; }
        else if (isNext) { status = lateM >= 2 ? 'Late ' + Math.round(lateM) + ' min' : 'On time'; code = lateM >= 2 ? 'late' : 'ok'; }
        else { status = 'Scheduled'; code = 'plan'; }
        const expA = schA == null ? null : (isNext && PQ.eta ? PQ.eta : schA + lateM);
        rows.push({ who: 'player', label: spec.name, no: 'YOU', name: spec.name, cls: 'player', clsLabel: 'Your train', icon: spec.ico || '🚂',
          kind: row.arr == null ? 'orig' : (stIdx === TT.destIdx ? 'term' : 'stop'), towards: _endName(TT.dir), from: _endName(-TT.dir),
          schArr: schA, schDep: stIdx === TT.destIdx ? null : schD, expArr: expA, expDep: stIdx === TT.destIdx || schD == null ? null : Math.max(schD, (expA || schD) + (schD - (schA || schD))),
          plat, platState, track: plat ? _trackRole(st, plat) : '', status, code, lateMin: Math.round(lateM), sortT: expA != null ? expA : schD, done });
      }
    } catch (e) { /* the board never breaks the game */ }
    const nowMin = ttNow();
    const vis = rows.filter(r => r.sortT == null || r.sortT - nowMin <= C.windowMin || r.who === 'player')
      .sort((a, b) => (a.done === b.done ? 0 : a.done ? -1 : 1) || (a.sortT || 0) - (b.sortT || 0)).slice(0, C.maxRows);
    const tracks = Y.offs.map((o, i) => {
      const no = i + 1, oc = Y.occ[no];
      return { no, role: _trackRole(st, no), occ: oc ? (oc.isPlayer ? 'Your train' : oc.parked ? 'Stabled rake' : (aiSvc(oc) ? aiSvc(oc).s.no + ' ' + aiSvc(oc).s.name : (oc.label || 'train'))) : null,
        kind: oc ? (oc.isPlayer ? 'player' : oc.parked ? 'stabled' : 'ai') : null };
    });
    return { st: { idx: st.idx, id: st.id, en: st.en, hi: st.hi, stCode: st.stCode, cls: stClassOf(st), tracks: Y.n, km: Math.round(st.s / 100) / 10 },
      now: nowMin, rows: vis, total: rows.length, tracks };
  }
  function chartDefaultIdx() {
    try { const r = ttNextRow(); if (r) return r.idx; } catch (e) {}
    let best = 0, bd = Infinity;
    stations.forEach((st, i) => { const r = (st.s - sPos) * trainDir; if (r > -60 && r < bd) { bd = r; best = i; } });
    return best;
  }
  window.__br3dChart = {
    stations: () => stations.map((st, i) => ({ idx: i, id: st.id, en: st.en, hi: st.hi, stCode: st.stCode, cls: stClassOf(st), km: Math.round(st.s / 100) / 10 })),
    board: (i) => stationBoard(i), defaultIdx: () => chartDefaultIdx(), fmt: (m) => fmtHM(m), now: () => ttNow()
  };
  function _oldUpdateAiTrainsUnused() {}
  function _legacyUpdateAiTrains(dt, playerS) {
    aiTrains.forEach(ai => {
      ai.hornCd -= dt;
      // periodic visible lane changes through the station throats
      ai.lcTimer -= dt;
      if (ai.lcTimer <= 0 && !ai.laneT && ai.speed > 3) {
        const opts = laneOffsetsAt(ai.s).filter(o => Math.abs(o - ai.sideOff) > 1);
        const tgt = opts.find(o => Math.abs(o - ai.sideOff) > 1 && !aiTrains.some(o2 => o2 !== ai && Math.abs(o2.sideOff - o) < 2 && Math.abs(o2.s - ai.s) < 320));
        if (tgt !== undefined) ai.laneT = { from: ai.sideOff, to: tgt, s0: ai.s, s1: ai.s + ai.dir * 90 };
        ai.lcTimer = rand(22, 50);
      }
      if (ai.laneT) {
        ai.sideOff = laneOffsetAt(ai.laneT, ai.s);
        if ((ai.s - ai.laneT.s1) * ai.dir >= 0) { ai.sideOff = ai.laneT.to; ai.laneT = null; }
      }
      const sameTrack = Math.abs(ai.sideOff - playerSideOff) < 1.8;
      const distAheadInAiDir = (playerS - ai.s) * ai.dir;
      const blockedByPlayer = sameTrack && distAheadInAiDir > 0 && distAheadInAiDir < 240;

      if (blockedByPlayer) {
        ai.speed = Math.max(0, ai.speed - 6.5 * dt);
        if (ai.hornCd <= 0 && distAheadInAiDir < 180) {
          ai.hornCd = 9;
          playHorn(0.35, false);
        }
      } else if (ai.dwell > 0) {
        ai.dwell -= dt;
        ai.speed = 0;
      } else {
        let nearSt = null;
        for (let st of stations) {
          if (ai.maxSpeed > 30 && !st.term) continue;
          const d = Math.abs(ai.s - st.s);
          if (d < 90 && ai.lastSt !== st.idx) {
            nearSt = st;
            break;
          }
        }
        if (nearSt) {
          const d = Math.abs(ai.s - nearSt.s);
          if (d < 8) {
            ai.speed = 0;
            ai.dwell = 7;
            ai.lastSt = nearSt.idx;
          } else {
            ai.speed = Math.max(4, (d / 90) * ai.maxSpeed);
          }
        } else {
          ai.speed += (ai.maxSpeed - ai.speed) * dt * 0.6;
        }
        ai.s += ai.dir * ai.speed * dt;
        if (ai.s >= TRACK_LEN - 120) { ai.dir = -1; ai.sideOff = -5.2; ai.lastSt = -1; }
        if (ai.s <= 120) { ai.dir = 1; ai.sideOff = 0.0; ai.lastSt = -1; }
      }

      const distPlayer = Math.abs(ai.s - playerS);
      if (distPlayer < 260 && ai.hornCd <= 0 && ai.speed > 4) {
        ai.hornCd = 16;
        const vol = clamp(1 - distPlayer / 260, 0.08, 0.45);
        playHorn(vol, false);
      }

    });
  }

  // ---- AI VISUAL LAYER (two-tier simulation) ----
  // The abstract layer (updateAiTrains) always advances every train's journey
  // data on the network. Only the nearest trains within the preset visible
  // budget (GFX preset aiVis × adaptive multiplier) get meshes placed and
  // animated here; the rest keep their meshes hidden (pooled by visibility).
  const _aiOrder = [];
  function placeAiMeshes(sNow) {
    _aiVisibleCount = 0;
    if (!aiTrains.length) return;
    const q = GFX_PRESETS[save.gfx];
    const budget = Math.max(1, Math.round((q.aiVis || 6) * _eff.aiVisMul));
    const range = 2600 * (q.cullMul || 1);
    for (let i = 0; i < aiTrains.length; i++) _aiOrder[i] = aiTrains[i];
    _aiOrder.length = aiTrains.length;
    _aiOrder.sort((a, b) => Math.abs(a.s - sNow) - Math.abs(b.s - sNow));
    // UPDATE-02 Phase F: nearest trains (already sorted) get the stock LOD0 within the preset's near budget
    let nearLeft = _aiNearOv !== null ? _aiNearOv : Math.floor((q.aiNear || 0) * Math.min(1, _eff.aiVisMul));
    const nearIn = 600 * (q.cullMul || 1), nearOut = 720 * (q.cullMul || 1);
    _aiNearCount = 0;
    for (let k = 0; k < _aiOrder.length; k++) {
      const ai = _aiOrder[k];
      const vis = k < budget && Math.abs(ai.s - sNow) < range;
      let lod = 1;
      if (vis && nearLeft > 0 && ai.stockPlan && !ai._nearFailed && aiGap(ai, sNow) < (ai._lod === 0 ? nearOut : nearIn)) {
        if (aiBuildNear(ai)) { lod = 0; nearLeft--; _aiNearCount++; }
      }
      if (ai._vis !== vis || ai._lod !== lod) {
        ai._vis = vis; ai._lod = lod;
        aiApplyLod(ai, vis, lod);
      }
      if (!vis) continue;
      _aiVisibleCount++;
      ai.meshes.forEach((m, i) => {
        spinWheels(m, Math.min(5, Math.abs(ai.s - (ai._ps === undefined ? ai.s : ai._ps))));
        const vs = clamp(ai.s + ai.dir * ai.offs[i], 10, TRACK_LEN - 10);
        const off = ai.laneT ? laneOffsetAt(ai.laneT, vs) : ai.sideOff;
        getPointRight(vs, _tmpP, _tmpT, _tmpR);
        m.position.set(_tmpP.x + _tmpR.x * off,
          RIDE_Y + Math.sin(simTime * 6.4 + i * 1.7) * 0.018 * clamp(ai.speed / 30, 0, 1) * (save.reducedMotion ? 0 : 1),
          _tmpP.z + _tmpR.z * off);
        const yawDiv = ai.laneT ? -Math.atan(laneSlopeAt(ai.laneT, vs)) : 0;
        m.rotation.y = Math.atan2(_tmpT.x, _tmpT.z) + (ai.dir < 0 ? Math.PI : 0) + yawDiv;
      });
      ai._ps = ai.s;
    }
  }

  // =========================================================================
  // 8. AUDIO ENGINE (WEBAUDIO SYNTHESIS + BILINGUAL SPEECHSYNTHESIS)
  // =========================================================================
  let audioCtx = null;
  let masterGain = null;
  let rollGain = null;
  let squealGain = null;

  let noiseBuf = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = save.sfx ? 0.9 : 0;
      masterGain.connect(audioCtx.destination);

      const bufSize = audioCtx.sampleRate * 2;
      noiseBuf = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.03 * white) / 1.03;
        lastOut = data[i];
        data[i] *= 2.8;
      }

      const rollSrc = audioCtx.createBufferSource();
      rollSrc.buffer = noiseBuf;
      rollSrc.loop = true;
      const rollFilter = audioCtx.createBiquadFilter();
      rollFilter.type = 'lowpass';
      rollFilter.frequency.value = 260;
      rollGain = audioCtx.createGain();
      rollGain.gain.value = 0;
      rollSrc.connect(rollFilter);
      rollFilter.connect(rollGain);
      rollGain.connect(masterGain);
      rollSrc.start();

      const sqSrc = audioCtx.createBufferSource();
      sqSrc.buffer = noiseBuf;
      sqSrc.loop = true;
      const sqFilter = audioCtx.createBiquadFilter();
      sqFilter.type = 'bandpass';
      sqFilter.frequency.value = 2100;
      sqFilter.Q.value = 9;
      squealGain = audioCtx.createGain();
      squealGain.gain.value = 0;
      sqSrc.connect(sqFilter);
      sqFilter.connect(squealGain);
      squealGain.connect(masterGain);
      sqSrc.start();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    buildEngineAudio();
    buildAmbience();
    loadSamples();
  }

  // =========================================================================
  // STAGE 3: REAL RECORDED SOUNDS (assets/audio — licences in assets/audio/LICENSES.md)
  // WAP-7 horn, onboard rolling, WAP-4 traction, rail-joint hits, platform ambience
  // and passing-train rumble. Synthesis stays as an automatic fallback.
  // =========================================================================
  const SMP = { ok: false, loading: false, buf: {}, man: null };
  let smpRoll = null, smpLoco = null, smpStation = null, smpPass = null;
  function loadSamples() {
    if (SMP.loading || !audioCtx) return;
    SMP.loading = true;
    const base = 'assets/audio/';
    const decode = (ab) => new Promise((res, rej) => audioCtx.decodeAudioData(ab, res, rej));
    fetch(base + 'manifest.json').then(r => { if (!r.ok) throw new Error('manifest ' + r.status); return r.json(); }).then(man => {
      SMP.man = man;
      return Promise.all(Object.keys(man).map(k => fetch(base + man[k].file)
        .then(r => { if (!r.ok) throw new Error(man[k].file + ' ' + r.status); return r.arrayBuffer(); })
        .then(decode).then(b => { SMP.buf[k] = b; })));
    }).then(() => {
      buildSampleLayers();
      SMP.ok = true;
      window.__BR3D_AUDIO = { samples: Object.keys(SMP.buf), ok: true };
    }).catch(e => {
      console.warn('[audio] recorded samples unavailable, using synthesis:', e && e.message);
      window.__BR3D_AUDIO = { samples: Object.keys(SMP.buf), ok: false, err: String(e && e.message) };
    });
  }
  function loopLayer(key) {
    const v = SMP.man[key], b = SMP.buf[key];
    if (!b) return null;
    const s = audioCtx.createBufferSource();
    s.buffer = b; s.loop = true;
    s.loopStart = v.loopStart; s.loopEnd = v.loopStart + v.loopLen;
    const filt = audioCtx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 16000; filt.Q.value = 0.5;
    const gain = audioCtx.createGain(); gain.gain.value = 0;
    s.connect(filt); filt.connect(gain); gain.connect(masterGain);
    // random start phase so two loops never sound "in step"
    s.start(0, v.loopStart + Math.random() * v.loopLen);
    return { src: s, filt, gain };
  }
  function buildSampleLayers() {
    if (smpRoll) return;
    smpRoll = loopLayer('roll');
    smpLoco = loopLayer('loco');
    smpStation = loopLayer('station');
    smpPass = loopLayer('pass');
  }
  function smooth01(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function insideView() { return camMode === 1 || camMode === 7 || camMode === 8; }
  // one wheel-set over a rail joint: random recorded hit, pitch follows speed
  function playJointHit(vol, when, rate) {
    const b = SMP.buf.joints, hits = SMP.man && SMP.man.joints && SMP.man.joints.hits;
    if (!b || !hits) return;
    const h = hits[(Math.random() * hits.length) | 0];
    const s = audioCtx.createBufferSource(); s.buffer = b;
    s.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
    const f = audioCtx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.value = insideView() ? 1500 : 5200;
    const g = audioCtx.createGain(); g.gain.value = vol;
    s.connect(f); f.connect(g); g.connect(masterGain);
    s.start(when, h[0], h[1] / s.playbackRate.value + 0.02);
  }
  function playJoint(vol, echo) {
    if (!audioCtx || !SMP.ok) return false;
    const T = audioCtx.currentTime, spd = Math.abs(speed);
    const rate = 0.82 + clamp(spd / 30, 0, 1) * 0.3;
    playJointHit(vol, T, rate);
    if (echo) playJointHit(vol * 0.8, T + echo, rate);
    return true;
  }
  // ---- Horn: real WAP-7 air horn, sounds for as long as it is held ----
  let hornVoice = null, hornHeld = false, hornSafety = 0;
  function hornVol() { return save.vol && save.vol.horn != null ? save.vol.horn : 0.95; }
  function hornStart(vol) {
    if (!audioCtx || !SMP.ok || !save.sfx) return false;
    if (hornVoice) return true;
    const T = audioCtx.currentTime, hm = SMP.man.hornLoop;
    const G = audioCtx.createGain();
    G.gain.value = 0.95 * vol * hornVol() * (tunnelDark > 0.3 ? 1.25 : 1);
    G.connect(masterGain);
    const a = audioCtx.createBufferSource(); a.buffer = SMP.buf.horn;
    const ga = audioCtx.createGain(); ga.gain.value = 1;
    a.connect(ga); ga.connect(G); a.start(T);
    const l = audioCtx.createBufferSource(); l.buffer = SMP.buf.hornLoop; l.loop = true;
    l.loopStart = hm.loopStart; l.loopEnd = hm.loopStart + hm.loopLen;
    const gl = audioCtx.createGain(); gl.gain.value = 0;
    l.connect(gl); gl.connect(G);
    const tx = T + 1.22;                 // hand over to the sustain loop before the recorded tail
    l.start(tx, hm.loopStart);
    ga.gain.setValueAtTime(1, tx); ga.gain.linearRampToValueAtTime(0, tx + 0.18);
    gl.gain.setValueAtTime(0, tx); gl.gain.linearRampToValueAtTime(1, tx + 0.18);
    hornVoice = { G, a, l, t0: T };
    clearTimeout(hornSafety);
    hornSafety = setTimeout(hornStop, hornHeld ? 12000 : 900);
    return true;
  }
  function hornStop() {
    clearTimeout(hornSafety);
    if (!hornVoice || !audioCtx) return;
    const v = hornVoice; hornVoice = null;
    const T = audioCtx.currentTime, tEnd = Math.max(T, v.t0 + 0.38);
    v.G.gain.cancelScheduledValues(tEnd);
    v.G.gain.setValueAtTime(v.G.gain.value, tEnd);
    v.G.gain.setTargetAtTime(0.0001, tEnd, 0.075);
    try { v.a.stop(tEnd + 0.6); v.l.stop(tEnd + 0.6); } catch (e) {}
  }
  // distant / other-train horn: same recording, slightly different pitch per loco, air-absorbed
  function playHornSample(vol) {
    if (!audioCtx || !SMP.ok) return false;
    const T = audioCtx.currentTime;
    const s = audioCtx.createBufferSource(); s.buffer = SMP.buf.horn;
    s.playbackRate.value = 0.9 + Math.random() * 0.14;
    const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900 + vol * 3000;
    const g = audioCtx.createGain(); g.gain.value = vol * hornVol() * 0.9;
    s.connect(f); f.connect(g); g.connect(masterGain);
    s.start(T);
    return true;
  }
  function updateSampleAudio(dt, spd, spdNorm, tType) {
    if (!SMP.ok || !smpRoll) return;
    const T = audioCtx.currentTime, inside = insideView();
    // rolling: only while the wheels turn — total silence at a stand
    const roll = smooth01(0.25, 5, spd) * (0.28 + 0.72 * spdNorm) * 0.62 * (1 + 0.6 * tunnelDark);
    smpRoll.gain.gain.setTargetAtTime(roll, T, 0.12);
    smpRoll.src.playbackRate.setTargetAtTime(0.74 + 0.5 * spdNorm, T, 0.2);
    smpRoll.filt.frequency.setTargetAtTime(inside ? 2600 : 9000, T, 0.1);
    // traction: rises with throttle effort, plus a little with speed (blowers)
    if (smpLoco) {
      let loco = 0;
      if (tType === 'electric') {
        const eff = clamp(thrResp, 0, 1);
        loco = 0.5 * eff * (0.35 + 0.65 * smooth01(0, 4, spd)) + 0.12 * spdNorm * smooth01(0.3, 3, spd);
        if (inside) loco *= 0.55;
      }
      smpLoco.gain.gain.setTargetAtTime(loco * (1 + 0.5 * tunnelDark), T, 0.25);
      smpLoco.src.playbackRate.setTargetAtTime(0.86 + 0.28 * spdNorm, T, 0.3);
      smpLoco.filt.frequency.setTargetAtTime(inside ? 1400 : 12000, T, 0.1);
    }
    // other trains close by: real passing rumble, louder and brighter as they near
    if (smpPass) {
      let best = 0, bestV = 0;
      for (const ai of aiTrains) {
        const d = Math.hypot(Math.abs(ai.s - sPos), Math.abs(ai.sideOff - playerSideOff) * 3);
        const w = Math.pow(clamp(1 - d / 380, 0, 1), 2) * clamp(ai.speed / 14, 0, 1);
        if (w > best) { best = w; bestV = ai.speed; }
      }
      smpPass.gain.gain.setTargetAtTime(best * 0.75 * (inside ? 0.5 : 1), T, 0.2);
      smpPass.src.playbackRate.setTargetAtTime(0.8 + clamp(bestV / 30, 0, 1) * 0.35, T, 0.3);
      smpPass.filt.frequency.setTargetAtTime(600 + best * 9000, T, 0.2);
    }
  }

  // ---- Ambient zone audio: landscape bed + station crowd + rain + birds ----
  // Three filtered noise loops cross-faded by surroundings; smooth setTargetAtTime
  // ramps mean zones blend gradually, never popping.
  let ambGain = null, crowdGain = null, rainGain = null, ambBuilt = false;
  function envVol() { return save.vol && save.vol.env != null ? save.vol.env : 0.8; }
  function buildAmbience() {
    if (ambBuilt || !audioCtx) return;
    ambBuilt = true;
    const mk = (type, freq, q) => {
      const src = audioCtx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const f = audioCtx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = audioCtx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(masterGain); src.start();
      return g;
    };
    ambGain = mk('lowpass', 300, 0.4);
    // slow amplitude modulation makes the crowd murmur swell and fade.
    // STAGE 3 FIX: the LFO used to be wired straight into the crowd gain AudioParam.
    // WebAudio ADDS connected signals to the param value, so with the crowd "off"
    // (gain 0) the gain still swung ±0.3: a loud swelling hiss everywhere, most
    // noticeable at a stand. The LFO now drives a separate modulation stage that sits
    // AFTER the crowd gain, so gain 0 really is silence.
    {
      const src2 = audioCtx.createBufferSource(); src2.buffer = noiseBuf; src2.loop = true;
      const f2 = audioCtx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 850; f2.Q.value = 0.6;
      const cg = audioCtx.createGain(); cg.gain.value = 0;
      const mod = audioCtx.createGain(); mod.gain.value = 0.7;
      const lfo = audioCtx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.45;
      const lfoG = audioCtx.createGain(); lfoG.gain.value = 0.3;
      lfo.connect(lfoG); lfoG.connect(mod.gain); lfo.start();
      src2.connect(f2); f2.connect(cg); cg.connect(mod); mod.connect(masterGain); src2.start();
      crowdGain = cg;
    }
    rainGain = mk('bandpass', 3400, 0.35);
  }
  function playChirp() {
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    const notes = randi(2, 4);
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.09 + Math.random() * 0.05);
      const o = audioCtx.createOscillator(); o.type = 'sine';
      const f0 = randi(2600, 4200);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.72, t + 0.07);
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.045 * envVol(), t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      o.connect(g); g.connect(masterGain);
      o.start(t); o.stop(t + 0.1);
    }
  }
  function updateAmbience(dt) {
    if (!audioCtx || !ambGain) return;
    const T = audioCtx.currentTime, V = envVol();
    const L = landscapeAt(sPos), nm = (L && L.name) || '';
    let forest = 0, urban = 0, industrial = 0;
    if (/forest/i.test(nm)) forest = 1;
    else if (/industrial|coal/i.test(nm)) { industrial = 0.85; urban = 0.35; }
    else if (/metro|city/i.test(nm)) urban = 1;
    else if (/plateau|pargana|south/i.test(nm)) forest = 0.35;
    let stationW = 0;
    for (const st of stations) { const d = Math.abs(st.s - sPos); if (d < 160) { stationW = Math.max(stationW, 1 - d / 160); } }
    // STAGE 3: the old filtered-noise "landscape bed" hissed even with the train at a stand.
    // It now only exists as a faint air rush while moving; at a stand the cab is quiet.
    const mv = smooth01(0.5, 8, Math.abs(speed));
    ambGain.gain.setTargetAtTime(V * mv * (0.006 + urban * 0.012 + industrial * 0.014), T, 0.9);
    const fest = IR_THEMES[save.theme].fest ? 1.4 : 1;
    if (SMP.ok && smpStation) {
      crowdGain.gain.setTargetAtTime(0, T, 0.3);
      smpStation.gain.gain.setTargetAtTime(V * stationW * 0.30 * fest * (insideView() ? 0.45 : 1), T, 0.9);
      smpStation.filt.frequency.setTargetAtTime(insideView() ? 1800 : 12000, T, 0.2);
    } else {
      crowdGain.gain.setTargetAtTime(V * stationW * 0.012 * fest, T, 0.9);
    }
    rainGain.gain.setTargetAtTime(V * envE.rainAmt * 0.15, T, 0.5);
    if (forest > 0.3 && envE.birds > 0.3 && Math.random() < dt * 0.55) playChirp();
  }

  // ---- Extra engine layers: joint clacks, traction whine, diesel chug, steam chuffs, wind ----
  let clackBuf = null, clackAcc = 0, chuffAcc = 0;
  let motOsc1 = null, motOsc2 = null, motGain = null, motFilter = null;
  let chugSrc = null, chugFilter = null, chugAM = null, chugGain = null, chugLFO = null, chugLFOGain = null;
  let steamHissGain = null, windGain = null;
  function tractionType() {
    const _sp = TRAINS[currentTrainId];
    if (_sp && _sp.traction) return _sp.traction === 'steam' ? 'steam' : _sp.traction === 'diesel' ? 'diesel' : 'electric';   // UPDATE-02 custom
    if (save.selTrain === 'wdm3a') return 'diesel';
    if (save.selTrain === 'steam') return 'steam';
    return 'electric';
  }
  function buildEngineAudio() {
    if (clackBuf || !audioCtx) return;
    const sr = audioCtx.sampleRate;
    clackBuf = audioCtx.createBuffer(1, sr * 0.2, sr);
    const d = clackBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 34);
    }
    // electric traction-motor whine (soft detuned triangles, heavily filtered - no buzzy edge)
    motFilter = audioCtx.createBiquadFilter();
    motFilter.type = 'lowpass'; motFilter.frequency.value = 700; motFilter.Q.value = 0.4;
    motGain = audioCtx.createGain(); motGain.gain.value = 0;
    motOsc1 = audioCtx.createOscillator(); motOsc1.type = 'triangle';
    motOsc2 = audioCtx.createOscillator(); motOsc2.type = 'triangle';
    motOsc1.frequency.value = 60; motOsc2.frequency.value = 60.7;
    motOsc1.connect(motFilter); motOsc2.connect(motFilter);
    motFilter.connect(motGain); motGain.connect(masterGain);
    motOsc1.start(); motOsc2.start();
    // diesel chug: band-limited noise amplitude-chopped by a square LFO
    chugFilter = audioCtx.createBiquadFilter();
    chugFilter.type = 'lowpass'; chugFilter.frequency.value = 190; chugFilter.Q.value = 0.6;
    chugAM = audioCtx.createGain(); chugAM.gain.value = 0.5;
    chugGain = audioCtx.createGain(); chugGain.gain.value = 0;
    const chugSrcN = audioCtx.createBufferSource();
    chugSrcN.buffer = noiseBuf; chugSrcN.loop = true;
    chugSrc = chugSrcN;
    chugLFO = audioCtx.createOscillator(); chugLFO.type = 'sine'; chugLFO.frequency.value = 4;
    chugLFOGain = audioCtx.createGain(); chugLFOGain.gain.value = 0.45;
    chugLFO.connect(chugLFOGain); chugLFOGain.connect(chugAM.gain);
    chugSrcN.connect(chugFilter); chugFilter.connect(chugAM); chugAM.connect(chugGain);
    chugGain.connect(masterGain);
    chugSrcN.start(); chugLFO.start();
    // steam idle hiss / blower
    const hiss = audioCtx.createBufferSource();
    hiss.buffer = noiseBuf; hiss.loop = true;
    const hf = audioCtx.createBiquadFilter(); hf.type = 'highpass'; hf.frequency.value = 900;
    steamHissGain = audioCtx.createGain(); steamHissGain.gain.value = 0;
    const hgate = audioCtx.createGain(); hgate.gain.value = 0.55;
    hiss.connect(hf); hf.connect(hgate); hgate.connect(steamHissGain); steamHissGain.connect(masterGain);
    hiss.start();
    // wind rush at speed
    const wnd = audioCtx.createBufferSource();
    wnd.buffer = noiseBuf; wnd.loop = true;
    const wf = audioCtx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 2600; wf.Q.value = 0.5;
    windGain = audioCtx.createGain(); windGain.gain.value = 0;
    wnd.connect(wf); wf.connect(windGain); windGain.connect(masterGain);
    wnd.start();
  }
  function playClack(vol, when, echo) {
    if (!audioCtx || !masterGain) return;
    const t0 = when || audioCtx.currentTime;
    for (let k = 0; k < 2; k++) {
      const t = t0 + k * 0.075;
      const src = audioCtx.createBufferSource(); src.buffer = clackBuf;
      const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700 + k * 130; bp.Q.value = 1.1;
      const lp = audioCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      src.connect(bp); bp.connect(lp); lp.connect(g); g.connect(masterGain);
      src.start(t); src.stop(t + 0.12);
    }
    if (echo) playClack(vol * 0.4, t0 + echo, 0);
  }
  function playSqueal(dur = 1.2, vol = 0.02) {
    if (!audioCtx || !squealGain) return;
    const T = audioCtx.currentTime;
    squealGain.gain.setTargetAtTime(vol, T, 0.06);
    setTimeout(() => {
      if (audioCtx) squealGain.gain.setTargetAtTime((brakeNotch > 0 && Math.abs(speed) > 8) ? 0.02 : 0, audioCtx.currentTime, 0.12);
    }, dur * 1000);
  }
  function playChuff(vol) {
    if (!audioCtx || !masterGain) return;
    const t = audioCtx.currentTime;
    const src = audioCtx.createBufferSource(); src.buffer = clackBuf;
    const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.7;
    const lp = audioCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    src.connect(bp); bp.connect(lp); lp.connect(g); g.connect(masterGain);
    src.start(t); src.stop(t + 0.3);
  }
  function updateTrainAudio(dt) {
    if (!audioCtx || !masterGain) return;
    const spd = Math.abs(speed);
    const spdNorm = clamp(spd / (TRAINS[currentTrainId] ? TRAINS[currentTrainId].max : 33), 0, 1);
    const moving = spd > 0.5;
    const tType = tractionType();
    const T = audioCtx.currentTime;
    const inTun = tunnelDark > 0.3;

    rollGain.gain.setTargetAtTime(SMP.ok ? 0 : spdNorm * 0.16 * (1 + 0.7 * tunnelDark), T, 0.08);
    updateSampleAudio(dt, spd, spdNorm, tType);
    const isBrakingHard = (brakeNotch > 0 || emgBrake) && spd > 8;
    squealGain.gain.setTargetAtTime(isBrakingHard ? 0.02 : 0, T, 0.06);
    if (windGain) windGain.gain.setTargetAtTime(spdNorm * spdNorm * 0.038, T, 0.15);

    // clickety-clack: rail joints every ~13 m, doubled when the trailing bogie hits the same joint
    if (moving) {
      clackAcc += spd * dt;
      if (clackAcc >= 13) {
        clackAcc -= 13;
        const vol = clamp(spd / 28, 0.12, 1) * 0.34 * (1 + 0.8 * tunnelDark);
        const echo = clamp(9 / Math.max(4, spd), 0.12, 0.9);
        if (!playJoint(vol * (insideView() ? 0.75 : 1.15), echo)) playClack(vol, 0, echo);
      }
    } else clackAcc = 0;

    if (tType === 'electric' && motGain) {
      const f = 62 + spd * 8.5;
      motOsc1.frequency.setTargetAtTime(f, T, 0.1);
      motOsc2.frequency.setTargetAtTime(f * 1.011, T, 0.1);
      motFilter.frequency.setTargetAtTime(320 + spd * 13, T, 0.1);
      motGain.gain.setTargetAtTime(SMP.ok ? (spd > 2.5 ? 0.004 + spdNorm * 0.004 : 0) : (spd > 2.5 ? 0.024 + spdNorm * 0.02 : 0), T, 0.2);
      if (chugGain) chugGain.gain.setTargetAtTime(0, T, 0.05);
      if (steamHissGain) steamHissGain.gain.setTargetAtTime(0, T, 0.05);
    } else if (tType === 'diesel' && chugGain) {
      chugLFO.frequency.setTargetAtTime(3.6 + spdNorm * 6.5, T, 0.2);
      chugGain.gain.setTargetAtTime((spd > 0.3 || thrResp > 0.05 ? 0.02 : 0.007) + spdNorm * 0.05, T, 0.2);
      if (motGain) motGain.gain.setTargetAtTime(0, T, 0.05);
      if (steamHissGain) steamHissGain.gain.setTargetAtTime(0, T, 0.05);
    } else if (tType === 'steam' && steamHissGain) {
      steamHissGain.gain.setTargetAtTime(spd > 0.3 ? 0.012 : 0.003, T, 0.3);
      if (motGain) motGain.gain.setTargetAtTime(0, T, 0.05);
      if (chugGain) chugGain.gain.setTargetAtTime(0, T, 0.05);
      if (moving) {
        chuffAcc += spd * dt;
        if (chuffAcc >= 2.2) { chuffAcc -= 2.2; playChuff(clamp(spd / 20, 0.2, 1) * 0.4); }
      }
    }
  }

  function playHorn(vol = 1.0, isPlayer = true) {
    if (isPlayer) cabHornT = simTime;
    if (isPlayer && activeMission !== null) {
      mHorns++;
      lastHornS = sPos;
      lastHornT = simTime;
    }
    if (!save.sfx || !audioCtx || !masterGain) return;
    if (isPlayer ? hornStart(vol) : playHornSample(vol)) return;   // STAGE 3: real recording
    const now = audioCtx.currentTime;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.3 * vol, now + 0.06);
    gain.gain.setValueAtTime(0.28 * vol, now + 1.55);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.1);
    filter.connect(gain);
    gain.connect(masterGain);

    // Classic Indian Railways loco horn: deep reedy bass blast (root + fifth),
    // slow vibrato, long loud sustain with a drooping tail — the WAP/WDM signature
    const lp2 = audioCtx.createBiquadFilter();
    lp2.type = 'lowpass'; lp2.frequency.value = 1400;
    lp2.connect(filter);
    const vib = audioCtx.createOscillator();
    vib.type = 'sine'; vib.frequency.value = 5.3;
    const vibG = audioCtx.createGain(); vibG.gain.value = 2.6;
    vib.connect(vibG);
    vib.start(now); vib.stop(now + 2.1);
    [[116.5, 0.9], [233, 1.0], [234.8, 0.55], [349, 0.45], [350.6, 0.3]].forEach(([freq, g]) => {
      const osc = audioCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.setValueAtTime(freq, now + 1.55);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, now + 2.0);
      vibG.connect(osc.frequency);
      const og = audioCtx.createGain();
      og.gain.setValueAtTime(0.001, now);
      og.gain.linearRampToValueAtTime(g, now + 0.07);
      og.gain.setValueAtTime(g, now + 1.55);
      og.gain.exponentialRampToValueAtTime(0.001, now + 2.05);
      osc.connect(og); og.connect(lp2);
      osc.start(now);
      osc.stop(now + 2.1);
    });
    // breathy air puff at the attack
    const nz = audioCtx.createBufferSource();
    nz.buffer = noiseBuf; nz.loop = true;
    const nf = audioCtx.createBiquadFilter();
    nf.type = 'bandpass'; nf.frequency.value = 1600; nf.Q.value = 0.8;
    const ng = audioCtx.createGain();
    ng.gain.setValueAtTime(0.06 * vol, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    nz.connect(nf); nf.connect(ng); ng.connect(gain);
    nz.start(now);
    nz.stop(now + 0.6);
  }

  function playChime() {
    if (!save.sfx || !audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    [659.25, 880].forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const st = now + idx * 0.16;
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.24, st + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.55);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(st);
      osc.stop(st + 0.6);
    });
  }

  function playTrackJoint() {
    if (!save.sfx || !audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    [0, 0.09].forEach(off => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(115, now + off);
      osc.frequency.exponentialRampToValueAtTime(42, now + off + 0.06);
      g.gain.setValueAtTime(0.11, now + off);
      g.gain.exponentialRampToValueAtTime(0.001, now + off + 0.07);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(now + off);
      osc.stop(now + off + 0.08);
    });
  }

  function playGuardBell() {
    if (!save.sfx || !audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    [0, 0.22].forEach(off => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 1480;
      g.gain.setValueAtTime(0.22, now + off);
      g.gain.exponentialRampToValueAtTime(0.001, now + off + 0.16);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(now + off);
      osc.stop(now + off + 0.18);
    });
  }

  function announce(text) {
    if (!save.voice || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.95;
      u.lang = 'en-IN';
      const voices = window.speechSynthesis.getVoices();
      const inVoice = voices.find(v => /^en-IN/i.test(v.lang || '')) || voices.find(v => /^en/i.test(v.lang || ''));
      if (inVoice) u.voice = inVoice;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function triggerStationPA(st, mode = 'arrive') {
    const trName = TRAINS[currentTrainId].name;
    const stateLabel = st.stCode === 'JH' ? 'Jharkhand' : 'Bihar';
    const destSt = stations[freeDestIdx] || stations[stations.length - 1];
    if (mode === 'approach') {
      const line = `May I have your attention please. The ${trName} is now approaching ${st.en}, ${stateLabel}. It will be arriving shortly on platform number one.`;
      msg(`📢 PA: Now approaching ${st.en} · PF-1`, 4500);
      announce(line);
    } else if (mode === 'depart') {
      const line = `Attention please. The ${trName} bound for ${destSt.en} is ready to depart from platform number one. Passengers are requested to stand clear of the doors.`;
      msg(`📢 PA: ${trName} departing ${st.en} for ${destSt.en}`, 4500);
      announce(line);
    } else {
      const line = `Ladies and gentlemen, welcome to ${st.en}, ${stateLabel}. Please mind the gap between the train and the platform while alighting.`;
      msg(`📢 PA: Welcome to ${st.en} · ${stateLabel}`, 4500);
      announce(line);
    }
  }

  // =========================================================================
  // 9. 32 CAREER MISSIONS (FULL JHARKHAND ↔ BIHAR CORRIDOR)
  // =========================================================================
  const CHAP = [
    { name: 'Steel City Apprentice', ico: '🌅', desc: 'Learn the cab on the Tatanagar–Muri section' },
    { name: 'Ranchi Mainline',       ico: '🌇', desc: 'Vande Bharat speed work: sprints, traps & night runs' },
    { name: 'Grand Chord Freight',   ico: '🚋', desc: 'WAG-9 heavy haul: gradients, descents & yard precision' },
    { name: 'Bihar Suburban',        ico: '🌉', desc: 'EMU locals: fog, river crossings & rush hour' },
    { name: 'Rajdhani Grand Tour',   ico: '🏆', desc: 'Flagship finale: 160 km/h, night mail & the full corridor' },
    { name: 'Palamu Frontier',       ico: '🌾', desc: 'Dry-belt single lines: Daltonganj, Barwadih & the Koel' },
    { name: 'Sone Valley',           ico: '⛰️', desc: 'Stone country: Sasaram, Dehri & the heavy Ara metals' },
    { name: 'Mithila Express',       ico: '🪷', desc: 'Darbhanga, Jaynagar & the pond-lined fields of Madhubani' },
    { name: 'Kosi Circle',           ico: '🌊', desc: 'Flood-country running: Khagaria, Saharsa & Madhepura' },
    { name: 'Seemanchal Grand Tour', ico: '🦚', desc: 'The far east: Katihar, Kishanganj, Jogbani & the long way home' }
  ];

  // Level schema: t=title, ch=chapter, tr=train, theme=forced IR_THEMES index, from=start station,
  // st=target station, type: precise|station|time|pass|cargo|speed|horn|coast|dist|boards|chain,
  // zones: [{a:[stIdx,+m], b:[stIdx,+m], lim, tag}] speed-limit zones, boards: [{at:[stIdx,+m]}]
  // whistle boards, stops: [{st, tol}] multi-stop chain, rules: noEbrake|noStall|onTime|comfort85
  const MISSIONS = [
    // ---- Chapter 1: Steel City Apprentice ----
    { t: 'Dawn Patrol', ch: 1, tr: 'wap4', theme: 0, from: 0, st: 1, type: 'precise', tgt: 15, tl: 0, rw: 100,
      desc: 'First light at Tatanagar Jn. Ease the WAP-4 out of the yard and halt with the driver cab exactly at the Adityapur platform board (±15 m).',
      tags: ['🌅 Morning', '🎯 Stop ±15 m'] },
    { t: 'Whistle Run', ch: 1, tr: 'wap4', theme: 0, from: 0, type: 'boards', rw: 150,
      boards: [{ at: [1, 350] }, { at: [1, 900] }, { at: [2, 420] }, { at: [2, 980] }],
      desc: 'Four W/L whistle boards guard the Chandil curve. Sound the horn (H key / HORN button) while passing each one — a missed board goes on your report.',
      tags: ['📢 4 whistle boards', '☄️ WAP-4'] },
    { t: 'Monsoon Local', ch: 1, tr: 'wap4', theme: 2, from: 0, type: 'pass', tgt: 60, tl: 300, rw: 200,
      rules: ['noEbrake'],
      desc: 'Monsoon rain, greasy rails. Board 60 commuters before the timer runs out — and remember: an emergency stop spits luggage down the aisle. Forbidden.',
      tags: ['🌧️ Monsoon', '⛔ No emergency brake', '🧍 60 pax'] },
    // ---- Chapter 2: Ranchi Mainline ----
    { t: 'Sunset Sprint', ch: 2, tr: 'vande', theme: 1, from: 4, st: 5, type: 'precise', tgt: 25, tl: 75, rw: 300,
      desc: 'Ranchi Jn → Hatia in 75 seconds, then a controlled 25 m halt as the sun burns out over the plateau. Speed is nothing without finesse.',
      tags: ['🌇 Sunset', '⏱ 75 s', '🎯 Stop ±25 m'] },
    { t: 'Signal Sniper', ch: 2, tr: 'vande', theme: 0, from: 5, st: 6, type: 'station', tl: 0, rw: 300,
      zones: [ { a: [5, 250], b: [5, 800], lim: 70, tag: 'Signal trap A' },
               { a: [5, 950], b: [6, -1100], lim: 60, tag: 'Curve trap B' },
               { a: [6, -950], b: [6, -450], lim: 80, tag: 'Signal trap C' } ],
      desc: 'Bokaro section is live with automatic speed traps. Respect every posted limit (±5 km/h grace) or the logger writes it on your card. Terminate at Bokaro Steel City.',
      tags: ['📸 3 speed traps', '🚄 Vande'] },
    { t: 'Midnight Vande', ch: 2, tr: 'vande', theme: 3, from: 6, st: 7, type: 'time', tl: 110, rw: 300,
      zones: [ { a: [7, -950], b: [7, -350], lim: 40, tag: 'Track works' } ],
      desc: '11:58 PM Up special. Blister down to Chandrapura in 110 s — but a night maintenance gang is working the last kilometre. 40 through the works, headlights up.',
      tags: ['🌙 Night', '⏱ 110 s', '🚧 Works zone 40'] },
    // ---- Chapter 3: Grand Chord Freight ----
    { t: 'Coal Rush', ch: 3, tr: 'wag9', theme: 0, from: 6, type: 'cargo', tgt: 700, tl: 0, rw: 350,
      rules: ['noStall'],
      desc: '700 tonnes of Bokaro coal over the Grand Chord. Load at three yards and keep 50+ tonnes of WAG-9 alive on the gradients — stall on the bank and the dispatcher cancels the path.',
      tags: ['📦 700 t', '🚫 Don\'t stall', '🚋 WAG-9'] },
    { t: 'The Long Descent', ch: 3, tr: 'wag9', theme: 1, from: 8, st: 9, type: 'station', tl: 0, rw: 350,
      zones: [ { a: [8, 120], b: [9, -60], lim: 65, tag: 'Steep grade' } ],
      rules: ['noEbrake'],
      desc: 'Barkakana → Hazaribagh down a falling grade. Hold her under 65 km/h the whole way using graduated braking only — one emergency dump and the traincrew report you.',
      tags: ['🌇 Dusk', '📸 65 km/h zone', '⛔ No emergency brake'] },
    { t: 'Gaya Yard Master', ch: 3, tr: 'wag9', theme: 0, from: 10, type: 'chain', rw: 400,
      stops: [ { st: 11, tol: 12 }, { st: 12, tol: 12 } ],
      desc: 'Two yard halts, both judged: Gaya Jn then Jehanabad, each within 12 m of the platform board. Freight brakes lag — start stopping early.',
      tags: ['🎯 Two stops ±12 m', '🚋 WAG-9'] },
    // ---- Chapter 4: Bihar Suburban ----
    { t: 'Fog Runner', ch: 4, tr: 'emu', theme: 2, from: 13, type: 'chain', rw: 400,
      boards: [ { at: [13, 500] }, { at: [13, 1100] } ],
      zones: [ { a: [13, 60], b: [14, -40], lim: 60, tag: 'Dense fog' } ],
      stops: [ { st: 14, tol: 20 } ],
      desc: 'Dense Bihar fog, visibility gone. Max 60 km/h the whole block, whistle at both fog boards, and a judged halt at Danapur within 20 m.',
      tags: ['🌫️ Fog', '📸 60 km/h zone', '📢 2 fog boards', '🎯 Stop ±20 m'] },
    { t: 'Ganga Crossing', ch: 4, tr: 'emu', theme: 0, from: 16, type: 'coast', tgt: 45, rw: 400,
      desc: 'Take your hands off the controls on the great bridge: coast 45 seconds above 18 km/h on the way to Hajipur. Momentum is free mileage.',
      tags: ['🌉 Bridge run', '🪶 Coast 45 s'] },
    { t: 'Rush Hour Hero', ch: 4, tr: 'emu', theme: 0, from: 13, type: 'pass', tgt: 250, tl: 300, rw: 450,
      desc: 'Evening peak out of Patna Jn. Move 250 suburbanites in 5 minutes across Danapur, Ara and Buxar. Every late second the platform gets angrier.',
      tags: ['🧍 250 pax', '⏱ 300 s', '👥 EMU'] },
    // ---- Chapter 5: Rajdhani Grand Tour ----
    { t: 'Mission Raftaar', ch: 5, tr: 'vande', theme: 0, from: 18, type: 'speed', tgt: 160, rw: 450,
      zones: [ { a: [18, 150], b: [18, 850], lim: 110, tag: 'Muzaffarpur curves' },
               { a: [19, -900], b: [19, -250], lim: 100, tag: 'Samastipur bypass' } ],
      desc: 'You have the flagship and a clear road: touch 160 km/h. Two restricted zones keep you honest — blows through them and the Commissioner demands answers.',
      tags: ['⚡ 160 km/h', '📸 2 restricted zones'] },
    { t: 'The Night Mail', ch: 5, tr: 'rajdhani', theme: 3, from: 19, type: 'chain', rw: 500,
      stops: [ { st: 20, tol: 25 }, { st: 21, tol: 25 } ],
      rules: ['onTime'],
      desc: 'The legendary overnight mail. Samastipur → Barauni → Kiul, both halts within 25 m, and the arrival register must show under 2 minutes of delay.',
      tags: ['🌙 Night', '🎯 Two stops ±25 m', '⏱ Punctuality'] },
    { t: 'Monsoon Marathon', ch: 5, tr: 'vande', theme: 2, from: 21, type: 'chain', tl: 260, rw: 500,
      stops: [ { st: 22, tol: 25 }, { st: 23, tol: 30 } ],
      rules: ['noEbrake', 'comfort85'],
      desc: 'Kiul → Bhagalpur → Katihar in a full storm. Keep the ride comfort above 85 — your passengers are writing reviews — and reach the terminus inside 4:20.',
      tags: ['🌧️ Storm', '🪑 Comfort ≥ 85', '⏱ 260 s'] },
    { t: 'RAIL EMPEROR FINALE', ch: 5, tr: 'rajdhani', theme: 1, from: 23, st: 0, type: 'chain', rw: 2000,
      stops: [ { st: 22, tol: 30 }, { st: 21, tol: 30 }, { st: 19, tol: 35 }, { st: 13, tol: 35 }, { st: 0, tol: 40 } ],
      rules: ['onTime'],
      desc: 'THE grand run: Katihar → Tatanagar, the full corridor in reverse. Five judged halts down the Bihar mainline and a punctual arrival at the Steel City. Legends only.',
      tags: ['🏆 Full corridor', '🎯 Five halts', '⏱ Punctuality'] }
  ];
;

  // ---- V2: chapters 6–10 — 34 new regional missions on stable NET station ids ----
  // (Chapters 1–5 above are the original 16, untouched. Total: 50 levels / 10 chapters / 150 stars.)
  // _world = [fromId, toId]: the regional journey this mission runs on. startMission boots it
  // automatically (location.hash + reload) when the current world lacks the referenced stations.
  MISSIONS.push(
    // ---- Chapter 6: Palamu Frontier ----
    { t: 'Koel Morning', ch: 6, tr: 'wap4', theme: 0, from: 'daltonganj', st: 'barwadih', type: 'time', tl: 150, rw: 100,
      _world: ['daltonganj', 'barwadih'],
      desc: 'Daltonganj → Barwadih along the Koel river in 2.5 minutes. Gentle on the crossings — the cattle own the right of way here.', tags: ['🌾 Morning', '⏱ 150 s'] },
    { t: 'Barwadih Board', ch: 6, tr: 'wap4', theme: 0, from: 'daltonganj', st: 'barwadih', type: 'precise', tgt: 15, tl: 0, rw: 100,
      _world: ['daltonganj', 'barwadih'],
      desc: 'Halt the WAP-4 with the cab exactly at the Barwadih platform board (±15 m). Single line, no second chances.', tags: ['🎯 Stop ±15 m'] },
    { t: 'Sal Wood Whistles', ch: 6, tr: 'wap4', theme: 0, from: 'daltonganj', type: 'boards', rw: 150,
      _world: ['latehar', 'garhwa_town'],
      boards: [{ at: ['daltonganj', 400] }, { at: ['daltonganj', 1100] }, { at: ['latehar', 300] }],
      desc: 'Three W/L boards guard the dry-belt section. Sound the horn at each — the section controller is listening.', tags: ['📢 3 whistle boards'] },
    { t: 'Coal & Bamboo', ch: 6, tr: 'wag9', theme: 0, from: 'tori', type: 'cargo', tgt: 500, tl: 0, rw: 350,
      _world: ['tori', 'daltonganj'],
      rules: ['noStall'],
      desc: 'Load 500 tonnes at the Tori yard and haul it to Daltonganj without stalling on the dry-country grades.', tags: ['📦 500 t', "🚫 Don't stall"] },
    { t: 'Two Stop Judgement', ch: 6, tr: 'wag9', theme: 0, from: 'latehar', type: 'chain', rw: 400,
      _world: ['latehar', 'daltonganj'],
      stops: [ { st: 'barwadih', tol: 20 }, { st: 'daltonganj', tol: 20 } ],
      desc: 'Freight judgement at two halts: Barwadih then Daltonganj, each within 20 m. Air brakes lag — plan early.', tags: ['🎯 Two stops ±20 m'] },
    { t: 'Dusk at Garhwa', ch: 6, tr: 'vande', theme: 1, from: 'daltonganj', st: 'garhwa_road', type: 'precise', tgt: 18, tl: 320, rw: 400,
      _world: ['daltonganj', 'garhwa_road'],
      desc: 'Sunset precision into Garhwa Road: cab at the board within 18 m before the light goes.', tags: ['🌇 Dusk', '🎯 Stop ±18 m', '⏱ 320 s'] },
    // ---- Chapter 7: Sone Valley ----
    { t: 'Sasaram Stretch', ch: 7, tr: 'vande', theme: 0, from: 'dehri', st: 'sasaram', type: 'time', tl: 120, rw: 100,
      _world: ['dehri', 'sasaram'],
      desc: 'Dehri-on-Sone → Sasaram in 2 minutes flat. The valley locals set the benchmark — beat it.', tags: ['⏱ 120 s'] },
    { t: 'Stone Train', ch: 7, tr: 'wag9', theme: 0, from: 'sasaram', type: 'cargo', tgt: 650, tl: 0, rw: 350,
      _world: ['sasaram', 'ara'],
      rules: ['noStall'],
      desc: '650 tonnes of Sone valley ballast from Sasaram to the Ara yard. Aggressive notch work, careful release.', tags: ['📦 650 t', "🚫 Don't stall"] },
    { t: 'Bairul Karbala Call', ch: 7, tr: 'wap4', theme: 0, from: 'dehri', st: 'sasaram', type: 'horn', tgt: 5, tl: 200, rw: 300,
      _world: ['dehri', 'sasaram'],
      desc: 'Five horn calls through the Sasaram outskirts. The section is lined with schools — full sound.', tags: ['📣 5 horns', '⏱ 200 s'] },
    { t: 'Dehri Precision', ch: 7, tr: 'wap4', theme: 0, from: 'sasaram', st: 'dehri', type: 'precise', tgt: 12, tl: 0, rw: 350,
      _world: ['dehri', 'sasaram'],
      desc: 'The Sone bridge brings you in fast — stop the cab at the Dehri board within 12 m.', tags: ['🎯 Stop ±12 m'] },
    { t: 'Ara Metals', ch: 7, tr: 'wag9', theme: 1, from: 'ara', type: 'chain', rw: 400,
      _world: ['ara', 'buxar'],
      stops: [ { st: 'bihiya', tol: 18 }, { st: 'dumraon', tol: 18 } ],
      desc: 'Dusk freight to the Buxar side: two judged halts at Bihiya and Dumraon within 18 m each.', tags: ['🌇 Dusk', '🎯 Two stops ±18 m'] },
    { t: 'Valley Speed Trap', ch: 7, tr: 'vande', theme: 0, from: 'sasaram', type: 'speed', tgt: 130, rw: 450,
      _world: ['dehri', 'bikramganj'],
      zones: [ { a: ['dehri', 150], b: ['dehri', 800], lim: 80, tag: 'Sone bridge approach' }, { a: ['bikramganj', -650], b: ['bikramganj', -100], lim: 65, tag: 'Bikramganj curve' } ],
      desc: 'Touch 130 km/h but both traps are live: the Sone bridge approach and the Bikramganj curve.', tags: ['⚡ 130 km/h', '📸 2 restricted zones'] },
    { t: 'Ghat Night Run', ch: 7, tr: 'wag9', theme: 3, from: 'sasaram', st: 'dehri', type: 'time', tl: 130, rw: 400,
      _world: ['dehri', 'sasaram'],
      rules: ['noEbrake'],
      desc: 'Midnight coal empties down to the Sone bridge: 130 s, graduated braking only. One dump and the crew reports you.', tags: ['🌙 Night', '⏱ 130 s', '⛔ No emergency brake'] },
    // ---- Chapter 8: Mithila Express ----
    { t: 'Darbhanga Dawn', ch: 8, tr: 'rajdhani', theme: 0, from: 'samastipur', st: 'darbhanga', type: 'time', tl: 140, rw: 100,
      _world: ['samastipur', 'darbhanga'],
      desc: 'The flagship slips out of Samastipur at first light — Darbhanga in 140 seconds. Madhubani art lines the walls.', tags: ['🌅 Morning', '⏱ 140 s'] },
    { t: 'Jaynagar Halt', ch: 8, tr: 'emu', theme: 0, from: 'darbhanga', st: 'jaynagar', type: 'precise', tgt: 15, tl: 0, rw: 350,
      _world: ['darbhanga', 'jaynagar'],
      desc: 'Terminus precision: stop the EMU at the Jaynagar board within 15 m — the Nepal-bound crowd is watching.', tags: ['🎯 Stop ±15 m'] },
    { t: 'Madhubani Panels', ch: 8, tr: 'wap4', theme: 0, from: 'darbhanga', type: 'boards', rw: 300,
      _world: ['darbhanga', 'jaynagar'],
      boards: [{ at: ['sakri', 250] }, { at: ['sakri', 700] }, { at: ['jaynagar', 150] }],
      desc: 'Whistle at all three board pairs on the Jaynagar branch. Every wall here is a painted panel — drive like you mean it.', tags: ['📢 3 whistle boards'] },
    { t: 'Wetland Speed', ch: 8, tr: 'vande', theme: 0, from: 'sitamarhi', type: 'speed', tgt: 110, rw: 400,
      _world: ['sitamarhi', 'janakpur_road'],
      zones: [ { a: ['janakpur_road', -520], b: ['janakpur_road', -80], lim: 60, tag: 'Janakpur Road ponds' } ],
      desc: '110 km/h across the wetlands, 60 through the Janakpur Road pond band. Water birds have right of way.', tags: ['⚡ 110 km/h', '📸 Restricted zone'] },
    { t: 'Sitamarhi Storm', ch: 8, tr: 'vande', theme: 2, from: 'muzaffarpur', st: 'sitamarhi', type: 'chain', tl: 240, rw: 500,
      _world: ['muzaffarpur', 'sitamarhi'],
      stops: [ { st: 'sitamarhi', tol: 25 } ],
      rules: ['noEbrake', 'comfort85'],
      desc: 'A full storm on the Sitamarhi branch: judged halt within 25 m, ride comfort above 85, and no emergency braking.', tags: ['🌧️ Storm', '🎯 Stop ±25 m', '🪑 Comfort ≥ 85'] },
    { t: 'Night Mail to Jaynagar', ch: 8, tr: 'rajdhani', theme: 3, from: 'darbhanga', st: 'jaynagar', type: 'time', tl: 170, rw: 450,
      _world: ['darbhanga', 'jaynagar'],
      rules: ['onTime'],
      desc: 'The night mail takes the branch: Jaynagar on time inside 170 s. The register is signed in triplicate.', tags: ['🌙 Night', '⏱ Punctuality'] },
    { t: 'Darbhanga Grand Halt', ch: 8, tr: 'rajdhani', theme: 0, from: 'sakri', st: 'darbhanga', type: 'precise', tgt: 18, tl: 160, rw: 400,
      _world: ['sakri', 'darbhanga'],
      desc: 'Arrive the flagship at Darbhanga platform 1 within 18 m, punctual to the minute.', tags: ['🎯 Stop ±18 m', '⏱ 160 s'] },
    // ---- Chapter 9: Kosi Circle ----
    { t: 'Kosi Crossing', ch: 9, tr: 'emu', theme: 2, from: 'khagaria', type: 'coast', tgt: 42, rw: 400,
      _world: ['khagaria', 'saharsha'],
      desc: 'Monsoon water high under the girders: coast 42 seconds toward Mansi above 18 km/h.', tags: ['🌧️ Monsoon', '🪶 Coast 42 s'] },
    { t: 'Saharsa Sprint', ch: 9, tr: 'vande', theme: 0, from: 'mansi', st: 'saharsha', type: 'time', tl: 160, rw: 100,
      _world: ['mansi', 'saharsha'],
      desc: 'Mansi → Saharsa in 160 seconds. The Kosi circle runs on tight timings.', tags: ['⏱ 160 s'] },
    { t: 'Madhepura Board', ch: 9, tr: 'wap4', theme: 0, from: 'saharsha', st: 'madhepura', type: 'precise', tgt: 15, tl: 0, rw: 350,
      _world: ['saharsha', 'madhepura'],
      desc: 'Stop the cab at the Dauram Madhepura board within 15 m. Flood-country platform, no buffer room.', tags: ['🎯 Stop ±15 m'] },
    { t: 'Fog on the Kosi', ch: 9, tr: 'emu', theme: 2, from: 'khagaria', type: 'pass', tgt: 160, tl: 300, rw: 450,
      _world: ['khagaria', 'saharsha'],
      boards: [ { at: ['khagaria', 350] }, { at: ['mansi', 250] } ],
      desc: 'Dense river fog: 160 passengers up the circle, both fog boards mandatory.', tags: ['🌫️ Fog', '🧍 160 pax', '📢 2 fog boards'] },
    { t: 'Circle Chain', ch: 9, tr: 'vande', theme: 0, from: 'khagaria', type: 'chain', rw: 500,
      _world: ['khagaria', 'madhepura'],
      stops: [ { st: 'mansi', tol: 18 }, { st: 'saharsha', tol: 18 }, { st: 'madhepura', tol: 20 } ],
      desc: 'The full circle in one shift: Mansi, Saharsa, Madhepura — all judged, all on the register.', tags: ['🎯 Three stops ±18 m'] },
    { t: 'Purnea Precinct', ch: 9, tr: 'rajdhani', theme: 0, from: 'banmankhi', st: 'purnea', type: 'precise', tgt: 20, tl: 150, rw: 400,
      _world: ['banmankhi', 'purnea'],
      desc: 'Flagship arrival at Purnea within 20 m, dead on schedule. The divisional notice is pinned to the board.', tags: ['🎯 Stop ±20 m', '⏱ 150 s'] },
    { t: 'Kosi Night Haul', ch: 9, tr: 'wag9', theme: 3, from: 'khagaria', st: 'saharsha', type: 'time', tl: 200, rw: 400,
      _world: ['khagaria', 'saharsha'],
      rules: ['noEbrake'],
      desc: 'Midnight wagons up the circle to Saharsa: 200 s, no emergency dumps, headlights burning holes in the fog.', tags: ['🌙 Night', '⏱ 200 s', '⛔ No emergency brake'] },
    // ---- Chapter 10: Seemanchal Grand Tour ----
    { t: 'Katihar Yard Master', ch: 10, tr: 'wag9', theme: 0, from: 'katihar', type: 'chain', rw: 400,
      _world: ['jogbani', 'naugachia'],
      stops: [ { st: 'kursela', tol: 16 }, { st: 'naugachia', tol: 16 } ],
      desc: 'Two yard judgements down the mainline: Kursela then Naugachia, each within 16 m.', tags: ['🎯 Two stops ±16 m'] },
    { t: 'Kishanganj Climb', ch: 10, tr: 'wag9', theme: 1, from: 'katihar', st: 'kishanganj', type: 'cargo', tgt: 600, tl: 0, rw: 450,
      _world: ['katihar', 'kishanganj'],
      rules: ['noStall'],
      desc: '600 tonnes up the Seemanchal gradient to Kishanganj. Sanders ready, keep the amps honest.', tags: ['📦 600 t', "🚫 Don't stall", '🌇 Dusk'] },
    { t: 'Araria Boards', ch: 10, tr: 'wap4', theme: 0, from: 'katihar', type: 'boards', rw: 350,
      _world: ['katihar', 'jogbani'],
      boards: [ { at: ['kursela', 200] }, { at: ['araria', 250] }, { at: ['forbesganj', 180] } ],
      desc: 'Three board pairs north: Kursela, Araria Court, Forbesganj. Sound at every one.', tags: ['📢 3 whistle boards'] },
    { t: 'Jogbani Border Dawn', ch: 10, tr: 'vande', theme: 0, from: 'araria', st: 'jogbani', type: 'time', tl: 170, rw: 450,
      _world: ['araria', 'jogbani'],
      desc: 'First train to the Nepal border gate: Jogbani inside 170 seconds. Customs waves you through.', tags: ['🌅 Morning', '⏱ 170 s'] },
    { t: 'Night to the Border', ch: 10, tr: 'rajdhani', theme: 3, from: 'katihar', st: 'jogbani', type: 'time', tl: 260, rw: 500,
      _world: ['katihar', 'jogbani'],
      rules: ['onTime', 'noEbrake'],
      desc: 'The night special: Katihar → Jogbani on time inside 260 s, no emergency dumps. Border dawn awaits.', tags: ['🌙 Night', '⏱ Punctuality', '⛔ No emergency brake'] },
    { t: 'Kosi to Kankal', ch: 10, tr: 'vande', theme: 1, from: 'banmankhi', type: 'speed', tgt: 140, rw: 500,
      _world: ['banmankhi', 'purnea'],
      zones: [ { a: ['banmankhi', 90], b: ['banmankhi', 560], lim: 70, tag: 'Banmankhi town band' } ],
      desc: '140 km/h out of Banmankhi, 70 through the town band at sunset. The flagship rules this section.', tags: ['⚡ 140 km/h', '📸 Restricted zone', '🌇 Dusk'] },
    { t: 'SEEMANCHAL FINALE: Long Road Home', ch: 10, tr: 'rajdhani', theme: 1, from: 'jogbani', st: 'tatanagar', type: 'chain', tl: 0, rw: 2000,
      _world: ['jogbani', 'tatanagar'],
      stops: [ { st: 'saharsha', tol: 30 }, { st: 'mansi', tol: 30 }, { st: 'begusarai', tol: 30 }, { st: 'patna', tol: 35 } ],
      rules: ['onTime'],
      desc: 'THE grand Seemanchal run: Jogbani → the Kosi circle → the Bihar mainline → Patna → the Steel City. Four judged halts, punctuality enforced. Legends only.', tags: ['🏆 Grand tour', '🎯 Four halts', '⏱ Punctuality'] }
  );

  function totalStarsEarned() {
    return Object.values(save.stars).reduce((a, b) => a + (b || 0), 0);
  }

  // =========================================================================
  // 10. DRIVING PHYSICS, CAB CONTROLS & GAME STATE
  // =========================================================================
  let running = false;
  let simTime = 0;
  let sPos = stations[0].s;
  let prevS = sPos;
  let speed = 0;
  let totalDist = 0;
  let score = 0;
  // UPDATE-03 I14: passenger / cargo state lives in gameplay/PassengerManager.js — separate fields
  // (passengerCount, passengerCapacity, cargoTonnage, cargoCapacity, totalBoarded, totalAlighted), per coach.
  const PAX = (() => {
    try {
      const G = window.BR3D_GAMEPLAY, D = window.BR3D_U3_DATA && window.BR3D_U3_DATA.passengerDemand;
      return G && G.PassengerManager && D ? new G.PassengerManager({ data: D }) : null;
    } catch (e) { console.warn('[pax] disabled:', e); return null; }
  })();
  const PAXV = PAX && window.BR3D_GAMEPLAY.PassengerVisuals ? new window.BR3D_GAMEPLAY.PassengerVisuals(document) : null;
  const PAX_SEED_Q = (() => { try { const q = new URLSearchParams(location.search).get('paxseed'); return q != null && /^\d{1,10}$/.test(q) ? (+q >>> 0) : null; } catch (e) { return null; } })();
  let paxSeed = 0, paxStartIdx = 0, paxComfortBonus = 0;
  const PAX_STOCK = (() => {
    const m = new Map(), RS = window.BR3D_U2_DATA && window.BR3D_U2_DATA.rollingStock;
    if (RS) ['locos', 'units', 'coaches', 'wagons'].forEach(k => (RS[k] || []).forEach(d => m.set(d.id, d)));
    return m;
  })();
  // UPDATE-03 I13: cab / train-systems controls + optional journey events
  const CAB = (() => {
    try { const G = window.BR3D_GAMEPLAY, D = window.BR3D_U3_DATA && window.BR3D_U3_DATA.cabControls; return G && G.CabControls && D ? new G.CabControls(D) : null; }
    catch (e) { console.warn('[cab] disabled:', e); return null; }
  })();
  if (CAB) CAB.load(save.cab);
  const JEM = (() => {
    try {
      const G = window.BR3D_GAMEPLAY, D = window.BR3D_U3_DATA && window.BR3D_U3_DATA.journeyEvents;
      if (!G || !G.JourneyEventManager || !D) return null;
      return new G.JourneyEventManager(D, {
        hasReward: (k) => !!(save.eventRewards && save.eventRewards[k]),
        grantReward: (k, coins, xp, why) => {
          if (!save.eventRewards || typeof save.eventRewards !== 'object') save.eventRewards = {};
          if (save.eventRewards[k]) return false;   // unique per career — never paid twice
          coins = Math.max(0, Math.min(1000, coins | 0)); xp = Math.max(0, Math.min(1000, xp | 0));
          save.eventRewards[k] = { at: Date.now(), coins, xp };
          award(coins, xp, `Objective complete: ${why}`);
          jHook('objective', { key: k });
          return true;
        }
      });
    } catch (e) { console.warn('[events] disabled:', e); return null; }
  })();
  const JA = JEM && window.BR3D_GAMEPLAY.JourneyAssistant ? new window.BR3D_GAMEPLAY.JourneyAssistant(document, () => { JEM.dismiss(); JA.hide(); }) : null;
  let cabSpeedCut = false, cabSpeedWarn = false, cabWiperRate = 0, cabWiperPh = 0, cabClimate = null, cabAcc = 0, _duskLit = false;
  let cabHornT = -99, cabLightSig = '', intrLightSig = '', jemArrival = null, jemLastCtx = null, cabInfoAcc = 0;
  const cabRadio = { called: Object.create(null), lastDist: Object.create(null), rain: false, fog: false, log: [] };
  function cabNight() { return Math.max(envE.lights, typeof tunnelDark === 'number' ? tunnelDark : 0) > 0.3; }
  function psrNowKmh(nearD) { return playerInLoop() ? POINTS_KMH : (laneTrans ? POINTS_KMH : (nearD < 250 ? 75 : Math.round(TRAINS[currentTrainId].max * 3.6))); }
  function cabSetupRun() {
    if (CAB) { try { CAB.setTrain(paxVehicles(currentTrainId), !!TRAINS[currentTrainId].freight); cabRenderSheet(); cabApplyNow('setup'); } catch (e) { console.warn('[cab] setup failed', e); } }
    if (JEM) { JEM.reset(); JEM.setDifficulty(gameDiff()); }
    if (JA) JA.hide();
    cabSpeedCut = false; cabSpeedWarn = false; jemArrival = null;
    cabRadio.called = Object.create(null); cabRadio.lastDist = Object.create(null); cabRadio.rain = false; cabRadio.fog = false;
  }
  function cabRenderSheet() {
    const box = document.getElementById('cabSysSecs'); if (!box || !CAB) return;
    CAB.renderInto(box, document);
  }
  // effects that must follow a change immediately (the rest are evaluated every frame)
  function cabApplyNow(why) {
    if (!CAB) return;
    headlightOn = CAB.state.extLights !== 'off';
    if (headlight) headlight.intensity = CAB.headlightIntensity();
    cabLightSig = ''; intrLightSig = '';
    if (!CAB.caps.wipers) wiperOn = false;
    try { updateCabDeskUI(); } catch (e) {}
    CAB.refreshUI(document);
  }
  if (CAB) CAB.onChange((id, v, why) => {
    save.cab = CAB.snapshot(); try { persist(); } catch (e) {}
    cabClimate = null;   // re-evaluate climate / satisfaction effect on the next frame
    cabApplyNow(why);
    const c = CAB.byId.get(id);
    if (why === 'user') msg(`${c.ico} ${c.label}: ${CAB.optLabel(id)}`, 1800);
    if (id === 'assistant' && !v && JA) { if (JEM && JEM.active) JEM.dismiss(); JA.hide(); }
    if (id === 'infoDisplay') cabInfoUpdate(true);
  });
  { const box = document.getElementById('cabSysSecs'); if (box) box.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.cab-ctl'); if (b && CAB) { e.preventDefault(); try { ensureAudio(); } catch (er) {} CAB.cycle(b.dataset.ctl); } }); }
  // cab interior light + dashboard brightness (materials of the U2 cab shell; bases remembered per material)
  function cabApplyShellLights() {
    if (!CAB || !cabShell) return;
    const sig = cabShell.uuid + '|' + CAB.state.cabLight + '|' + CAB.state.dashLight;
    if (sig === cabLightSig) return; cabLightSig = sig;
    const dash = CAB.dashScalar(), lit = !!CAB.state.cabLight;
    const seen = new Set();
    cabShell.traverse(o => {
      if (!o.isMesh || !o.material) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
        if (seen.has(m)) return; seen.add(m);
        if (m.isMeshBasicMaterial && m.map) { if (!m.userData.cabBase) m.userData.cabBase = m.color.clone(); m.color.copy(m.userData.cabBase).multiplyScalar(dash); }
        else if (m.emissive) { if (!m.userData.cabBaseEm) m.userData.cabBaseEm = m.emissive.clone(); m.emissive.copy(m.userData.cabBaseEm); if (lit) m.emissive.add(_cabWarm); }
      });
    });
  }
  const _cabWarm = new THREE.Color(0.2, 0.17, 0.12);
  // coach saloon lights: light panels + a warm fill after dusk
  function cabApplyInteriorLights(I) {
    if (!CAB || !I) return;
    const night = cabNight(), p = CAB.state.paxLights, on = p === 'on' || (p === 'auto' && night);
    const sig = I.uuid + '|' + p + '|' + night;
    if (sig === intrLightSig) return; intrLightSig = sig;
    const seen = new Set();
    I.traverse(o => {
      if (!o.isMesh || !o.material || o.isInstancedMesh) return;
      const m = o.material; if (seen.has(m)) return; seen.add(m);
      if (m.isMeshBasicMaterial && !m.map && !m.transparent) { if (!m.userData.cabBase) m.userData.cabBase = m.color.clone(); m.color.copy(m.userData.cabBase).multiplyScalar(p === 'off' ? 0.18 : 1); }
      else if (m.emissive) { if (!m.userData.cabBaseEm) m.userData.cabBaseEm = m.emissive.clone(); m.emissive.copy(m.userData.cabBaseEm); if (on && night) m.emissive.add(_cabPaxWarm); }
    });
  }
  const _cabPaxWarm = new THREE.Color(0.16, 0.15, 0.12);
  // live AI list for events / radio (real AI trains)
  function cabAiList() {
    const out = [];
    for (const ai of aiTrains) {
      if (!ai || !isFinite(ai.s)) continue;
      const dist = Math.abs(ai.s - sPos), id = String(ai.label || 'ai');
      const prev = cabRadio.lastDist[id];
      out.push({ id, label: id, dist, closing: prev != null ? dist < prev - 0.05 : false, line: ai.dir > 0 ? 'up' : 'down', ahead: (ai.s - sPos) * trainDir > 0 });
    }
    return out;
  }
  // per-frame systems: climate, hotel load, speed assist warning, wipers, events, radio, info display
  function cabFrame(dt, spec) {
    if (!CAB) return;
    cabAcc += dt;
    if (cabAcc >= 1 || !cabClimate) {
      const hour = (gameClock / 60) % 24;
      cabClimate = CAB.climate(IR_THEMES[save.theme].name, hour, cabNight());
      paxComfortBonus = cabClimate.bonus;
      const ai = cabAiList();
      if (CAB.state.radio && running) cabRadioTick(ai);
      ai.forEach(a => { cabRadio.lastDist[a.id] = a.dist; });
      cabAcc = 0;
      cabFrame._ai = ai;
    }
    if (running && !spec.freight) energyKwh += CAB.hotelKwhPerSec() * dt;
    if (JEM) jemTick(dt, spec);
    cabInfoAcc += dt; if (cabInfoAcc >= 0.5) { cabInfoAcc = 0; cabInfoUpdate(false); }
    if (JA) JA.tick(simTime);
  }
  function cabRadioTick(ai) {
    const R = (window.BR3D_U3_DATA.cabControls.radio) || { aiCallRangeM: 3000, aiRecallS: 240 };
    for (const a of ai) {
      if (a.dist > R.aiCallRangeM || !(cabRadio.lastDist[a.id] != null && a.dist < cabRadio.lastDist[a.id] - 0.05)) continue;
      const last = cabRadio.called[a.id];
      if (last != null && simTime - last < R.aiRecallS) continue;
      cabRadio.called[a.id] = simTime;
      const line = `📻 Control: ${a.label}, ${(a.dist / 1000).toFixed(1)} km ${a.ahead ? 'ahead' : 'behind'} on the ${a.line} line.`;
      cabRadio.log.push(line); if (cabRadio.log.length > 20) cabRadio.log.shift();
      msg(line, 3600); cabSquelch();
      break;
    }
    const rainNow = envE.rainAmt > 0.35, fogNow = envE.fogFar < 1600;
    if (rainNow && !cabRadio.rain) { const l = '📻 Control: heavy rain reported on your section — expect low adhesion.'; cabRadio.log.push(l); msg(l, 3600); cabSquelch(); }
    if (fogNow && !cabRadio.fog) { const l = '📻 Control: fog on your section — observe fog-signal procedures.'; cabRadio.log.push(l); msg(l, 3600); cabSquelch(); }
    cabRadio.rain = rainNow; cabRadio.fog = fogNow;
  }
  function cabSquelch() {
    try {
      if (!audioCtx || !save.sfx) return;
      const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(1150, t); o.frequency.setValueAtTime(820, t + 0.07);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g); g.connect(masterGain || audioCtx.destination); o.start(t); o.stop(t + 0.18);
    } catch (e) { /* audio is optional */ }
  }
  function jemTick(dt, spec) {
    const loadEl = document.getElementById('loadScreen');
    const atStop = !!(PAX && PAX.visit) || !!(stopState && stopState.inZone && Math.abs(speed) < 0.4);
    const suppressed = !CAB || !CAB.state.assistant || document.hidden || document.body.classList.contains('inMenu') || !!(loadEl && !loadEl.classList.contains('done') && loadEl.style.display !== 'none' && loadEl.offsetParent !== null) || atStop;
    const lsc = landscapeAt(sPos);
    const ctx = {
      running, suppressed, difficulty: gameDiff(), simTime, kmh: Math.abs(speed) * 3.6, comfort: comfortScore,
      satisfaction: PAX ? PAX.satisfaction : 100, occupancy: PAX ? PAX.occupancy : 0, pax: !spec.freight, caps: CAB ? CAB.caps : {},
      rain: envE.rainAmt, fogFar: envE.fogFar, night: Math.max(envE.lights, 0), ambient: cabClimate ? cabClimate.ambient : 25, climateBonus: cabClimate ? cabClimate.bonus : 0,
      cab: CAB ? CAB.state : {}, bio: lsc.bio, regionName: lsc.name, stationId: (stopState && stopState.st && stopState.st.id) || (_hudNextSt && _hudNextSt.id) || null,
      routeId: `${stations[0] && stations[0].id}-${stations[stations.length - 1] && stations[stations.length - 1].id}`,
      ai: cabFrame._ai || [], hornAt: cabHornT, arrival: jemArrival
    };
    jemLastCtx = ctx;
    const evs = JEM.update(dt, ctx);
    if (jemArrival && !ctx.suppressed) jemArrival = null;
    for (const e of evs) {
      if (!JA) continue;
      if (e.type === 'show') { JA.show(e.ev, false); try { if (CAB.state.radio && e.ev.kind === 'ai') cabSquelch(); } catch (er) {} }
      else if (e.type === 'progress') JA.progress(e.ev);
      else if (e.type === 'complete') JA.complete(e.ev, simTime);
      else JA.hide();
    }
  }
  // on-screen train information display (Cab Tools → Info display)
  function cabInfoUpdate(force) {
    if (!CAB) return;
    let el = document.getElementById('infoDisp');
    const page = CAB.state.infoDisplay;
    if (page === 'off' || !running) { if (el) el.style.display = 'none'; return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'infoDisp'; el.className = 'glass'; el.setAttribute('aria-live', 'off');
      el.style.cssText = 'position:fixed;right:8px;top:118px;z-index:40;min-width:180px;max-width:46vw;padding:6px 10px;border-radius:10px;background:rgba(2,6,23,.82);color:#fde68a;font:600 11.5px/1.4 ui-monospace,monospace;white-space:pre;pointer-events:none';
      document.body.appendChild(el);
    }
    el.style.display = 'block';
    const lines = [];
    const fmtD = (m) => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
    if (page === 'next') {
      const st = _hudNextSt || stations[0], q = ttPunctuality();
      lines.push(`NEXT  ${st.en} (${st.stCode})`);
      lines.push(`DIST  ${fmtD(_hudNextD || 0)}${q.eta ? '  ETA ' + q.eta : ''}`);
      lines.push(`${q.text}`);
    } else if (page === 'route') {
      lines.push('NEXT STOPS');
      const rows = (TT.rows || []).filter(r => r.actual == null && r.arr != null).slice(0, 3);
      rows.forEach(r => { const st = stations[r.idx]; if (st) lines.push(`${fmtHM(TT.start + r.arr + TT.creditSec / 60)}  ${st.en}`); });
      if (!rows.length) lines.push('—');
    } else {
      const spec = TRAINS[currentTrainId];
      lines.push(`${spec.name}`);
      if (PAX && PAX.trainId) lines.push(PAX.freight ? `CARGO ${PAX.cargoTonnage}/${PAX.cargoCapacity} t` : `PAX ${PAX.passengerCount}/${PAX.passengerCapacity}  SAT ${Math.round(PAX.satisfaction)}`);
      if (cabClimate) lines.push(`OUT ${cabClimate.ambient}°C${cabClimate.acC != null ? '  AC ' + cabClimate.acC + '°C' : ''}${cabClimate.fanC != null ? '  FAN ' + cabClimate.fanC + '°C' : ''}`);
      lines.push(`ENERGY ${energyKwh.toFixed(1)} kWh  PSR ${psrNowKmh(_hudNearD)}`);
    }
    const txt = lines.join('\n');
    if (force || el.textContent !== txt) el.textContent = txt;
  }
  // UPDATE-03 I17: journey identity, reward ledger, checkpoint capture / resume
  let jId = null, jDone = false, jPendingStart = false, jRestoring = false;
  function jNewId() { return 'J' + Date.now().toString(36) + ((Math.random() * 1e6) | 0).toString(36); }
  function jNewJourney() {
    if (jRestoring) return;
    jId = jNewId(); jDone = false; jPendingStart = true;
    // the ledger only needs the current journey (older journeys can no longer be resumed)
    if (save.eventRewards) Object.keys(save.eventRewards).forEach(k => { if (k.startsWith('jl:') && !k.startsWith('jl:' + jId + '.')) delete save.eventRewards[k]; });
  }
  /* true the first time `what` is paid in this journey; records it in the career save (persisted with the reward) */
  function jOnce(what, coins, xp) {
    if (!jId) return true;
    if (!save.eventRewards || typeof save.eventRewards !== 'object') save.eventRewards = {};
    const k = ('jl:' + jId + '.' + String(what).replace(/[^A-Za-z0-9_.:-]/g, '')).slice(0, 120);
    if (save.eventRewards[k]) return false;
    save.eventRewards[k] = { at: Date.now(), coins: Math.max(0, Math.min(1000, coins | 0)), xp: Math.max(0, Math.min(1000, xp | 0)) };
    return true;
  }
  function jRouteHash() {
    return String(location.hash || '').replace(/^#/, '').split('&').filter(p => p && !/^(resume|mission)=/.test(p)).join('&').replace(/[^A-Za-z0-9=&_.,-]/g, '');
  }
  function jRoute() { return { trackLen: TRACK_LEN, stationCount: stations.length, from: stations[0].id, to: stations[stations.length - 1].id, hash: jRouteHash() }; }
  function jActive() { return !!(jId && !jDone && running && vehicles.length && !document.body.classList.contains('inMenu')); }
  const _r3 = (x) => Math.round(x * 1000) / 1000;
  function jCapture(reason) {
    if (!jId || jDone || !vehicles.length || !stations.length || u7NoCapture()) return null;   // UPDATE-06: no checkpoints mid yard work
    try { persist(); } catch (e) {}   // the career save (with the reward ledger) is always written BEFORE the checkpoint
    const spec = TRAINS[currentTrainId];
    const custom = spec.custom ? (save.customTrains || []).find(c => c && c.id === spec.custom) || null : null;
    const V = PAX && PAX.visit;
    const pax = PAX && PAX.trainId ? PAX.serialize() : null;
    const atIdx = V ? V.stIdx : (boardedHere ? lastStVisited : -1);
    const phase = V ? V.phase : (PAX && PAX.phase === 'departed' ? 'departed' : 'running');
    const lt = laneTrans;   // mid-turnout: the train is snapped onto the target track at resume
    const _shunt = cplSerialize();   // UPDATE-05: only present once the consist differs from the timetable formation
    return {
      kind: 'br3d-journey', v: 1, app: '4.6.0', id: jId, createdAt: Date.now(), reason,
      route: { hash: jRouteHash(), from: stations[0].id, to: stations[stations.length - 1].id, trackLen: _r3(TRACK_LEN), stationCount: stations.length },
      train: { id: currentTrainId, custom: custom ? JSON.parse(JSON.stringify(custom)) : null, freight: !!spec.freight, cars: vehicles.length },
      mode: { session: modeSession ? String(modeSession) : '', mission: activeMission, difficulty: gameDiff() },
      motion: { sPos: _r3(sPos), speed: _r3(speed), dir: trainDir >= 0 ? 1 : -1, throttle: _r3(throttleNotch), brake: _r3(brakeNotch), reverser: reverserDir, assistPct: _r3(assistPct), odometer: _r3(totalDist) },
      station: { next: _hudNextSt ? _hudNextSt.idx : 0, atIdx, phase, phaseT: V ? _r3(V.t || 0) : 0, visitId: V ? V.id : null, platform: playerYard ? playerYard.no : null },
      clocks: { gameClock: _r3(gameClock), journeyT: _r3(journeySec), simTime: _r3(simTime) },
      env: { theme: save.theme, weather: null },
      passengers: pax ? pax.passengers : null, cargo: pax ? pax.cargo : null,
      timetable: { start: TT.start, mode: TT.mode, dir: TT.dir, startIdx: TT.startIdx, destIdx: TT.destIdx, creditSec: _r3(TT.creditSec),
        rows: TT.rows.map(r => ({ idx: r.idx, arr: r.arr, dep: r.dep, run: r.run, actual: r.actual != null ? r.actual : null })), delayMin, delayTimer: _r3(delayTimer), schedIdx },
      mission: { active: activeMission, chain: lvlChain ? JSON.parse(JSON.stringify(lvlChain)) : null, rules: Object.assign({}, lvlRules),
        zonesHit: lvlZones.map(z => !!z.hit), boards: lvlBoards.map(b => ({ done: !!b.done, missed: !!b.missed })),
        mElapsed: _r3(mElapsed), mHorns, mCoast: _r3(mCoast), mMiss, mDist: _r3(mDist), stIdx: mStIdx, fromIdx: mFromIdx },
      score: { score, energyKwh: _r3(energyKwh), comfortScore: _r3(comfortScore), wlBonusAwarded, regionalDone, endTriggered },
      events: JEM ? JEM.serialize() : null,
      cab: CAB ? CAB.snapshot() : null,
      ai: null,
      ...(_shunt ? { shunt: _shunt } : {}),
      seeds: { pax: paxSeed },
      camera: { mode: camMode },
      summary: {
        origin: paxStartIdx, dest: freeDestIdx, originFree: freeOriginIdx,
        lane: { yardSt: playerYard ? playerYard.st.idx : -1, yardNo: playerYard ? playerYard.no : 0, sideOff: _r3(lt ? targetSideOff : playerSideOff), laneIdx: playerLaneIdx },
        stop: { lastStVisited, stopTimer: _r3(stopTimer), boardedHere, departWindow: _r3(departWindow), doorsOpen, passedWarnSt },
        phys: { hs: [_hsI, _hsRef, _hsV, _hsA, assistRetard].map(_r3), stallT: _r3(stallT), thrResp: _r3(thrResp), brakeApp: _r3(brakeApp), brakePipeBar: _r3(brakePipeBar), pantoRaised, sanderOn, cruiseOn, cruiseKmh },
        autoPilot: JSON.parse(JSON.stringify(autoPilot)),
        stations: stations.map(st => (st.arrTime ? 1 : 0) | (st.announcedApproach ? 2 : 0)).join(''),
        arrTimes: stations.map(st => st.arrTime || '').join('|'),
        trainName: spec.name, nextName: _hudNextSt ? _hudNextSt.en : '', fromName: stations[paxStartIdx] ? stations[paxStartIdx].en : '',
        toName: stations[freeDestIdx] ? stations[freeDestIdx].en : '', clock: fmtHM(gameClock), missionTitle: activeMission !== null ? MISSIONS[activeMission].t : null
      }
    };
  }
  function jResume(cp) {
    const T = cp.train, M = cp.mode || {}, S = cp.summary || {}, mo = cp.motion;
    if (!TRAINS[T.id] && T.custom) {   // a custom train that only exists in the checkpoint (e.g. imported): register it
      save.customTrains = (save.customTrains || []).filter(c => c && c.id !== T.custom.id).concat([T.custom]);
      try { registerCustomTrains(); } catch (e) {}
    }
    if (!TRAINS[T.id]) return { ok: false, error: 'the saved train is no longer available' };
    if (!!TRAINS[T.id].freight !== !!T.freight) return { ok: false, error: 'the saved train changed type' };
    if (M.mission != null && !MISSIONS[M.mission]) return { ok: false, error: 'the saved mission no longer exists' };
    if (!Number.isInteger(S.origin) || !stations[S.origin]) return { ok: false, error: 'journey origin outside the route' };
    jRestoring = true;
    try {
      try { ensureAudio(); } catch (e) {}
      if (cp.env && cp.env.theme != null && cp.env.theme !== save.theme && IR_THEMES[cp.env.theme]) applyTheme(cp.env.theme);
      if (M.mission != null) {
        startMission(M.mission);
      } else {
        freeOriginIdx = S.originFree != null ? S.originFree : S.origin; freeDestIdx = S.dest;
        currentTrainId = T.id;
        buildPlayerTrain(T.id);
        resetRunState(S.origin, mo.dir);
        resetLevelRuntime();
        activeMission = null;
        paxSetupRun();
      }
      cplRestore(cp.shunt || null, cp.passengers || null);   // UPDATE-05: re-form the shunted train before the length check
      if (vehicles.length !== T.cars) throw new Error('rebuilt train has ' + vehicles.length + ' vehicles, saved ' + T.cars);
      modeSession = M.session || null; U7_PEND = modeSession === 'duty';   // UPDATE-06
      // mission / judged-stop chain
      const MI = cp.mission || {};
      if (MI.chain) lvlChain = MI.chain;
      lvlRules = Object.assign({}, MI.rules || {});
      (MI.zonesHit || []).forEach((h, i) => { if (lvlZones[i]) lvlZones[i].hit = !!h; });
      (MI.boards || []).forEach((b, i) => { if (lvlBoards[i]) { lvlBoards[i].done = !!b.done; lvlBoards[i].missed = !!b.missed; } });
      mElapsed = +MI.mElapsed || 0; mHorns = MI.mHorns | 0; mCoast = +MI.mCoast || 0; mMiss = MI.mMiss | 0; mDist = +MI.mDist || 0;
      if (S.autoPilot) Object.assign(autoPilot, S.autoPilot);
      document.body.classList.toggle('cineMode', !!autoPilot.cine);
      // motion + track
      trainDir = mo.dir; reverserDir = mo.reverser || 1;
      releasePlayerEverywhere();
      const L = S.lane || {};
      if (L.yardSt >= 0 && stations[L.yardSt] && stations[L.yardSt].yard) {
        const Y = stations[L.yardSt].yard;
        if (!Y.occ[L.yardNo] || Y.occ[L.yardNo] === PLAYER_TOKEN) Y.occ[L.yardNo] = PLAYER_TOKEN;
        playerYard = { st: stations[L.yardSt], no: L.yardNo };
      }
      playerSideOff = targetSideOff = +L.sideOff || dirMain(trainDir);
      playerLaneIdx = L.laneIdx != null ? L.laneIdx : (trainDir >= 0 ? 1 : 2);
      laneTrans = null; routeNext = null;
      sPos = mo.sPos; prevS = sPos; speed = mo.speed; prevSpeed = speed;
      throttleNotch = mo.throttle || 0; brakeNotch = mo.brake || 0; assistPct = mo.assistPct || 0; totalDist = mo.odometer || 0;
      const PH = S.phys || {};
      thrResp = +PH.thrResp || 0; brakeApp = +PH.brakeApp || 0; brakePipeBar = PH.brakePipeBar != null ? +PH.brakePipeBar : 5;
      if (Array.isArray(PH.hs) && PH.hs.length === 5) { _hsI = +PH.hs[0] || 0; _hsRef = +PH.hs[1]; _hsV = +PH.hs[2]; _hsA = +PH.hs[3] || 0; assistRetard = +PH.hs[4] || 0; }
      stallT = +PH.stallT || 0;
      pantoRaised = PH.pantoRaised !== false; sanderOn = !!PH.sanderOn; emgBrake = false;
      if (PH.cruiseOn && PH.cruiseKmh) { cruiseOn = true; cruiseKmh = PH.cruiseKmh; }
      // clocks + timetable
      const C = cp.clocks; gameClock = C.gameClock; journeySec = C.journeyT;
      const TTs = cp.timetable;
      if (TTs && Array.isArray(TTs.rows)) {
        TT.start = TTs.start; TT.mode = TTs.mode; TT.dir = TTs.dir; TT.startIdx = TTs.startIdx; TT.destIdx = TTs.destIdx; TT.creditSec = +TTs.creditSec || 0;
        TT.rows = TTs.rows.map(r => { const o = { idx: r.idx, arr: r.arr, dep: r.dep }; if (r.run != null) o.run = r.run; if (r.actual != null) o.actual = r.actual; return o; });
        TT.byIdx.clear(); TT.rows.forEach(r => TT.byIdx.set(r.idx, r));
        SCHED = stations.map(() => null); TT.rows.forEach(r => { if (r.arr != null) SCHED[r.idx] = r.arr; });
        TT.eta = null; TT.etaAt = -1;
        delayMin = TTs.delayMin | 0; delayTimer = +TTs.delayTimer || 200; schedIdx = TTs.schedIdx | 0;
      }
      // journey score + stop state
      const SC = cp.score || {};
      score = SC.score | 0; energyKwh = +SC.energyKwh || 0; comfortScore = SC.comfortScore != null ? +SC.comfortScore : 100;
      wlBonusAwarded = SC.wlBonusAwarded != null ? SC.wlBonusAwarded : -1; regionalDone = !!SC.regionalDone; endTriggered = !!SC.endTriggered;
      const ST = S.stop || {};
      lastStVisited = ST.lastStVisited != null ? ST.lastStVisited : lastStVisited; stopTimer = +ST.stopTimer || 0; boardedHere = !!ST.boardedHere;
      departWindow = +ST.departWindow || 0; doorsOpen = !!ST.doorsOpen; passedWarnSt = ST.passedWarnSt != null ? ST.passedWarnSt : -1;
      const fl = String(S.stations || ''), at = String(S.arrTimes || '').split('|');
      stations.forEach((st, i) => { const f = +fl[i] || 0; st.announcedApproach = !!(f & 2); st.arrTime = (f & 1) && at[i] ? at[i] : null; });
      // passengers / cargo (the rebuilt train must match coach by coach — PassengerManager.restore checks it)
      if (PAX && (cp.passengers || cp.cargo)) {
        if (cp.seeds && cp.seeds.pax != null) paxSeed = cp.seeds.pax;
        const inv = PAX.restore({ passengers: cp.passengers, cargo: cp.cargo });
        if (Array.isArray(inv) && inv.length) throw new Error('passenger state inconsistent: ' + inv.slice(0, 2).join('; '));
        if (PAXV) PAXV.wire(PAX);
        paxSyncInterior();
      }
      if (JEM && cp.events) { JEM.restore(cp.events); JEM.setDifficulty(gameDiff()); }
      if (JA) JA.hide();
      if (CAB && cp.cab) { CAB.load(cp.cab); save.cab = CAB.snapshot(); cabApplyNow('resume'); }
      cabClimate = null;
      if (cp.camera && Number.isInteger(cp.camera.mode) && cp.camera.mode >= 0 && cp.camera.mode < CAM_NAMES.length) camMode = cp.camera.mode;
      placeVehicles(sPos);
      updateCabDeskUI();
      jId = cp.id; jDone = false; jPendingStart = false;
      closeAllMenus();
      running = true;
      msg(`⏯ Journey resumed — ${S.trainName || TRAINS[T.id].name}${S.nextName ? ' · next: ' + S.nextName : ''}`, 4200);
      return { ok: true };
    } catch (e) {
      console.warn('[journey] resume failed', e);
      // never leave a half-restored journey running: fall back to a fresh start at the origin
      try { jRestoring = false; running = false; showScreen('scrMain'); } catch (e2) {}
      return { ok: false, error: String(e && e.message || e) };
    } finally { jRestoring = false; }
  }
  // main-menu "Resume journey" card
  function jAgo(ms) { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
  function jRefreshCard() {
    const card = document.getElementById('resumeCard'); if (!card) return;
    const J = window.BR3D_JOURNEY, cp = J && J.peek();
    if (!cp || !cp.summary) { card.style.display = 'none'; return; }
    const S = cp.summary;
    const info = document.getElementById('resumeInfo');
    if (info) info.textContent = `${S.trainName || cp.train.id} · ${S.missionTitle ? 'Level: ' + S.missionTitle : (S.fromName + ' → ' + S.toName)}` +
      `${S.nextName ? ' · next ' + S.nextName : ''} · ${S.clock || ''} · saved ${jAgo(cp.createdAt)}`;
    const d = document.getElementById('btnDiscardJourney'); if (d) { d.dataset.armed = ''; d.textContent = 'Discard'; }
    card.style.display = '';
  }
  { const _ss = showScreen; showScreen = function (id) { _ss(id); if (id === 'scrMain') jRefreshCard(); }; }
  onClick('btnResumeJourney', () => {
    const J = window.BR3D_JOURNEY; if (!J) return;
    const r = J.resume();
    if (!r.ok && !r.reload) { msg(`⚠️ The saved journey could not be resumed (${r.error === 'invalid' ? (r.errors && r.errors[0] ? r.errors[0].msg : 'invalid') : r.error}) — it has been set aside.`, 5200); jRefreshCard(); }
  });
  onClick('btnDiscardJourney', () => {
    const b = document.getElementById('btnDiscardJourney');
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to discard'; setTimeout(() => { if (b.dataset.armed) { b.dataset.armed = ''; b.textContent = 'Discard'; } }, 3500); return; }
    if (window.BR3D_JOURNEY) window.BR3D_JOURNEY.onEvent('discard');
    jRefreshCard();
  });
  if (window.BR3D_JOURNEY) window.BR3D_JOURNEY.attach({ capture: jCapture, resume: jResume, route: jRoute, active: jActive });
  setTimeout(jRefreshCard, 0);
  // ===================================================================================================================
  // UPDATE-05: COUPLING, UNCOUPLING AND SHUNTING (rules: gameplay/Coupling.js · inserted by tools/u5/p5_10_coupling.py)
  //   - the player consist is mutable: vehicles[] / centers[] / cplConsist[] stay parallel, vehicle 0 is always the
  //     locomotive (centre 0), cars may sit behind (−) or ahead (+, propelling)
  //   - detached rakes and the stabled rakes of the big yards are "rakes": static vehicles on a track with a yard token
  //   - automatic coupling on contact (graded by closing speed), uncoupling at any gap at a stand, run-round, ease-up,
  //     brake pipe + hand brakes (auto or manual), shunting jobs, desk button + panel, Walk-mode coupler prompts
  // ===================================================================================================================
  var CPLS = null, cplPowerMul = 1, cplBrakeMul = 1, cplDrag = 0, cplNoPower = false, cplJolt = 0, cplRR = null;
  const CPLG = (window.BR3D_GAMEPLAY && window.BR3D_GAMEPLAY.Coupling) || null;
  const CPL_GAP = 1.35;
  const CPL_TEX = { icf: () => coachSide, lhb: () => lhbSide, wagon: () => boxnSide, memu: () => locoSide };
  const CPL_SEATS = { icf: 72, lhb: 78, memu: 90, wagon: 0 };
  const CPL_KIND_LBL = { icf: 'ICF coaches', lhb: 'LHB coaches', memu: 'MEMU cars', wagon: 'BOXN wagons' };
  const CPL_LS = 'br3d.shunt.v1';
  const _cpP = new THREE.Vector3(), _cpT = new THREE.Vector3(), _cpR = new THREE.Vector3();
  function cplNewState() {
    return { rakes: [], seq: 0, spSeq: 0, pg: null, stabledGone: [], stabledDirty: false, mode: 'auto', bpCharge: 0, hbOn: 0, bpOk: true,
      near: null, sel: -1, panel: false, panelKey: '', ease: null, standT: 0, slowT: 0, uiT: 0, warnT: { hb: 0, bp: 0, prop: 0 }, kvWarned: false,
      m0: 1, mNow: 1, braked: 1, baseCenters: [], dirty: true, walkJ: null, pulseT: 0, lastGrade: null,
      jobs: { offer: [], active: null, done: [], offeredAt: -1 }, run: { couplings: 0, smooth: 0, hard: 0, jobs: 0, runRounds: 0 } };
  }
  if (CPLG) CPLS = cplNewState();
  function cplLife() { try { return Object.assign({ couplings: 0, smooth: 0, jobs: 0, runRounds: 0 }, JSON.parse(localStorage.getItem(CPL_LS) || '{}')); } catch (e) { return { couplings: 0, smooth: 0, jobs: 0, runRounds: 0 }; } }
  function cplLifeAdd(k, n) { try { const L = cplLife(); L[k] = (L[k] | 0) + (n || 1); localStorage.setItem(CPL_LS, JSON.stringify(L)); } catch (e) { /* private mode */ } }

  // ---- consist geometry --------------------------------------------------------------------------------------------
  function cplMinC() { let m = 0; for (let i = 0; i < centers.length; i++) if (centers[i] < m) m = centers[i]; return m; }
  function cplMaxC() { let m = 0; for (let i = 0; i < centers.length; i++) if (centers[i] > m) m = centers[i]; return m; }
  function cplHeadS() { return sPos + trainDir * cplMaxC(); }
  function cplLen(i) { const e = cplConsist[i]; return e ? e[0] : 16.5; }
  // entry[5] = real traction unit. Entry [3] is only the electric-roof render flag: false for the WDM-3A / WP steam locos, true for the MEMU motor car.
  function cplIsMU() { const e = cplConsist[0]; return !e || !e[5]; }
  function cplTagTraction() {
    const spec = TRAINS[currentTrainId] || {};
    const D = !spec.plan && STOCK && STOCK.catalog && STOCK.catalog.predefined && STOCK.catalog.predefined[currentTrainId];
    const last = cplConsist.length - 1;
    cplConsist = cplConsist.map((c, i) => {
      const e = c.slice(0, 5); while (e.length < 5) e.push(false);
      e[5] = D ? (!D.unit && ((i === 0 && !!D.loco) || (i === last && i > 0 && !!D.rearLoco))) : !!c[3];
      return e;
    });
  }
  function cplFreight() { return !!(TRAINS[currentTrainId] && TRAINS[currentTrainId].freight); }
  function cplPlayerExt() {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < centers.length; i++) { const c = sPos + trainDir * centers[i], h = cplLen(i) / 2; if (c - h < lo) lo = c - h; if (c + h > hi) hi = c + h; }
    return { lo, hi };
  }
  function cplOffAt(s) { return laneTrans ? laneOffsetAt(laneTrans, s) : playerSideOff; }
  function cplExtR(R) { const e = CPLG.extent(R.cs, R.items.map(it => it.entry[0])); R.lo = e.lo; R.hi = e.hi; return R; }
  function cplRakeMass(R) { return CPLG.consistMass(R.items.map(it => it.entry), cplFreight()); }
  function cplRakeLabel(R) {
    const n = R.items.length, fr = R.items.every(it => it.tok.indexOf('sp:wagon') === 0) || (cplFreight() && R.kind !== 'stabled');
    if (R.kind === 'stabled') return `Stabled rake · ${n} ${CPL_KIND_LBL[R.sk] || 'coaches'}`;
    return `Your detached rake · ${n} ${fr ? (n === 1 ? 'wagon' : 'wagons') : (n === 1 ? 'coach' : 'coaches')}`;
  }
  function cplPlaceRake(R) {
    R.vehicles.forEach((v, j) => {
      const vs = clamp(R.cs[j], 10, TRACK_LEN - 10);
      getPointRight(vs, _cpP, _cpT, _cpR);
      v.position.set(_cpP.x + _cpR.x * R.off, RIDE_Y, _cpP.z + _cpR.z * R.off);
      v.rotation.set(0, Math.atan2(_cpT.x, _cpT.z) + (R.dir < 0 ? Math.PI : 0), 0);
    });
    cplExtR(R);
  }
  // which station track (if any) the rake stands on
  function cplLocate(R) {
    const mid = (R.lo + R.hi) / 2, st = stationZoneAt(mid, 0);
    R.st = null; R.no = 0;
    if (!st || !st.yard) return R;
    const no = trackNoAt(st, R.off), Y = st.yard;
    if (no > 0 && R.lo > st.s - Y.Emax + 15 && R.hi < st.s + Y.Emax - 15) { R.st = st; R.no = no; }
    return R;
  }
  function cplRakeOnTrack(st, no) { return !!(CPLS && CPLS.rakes.some(R => R.st === st && R.no === no)); }
  function cplDropToken(R) {
    if (!R.st || !R.token) return;
    const Y = R.st.yard;
    if (Y.occ[R.no] === R.token) Y.occ[R.no] = (playerYard && playerYard.st === R.st && playerYard.no === R.no) ? PLAYER_TOKEN : null;
  }
  function cplTokens() {
    for (const R of CPLS.rakes) {
      if (!R.st) continue;
      const Y = R.st.yard;
      if (R.kind === 'detached') R.token.label = cplRakeLabel(R) + ` on track ${R.no}`;
      if (Y.occ[R.no] == null) Y.occ[R.no] = R.token;
    }
  }
  // main-line rakes are obstacles for the AI ("keep clear of any train ahead on the same track")
  function cplPushMovers(arr) {
    if (!CPLS) return;
    for (const R of CPLS.rakes) if (!R.st) arr.push({ who: R.token, head: R.hi, tail: R.lo, off: R.off, div: false, claims: [], parked: false });
  }

  // ---- stabled rakes of the big yards become couplable "spare coaches" ------------------------------------------------
  function cplAdoptParked() {
    if (!CPLS) return;
    CPLS.rakes = CPLS.rakes.filter(R => R.kind !== 'stabled');
    CPLS.pg = parkedGroup;
    parkedRakes.forEach(pr => {
      if (!pr.cars || !pr.cars.length) return;
      const key = 'pk' + pr.st.idx + '_' + pr.no, sk = pr.kind || 'icf';
      const R = { id: key, key, kind: 'stabled', sk, vehicles: pr.cars.map(c => c.mesh), cs: pr.cars.map(c => c.s), off: pr.off, dir: 1,
        items: pr.cars.map((c, i) => ({ tok: `sp:${sk}:${key}:${i}`, entry: [16.5, CPL_TEX[sk](), null, false, false], cap: CPL_SEATS[sk] || 0, capT: sk === 'wagon' ? 58 : 0, coach: null })),
        cargoT: 0, token: pr.token, pr, st: null, no: 0 };
      R.vehicles.forEach(v => { v.userData.cplHb = true; });
      pr.token.cplRake = R;
      cplExtR(R); cplLocate(R);
      if (!R.st) { R.st = pr.st; R.no = pr.no; }
      CPLS.rakes.push(R);
    });
  }
  function cplUncull(mesh) { for (let i = distCull.length - 1; i >= 0; i--) if (distCull[i].obj === mesh) distCull.splice(i, 1); mesh.visible = true; }
  function cplRemoveStabled(key) {
    const R = CPLS.rakes.find(x => x.kind === 'stabled' && x.key === key);
    if (!R) return false;
    R.vehicles.forEach(v => { cplUncull(v); if (v.parent) v.parent.remove(v); });
    cplDropToken(R);
    CPLS.rakes = CPLS.rakes.filter(x => x !== R);
    if (!CPLS.stabledGone.includes(key)) CPLS.stabledGone.push(key);
    CPLS.stabledDirty = true;
    return true;
  }
  function cplMakeSpare(sk, tok) {
    const tex = CPL_TEX[sk] ? CPL_TEX[sk]() : coachSide;
    const mesh = buildVehicle(16.5, tex, null, false, false, false, false);
    mesh.userData.cplTok = tok; mesh.userData.cplHb = true;
    return { mesh, entry: [16.5, tex, null, false, false], cap: CPL_SEATS[sk] || 0, capT: sk === 'wagon' ? 58 : 0 };
  }

  // ---- run lifecycle -----------------------------------------------------------------------------------------------
  // buildPlayerTrain() → a fresh run: detached rakes vanish, stabled yards are restored
  function cplResetRun() {
    if (!CPLS) return;
    cplClosePanel();
    CPLS.rakes.filter(R => R.kind === 'detached').forEach(R => { cplDropToken(R); R.vehicles.forEach(v => { if (v.parent) v.parent.remove(v); }); });
    const dirty = CPLS.stabledDirty || CPLS.rakes.some(R => R.kind === 'stabled' && R.vehicles.length !== (R.pr && R.pr.cars ? R.pr.cars.length : 0));
    const keep = { mode: CPLS.mode };
    CPLS.rakes = CPLS.rakes.filter(R => R.kind === 'stabled');
    if (dirty && typeof buildParkedRakes === 'function' && parkedGroup) { try { buildParkedRakes(); } catch (e) { console.warn('[shunt] stabled reset', e); } }
    const fresh = cplNewState();
    fresh.mode = keep.mode;
    fresh.rakes = CPLS.rakes; fresh.pg = dirty ? null : CPLS.pg;
    CPLS = fresh;
    cplRR = null; cplJolt = 0; cplNoPower = false; cplDrag = 0; cplPowerMul = 1; cplBrakeMul = 1;
  }
  // after buildPlayerTrain() filled vehicles/centers/cplConsist
  function cplTrainBuilt() {
    if (!CPLS) return;
    cplTagTraction();
    CPLS.baseCenters = centers.slice();
    CPLS.m0 = CPLG.consistMass(cplConsist, cplFreight());
    CPLS.dirty = true;
  }
  function cplRecalc() {
    CPLS.dirty = false;
    const fr = cplFreight();
    CPLS.mNow = CPLG.consistMass(cplConsist, fr);
    let braked = 0, hb = 0;
    vehicles.forEach((v, i) => { if (!v.userData.cplBpCut) braked += CPLG.vehicleMass(cplConsist[i] || [16.5], fr); if (v.userData.cplHb) hb++; });
    CPLS.braked = braked; CPLS.hbOn = hb; CPLS.bpOk = !vehicles.some(v => v.userData.cplBpCut);
    cplPowerMul = CPLG.powerMul(CPLS.m0, CPLS.mNow);
    cplBrakeMul = CPLS.bpOk ? 1 : CPLG.brakeMul(braked, CPLS.mNow);
    cplDrag = CPLG.handBrakeDrag(hb);
  }
  function cplReseatInterior() {
    if (interiorCoachIdx >= 0 && vehicles[interiorCoachIdx] && (vehicles[interiorCoachIdx].userData.interior || _intrPending)) return;
    const i = vehicles.findIndex(v => v.userData.interior);
    interiorCoachIdx = i;
  }
  function cplAfterChange(why) {
    CPLS.dirty = true; cplRecalc();
    try { if (PAXV && PAX && PAX.trainId) PAXV.wire(PAX); paxSyncInterior(); } catch (e) { /* visuals optional */ }
    try { updateCabDeskUI(); } catch (e) { /* desk not built */ }
    CPLS.panelKey = '';
    jHook('objective', { key: 'shunt.' + why });
  }

  // ---- uncoupling --------------------------------------------------------------------------------------------------
  function cplBaseBlock() {
    if (!CPLS) return 'Shunting is unavailable';
    if (cplIsMU()) return 'Fixed-formation trainset — it cannot be split';
    if (cplRR) return 'Run-round in progress';
    if (autoPilot && autoPilot.on) return 'Autopilot is driving — take over first';
    if (Math.abs(speed) > CPLG.CFG.standMs) return 'Stop the train first';
    if (laneTrans) return 'Standing on the points — move clear of the turnout first';
    return '';
  }
  function cplCutBlock() {
    const b = cplBaseBlock(); if (b) return b;
    if (vehicles.length < 2) return 'Light engine — nothing to uncouple';
    if (PAX && PAX.trainId && PAX.busy) return 'Passengers are boarding — wait for “Boarding complete”';
    return '';
  }
  function cplUncouple(g, quiet) {
    const why = cplCutBlock();
    if (why) { if (!quiet) msg('🔗 ' + why, 2600); return false; }
    const sp = CPLG.splitAt(centers, g);
    if (!sp || !sp.cut.length) { if (!quiet) msg('🔗 Pick a gap in the train first', 2200); return false; }
    let paxOut = null;
    try { if (PAX && PAX.trainId) paxOut = PAX.detachVehicles(sp.cut, sp.remap); }
    catch (e) { if (!quiet) msg('🔗 ' + (e && e.message === 'passenger exchange in progress' ? 'Passengers are boarding — wait for “Boarding complete”' : 'Cannot uncouple now'), 2600); return false; }
    const auto = CPLS.mode === 'auto';
    const items = sp.cut.map((i, k) => {
      const c = paxOut && paxOut.coaches.find(x => x.idx === k);
      return { tok: vehicles[i].userData.cplTok || ('o' + i), entry: cplConsist[i], cap: paxOut ? paxOut.caps[k] : 0, capT: paxOut ? paxOut.wagonT[k] : 0, coach: c || null };
    });
    const R = { id: 'r' + (++CPLS.seq), kind: 'detached', vehicles: sp.cut.map(i => vehicles[i]), items, cs: sp.cut.map(i => sPos + trainDir * centers[i]),
      off: playerSideOff, dir: trainDir, cargoT: paxOut ? paxOut.cargoT : 0, token: { label: 'detached rake', parked: true, cplRake: null }, st: null, no: 0, warned: false, born: simTime };
    R.token.cplRake = R;
    R.vehicles.forEach(v => { if (auto) v.userData.cplHb = true; v.userData.cplBpCut = false; if (v.userData.interior) v.userData.interior.visible = false; });
    // interior coach leaving the train
    const wasIntr = interiorCoachIdx;
    vehicles = sp.keep.map(i => vehicles[i]); centers = sp.keep.map(i => centers[i]); cplConsist = sp.keep.map(i => cplConsist[i]);
    if (wasIntr >= 0) {
      interiorCoachIdx = sp.remap[wasIntr];
      if (interiorCoachIdx < 0) { _intrPending = false; if (camMode === 8) { camMode = 1; try { $('camLbl').textContent = `📷 ${CAM_NAMES[1] || 'Cab'}`; } catch (e) {} } }
    }
    cplPlaceRake(R); cplLocate(R);
    CPLS.rakes.push(R);
    cplTokens();
    CPLS.sel = -1;
    const unit = cplFreight() ? 'wagon' : 'coach', n = R.items.length;
    msg(`🔗 Uncoupled ${n} ${unit}${n === 1 ? '' : 's'} — ${auto ? 'hand brake applied, brake pipe closed off' : 'apply the hand brake (✋) before you leave!'}`, 3600);
    try { playClack(0.5); setTimeout(() => playClack(0.3), 160); playSqueal(0.4, 0.012); } catch (e) {}
    cplAfterChange('uncouple');
    return true;
  }
  function cplUncoupleLoco(quiet) {
    const g = CPLG.locoCut(centers);
    if (g == null) { if (!quiet) msg('🔗 Cars on both sides of the loco — uncouple one side at a time', 2800); return false; }
    return cplUncouple(g, quiet);
  }

  // ---- coupling ----------------------------------------------------------------------------------------------------
  function cplCouple(R, vClose, how) {
    const G = CPLG.grade(vClose), fr = cplFreight();
    const m1 = CPLS.mNow || CPLG.consistMass(cplConsist, fr), m2 = cplRakeMass(R);
    const auto = CPLS.mode === 'auto';
    // stabled rakes are low-detail merged clones: swap in full vehicles as they join the train
    if (R.kind === 'stabled') {
      R.vehicles = R.vehicles.map((v, j) => {
        const sp = cplMakeSpare(R.sk, R.items[j].tok);
        cplUncull(v); if (v.parent) v.parent.remove(v);
        sp.mesh.position.copy(v.position); sp.mesh.rotation.copy(v.rotation);
        return sp.mesh;
      });
      if (!CPLS.stabledGone.includes(R.key)) CPLS.stabledGone.push(R.key);
      CPLS.stabledDirty = true;
    }
    cplDropToken(R);
    CPLS.rakes = CPLS.rakes.filter(x => x !== R);
    const base = vehicles.length, attach = [];
    R.vehicles.forEach((v, j) => {
      const it = R.items[j];
      if (!v.parent) scene.add(v);
      v.userData.cplTok = it.tok;
      if (auto) v.userData.cplHb = false;
      v.userData.cplBpCut = !auto;
      vehicles.push(v); centers.push((R.cs[j] - sPos) * trainDir); cplConsist.push(it.entry);
      let coach = it.coach;
      if (!coach && it.tok.indexOf('sp:') === 0 && it.cap > 0 && !fr) coach = { code: 'SP' + (++CPLS.spSeq), stockId: null, role: 'general', cap: it.cap, n: 0, tx: null };
      attach.push({ vi: base + j, cap: it.cap, capT: fr ? it.capT : 0, coach });
    });
    try { if (PAX && PAX.trainId) PAX.attachVehicles(attach, R.cargoT || 0); } catch (e) { console.warn('[shunt] pax attach', e); }
    cplReseatInterior();
    // physics: momentum shared with the rake, a jolt through the couplers
    const sg = Math.sign(speed) || 0;
    speed = sg * CPLG.inelastic(Math.abs(speed), m1, m2); prevSpeed = speed;
    runIn = G.level === 'smooth' ? 0.2 : 0.55;
    cplJolt = Math.max(cplJolt, G.jolt);
    if (G.score > 0) score += G.score; else score = Math.max(0, score + G.score);
    if (G.comfort) comfortScore = Math.max(20, comfortScore - G.comfort);
    try { if (G.sat && PAX && PAX.trainId && !PAX.freight) PAX.adjust(-G.sat, 'coupling jolt'); } catch (e) {}
    if (G.level === 'crash') { try { triggerEmg('kavach', `Your train hit a standing rake at ${Math.round(G.kmh)} km/h. Couple at 5 km/h or less.`); } catch (e) {} }
    CPLS.run.couplings++; cplLifeAdd('couplings');
    if (G.level === 'smooth') { CPLS.run.smooth++; cplLifeAdd('smooth'); } else if (G.level !== 'firm') CPLS.run.hard++;
    CPLS.lastGrade = G;
    if (auto) { CPLS.bpCharge = CPLG.CFG.bpChargeSec; brakePipeBar = Math.min(brakePipeBar, 3.4); }
    const n = R.items.length, unit = fr ? 'wagon' : 'coach';
    const tail = auto ? ' · brake pipe coupled, hand brakes off — brake test…' : ' · manual brakes: connect the brake pipe and release the hand brakes';
    msg(`${G.icon} ${G.t} at ${G.kmh} km/h — ${n} ${unit}${n === 1 ? '' : 's'} attached${G.score < 0 ? ` (${G.score})` : ''}${tail}`, 4200);
    try {
      const v0 = G.level === 'smooth' ? 0.45 : G.level === 'firm' ? 0.7 : 1;
      playClack(v0); setTimeout(() => playClack(v0 * 0.7), 120); if (G.level === 'hard' || G.level === 'crash') { setTimeout(() => playClack(1), 60); playSqueal(0.6, 0.02); }
    } catch (e) {}
    try { if (navigator.vibrate && save.vibration !== false && G.level !== 'smooth') navigator.vibrate(G.level === 'firm' ? 40 : 120); } catch (e) {}
    CPLS.ease = null;
    cplAfterChange('couple');
    return G;
  }
  // nearest rake on the player's track in direction sd (+1 = increasing s) → { R, gap } (gap between the bodies minus the coupler gap)
  function cplNearestOnTrack(sd, ext) {
    ext = ext || cplPlayerExt();
    let best = null, bg = Infinity;
    for (const R of CPLS.rakes) {
      const endS = sd > 0 ? ext.hi : ext.lo;
      if (Math.abs(R.off - cplOffAt(endS)) > 1.2) continue;
      const gap = sd > 0 ? R.lo - ext.hi - CPL_GAP : ext.lo - R.hi - CPL_GAP;
      if (gap < -6) continue;
      if (gap < bg) { bg = gap; best = R; }
    }
    return best ? { R: best, gap: bg, sd } : null;
  }
  // called every physics step right after sPos advanced
  function cplContact(dt) {
    if (!CPLS || !CPLS.rakes.length || cplRR) { if (CPLS) CPLS.near = null; return; }
    const vS = trainDir * speed;
    const ext = cplPlayerExt();
    if (Math.abs(vS) < 0.05) {   // at a stand / creeping: report the closest rake either side (for the desk button / ease-up)
      const a = cplNearestOnTrack(1, ext), b = cplNearestOnTrack(-1, ext);
      const N0 = CPLS.near = a && b ? (a.gap < b.gap ? a : b) : (a || b);
      if (N0 && N0.gap < 0) { sPos += N0.sd * N0.gap; speed = 0; }   // creep into the buffers: stop, never couple
      return;
    }
    const sd = vS > 0 ? 1 : -1, N = cplNearestOnTrack(sd, ext);
    CPLS.near = N;
    if (!N) { CPLS.kvWarned = false; return; }
    const v = Math.abs(speed);
    // Kavach-lite: closing on a standing rake too fast → brake down to shunting speed (the driver can still hit it hard)
    if (N.gap > 0 && N.gap < 260 && v * 3.6 > CPLG.CFG.kavachKmh) {
      const need = v * v / (2 * 0.8) + 18;
      if (N.gap < need) {
        throttleNotch = 0; brakeNotch = Math.max(brakeNotch, 4);
        if (!CPLS.kvWarned) { CPLS.kvWarned = true; msg(`🛡 Kavach: standing rake ${Math.round(N.gap)} m ahead on this track — braking to shunting speed`, 3600); try { playClack(0.3); } catch (e) {} }
      }
    } else if (N.gap > 300) CPLS.kvWarned = false;
    if (N.gap <= 0) {
      sPos += sd * N.gap;   // back to exactly the coupled spacing
      // a real buffer contact needs closing motion: a freshly cut rake sits at gap 0 and standing creep must not
      // re-couple it — creeping into the buffers just stops the train
      if (v > 0.05) cplCouple(N.R, v, 'drive');
      else speed = 0;
    }
  }
  // stopped a few metres short: close up at walking pace and couple
  function cplEaseTarget() {
    if (!CPLS || cplRR || Math.abs(speed) > CPLG.CFG.standMs || laneTrans || cplIsMU()) return null;
    const N = CPLS.near;
    return N && N.gap > 0 && N.gap <= CPLG.CFG.easeUpM ? N : null;
  }
  function cplEase(quiet) {
    const N = cplEaseTarget();
    if (!N) { if (!quiet) msg('🔗 Stop within ' + CPLG.CFG.easeUpM + ' m of a rake on this track to ease up and couple', 2600); return false; }
    if (emgBrake) { if (!quiet) msg('🚨 Release the emergency brake first', 2200); return false; }
    CPLS.ease = { sd: N.sd, t: 0 };
    throttleNotch = 0; brakeNotch = 0; assistPct = 0;
    msg('🔗 Easing up to the rake…', 1800);
    return true;
  }

  // ---- brakes (manual mode) ----------------------------------------------------------------------------------------
  function cplConnectBp() {
    if (!vehicles.some(v => v.userData.cplBpCut)) { msg('🔧 Brake pipe already connected', 1800); return; }
    if (Math.abs(speed) > CPLG.CFG.standMs) { msg('🔧 Stop the train to connect the brake pipe', 2200); return; }
    vehicles.forEach(v => { v.userData.cplBpCut = false; });
    CPLS.bpCharge = CPLG.CFG.bpChargeSec; brakePipeBar = Math.min(brakePipeBar, 3.4);
    msg('🔧 Brake pipe hoses coupled, angle cocks open — charging…', 2600);
    try { playSqueal(0.8, 0.01); } catch (e) {}
    cplAfterChange('bp');
  }
  function cplHbPlayer(on) {
    vehicles.forEach((v, i) => { if (i > 0 || on === false) v.userData.cplHb = !!on && i > 0; });
    msg(on ? '✋ Hand brakes applied on the train' : '✋ Hand brakes released', 2000);
    cplAfterChange('hb');
  }
  function cplHbRake(id, on) {
    const R = CPLS.rakes.find(x => x.id === id); if (!R) return;
    const v = on == null ? !R.vehicles.some(m => m.userData.cplHb) : !!on;
    R.vehicles.forEach(m => { m.userData.cplHb = v; });
    R.warned = false;
    msg(v ? '✋ Rake secured — hand brakes ON' : '✋ Rake hand brakes released', 1800);
    try { playClack(0.25); } catch (e) {}
    CPLS.panelKey = '';
  }
  function cplSetMode(m) {
    CPLS.mode = m === 'manual' ? 'manual' : 'auto';
    if (CPLS.mode === 'auto') { const cut = vehicles.some(v => v.userData.cplBpCut); vehicles.forEach(v => { v.userData.cplBpCut = false; v.userData.cplHb = false; }); if (cut) CPLS.bpCharge = CPLG.CFG.bpChargeSec; }
    msg(CPLS.mode === 'auto' ? '🔧 Brakes: AUTO — brake pipe and hand brakes are handled for you' : '🔧 Brakes: MANUAL — connect the brake pipe and work the hand brakes yourself', 3200);
    cplAfterChange('mode');
  }

  // ---- run-round ---------------------------------------------------------------------------------------------------
  function cplRRPlan() {
    const b = cplBaseBlock(); if (b) return { why: b };
    if (vehicles.length !== 1) return { why: 'Uncouple the loco from its train first' };
    if (!playerYard) return { why: 'Run-rounds need a station track with a free parallel track' };
    const N = CPLS.near;
    if (!N || N.gap > 30) return { why: 'No rake standing next to the loco' };
    const st = playerYard.st, Y = st.yard, no2 = CPLG.pickRunRoundTrack(Y.offs, Y.occ, playerYard.no);
    if (!no2) return { why: `No free parallel track at ${st.en}` };
    const R = N.R, u = N.sd, half = cplLen(0) / 2;
    const sB = (u > 0 ? R.hi : R.lo) + u * (CPL_GAP + half + 10);
    if (Math.abs(sB - st.s) > Y.Emax - 30 || sB < 60 || sB > TRACK_LEN - 60) return { why: 'No room for the loco beyond the far end of the rake' };
    return { why: '', st, no: playerYard.no, no2, o1: playerSideOff, o2: Y.offs[no2 - 1], sA: sPos, sB, u, R };
  }
  function cplRunRound(quiet) {
    const p = cplRRPlan();
    if (p.why) { if (!quiet) msg('🔄 ' + p.why, 2800); return false; }
    cplClosePanel();
    cplRR = Object.assign(p, { ph: 0, t: 0, fade: 0, dist: Math.abs(p.sB - p.sA), tok: { label: 'run-round move', parked: true } });
    throttleNotch = 0; brakeNotch = 0; assistPct = 0; speed = 0;
    try { if (cruiseOn) disengageCruise('run-round'); } catch (e) {}
    msg(`🔄 Running round via track ${p.no2}…`, 2400);
    return true;
  }
  function cplRRStep(dt) {
    const Q = cplRR, FADE = 0.45;
    Q.t += dt; speed = 0; prevS = sPos;
    if (Q.ph === 0) {
      Q.fade = Math.min(1, Q.t / FADE);
      if (Q.t >= FADE) {
        const Y = Q.st.yard;
        if (Y.occ[Q.no2] == null) Y.occ[Q.no2] = Q.tok;
        trainDir = Q.u; playerSideOff = targetSideOff = Q.o2; laneTrans = null;
        Q.ph = 1; Q.t = 0; Q.T = clamp(Q.dist / 28, 3.2, 6.5);
      }
    } else if (Q.ph === 1) {
      Q.fade = Math.max(0, 1 - Q.t / FADE);
      const k = clamp(Q.t / Q.T, 0, 1), e = k * k * (3 - 2 * k);
      sPos = Q.sA + Q.u * Q.dist * e;
      if (Q.t >= Q.T - FADE) Q.fade = Math.min(1, (Q.t - (Q.T - FADE)) / FADE);
      if (Q.t >= Q.T) { Q.ph = 2; Q.t = 0; }
    } else if (Q.ph === 2) {
      const Y = Q.st.yard;
      if (Y.occ[Q.no2] === Q.tok) Y.occ[Q.no2] = null;
      sPos = Q.sB; prevS = sPos; playerSideOff = targetSideOff = Q.o1;
      reverserDir = -1; throttleNotch = 0; brakeNotch = 0; Q.fade = 1;
      const mins = (Q.dist / 4.5 + 150) / 60;
      gameClock += mins; journeySec += mins * 60;
      CPLS.run.runRounds++; cplLifeAdd('runRounds');
      Q.ph = 3; Q.t = 0;
    } else {
      Q.fade = Math.max(0, 1 - Q.t / FADE);
      if (Q.t >= FADE) {
        cplRR = null;
        msg('🔄 Run-round complete — reverser set to REV. Ease back onto the rake at ≤ 5 km/h to couple.', 5200);
        try { updateCabDeskUI(); } catch (e) {}
        CPLS.panelKey = '';
        jHook('objective', { key: 'shunt.runround' });
      }
    }
    lastPlacedLeadS = null;
    return true;
  }

  // ---- per-step update (start of step) -----------------------------------------------------------------------------
  function cplStep(dt) {
    if (!CPLS) return false;
    if (cplRR) return cplRRStep(dt);
    if (CPLS.pg !== parkedGroup && parkedGroup) cplAdoptParked();
    if (CPLS.dirty) cplRecalc();
    if (CPLS.ease) {
      CPLS.ease.t += dt;
      if (CPLS.ease.t > 12 || emgBrake) CPLS.ease = null;
      else { throttleNotch = 0; brakeNotch = 0; speed = trainDir * CPLS.ease.sd * 0.8; }
    }
    if (CPLS.bpCharge > 0) {
      CPLS.bpCharge -= dt;
      brakePipeBar = Math.min(brakePipeBar, 5 - 1.6 * Math.max(0, CPLS.bpCharge) / CPLG.CFG.bpChargeSec);
      if (CPLS.bpCharge <= 0) { CPLS.bpCharge = 0; msg('✅ Brake test OK — brake pipe 5.0 bar. Ready to move.', 2600); }
    }
    cplNoPower = CPLS.bpCharge > 0;
    if (cplJolt > 0) cplJolt = Math.max(0, cplJolt - dt * 0.5);
    const v = Math.abs(speed);
    CPLS.standT = v < CPLG.CFG.standMs ? CPLS.standT + dt : 0;
    for (const k in CPLS.warnT) if (CPLS.warnT[k] > 0) CPLS.warnT[k] -= dt;
    if (CPLS.hbOn && v > 1.5 && CPLS.warnT.hb <= 0) { CPLS.warnT.hb = 14; msg(`✋ Hand brake on ${CPLS.hbOn} vehicle${CPLS.hbOn > 1 ? 's' : ''} — the train is dragging! Release it in 🔗 SHUNT.`, 3600); score = Math.max(0, score - 5); }
    if (!CPLS.bpOk && v > 3 && CPLS.warnT.bp <= 0) { CPLS.warnT.bp = 18; msg('⚠️ Brake pipe not connected behind the loco — only part of the train brakes!', 3600); }
    if (cplMaxC() > 30 && v * 3.6 > 30 && CPLS.warnT.prop <= 0) { CPLS.warnT.prop = 20; msg('⚠️ Propelling: keep to 30 km/h with cars ahead of the loco', 3000); }
    CPLS.slowT += dt;
    if (CPLS.slowT >= 0.25) { cplSlow(CPLS.slowT); CPLS.slowT = 0; }
    return false;
  }
  function cplSlow(dt) {
    cplTokens();
    for (const R of CPLS.rakes) {
      if (R.kind !== 'detached') continue;
      const d = Math.min(Math.abs(R.lo - sPos), Math.abs(R.hi - sPos));
      if (CPLS.mode === 'manual' && !R.warned && d > 80 && !R.vehicles.some(m => m.userData.cplHb)) {
        R.warned = true; score = Math.max(0, score - 15);
        msg('⚠️ You left a rake without its hand brake on (−15). Secure rakes with ✋ in the shunting panel.', 4200);
      }
      if (!R.st && d > 4000) cplHaulAway(R);
    }
    cplJobsTick();
  }
  // a rake left on a running line far behind: control sends a pilot loco to stable it in the nearest free loop
  function cplHaulAway(R) {
    const mid = (R.lo + R.hi) / 2, len = R.hi - R.lo;
    const cands = stations.filter(st => st.yard).sort((a, b) => Math.abs(a.s - mid) - Math.abs(b.s - mid));
    for (const st of cands) {
      const Y = st.yard;
      for (let no = Y.n; no >= 1; no--) {
        if (Y.occ[no] || mainOf(Y.offs[no - 1]) !== null || len > 2 * Y.P - 20) continue;
        const sh = st.s - mid; R.cs = R.cs.map(c => c + sh); R.off = Y.offs[no - 1];
        cplPlaceRake(R); cplLocate(R); if (!R.st) { R.st = st; R.no = no; }
        cplTokens();
        score = Math.max(0, score - 25);
        msg(`📻 Control: your rake was blocking the line — a pilot loco stabled it at ${st.en}, track ${no} (−25).`, 5200);
        CPLS.panelKey = '';
        return true;
      }
    }
    return false;
  }

  // ---- shunting jobs -----------------------------------------------------------------------------------------------
  function cplJobCtx() {
    const st = playerYard.st;
    const term = !st.yard.endOk[trainDir] || st.idx === stations.length - 1 && trainDir > 0 || st.idx === 0 && trainDir < 0;
    return { seed: (typeof jId === 'string' && jId) || currentTrainId, stIdx: st.idx, stName: st.en, term, dir: trainDir, cars: vehicles.length - 1, mu: cplIsMU(), freight: cplFreight(),
      stabled: CPLS.rakes.filter(R => R.kind === 'stabled' && R.st === st).map(R => ({ key: R.key, no: R.no, n: R.items.length, kind: R.sk })), doneTypes: CPLS.jobs.done };
  }
  function cplJobFacts(job) {
    const st = stations[job.st];
    const left = !!st && (!playerYard || playerYard.st !== st) && Math.abs(sPos - st.s) > (st.yard ? st.yard.Emax : 400);
    const slipAt = {}, spareFrom = {};
    CPLS.rakes.forEach(R => { if (R.kind === 'detached' && R.st) slipAt[R.st.idx] = (slipAt[R.st.idx] || 0) + R.items.filter(it => it.tok[0] === 'o').length; });
    vehicles.forEach(v => { const t = v.userData.cplTok || ''; if (t.indexOf('sp:') === 0) { const k = t.split(':')[2]; spareFrom[k] = (spareFrom[k] || 0) + 1; } });
    return { left, dir: trainDir, locoLeads: cplMaxC() < 0.01, cars: vehicles.length, slipAt, spareFrom };
  }
  function cplJobProg(job) {
    const f = cplJobFacts(job);
    if (job.type === 'runround') return `Direction reversed: ${f.dir === -job.dir0 ? 'yes' : 'no'} · loco leads: ${f.locoLeads ? 'yes' : 'no'} · ${Math.min(f.cars, job.cars)}/${job.cars} vehicles · then depart`;
    if (job.type === 'slip') return `Left here: ${Math.min((f.slipAt[job.st] || 0), job.n)}/${job.n} · then depart`;
    return `In your train: ${Math.min((f.spareFrom[job.rake] || 0), job.n)}/${job.n} · then depart`;
  }
  function cplJobsTick() {
    const J = CPLS.jobs;
    if (J.active) {
      const r = CPLG.evalJob(J.active, cplJobFacts(J.active));
      if (r === 'done') {
        const j = J.active, [c, x] = j.reward;
        J.done.push(j.id); J.active = null; CPLS.run.jobs++; cplLifeAdd('jobs');
        if (jOnce('shunt.' + j.id, c, x)) award(c, x, `🧰 Shunting job done: ${j.title}`);
        else msg(`🧰 Shunting job done: ${j.title}`, 3600);
        score += 50;
        jHook('objective', { key: 'shunt.job' });
        CPLS.panelKey = '';
      } else if (r === 'failed') {
        msg(`🧰 Job not completed: ${J.active.title} — you departed before finishing it.`, 4200);
        J.done.push(J.active.id); J.active = null; CPLS.panelKey = '';
      }
      return;
    }
    if (playerYard && CPLS.standT > 2 && J.offeredAt !== playerYard.st.idx && !(PAX && PAX.busy) && activeMission === null) {
      J.offeredAt = playerYard.st.idx;
      J.offer = cplIsMU() ? [] : CPLG.offerJobs(cplJobCtx());
      if (J.offer.length) { msg(`🧰 Shunting job${J.offer.length > 1 ? 's' : ''} available at ${playerYard.st.en} — tap 🔗 SHUNT`, 4200); CPLS.pulseT = 10; CPLS.panelKey = ''; }
    }
    if (J.offer.length && (!playerYard || playerYard.st.idx !== J.offeredAt)) { J.offer = []; CPLS.panelKey = ''; }
  }
  function cplTakeJob(id) {
    const j = CPLS.jobs.offer.find(x => x.id === id);
    if (!j) return false;
    CPLS.jobs.active = j; CPLS.jobs.offer = [];
    msg(`🧰 Job accepted: ${j.title}`, 3000);
    CPLS.panelKey = '';
    return true;
  }

  // ---- checkpoint ----------------------------------------------------------------------------------------------------
  function cplSerialize() {
    if (!CPLS) return null;
    const own = vehicles.every((v, i) => v.userData.cplTok === 'o' + i);
    const same = own && centers.length === CPLS.baseCenters.length && centers.every((c, i) => Math.abs(c - CPLS.baseCenters[i]) < 1e-6);
    const anyRake = CPLS.rakes.some(R => R.kind === 'detached');
    const flags = vehicles.some(v => v.userData.cplHb || v.userData.cplBpCut);
    if (same && !anyRake && !CPLS.stabledGone.length && !flags && CPLS.mode === 'auto' && !CPLS.jobs.active && !CPLS.jobs.done.length && !CPLS.run.couplings) return null;
    const r3 = (x) => Math.round(x * 1000) / 1000;
    return {
      v: 1, mode: CPLS.mode, seq: CPLS.seq, spSeq: CPLS.spSeq,
      player: vehicles.map((v, i) => v.userData.cplTok || 'o' + i), centers: centers.map(r3),
      caps: vehicles.map((v, i) => PAX && PAX.trainId ? PAX.vehicleCaps[i] | 0 : 0), capT: vehicles.map((v, i) => PAX && PAX.trainId ? +(PAX.wagonCaps[i] || 0) : 0),
      hb: vehicles.map((v, i) => v.userData.cplHb ? i : -1).filter(i => i >= 0), bpCut: vehicles.map((v, i) => v.userData.cplBpCut ? i : -1).filter(i => i >= 0),
      rakes: CPLS.rakes.filter(R => R.kind === 'detached').map(R => ({ id: R.id, items: R.items.map(it => it.tok), cs: R.cs.map(r3), off: r3(R.off), dir: R.dir,
        hb: R.vehicles.map((m, j) => m.userData.cplHb ? j : -1).filter(j => j >= 0), caps: R.items.map(it => it.cap | 0), capT: R.items.map(it => +it.capT || 0),
        coaches: R.items.map((it, j) => it.coach ? Object.assign({ idx: j }, it.coach) : null).filter(Boolean), cargoT: R.cargoT | 0, warned: !!R.warned })),
      stabledGone: CPLS.stabledGone.slice(),
      jobs: { active: CPLS.jobs.active, done: CPLS.jobs.done.slice(), offeredAt: CPLS.jobs.offeredAt }, run: Object.assign({}, CPLS.run)
    };
  }
  function cplRestore(S, P) {
    if (!CPLS || !S) return;
    const V = CPLG.validateState(S);
    if (!V.ok) throw new Error('shunting state invalid: ' + V.errors[0]);
    if (CPLS.pg !== parkedGroup && parkedGroup) cplAdoptParked();
    const pool = new Map();
    vehicles.forEach((v, i) => pool.set(v.userData.cplTok || 'o' + i, { mesh: v, entry: cplConsist[i] }));
    (S.stabledGone || []).forEach(k => cplRemoveStabled(k));
    const take = (tok) => {
      if (tok[0] === 'o') { const x = pool.get(tok); if (!x) throw new Error('vehicle ' + tok + ' is not part of the rebuilt train'); pool.delete(tok); return x; }
      const sk = tok.split(':')[1]; if (!CPL_TEX[sk]) throw new Error('unknown spare vehicle ' + tok);
      const sp = cplMakeSpare(sk, tok); scene.add(sp.mesh); return sp;
    };
    const used = S.player.map(take);
    const rk = S.rakes.map(r => ({ r, items: r.items.map(take) }));
    if (pool.size) throw new Error(pool.size + ' vehicle(s) of the rebuilt train are missing from the shunting state');
    if (!Array.isArray(S.caps) || S.caps.length !== used.length || !Array.isArray(S.capT) || S.capT.length !== used.length) throw new Error('shunting capacities do not match');
    vehicles = used.map(x => x.mesh); centers = S.centers.slice(); cplConsist = used.map(x => x.entry);
    vehicles.forEach((v, i) => { if (!v.parent) scene.add(v); v.userData.cplHb = S.hb.includes(i); v.userData.cplBpCut = S.bpCut.includes(i); });
    if (PAX && PAX.trainId) PAX.reshape({ coaches: (P && P.coaches) || [], vehicleCaps: S.caps, wagonCaps: S.capT });
    rk.forEach(({ r, items }) => {
      const R = { id: r.id, kind: 'detached', vehicles: items.map(x => x.mesh), cs: r.cs.slice(), off: r.off, dir: r.dir, cargoT: r.cargoT | 0, warned: !!r.warned,
        items: items.map((x, j) => ({ tok: r.items[j], entry: x.entry, cap: (r.caps || [])[j] | 0, capT: +(r.capT || [])[j] || 0, coach: null })),
        token: { label: 'detached rake', parked: true, cplRake: null }, st: null, no: 0, born: simTime };
      (r.coaches || []).forEach(c => { if (R.items[c.idx]) { const o = Object.assign({}, c); delete o.idx; R.items[c.idx].coach = o; } });
      R.token.cplRake = R;
      R.vehicles.forEach((m, j) => { if (!m.parent) scene.add(m); m.userData.cplHb = (r.hb || []).includes(j); m.userData.cplBpCut = false; if (m.userData.interior) m.userData.interior.visible = false; });
      cplPlaceRake(R); cplLocate(R);
      CPLS.rakes.push(R);
    });
    cplTokens();
    CPLS.mode = S.mode === 'manual' ? 'manual' : 'auto';
    CPLS.seq = S.seq | 0; CPLS.spSeq = S.spSeq | 0;
    if (S.jobs) { CPLS.jobs.active = S.jobs.active || null; CPLS.jobs.done = (S.jobs.done || []).slice(0, 200); CPLS.jobs.offeredAt = S.jobs.offeredAt != null ? S.jobs.offeredAt : -1; }
    if (S.run) Object.assign(CPLS.run, S.run);
    if (interiorCoachIdx >= vehicles.length) interiorCoachIdx = -1;
    const ii = vehicles.findIndex(v => v.userData.interior);
    if (ii >= 0) interiorCoachIdx = ii;
    CPLS.dirty = true; cplRecalc();
  }

  // ---- UI: desk button, panel, walk prompt, coupler marker, fade ---------------------------------------------------------
  function cplBuildDom() {
    if (!CPLS || $('cplBtn')) return;
    const mk = (tag, id, cls) => { const e = document.createElement(tag); e.id = id; if (cls) e.className = cls; document.body.appendChild(e); return e; };
    const b = mk('button', 'cplBtn', 'hidden'); b.type = 'button'; b.setAttribute('aria-label', 'Shunting: couple and uncouple');
    b.innerHTML = '<i>🔗</i><b>SHUNT</b><small></small>';
    b.addEventListener('click', () => { try { ensureAudio(); } catch (e) {} cplTogglePanel(); });
    const p = mk('div', 'cplPanel', 'glass hidden'); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Shunting panel');
    p.addEventListener('click', cplPanelClick);
    ['pointerdown', 'touchstart', 'wheel'].forEach(ev => p.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
    const w = mk('button', 'cplWalk', 'hidden'); w.type = 'button';
    w.addEventListener('click', (e) => { e.stopPropagation(); cplWalkAct(); });
    w.addEventListener('pointerdown', (e) => e.stopPropagation());
    mk('div', 'cplFade');
    window.addEventListener('keydown', (e) => {
      const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.code === 'Quote' && !e.repeat && running && !document.body.classList.contains('inMenu')) { e.preventDefault(); cplTogglePanel(); }
      else if (e.code === 'Escape' && CPLS.panel) { cplClosePanel(); }
    });
  }
  function cplTogglePanel(on) {
    if (!CPLS) return;
    const want = on === undefined ? !CPLS.panel : !!on;
    if (want && (!running || document.body.classList.contains('inMenu'))) return;
    CPLS.panel = want; CPLS.panelKey = '';
    const p = $('cplPanel'); if (!p) return;
    p.classList.toggle('hidden', !want);
    document.body.classList.toggle('cplOpen', want);
    if (want) { CPLS.pulseT = 0; cplRenderPanel(true); }
  }
  function cplClosePanel() { if (CPLS && CPLS.panel) cplTogglePanel(false); }
  function cplVehKind(i) {
    const e = cplConsist[i], t = vehicles[i] && vehicles[i].userData.cplTok || '';
    if (e && e[5]) return 'loco';
    if (t.indexOf('sp:') === 0) return t.indexOf('sp:wagon') === 0 ? 'wagon spare' : 'spare';
    return cplFreight() ? 'wagon' : 'coach';
  }
  function cplVehCode(i, k) {
    const e = cplConsist[i];
    if (e && e[5]) return 'LOCO';
    try { const c = PAX && PAX.trainId && PAX.coachForVehicle(i); if (c) return c.code; } catch (e2) {}
    const t = vehicles[i] && vehicles[i].userData.cplTok || '';
    if (t.indexOf('sp:') === 0) return t.indexOf('sp:wagon') === 0 ? 'W' : 'SP';
    if (cplFreight()) return 'W' + k;
    return i === vehicles.length - 1 || i === 1 ? 'SLR' : '#' + k;
  }
  function cplModel() {
    const spec = TRAINS[currentTrainId] || {};
    const v = Math.abs(speed) * 3.6;
    const where = playerYard ? `Track ${playerYard.no} · ${playerYard.st.en}` : (() => { const st = stationZoneAt(sPos, 300); return st ? `Approaches of ${st.en}` : `Running line · km ${(sPos / 1000).toFixed(1)}`; })();
    const m = { title: spec.name || '', mu: cplIsMU(), status: `${where} · ${v < 1 ? 'at a stand' : Math.round(v) + ' km/h'} · ${vehicles.length} vehicle${vehicles.length > 1 ? 's' : ''}` };
    if (m.mu) return m;
    const P = CPLG.physOrder(centers), G = CPLG.gaps(centers);
    let ck = 0;
    m.strip = P.map(i => { const kind = cplVehKind(i); if (kind !== 'loco') ck++; return { i, kind, code: cplVehCode(i, ck), hb: !!vehicles[i].userData.cplHb, title: (kind === 'loco' ? 'Locomotive' : kind) + (vehicles[i].userData.cplHb ? ' · hand brake ON' : '') }; });
    m.dirLbl = '◀ FRONT';
    if (CPLS.sel >= G.length) CPLS.sel = -1;
    m.sel = CPLS.sel; m.gaps = G;
    const unit = cplFreight() ? 'wagons' : 'vehicles';
    if (m.sel >= 0) { const g = G[m.sel], a = m.strip[m.sel].code, b = m.strip[m.sel + 1].code; m.selTxt = `Cut between ${a} and ${b}: ${g.n} ${g.n === 1 ? 'vehicle stays' : unit + ' stay'} here (${g.side === 'rear' ? 'rear' : 'front'} part), the loco keeps ${vehicles.length - g.n}.`; }
    else m.selTxt = vehicles.length > 1 ? 'Tap a gap (·) in the strip to choose where to cut.' : 'Light engine — drive onto a rake to couple, or use Run round.';
    const cb = cplCutBlock(), rr = cplRRPlan();
    m.can = { cut: !cb && m.sel >= 0, loco: !cb && CPLG.locoCut(centers) != null, rr: !rr.why, ease: !!cplEaseTarget() };
    m.why = { cut: cb, loco: cb, rr: rr.why };
    m.mode = CPLS.mode; m.bp = CPLS.bpOk; m.hbOn = CPLS.hbOn;
    m.rakes = CPLS.rakes.map(R => ({ R, d: Math.min(Math.abs(R.lo - sPos), Math.abs(R.hi - sPos)) })).filter(x => x.d < 2000).sort((a, b) => a.d - b.d).slice(0, 5).map(({ R, d }) => {
      const mid = (R.lo + R.hi) / 2, ahead = (mid - sPos) * trainDir > 0, same = Math.abs(R.off - playerSideOff) < 1.2;
      return { id: R.id, label: cplRakeLabel(R), hb: R.vehicles.some(x => x.userData.cplHb),
        where: `${Math.round(d)} m ${ahead ? 'ahead' : 'behind'}${R.st ? ` · track ${R.no} at ${R.st.en}` : ' · on the running line'}${same ? ' · your track' : ''}` };
    });
    const J = CPLS.jobs;
    m.jobs = { offer: J.offer, active: J.active ? Object.assign({}, J.active, { prog: cplJobProg(J.active) }) : null,
      hint: activeMission !== null ? 'Shunting jobs are offered in free drive and journeys.' : 'Stop at a station platform to see shunting jobs.' };
    m.stats = cplLife();
    return m;
  }
  function cplRenderPanel(force) {
    const p = $('cplPanel'); if (!p || !CPLS.panel) return;
    const m = cplModel();
    const key = JSON.stringify(m, (k, v) => (k === 'R' || k === 'gaps' ? undefined : v));
    if (!force && key === CPLS.panelKey) return;
    CPLS.panelKey = key;
    const strip = p.querySelector('.cpl-strip'), sl = strip ? strip.scrollLeft : 0, sc = p.scrollTop;
    const det = p.querySelector('.cpl-tips'), open = det && det.open;
    p.innerHTML = CPLG.renderPanel(m);
    const s2 = p.querySelector('.cpl-strip'); if (s2) s2.scrollLeft = sl;
    p.scrollTop = sc;
    if (open) { const d2 = p.querySelector('.cpl-tips'); if (d2) d2.open = true; }
  }
  function cplPanelClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const a = b.dataset.act;
    try { ensureAudio(); } catch (e2) {}
    if (a === 'close') cplClosePanel();
    else if (a === 'sel') { const g = +b.dataset.g; CPLS.sel = CPLS.sel === g ? -1 : g; try { playClack(0.12); } catch (e2) {} }
    else if (a === 'cut') cplUncouple(CPLS.sel);
    else if (a === 'loco') cplUncoupleLoco();
    else if (a === 'ease') { cplEase(); cplClosePanel(); }
    else if (a === 'rr') cplRunRound();
    else if (a === 'mode') cplSetMode(b.dataset.v);
    else if (a === 'bp') cplConnectBp();
    else if (a === 'hbrel') cplHbPlayer(false);
    else if (a === 'hb') cplHbRake(b.dataset.r);
    else if (a === 'jtake') cplTakeJob(b.dataset.j);
    else if (a === 'jcancel') { if (CPLS.jobs.active) { msg('🧰 Job cancelled', 1800); CPLS.jobs.done.push(CPLS.jobs.active.id); CPLS.jobs.active = null; } }
    CPLS.panelKey = '';
    if (CPLS.panel) cplRenderPanel(true);
  }
  // couplers near the walker: joints of the player train, the gap to a rake, rake ends (hand brake)
  function cplWorld(s, off, out) { getPointRight(clamp(s, 10, TRACK_LEN - 10), _cpP, _cpT, _cpR); return out.set(_cpP.x + _cpR.x * off, RIDE_Y + 0.95, _cpP.z + _cpR.z * off); }
  const _cpW = new THREE.Vector3();
  function cplWalkJoints(px, pz, reach) {
    const out = [];
    const P = CPLG.physOrder(centers);
    for (let g = 0; g < P.length - 1; g++) {
      const a = P[g], b = P[g + 1];
      const s = sPos + trainDir * (centers[a] - cplLen(a) / 2 - CPL_GAP / 2);
      cplWorld(s, cplOffAt(s), _cpW);
      const d = Math.hypot(_cpW.x - px, _cpW.z - pz);
      if (d < reach) out.push({ kind: 'cut', g, d, x: _cpW.x, y: _cpW.y, z: _cpW.z, lbl: `${cplVehCode(a, g)} | ${cplVehCode(b, g + 1)}` });
    }
    const ext = cplPlayerExt();
    [1, -1].forEach(sd => {
      const N = cplNearestOnTrack(sd, ext);
      if (!N || N.gap > 12) return;
      const s = sd > 0 ? ext.hi + N.gap / 2 + CPL_GAP / 2 : ext.lo - N.gap / 2 - CPL_GAP / 2;
      cplWorld(s, cplOffAt(s), _cpW);
      const d = Math.hypot(_cpW.x - px, _cpW.z - pz);
      if (d < reach) out.push({ kind: 'ease', R: N.R, gap: N.gap, d, x: _cpW.x, y: _cpW.y, z: _cpW.z, lbl: cplRakeLabel(N.R) });
    });
    for (const R of CPLS.rakes) {
      [R.lo, R.hi].forEach(s => {
        cplWorld(s, R.off, _cpW);
        const d = Math.hypot(_cpW.x - px, _cpW.z - pz);
        if (d < reach) out.push({ kind: 'hb', R, d, x: _cpW.x, y: _cpW.y, z: _cpW.z, lbl: cplRakeLabel(R) });
      });
    }
    return out.sort((a, b) => a.d - b.d);
  }
  let cplMarker = null;
  function cplEnsureMarker() {
    if (cplMarker) return cplMarker;
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 8, 28), new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.95, depthTest: false }));
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
    ring.renderOrder = dot.renderOrder = 999;
    g.add(ring); g.add(dot); g.visible = false; g.name = 'cplMarker';
    scene.add(g);
    cplMarker = g;
    return g;
  }
  function cplWalkAct() {
    const J = CPLS && CPLS.walkJ; if (!J) return;
    if (J.kind === 'cut') cplUncouple(J.g);
    else if (J.kind === 'ease') cplEase();
    else if (J.kind === 'hb') cplHbRake(J.R.id);
    CPLS.uiT = 0;
  }
  function cplFrame(rdt) {
    if (!CPLS) return;
    const fade = $('cplFade');
    if (fade) { const f = cplRR ? cplRR.fade : 0; if (fade._f !== f) { fade._f = f; fade.style.opacity = String(f); fade.style.visibility = f > 0.001 ? 'visible' : 'hidden'; } }
    if (cplMarker && cplMarker.visible) { cplMarker.rotation.y += rdt * 1.6; const k = 1 + Math.sin(simTime * 5) * 0.12; cplMarker.scale.set(k, k, k); }
    CPLS.uiT -= rdt;
    if (CPLS.uiT > 0) return;
    CPLS.uiT = 0.16;
    if (CPLS.pulseT > 0) CPLS.pulseT -= 0.16;
    const B = document.body, inMenu = B.classList.contains('inMenu');
    const FC = window.BR3D_FREECAM, walk = !!(FC && FC.active && FC.mode === 'walk' && camMode === 11);
    const fcMove = B.classList.contains('fcMove');
    // desk button
    const btn = $('cplBtn');
    if (btn) {
      let show = running && !inMenu && !fcMove && !cplIsMU() && !(autoPilot && autoPilot.on) && !B.classList.contains('cineMode');
      let state = 'stand', lbl = 'SHUNT', sub = '';
      const N = CPLS.near, v = Math.abs(speed), kmh = v * 3.6;
      if (show) {
        if (cplRR) { state = 'rr'; lbl = 'RUN-ROUND'; sub = '…'; }
        else if (N && N.gap < 160 && v >= CPLG.CFG.standMs) {
          state = kmh <= CPLG.CFG.smoothKmh + 0.4 ? 'ok' : kmh <= CPLG.CFG.firmKmh ? 'warn' : 'bad';
          lbl = N.gap < 1 ? 'CONTACT' : Math.max(0, Math.round(N.gap)) + ' m'; sub = `≤ 5 km/h · now ${Math.round(kmh)}`;
        } else if (v < CPLG.CFG.standMs) {
          const E = cplEaseTarget();
          if (E) { state = 'ok'; lbl = 'COUPLE'; sub = Math.round(E.gap * 10) / 10 + ' m'; }
          else sub = CPLS.jobs.active ? 'job' : (CPLS.jobs.offer.length ? 'job!' : (N && N.gap < 60 ? 'rake ' + Math.round(N.gap) + ' m' : ''));
        } else if (CPLS.panel) { state = 'move'; sub = Math.round(kmh) + ' km/h'; }
        else show = false;
      }
      btn.classList.toggle('hidden', !show);
      const cls = 'cpl-' + state + (CPLS.pulseT > 0 ? ' pulse' : '');
      if (btn._c !== cls) { btn._c = cls; btn.className = (show ? '' : 'hidden ') + cls; }
      else if (!show) btn.className = 'hidden ' + cls;
      const html = `<i>🔗</i><b>${lbl}</b><small>${sub}</small>`;
      if (btn._h !== html) { btn._h = html; btn.innerHTML = html; }
    }
    if (CPLS.panel) { if (!running || inMenu) cplClosePanel(); else cplRenderPanel(false); }
    // walk prompt + coupler marker
    const w = $('cplWalk');
    let J = null, near = null;
    if (walk && running && !inMenu && !cplIsMU()) {
      const cp = camera.position;
      const list = cplWalkJoints(cp.x, cp.z, 30);
      near = list[0] || null;
      J = list.find(x => x.d <= CPLG.CFG.walkReach) || null;
    }
    CPLS.walkJ = J;
    const mk = (near || J) ? cplEnsureMarker() : cplMarker;
    if (mk) { const t = J || near; mk.visible = !!t; if (t) mk.position.set(t.x, t.y, t.z); }
    if (w) {
      let html = '', dis = false;
      if (J) {
        const stand = Math.abs(speed) < CPLG.CFG.standMs;
        if (J.kind === 'cut') { const why = cplCutBlock(); dis = !!why; html = `<i>🔗</i><b>Uncouple here</b><small>${why ? CPLG.esc(why) : CPLG.esc(J.lbl)}</small>`; }
        else if (J.kind === 'ease') { dis = !stand; html = `<i>🔗</i><b>Couple to rake</b><small>${stand ? (J.gap > CPLG.CFG.easeUpM ? 'move the train within ' + CPLG.CFG.easeUpM + ' m first' : 'gap ' + (Math.round(J.gap * 10) / 10) + ' m — eases up') : 'train moving'}</small>`; if (J.gap > CPLG.CFG.easeUpM) dis = true; }
        else { const on = J.R.vehicles.some(x => x.userData.cplHb); html = `<i>✋</i><b>Hand brake ${on ? 'OFF' : 'ON'}</b><small>${CPLG.esc(J.lbl)}</small>`; }
      } else if (walk && near && near.d < 30) html = `<i>🔗</i><b>Coupler ${Math.round(near.d)} m</b><small>walk to the yellow ring</small>`, dis = true;
      w.classList.toggle('hidden', !html);
      w.disabled = dis; w.classList.toggle('far', !J);
      if (w._h !== html) { w._h = html; w.innerHTML = html; }
    }
  }
  cplBuildDom();

  // journey checkpoint hook (core/JourneyCheckpointManager.js registers BR3D_JOURNEY.onEvent)
  function jHook(kind, info) { try { const J = window.BR3D_JOURNEY; if (J && typeof J.onEvent === 'function') J.onEvent(kind, info || null); } catch (e) { console.warn('[journey] hook failed', e); } }
  function paxVehicles(trainId) {
    const spec = TRAINS[trainId]; if (!spec) return [];
    const plan = stockPlanFor(trainId, spec);
    return spec.consist.map((c, i) => {
      const p = plan && plan[i], d = p && PAX_STOCK.get(p.id);
      if (d) return { stockId: d.id, kind: d.kind, role: d.role, code: d.code, seats: d.seats, loadT: d.loadT, roof: d.roof, traction: d.traction };
      return { stockId: null, kind: c[3] ? 'loco' : (spec.freight ? 'wagon' : 'coach') };   // no stock data: fallback seats
    });
  }
  function paxSetupRun() {
    if (!PAX) return;
    try {
      const spec = TRAINS[currentTrainId];
      const D = window.BR3D_U3_DATA.passengerDemand.missions || {};
      const mM = activeMission !== null ? MISSIONS[activeMission] : null;
      paxSeed = PAX_SEED_Q != null ? PAX_SEED_Q : ((Math.random() * 4294967296) >>> 0);
      PAX.setup({ trainId: currentTrainId, freight: !!spec.freight, seed: paxSeed, runId: 'j' + paxSeed.toString(36), vehicles: paxVehicles(currentTrainId),
        startMul: U7_START ? 0 : (mM && mM.type === 'pass' ? (D.pass && D.pass.startOccupancyMul) : 1),   // UPDATE-06: Full Duty rakes come out of the yard empty
        cargoStartMul: mM && mM.type === 'cargo' ? (D.cargo && D.cargo.startLoadMul) : 1 });
      if (PAXV) PAXV.wire(PAX);
      paxSyncInterior();
    } catch (e) { console.warn('[pax] setup failed', e); }
    cabSetupRun();
    jNewJourney();
  }
  function paxOccFor(vi) { try { if (!PAX || !PAX.trainId) return undefined; const c = PAX.coachForVehicle(vi); return c && c.cap ? c.n / c.cap : 0; } catch (e) { return undefined; } }
  function paxSyncInterior() {
    try {
      if (!PAX || !PAXV || interiorCoachIdx < 0) return;
      const v = vehicles[interiorCoachIdx], g = v && v.userData.interior;
      if (g) PAXV.syncInterior(g, PAX.coachForVehicle(interiorCoachIdx));
    } catch (e) { /* interior not built */ }
  }
  function paxMissionProgress(m) { if (!PAX) return 0; return m.type === 'cargo' ? PAX.totals.loaded : PAX.totals.boarded; }
  function paxStationInfo(st) { return { id: String(st.id != null ? st.id : st.idx), term: !!st.term, cat: st.cat, p1: st.p1, bio: st.bio, en: st.en }; }
  function paxArrive(st) {
    const mM = activeMission !== null ? MISSIONS[activeMission] : null;
    const endIdx = trainDir > 0 ? stations.length - 1 : 0;
    const destIdx = (typeof freeDestIdx === 'number' && Math.sign(freeDestIdx - paxStartIdx) === trainDir) ? freeDestIdx : endIdx;
    const origin = PAX.visitSeq === 0 && st.idx === paxStartIdx;
    const terminus = !origin && (st.idx === destIdx || st.idx === endIdx);
    const ok = PAX.arrive({ visitId: PAX.nextVisitId(st.id != null ? st.id : st.idx), stIdx: st.idx, station: paxStationInfo(st),
      hour: (gameClock / 60) % 24, nowMin: gameClock, festival: !!IR_THEMES[save.theme].fest, origin, terminus,
      mission: mM && (mM.type === 'pass' || mM.type === 'cargo') ? { type: mM.type, tgt: mM.tgt } : null });
    if (ok) { doorsOpen = true; updateCabDeskUI(); jHook('arrival', { st: st.idx }); }
    return ok;
  }
  function paxPay(s, st) {
    if (!s || s.paid) return;
    s.paid = true;
    score += s.pts || 0;
    const jFirst = jOnce('pay.' + (s.visitId || 'x'), 0, s.xp | 0);   // I17: career XP / stats once per visit, also across a resume
    if (s.freight) {
      if (s.complete) {
        msg(`📦 ${st.en}: unloaded ${s.unloaded} t, loaded ${s.loaded} t — ${s.tonnage} / ${s.cap} t aboard. Depart when ready.`);
        announce(`Freight loading complete at ${st.en}, ${st.stCode === 'JH' ? 'Jharkhand' : 'Bihar'}.`);
      } else msg(`📦 Left ${st.en} early — ${s.left} t not loaded`, 3200);
    } else {
      if (jFirst) save.stats.boarding = (save.stats.boarding || 0) + (s.boarded || 0);   // real boardings (v4.5 counted platform walk animations)
      if (s.complete) msg(`🚉 ${st.en}: ${s.boarded} boarded, ${s.alighted} alighted — ${s.count} / ${s.cap} aboard${s.leftOnPlatform ? ` · ${s.leftOnPlatform} could not fit` : ''}`);
      else msg(`🚪 Left ${st.en} before the exchange finished — ${s.leftBehind} left behind${s.overcarried ? `, ${s.overcarried} carried past their stop` : ''}`, 3600);
    }
    if (s.xp > 0 && jFirst) { save.xp = (save.xp || 0) + s.xp; }
  }
  function paxUpdate(dt, stopped, st) {
    const ev = PAX.update(dt, stopped);
    for (const e of ev) {
      if (e.type === 'complete') { paxPay(e.summary, st); departWindow = 14.0; jHook('boarded', { st: st.idx }); }
    }
    if (ev.length || (PAX.busy && stopped)) paxSyncInterior();
  }
  let gameClock = 360;
  let delayMin = 0;
  let delayTimer = rand(45, 90);
  let schedIdx = 1;

  // Realistic Indian Railways Cab Desk State
  let throttleNotch = 0;
  let brakeNotch = 0;
  let reverserDir = 1;
  let pantoRaised = true;
  let sanderOn = false;
  let wiperOn = false;
  let emgBrake = false;
  let brakePipeBar = 5.0;
  let doorsOpen = false;
  let energyKwh = 0;
  let vcdTimer = 38;
  let vcdAlert = false;
  // UPDATE-01 (I06): fictional vigilance check, scaled by difficulty.
  // gap = seconds of driving between checks, win = seconds to respond,
  // activity = ordinary driving inputs count as attentiveness.
  const VCD_CFG = {
    casual: null,
    standard: { gap: [100, 160], win: 15, minKmh: 40, activity: true },
    advanced: { gap: [50, 80], win: 10, minKmh: 25, activity: false }
  };
  let vcdWin = 0, vcdGrace = 0, _vcdBeepT = 0, _vcdLastTxt = '';
  function vcdCfg() { return VCD_CFG[gameDiff()] || null; }
  function vcdGap() { const c = vcdCfg(); return c ? c.gap[0] + Math.random() * (c.gap[1] - c.gap[0]) : 1e9; }
  function vcdHide() { vcdAlert = false; vcdWin = 0; const p = $('vcdPill'); if (p) p.classList.add('hidden'); }
  function vcdReset(grace) { vcdTimer = vcdGap(); vcdHide(); if (grace) vcdGrace = grace; }
  function vcdAck(src) {
    if (!vcdAlert) { if (src === 'button') msg('✅ Vigilance check: nothing to acknowledge right now.', 1600); return; }
    const c = vcdCfg(), left = vcdWin;
    vcdReset(0);
    msg(`✅ Vigilance acknowledged with ${Math.max(0, left).toFixed(0)} s to spare${c ? '' : ''}.`, 1800);
  }
  function vcdActivity() {
    const c = vcdCfg();
    if (!c || !c.activity) return;
    if (vcdAlert) vcdAck('activity'); else vcdTimer = Math.max(vcdTimer, vcdGap() * 0.5);
  }
  function vcdBeep(hi) {
    if (!save.sfx || !audioCtx || !masterGain) return;
    const now = audioCtx.currentTime, osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = 'square'; osc.frequency.value = hi ? 1180 : 880;
    g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(0.11, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g); g.connect(masterGain); osc.start(now); osc.stop(now + 0.18);
  }
  // Emergency-brake reasons + recovery (every AUTOMATIC emergency stop explains itself)
  const EMG_REASONS = {
    vcd: { t: 'Vigilance check missed', fix: 'Wait for the train to stop, then tap “Release brake”. Next time, tap the flashing VCD button (or press Z) before the countdown ends.' },
    spad: { t: 'Signal passed at danger', fix: 'Wait for the train to stop. The brake releases once the track ahead is clear — then drive on slowly.' },
    kavach: { t: 'Train ahead on the same track', fix: 'Wait for the train to stop, then tap “Release brake” and keep a safe distance behind the train ahead.' }
  };
  let emgInfo = null;
  function triggerEmg(code, why) {
    try { if (PAX && running && !PAX.freight) PAX.adjust(window.BR3D_U3_DATA.passengerDemand.satisfaction.emergencyBrake, 'emergency brake'); } catch (e) {}
    emgBrake = true; throttleNotch = 0; assistPct = 0;
    try { disengageCruise('emergency brake'); } catch (e) {}
    const r = EMG_REASONS[code] || { t: 'Emergency brake', fix: 'Wait for the train to stop, then tap “Release brake”.' };
    emgInfo = { code, t: r.t, why: why || '', fix: r.fix, at: simTime, latched: true };
    emgPanelPaint(true);
  }
  function clearEmgByDriver(silent) {
    if (emgInfo && emgInfo.latched) {
      if (!silent) msg('🚨 Automatic emergency stop in progress — wait for the train to stop, then tap “Release brake”.', 2600);
      return false;
    }
    emgBrake = false;
    return true;
  }
  function emgRecover() {
    if (!emgInfo) { emgBrake = false; return; }
    if (Math.abs(speed) > 0.3) { msg('⏳ Still stopping — the brake can be released once the train is at a stand.', 2200); return; }
    if (kavachLock) { msg('🛡 Waiting for the track ahead to clear — Kavach will release automatically.', 2600); return; }
    emgInfo = null; emgBrake = false; brakeNotch = 5; assistPct = 0; throttleNotch = 0;
    if (vcdCfg()) vcdReset(8);
    emgPanelPaint(false);
    updateCabDeskUI();
    msg('✅ Emergency brake released — the service brake is holding the train. Open the throttle to continue.', 3600);
  }
  let _emgPaintKey = '';
  function emgPanelPaint(force) {
    const el = $('emgPanel');
    if (!el) return;
    if (emgInfo && !emgBrake) emgInfo = null;          // released by Kavach / autopilot / reset
    const show = !!(emgInfo && emgBrake);
    const stopped = Math.abs(speed) <= 0.3;
    const key = show ? `${emgInfo.code}|${stopped}|${!!kavachLock}|${stopped ? 0 : Math.round(Math.abs(speed) * 3.6 / 5)}` : 'off';
    if (!force && key === _emgPaintKey) return;
    _emgPaintKey = key;
    el.classList.toggle('hidden', !show);
    if (!show) return;
    $('emgTitle').textContent = `🚨 Emergency brake — ${emgInfo.t}`;
    $('emgWhy').textContent = emgInfo.why;
    $('emgFix').textContent = emgInfo.fix;
    const b = $('btnEmgRecover');
    const wait = !stopped ? `⏳ Stopping… ${Math.round(Math.abs(speed) * 3.6)} km/h` : (kavachLock ? '🛡 Waiting for clear track' : '✅ Release brake');
    b.textContent = wait;
    b.disabled = !stopped || !!kavachLock;
  }

  let lastJointIdx = 0;
  let chaiCooldown = 0;
  let flasherOn = false;
  let wheelSlip = false;
  let comfortScore = 100;
  let prevSpeed = 0;
  let wlBonusAwarded = -1;
  let freeOriginIdx = 0;
  let freeDestIdx = stations.length - 1;
  let stopTimer = 0;
  let boardedHere = false;
  let lastStVisited = -1;
  let departWindow = 0;
  let endTriggered = false;
  let regionalDone = false; // one-time regional journey completion reward
  let passedWarnSt = -1;

  // Mission Tracking State
  let activeMission = null;
  let mElapsed = 0;
  let mHorns = 0;
  let mCoast = 0;
  let mMiss = 0;
  let mDist = 0;
  // Campaign level runtime (zones, whistle boards, stop chains, special rules)
  let lvlZones = [];
  let lvlBoards = [];
  let lvlChain = null;
  let lvlRules = {};
  let stallT = 0;
  let lastHornS = -99999, lastHornT = -99;
  function lvlS(ref) { return stations[stIdxOf(ref[0], 0)].s + (ref[1] || 0); }
  function resetLevelRuntime() {
    lvlZones = []; lvlBoards = []; lvlChain = null; lvlRules = {};
    stallT = 0; lastHornS = -99999; lastHornT = -99;
  }

  // Camera State (8 modes)
  let camMode = 0;
  const CAM_NAMES = ['Chase', 'Cab', 'Front', 'Trackside', 'Top', 'Orbit', 'Drone', 'Window', 'Interior', 'Wheel', 'Platform', 'Free'];
  const camPos = new THREE.Vector3(60, 20, 60);
  const camLook = new THREE.Vector3(0, 2, 0);
  const tracksideAnchor = new THREE.Vector3();
  let tracksideSet = false;
  let orbitAngle = 0.7;

  // Input Flags
  const keys = { thr: false, brk: false };
  let keyStepTimer = 0;

  // Toast Helper
  let toastTimeout = null;
  function msg(text, ms = 3200) {
    const el = $('toast');
    if (!el) return;
    if (_liteOn && typeof text === 'string') text = text.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '');
    el.textContent = text;
    el.classList.add('show');
    if (toastTimeout) clearTimeout(toastTimeout);
    if (ms !== Infinity) {
      toastTimeout = setTimeout(() => el.classList.remove('show'), ms);
    }
  }

  // ---- virtual economy ----
  function award(coins, xp, why) {
    save.coins = (save.coins || 0) + coins;
    save.xp = (save.xp || 0) + (xp || 0);
    if (why) msg(`🪙 +${coins} · ${why}`, 2600);
    persist();
  }

  // ---- achievements (30) ----
  const ACHIEVEMENTS = [
    { id: 'first', name: 'First Successful Journey', desc: 'Complete any journey' },
    { id: 'morning', name: 'Morning Express', desc: 'Drive a Golden Sunrise service' },
    { id: 'night', name: 'Night Traveller', desc: 'Complete a run under the moon' },
    { id: 'monsoon', name: 'Monsoon Explorer', desc: 'Drive in Extreme Monsoon' },
    { id: 'storm', name: 'Storm Chaser', desc: 'Drive through a Thunderstorm' },
    { id: 'forest', name: 'Forest Explorer', desc: 'Pass through Saranda Forest' },
    { id: 'bihar', name: 'Bihar Railway Explorer', desc: 'Stop at 10 Bihar stations' },
    { id: 'jharkhand', name: 'Jharkhand Railway Explorer', desc: 'Stop at 8 Jharkhand stations' },
    { id: 'paexpert', name: 'Passenger Service Expert', desc: 'Board 500 passengers total' },
    { id: 'freight', name: 'Freight Specialist', desc: 'Haul 2000 tonnes total' },
    { id: 'perfect', name: 'Perfect Station Stop', desc: 'Stop within 5 m of a board' },
    { id: 'golden', name: 'Golden Timetable', desc: 'Arrive on time 5 times' },
    { id: 'ten', name: 'Ten Journeys Completed', desc: 'Finish 10 journeys' },
    { id: 'fifty', name: 'Fifty Journeys Completed', desc: 'Finish 50 journeys' },
    { id: 'collector', name: 'Heritage Train Collector', desc: 'Drive 5 different locomotives' },
    { id: 'festival', name: 'Festival Special', desc: 'Run the Diwali Special theme' },
    { id: 'explorer', name: 'Regional Explorer', desc: 'Complete 5 different regional journeys' },
    { id: 'legend', name: 'Railway Legend', desc: 'Reach the top driver rank' },
    { id: 'plat1', name: 'Platform Veteran', desc: 'Make 25 station stops' },
    { id: 'km100', name: 'Centurion', desc: 'Drive 100 km total' },
    { id: 'km500', name: 'Road Gods', desc: 'Drive 500 km total' },
    { id: 'coin1k', name: 'First Thousand', desc: 'Earn 1000 coins' },
    { id: 'mode5', name: 'Mode Hopper', desc: 'Try 5 different game modes' },
    { id: 'challenge', name: 'Challenge Accepted', desc: 'Complete a Perfect Stops challenge' },
    { id: 'cine', name: 'Film Director', desc: 'Record a Cinematic Tour' },
    { id: 'passenger', name: 'Seat by the Window', desc: 'Ride the Passenger Tour' },
    { id: 'endless', name: 'Endless Spirit', desc: 'Complete 3 endless journey legs' },
    { id: 'timetable', name: 'Right on Time', desc: 'Complete a Timetable Run' },
    { id: 'custom', name: 'Scenario Builder', desc: 'Launch a Custom Scenario' },
    { id: 'photo', name: 'Railfan Photographer', desc: 'Capture a photo-mode screenshot' }
  ];
  function unlockAch(id) {
    if (save.ach[id]) return;
    const a = ACHIEVEMENTS.find(x => x.id === id);
    if (!a) return;
    save.ach[id] = true;
    award(50, 10, `🏆 ${a.name}`);
    persist();
  }
  function evaluateAch() {
    const st = save.stats;
    if (st.journeys >= 1) unlockAch('first');
    if (st.journeys >= 10) unlockAch('ten');
    if (st.journeys >= 50) unlockAch('fifty');
    if (st.nightRuns >= 1) unlockAch('night');
    if (st.rainRuns >= 1) unlockAch('monsoon');
    if (st.perfect >= 1) unlockAch('perfect');
    if (st.perfect >= 1 && st.onTime >= 5) unlockAch('golden');
    if (st.stops >= 25) unlockAch('plat1');
    if (st.distKm >= 100) unlockAch('km100');
    if (st.distKm >= 500) unlockAch('km500');
    if (st.boarding >= 500) unlockAch('paexpert');
    if (st.tonnes >= 2000) unlockAch('freight');
    if ((save.coins || 0) >= 1000) unlockAch('coin1k');
    if (st.biharStops >= 10) unlockAch('bihar');
    if (st.jhStops >= 8) unlockAch('jharkhand');
    if (st.trainsDriven >= 5) unlockAch('collector');
    if (st.modesTried >= 5) unlockAch('mode5');
    if (st.endlessLegs >= 3) unlockAch('endless');
    const done = Object.values(save.stars).filter(v => v > 0).length;
    if (done >= 49) unlockAch('legend');
  }
  function themeUsed(th) {
    if (!th) return;
    if (th.name === 'Golden Sunrise') unlockAch('morning');
    if (th.name === 'Extreme Monsoon') unlockAch('monsoon');
    if (th.name === 'Thunderstorm') unlockAch('storm');
    if (th.name === 'Diwali Special') unlockAch('festival');
    evaluateAch();
  }

  function applyTheme(idx) {
    save.theme = wrap(idx, IR_THEMES.length);
    const th = IR_THEMES[save.theme];
    // clock anchors to the theme's suggested time (custom scenarios may pin their own)
    gameClock = save.startClock != null ? save.startClock : th.clock;
    if (gameClock >= 1440) gameClock -= 1440;
    if (th.rain || th.storm) save.stats.rainRuns++;
    if (th.moon || th.clock >= 1230 || th.clock < 300) save.stats.nightRuns++;
    themeUsed(th);
    weatherW.phase = 'clear'; weatherW.from = WEATHER_PHASES.clear; weatherW.to = WEATHER_PHASES.clear;
    weatherW.t = 1; weatherW.next = rand(120, 220);
    persist();
    updateCabDeskUI();
    if ($('btnSetTheme')) $('btnSetTheme').textContent = `${th.ico} ${th.name}`;
  }

  // Graphics quality switch (pixel ratio, shadows, vegetation density)
  // ---- dynamic render resolution (PART G) ----
  // Internal rendering scale is independent of the UI; adaptive management
  // adjusts _resScale inside [preset.resMin, 1] with cooldowns (see updateAdaptive).
  let _resScale = 1;
  function applyRenderScale() {
    const q = GFX_PRESETS[save.gfx];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pr) * _resScale);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }
  function applyGraphics(idx) {
    save.gfx = wrap(idx, GFX_PRESETS.length);
    const q = GFX_PRESETS[save.gfx];
    _resScale = Math.min(_resScale, 1);
    applyRenderScale();
    if (renderer.shadowMap.enabled !== q.shadows) {
      renderer.shadowMap.enabled = q.shadows;
      scene.traverse(o => {
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.needsUpdate = true; });
      });
    }
    if (sunLight.shadow.mapSize.x !== q.smap) {
      sunLight.shadow.mapSize.set(q.smap, q.smap);
      if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
    }
    const sc = sunLight.shadow.camera;
    sc.left = -q.shadowBox; sc.right = q.shadowBox; sc.top = q.shadowBox; sc.bottom = -q.shadowBox;
    sc.updateProjectionMatrix();
    // shadow refresh throttling for low-end presets (shadows follow a moving sun+train;
    // 30 Hz refresh is visually equivalent and halves the render cost)
    if (q.shadows && q.shadowThrottle) {
      renderer.shadowMap.autoUpdate = false;
    } else {
      renderer.shadowMap.autoUpdate = true;
      renderer.shadowMap.needsUpdate = true;
    }
    applyVegetationQuality();
    if ($('btnSetGfx')) $('btnSetGfx').textContent = `${q.ico} ${q.name}`;
    persist();
  }

  function updateCabDeskUI() {
    $('revVal').textContent = reverserDir > 0 ? 'FWD' : (reverserDir < 0 ? 'REV' : 'NEU');
    $('notchVal').textContent = throttleNotch === 0 ? 'N' : `N${Math.max(1, Math.round(throttleNotch))}`;
    $('brkVal').textContent = emgBrake ? 'EMG' : (brakeNotch === 0 ? 'REL' : `B${Math.max(1, Math.round(brakeNotch))}`);
    $('btnEmg').classList.toggle('active', emgBrake);
    if ($('btnEmgQuick')) $('btnEmgQuick').classList.toggle('active', emgBrake);
    syncLevers();
    $('tagPanto').classList.toggle('on', pantoRaised);
    $('tagPanto').classList.toggle('warn', !pantoRaised);
    $('tagOhe').classList.toggle('on', pantoRaised);
    $('tagOhe').classList.toggle('warn', !pantoRaised);
    $('tagTrack').textContent = playerYard ? `TRACK ${playerYard.no}` : 'MAIN';
    $('tagTrack').className = 'ir-tag ' + (playerInLoop() ? 'warn' : 'on');
    $('tagDoors').classList.toggle('warn', doorsOpen);
    $('tagDoors').textContent = doorsOpen ? 'OPEN' : 'DOORS';
    $('tagSand').classList.toggle('on', sanderOn);
    $('tagWiper').classList.toggle('on', wiperOn);
    $('wiperBlade').style.display = wiperOn && camMode === 1 ? 'block' : 'none';
  }

  // ---- STAGE 2 ROUTE SETTING: pick a numbered track for the next station ----
  let routeNext = null; // { jn, no }  the player's chosen track for the next station
  let loopReturnSt = -1;
  let routePanelOn = false, routePanelT = 0;
  function playerMain() { return mainOf(playerSideOff) ?? dirMain(trainDir); }
  // the approach signal / points the train is heading for (until it is over the points)
  function nextJunctionAhead() {
    let best = null, bestRel = Infinity;
    const m = playerMain();
    for (const jn of JUNCTIONS) {
      if (jn.dir !== trainDir) continue;
      if (playerYard && playerYard.st === jn.st) continue;
      const rel = (yardAnchor(jn.st, m, jn.e) - cplHeadS()) * trainDir;
      if (rel > -2 && rel < bestRel) { bestRel = rel; best = jn; }
    }
    return best;
  }
  function wantedTrack(jn) {
    if (routeNext && routeNext.jn === jn) return routeNext.no;
    return trackNoAt(jn.st, playerMain()) || jn.st.yard.upNo;
  }
  function isDivergingNo(jn, no) { return Math.abs(jn.st.yard.offs[no - 1] - playerMain()) > 0.5; }
  function trackState(jn, no) {
    const o = jn.st.yard.occ[no];
    if (o && o.cplRake && routeNext && routeNext.jn === jn && routeNext.no === no) return { free: true, by: o, callOn: true };   // UPDATE-05 calling-on
    if (o && o !== PLAYER_TOKEN) return { free: false, by: o };
    return { free: true, by: null };
  }
  function releasePlayerGrant() {
    if (!playerGrant) return;
    const Y = playerGrant.jn.st.yard;
    if (Y.occ[playerGrant.no] === PLAYER_TOKEN && !(playerYard && playerYard.st === playerGrant.jn.st && playerYard.no === playerGrant.no)) Y.occ[playerGrant.no] = null;
    playerGrant = null;
  }
  function releasePlayerEverywhere() {
    stations.forEach(st => { if (st.yard) st.yard.occ.forEach((o, i) => { if (o === PLAYER_TOKEN) st.yard.occ[i] = null; }); });
    playerGrant = null; playerYard = null; kavachLock = null;
  }
  // put the player's train on a free numbered track at station st
  function seatPlayerAt(st) {
    releasePlayerEverywhere();
    const Y = st.yard;
    let no = trackNoAt(st, dirMain(trainDir));
    if (Y.occ[no]) {
      const alt = Y.offs.map((o, i) => i + 1).filter(n => !Y.occ[n]).sort((a, b) => Math.abs(Y.offs[a - 1] - dirMain(trainDir)) - Math.abs(Y.offs[b - 1] - dirMain(trainDir)));
      if (alt.length) no = alt[0];
    }
    if (!Y.occ[no]) Y.occ[no] = PLAYER_TOKEN;
    playerYard = { st, no };
    playerSideOff = Y.offs[no - 1];
    targetSideOff = playerSideOff;
    laneTrans = null;
  }
  function requestRoute(no) {
    const jn = nextJunctionAhead();
    if (!jn) { msg('🚫 No station ahead to route into.'); return false; }
    const Y = jn.st.yard;
    no = clamp(no | 0, 1, Y.n);
    routeNext = { jn, no };   // UPDATE-05: an explicit request may call on into a rake's track
    const stt = trackState(jn, no);
    if (!stt.free) {
      msg(`🔒 Track ${no} at ${jn.st.en} is occupied by ${occLabel(stt.by)} — pick another track or wait at the signal.`, 3600);
      playClack(0.25);
    }
    routeNext = { jn, no };
    playClack(0.3);
    setTimeout(() => playClack(0.22), 130);
    if (stt.free) {
      const div = isDivergingNo(jn, no);
      msg(`🎛 Track ${no} selected for ${jn.st.en}${div ? ` · points ≤ ${POINTS_KMH} km/h` : ' · straight through'}`, 3200);
      announce(`Track ${no} set for ${jn.st.en}.`);
      if (stt.callOn) msg(`🟡 Calling-on: track ${no} at ${jn.st.en} holds a ${occLabel(stt.by)} — enter at caution and couple at ≤ 5 km/h`, 4600);
    }
    updateCabDeskUI();
    if (routePanelOn) renderRoutePanel();
    return stt.free;
  }
  function cycleRouteRequest() {
    const jn = nextJunctionAhead();
    if (!jn) { msg('🚫 No station ahead to route into.'); return; }
    const Y = jn.st.yard, cur = wantedTrack(jn);
    for (let k = 1; k <= Y.n; k++) {
      const no = ((cur - 1 + k) % Y.n) + 1;
      if (trackState(jn, no).free) { requestRoute(no); return; }
    }
    requestRoute(cur);
  }
  function toggleRoutePanel(force) {
    routePanelOn = force !== undefined ? force : !routePanelOn;
    $('routePanel').classList.toggle('hidden', !routePanelOn);
    if (routePanelOn) renderRoutePanel();
  }
  function renderRoutePanel() {
    const jn = nextJunctionAhead();
    const rpT = $('rpTitle'), rpRows = $('rpRows'), rpHint = $('rpHint');
    if (!jn) {
      rpT.textContent = '🛤️ CHOOSE TRACK';
      rpRows.innerHTML = '<div class="rp-row dim">No station ahead.</div>';
      rpHint.textContent = '';
      return;
    }
    const Y = jn.st.yard, want = wantedTrack(jn), straight = trackNoAt(jn.st, playerMain());
    rpT.innerHTML = `🛤️ ${jn.st.en.toUpperCase()} <small>${Y.n} tracks</small>`;
    let html = '<div class="rp-grid">';
    for (let no = 1; no <= Y.n; no++) {
      const stt = trackState(jn, no);
      const cls = ['rp-num'];
      if (!stt.free) cls.push('occ');
      if (no === want) cls.push('sel');
      if (no === straight) cls.push('thru');
      const sub = !stt.free ? (stt.by.parked ? 'stabled' : 'busy') : (no === straight ? 'straight' : 'loop');
      html += `<button class="${cls.join(' ')}" data-no="${no}" title="${stt.free ? 'Free' : 'Occupied by ' + occLabel(stt.by)}"><b>${no}</b><small>${sub}</small></button>`;
    }
    html += '</div>';
    rpRows.innerHTML = html;
    const rel = Math.max(0, Math.round((jn.sigS - sPos) * trainDir));
    const g = playerGrant && playerGrant.jn === jn && playerGrant.no === want;
    const st2 = trackState(jn, want);
    rpHint.innerHTML = (g ? `✅ Track ${want} locked` : (!st2.free ? `🔴 Track ${want} occupied — wait or pick another` : `⏳ Track ${want} — signal clears when the points are free`)) +
      ` · signal ${rel < 1000 ? rel + ' m' : (rel / 1000).toFixed(1) + ' km'}` + (isDivergingNo(jn, want) ? ` · points ≤ ${POINTS_KMH} km/h` : '');
    rpRows.querySelectorAll('.rp-num[data-no]').forEach(b => {
      b.addEventListener('click', () => { requestRoute(parseInt(b.dataset.no, 10)); renderRoutePanel(); });
    });
  }
  function playerAspect(jn) {
    if (!(playerGrant && playerGrant.jn === jn)) return 'r';
    return isDivergingNo(jn, playerGrant.no) || cplRakeOnTrack(jn.st, playerGrant.no) ? 'y' : 'g';
  }
  // which turnouts must lie reverse for a path from main m (end e) to offset o
  function throwFor(st, m, e, o, set) {
    const lad = st.yard.ladders && st.yard.ladders[m + '|' + e];
    if (!lad || Math.abs(o - m) < 0.5) return;
    const sg = Math.sign(o - m);
    if (lad.start[sg]) set.add(lad.start[sg]);
    if (lad.branch[o]) set.add(lad.branch[o]);
  }
  const _thrown = new Set();
  // Per-frame interlocking: route locking, blade animation, signal aspects
  function updateInterlockings(dt) {
    collectMovers();
    const jnP = nextJunctionAhead();
    // 1) lock / release the player's route at the approach signal
    if (jnP) {
      const want = wantedTrack(jnP);
      if (playerGrant && (playerGrant.jn !== jnP || playerGrant.no !== want)) releasePlayerGrant();
      if (playerGrant) { const o = jnP.st.yard.occ[playerGrant.no]; if (o && o !== PLAYER_TOKEN) playerGrant = null; }
      const toSig = (jnP.sigS - cplHeadS()) * trainDir;
      if (!playerGrant && toSig < 1500) {
        const stt = trackState(jnP, want);
        const m = playerMain();
        const busy = stt.free ? throatBusy(jnP.st, jnP.e, PLAYER_TOKEN, isDivergingNo(jnP, want), m) : null;
        if (stt.free && !busy) {
          playerGrant = { jn: jnP, no: want };
          jnP.st.yard.occ[want] = PLAYER_TOKEN;
          playClack(0.2);
        }
        jnP._wait = !stt.free ? `Track ${want} occupied by ${occLabel(stt.by)}` : (busy ? `points busy (${occLabel(busy.who)})` : '');
      } else jnP._wait = '';
    } else if (playerGrant) releasePlayerGrant();
    // 2) Kavach hold after a signal passed at danger: released when the track clears
    if (kavachLock) {
      const Y = kavachLock.st.yard, o = Y.occ[kavachLock.no];
      if (!o || o === PLAYER_TOKEN) {
        Y.occ[kavachLock.no] = PLAYER_TOKEN;
        kavachLock = null; emgBrake = false;
        msg('🛡 Kavach released — the track ahead is clear. Proceed with caution.', 3600);
      } else { emgBrake = true; if (throttleNotch > 0) throttleNotch = 0; }
    }
    // 2b) Kavach target-distance braking: never let the player run a red signal
    if (jnP && jnP.aspect === 'r' && !kavachLock) {
      const toSig = (jnP.sigS - cplHeadS()) * trainDir, v = Math.abs(speed);
      const need = v * v / (2 * 0.55) + v * 2 + 25;
      if (toSig > 0 && v > 0.8 && toSig < need) {
        if (!jnP._kv) { jnP._kv = true; msg(`🛡 Kavach: red signal for ${jnP.st.en} in ${Math.round(toSig)} m — braking.`, 3600); playClack(0.3); }
        throttleNotch = 0; brakeNotch = Math.max(brakeNotch, toSig < need * 0.6 ? 5 : 4);
      }
    } else if (jnP) jnP._kv = false;
    // 3) turnout positions for every movement near the player
    _thrown.clear();
    if (playerGrant) throwFor(playerGrant.jn.st, playerMain(), playerGrant.jn.e, playerGrant.jn.st.yard.offs[playerGrant.no - 1], _thrown);
    if (playerYard) { const st = playerYard.st; throwFor(st, dirMain(trainDir), trainDir, st.yard.offs[playerYard.no - 1], _thrown); }
    if (laneTrans && laneTrans._st) throwFor(laneTrans._st, laneTrans._m, laneTrans._e, laneTrans._o, _thrown);
    if (laneTrans && laneTrans.prev && laneTrans.prev._st) { const q = laneTrans.prev; throwFor(q._st, q._m, q._e, q._o, _thrown); }
    for (const ai of aiTrains) {
      if (Math.abs(ai.s - sPos) > 1500) continue;
      if (ai.pend) throwFor(ai.pend.st, mainOf(ai.sideOff) ?? dirMain(ai.dir), -ai.dir, ai.pend.st.yard.offs[ai.pend.no - 1], _thrown);
      if (ai.yard) throwFor(ai.yard.st, dirMain(ai.dir), ai.dir, ai.yard.st.yard.offs[ai.yard.no - 1], _thrown);
      if (ai.laneT && ai.laneT._st) throwFor(ai.laneT._st, ai.laneT._m, ai.laneT._e, ai.laneT._o, _thrown);
    }
    for (const st of stations) {
      if (!st.yard || Math.abs(st.s - sPos) > 1600) continue;
      for (const tn of st.yard.turnouts) {
        tn.target = _thrown.has(tn) ? tn.maxAngle : 0;
        const d = tn.target - tn.angle;
        if (Math.abs(d) > 0.0004) {
          tn.angle += d * Math.min(1, dt * 3.4);
          if (Math.abs(d) > 0.02 && Math.abs(tn.target) > 0 && Math.abs(st.s - sPos) < 700 && !tn._snd) { tn._snd = true; playClack(0.18); }
          if (Math.abs(d) < 0.005) tn._snd = false;
          tn.grp.children.forEach(ch => { if (ch.geometry === bladeGeo) ch.rotation.y = tn.angle; });
        }
      }
    }
    // 4) signal aspects
    for (const jn of JUNCTIONS) {
      if (Math.abs(jn.sigS - sPos) > 3000) continue;
      let aspect;
      if (jn === jnP) aspect = playerAspect(jn);
      else {
        const pend = aiTrains.find(ai => ai.pend && ai.pend.st === jn.st && ai.dir === jn.dir && !ai.hold);
        aspect = pend ? (Math.abs(pend.pend.st.yard.offs[pend.pend.no - 1] - pend.sideOff) > 0.5 ? 'y' : 'g') : 'r';
      }
      if (jn.sprite && jn.aspect !== aspect) {
        jn.aspect = aspect;
        jn.sprite.material.map = aspectTex[aspect];
        jn.sprite.material.needsUpdate = true;
      }
    }
    // 5) teach the system: open the track picker when a station approaches
    if (jnP && running && !routePanelOn && !jnP.autoShown) {
      const rel = (jnP.sigS - cplHeadS()) * trainDir;
      if (rel < 1400 && rel > 60) {
        jnP.autoShown = true;
        toggleRoutePanel(true);
        playClack(0.3);
        msg(`🛤️ ${jnP.st.en} ahead — pick a track number (Q cycles)`, 4200);
      }
    }
    if (routePanelOn) {
      routePanelT -= dt;
      if (routePanelT <= 0) { routePanelT = 0.6; renderRoutePanel(); }
    }
  }

  function _tagPath(tr, st, m, e, o) { tr._st = st; tr._m = m; tr._e = e; tr._o = o; return tr; }
  // Called AFTER sPos advances: did we just run over the entry points of a station?
  function checkJunctionCrossing() {
    if ((sPos - prevS) * trainDir <= 0) return;
    const m = playerMain();
    for (const jn of JUNCTIONS) {
      if (jn.dir !== trainDir) continue;
      if (playerYard && playerYard.st === jn.st) continue;
      const sA = yardAnchor(jn.st, m, jn.e);
      const _hc = trainDir * cplMaxC();   // UPDATE-05: the leading vehicle runs over the points first
      if (!((prevS + _hc - sA) * trainDir < 0 && (sPos + _hc - sA) * trainDir >= 0)) continue;
      const st = jn.st, Y = st.yard;
      let no;
      if (playerGrant && playerGrant.jn === jn) no = playerGrant.no;
      else {
        // SIGNAL PASSED AT DANGER -> Kavach emergency brake, train stays on the straight track
        no = trackNoAt(st, m);
        mMiss++;
        score = Math.max(0, score - 60);
        triggerEmg('spad', `The signal protecting ${st.en} track ${no} was at danger (red) and the train passed it.`);
        if (Y.occ[no] && Y.occ[no] !== PLAYER_TOKEN) kavachLock = { st, no };
        else Y.occ[no] = PLAYER_TOKEN;
        msg(`🛑 Signal passed at danger at ${st.en}! Kavach applied the emergency brake.`, 4800);
        announce('Signal passed at danger. Emergency brake applied.');
      }
      if (Y.occ[no] === null) Y.occ[no] = PLAYER_TOKEN;
      playerGrant = null;
      playerYard = { st, no };
      const o = Y.offs[no - 1];
      if (Math.abs(o - m) > 0.5) {
        const kmh = Math.abs(speed) * 3.6;
        if (kmh > POINTS_KMH + 5) {
          mMiss++;
          score = Math.max(0, score - 40);
          msg(`⚠️ Took the points into track ${no} at ${Math.round(kmh)} km/h (limit ${POINTS_KMH})!`, 4200);
        } else msg(`🔀 Into track ${no} at ${st.en}`, 2600);
        laneTrans = _tagPath(ladderEntry(st, m, jn.e, o), st, m, jn.e, o);
        targetSideOff = o;
        playTrackJoint();
        playSqueal(1.4);
        setTimeout(() => playClack(0.5), 350);
        setTimeout(() => playClack(0.45), 1400);
      } else msg(`➡️ Straight into track ${no} at ${st.en}`, 2400);
      routeNext = null;
      jn.autoShown = false;
      if (routePanelOn) toggleRoutePanel(false);
      updateCabDeskUI();
      break;
    }
  }
  // inside a yard: leave over the exit ladder onto the correct main, then release the track
  function updatePlayerYardExit() {
    if (!playerYard) return;
    const st = playerYard.st, Y = st.yard, d = trainDir;
    const o = Y.offs[playerYard.no - 1];
    if (Y.occ[playerYard.no] === null && !kavachLock) Y.occ[playerYard.no] = PLAYER_TOKEN;
    if (Y.endOk[d] && (sPos - prevS) * d > 0) {
      const m2 = dirMain(d);
      if ((!laneTrans || !laneTrans.exit) && Math.abs(playerSideOff - o) < 0.3 && Math.abs(o - m2) > 0.5) {
        const ex = ladderExit(st, m2, d, o);
        if ((prevS + d * cplMaxC() - ex.s0) * d < 0 && (sPos + d * cplMaxC() - ex.s0) * d >= 0) {
          ex.exit = true;
          if (laneTrans) { ex.prev = laneTrans; laneTrans.prev = null; }
          laneTrans = _tagPath(ex, st, m2, d, o);
          targetSideOff = m2;
          playSqueal(1.2);
          playClack(0.4);
          msg(`🔀 Leaving track ${playerYard.no} — over the points onto the main line`, 3000);
        }
      }
    }
    // whole train beyond this end's outer points -> track released
    const tail = playerTailS();
    const out = (e) => (Math.min((cplHeadS() - (st.s + e * Y.Emax)) * e, (tail - (st.s + e * Y.Emax)) * e)) > 0;
    if (out(1) || out(-1)) {
      if (Y.occ[playerYard.no] === PLAYER_TOKEN) Y.occ[playerYard.no] = null;
      playerYard = null;
      updateCabDeskUI();
    }
  }
  function playerInLoop() { return !!playerYard && mainOf(playerSideOff) === null; }

  // ---- UPDATE-01 I02: one authoritative stopping zone per platform track ----
  // target = loco-centre position that centres the whole rake on the platform
  // (platforms are centred on st.s). The SAME value drives: the STOP board and
  // zone strip on the platform, arrival/boarding detection, mission judging,
  // HUD distance, the stop-assist panel, the timetable and the autopilot.
  const STOP_TOL = { casual: 20, standard: 8, advanced: 4 };
  function gameDiff() { return STOP_TOL[save.difficulty] ? save.difficulty : 'standard'; }
  function stopTol() { return STOP_TOL[gameDiff()]; }
  function trainExt() {
    const spec = TRAINS[currentTrainId];
    if (!centers.length) { const h = spec.consist[0][0] / 2; return { head: h, tail: h, len: 2 * h }; }
    let hi = -Infinity, lo = Infinity;   // UPDATE-05: real extremes of the live consist (vehicle 0 = loco at centre 0)
    for (let i = 0; i < centers.length; i++) { const e = cplConsist[i] || spec.consist[i] || spec.consist[spec.consist.length - 1], h = e[0] / 2; if (centers[i] + h > hi) hi = centers[i] + h; if (centers[i] - h < lo) lo = centers[i] - h; }
    return { head: hi, tail: -lo, len: hi - lo };
  }
  function playerTrackAt(st) {
    if (!st || !st.yard) return 1;
    if (playerYard && playerYard.st === st) return playerYard.no;
    if (playerGrant && playerGrant.jn.st === st) return playerGrant.no;
    if (routeNext && routeNext.jn && routeNext.jn.st === st) return routeNext.no;
    return trackNoAt(st, playerMain()) || st.yard.upNo;
  }
  function platformFor(st, no) {
    let best = null;
    (st.yard ? st.yard.pfs : []).forEach(pf => { if (pf.faces.includes(no) && (!best || pf.len > best.len)) best = pf; });
    return best;
  }
  // +1 / -1: side of the platform whose edge faces the player's current track; 0: none
  function pfFacesPlayer(pf) {
    if (!pf) return 0;
    if (Math.abs(pf.x + pf.w / 2 + YARD_CLR - playerSideOff) < 0.4) return 1;
    if (Math.abs(pf.x - pf.w / 2 - YARD_CLR - playerSideOff) < 0.4) return -1;
    return 0;
  }
  function stopTargetS(st, dir, no) {
    const X = trainExt();
    return clamp(st.s + dir * (X.tail - X.head) / 2, 40, TRACK_LEN - 40);
  }
  var stopState = null;
  let _stopWarned = -1;
  const _stopSS = { st: null, no: 0, target: 0, tol: 8, d: 0, inZone: false, pf: null, pfNo: 0, pfLen: 0, trainLen: 0, fits: true };
  function updateStopState() {
    const tol = stopTol(), X = trainExt();
    let cand = null, tgt = 0;
    for (let k = 0; k < stations.length; k++) {
      const st = stations[trainDir > 0 ? k : stations.length - 1 - k];
      const t = stopTargetS(st, trainDir);
      if ((t - sPos) * trainDir > -(tol + 40)) { cand = st; tgt = t; break; }
    }
    if (!cand) { stopState = null; return null; }
    const S = _stopSS, no = playerTrackAt(cand), pf = platformFor(cand, no);
    S.st = cand; S.no = no; S.target = tgt; S.tol = tol; S.d = (tgt - sPos) * trainDir;
    S.inZone = Math.abs(S.d) <= tol; S.pf = pf; S.pfNo = pf ? cand.yard.pfs.indexOf(pf) + 1 : 0;
    S.pfLen = pf ? pf.len : 0; S.trainLen = X.len; S.fits = !pf || X.len <= pf.len + 2;
    if (!S.fits && S.d > 150 && S.d < 1600 && _stopWarned !== cand.idx && lastStVisited !== cand.idx) {
      _stopWarned = cand.idx;
      const Y = cand.yard;
      const alt = Y.offs.map((o, i) => i + 1).filter(n2 => { const p2 = platformFor(cand, n2); return p2 && p2.len >= X.len && (!Y.occ[n2] || Y.occ[n2] === PLAYER_TOKEN); });
      msg(`⚠️ ${Math.round(X.len)} m train is longer than the ${Math.round(S.pfLen)} m platform on Track ${no} at ${cand.en}` +
        (alt.length ? ` — Track ${alt.join('/')} fits (choose it in the track picker)` : ' — rear coaches will stand beyond the ramp'), 5200);
    }
    stopState = S;
    return S;
  }
  // STOP board + zone strip on the platform edge (one reusable set of meshes)
  let _stopMk = null, _stopMkKey = '';
  function updateStopMarker() {
    const S = stopState;
    if (!_stopMk) {
      const tex = makeTex(128, 96, (ctx, w, h) => {
        ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, 14); ctx.fillRect(0, h - 14, w, 14);
        ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('STOP', w / 2, h / 2 + 2);
      });
      const g = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.0, 6), darkMat); post.position.y = 1.0;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.62, 0.05), new THREE.MeshBasicMaterial({ map: tex })); board.position.y = 2.15;
      g.add(post, board);
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1), new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      strip.rotation.x = -Math.PI / 2;
      const stripG = new THREE.Group(); stripG.add(strip);
      g.userData.noMerge = true; stripG.userData.noMerge = true;
      scene.add(g); scene.add(stripG);
      _stopMk = { g, stripG, strip };
    }
    const show = !!(S && S.pf && S.d < 1500 && S.d > -(S.tol + 40) && running);
    _stopMk.g.visible = _stopMk.stripG.visible = show;
    if (!show) return;
    const key = S.st.idx + '|' + S.no + '|' + Math.round(S.target) + '|' + S.tol + '|' + trainDir;
    if (key === _stopMkKey) return;
    _stopMkKey = key;
    const X = trainExt(), off = S.st.yard.offs[S.no - 1], sd = Math.sign(S.pf.x - off) || 1;
    const sHead = S.target + trainDir * X.head;
    getPointRight(sHead + trainDir * 1.2, _jnP, _jnT, _jnR);
    const lb = off + sd * (YARD_CLR + 0.55);
    _stopMk.g.position.set(_jnP.x + _jnR.x * lb, 1.05, _jnP.z + _jnR.z * lb);
    _stopMk.g.rotation.y = Math.atan2(_jnT.x, _jnT.z);
    getPointRight(sHead, _jnP, _jnT, _jnR);
    const ls = off + sd * (YARD_CLR + 1.3);
    _stopMk.stripG.position.set(_jnP.x + _jnR.x * ls, 1.062, _jnP.z + _jnR.z * ls);
    _stopMk.stripG.rotation.y = Math.atan2(_jnT.x, _jnT.z);
    _stopMk.strip.scale.y = S.tol * 2;
  }
  function updateStopPanel(spec) {
    const el = document.getElementById('stopPanel');
    if (!el) return;
    const S = stopState;
    const show = !!(S && running && S.d < 900 && S.d > -(S.tol + 40));
    if (el.classList.contains('hidden') === show) el.classList.toggle('hidden', !show);
    if (!show) return;
    _setTxt('spHead', `🚉 ${S.st.en} · ${S.pfNo ? 'PF ' + S.pfNo + ' · ' : ''}Track ${S.no}`);
    const stopped = Math.abs(speed) < 0.4;
    let dTxt, mTxt, cls;
    if (S.inZone && stopped) {
      dTxt = '✅ Correctly positioned';
      const pTxt = PAX && PAX.visit ? window.BR3D_GAMEPLAY.PassengerVisuals.phaseText(PAX) : '';
      mTxt = pTxt || (boardedHere ? (spec.freight ? 'Loading complete — depart when ready' : 'Boarding complete — depart when ready')
        : (spec.freight ? 'Wagon loading available' : 'Passenger boarding available'));
      cls = 'ok';
    } else if (S.d >= 0) {
      dTxt = S.inZone ? `In zone · ${Math.round(S.d)} m to centre — stop now` : `Stop in ${S.d >= 100 ? Math.round(S.d / 10) * 10 : Math.round(S.d)} m`;
      mTxt = `Objective: stop with the train centred on the platform (±${S.tol} m)`;
      cls = S.inZone ? 'ok' : (S.d < 150 ? 'near' : '');
    } else {
      dTxt = S.inZone ? `In zone · ${Math.round(-S.d)} m past centre — stop now` : `Overshot by ${Math.round(-S.d)} m`;
      mTxt = S.inZone ? `Objective: stop inside ±${S.tol} m` : 'Reverse into the stop zone to board';
      cls = S.inZone ? 'ok' : 'bad';
    }
    if (!S.fits) mTxt = `⚠️ ${Math.round(S.trainLen)} m train > ${Math.round(S.pfLen)} m platform · ` + mTxt;
    _setTxt('spDist', dTxt);
    _setTxt('spMsg', mTxt);
    if (el.dataset.c !== cls) { el.dataset.c = cls; el.className = 'glass sp-' + (cls || 'far'); }
  }

  function resetRunState(startStIdx = 0, faceDir = 1) {
    u7Kill();   // UPDATE-06: any new run ends a Full Duty
    sPos = clamp(stations[startStIdx].s, 55, TRACK_LEN - 55);
    prevS = sPos;
    speed = 0;
    trainDir = faceDir;
    reverserDir = 1;   // UPDATE-05: relative to the cab
    playerLaneIdx = faceDir >= 0 ? 1 : 2;
    playerSideOff = dirMain(faceDir);
    targetSideOff = playerSideOff;
    routeNext = null;
    seatPlayerAt(stations[startStIdx]);   // STAGE 2: start on a free numbered platform track
    sPos = stopTargetS(stations[startStIdx], faceDir); prevS = sPos;   // UPDATE-01: rake centred on the platform
    overtakeActive = false;
    throttleNotch = 0;
    brakeNotch = 0;
    emgBrake = false;
    brakePipeBar = 5.0;
    pantoRaised = true;
    sanderOn = false;
    doorsOpen = false;
    energyKwh = 0;
    totalDist = 0;
    score = 0;
    paxStartIdx = startStIdx; paxSetupRun();   // UPDATE-03 I14 (was: passengers = 0)
    // UPDATE-01: a new journey starts at the theme / custom time with a fresh
    // timetable (v4.3 forced 06:00 here and inherited the previous lateness)
    gameClock = save.startClock != null ? save.startClock : IR_THEMES[save.theme].clock;
    if (gameClock >= 1440) gameClock -= 1440;
    delayMin = 0;
    delayTimer = rand(180, 320);
    schedIdx = clamp(startStIdx + faceDir, 0, stations.length - 1);
    stopTimer = 0;
    boardedHere = false;
    lastStVisited = startStIdx;
    departWindow = 0;
    endTriggered = false;
    regionalDone = false;
    autoPilot.on = false; autoPilot.cine = false; autoPilot.endless = false; autoPilot.phase = 'run';
    document.body.classList.remove('cineMode');
    passedWarnSt = -1;
    mElapsed = 0;
    mHorns = 0;
    mCoast = 0;
    mMiss = 0;
    mDist = 0;
    routeNext = null;
    laneTrans = null;
    cruiseOn = false;
    assistPct = 0; _hsReset(); emgInfo = null; vcdReset(20);
    if ($('emgPanel')) $('emgPanel').classList.add('hidden');
    if ($('cruisePill')) $('cruisePill').classList.add('hidden');
    if (routePanelOn) toggleRoutePanel(false);
    tracksideSet = false;
    chaiCooldown = 0;
    flasherOn = false;
    wheelSlip = false;
    comfortScore = 100;
    prevSpeed = 0;
    wlBonusAwarded = -1;
    stations.forEach(st => { st.arrTime = null; st.announcedApproach = false; });
    if ($('vcdPill')) $('vcdPill').classList.add('hidden');
    if ($('slipPill')) $('slipPill').classList.add('hidden');
    if ($('overtakePill')) $('overtakePill').classList.add('hidden');
    updateCabDeskUI();
    {
      const dest = (typeof freeDestIdx === 'number' && Math.sign(freeDestIdx - startStIdx) === faceDir) ? freeDestIdx : (faceDir > 0 ? stations.length - 1 : 0);
      buildTimetable(startStIdx, faceDir, dest);
    }
    placeVehicles(sPos);
  }

  // =========================================================================
  // 11. MISSION FLOW & MODAL LOGIC
  // =========================================================================
  let mFromIdx = 0, mStIdx = null;
  function startMission(idx) {
    if (idx < 0 || idx >= MISSIONS.length) return;
    const m = MISSIONS[idx];
    // V2 worlds: if any referenced station id is missing from the current world, boot the
    // mission's own regional journey (stable ids, deterministic chunks) and auto-start it.
    if (!window.__missionBootTried && m._world) {
      const refs = [m.from, m.st,
        ...(m.stops || []).map(x => x.st),
        ...(m.zones || []).map(z => z.a[0]),
        ...(m.zones || []).map(z => z.b[0]),
        ...(m.boards || []).map(b => b.at[0])];
      const missing = refs.some(r => r != null && typeof r !== 'number' && !STATION_INDEX_BY_ID.has(r));
      if (missing) {
        window.__missionBootTried = true;
        location.hash = `from=${m._world[0]}&to=${m._world[1]}&mission=${idx}`;
        location.reload();
        return;
      }
    }
    // missions may reference stable NET station ids (V2) or legacy indices (chapters 1-5)
    mFromIdx = stIdxOf(m.from, 0);
    mStIdx = m.st != null ? stIdxOf(m.st, stations.length - 1) : null;
    const dir = (mStIdx != null && mStIdx < mFromIdx) ? -1 : 1;
    freeOriginIdx = mFromIdx;
    freeDestIdx = mStIdx != null ? mStIdx : (dir > 0 ? stations.length - 1 : 0);
    buildPlayerTrain(m.tr);
    resetRunState(mFromIdx, dir);
    resetLevelRuntime();
    activeMission = idx;
    paxSetupRun();   // UPDATE-03 I14: mission load profile (lighter start, boarded-based progress)
    // build speed-restricted zones
    (m.zones || []).forEach(z => {
      const s0 = lvlS(z.a), s1 = lvlS(z.b);
      lvlZones.push({ s0: Math.min(s0, s1), s1: Math.max(s0, s1), lim: z.lim, tag: z.tag || 'Speed limit', hit: false });
    });
    // build whistle-board list
    (m.boards || []).forEach(bd => {
      lvlBoards.push({ s: lvlS(bd.at), done: false, missed: false });
    });
    if (m.stops) lvlChain = { stops: m.stops.map(x => ({ st: stIdxOf(x.st, 0), tol: x.tol, done: false })), idx: 0 };
    (m.rules || []).forEach(r => { lvlRules[r] = true; });
    if (m.theme != null && m.theme !== save.theme) applyTheme(m.theme);
    closeAllMenus();
    running = true;
    msg(`🎯 Level ${idx + 1}/${MISSIONS.length}: ${m.t}`, 4200);
    announce(`Level ${idx + 1}. ${m.t}. ${m.desc}`);
    if (lvlZones.length) msg('📸 Speed traps are live on this section!', 3600);
  }

  function startFreeDrive() {
    const dir = freeDestIdx >= freeOriginIdx ? 1 : -1;
    buildPlayerTrain(currentTrainId);
    resetRunState(freeOriginIdx, dir);
    resetLevelRuntime();
    activeMission = null;
    paxSetupRun();
    closeAllMenus();
    running = true;
    const origSt = stations[freeOriginIdx];
    const destSt = stations[freeDestIdx];
    msg(`🚂 Free Drive: ${origSt.en} (${u6Code(origSt)}) → ${destSt.en} (${u6Code(destSt)})`, 4000);
    triggerStationPA(origSt, 'depart');
  }

  function finishMission(success, reasonText) {
    jDone = true; jHook('complete');   // I17: a finished level is not resumable
    if (activeMission === null) return;
    running = false;
    const idx = activeMission;
    const m = MISSIONS[idx];
    let stars = 0;
    if (success) {
      stars = 1;
      if (mMiss === 0) stars = 2;
      if (mMiss === 0 && (!m.tl || mElapsed <= m.tl * 0.7)) stars = 3;
      const prevBest = save.stars[m.t] || 0;
      if (stars > prevBest) {
        save.stars[m.t] = stars;
        persist();
      }
      score += m.rw;
      playChime();
      announce(`Mission complete! ${m.t}.`);
    } else {
      announce(`Mission failed. ${reasonText}`);
    }

    $('resTitle').textContent = success ? '🎉 Mission Complete!' : '❌ Mission Failed';
    $('resStars').textContent = success ? '⭐'.repeat(stars) + '☆'.repeat(3 - stars) : '☆☆☆';
    $('resDesc').textContent = success
      ? `${m.t} cleared! Reward +${m.rw} pts · Total Score: ${score}`
      : reasonText;

    const nextBtn = $('btnNextMis');
    if (success && idx + 1 < MISSIONS.length) {
      nextBtn.style.display = 'block';
    } else {
      nextBtn.style.display = 'none';
    }
    showScreen('missionModal');
  }

  let missionStopEvent = function (stIdx, distToCenter) {
    if (activeMission === null) return;
    const m = MISSIONS[activeMission];
    if (m.type === 'precise' && stIdx === mStIdx) {
      if (distToCenter <= m.tgt) {
        finishMission(true, '');
      } else {
        finishMission(false, `Stopped ${distToCenter.toFixed(1)} m from center (required ≤ ${m.tgt} m).`);
      }
    }
    if (lvlChain) {
      const cur = lvlChain.stops[lvlChain.idx];
      if (cur && stIdx === cur.st) {
        if (distToCenter <= cur.tol) {
          cur.done = true;
          lvlChain.idx++;
          msg(`✅ Stop ${lvlChain.idx}/${lvlChain.stops.length} judged: ${stations[stIdx].en} (${distToCenter.toFixed(0)} m)`, 3200);
          if (lvlChain.idx >= lvlChain.stops.length) {
            if (lvlRules.comfort85 && comfortScore < 85) {
              finishMission(false, `Ride comfort ${Math.round(comfortScore)} — passengers demand ≥ 85.`);
              return;
            }
            if (lvlRules.onTime && delayMin > 2) {
              finishMission(false, `Running ${delayMin} min late — this service must stay punctual.`);
              return;
            }
            finishMission(true, '');
          } else {
            announce(`Good stop. Next: ${stations[lvlChain.stops[lvlChain.idx].st].en}.`);
          }
        } else {
          mMiss++;
          msg(`⚠️ ${stations[stIdx].en} stop ${distToCenter.toFixed(0)} m off the board (±${cur.tol} m) — go around and judge it again.`, 3600);
        }
      }
    }
  };
  function checkMissionStep(dt) {
    if (activeMission === null || !running) return;
    const m = MISSIONS[activeMission];
    if (m.tl > 0 && mElapsed > m.tl) {
      finishMission(false, `Time limit of ${m.tl}s expired!`);
      return;
    }

    let curProg = 0;
    let maxProg = 1;
    if (m.type === 'station' || m.type === 'time') {
      const targetS = stations[mStIdx].s;
      const startS = stations[mFromIdx].s;
      const totalSpan = Math.max(1, Math.abs(targetS - startS));
      curProg = clamp(totalSpan - Math.abs(sPos - targetS), 0, totalSpan);
      maxProg = totalSpan;
      if (Math.abs(sPos - targetS) < 60) {
        finishMission(true, '');
        return;
      }
    } else if (m.type === 'precise') {
      const targetS = stations[mStIdx].s;
      const startS = stations[mFromIdx].s;
      const totalSpan = Math.max(1, Math.abs(targetS - startS));
      curProg = clamp(totalSpan - Math.abs(sPos - targetS), 0, totalSpan);
      maxProg = totalSpan;
    } else if (m.type === 'pass' || m.type === 'cargo') {
      curProg = paxMissionProgress(m);   // I14: boarded (pass) / loaded tonnes (cargo) this run, never the start load
      maxProg = m.tgt;
      if (curProg >= m.tgt && !(PAX && PAX.busy)) { finishMission(true, ''); return; }
    } else if (m.type === 'dist') {
      curProg = mDist;
      maxProg = m.tgt;
      if (mDist >= m.tgt) { finishMission(true, ''); return; }
    } else if (m.type === 'speed') {
      const kmh = Math.abs(speed) * 3.6;
      curProg = kmh;
      maxProg = m.tgt;
      if (kmh >= m.tgt) { finishMission(true, ''); return; }
    } else if (m.type === 'horn') {
      curProg = mHorns;
      maxProg = m.tgt;
      if (mHorns >= m.tgt) { finishMission(true, ''); return; }
    } else if (m.type === 'coast') {
      curProg = mCoast;
      maxProg = m.tgt;
      if (mCoast >= m.tgt) { finishMission(true, ''); return; }
    } else if (m.type === 'boards') {
      const resolved = lvlBoards.filter(b => b.done || b.missed).length;
      curProg = resolved;
      maxProg = Math.max(1, lvlBoards.length);
      if (resolved >= lvlBoards.length && lvlBoards.length > 0) { finishMission(true, ''); return; }
    } else if (m.type === 'chain') {
      curProg = lvlChain ? lvlChain.idx : 0;
      maxProg = lvlChain ? Math.max(1, lvlChain.stops.length) : 1;
    }

    // ---- campaign extras: speed zones, whistle boards, special rules ----
    const kmhNow = Math.abs(speed) * 3.6;
    for (const z of lvlZones) {
      if (!z.hit && sPos >= z.s0 && sPos <= z.s1 && kmhNow > z.lim + 5) {
        z.hit = true;
        mMiss++;
        msg(`📸 SPEED TRAP — ${z.tag}: ${Math.round(kmhNow)} km/h in the ${z.lim} zone!`, 3800);
        announce(`Speed violation recorded in the ${z.tag} zone.`);
      }
    }
    for (const bd of lvlBoards) {
      const rel = (bd.s - sPos) * trainDir;
      const prevRel = (bd.s - prevS) * trainDir;
      if (prevRel > 0 && rel <= 0 && !bd.done && !bd.missed) {
        const nearHorn = Math.abs(lastHornS - bd.s) < 130 && (simTime - lastHornT) < 5;
        if (nearHorn) {
          bd.done = true;
          msg('📢 Whistle board acknowledged — good alertness!', 2800);
        } else {
          bd.missed = true;
          mMiss++;
          msg(`❌ Whistle board missed — that goes on your report. (${mMiss} mistake${mMiss > 1 ? 's' : ''})`, 3400);
        }
      }
    }
    if (lvlRules.noEbrake && emgBrake) {
      finishMission(false, 'Emergency brake used — this service forbids it.');
      return;
    }
    if (lvlRules.noStall) {
      if (throttleNotch > 0 && Math.abs(speed) < 0.6) stallT += dt; else stallT = 0;
      if (stallT > 5) {
        finishMission(false, 'Stalled on the gradient — the path was cancelled.');
        return;
      }
    }

    const pct = clamp((curProg / maxProg) * 100, 0, 100);
    $('mTitle').textContent = `🎯 M${activeMission + 1}: ${m.t}`;
    $('mDesc').textContent = m.desc;
    $('mBarFill').style.width = `${pct}%`;
    const timeStr = m.tl > 0 ? ` · ⏱ ${Math.max(0, Math.ceil(m.tl - mElapsed))}s` : '';
    $('mMeta').textContent = `${TRAINS[m.tr].ico} ${TRAINS[m.tr].name} · ⭐ +${m.rw}${timeStr}`;
  }

  // =========================================================================
  // 12. MAIN SIMULATION STEP (PHYSICS, TRACK SWITCHING, OVERTAKES & PA)
  // =========================================================================
  let thrResp = 0, brakeApp = 0;
  // ---- Speed cruise: the loco automatically holds the set speed ----
  let cruiseOn = false, cruiseKmh = 0, cruiseAdj = 0;
  function disengageCruise(reason) {
    if (!cruiseOn) return;
    cruiseOn = false;
    if ($('cruisePill')) $('cruisePill').classList.add('hidden');
    if (reason) msg(`Ⓢ Cruise released — ${reason}`);
  }
  // UPDATE-01 (I04): ONE speed-hold controller, shared by Cruise (Manual mode)
  // and Assisted Driving (lever = target speed). Exactly one controller writes
  // the traction command per step: autopilot > cruise > assisted > driver.
  let assistPct = 0, assistRetard = 0, _hsI = 0, _hsRef = -1, _hsV = -1, _hsA = 0;
  function isAssisted() { return save.driveMode !== 'manual'; }
  function activeController() { // TDZ-safe: syncLevers may run before autoPilot is declared
    let ap = false; try { ap = autoPilot.on; } catch (e) {}
    return ap ? 'auto' : cruiseOn ? 'cruise' : isAssisted() ? 'assist' : 'manual';
  }
  function _hsReset() { _hsI = 0; _hsRef = -1; _hsV = -1; _hsA = 0; assistRetard = 0; }
  function holdSpeedCtl(dt, spec, targetMs) {
    const v = Math.abs(speed);
    if (_hsRef < 0) _hsRef = v;
    // filtered acceleration for a damping (derivative) term: starts traction early
    // when coasting/retarding down onto the target, eases off when accelerating onto it
    if (_hsV >= 0) _hsA += ((v - _hsV) / Math.max(1e-3, dt) - _hsA) * Math.min(1, dt * 4);
    _hsV = v;
    // reference glides toward the target no faster than the loco can follow
    const upRate = Math.max(0.12, spec.accel * 0.6 * (1 - v / (spec.max + 1.5))) * 0.8;
    _hsRef += clamp(targetMs - _hsRef, -0.35 * dt, upRate * dt);
    _hsRef = clamp(_hsRef, v - 2.5, v + 2.5);
    const e = _hsRef - v;
    // feed-forward: traction that balances the gradient at this speed
    const grade = Math.sin(sPos * 0.0014) * 0.01 * 9.81 * 0.35 * trainDir * (speed >= 0 ? 1 : -1);
    const tract = spec.accel * 0.6 * (1 - v / (spec.max + 1.5)) + 0.03;
    const ff = grade > 0 ? grade / Math.max(0.05, tract) : grade / 0.35;
    let u = ff + 0.32 * e + _hsI - 0.7 * _hsA * (Math.abs(e) < 1.2 ? 1 : 0.3);
    const uc = clamp(u, -1, 1);
    // anti-windup: integrate only once the reference has arrived at the target and the
    // output is not saturated (a long ramp/descent must not wind the integrator up)
    if (Math.abs(_hsRef - targetMs) < 0.3 && (uc === u || Math.sign(e) !== Math.sign(u))) _hsI = clamp(_hsI + 0.06 * e * dt, -0.35, 0.35);
    u = uc;
    if (u > 0.004) { throttleNotch = u * 8; assistRetard = 0; }
    else { throttleNotch = 0; assistRetard = (u < -0.04 && v > targetMs + 0.25) ? -u * 0.35 : 0; }
  }
  function toggleCruise() {
    if (!running) return;
    if (isAssisted()) { // Assisted mode already holds a speed: C = "hold the current speed"
      const sp = TRAINS[currentTrainId];
      if (Math.abs(speed) < 0.6) { msg('Ⓢ Start moving first — Assisted mode then holds that speed.'); return; }
      assistPct = clamp(Math.abs(speed) / sp.max, 0, 1); _hsReset();
      msg(`Ⓢ Assisted: holding ${Math.round(assistPct * sp.max * 3.6)} km/h (throttle ${Math.round(assistPct * 100)} %)`, 2600);
      return;
    }
    if (cruiseOn) { disengageCruise(); return; }
    const kmh = Math.round(Math.abs(speed) * 3.6);
    if (kmh < 2) { msg('Ⓢ Start moving first — cruise locks onto your current speed.'); return; }
    cruiseOn = true;
    cruiseKmh = kmh;
    cruiseAdj = 0; _hsReset();
    if ($('cruisePill')) { $('cruisePill').textContent = `Ⓢ CRUISE ${cruiseKmh} km/h`; $('cruisePill').classList.remove('hidden'); }
    msg(`Ⓢ Cruise locked at ${cruiseKmh} km/h — throttle/brake keys trim the set point.`, 3800);
  }
  function step(dt) {
    if (cplStep(dt)) return;   // UPDATE-05: run-round animation owns the step; ease-up / brake test / warnings
    const spec = TRAINS[currentTrainId];
    const MAXF = spec.max;
    const MAXR = spec.rev;
    const ACCEL = spec.accel;

    if (autoPilot.on) autoDriveCtl(dt, spec);

    keyStepTimer -= dt;
    if (keyStepTimer <= 0) {
      if (cruiseOn) {
        const capKmh = Math.round(TRAINS[currentTrainId].max * 3.6);
        if (keys.thr) cruiseKmh = Math.min(capKmh, cruiseKmh + 5);
        else if (keys.brk) cruiseKmh = Math.max(0, cruiseKmh - 5);
        if (keys.thr || keys.brk) {
          if ($('cruisePill')) $('cruisePill').textContent = `Ⓢ CRUISE ${cruiseKmh} km/h`;
          msg(`Ⓢ Cruise set point ${cruiseKmh} km/h`, 1100);
        }
        keyStepTimer = 0.16;
      } else if (isAssisted() && !autoPilot.on && (keys.thr || (keys.brk && assistPct > 0))) {
        if (keys.thr) {
          if (emgBrake) clearEmgByDriver();
          if (brakeNotch > 0) brakeNotch = Math.max(0, brakeNotch - 1);
          else if (!emgBrake) { assistPct = Math.min(1, assistPct + 0.05); vcdActivity(); }
        } else { assistPct = Math.max(0, assistPct - 0.05); vcdActivity(); }
        if (assistPct < 0.03) assistPct = 0;
        updateCabDeskUI();
        keyStepTimer = 0.16;
      } else if (keys.thr) {
        if (emgBrake) clearEmgByDriver();
        if (brakeNotch > 0) {
          brakeNotch = Math.max(0, brakeNotch - 1);
        } else {
          throttleNotch = Math.min(8, throttleNotch + 1);
        }
        updateCabDeskUI();
        keyStepTimer = 0.16;
      } else if (keys.brk) {
        if (throttleNotch > 0) {
          throttleNotch = Math.max(0, throttleNotch - 1);
        } else {
          brakeNotch = Math.min(5, brakeNotch + 1);
        }
        updateCabDeskUI();
        keyStepTimer = 0.16;
      }
    }

    // UPDATE-01 (I04): single speed-hold controller (cruise OR assisted, never both)
    if (emgBrake) assistPct = 0;   // any emergency cancels the assisted target
    if (cruiseOn) {
      if (emgBrake || reverserDir === 0) { disengageCruise('emergency / neutral'); _hsReset(); throttleNotch = 0; }
      else if (brakeNotch > 0) { _hsReset(); throttleNotch = 0; }
      else holdSpeedCtl(dt, spec, cruiseKmh / 3.6);
    } else if (!autoPilot.on && isAssisted()) {
      const powerOk = (spec.diesel || pantoRaised) && reverserDir !== 0;
      if (assistPct > 0 && !emgBrake && brakeNotch === 0 && powerOk) holdSpeedCtl(dt, spec, assistPct * spec.max);
      else { _hsReset(); if (!emgBrake && brakeNotch === 0) throttleNotch = 0; }
    } else assistRetard = 0;

    const isElectric = !spec.diesel;
    const powerAvailable = isElectric ? pantoRaised : true;
    const thrCmd = (powerAvailable && reverserDir !== 0 && !emgBrake && brakeNotch === 0 && throttleNotch > 0 && !cplNoPower)
      ? (throttleNotch / 8)
      : 0;
    // Heavy traction: power builds over ~1.5-2.5 s per notch and fades when cut, like a real loco
    if (thrCmd > thrResp) thrResp = Math.min(thrCmd, thrResp + 0.72 * dt);
    else thrResp = Math.max(thrCmd, thrResp - 1.7 * dt);
    if (CAB) {   // I13 speed assist (hysteresis: cut 2 km/h over the PSR, restore under it)
      const sa = CAB.speedAssist(Math.abs(speed) * 3.6, psrNowKmh(_hudNearD), cabSpeedCut);
      if (sa.cut && !cabSpeedCut) { msg('🚦 Speed assist: traction cut — over the permitted speed', 2400); try { playChime(); } catch (e) {} }
      cabSpeedCut = sa.cut; cabSpeedWarn = sa.warn;
    }
    const thrFactor = cabSpeedCut ? 0 : thrResp;
    // Air-brake lag: brake cylinders fill gradually (freight rakes slower), release even slower
    const brakeCmd = emgBrake ? 1 : brakeNotch / 5;
    if (brakeCmd > brakeApp) brakeApp = Math.min(brakeCmd, brakeApp + (emgBrake ? 0.8 : (spec.freight ? 0.22 : 0.4)) * dt);
    else brakeApp = Math.max(brakeCmd, brakeApp - 0.28 * dt);
    if (brakeApp < 0.004) brakeApp = 0;
    const wetGrip = envE.rainAmt > 0.35 ? (sanderOn ? 0.94 : 0.72) : (sanderOn ? 1.05 : 1.0);
    const targetBp = emgBrake ? 0.0 : clamp(5.0 - brakeNotch * 0.42, 2.8, 5.0);
    brakePipeBar += (targetBp - brakePipeBar) * Math.min(1, dt * 2.8);

    const gradSlope = Math.sin(sPos * 0.0014) * 0.01;
    const gradPct = (gradSlope * 100).toFixed(1);
    $('gradPill').textContent = gradSlope > 0.002 ? `📐 +${gradPct}%` : (gradSlope < -0.002 ? `📐 ${gradPct}%` : '📐 0.0%');

    wheelSlip = (thrFactor > 0.78 && Math.abs(speed) < 9 && (envE.rainAmt > 0.35 || spec.freight) && !sanderOn);
    $('slipPill').classList.toggle('hidden', !wheelSlip);

    const maxAllowed = reverserDir >= 0 ? MAXF : MAXR;
    const curMag = Math.abs(speed);
    const dirSign = speed >= 0 ? 1 : -1;
    prevSpeed = speed;

    if (brakeApp > 0) {
      // Realistic train deceleration: full service ~1.0-1.3 m/s^2, emergency ~1.5. A 400 t
      // rake needs hundreds of metres to stop - plan ahead, exactly like real driving.
      const decel = brakeApp * (emgBrake ? 1.55 : (spec.freight ? 0.9 : 1.22)) * wetGrip * cplBrakeMul;
      speed = curMag <= decel * dt ? 0 : speed - dirSign * decel * dt;
      if (pantoRaised && curMag > 3) {
        energyKwh = Math.max(0, energyKwh - 0.18 * brakeApp * dt);
      }
    } else if (thrFactor > 0) {
      if (curMag > 0.2 && dirSign !== reverserDir) {
        speed -= dirSign * 0.85 * dt;
      } else {
        const slipFactor = wheelSlip ? 0.35 : 1.0;
        const power = ACCEL * cplPowerMul * 0.6 * thrFactor * wetGrip * slipFactor * (1 - curMag / (maxAllowed + 1.5)) + 0.03 * thrFactor;
        speed += reverserDir * power * dt;
        energyKwh += 0.45 * thrFactor * dt;
      }
    } else {
      // long, heavy coast-down
      const drag = (0.1 + curMag * 0.006 + assistRetard) * dt; // + gentle assisted retard when above target
      speed = curMag <= drag ? 0 : speed - dirSign * drag;
      if (activeMission !== null && curMag > 5) {
        mCoast += dt;
      }
    }
    if (!emgBrake && brakeNotch === 0) {
      speed -= trainDir * gradSlope * 9.81 * 0.35 * dt;
    }
    if (cplDrag > 0) { const _hd = cplDrag * dt; speed = Math.abs(speed) <= _hd ? 0 : speed - Math.sign(speed) * _hd; }   // UPDATE-05 hand brakes on
    speed = clamp(speed, -MAXR, MAXF + 2);

    const jerk = Math.abs(speed - prevSpeed) / Math.max(0.01, dt);
    if (jerk > 3.2) {
      comfortScore = Math.max(40, comfortScore - jerk * 1.4 * dt);
    } else {
      comfortScore = Math.min(100, comfortScore + 0.4 * dt);
    }
    if (PAX && running) PAX.tick(dt, { comfort: comfortScore, comfortBonus: paxComfortBonus });

    if (doorsOpen && Math.abs(speed) > 1.2) {
      doorsOpen = false;
      updateCabDeskUI();
      msg('🚪 Automatic Coach Doors Locked');
    }

    const jointIdx = Math.floor(sPos / 13);
    if (jointIdx !== lastJointIdx && Math.abs(speed) > 2.5) {
      lastJointIdx = jointIdx;
      playTrackJoint();
    }

    {
      // UPDATE-01 (I06): vigilance check. Never in Casual, never while stopped/slow,
      // boarding, in a stopping zone, under autopilot/cinematic, during an emergency,
      // or the first seconds after a (re)start/teleport. step()
      // itself does not run in menus, pause or while loading.
      const c = vcdCfg();
      if (vcdGrace > 0) vcdGrace -= dt;
      const kmhV = Math.abs(speed) * 3.6;
      const suppressed = !c || vcdGrace > 0 || autoPilot.on || emgBrake || kmhV < c.minKmh ||
        stopTimer > 0 || doorsOpen || (stopState && stopState.inZone) || document.body.classList.contains('inMenu');
      if (!c) { if (vcdAlert) vcdHide(); vcdTimer = 1e9; }
      else if (suppressed) { if (vcdAlert) vcdReset(0); else if (vcdTimer > 1e8) vcdTimer = vcdGap(); }
      else if (!vcdAlert) {
        if (vcdTimer > 1e8) vcdTimer = vcdGap();
        vcdTimer -= (cruiseOn && c.activity ? dt * 0.5 : dt);
        if (vcdTimer <= 0) {
          vcdAlert = true; vcdWin = c.win; _vcdBeepT = 0; _vcdLastTxt = '';
          $('vcdPill').classList.remove('hidden');
          if (!save.vcdHelpSeen) {
            save.vcdHelpSeen = true; persist();
            msg(`👁 Vigilance check (a game mechanic): tap the flashing VCD button or press Z within ${c.win} s — otherwise the train makes an automatic emergency stop. Casual difficulty turns these checks off (Settings).`, 9000);
          }
        }
      } else {
        vcdWin -= dt;
        _vcdBeepT -= dt;
        if (_vcdBeepT <= 0) { vcdBeep(vcdWin < 5); _vcdBeepT = vcdWin < 5 ? 0.5 : 1.5; }
        const txt = `👁 VCD — TAP / Z · ${Math.max(0, Math.ceil(vcdWin))} s`;
        if (txt !== _vcdLastTxt) { _vcdLastTxt = txt; $('vcdPill').textContent = txt; $('vcdPill').classList.toggle('urgent', vcdWin < 5); }
        if (vcdWin <= 0) {
          vcdReset(0);
          triggerEmg('vcd', `No response to the vigilance prompt within ${c.win} s at ${Math.round(kmhV)} km/h.`);
          updateCabDeskUI();
          msg('🚨 Vigilance check missed — automatic emergency stop.', 3200);
        }
      }
    }

    if (chaiCooldown > 0) chaiCooldown = Math.max(0, chaiCooldown - dt);

    if (laneTrans) {
      playerSideOff = laneOffsetAt(laneTrans, sPos);
      // stay in traverse mode until the REARMOST coach has cleared the points,
      // otherwise rear cars would snap across while the loco is already on the new track
      const tailC = cplMinC();
      const tailS = sPos + trainDir * (tailC - 9);
      if ((tailS - laneTrans.s1) * trainDir >= 0) { playerSideOff = laneTrans.to; laneTrans = null; }
    }

    let anyOvertaking = false;
    let sameTrackAheadBlocked = false;
    aiTrains.forEach(ai => {
      const dist = Math.abs(ai.s - sPos);
      if (dist < 220 && Math.abs(ai.sideOff - playerSideOff) > 2.0 && ai.dir === trainDir && ai.speed > Math.abs(speed) + 3) {
        anyOvertaking = true;
      }
      // nearest end of that train (its tail when it runs ahead of us)
      const fwdDist = Math.min((ai.s - sPos) * trainDir, (ai.s - ai.dir * ai.len - sPos) * trainDir);
      if (Math.abs(ai.sideOff - playerSideOff) < 1.8 && fwdDist > 0 && fwdDist < 240) {
        sameTrackAheadBlocked = true;
        // Kavach anti-collision: closing on a train ahead on the same track
        const closing = Math.abs(speed) - (ai.dir === trainDir ? ai.speed : -ai.speed);
        if (fwdDist < 90 && closing > 1.2 && Math.abs(speed) > 1.5 && !emgBrake) {
          triggerEmg('kavach', `${ai.label} is ${Math.round(fwdDist)} m ahead on the same track and the gap was closing.`);
          msg(`🛡 Kavach: ${ai.label} ahead on the same track — emergency brake applied.`, 4200);
        }
      }
    });
    overtakeActive = anyOvertaking;
    $('overtakePill').classList.toggle('hidden', !overtakeActive);

    updateInterlockings(dt);

    prevS = sPos;
    const ds = speed * dt;
    sPos += trainDir * ds;
    totalDist += Math.abs(ds);
    mDist += Math.abs(ds);
    cplContact(dt);   // UPDATE-05: automatic coupling on contact with a standing rake
    checkJunctionCrossing();

    // STAGE 2: leave the yard over the exit ladder; release the track behind the train
    updatePlayerYardExit();
    u7Tick(dt);   // UPDATE-06 Full Duty
    mElapsed += dt;

    if (sPos <= 50 || sPos >= TRACK_LEN - 50) {
      sPos = clamp(sPos, 50, TRACK_LEN - 50);
      if (Math.abs(speed) > 0.5 && !endTriggered) {
        endTriggered = true;
        const endSt = sPos >= TRACK_LEN - 55 ? stations[stations.length - 1] : stations[0];
        const destName = `${endSt.en} (${endSt.stCode === 'JH' ? 'Jharkhand' : 'Bihar'})`;
        msg(`🏁 Journey complete! Welcome to ${destName}. Tap Reverse to head back.`, 6000);
        announce(`Journey complete. Welcome to ${destName}.`);
        if (jOnce('end.' + endSt.idx, modeSession ? 120 : 60, 25)) {
          save.stats.journeys = (save.stats.journeys || 0) + 1;
          save.stats.distKm = (save.stats.distKm || 0) + totalDist / 1000;
          award(modeSession ? 120 : 60, 25, 'Journey complete');
        }
        if (!autoPilot.endless) { jDone = true; jHook('complete'); }
        unlockAch('first');
        evaluateAch();
      }
      speed = 0;
    } else {
      endTriggered = false;
    }

    // UPDATE-01 time model: journey time = simulated seconds; sky = presentation only
    journeySec += dt;
    gameClock += dt * skySpeed() / 60;
    if (gameClock >= 1440) gameClock -= 1440;
    // waiting that the GAME causes (red signal because a platform is occupied,
    // protection hold) is credited to the timetable — never the player's fault
    if (Math.abs(speed) < 0.6) {
      const jnW = nextJunctionAhead();
      const toSigW = jnW ? (jnW.sigS - sPos) * trainDir : 1e9;
      if ((jnW && jnW.aspect === 'r' && jnW._wait && toSigW > -5 && toSigW < 650) || kavachLock) TT.creditSec += dt;
    }
    // v4.3 jumped the CLOCK forward 2-7 min every 45-90 s (unrecoverable). Game
    // events are now rare, and their time cost is granted as timetable allowance.
    delayTimer -= dt;
    if (delayTimer <= 0) {
      delayTimer = rand(180, 320);
      if (Math.random() < 0.45 && Math.abs(speed) > 5) {
        const events = ['Signal failure ahead', 'Level crossing blocked', 'Foggy section — slow running', 'Track maintenance ahead', 'Congestion near station'];
        const ev = events[randi(0, events.length - 1)];
        const addM = randi(1, 3);
        TT.creditSec += addM * 60;
        msg(`ℹ️ ${ev} — control adds +${addM} min allowance to your timetable`, 4200);
        announce(`Attention. ${ev}.`);
      }
    }

    let nearSt = stations[0];
    let nearD = Infinity;
    let nextSt = stations[stations.length - 1];
    let nextD = Infinity;

    stations.forEach(st => {
      const dAbs = Math.abs(sPos - st.s);
      if (dAbs < nearD) {
        nearD = dAbs;
        nearSt = st;
      }
      const fwdDist = (st.s - sPos) * trainDir;
      if (fwdDist >= -20 && fwdDist < nextD) {
        nextD = Math.max(0, fwdDist);
        nextSt = st;
      }

      const holdForOvertake = playerInLoop() && overtakeActive;
      const isBlocked = sameTrackAheadBlocked || holdForOvertake;
      const isGrn = !isBlocked && dAbs < 320;
      const isYel = !isBlocked && dAbs >= 320 && dAbs < 750;
      st.redLampMat.color.setHex(isBlocked || (!isGrn && !isYel) ? 0xff2222 : 0x330000);
      st.yelLampMat.color.setHex(isYel ? 0xfacc15 : 0x332200);
      st.grnLampMat.color.setHex(isGrn ? 0x22ff55 : 0x003311);
    });

    if (nextD > 90 && nextD < 240 && !nextSt.announcedApproach) {
      nextSt.announcedApproach = true;
      if (!CAB || !CAB.caps.pax || CAB.state.announcements) triggerStationPA(nextSt, 'approach');   // I13 Auto PA
    } else if (nextD > 60 && nextD < 200 && Math.abs(speed) > 14 && passedWarnSt !== nextSt.idx) {
      passedWarnSt = nextSt.idx;
      msg(`⚠️ Slow down — ${nextSt.en} (${u6Code(nextSt)}) ahead!`);
    }

    const _tolMiss = stopTol() + 45;
    stations.forEach(st => {
      const sMiss = stopTargetS(st, trainDir) + trainDir * _tolMiss;
      const prevRel = (prevS - sMiss) * trainDir;
      const curRel = (sPos - sMiss) * trainDir;
      if (prevRel <= 0 && curRel > 0 && Math.abs(speed) > 3 && lastStVisited !== st.idx && !u7NoMiss(st)) {
        lastStVisited = st.idx;
        // in multi-stop campaign levels only judged halts matter; free drive penalises every skip
        if (lvlChain) {
          if (lvlChain.stops.some(x => x.st === st.idx && !x.done)) {
            mMiss++;
            score = Math.max(0, score - 25);
            msg(`❌ Skipped judged halt ${st.en}! (-25 pts)`);
          }
        } else {
          mMiss++;
          score = Math.max(0, score - 25);
          msg(`❌ You missed ${st.en}! (-25 pts)`);
        }
      }
    });

    const SSa = updateStopState();
    if (SSa && SSa.inZone && u7StopOk(SSa)) {   // UPDATE-06: held during Full Duty yard work
      const nearSt = SSa.st, nearD = Math.abs(SSa.d);
      const stoppedHere = Math.abs(speed) < 0.4;
      // UPDATE-03 I14: Arrived → exiting → boarding → complete → ready; one exchange per visit id
      if (PAX && stoppedHere && !(PAX.visit && PAX.visit.stIdx === nearSt.idx)) {
        if (PAX.visit) PAX.leave();
        paxArrive(nearSt);
      }
      if (PAX) paxUpdate(dt, stoppedHere, nearSt);
      if (stoppedHere) {
        if (!boardedHere) {
          stopTimer += dt;
          if (stopTimer < 3.0) {
            msg(spec.freight
              ? `📦 Positioning BOXN wagons at ${nearSt.en}…`
              : `🚉 Boarding passengers at ${nearSt.en}…`, 500);
          } else {
            boardedHere = true;
            lastStVisited = nearSt.idx;
            departWindow = PAX ? (PAX.exchangeDone ? 14.0 : 0) : 14.0;   // I14: the departure window opens when the exchange completes
            doorsOpen = true;
            const hhA = String(Math.floor(gameClock / 60) % 24).padStart(2, '0');
            const mmA = String(Math.floor(gameClock % 60)).padStart(2, '0');
            nearSt.arrTime = `${hhA}:${mmA}`;
            updateCabDeskUI();
            playChime();
            missionStopEvent(nearSt.idx, nearD);

            if (REGIONAL_RUN && !regionalDone && (nearSt.id === regionalDestId || (nearSt.idx === stations.length - 1 && !regionalDestId))) {
              regionalDone = true;
              score += 300;
              jDone = true; jHook('complete');   // I17: nothing left to resume
              const oSt = stations[0], dSt = nearSt;
              msg(`🎉 Regional journey complete: ${oSt.en} → ${dSt.en}! +300 pts · Pause → menu to plan another route`, 6500);
              announce(`Regional journey complete. Welcome to ${dSt.en}, ${dSt.stCode === 'JH' ? 'Jharkhand' : 'Bihar'}.`);
            }

            {
              const row = TT.byIdx.get(nearSt.idx);
              if (row && row.arr != null) {
                const lateBy = ttNow() - (TT.start + row.arr) - TT.creditSec / 60;
                row.actual = ttNow();
                delayMin = Math.max(0, Math.round(lateBy));
                const tol = TT_MODES[TT.mode].tolMin;
                if (PAX && !PAX.freight) { const SD = window.BR3D_U3_DATA.passengerDemand.satisfaction; PAX.adjust(lateBy <= tol ? SD.onTime : SD.late, 'punctuality'); }
                if (lateBy <= tol) {
                  score += 100;
                  msg(lateBy < -1.5 ? `✅ Early at ${nearSt.en} (${Math.round(-lateBy)} min) — wait for departure time. +100 pts` : `✅ On time at ${nearSt.en}! +100 pts`);
                } else {
                  msg(`🕒 Arrived ${Math.round(lateBy)} min late at ${nearSt.en}`);
                }
              }
            }

            // I14: the passenger / cargo exchange itself runs in paxUpdate (gameplay/PassengerManager.js)
            if (!spec.freight && (!CAB || CAB.state.announcements)) {
              triggerStationPA(nearSt, 'arrive');
              if (PAX && CAB) PAX.adjust(window.BR3D_U3_DATA.cabControls.climate.announceBonus, 'announcements');   // informed passengers
            }
            jemArrival = { idx: nearSt.idx, bio: nearSt.bio };
          }
        } else if (departWindow > 0) {
          departWindow -= dt;
        }
      }
    } else {
      if (boardedHere && departWindow > 0 && Math.abs(speed) > 2) {
        score += 50;
        msg('⏱ On-time departure bonus! +50 pts');
      }
      if (PAX && PAX.visit) {   // left the platform: close the visit (left-behind / over-carried if early)
        const st0 = stations[PAX.visit.stIdx] || { en: PAX.visit.stName };
        paxPay(PAX.leave(), st0);
        jHook('departed', { st: st0.idx });
      }
      stopTimer = 0;
      boardedHere = false;
      departWindow = 0;
    }

    updateTrainAudio(dt);
    try { cabFrame(dt, spec); } catch (e) { if (!cabFrame._err) { cabFrame._err = true; console.warn('[cab] frame failed', e); } }
    if (running && jId && !jDone) { if (jPendingStart) { jPendingStart = false; jHook('start'); } else jHook('tick'); }
    checkMissionStep(dt);

    // hand-off to the per-frame HUD layer (throttled, change-detected)
    _hudNextSt = stopState ? stopState.st : nextSt; _hudNextD = stopState ? Math.max(0, stopState.d) : nextD; _hudNearD = nearD; _hudBlocked = sameTrackAheadBlocked;
  }

  // ---- UPDATE-01 timetable generator + punctuality ----
  function buildTimetable(startIdx, dir, destIdx) {
    TT.rows = []; TT.byIdx.clear(); TT.creditSec = 0; TT.eta = null; TT.etaAt = -1;
    journeySec = 0;
    TT.dir = dir; TT.startIdx = startIdx; TT.destIdx = destIdx; TT.mode = ttMode();
    TT.start = Math.floor(gameClock);
    _ttStS = stations.map(st => st.s);
    SCHED = stations.map(() => null);
    const M = TT_MODES[TT.mode], spec = TRAINS[currentTrainId];
    let t = 60; // departure: one minute after the journey starts
    let sPrev = sPos;
    const r0 = { idx: startIdx, arr: null, dep: t / 60 };
    TT.rows.push(r0); TT.byIdx.set(startIdx, r0);
    for (let i = startIdx + dir; dir > 0 ? i <= destIdx : i >= destIdx; i += dir) {
      const st = stations[i];
      if (!st) break;
      const sStop = stopTargetS(st, dir, null);
      const run = runTimeSec(sPrev, sStop, 0, spec, M.pace, true);
      t += run * (1 + M.pct) + M.legPad;
      const row = { idx: i, arr: t / 60, dep: (t + M.dwell) / 60, run: Math.round(run) };
      t += M.dwell;
      TT.rows.push(row); TT.byIdx.set(i, row);
      SCHED[i] = row.arr;
      sPrev = sStop;
    }
  }
  // next stop in the direction of travel that has not been served yet
  function ttNextRow() {
    for (const r of TT.rows) {
      if (r.arr == null || r.actual != null) continue;
      const st = stations[r.idx];
      if ((stopTargetS(st, trainDir, null) - sPos) * trainDir > -40) return r;
    }
    return null;
  }
  function ttPunctuality() {
    const q = ttPunctuality0();
    if (PAX && PAX.phase === 'departed' && q.code !== 'arr' && q.code !== 'exit' && q.code !== 'board' && q.code !== 'done' && q.code !== 'ready') {
      q.base = q.code; q.code = 'dep'; q.text = `🚆 DEPARTED${PAX.departedSt ? ' ' + PAX.departedSt : ''}`;
    }
    return q;
  }
  function ttPunctuality0() {
    const out = { code: 'ok', text: '⏱ On time', row: null, st: null, eta: null, lateMin: 0 };
    // at a platform: ARRIVED → BOARDING → READY FOR DEPARTURE
    const here = stopState && stopState.st && stopState.inZone && Math.abs(speed) < 0.4 ? stopState.st : null;
    const ph = PAX ? PAX.phase : null, fr = !!(PAX && PAX.freight);
    if (here && (stopTimer > 0 || boardedHere || (PAX && PAX.visit))) {
      const row = TT.byIdx.get(here.idx);
      out.row = row && row.arr != null ? row : null; out.st = here;
      if (PAX && PAX.visit && !PAX.exchangeDone) {   // I14 exchange states
        if (ph === 'exiting') { out.code = 'exit'; out.text = fr ? '📦 UNLOADING' : '🚶 PASSENGERS EXITING'; }
        else if (ph === 'boarding') { out.code = 'board'; out.text = fr ? '📦 LOADING' : '🚶 PASSENGERS BOARDING'; }
        else { out.code = 'arr'; out.text = '🟦 ARRIVED'; }
      } else if (PAX && ph === 'complete') { out.code = 'done'; out.text = fr ? '✅ LOADING COMPLETE' : '✅ BOARDING COMPLETE'; }
      else if (!PAX && !boardedHere) {
        if (stopTimer < 1.2) { out.code = 'arr'; out.text = '🟦 ARRIVED'; }
        else { out.code = 'board'; out.text = '🚶 BOARDING'; }
      } else {
        const depAt = row ? TT.start + row.dep + TT.creditSec / 60 : 0;
        const wait = row ? depAt - ttNow() : 0;
        out.code = 'ready';
        out.text = wait > 0.5 ? `🟢 READY · dep ${fmtHM(depAt)}` : '🟢 READY FOR DEPARTURE';
      }
      return out;
    }
    const row = ttNextRow();
    if (!row) return out;
    const st = stations[row.idx];
    out.row = row; out.st = st;
    // ETA refreshed at 2 Hz (same kinematic model as the timetable)
    if (journeySec - TT.etaAt > 0.5 || TT.etaRow !== row) {
      TT.etaAt = journeySec; TT.etaRow = row;
      const spec = TRAINS[currentTrainId], M = TT_MODES[TT.mode];
      TT.eta = ttNow() + runTimeSec(sPos, stopTargetS(st, trainDir, null), Math.abs(speed), spec, M.pace, true) / 60;
    }
    out.eta = TT.eta;
    const sched = TT.start + row.arr + TT.creditSec / 60;
    const lateMin = out.eta - sched;
    out.lateMin = lateMin;
    if (ttNow() > sched + 0.25) { out.code = 'late'; out.text = `🔴 DELAYED ${Math.max(1, Math.round(ttNow() - sched))}m`; }
    else if (lateMin > 0.75) { out.code = 'exp'; out.text = `🟠 EXPECTED DELAY ${Math.max(1, Math.round(lateMin))}m`; }
    else if (lateMin < -2) { out.code = 'early'; out.text = `🔵 EARLY ${Math.round(-lateMin)}m`; }
    else { out.code = 'ok'; out.text = '🟢 ON TIME'; }
    return out;
  }

  // ---- HUD DOM layer: batched at 10 Hz, touched only when a value changes ----
  const _hudCache = Object.create(null);
  function _setTxt(id, val) {
    if (_hudCache[id] === val) return;
    _hudCache[id] = val;
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }
  function _setStyleW(id, val) {
    if (_hudCache['w:' + id] === val) return;
    _hudCache['w:' + id] = val;
    const el = document.getElementById(id);
    if (el) el.style.width = val;
  }
  let _hudNextSt = null, _hudNextD = 0, _hudNearD = Infinity, _hudBlocked = false;
  function updateHud() {
    const spec = TRAINS[currentTrainId];
    const MAXF = spec.max;
    const nextSt = _hudNextSt || stations[0];
    const nextD = _hudNextD, nearD = _hudNearD;

    _setTxt('nextStName', `${nextSt.en} (${nextSt.hi}) · ${u6Code(nextSt)}`);
    _setTxt('nextStDist', `${Math.round(nextD)} m`);
    updateStopMarker();
    updateStopPanel(spec);
    _setStyleW('routeProg', `${clamp((sPos / TRACK_LEN) * 100, 0, 100)}%`);

    _setTxt('hudScore', `⭐ ${score}`);
    if (PAX && PAX.trainId) { _setTxt('hudPass', window.BR3D_GAMEPLAY.PassengerVisuals.pillText(PAX)); if (PAXV) PAXV.render(); }
    else _setTxt('hudPass', spec.freight ? '📦 0 t' : '🧍 0');
    _setTxt('hudDist', `🛤️ ${(totalDist / 1000).toFixed(1)} km`);

    _setTxt('zonePill', `📍 ${landscapeAt(sPos).name}`);
    const blkNum = Math.floor(sPos / 1200) + 1;
    _setTxt('trackLinePill', playerYard ? `🛤️ ${playerYard.st.en} · Track ${playerYard.no}` : `🛤️ Main line · B${blkNum}`);
    {
      const jnH = nextJunctionAhead();
      const rpH = document.getElementById('routeInfoPill');
      if (jnH && running && (jnH.sigS - sPos) * trainDir < 4000) {
        const relH = Math.max(0, Math.round((jnH.sigS - sPos) * trainDir));
        const want = wantedTrack(jnH);
        const granted = playerGrant && playerGrant.jn === jnH;
        const dTxt = relH < 1000 ? relH + ' m' : (relH / 1000).toFixed(1) + ' km';
        const txt = granted ? `🛤️ ${jnH.st.en}: Track ${want} ✓ · ${dTxt}`
          : (jnH._wait ? `🔴 Track ${want}: ${jnH._wait.replace(/^Track \d+ /, '')} · ${dTxt}` : `🛤️ ${jnH.st.en}: Track ${want} · ${dTxt}`);
        _setTxt('routeInfoPill', txt);
        if (rpH) { rpH.classList.remove('hidden'); rpH.classList.toggle('warn', !granted && !!jnH._wait); }
      } else if (rpH) rpH.classList.add('hidden');
    }
    const psrKmh = psrNowKmh(nearD);
    _setTxt('psrPill', `🪧 PSR: ${psrKmh}${cabSpeedWarn ? ' ⚠' : ''}`);
    { const pp = document.getElementById('psrPill'); if (pp && pp.classList.contains('warn') !== cabSpeedWarn) pp.classList.toggle('warn', cabSpeedWarn); }

    const kmh = Math.round(Math.abs(speed) * 3.6);
    _setTxt('spdVal', speed < -0.2 ? `R${kmh}` : `${kmh}`);
    {
      const cb = document.getElementById('cruiseBadge');
      if (cb) {
        cb.classList.toggle('hidden', !cruiseOn);
        if (cruiseOn) _setTxt('cruiseBadge', `Ⓢ HOLD ${cruiseKmh}`);
      }
      // UPDATE-01 (I04): active controller + Throttle % · Target · Current
      const ac = activeController();
      const thrP = Math.round(clamp(ac === 'assist' ? assistPct : throttleNotch / 8, 0, 1) * 100);
      const tgt = ac === 'assist' ? (assistPct > 0 ? Math.round(assistPct * MAXF * 3.6) : null) : ac === 'cruise' ? cruiseKmh : null;
      const modeLbl = ac === 'assist' ? 'ASSISTED' : ac === 'cruise' ? 'CRUISE' : ac === 'auto' ? 'AUTOPILOT' : 'MANUAL';
      _setTxt('drvLine', `${modeLbl} · Thr ${thrP}%
Tgt ${tgt === null ? (ac === 'assist' ? 'coast' : '—') : tgt} · Cur ${kmh} km/h`);
      emgPanelPaint(false);
    }
    _setStyleW('spdFill', `${clamp((Math.abs(speed) / MAXF) * 100, 0, 100)}%`);

    const amps = (brakeNotch > 0 || emgBrake) && Math.abs(speed) > 2
      ? -Math.round((brakeNotch / 5) * 320)
      : (pantoRaised ? Math.round((throttleNotch / 8) * (spec.freight ? 780 : 640)) : 0);
    _setTxt('bpVal', `${brakePipeBar.toFixed(1)} bar · ${amps}A`);

    const isDiesel = !!spec.diesel;
    _setTxt('tagOhe', isDiesel ? 'DIESEL' : (pantoRaised ? '25kV' : '0kV'));
    {
      const el = document.getElementById('tagOhe');
      if (el) el.className = 'ir-tag ' + (isDiesel || pantoRaised ? 'on' : 'warn');
    }

    _setTxt('tagPanto', isDiesel ? 'ALCO/WP' : (pantoRaised ? 'PANTO' : 'DOWN'));
    {
      const el = document.getElementById('tagPanto');
      if (el) el.className = 'ir-tag ' + (isDiesel || pantoRaised ? 'on' : 'warn');
    }

    const holdOvertake = playerInLoop() && overtakeActive;
    const _jnS = nextJunctionAhead();
    const sigRed = _hudBlocked || holdOvertake || (_jnS && _jnS.aspect === 'r' && (_jnS.sigS - sPos) * trainDir < 1500);
    const sigGreen = !sigRed && nextD < 320;
    const sigDoubleYel = !sigRed && nextD >= 320 && nextD < 750;
    const sigTxt = sigRed ? 'RED' : (sigGreen ? 'GRN' : (sigDoubleYel ? 'YY' : 'YEL'));
    _setTxt('tagSig', sigTxt);
    {
      const el = document.getElementById('tagSig');
      if (el) el.className = 'ir-tag ' + (sigRed ? 'warn' : (sigGreen ? 'on' : ''));
    }

    syncLevers();
    updateSignalPanel();
    { const bc = document.getElementById('btnCruise'); if (bc) bc.classList.toggle('on', cruiseOn); }
    _setTxt('kavSig', sigTxt);
    _setTxt('kavMa', `MA: ${sigRed ? '0m' : Math.round(nextD) + 'm'}`);
    _setTxt('kavComfort', `☕ ${Math.round(comfortScore)}%`);

    const stEarned = totalStarsEarned();
    const rankName = stEarned >= 60 ? 'Vande Pilot' : stEarned >= 30 ? 'Sr. Pilot' : stEarned >= 10 ? 'Goods Pilot' : 'ALP';
    _setTxt('rankPill', `🎖️ ${rankName}`);

    _setTxt('clkTime', `🕐 ${fmtHM(ttNow())}`);
    {
      const P = ttPunctuality();
      _setTxt('clkNext', P.row ? `📋 ${P.st.en} · Sch ${fmtHM(TT.start + P.row.arr)}${P.eta != null ? ' · Est ' + fmtHM(P.eta) : ''}` : `📋 ${nextSt.en}`);
      _setTxt('clkStatus', P.text);
      const el = document.getElementById('clkStatus');
      if (el && el.dataset.st !== P.code) {
        el.dataset.st = P.code;
        el.className = 'tt-' + P.code;
      }
    }

    if (activeMission === null) {
      const destSt = stations[freeDestIdx] || stations[stations.length - 1];
      _setTxt('mTitle', `🚂 To ${destSt.en} (${destSt.stCode})`);
      _setTxt('mDesc', 'Stop at stations for PA announcements & boarding.');
      _setStyleW('mBarFill', `${clamp((sPos / TRACK_LEN) * 100, 0, 100)}%`);
      _setTxt('mMeta', `${spec.ico} ${spec.name} · ${energyKwh.toFixed(1)} kWh`);
    }
  }

  // =========================================================================
  // 13. 8 CAMERAS, MINIMAP & BIG MAP RENDERING
  // =========================================================================
  // preallocated camera scratch (no per-frame allocations in the hot path)
  const _camP = new THREE.Vector3(), _camT = new THREE.Vector3(), _camR = new THREE.Vector3();
  const _camFwd = new THREE.Vector3(), _camD1 = new THREE.Vector3(), _camL1 = new THREE.Vector3();
  const _camShake = new THREE.Vector3();
  const _camRay = new THREE.Ray(), _camDir = new THREE.Vector3(), _camHit = new THREE.Vector3();
  // Pull the desired camera position IN FRONT of any registered station blocker
  // (FOB deck/stairs) whose box intersects the look→camera segment. The camera
  // then sits between the structure and the train — the structure falls behind
  // the view instead of cutting the frame in half.
  function avoidCamBlockers(look, desired, segLen) {
    if (_camBoxesDirty) collectCamBoxes();
    if (!_camBoxList.length) return;
    _camDir.subVectors(desired, look);
    if (_camDir.lengthSq() < 1) return;
    _camDir.normalize();
    _camRay.set(look, _camDir);
    let tHit = Infinity;
    for (let i = 0; i < _camBoxList.length; i++) {
      const b = _camBoxList[i];
      // cheap reject: boxes far off the train's vicinity don't matter this frame
      if (b.distanceToPoint(look) > segLen + 30) continue;
      if (_camRay.intersectBox(b, _camHit)) {
        const t = _camHit.distanceTo(look) / segLen;
        if (t > 0.03 && t < tHit) tHit = t;
      }
    }
    if (tHit < 1) {
      const keep = Math.max(0.14, tHit * 0.82);
      desired.copy(look).addScaledVector(_camDir, segLen * keep);
      if (desired.y < look.y + 2.0) desired.y = look.y + 2.0; // never duck below the roof line
    }
  }
  const _camAnchor = new THREE.Vector3(); let _camAnchorSet = false;
  function camVib() { return save.reducedMotion ? 0 : clamp((typeof save.vibration === 'number' ? save.vibration : 10) / 100, 0, 1); }
  let updateCamera = function (dt, sNow) {
    const p = _camP, t = _camT, r = _camR;
    getPointRight(sNow === undefined ? sPos : sNow, p, t, r);
    p.addScaledVector(r, playerSideOff);
    p.y += RIDE_Y;   // UPDATE-01: camera anchors ride with the train
    const fwd = _camFwd.copy(t).multiplyScalar(trainDir);
    // TELEPORT SNAP: after jumps (teleport, reset-to-station, reroute) glide
    // would take seconds at low fps and leave the camera staring at empty
    // terrain; snap instantly instead. Normal driving never moves 250 m/frame.
    let camSnap = false;
    if (!_camAnchorSet || p.distanceTo(_camAnchor) > 250) {
      camSnap = true;
      _camAnchorSet = true;
      tracksideSet = false;
    }
    _camAnchor.copy(p);
    const k = camSnap ? 1 : 1 - Math.exp(-dt * 3);

    {
      // keep the tight shadow frustum centred slightly ahead of the train, texel-snapped to avoid shimmering
      const sc = sunLight.shadow.camera;
      const texel = (sc.right - sc.left) / sunLight.shadow.mapSize.x;
      const cxs = Math.round((p.x + fwd.x * 22) / texel) * texel;
      const czs = Math.round((p.z + fwd.z * 22) / texel) * texel;
      sunLight.target.position.set(cxs, 0, czs);
      sunLight.position.set(cxs + sunDir.x * 600, Math.max(60, sunDir.y * 600), czs + sunDir.z * 600);
      sunLight.target.updateMatrixWorld();
    }

    if (!running) {
      orbitAngle += dt * 0.25;
      const desired = _camD1.set(
        p.x + Math.cos(orbitAngle) * 46,
        15.5,
        p.z + Math.sin(orbitAngle) * 46
      );
      camPos.lerp(desired, k);
      camLook.lerp(_camL1.copy(p).add(_camShake.set(0, 3, 0)), k);
      camera.fov = 56;
      camera.updateProjectionMatrix();
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      return;
    }

    const spec = TRAINS[currentTrainId];
    const spdRatio = clamp(Math.abs(speed) / spec.max, 0, 1);

    if (camMode === 0) {
      // Station boarding cam: LOW over the track centre (6.2 m, under the FOB
      // deck underside at 6.43 m). The old "lift to 13.2 m" looked DOWN onto
      // the 21.5 m footbridge slab and put it mid-frame (user screenshot);
      // geometrically no behind-the-train position can exclude a structure
      // ahead of the loco from a 58° FOV — but from below it becomes a thin
      // top band and the platform canopies frame the view instead.
      let stNear = null, stDist = Infinity;
      for (const st of stations) { const dd = Math.abs(sPos - st.s); if (dd < stDist) { stDist = dd; stNear = st; } }
      const wSt = stNear
        ? clamp(1 - stDist / Math.max(60, stNear.p1 * 0.9), 0, 1) * clamp(1 - Math.abs(speed) / 28, 0, 1)
        : 0;
      let camY = 11 - 5.4 * wSt;      // 11 → 5.6 in the boarding zone (under canopy fascia, coach side in view)
      const camDist = 26 - 4 * wSt;   // 26 → 22 m follow
      const lookY = 3.2 - 0.4 * wSt;  // keep the canopy band at the top edge, train dominates
      // road-overbridge arches genuinely span the track — keep the lift for them
      for (const rs of robSites) {
        if (Math.abs(sPos - rs) < 70) { camY = Math.max(camY, 12.4); break; }
      }
      const desired = _camD1.copy(p).addScaledVector(fwd, -camDist).add(_camShake.set(0, camY, 0));
      const look = _camL1.copy(p).addScaledVector(fwd, 18).add(_camShake.set(0, lookY, 0));
      avoidCamBlockers(look, desired, camDist);
      camPos.lerp(desired, k);
      camLook.lerp(look, k);
      camera.fov = 58 + spdRatio * 9;
    } else if (camMode === 1) {
      // seated cab eye inside the 3D shell: console, displays, pillars and roof edge in view
      const shake = spdRatio * 0.035 * camVib();
      const _cv = cabView();   // UPDATE-02 I09: per-family cab eye in loco coordinates
      const desired = _cv
        ? vehLocalToWorld(0, sNow === undefined ? sPos : sNow, _cv.p[0], _cv.p[1], _cv.p[2], _camD1).add(_camShake.set(Math.sin(simTime * 27) * shake, Math.cos(simTime * 33) * shake, 0))
        : _camD1.copy(p).addScaledVector(fwd, 5.6).add(_camShake.set(
        Math.sin(simTime * 27) * shake,
        3.42 + Math.cos(simTime * 33) * shake,
        0
      ));
      const look = _cv ? vehLocalToWorld(0, sNow === undefined ? sPos : sNow, _cv.l[0], _cv.l[1], _cv.l[2], _camL1) : _camL1.copy(p).addScaledVector(fwd, 65).add(_camShake.set(0, 2.9, 0));
      camPos.copy(desired);
      camLook.copy(look);
      camera.fov = 62 + spdRatio * 10;
    } else if (camMode === 2) {
      const desired = _camD1.copy(p).addScaledVector(fwd, 9.6).add(_camShake.set(0, 1.7, 0));
      const look = _camL1.copy(p).addScaledVector(fwd, 55).add(_camShake.set(0, 1.8, 0));
      camPos.copy(desired);
      camLook.copy(look);
      camera.fov = 60 + spdRatio * 7;
    } else if (camMode === 3) {
      if (!tracksideSet || tracksideAnchor.distanceTo(p) > 150) {
        tracksideAnchor.copy(p).addScaledVector(fwd, 48).addScaledVector(r, 12).add(_camShake.set(0, 3.6, 0));
        tracksideSet = true;
      }
      camPos.lerp(tracksideAnchor, k);
      camLook.lerp(_camL1.copy(p).add(_camShake.set(0, 2.5, 0)), k * 2);
      camera.fov = 54;
    } else if (camMode === 4) {
      const desired = _camD1.copy(p).addScaledVector(fwd, -36).add(_camShake.set(0, 115, 0));
      camPos.lerp(desired, k);
      camLook.lerp(p, k);
      camera.fov = 55;
    } else if (camMode === 5) {
      orbitAngle += dt * 0.45;
      const desired = _camD1.set(
        p.x + Math.cos(orbitAngle) * 24,
        9.5,
        p.z + Math.sin(orbitAngle) * 24
      );
      camPos.lerp(desired, k);
      camLook.lerp(_camL1.copy(p).add(_camShake.set(0, 2.8, 0)), k);
      camera.fov = 56;
    } else if (camMode === 6) {
      const desired = _camD1.copy(p).addScaledVector(fwd, 38).addScaledVector(r, 24).add(_camShake.set(0, 16, 0));
      camPos.lerp(desired, k);
      camLook.lerp(_camL1.copy(p).add(_camShake.set(0, 2.5, 0)), k);
      camera.fov = 56;
    } else {
      // clear of the coach body (half-width 1.45 m + margin), looking along the flank
      const desired = _camD1.copy(p).addScaledVector(fwd, -16).addScaledVector(r, 3.1).add(_camShake.set(0, 3.15, 0));
      const look = _camL1.copy(p).addScaledVector(fwd, 26).addScaledVector(r, 6.5).add(_camShake.set(0, 2.2, 0));
      camPos.copy(desired);
      camLook.copy(look);
      camera.fov = 60;
    }
    // speed shake: subtle high-frequency vibration that grows with speed.
    // UPDATE-01 (I05): scaled by the Camera vibration setting (0–100 %, default
    // 10 %; 100 % = the v4.3 amplitude) and fully off with Reduced motion.
    const spdShake = spdRatio * spdRatio * 0.13 * camVib() + (save.reducedMotion ? 0 : cplJolt * Math.min(1, cplJolt * 5));   // + UPDATE-05 coupling jolt
    camera.position.copy(camPos).add(_camShake.set(
      Math.sin(simTime * 43.0) * spdShake,
      Math.sin(simTime * 37.0) * spdShake * 0.6,
      Math.cos(simTime * 41.0) * spdShake * 0.8
    ));
    camera.lookAt(camLook);
  }

  function rebuildMapSamples() {
    mapSamples.length = 0;
    minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
    for (let i = 0; i <= 900; i++) {
      const pt = routeCurve.getPointAt(i / 900);
      mapSamples.push(pt);
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }
  }

  const _mapPt = new THREE.Vector3();
  function drawMapCanvas(cvs, showLabels, sNow) {
    const ctx = cvs.getContext('2d');
    const w = cvs.width, h = cvs.height;
    ctx.clearRect(0, 0, w, h);

    const pad = showLabels ? 36 : 20;
    const span = Math.max(maxX - minX, maxZ - minZ, 100);
    const scale = (w - pad * 2) / span;
    const toX = (x) => pad + (x - minX) * scale;
    const toY = (z) => pad + (z - minZ) * scale;
    // STAGE 3: the rest of the network, faint, so junctions/branches read correctly
    if (showLabels) {
      ctx.strokeStyle = 'rgba(148,163,184,0.28)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      NET_EDGES.forEach(([a, b]) => {
        if (!WORLD_LAYOUT.has(a) || !WORLD_LAYOUT.has(b)) return;
        const pa = netWorldPos(a), pb = netWorldPos(b);
        ctx.moveTo(toX(pa.x), toY(pa.z)); ctx.lineTo(toX(pb.x), toY(pb.z));
      });
      ctx.stroke();
    }

    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = showLabels ? 4 : 3;
    ctx.beginPath();
    mapSamples.forEach((pt, i) => {
      const mx = toX(pt.x), my = toY(pt.z);
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.stroke();

    stations.forEach((st, idx) => {
      const sx = toX(st.pos.x), sy = toY(st.pos.z);
      ctx.fillStyle = st.term ? '#f97316' : '#ffd94d';
      ctx.beginPath();
      ctx.arc(sx, sy, showLabels ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (showLabels && (st.term || idx % 2 === 0)) {
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText(st.en, sx + 7, sy + 3);
      }
    });

    aiTrains.forEach(ai => {
      const ap = routeCurve.getPointAt(clamp(ai.s / TRACK_LEN, 0, 1), _mapPt);
      ctx.fillStyle = '#f87171';
      ctx.beginPath();
      ctx.arc(toX(ap.x), toY(ap.z), showLabels ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fill();
    });

    const pp = routeCurve.getPointAt(clamp((sNow === undefined ? sPos : sNow) / TRACK_LEN, 0, 1), _mapPt);
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(toX(pp.x), toY(pp.z), showLabels ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // =========================================================================
  // STAGE 3 — ROTATING ROUTE MINIMAP (heading-up). Shows the line ahead with
  // its real curvature, other nearby parts of the route, numbered yard tracks
  // (zooms in automatically on the approach to a station), the route set for
  // the player (orange), occupied tracks (red), signals ahead with their
  // aspect, tunnels, other trains, and the player's own train.
  // Lateral offsets (tracks, trains) are drawn exaggerated by `k` so parallel
  // tracks 5.2 m apart separate on a 100 px map; centrelines stay true.
  // =========================================================================
  const MMV = { zoom: 20, lastT: 0 };
  let _mmPts = null, _mmKey = '';
  const _mmP = new THREE.Vector3(), _mmT = new THREE.Vector3(), _mmR = new THREE.Vector3();
  function mmRoutePts() {
    const key = routeNodes.join('>') + '|' + Math.round(TRACK_LEN);
    if (_mmPts && key === _mmKey) return _mmPts;
    const n = Math.ceil(TRACK_LEN / 60) + 1, a = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { getPointRight(Math.min(TRACK_LEN, i * 60), _mmP, _mmT, _mmR); a[i * 2] = _mmP.x; a[i * 2 + 1] = _mmP.z; }
    _mmKey = key; return (_mmPts = a);
  }
  function mmNextStation(sNow) {
    let best = null, bd = Infinity;
    for (const st of stations) {
      const Y = st.yard; if (!Y) continue;
      const rel = (st.s - sNow) * trainDir;
      if (rel > -Y.Emax && rel < bd) { bd = rel; best = st; }
    }
    return best ? { st: best, rel: bd } : null;
  }
  function drawRouteMinimap(cvs, sNow) {
    const ctx = cvs.getContext('2d');
    const W = cvs.width, H = cvs.height, U = 120, sc = W / U;   // logical 120×120 units
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    const cx = U / 2, cy = U * 0.70;
    // zoom: close in on the approach to / inside a yard, wide on open line
    const ns = mmNextStation(sNow);
    const nearYard = ns && ns.rel < ns.st.yard.Emax + 900;
    const zT = nearYard ? 4.2 : 19;
    const now = performance.now(), dtm = Math.min(0.5, (now - (MMV.lastT || now)) / 1000); MMV.lastT = now;
    MMV.zoom += (zT - MMV.zoom) * Math.min(1, dtm * 2.2);
    const zoom = MMV.zoom, k = clamp(zoom * 0.95, 1, 7);
    getPointRight(sNow, _mmP, _mmT, _mmR);
    const px = _mmP.x, pz = _mmP.z;
    const fx = _mmT.x * trainDir, fz = _mmT.z * trainDir, rx = _mmR.x * trainDir, rz = _mmR.z * trainDir;
    const X = (x, z) => cx + ((x - px) * rx + (z - pz) * rz) / zoom;
    const Yc = (x, z) => cy - ((x - px) * fx + (z - pz) * fz) / zoom;
    const reach = U * 1.15 * zoom;
    // background + range ring
    ctx.fillStyle = 'rgba(6,16,34,0.92)'; ctx.fillRect(0, 0, U, U);
    // 1) other parts of the route that pass nearby (true geometry, faint)
    const pts = mmRoutePts();
    ctx.strokeStyle = 'rgba(148,163,184,0.35)'; ctx.lineWidth = 1.4; ctx.beginPath();
    let pen = false;
    for (let i = 0; i < pts.length / 2; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      const dx = x - px, dz = z - pz;
      if (dx * dx + dz * dz > reach * reach || Math.abs(i * 60 - sNow) < reach * 1.2) { pen = false; continue; }
      const sx = X(x, z), sy = Yc(x, z);
      if (pen) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); pen = true; }
    }
    ctx.stroke();
    // 2) sample the line around the train once; every lane reuses the samples
    const back = (U - cy + 8) * zoom, ahead = (cy + 8) * zoom * 1.25;
    const step = Math.max(6, zoom * 2.2);
    const S = [], SP = [];
    for (let d = -back; d <= ahead; d += step) {
      const sv = clamp(sNow + trainDir * d, 0, TRACK_LEN);
      getPointRight(sv, _mmP, _mmT, _mmR);
      S.push(sv); SP.push(_mmP.x, _mmP.z, _mmR.x, _mmR.z);
    }
    const lanePt = (i, off) => { const b = i * 4, x = SP[b] + SP[b + 2] * off * k, z = SP[b + 1] + SP[b + 3] * off * k; return [X(x, z), Yc(x, z)]; };
    // tunnels: dark band under the line
    RELIEF.forEach(R => {
      if (R.kind !== 'tunnel') return;
      ctx.strokeStyle = '#c2843c'; ctx.lineWidth = Math.max(7, 22 * k / zoom); ctx.lineCap = 'butt';
      ctx.beginPath(); let on = false;
      for (let i = 0; i < S.length; i++) {
        if (S[i] < R.s0 || S[i] > R.s1) { on = false; continue; }
        const [a, b] = lanePt(i, RELIEF_C);
        if (on) ctx.lineTo(a, b); else { ctx.moveTo(a, b); on = true; }
      }
      ctx.stroke();
      // "T1" tag beside the bore
      const mid = (R.s0 + R.s1) / 2, rel = (mid - sNow) * trainDir;
      if (rel > -back && rel < ahead) {
        getPointRight(mid, _mmP, _mmT, _mmR);
        const o = RELIEF_C + 30 * k;
        const tx = X(_mmP.x + _mmR.x * o, _mmP.z + _mmR.z * o), ty = Yc(_mmP.x + _mmR.x * o, _mmP.z + _mmR.z * o);
        ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 6px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('T' + R.no, clamp(tx, 6, U - 6), clamp(ty, 14, U - 6));
      }
    });
    // 3) tracks: both mains everywhere, yard tracks where they physically exist
    const grantSt = playerGrant ? playerGrant.jn.st : null, grantNo = playerGrant ? playerGrant.no : 0;
    const yardSt = playerYard ? playerYard.st : null, yardNo = playerYard ? playerYard.no : 0;
    YARD_OFFS.forEach(off => {
      const isMain = mainOf(off) !== null && Math.abs(off - mainOf(off)) < 0.01;
      ctx.lineCap = 'round';
      ctx.beginPath(); let on = false, startI = -1;
      const segs = [];
      for (let i = 0; i < S.length; i++) {
        const act = isMain || laneActiveAt(off, S[i]);
        if (!act) { if (on) segs.push([startI, i - 1]); on = false; continue; }
        if (!on) { startI = i; on = true; }
      }
      if (on) segs.push([startI, S.length - 1]);
      segs.forEach(([a, b]) => {
        // colour: route set for the player = orange, occupied = red
        const st = stationZoneAt(S[Math.round((a + b) / 2)], 0);
        let col = isMain ? '#93c5fd' : '#64748b', w = isMain ? 1.6 : 1.2;
        if (st && st.yard) {
          const no = st.yard.offs.findIndex(o => Math.abs(o - off) < 0.01) + 1;
          if (no > 0 && st.yard.occ && st.yard.occ[no] && !(yardSt === st && yardNo === no)) col = '#ef4444';
          if (no > 0 && ((grantSt === st && grantNo === no) || (yardSt === st && yardNo === no))) { col = '#fb923c'; w = 2.2; }
        }
        ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
        for (let i = a; i <= b; i++) { const [x, y] = lanePt(i, off); if (i === a) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        // ladder: lead the yard track back onto its main
        if (!isMain) {
          const m = off < (MAIN_UP + MAIN_DN) / 2 ? MAIN_DN : MAIN_UP;
          const L = pathLen(Math.abs(off - m));
          [[a, -1], [b, 1]].forEach(([i, side]) => {
            if (corrOwnedAt(off, S[i], step * 2.5) || !stationZoneAt(S[i], 40)) return;   // corridor ends draw their own pieces
            const sEnd = S[i] + side * trainDir * L;
            getPointRight(clamp(sEnd, 0, TRACK_LEN), _mmP, _mmT, _mmR);
            const [x0, y0] = lanePt(i, off);
            const x1 = X(_mmP.x + _mmR.x * m * k, _mmP.z + _mmR.z * m * k), y1 = Yc(_mmP.x + _mmR.x * m * k, _mmP.z + _mmR.z * m * k);
            ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
          });
        }
        ctx.stroke();
      });
    });
    // 3b) UPDATE-01 corridor slews, rejoins and branches (same plan as the 3D track)
    ctx.lineCap = 'round';
    CORR.pieces.forEach(pc => {
      const p0 = pc.pts[0], p1 = pc.pts[pc.pts.length - 1];
      const r0 = (p0.s - sNow) * trainDir, r1 = (p1.s - sNow) * trainDir;
      if (Math.max(r0, r1) < -back - 50 || Math.min(r0, r1) > ahead + 50) return;
      ctx.strokeStyle = pc.elec ? '#64748b' : '#a8a29e'; ctx.lineWidth = pc.elec ? 1.2 : 1.0;
      ctx.beginPath();
      for (let i = 0; i < pc.pts.length; i += 3) {
        const q = pc.pts[i]; getPointRight(clamp(q.s, 0, TRACK_LEN), _mmP, _mmT, _mmR);
        const x = X(_mmP.x + _mmR.x * q.off * k, _mmP.z + _mmR.z * q.off * k), y = Yc(_mmP.x + _mmR.x * q.off * k, _mmP.z + _mmR.z * q.off * k);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
    // 4) stations: track numbers (when zoomed in) and names
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    stations.forEach(st => {
      const rel = (st.s - sNow) * trainDir;
      if (rel < -back - 200 || rel > ahead + 200 || !st.yard) return;
      getPointRight(st.s, _mmP, _mmT, _mmR);
      const Y = st.yard;
      if (zoom < 7.5) {
        Y.offs.forEach((o, i) => {
          const no = i + 1, along = (i % 2 ? 1 : -1) * 34;
          getPointRight(clamp(st.s + along, 0, TRACK_LEN), _mmP, _mmT, _mmR);
          const x = X(_mmP.x + _mmR.x * o * k, _mmP.z + _mmR.z * o * k), y = Yc(_mmP.x + _mmR.x * o * k, _mmP.z + _mmR.z * o * k);
          if (x < -6 || x > U + 6 || y < -6 || y > U + 6) return;
          const mine = (grantSt === st && grantNo === no) || (yardSt === st && yardNo === no);
          const busy = Y.occ && Y.occ[no] && !mine;
          ctx.fillStyle = mine ? '#fb923c' : busy ? '#b91c1c' : '#1e3a8a';
          ctx.beginPath(); ctx.arc(x, y, 4.3, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = 'bold 5.6px sans-serif'; ctx.fillText(String(no), x, y + 0.2);
        });
      }
      getPointRight(st.s, _mmP, _mmT, _mmR);
      const lx = X(_mmP.x + _mmR.x * (Y.offs[0] - 14) * k, _mmP.z + _mmR.z * (Y.offs[0] - 14) * k);
      const ly = Yc(_mmP.x + _mmR.x * (Y.offs[0] - 14) * k, _mmP.z + _mmR.z * (Y.offs[0] - 14) * k);
      if (lx > -30 && lx < U + 30 && ly > 4 && ly < U - 4) {
        ctx.fillStyle = st.term ? '#fdba74' : '#fde68a'; ctx.font = 'bold 6.6px sans-serif';
        const nm = (st.en || '').replace(/ (Jn|Junction|Tml|Town|Cantt)$/, '');
        ctx.fillText(nm.length > 13 ? nm.slice(0, 12) + '…' : nm, clamp(lx, 22, U - 22), ly);
      }
    });
    // 5) signals ahead in the player's direction (aspect colour)
    for (const jn of JUNCTIONS) {
      if (jn.dir !== trainDir) continue;
      const rel = (jn.sigS - sNow) * trainDir;
      if (rel < -back || rel > ahead) continue;
      getPointRight(jn.sigS, _mmP, _mmT, _mmR);
      const off = -jn.dir * 7.4 * Math.min(k, 3) - jn.dir * 4;
      const x = X(_mmP.x + _mmR.x * off, _mmP.z + _mmR.z * off), y = Yc(_mmP.x + _mmR.x * off, _mmP.z + _mmR.z * off);
      ctx.fillStyle = '#0b1220'; ctx.fillRect(x - 2.4, y - 4.6, 4.8, 9.2);
      ctx.fillStyle = jn.aspect === 'g' ? '#22c55e' : jn.aspect === 'y' ? '#facc15' : '#ef4444';
      ctx.beginPath(); ctx.arc(x, y, 2.0, 0, Math.PI * 2); ctx.fill();
    }
    // 6) other trains
    const drawTrain = (sHead, dir, len, off, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.beginPath();
      const n = Math.max(2, Math.ceil(len / Math.max(8, zoom * 2)));
      for (let j = 0; j <= n; j++) {
        const sv = clamp(sHead - dir * len * (j / n), 0, TRACK_LEN);
        getPointRight(sv, _mmP, _mmT, _mmR);
        const x = X(_mmP.x + _mmR.x * off * k, _mmP.z + _mmR.z * off * k), y = Yc(_mmP.x + _mmR.x * off * k, _mmP.z + _mmR.z * off * k);
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    aiTrains.forEach(ai => {
      const rel = (ai.s - sNow) * trainDir;
      if (rel < -back - ai.len || rel > ahead + ai.len) return;
      drawTrain(ai.s, ai.dir, ai.len || 200, ai.sideOff, ai.freight ? '#f59e0b' : '#f87171');
    });
    parkedRakes.forEach(pr => {     // stabled rakes stand centred on their platform track
      const Y = pr.st.yard; if (!Y || !Y.offs[pr.no - 1]) return;
      const len = Math.min(2 * Y.P - 20, 260), rel = (pr.st.s - sNow) * trainDir;
      if (rel > -back - len && rel < ahead + len) drawTrain(pr.st.s + len / 2, 1, len, Y.offs[pr.no - 1], '#94a3b8');
    });
    // 7) the player: train body + heading arrow at the loco
    const tlen = centers.length ? Math.max(Math.abs(cplMinC()), cplMaxC()) + 10 : 120;
    drawTrain(sNow, trainDir, tlen, playerSideOff, '#4ade80');
    getPointRight(sNow, _mmP, _mmT, _mmR);
    const hx = X(_mmP.x + _mmR.x * playerSideOff * k, _mmP.z + _mmR.z * playerSideOff * k), hy = Yc(_mmP.x + _mmR.x * playerSideOff * k, _mmP.z + _mmR.z * playerSideOff * k);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#14532d'; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(hx, hy - 6.5); ctx.lineTo(hx + 4.2, hy + 2.5); ctx.lineTo(hx, hy + 0.8); ctx.lineTo(hx - 4.2, hy + 2.5); ctx.closePath(); ctx.fill(); ctx.stroke();
    // 8) header: next station / distance and set track; north marker
    if (ns) {
      const no = (grantSt === ns.st && grantNo) || (yardSt === ns.st && yardNo) || 0;
      const dist = Math.max(0, ns.rel);
      const txt = (dist < 1000 ? Math.round(dist / 10) * 10 + ' m' : (dist / 1000).toFixed(1) + ' km') + (no ? '  ·  Trk ' + no : '');
      ctx.fillStyle = 'rgba(2,6,23,0.78)'; ctx.fillRect(0, 0, U, 12.5);
      ctx.fillStyle = no ? '#fdba74' : '#e2e8f0'; ctx.font = 'bold 7.2px sans-serif'; ctx.fillText(txt, cx, 6.6);
    }
    const nAng = Math.atan2(-rx, fz === 0 && fx === 0 ? 1 : -fz); // north = world −z
    const nx = U - 8, ny = U - 8;
    const nvx = (0 * rx + -1 * rz), nvy = -(0 * fx + -1 * fz);
    void nAng;
    ctx.fillStyle = 'rgba(2,6,23,0.7)'; ctx.beginPath(); ctx.arc(nx, ny, 5.6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f87171'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(nx, ny); ctx.lineTo(nx + nvx * 4.6, ny + nvy * 4.6); ctx.stroke();
    ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 4.6px sans-serif'; ctx.fillText('N', nx - nvx * 2.6, ny - nvy * 2.6);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // =========================================================================
  // 14. WORLD ANIMATION (CROSSINGS, BIRDS, PANTOGRAPH, MONSOON RAIN)
  // =========================================================================
  function animateWorld(dt) {
    crossings.forEach((cr) => {
      const dist = Math.abs(sPos - cr.s);
      const closed = dist < 180;
      const targetAng = closed ? 0 : Math.PI / 2;
      cr.gateAngle += (targetAng - cr.gateAngle) * Math.min(1, dt * 3.5);
      cr.pivotR.rotation.z = cr.gateAngle;
      cr.pivotL.rotation.z = -cr.gateAngle;

      if (cr.cow) {
        const targetCowZ = dist < 150 ? 9.5 : 5.2;
        cr.cow.position.z += (targetCowZ - cr.cow.position.z) * Math.min(1, dt * 2.0);
      }

      if (closed) {
        const blink = Math.sin(simTime * 8) > 0;
        cr.lampMat1.color.setHex(blink ? 0xff1111 : 0x330000);
        cr.lampMat2.color.setHex(!blink ? 0xff1111 : 0x330000);
      } else {
        cr.lampMat1.color.setHex(0x330000);
        cr.lampMat2.color.setHex(0x330000);
        cr.carX += 7.5 * dt;
        if (cr.carX > 18) cr.carX = -20;
        cr.car1.position.x = cr.carX;
      }
    });

    stations.forEach((st, idx) => {
      if (st.vendor) {
        st.vendor.position.z = Math.sin(simTime * 0.45 + idx) * (st.p1 * 0.28);
      }
    });

    if (vehicles[0] && vehicles[0].userData.flashMat) {
      const fPulse = flasherOn && Math.sin(simTime * 12) > 0;
      vehicles[0].userData.flashMat.color.setHex(fPulse ? 0xff9800 : 0x451a03);
    }

    birdFlocks.forEach(fl => {
      fl.phase += dt * 0.6;
      fl.group.rotation.y = fl.phase;
      fl.birds.forEach((b, bi) => {
        b.rotation.z = Math.sin(simTime * 9 + bi) * 0.35;
      });
    });

    if (vehicles[0] && vehicles[0].userData.panto) {
      const targetScaleY = pantoRaised ? PANTO_UP : 0.22;
      const pMesh = vehicles[0].userData.panto;
      pMesh.scale.y += (targetScaleY - pMesh.scale.y) * Math.min(1, dt * 5);
    }

    if (rainSystem.visible) {
      rainSystem.position.set(camera.position.x, camera.position.y - 20, camera.position.z);
      const arr = rainGeo.attributes.position.array;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const k = i * 6;
        let y = arr[k + 1] - rainSpeed[i] * dt;
        if (y < 0) y += 50;
        arr[k + 1] = y;
        arr[k + 4] = y + 1.1;
      }
      rainGeo.attributes.position.needsUpdate = true;
    }

    if (wiperOn && camMode === 1 && running) {
      $('wiperBlade').style.display = 'block';
      cabWiperPh += (CAB ? cabWiperRate : 5.2) * dt;
      const ang = Math.sin(cabWiperPh) * 52;
      $('wiperBlade').style.transform = `translateX(-50%) rotate(${ang}deg)`;
    } else {
      $('wiperBlade').style.display = 'none';
    }
  }

  // =========================================================================
  // 15. UI / MENU MANAGEMENT & NULL-SAFE EVENT BINDINGS
  // =========================================================================
  const ALL_SCREENS = ['scrMain', 'scrNetwork', 'scrThemes', 'scrModes', 'scrProfile', 'scrMissions', 'scrTrains', 'scrBuilder', 'scrHelp', 'scrSettings', 'pauseMenu', 'missionModal'];
  // UPDATE-02 Phase D: train builder screen (lazy mount)
  var _builderUI = null;
  function openBuilder(editId) {
    if (!STOCK || !window.BR3D_BUILDER) { msg('⚠️ Train builder unavailable'); return false; }
    if (!_builderUI) {
      const names = {}; Object.keys(TRAINS).forEach(k => { if (!TRAINS[k].custom) names[k] = TRAINS[k].name; });
      _builderUI = window.BR3D_BUILDER.mount({
        THREE, data: STOCK.catalog, stock: STOCK, host: $('builderHost'), save: () => save, persist, msg, predefinedNames: names,
        platformCats: { major: PF_LEN.major, city: PF_LEN.city, rural: PF_LEN.rural, halt: PF_LEN.halt },
        onBack: () => showScreen('scrTrains'),
        onSaved: (t, drive) => {
          registerCustomTrains(); persist();
          const key = 'c_' + t.id;
          if (drive && TRAINS[key]) { save.selTrain = key; persist(); buildPlayerTrain(key); placeVehicles(sPos); msg('🚂 Selected ' + TRAINS[key].name + ' for Free Drive'); showScreen('scrTrains'); }
          else if (currentTrainId === key) { buildPlayerTrain(key); placeVehicles(sPos); }
        },
        onDeleted: (id) => {
          const key = 'c_' + id;
          registerCustomTrains();
          if (save.selTrain === key || currentTrainId === key) { save.selTrain = 'wap4'; buildPlayerTrain('wap4'); placeVehicles(sPos); }
          persist(); msg('🗑 Custom train deleted');
        }
      });
    }
    showScreen('scrBuilder');
    _builderUI.open(editId || null);
    return true;
  }

  function showScreen(id) {
    ALL_SCREENS.forEach(s => {
      const el = $(s);
      if (!el) return;
      if (s === id) el.classList.remove('hidden');
      else el.classList.add('hidden');
    });
    document.body.classList.add('inMenu');
    refreshMenuData();
  }

  function closeAllMenus() {
    if (_builderUI) _builderUI.close();
    ALL_SCREENS.forEach(s => {
      const el = $(s);
      if (el) el.classList.add('hidden');
    });
    document.body.classList.remove('inMenu');
  }

  function refreshMenuData() {
    updateMenuModeButtons();
    const stars = totalStarsEarned();
    const spec = TRAINS[currentTrainId];
    $('mainStarPill').textContent = `⭐ ${stars} / ${MISSIONS.length * 3} stars · ${spec.ico} ${spec.name}`;
    $('misStarPill').textContent = `⭐ ${stars} / ${MISSIONS.length * 3}`;
    $('btnSetSfx').textContent = save.sfx ? 'ON' : 'OFF';
    $('btnSetVoice').textContent = save.voice ? 'ON' : 'OFF';
    $('btnSetGarland').textContent = save.garland ? 'ON' : 'OFF';
    $('btnSetTheme').textContent = `${IR_THEMES[save.theme].ico} ${IR_THEMES[save.theme].name}`;
    if ($('btnSetGfx')) $('btnSetGfx').textContent = `${GFX_PRESETS[save.gfx].ico} ${GFX_PRESETS[save.gfx].name}`;

    const selOrig = $('selOriginSt');
    const selDest = $('selDestSt');
    if (selOrig && selDest && selOrig.options.length === 0) {
      stations.forEach((st, idx) => {
        const label = `[${st.stCode}] ${st.en} (${st.hi})`;
        selOrig.add(new Option(label, idx));
        selDest.add(new Option(label, idx));
      });
      selOrig.value = String(freeOriginIdx);
      selDest.value = String(freeDestIdx);
      selOrig.addEventListener('change', () => { freeOriginIdx = parseInt(selOrig.value, 10) || 0; });
      selDest.addEventListener('change', () => { freeDestIdx = parseInt(selDest.value, 10) || 0; });
    }

    const mGrid = $('missionsGrid');
    mGrid.innerHTML = '';
    const CH_THEME_ICO = ['🌅', '🌇', '🌧️', '🌙', '🌫️', '☀️'];
    MISSIONS.forEach((m, i) => {
      const chap = CHAP[m.ch - 1];
      const isFirstOfChap = i === 0 || MISSIONS[i - 1].ch !== m.ch;
      if (isFirstOfChap) {
        const cleared = MISSIONS.filter((x, j) => x.ch === m.ch && (save.stars[x.t] || 0) > 0).length;
        const total = MISSIONS.filter(x => x.ch === m.ch).length;
        const head = document.createElement('div');
        head.className = 'chapter-head';
        head.innerHTML = `
          <div class="ch-title"><span style="font-size:24px">${chap.ico}</span>
            <div><div class="ch-name">Chapter ${m.ch} — ${chap.name}</div>
            <div class="ch-desc">${chap.desc}</div></div>
            <div class="ch-prog">${cleared}/${total}</div>
          </div>`;
        mGrid.appendChild(head);
      }
      const unlocked = i === 0 || (save.stars[MISSIONS[i - 1].t] || 0) >= 1;
      const earned = save.stars[m.t] || 0;
      const trInfo = TRAINS[m.tr];
      const card = document.createElement('div');
      card.className = 'card' + (unlocked ? '' : ' locked');
      const badge = earned > 0 ? '✓' : (i + 1);
      const stateIcon = earned > 0 ? '⭐'.repeat(earned) + '☆'.repeat(3 - earned) : (unlocked ? '▶ Play' : '🔒');
      const timeTag = m.tl > 0 ? ` · ⏱ ${m.tl}s` : '';
      const tagHtml = (m.tags || []).map(t => `<span class="lv-tag">${t}</span>`).join('');
      card.innerHTML = `
        <div class="mcard-top">
          <div class="m-num ${earned > 0 ? 'done' : ''}">${badge}</div>
          <div class="m-title">${m.t}</div>
          <div style="font-size:13px;font-weight:800;color:#ffd94d">${stateIcon}</div>
        </div>
        <div style="font-size:12.5px;color:#cbd5e1;line-height:1.35">${m.desc}</div>
        <div style="margin:6px 0 2px;display:flex;flex-wrap:wrap;gap:4px">${tagHtml}</div>
        <div class="m-tags">${trInfo.ico} ${trInfo.name} · ⭐ +${m.rw}${timeTag} · ${CH_THEME_ICO[m.theme != null ? m.theme : 0] || ''} ${IR_THEMES[m.theme != null ? m.theme : 0].name}</div>
      `;
      if (unlocked) {
        card.addEventListener('click', () => {
          ensureAudio();
          startMission(i);
        });
      }
      mGrid.appendChild(card);
    });

    const tGrid = $('trainsGrid');
    tGrid.innerHTML = '';
    // UPDATE-02 Phase D: builder entry + custom trains (Edit / Delete)
    { const hd = document.querySelector('#scrTrains h2'); if (hd) hd.textContent = '🚂 Train Shed (' + Object.keys(TRAINS).length + ')'; }
    if (STOCK && window.BR3D_BUILDER) {
      const nc = document.createElement('div');
      nc.className = 'card tb-newcard'; nc.id = 'btnBuildTrain';
      nc.setAttribute('role', 'button'); nc.tabIndex = 0;
      const nCustom = (save.customTrains || []).length;
      nc.innerHTML = `<div class="mcard-top"><div style="font-size:28px">🛠️</div><div class="m-title">Build your own train</div><div></div></div>
        <div style="font-size:12.5px;color:#cbd5e1;line-height:1.35">Choose a locomotive, coaches or wagons, order and liveries. ${nCustom}/${window.BR3D_BUILDER.MAX_SAVED} saved.</div>`;
      nc.addEventListener('click', () => openBuilder(null));
      tGrid.appendChild(nc);
    }
    Object.entries(TRAINS).forEach(([id, tr]) => {
      const isSel = id === currentTrainId;
      const card = document.createElement('div');
      card.className = 'card' + (isSel ? ' selected' : '');
      const topKmh = Math.round(tr.max * 3.6);
      const role = tr.freight ? '📦 Freight' : '👥 Passenger';
      card.innerHTML = `
        <div class="mcard-top">
          <div style="font-size:28px">${tr.ico}</div>
          <div class="m-title">${tr.name}</div>
          <div style="font-size:16px">${isSel ? '✅' : ''}</div>
        </div>
        <div style="font-size:12.5px;color:#cbd5e1;line-height:1.35">${tr.desc}</div>
        <div class="m-tags">⏩ ${topKmh} km/h · ${role}</div>
      `;
      if (tr.custom) {
        card.querySelector('.m-title').textContent = tr.name;   // user text: never via innerHTML
        const bx = document.createElement('div'); bx.className = 'tb-cbtns';
        const be = document.createElement('button'); be.textContent = '✏️ Edit'; be.addEventListener('click', (e) => { e.stopPropagation(); openBuilder(tr.custom); });
        const bd = document.createElement('button'); bd.textContent = '🗑 Delete';
        bd.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!window.confirm('Delete "' + tr.name + '"?')) return;
          save.customTrains = (save.customTrains || []).filter(c => c && c.id !== tr.custom);
          registerCustomTrains();
          if (save.selTrain === id || currentTrainId === id) { save.selTrain = 'wap4'; buildPlayerTrain('wap4'); placeVehicles(sPos); }
          persist(); refreshMenuData(); msg('🗑 Custom train deleted');
        });
        bx.appendChild(be); bx.appendChild(bd); card.appendChild(bx);
      }
      card.addEventListener('click', () => {
        save.selTrain = id;
        persist();
        buildPlayerTrain(id);
        placeVehicles(sPos);
        refreshMenuData();
        msg(`🚂 Selected ${tr.name} for Free Drive`);
      });
      tGrid.appendChild(card);
    });
  }

  function onClick(id, fn) {
    const el = $(id);
    if (el) el.addEventListener('click', fn);
  }

  onClick('btnFreeDrive', () => { ensureAudio(); startFreeDrive(); });
  onClick('btnMissions', () => { ensureAudio(); showScreen('scrMissions'); });

  // =========================================================================
  // 14b. REGIONAL NETWORK PLANNER — schematic, BFS preview, journey launch
  // =========================================================================
  function updateMenuModeButtons() {
    const bN = $('btnNetwork'), bL = $('btnLegacy'), bM = $('btnMissions');
    if (bN) {
      bN.classList.remove('hidden');
      const tT = bN.querySelector('.tile-t'), tS = bN.querySelector('.tile-s');
      if (tT && tS) { tT.textContent = REGIONAL_RUN ? 'Change Journey' : 'Network'; tS.textContent = REGIONAL_RUN ? 'Pick another regional run' : 'Regional journeys'; }
      else bN.innerHTML = REGIONAL_RUN ? '🔁 CHANGE REGIONAL JOURNEY' : '🗺 NETWORK PLANNER · REGIONAL JOURNEYS';
    }
    if (bL) {
      bL.classList.toggle('hidden', !REGIONAL_RUN);
      bL.innerHTML = '⬅ LEGACY ROUTE (CAMPAIGN CORRIDOR)';
    }
    const bC = $('btnCampaignReturn');
    if (bC) bC.classList.toggle('hidden', !REGIONAL_RUN);
    if (bM) bM.classList.toggle('hidden', REGIONAL_RUN); // campaign missions run on the legacy corridor
    const hf = $('heroFoot');
    if (hf) hf.textContent = REGIONAL_RUN
      ? `🗺 Regional Journey: ${stations[0].en} → ${stations[stations.length - 1].en} · ${stations.length} stations generated`
      : '139-Station Jharkhand & Bihar Network · Multi-Track Loop Overtakes · PA Announcements 🔊';
  }

  const NET_VALIDATION = (function () {
    let jh = 0, br = 0, missingBio = 0;
    NET.forEach(st => { if (st.stCode === 'JH') jh++; else br++; if (!REGION[st.bio]) missingBio++; });
    const dupes = NET_EDGES_RAW.length - NET_EDGES.length;
    const selfLoops = NET_EDGES_RAW.filter(e => e[0] === e[1]).length;
    const invalid = NET_EDGES_RAW.filter(e => !NET.has(e[0]) || !NET.has(e[1])).length;
    let unreachable = 0;
    const ids = [...NET.keys()];
    for (const id of ids) {
      const seen = new Set([id]);
      const q = [id];
      while (q.length) {
        const c = q.shift();
        for (const nb of ADJ.get(c) || []) if (!seen.has(nb)) { seen.add(nb); q.push(nb); }
      }
      unreachable += ids.length - seen.size;
    }
    const res = { stations: NET.size, edges: NET_EDGES.length, jh, br, dupes, selfLoops, invalid, missingBio, unreachablePairs: unreachable, orderedPairs: ids.length * (ids.length - 1) };
    console.log(`[NETWORK] ${res.stations} stations · ${res.edges} connections · JH ${jh} / BR ${br} · duplicate edges ${dupes} · self-loops ${selfLoops} · invalid refs ${invalid} · stations missing biome ${missingBio} · unreachable ordered pairs ${unreachable}/${res.orderedPairs}`);
    return res;
  })();

  let _plannerFrom = 'tatanagar', _plannerTo = 'patna', _plannerPath = [];

  function updatePlanner() {
    const fSel = $('netFrom'), tSel = $('netTo');
    if (fSel && tSel && fSel.options.length === 0) {
      const names = [...NET.values()].sort((a, b) => a.en.localeCompare(b.en));
      names.forEach(st => {
        const label = `[${st.stCode}] ${st.en}`;
        fSel.add(new Option(label, st.id));
        tSel.add(new Option(label, st.id));
      });
      _plannerFrom = stations[0].id || 'tatanagar';
      _plannerTo = stations[stations.length - 1].id || 'patna';
      fSel.value = _plannerFrom; tSel.value = _plannerTo;
      fSel.addEventListener('change', () => { _plannerFrom = fSel.value; updatePlanner(); });
      tSel.addEventListener('change', () => { _plannerTo = tSel.value; updatePlanner(); });
    }
    _plannerPath = findGamePath(_plannerFrom, _plannerTo);
    const V = NET_VALIDATION;
    $('netStats').textContent = `🛤 ${V.stations} stations · ${V.edges} links · JH ${V.jh} · BR ${V.br}`;
    const pv = $('netPreview');
    const lb = $('btnLoadRegional');
    if (_plannerFrom === _plannerTo) {
      pv.innerHTML = '<div style="color:#fca5a5">⚠ Choose two different stations.</div>';
      if (lb) lb.disabled = true;
    } else if (!_plannerPath.length) {
      pv.innerHTML = '<div style="color:#fca5a5">⚠ No route found between these stations (disconnected).</div>';
      if (lb) lb.disabled = true;
    } else {
      const hops = _plannerPath.length - 1;
      pv.innerHTML = _plannerPath.map((id, i) => {
        const st = NET.get(id);
        const ico = i === 0 ? '🛫' : (i === hops ? '🏁' : '•');
        return `<div style="display:flex;gap:6px;align-items:center"><span>${ico}</span><span>${st.en} <span style="color:#64748b">(${st.hi})</span></span></div>`;
      }).join('') + `<div style="margin-top:6px;color:#fbbf24">${hops} game connection${hops === 1 ? '' : 's'} · fewest-connection route (not real-world distance)</div>`;
      if (lb) lb.disabled = false;
    }
    const ns = $('networkSummary');
    if (ns) ns.textContent = `Validation: ${V.orderedPairs} ordered pairs checked — unreachable ${V.unreachablePairs} · duplicate edges ${V.dupes} · invalid refs ${V.invalid} · stations missing biome ${V.missingBio}. Fictional game network inspired by Jharkhand & Bihar.`;
    if (!$('scrNetwork').classList.contains('hidden')) drawNetworkMap();
  }

  function buildRegionCards() {
    const wrap = $('netRegions');
    if (!wrap || wrap.childElementCount) return;
    Object.entries(REGION).forEach(([, P]) => {
      const card = document.createElement('div');
      card.style.cssText = 'background:rgba(10,16,28,.55);border:1px solid rgba(148,163,184,.25);border-radius:10px;padding:6px 8px;font-size:10.5px;color:#e2e8f0';
      const sw = `rgb(${Math.round(P.soil[0] * 255)},${Math.round(P.soil[1] * 255)},${Math.round(P.soil[2] * 255)})`;
      card.innerHTML = `<div style="display:flex;justify-content:space-between;gap:6px"><span>🖌 <b>${P.name}</b></span><span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${sw};border:1px solid #475569;flex:none;margin-top:2px"></span></div>` +
        `<div style="color:#94a3b8;margin-top:2px">hills ${Math.round(P.hills * 100)}% · trees ${Math.round(P.trees * 100)}% · urban ${Math.round(P.urban * 100)}%</div>`;
      wrap.appendChild(card);
    });
  }

  const NET_ANCHORS = {
    tatanagar: [330, 458], chakradharpur: [372, 412], ranchi: [190, 428], dhanbad: [432, 385],
    daltonganj: [108, 345], godda: [565, 250], gaya: [255, 328], patna: [285, 252],
    mokama: [400, 268], bhagalpur: [518, 298], jamalpur: [452, 320], katihar: [628, 272],
    jogbani: [640, 218], saharsa: [520, 188], darbhanga: [428, 128], jaynagar: [455, 78],
    muzaffarpur: [350, 163], hajipur: [310, 203], raxaul: [238, 72]
  };
  const NET_LAYOUT = (function () {
    const pos = new Map();
    NET.forEach((st, id) => {
      if (WORLD_NET_ANCHORS[id]) pos.set(id, { x: WORLD_NET_ANCHORS[id][0], y: WORLD_NET_ANCHORS[id][1], a: true });
      else pos.set(id, { x: 360 + rand(-140, 140), y: 250 + rand(-120, 120), a: false });
    });
    const ids = [...NET.keys()];
    for (let it = 0; it < 160; it++) {
      const fx = new Map();
      ids.forEach(id => fx.set(id, { x: 0, y: 0 }));
      NET_EDGES.forEach(([a, b]) => {
        const pa = pos.get(a), pb = pos.get(b);
        let dx = pb.x - pa.x, dy = pb.y - pa.y;
        const d = Math.max(20, Math.hypot(dx, dy));
        const f = (d - 52) * 0.028;
        dx /= d; dy /= d;
        fx.get(a).x += dx * f; fx.get(a).y += dy * f;
        fx.get(b).x -= dx * f; fx.get(b).y -= dy * f;
      });
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const pa = pos.get(ids[i]), pb = pos.get(ids[j]);
          let dx = pb.x - pa.x, dy = pb.y - pa.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > 26000) continue;
          if (d2 < 1) d2 = 1;
          const d = Math.sqrt(d2);
          const f = 620 / d2;
          dx /= d; dy /= d;
          fx.get(ids[i]).x -= dx * f; fx.get(ids[i]).y -= dy * f;
          fx.get(ids[j]).x += dx * f; fx.get(ids[j]).y += dy * f;
        }
      }
      ids.forEach(id => {
        const p2 = pos.get(id);
        if (p2.a) return;
        p2.x = clamp(p2.x + Math.max(-9, Math.min(9, fx.get(id).x)), 40, 680);
        p2.y = clamp(p2.y + Math.max(-9, Math.min(9, fx.get(id).y)), 34, 462);
      });
    }
    return pos;
  })();

  function drawNetworkMap() {
    const cvs = $('netCanvas');
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    const w = cvs.width, h = cvs.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx < w; gx += 40) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
    for (let gy = 0; gy < h; gy += 40) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke(); }

    const pathIds = _plannerPath;
    const pathSet = new Set(pathIds);
    const pathRank = new Map(pathIds.map((id, i) => [id, i]));

    NET_EDGES.forEach(([a, b]) => {
      const pa = NET_LAYOUT.get(a), pb = NET_LAYOUT.get(b);
      const onPath = pathIds.length > 1 && pathSet.has(a) && pathSet.has(b) &&
        Math.abs(pathRank.get(a) - pathRank.get(b)) === 1;
      const ca = NET.get(a).stCode, cb = NET.get(b).stCode;
      ctx.strokeStyle = onPath ? '#fbbf24' : (ca === cb ? (ca === 'JH' ? '#22c55e' : '#3b82f6') : '#14b8a6');
      ctx.lineWidth = onPath ? 5 : 2;
      ctx.globalAlpha = onPath ? 1 : 0.55;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      ctx.globalAlpha = 1;
    });

    NET.forEach((st, id) => {
      const p2 = NET_LAYOUT.get(id);
      const onPath = pathSet.has(id);
      const isO = id === _plannerFrom, isD = id === _plannerTo;
      ctx.beginPath();
      ctx.arc(p2.x, p2.y, st.term ? 6.5 : (NET_ANCHORS[id] ? 5 : 2.6), 0, Math.PI * 2);
      ctx.fillStyle = onPath ? '#fbbf24' : (st.stCode === 'JH' ? '#86efac' : '#93c5fd');
      ctx.fill();
      if (isO || isD) { ctx.strokeStyle = isO ? '#f97316' : '#4ade80'; ctx.lineWidth = 3; ctx.stroke(); }
      if (NET_ANCHORS[id] || onPath || st.term) {
        ctx.fillStyle = onPath ? '#fde68a' : '#cbd5e1';
        ctx.font = (NET_ANCHORS[id] ? 'bold 10.5px' : '9px') + ' sans-serif';
        ctx.fillText(st.en.replace(' Jn', ''), p2.x + 7, p2.y + 3);
      }
    });

    ctx.fillStyle = 'rgba(148,163,184,0.5)';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('FICTIONAL GAME DIAGRAM — NOT A REAL MAP', 14, h - 8);
  }

  function launchRegional(fromId, toId) {
    if (!NET.has(fromId) || !NET.has(toId) || fromId === toId) { msg('⚠ Choose two different stations.', 2500); return; }
    location.hash = `from=${fromId}&to=${toId}`;
    location.reload();
  }
  function returnLegacy() {
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  }

  onClick('btnNetwork', () => { ensureAudio(); showScreen('scrNetwork'); updatePlanner(); buildRegionCards(); drawNetworkMap(); });
  onClick('btnBackNetwork', () => showScreen('scrMain'));
  onClick('btnLoadRegional', () => { ensureAudio(); launchRegional(_plannerFrom, _plannerTo); });
  onClick('btnLegacy', () => returnLegacy());
  onClick('btnCampaignReturn', () => returnLegacy());
  updatePlanner();
  onClick('btnTrains', () => { ensureAudio(); showScreen('scrTrains'); });
  onClick('btnHelp', () => showScreen('scrHelp'));
  onClick('btnSettings', () => showScreen('scrSettings'));

  onClick('btnBackMissions', () => showScreen('scrMain'));
  onClick('btnBackTrains', () => showScreen('scrMain'));
  onClick('btnBackHelp', () => showScreen('scrMain'));
  onClick('btnBackSettings', () => showScreen('scrMain'));

  onClick('btnSetTheme', () => {
    applyTheme(save.theme + 1);
    refreshMenuData();
  });

  onClick('btnSetGfx', () => {
    applyGraphics(save.gfx + 1);
    refreshMenuData();
    msg(`🎨 Graphics: ${GFX_PRESETS[save.gfx].name}`);
  });

  onClick('btnSetGarland', () => {
    save.garland = !save.garland;
    persist();
    buildPlayerTrain(currentTrainId);
    placeVehicles(sPos);
    refreshMenuData();
  });

  onClick('btnSetSfx', () => {
    save.sfx = !save.sfx;
    if (masterGain && audioCtx) masterGain.gain.setTargetAtTime(save.sfx ? 0.9 : 0, audioCtx.currentTime, 0.05);
    persist();
    refreshMenuData();
  });

  onClick('btnSetVoice', () => {
    save.voice = !save.voice;
    persist();
    refreshMenuData();
  });

  onClick('btnResetSave', () => {
    save = { stars: {}, selTrain: 'wap4', sfx: true, voice: true, theme: 0, garland: true, gfx: save.gfx };
    persist();
    applyTheme(0);
    buildPlayerTrain('wap4');
    placeVehicles(stations[0].s);
    refreshMenuData();
    msg('🗑️ Career progress reset!');
  });

  function togglePause() {
    if (!document.body.classList.contains('inMenu')) {
      running = false;
      $('pauseSub').textContent = activeMission !== null
        ? `Mission ${activeMission + 1}: ${MISSIONS[activeMission].t}`
        : `Free Drive · ${TRAINS[currentTrainId].name}`;
      showScreen('pauseMenu');
      jHook('pause');
    } else if (!$('pauseMenu').classList.contains('hidden')) {
      closeAllMenus();
      running = true;
    }
  }

  onClick('btnPause', togglePause);
  onClick('btnResume', () => { ensureAudio(); closeAllMenus(); running = true; });
  onClick('btnRestartMis', () => {
    ensureAudio();
    if (activeMission !== null) startMission(activeMission);
    else startFreeDrive();
  });
  onClick('btnPauseToMain', () => { jHook('menu'); running = false; showScreen('scrMain'); });

  onClick('btnNextMis', () => {
    if (activeMission === null) return;
    if (activeMission + 1 < MISSIONS.length) startMission(activeMission + 1);
  });
  onClick('btnRetryMis', () => {
    if (activeMission === null) return;
    startMission(activeMission);
  });
  onClick('btnResToMain', () => { activeMission = null; showScreen('scrMain'); });

  function toggleHeadlight() {
    if (CAB) { CAB.cycle('extLights'); return; }   // I13: Off → Dim → Bright (Cab Tools · Lighting)
    headlightOn = !headlightOn;
    if (headlight) headlight.intensity = headlightOn ? 2.2 : 0;
    msg(headlightOn ? '💡 Headlight ON' : '💡 Headlight OFF');
  }

  function turnaroundTrain() {
    if (cplRR) return;
    if (Math.abs(speed) > 1.5) {
      msg('⚠️ Stop train before turnaround!');
      return;
    }
    centers = centers.map(c => -c);
    trainDir = -trainDir;
    reverserDir = 1;   // UPDATE-05: the reverser is relative to the cab — the new leading end drives FWD
    speed = 0;
    throttleNotch = 0;
    updateCabDeskUI();
    placeVehicles(sPos);
    const dest = trainDir > 0 ? 'Katihar Jn (Bihar)' : 'Tatanagar Jn (Jharkhand)';
    msg(`🔄 Heading toward ${dest}`);
  }

  function resetToNearestStation() {
    let best = stations[0];
    let bestD = Infinity;
    stations.forEach(st => {
      const d = Math.abs(sPos - st.s);
      if (d < bestD) { bestD = d; best = st; }
    });
    sPos = clamp(best.s, 55, TRACK_LEN - 55);
    prevS = sPos;
    speed = 0;
    throttleNotch = 0;
    brakeNotch = 0;
    emgBrake = false;
    routeNext = null;
    seatPlayerAt(best);
    updateCabDeskUI();
    placeVehicles(sPos);
    msg(`↺ Reset to ${best.en} · track ${playerYard ? playerYard.no : '-'}`);
  }

  function cycleCamera() {
    camMode = (camMode + 1) % CAM_NAMES.length;
    if ((camMode === 7 || camMode === 8) && INTR && interiorCoachIdx < 0 && TRAINS[currentTrainId].freight) camMode = 9;   // I09: freight has no passenger interior
    tracksideSet = false;
    $('camLbl').textContent = `📷 ${CAM_NAMES[camMode]}`;
    updateCabDeskUI();
    msg(`📷 Camera: ${CAM_NAMES[camMode]}`);
  }

  onClick('btnRevUp', () => {
    if (Math.abs(speed) > 1.5) { msg('⚠️ Stop train to change Reverser!'); return; }
    reverserDir = clamp(reverserDir + 1, -1, 1);
    updateCabDeskUI();
  });
  onClick('btnRevDn', () => {
    if (Math.abs(speed) > 1.5) { msg('⚠️ Stop train to change Reverser!'); return; }
    reverserDir = clamp(reverserDir - 1, -1, 1);
    updateCabDeskUI();
  });
  onClick('btnNotchUp', () => {
    ensureAudio();
    vcdActivity();
    if (emgBrake && !clearEmgByDriver()) return;
    if (brakeNotch > 0) { brakeNotch = 0; }
    if (isAssisted() && !autoPilot.on && !cruiseOn) assistPct = clamp(Math.round(assistPct * 10 + 1) / 10, 0, 1);
    else throttleNotch = clamp(throttleNotch + 1, 0, 8);
    updateCabDeskUI();
  });
  onClick('btnNotchDn', () => {
    vcdActivity();
    if (isAssisted() && !autoPilot.on && !cruiseOn) { assistPct = clamp(Math.round(assistPct * 10 - 1) / 10, 0, 1); if (!assistPct) throttleNotch = 0; }
    else throttleNotch = clamp(throttleNotch - 1, 0, 8);
    updateCabDeskUI();
  });
  onClick('btnBrkApp', () => {
    vcdActivity();
    throttleNotch = 0; assistPct = 0;
    brakeNotch = clamp(brakeNotch + 1, 0, 5);
    updateCabDeskUI();
  });
  onClick('btnBrkRel', () => {
    vcdActivity();
    if (emgBrake) clearEmgByDriver();
    brakeNotch = clamp(brakeNotch - 1, 0, 5);
    updateCabDeskUI();
  });
  onClick('btnEmg', () => {
    emgBrake = !emgBrake;
    if (emgBrake) throttleNotch = 0;
    updateCabDeskUI();
    msg(emgBrake ? '🚨 EMERGENCY BRAKE APPLIED!' : '✅ Emergency Brake Released');
  });
  onClick('tagPanto', () => {
    pantoRaised = !pantoRaised;
    if (!pantoRaised) throttleNotch = 0;
    updateCabDeskUI();
    msg(pantoRaised ? '⚡ 25kV Pantograph RAISED' : '⬇️ Pantograph LOWERED (0kV)');
  });
  onClick('tagSand', () => {
    sanderOn = !sanderOn;
    updateCabDeskUI();
    msg(sanderOn ? '⏳ Rail Sander ACTIVE (High Adhesion)' : '⏳ Rail Sander OFF');
  });
  onClick('tagWiper', () => {
    if (CAB) { CAB.cycle('wipers'); return; }
    wiperOn = !wiperOn;
    updateCabDeskUI();
    msg(wiperOn ? '🧹 Cab Wipers ON' : '🧹 Cab Wipers OFF');
  });
  onClick('tagDoors', () => {
    if (Math.abs(speed) > 1.2) { msg('⚠️ Cannot open doors while moving!'); return; }
    doorsOpen = !doorsOpen;
    updateCabDeskUI();
    msg(doorsOpen ? '🚪 Coach Doors OPEN' : '🚪 Coach Doors CLOSED');
  });
  onClick('tagChai', () => {
    if (Math.abs(speed) > 0.5) { msg('⚠️ Stop at a station for Kulhad Chai!'); return; }
    if (chaiCooldown > 0) { msg('☕ Already refreshed! Drive to next station.'); return; }
    chaiCooldown = 25;
    score += 25;
    msg('☕ Fresh Kulhad Chai & Samosa! +25 Loco Pilot Refreshment Bonus!');
  });
  onClick('tagBell', () => {
    ensureAudio();
    playGuardBell();
    msg('🔔 Guard Two-Bell Signal: Ready to Depart!');
  });

  onClick('btnWeather', () => {
    applyTheme(save.theme + 1);
    const th = IR_THEMES[save.theme];
    msg(`${th.ico} Theme: ${th.name}`);
  });
  onClick('btnSwitchTrk', () => toggleRoutePanel());
  onClick('rpClose', () => toggleRoutePanel(false));
  { const rip = document.getElementById('routeInfoPill'); if (rip) { rip.style.pointerEvents = 'auto'; rip.style.cursor = 'pointer'; rip.addEventListener('click', () => toggleRoutePanel(true)); } }
  onClick('btnCruise', toggleCruise);
  onClick('tagTrack', () => toggleRoutePanel());
  onClick('btnAnnounceNow', () => {
    ensureAudio();
    let nearSt = stations[0], bestD = Infinity;
    stations.forEach(st => { const d = Math.abs(sPos - st.s); if (d < bestD) { bestD = d; nearSt = st; } });
    triggerStationPA(nearSt, Math.abs(speed) < 1 ? 'depart' : 'approach');
  });
  onClick('btnReset', resetToNearestStation);
  onClick('btnTurn', turnaroundTrain);
  if (!CAB) onClick('btnLight', toggleHeadlight);   // I13: the Lighting group's Headlights control (same #btnLight) is wired by the Cab Tools delegate
  onClick('btnFlasher', () => {
    flasherOn = !flasherOn;
    msg(flasherOn ? '🚨 Roof Amber Emergency Flasher ON' : '🚨 Roof Amber Emergency Flasher OFF');
  });
  onClick('btnNtes', () => {
    setToolsOpen(false);
    const modal = $('ntesModal');
    modal.classList.toggle('hidden');
    if (!modal.classList.contains('hidden')) {
      const spec = TRAINS[currentTrainId];
      const PQ = ttPunctuality();
      $('ntesSub').textContent = `${spec.ico} ${spec.name} · ${TT_MODES[TT.mode].label} timetable · ${PQ.text}${TT.creditSec > 30 ? ` · +${Math.round(TT.creditSec / 60)} min allowance` : ''}`;
      const tbody = $('ntesBody');
      tbody.innerHTML = '';
      stations.forEach((st, idx) => {
        const row = TT.byIdx.get(idx);
        if (!row) return;
        const schTot = TT.start + (row.arr != null ? row.arr : row.dep);
        const shm = fmtHM(schTot).split(':'), sh = shm[0], sm = shm[1];
        const distKm = ((st.s - sPos) / 1000).toFixed(1);
        const isHere = Math.abs(sPos - st.s) < 65;
        const status = st.arrTime
          ? `✅ Arrived ${st.arrTime}`
          : (idx === schedIdx ? `🔜 Next (${distKm} km)` : `${distKm} km`);
        const tr = document.createElement('tr');
        if (isHere || idx === schedIdx) tr.className = 'ntes-cur';
        tr.innerHTML = `<td>[${st.stCode}] ${st.en}</td><td>${sh}:${sm}</td><td>${status}</td><td>${(st.s / 1000).toFixed(1)} km</td>`;
        tbody.appendChild(tr);
      });
    }
  });
  onClick('btnCloseNtes', () => $('ntesModal').classList.add('hidden'));
  // UPDATE-02 Phase G: station chart (all trains at a station: timetable, live expected times, platforms)
  onClick('btnChart', () => { setToolsOpen(false); $('ntesModal').classList.add('hidden'); if (window.BR3D_CHART) window.BR3D_CHART.toggle(); });
  onClick('btnNtesChart', () => { $('ntesModal').classList.add('hidden'); if (window.BR3D_CHART) window.BR3D_CHART.open(); });
  onClick('btnSnap', () => {
    setToolsOpen(false);
    try {
      renderer.render(scene, camera);
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `BharatRail3D_${currentTrainId}_${Date.now()}.png`;
      a.click();
      msg('🖼️ Railfan PNG screenshot saved!');
    } catch (e) {
      msg('🖼️ Screenshot captured!');
    }
  });
  onClick('btnPhoto', () => {
    setToolsOpen(false);
    document.body.classList.toggle('photoMode');
    const pm = document.body.classList.contains('photoMode');
    msg(pm ? '📸 Photo Mode ON (Tap ☰ to restore)' : '📸 HUD Restored');
  });
  onClick('btnMoreTools', () => {
    setToolsOpen($('moreDrawer').classList.contains('hidden'));
  });
  onClick('vcdPill', () => vcdAck('button'));
  onClick('btnEmgRecover', () => emgRecover());
  onClick('slipPill', () => {
    sanderOn = true;
    updateCabDeskUI();
    msg('⏳ Rail Sander Activated!');
  });
  onClick('btnMute', () => {
    save.sfx = !save.sfx;
    if (masterGain && audioCtx) masterGain.gain.setTargetAtTime(save.sfx ? 0.9 : 0, audioCtx.currentTime, 0.05);
    $('btnMute').innerHTML = save.sfx ? '🔊<span>Audio</span>' : '🔇<span>Muted</span>';
    persist();
    msg(save.sfx ? '🔊 Audio Unmuted' : '🔇 Audio Muted');
  });

  onClick('minimap', () => $('bigMap').classList.toggle('hidden'));
  onClick('bigMap', () => $('bigMap').classList.add('hidden'));

  // Keyboard Controls
  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    if (e.code === 'Escape') { togglePause(); return; }
    if (document.body.classList.contains('inMenu')) return;

    if (e.code === 'KeyW' || e.code === 'ArrowUp') {
      ensureAudio();
      if (!keys.thr && !e.repeat) $('btnNotchUp').click();
      keys.thr = true;
    }
    if (e.code === 'KeyS' || e.code === 'ArrowDown' || e.code === 'Space') {
      ensureAudio();
      if (!keys.brk && !e.repeat) {
        if (throttleNotch > 0) $('btnNotchDn').click();
        else $('btnBrkApp').click();
      }
      keys.brk = true;
    }
    if (e.code === 'KeyA' && !e.repeat) $('btnBrkRel').click();
    if (e.code === 'KeyD' && !e.repeat) $('btnBrkApp').click();
    if (e.code === 'KeyF' && !e.repeat) $('btnRevUp').click();
    if (e.code === 'KeyV' && !e.repeat) $('btnRevDn').click();
    if (e.code === 'KeyP' && !e.repeat) $('tagPanto').click();
    if (e.code === 'KeyX' && !e.repeat) $('tagSand').click();
    if (e.code === 'KeyK' && !e.repeat) $('tagWiper').click();
    if (e.code === 'KeyO' && !e.repeat) $('tagDoors').click();
    if (e.code === 'KeyJ' && !e.repeat) $('tagChai').click();
    if (e.code === 'KeyB' && !e.repeat) $('tagBell').click();
    if (e.code === 'KeyZ' && !e.repeat) vcdAck('key');
    if (e.code === 'KeyG' && !e.repeat) $('btnWeather').click();
    if (e.code === 'KeyQ' && !e.repeat) cycleRouteRequest();
    if (e.code === 'KeyC' && !e.repeat) toggleCruise();
    if (e.code === 'KeyT' && !e.repeat) $('btnMoreTools').click();
    if (e.code === 'KeyE' && !e.repeat) { if (e.shiftKey) cycleSubView(); else cycleCamera(); }
    if (e.code === 'KeyY' && !e.repeat) $('btnAnnounceNow').click();
    if (e.code === 'KeyU' && !e.repeat) $('btnPhoto').click();
    if (e.code === 'KeyI' && !e.repeat) $('btnFlasher').click();
    if (e.code === 'KeyN' && !e.repeat) { if (e.shiftKey) $('btnChart').click(); else $('btnNtes').click(); }   // UPDATE-02 G: Shift+N = station chart
    if (e.code === 'Backspace' && !e.repeat) { e.preventDefault(); $('btnEmg').click(); }
    if (e.code === 'KeyH' && !e.repeat) {
      ensureAudio();
      hornHeld = true;
      playHorn(1.0, true);
      for (let sWl = 1400; sWl < TRACK_LEN - 400; sWl += 2900) {
        if (Math.abs(sPos - sWl) < 110 && wlBonusAwarded !== sWl) {
          wlBonusAwarded = sWl;
          score += 20;
          msg('📯 W/L Whistle Board Compliance! +20 pts');
          break;
        }
      }
    }
    // camera cycling moved to KeyE above (KeyC = cruise)
    if (e.code === 'KeyL' && !e.repeat) toggleHeadlight();
    if (e.code === 'KeyT' && !e.repeat) turnaroundTrain();
    if (e.code === 'KeyR' && !e.repeat) resetToNearestStation();
    if (e.code === 'KeyM' && !e.repeat) $('btnMute').click();
    if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'].includes(e.code)) {
      camMode = parseInt(e.code.replace('Digit', ''), 10) - 1;
      $('camLbl').textContent = `📷 ${CAM_NAMES[camMode]}`;
      updateCabDeskUI();
      msg(`📷 Camera: ${CAM_NAMES[camMode]}`);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyH') { hornHeld = false; hornStop(); }
    if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.thr = false;
    if (e.code === 'KeyS' || e.code === 'ArrowDown' || e.code === 'Space') keys.brk = false;
  });

  // Mobile Pointer Hold Helper
  function bindHold(el, downFn, upFn) {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      downFn();
    });
    const end = (e) => {
      if (e) e.preventDefault();
      if (upFn) upFn();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointerleave', end);
    el.addEventListener('pointercancel', end);
  }

  bindHold($('tThr'), () => { keys.thr = true; }, () => { keys.thr = false; });
  bindHold($('tBrk'), () => { keys.brk = true; }, () => { keys.brk = false; });
  if ($('tHorn')) {
    const th = $('tHorn');
    th.addEventListener('pointerdown', (e) => { e.preventDefault(); ensureAudio(); hornHeld = true; try { th.setPointerCapture(e.pointerId); } catch (_) {} playHorn(1.0, true); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => th.addEventListener(ev, () => { hornHeld = false; hornStop(); }));
    th.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  if ($('tCam')) $('tCam').addEventListener('pointerdown', (e) => { e.preventDefault(); cycleCamera(); });
  if ($('tSeat')) $('tSeat').addEventListener('pointerdown', (e) => { e.preventDefault(); cycleSubView(); });
  if ($('btnView')) $('btnView').addEventListener('click', (e) => { e.stopPropagation(); cycleSubView(); });

  // ---- Drive levers: drag BRAKE / THROTTLE like a real desk (continuous 0–100 %) ----
  // Throttle 100 % = notch 8, brake 100 % = full service (5). Same interlock as the
  // step buttons: opening the throttle releases the brake, applying the brake cuts power.
  function setThrottlePct(p) {
    p = clamp(p, 0, 1);
    if (p < 0.03) p = 0;
    if (p > 0) {
      if (emgBrake && !clearEmgByDriver()) { p = 0; }
      else brakeNotch = 0;
    }
    vcdActivity();
    if (cruiseOn) disengageCruise('manual throttle');
    if (isAssisted() && !autoPilot.on) { assistPct = p; if (p === 0) { throttleNotch = 0; _hsReset(); } }
    else throttleNotch = p * 8;
    updateCabDeskUI();
  }
  function setBrakePct(p) {
    p = clamp(p, 0, 1);
    if (p < 0.03) p = 0;
    if (p > 0) { throttleNotch = 0; assistPct = 0; }
    if (emgBrake) clearEmgByDriver(true);
    vcdActivity();
    brakeNotch = p * 5;
    if (cruiseOn && p > 0) disengageCruise('brake applied');
    updateCabDeskUI();
  }
  var _levLast = { thr: -1, brk: -1, emg: null }; // var: syncLevers may run before this line (TDZ-safe)
  function _paintLever(el, pct, label) {
    if (!el) return;
    const fill = el.querySelector('.lv-fill'), hd = el.querySelector('.lv-handle'), val = el.querySelector('.lv-val');
    fill.style.height = pct + '%';
    hd.style.bottom = pct + '%';
    val.textContent = label;
    el.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  function syncLevers() {
    if (!_levLast) return;
    const tp = Math.round(clamp(activeController() === 'assist' ? assistPct : throttleNotch / 8, 0, 1) * 100);
    const bp = emgBrake ? 100 : Math.round(clamp(brakeNotch / 5, 0, 1) * 100);
    if (tp !== _levLast.thr) { _levLast.thr = tp; _paintLever($('levThr'), tp, tp + '%'); }
    if (bp !== _levLast.brk || emgBrake !== _levLast.emg) {
      _levLast.brk = bp; _levLast.emg = emgBrake;
      _paintLever($('levBrk'), bp, emgBrake ? 'EMG' : bp + '%');
      if ($('levBrk')) $('levBrk').classList.toggle('emg', emgBrake);
    }
  }
  function bindLever(el, setFn) {
    if (!el) return;
    const track = el.querySelector('.lv-track');
    let drag = false;
    const apply = (e) => {
      const r = track.getBoundingClientRect();
      setFn(1 - (e.clientY - r.top) / Math.max(1, r.height));
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      drag = true;
      el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      apply(e);
    });
    el.addEventListener('pointermove', (e) => { if (drag) { e.preventDefault(); apply(e); } });
    const end = () => { drag = false; el.classList.remove('dragging'); };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  }
  bindLever($('levThr'), setThrottlePct);
  bindLever($('levBrk'), setBrakePct);
  onClick('btnEmgQuick', () => { ensureAudio(); $('btnEmg').click(); });

  // ---- Next-signal panel: the real station approach signal ahead (55 m before the points) ----
  var _sigLast = { a: '', d: '' };
  function updateSignalPanel() {
    if (!_sigLast) return;
    let best = null, bestRel = Infinity;
    for (const jn of JUNCTIONS) {
      if (jn.dir !== trainDir) continue;
      const rel = (jn.sE - jn.dir * 55 - sPos) * trainDir;
      if (rel > 0 && rel < bestRel) { bestRel = rel; best = jn; }
    }
    const holdOvertake = playerInLoop() && overtakeActive;
    let a = 'g';
    if (best && bestRel < 1500) a = best.aspect || 'g';
    if (kavachLock) a = 'r';
    if (_hudBlocked || holdOvertake) a = 'r';
    const d = best ? (bestRel < 1000 ? Math.round(bestRel / 10) * 10 + ' m' : (bestRel / 1000).toFixed(1) + ' km') : '—';
    if (a !== _sigLast.a) {
      _sigLast.a = a;
      ['r', 'y', 'g'].forEach(k => { const el = $('lamp' + k.toUpperCase()); if (el) el.classList.toggle('on', k === a); });
    }
    if (d !== _sigLast.d) { _sigLast.d = d; _setTxt('sigDist', d); }
  }

  // ---- Cab Tools sheet: one button opens track change, cruise, PA, cab switches, tools ----
  function setToolsOpen(open) {
    const dr = $('moreDrawer'), sc = $('sheetScrim');
    if (dr) dr.classList.toggle('hidden', !open);
    if (sc) sc.classList.toggle('hidden', !open);
  }
  onClick('btnCloseTools', () => setToolsOpen(false));
  onClick('sheetScrim', () => setToolsOpen(false));
  try { liteInit(); } catch (e) { console.warn('[u7] clean HUD init failed', e); }
  ['btnSwitchTrk', 'btnAnnounceNow', 'btnWeather', 'btnTurn', 'btnReset'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('click', () => setToolsOpen(false));
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // =========================================================================
  // 16. INITIALIZATION & MAIN ANIMATION LOOP
  // =========================================================================
  applyTheme(save.theme);
  buildPlayerTrain(currentTrainId);
  placeVehicles(sPos);
  refreshMenuData();

  // ---- Speed streak particles: a sense of velocity at 100+ km/h ----
  const SPEED_LINES = 110;
  const speedGeo = new THREE.BufferGeometry();
  const speedPos = new Float32Array(SPEED_LINES * 6);
  for (let i = 0; i < SPEED_LINES; i++) {
    const k = i * 6;
    speedPos[k] = rand(-2000, 2000); speedPos[k + 1] = rand(1, 9); speedPos[k + 2] = rand(-2000, 2000);
    speedPos[k + 3] = speedPos[k] + 1.5; speedPos[k + 4] = speedPos[k + 1]; speedPos[k + 5] = speedPos[k + 2] + 1.5;
  }
  speedGeo.setAttribute('position', new THREE.BufferAttribute(speedPos, 3));
  const speedMat = new THREE.LineBasicMaterial({ color: 0xe8f1ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  speedMat.userData.dyn = true;
  const speedLines = new THREE.LineSegments(speedGeo, speedMat);
  speedLines.frustumCulled = false;
  scene.add(speedLines);

  // ---- Per-frame atmosphere: sky/horizon follow camera, distance culling, tunnel darkness, lightning, lamps ----
  let tunnelDark = 0;
  const _tlP = new THREE.Vector3(), _tlT = new THREE.Vector3(), _tlR = new THREE.Vector3();
  let _hillsVis = 0.5;
  const _camXZ = new THREE.Vector3();
  function updateAtmosphere(dt) {
    updateWeather(dt);
    updateEnv(dt);
    skyDome.position.copy(camera.position);
    horizonGroup.position.set(camera.position.x, 0, camera.position.z);
    // Horizon mountain height follows the active landscape profile (smoothed)
    const _hTgt = 0.08 + 0.92 * landscapeAt(sPos).hills;
    _hillsVis += (_hTgt - _hillsVis) * Math.min(1, dt * 0.9);
    horizonGroup.scale.y = _hillsVis;
    skyMat.uniforms.time.value = simTime;

    // factory smoke drift (throttled by the degradation ladder)
    const smokeDt = dt * _eff.envAnim;
    for (let sp2 = 0; sp2 < smokePuffs.length; sp2++) {
      const p = smokePuffs[sp2];
      p.phase += smokeDt * p.spd;
      p.spr.position.y = p.baseY + Math.sin(p.phase) * 1.6 + ((p.phase * 0.6) % 3);
      p.spr.material.opacity = 0.34 + 0.16 * Math.sin(p.phase * 0.7);
      p.spr.scale.setScalar(6 + 2.4 * Math.sin(p.phase * 0.5 + 1));
    }

    _camXZ.copy(camera.position);
    const _cm2 = GFX_PRESETS[save.gfx].cullMul ? GFX_PRESETS[save.gfx].cullMul * GFX_PRESETS[save.gfx].cullMul : 1;
    for (let i = 0; i < distCull.length; i++) {
      const e = distCull[i];
      const dx = e.c.x - _camXZ.x, dz = e.c.z - _camXZ.z;
      e.obj.visible = dx * dx + dz * dz < e.r2 * _cm2;
    }

    // tunnel: darken ambient/sun when the camera is inside the bore
    let inTun = false;
    for (const t of tunnels) {
      if (sPos > t.sStart + 6 && sPos < t.sEnd - 6 && (camMode === 1 || camMode === 2 || camMode === 7 || camMode === 0)) { inTun = true; break; }
    }
    tunnelDark += ((inTun ? 1 : 0) - tunnelDark) * Math.min(1, dt * 2.5);
    {
      const inB = inBore(sPos, 30);
      const tl = inB ? 1 : 0;
      _tunLight.intensity += (tl * 1.5 - _tunLight.intensity) * Math.min(1, dt * 3);
      if (_tunLight.intensity > 0.01) {
        getPointRight(sPos, _tlP, _tlT, _tlR);
        _tunLight.position.set(_tlP.x + _tlR.x * (playerSideOff + 1.2) - _tlT.x * trainDir * 14, 6.2, _tlP.z + _tlR.z * (playerSideOff + 1.2) - _tlT.z * trainDir * 14);
      }
    }

    // storm lightning (accessibility: noFlash mode = single soft pulse, no strobing)
    if (envE.rainAmt > 0.85) {
      lightningCd -= dt;
      if (lightningCd <= 0) {
        lightningCd = save.noFlash ? rand(14, 26) : rand(7, 18);
        lightningT = save.noFlash ? 0.3 : 0.55;
        setTimeout(() => playThunder(), randi(400, 1800));
      }
    }
    if (lightningT > 0) {
      lightningT -= dt;
      const ph = (save.noFlash ? 0.3 : 0.55) - lightningT;
      const dbl = save.noFlash ? 1 : (ph < 0.08 || (ph > 0.18 && ph < 0.26)) ? 1 : 0;
      lightningFlash = dbl ? Math.max(lightningFlash, save.noFlash ? 0.35 : 1) : Math.max(0, lightningFlash - dt * 6);
    } else {
      lightningFlash = Math.max(0, lightningFlash - dt * 6);
    }
    skyMat.uniforms.flash.value = lightningFlash * (save.noFlash ? 0.1 : 0.55);
    hemiLight.intensity = envE.hemiInt * (1 - 0.82 * tunnelDark) + lightningFlash * (save.noFlash ? 0.5 : 1.6);
    sunLight.intensity = envE.sunInt * (1 - 0.95 * tunnelDark);

    // headlight glows / beam
    const nightish = Math.max(envE.lights, tunnelDark);
    if (vehicles[0] && vehicles[0].userData.headGlows) {
      vehicles[0].userData.headGlows.forEach(g => { g.visible = headlightOn; });
      vehicles[0].userData.beam.visible = headlightOn && nightish > 0.2 && camMode !== 1 && (!CAB || CAB.state.extLights === 'bright');
    }
    beamMat.opacity = 0.11 * nightish;
    headGlowMat.opacity = 0.55 + 0.45 * nightish;
    { const paxOff = CAB && CAB.caps.pax && CAB.state.paxLights === 'off';
      coachGlowMats.forEach(m => { m.emissiveIntensity = paxOff ? 0 : Math.max(currentWindowGlow, tunnelDark); }); }

    // water ripples
    waterNormal.offset.set(simTime * 0.012, simTime * 0.02);

    // speed streaks flow past the cab
    const spdKmh = Math.abs(speed) * 3.6;
    const streak = clamp((spdKmh - 55) / 80, 0, 1);
    speedMat.opacity = streak * 0.4;
    if (streak > 0.01) {
      getPointRight(sPos, _tmpP, _tmpT, _tmpR);
      const dx = _tmpT.x * trainDir, dz = _tmpT.z * trainDir;
      const len = 1.0 + streak * 2.6;
      const arr = speedGeo.attributes.position.array;
      for (let i = 0; i < SPEED_LINES; i++) {
        const k = i * 6;
        arr[k] -= dx * speed * dt; arr[k + 2] -= dz * speed * dt;
        arr[k + 3] -= dx * speed * dt; arr[k + 5] -= dz * speed * dt;
        const rx = (arr[k] + arr[k + 3]) * 0.5 - camera.position.x;
        const rz = (arr[k + 2] + arr[k + 5]) * 0.5 - camera.position.z;
        if (rx * dx + rz * dz < -14) {
          const ahead = rand(18, 75), side = rand(-26, 26), h = rand(0.6, 10);
          const px = camera.position.x + dx * ahead + _tmpR.x * side;
          const pz = camera.position.z + dz * ahead + _tmpR.z * side;
          arr[k] = px; arr[k + 1] = h; arr[k + 2] = pz;
          arr[k + 3] = px + dx * len; arr[k + 4] = h; arr[k + 5] = pz + dz * len;
        }
      }
      speedGeo.attributes.position.needsUpdate = true;
    }
  }

  function playThunder() {
    if (!audioCtx || !save.sfx || !masterGain) return;
    try {
      const len = audioCtx.sampleRate * 2.6;
      const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        const env = Math.pow(1 - i / len, 2.2) * (i < 2000 ? i / 2000 : 1);
        d[i] = last * 9 * env;
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 180;
      const g = audioCtx.createGain(); g.gain.value = 0.9;
      src.connect(lp); lp.connect(g); g.connect(masterGain);
      src.start();
    } catch (e) {}
  }

  // Loading screen: real route info + real generation timings
  (function () {
    const t0 = performance.now();
    const ls = document.getElementById('loadScreen');
    if (!ls) return;
    try {
      const oS = stations[0], dS = stations[stations.length - 1];
      $('lsRoute').textContent = REGIONAL_RUN
        ? `🗺 Regional journey: ${oS.en} → ${dS.en} · ${stations.length} stations · ${REGIONS_FOR_LOAD()}`
        : `🛤 Campaign corridor: ${oS.en} → ${dS.en} · ${stations.length} stations`;
      $('lsMeta').textContent = `${TRAINS[currentTrainId].ico} ${TRAINS[currentTrainId].name} · ${IR_THEMES[save.theme].ico} ${IR_THEMES[save.theme].name} · est ${Math.round(TRACK_LEN / 1000)} km` + (window.BR3D ? ` · build ${window.BR3D.version}` : '');
      $('lsFill').style.width = '82%';
      _genMs = performance.now() - (window.__bootT0 || t0);
    } catch (e) {}
  })();
  function REGIONS_FOR_LOAD() {
    const set = new Set();
    for (let i = 0; i < 14; i++) set.add(landscapeAt((i / 13) * TRACK_LEN).name);
    return [...set].slice(0, 3).join(' · ');
  }

  // Snap the environment to its initial state (theme clock) before the first frame
  computeEnvTarget();
  envFieldsNum.forEach(f => { envE[f] = envT[f]; });
  envFieldsCol.forEach(f => { envE[f].copy(envT[f]); });
  applyEnvToScene(0.016);
  try { bakeEnvironment(); } catch (e) {}
  gameClock = save.startClock != null ? save.startClock : IR_THEMES[save.theme].clock;
  if (gameClock >= 1440) gameClock -= 1440;

  let lastTime = performance.now();
  let _perfLastNow = 0, _rafLast = 0, __dbgTicking = false, __stallMs = 0;   // UPDATE-03 I15
  const _dbs = new THREE.Vector2();
  // ---- PERFORMANCE PROFILER (measurement only; toggled from Settings/?perf=1) ----
  const PERF = (function () {
    try { window.__BR3D_PERF = window.__BR3D_PERF || window.PerformanceProfiler(); return window.__BR3D_PERF; }
    catch (e) { return null; }
  })();
  try { if (PERF && PERF.attachGl) PERF.attachGl(renderer.getContext()); } catch (e) {}

  // =========================================================================
  // CENTRAL GAME LOOP — one authoritative rAF loop drives every system.
  // Simulation runs at a FIXED 60 Hz timestep (accumulator, capped catch-up —
  // no spiral of death); rendering runs every paced frame and interpolates the
  // train between the last two simulation states, so movement speed is frame-
  // rate independent and coach alignment holds at any FPS.
  // =========================================================================
  const SIM_STEP = 1 / 60;
  const MAX_SUBSTEPS = 4;              // ≤66 ms of catch-up per rendered frame
  let _acc = 0;                        // timestep accumulator
  let _visAlpha = 0;                   // interpolation alpha (prev sim state → next)
  let _lastRendered = 0;
  let _dispHz = 60;                    // measured display refresh estimate
  const _dispDeltas = [];
  let _mmAcc = 0, _hudAcc = 0, _panelAcc = 0, _shadowTick = 0, _paceNext = 0;
  let _aiVisibleCount = 0;

  function _effFpsTarget() {
    if (save.batterySaver) return 30;
    const t = save.fpsTarget;
    if (!t || t === 'auto') return Math.min(MOBILE_LITE ? 90 : 60, _dispHz);   // 4.9.0: 90 Hz phones run at 90 in Auto
    return t;
  }

  var __dbgHold = false, __dbgNoLimit = false, __dbgNoRender = false;
  function animate(now) {
    requestAnimationFrame(animate);
    if (PERF) { if (_rafLast) PERF.lastRafMs = now - _rafLast; _rafLast = now; }
    if (__dbgHold) { _perfLastNow = 0; return; }
    if (_builderUI && _builderUI.isOpen()) { lastTime = now; _perfLastNow = 0; if (PERF) PERF.markGap('builder'); return; }   // UPDATE-02: builder open -> world not rendered
    frameCore(now);
  }
  function frameCore(now) {
    // display refresh-rate estimation from the first ~1.5 s of foreground frames
    if (_dispDeltas.length < 72) {
      if (_lastRendered) _dispDeltas.push(now - _lastRendered);
      if (_dispDeltas.length >= 60) {
        const arr = _dispDeltas.slice().sort((a, b) => a - b);
        const med = arr[arr.length >> 1];
        _dispHz = med > 3 ? Math.min(240, Math.max(30, Math.round(1000 / med))) : 60;
        try { window.__dispHz = _dispHz; } catch (e) {}
      }
    }
    // optional frame limiter (FPS target below display rate)
    const tgt = _effFpsTarget();
    const minFrameMs = tgt > 0 && tgt < _dispHz ? 1000 / tgt : 0;
    if (minFrameMs && !__dbgNoLimit) {
      // 4.9.0: phase-locked pacing — render on the vsync closest to the ideal time (90 Hz + 60 target = 2 of every 3
      // vsyncs = 60 fps; the old 'elapsed < interval' gate rendered every 2nd vsync = 45 fps, uneven on 60 Hz panels)
      if (now + 0.4 * (1000 / Math.max(30, _dispHz)) < _paceNext) return;
      _paceNext = Math.max(_paceNext + minFrameMs, now);
    } else _paceNext = now;
    const renderDt = Math.min(Math.max((now - lastTime) / 1000, 0.0001), 0.1);   // SIMULATION delta (clamped for stability)
    lastTime = now;
    // UPDATE-03 I15: genuine, unclamped interval since the previous RENDERED frame (profiler only)
    const _rawMs = _perfLastNow ? now - _perfLastNow : 0;
    _perfLastNow = now;
    if (__stallMs > 0) { const _st = performance.now(); while (performance.now() - _st < __stallMs) { /* test stall */ } __stallMs = 0; }
    _lastRendered = now;
    simTime += renderDt;

    // ---- fixed-timestep simulation ----
    const _pf0 = performance.now();
    if (running) {
      _acc += renderDt;
      let steps = 0;
      while (_acc >= SIM_STEP && steps < MAX_SUBSTEPS) { step(SIM_STEP); _acc -= SIM_STEP; steps++; }
      if (_acc > SIM_STEP * MAX_SUBSTEPS) _acc = SIM_STEP;
      _visAlpha = clamp(_acc / SIM_STEP, 0, 1);
      // UPDATE-01: AI advances by the simulated time of THIS frame (v4.3 always
      // passed one SIM_STEP per rendered frame: half speed at 30 fps, 1.5x at 90)
      if (steps > 0) updateAiTrains(steps * SIM_STEP, sPos);
      const _fdt = Math.min(renderDt, 0.05);   // 4.9.0: decor on real frame time (was one SIM_STEP per frame: slow-motion at 30 fps)
      updateTraffic(_fdt);
      if (ENV) ENV.update(_fdt);
      updateAmbience(_fdt);
      _liteOdd = !_liteOdd; _liteAcc += _fdt;
      if (!MOBILE_LITE || _liteOdd) { updateInteriors(_liteAcc); updateCrowds(_liteAcc); _liteAcc = 0; }
      animateWorld(_fdt);
    } else {
      _visAlpha = 0;
      placeVehicles(sPos, simTime, 0);
    }
    const _pfSim = performance.now() - _pf0;

    // ---- visual update (interpolated lead position) ----
    const _pf1 = performance.now();
    const sVis = prevS + (sPos - prevS) * _visAlpha;
    if (running) placeVehicles(sVis, simTime, clamp(Math.abs(speed) / TRAINS[currentTrainId].max, 0, 1), renderDt);
    placeAiMeshes(_freeFocusS != null ? _freeFocusS : sVis);   // UPDATE-02 Phase H: AI meshes near a far free camera
    updateCamera(renderDt, sVis);
    cplFrame(renderDt);
    u7Frame2();
    if (__shotCam) {
      const Q = __shotCam, P3 = new THREE.Vector3(), T3 = new THREE.Vector3(), R3 = new THREE.Vector3();
      getPointRight(Q.s, P3, T3, R3);
      camera.position.set(P3.x + R3.x * (Q.off || 0) - T3.x * (Q.back || 0), Q.h, P3.z + R3.z * (Q.off || 0) - T3.z * (Q.back || 0));
      getPointRight(Q.ls != null ? Q.ls : Q.s, P3, T3, R3);
      camera.lookAt(P3.x + R3.x * (Q.loff || 0), Q.ly || 0, P3.z + R3.z * (Q.loff || 0));
    }
    if (!_chunksBooted) { _chunksBooted = true; _chLoadT0 = performance.now(); }   // UPDATE-03 I16: no synchronous boot build
    updateWorldChunks(sPos);
    updateAtmosphere(renderDt); // per-frame: distance-culling + horizon/sky follow the CAMERA (visual layer)
    updateAdaptive(renderDt);
    _hudAcc += renderDt;
    if (_hudAcc >= 0.1) { _hudAcc = 0; updateHud(); if (_liteOn) liteHudTick(); }
    _mmAcc += renderDt;
    if (_mmAcc >= 0.1) {
      _mmAcc = 0;
      if (!_liteOn) drawRouteMinimap($('minimap'), sVis);   // 4.9.0: no minimap on the clean HUD (map is in Cab Tools)
      if (!$('bigMap').classList.contains('hidden')) drawMapCanvas($('bigMap'), true, sVis);
    }
    const _pfVis = performance.now() - _pf1;

    // ---- render submission ----
    const _pf2 = performance.now();
    if (window.__u6View) { const V = window.__u6View, R = stationGroupReg.get(V.id);   // UPDATE-06 debug view
      if (R && R.g.userData.u6) { const u = R.g.userData.u6, ax = (V.x != null ? V.x : u.xF), tgt = R.g.localToWorld(new THREE.Vector3(ax, V.ty || 6, V.tz || 0));
        camera.position.copy(R.g.localToWorld(new THREE.Vector3(ax + (V.dx != null ? V.dx : 40), V.h || 14, V.dz || 0))); camera.lookAt(tgt); camera.updateMatrixWorld(); } }
    if (!__dbgNoRender) { if (PERF) PERF.gpuBegin(); renderer.render(scene, camera); if (PERF) PERF.gpuEnd(); }
    const _pfRen = performance.now() - _pf2;
    // UPDATE-03 I16: GPU upload estimate = render-time excess of a frame that made a finished chunk visible
    if (!__dbgNoRender) {
      if (_chAttached && _renEma > 0) { if (_chSys) _chSys.sched.noteUpload(Math.max(0, _pfRen - _renEma)); }
      else _renEma = _renEma ? _renEma + (_pfRen - _renEma) * 0.1 : _pfRen;
      _chAttached = 0;
    }

    // throttled shadow refresh (low-end presets)
    if (!renderer.shadowMap.autoUpdate && (_shadowTick++ % 2 === 0)) renderer.shadowMap.needsUpdate = true;

    if (PERF) {
      renderer.getDrawingBufferSize(_dbs);
      const _ex = {
        chunks: worldChunks.size, plans: SEG_PLAN.length, aiTotal: aiTrains.length, aiVisible: _aiVisibleCount,
        resScale: _resScale, target: tgt, hz: _dispHz, bufW: _dbs.x, bufH: _dbs.y, preset: GFX_PRESETS[save.gfx] && GFX_PRESETS[save.gfx].name,
        degrade: _degrade, simDtMs: renderDt * 1000, rawMs: _rawMs, chunkSched: window.__BR3D_CHUNKS ? window.__BR3D_CHUNKS.statsLite() : null
      };
      PERF.lastSimDtMs = renderDt * 1000;
      // only rendered frames of the ACTIVE session are statistics; debug-stepped / paused / menu frames are not
      if (__dbgTicking || __dbgNoRender) { PERF.noteDebugFrame(); PERF.lastExtras = _ex; }
      else if (!running || document.body.classList.contains('inMenu')) { PERF.noteInactiveFrame(); PERF.lastExtras = _ex; }
      else PERF.pushFrame(_rawMs, _pfSim, _pfVis, _pfRen, renderer.info, _ex);
    }
    if (PERF && PERF.overlayEnabled) {
      _panelAcc += renderDt;
      if (_panelAcc >= 0.5) {
        _panelAcc = 0;
        const pp = document.getElementById('perfPanel');
        if (pp && pp.style.display !== 'none') pp.textContent = PERF.format();
      }
    }

    // UPDATE-03 I16: the loading screen closes when the chunks around the train are really built (v4.5 jumped to
    // 100 % on the first frame); the bar shows the measured progress of that work. Safety: 30 s, then it closes.
    const _ls = document.getElementById('loadScreen');
    if (_ls && !_ls.classList.contains('done') && !_ls.dataset.closing) {
      const lp = chunkLoadProgress();
      const f = document.getElementById('lsFill');
      _lsMaxW = Math.max(_lsMaxW, 82 + 18 * lp.frac);   // never moves backwards when the window gains an area
      if (f) f.style.width = _lsMaxW.toFixed(1) + '%';
      let st = document.getElementById('lsStage');
      if (!st && f && f.parentNode) { st = document.createElement('div'); st.id = 'lsStage'; st.style.cssText = 'font-size:10.5px;color:#94a3b8;margin:4px 0 2px'; f.parentNode.insertAdjacentElement('afterend', st); }
      if (st) st.textContent = `Building scenery around the train: ${lp.done} / ${lp.n} areas · ${Math.round(lp.frac * 100)} %`;
      const late = performance.now() - _chLoadT0 > 30000;
      if (lp.ready || late) {
        _chLoadTimedOut = !lp.ready;
        _chunkLoading = false; _ls.dataset.closing = '1';
        if (f) f.style.width = '100%';
        setTimeout(() => _ls.classList.add('done'), 250);
      }
    } else if (_chunkLoading) _chunkLoading = false;
  }

  // ---- application lifecycle: pause rendering & audio in background, no
  // simulation jumps on resume (Android/WebView + desktop tab switching) ----
  let _wasRunning = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      _wasRunning = running;
      if (PERF) PERF.markGap('hidden'); _perfLastNow = 0;
      if (running) {
        running = false;
        // persist only real gameplay progress — never touch storage during
        // menu flows (e.g. an import's scheduled reload would be wiped)
        try { persist(); } catch (e) {}
      }
      try { if (audioCtx) audioCtx.suspend(); } catch (e) {}
    } else {
      lastTime = performance.now();
      _acc = 0;
      _lastRendered = 0;
      _perfLastNow = 0; if (PERF) PERF.markGap('resume');
      try { if (audioCtx) audioCtx.resume(); } catch (e) {}
      if (_wasRunning) running = true;
    }
  });

  // =========================================================================
  // 20. LIVING-WORLD GAMEPLAY SYSTEMS — economy, achievements, auto-drive,
  //     extended cameras, game modes, road traffic, adaptive graphics
  // =========================================================================

  // ---- auto-drive controller (Passenger / Cinematic / Endless) ----
  const autoPilot = { on: false, phase: 'run', dwell: 0, endless: false, legs: 0, modeName: '', cine: false, cineT: 0 };
  function autoDriveCtl(dt, spec) {
    if (!autoPilot.on) return;
    let nextSt = null, d = 0;
    for (let k = 0; k < stations.length; k++) {
      const st = stations[trainDir > 0 ? k : stations.length - 1 - k];
      const dd = (stopTargetS(st, trainDir) - sPos) * trainDir;
      if (autoPilot.phase === 'dwell' ? dd > -stopTol() - 2 : dd > stopTol() * 0.5) { nextSt = st; d = dd; break; }
    }
    if (!nextSt) { nextSt = stations[trainDir > 0 ? stations.length - 1 : 0]; d = (stopTargetS(nextSt, trainDir) - sPos) * trainDir; }
    let vT = 15.5;
    if (autoPilot.phase === 'stop') {
      vT = Math.sqrt(2 * 0.8 * Math.max(0, d - 0.5));
      if (Math.abs(d) < stopTol() && Math.abs(speed) < 0.35) {
        autoPilot.phase = 'dwell';
        autoPilot.dwell = 20;
        doorsOpen = true;
      }
    } else if (autoPilot.phase === 'dwell') {
      vT = 0;
      autoPilot.dwell -= dt;
      if (autoPilot.dwell <= 0 && !(PAX && PAX.visit && !PAX.exchangeDone)) {
        doorsOpen = false;
        // endless mode: bounce at the terminus, count legs
        if (autoPilot.endless && (nextSt.idx === stations.length - 1 || nextSt.idx === 0)) {
          trainDir = -trainDir;
          reverserDir = 1;   // UPDATE-05: relative to the cab
          autoPilot.legs++;
          save.stats.endlessLegs = autoPilot.legs;
          if (jOnce('leg.' + autoPilot.legs, 80, 12)) award(80, 12, `Endless leg ${autoPilot.legs} complete`);
          if (autoPilot.legs >= 3) unlockAch('endless');
        }
        autoPilot.phase = 'run';
      }
    }
    if (autoPilot.phase === 'run' && d < Math.max(90, speed * speed / 2.0 + 70)) autoPilot.phase = 'stop';
    if (autoPilot.phase === 'stop' && d < 40 && Math.abs(speed) > 3.2) emgBrake = false;
    const err = vT - Math.abs(speed);
    if (vT < 0.2 || err < -0.4) {
      throttleNotch = 0;
      brakeNotch = clamp(Math.round(-err * 1.7) || 1, 1, 9);
      emgBrake = (autoPilot.phase === 'stop' && d < 30 && Math.abs(speed) > 3.2);
    } else if (err > 0.4) {
      brakeNotch = 0;
      emgBrake = false;
      throttleNotch = clamp(Math.round(1 + err * 0.55), 1, spec.freight ? 7 : 8);
    } else {
      throttleNotch = throttleNotch > 0 ? 1 : 0;
      brakeNotch = 0;
      emgBrake = false;
    }
  }

  // ---- extended camera set (12 modes) ----
  const freeCam = { th: 2.3, ph: 0.34, r: 40, h: 9, drag: false, px: 0, py: 0, pinch: 0 };
  // ---- UPDATE-02 Phase H: free camera (core/u2/free-camera.js) -------------------------------------------
  var _freeFocusS = null;
  var FREECAM = window.BR3D_FREECAM || null;
  const _fhP = new THREE.Vector3(), _fhT = new THREE.Vector3(), _fhR = new THREE.Vector3();
  function freeTrainLabel(ai) {
    const sv = typeof aiSvc === 'function' ? aiSvc(ai) : null;
    return sv && sv.s && sv.s.no ? sv.s.no + ' ' + (sv.s.name || ai.label) : ai.label;
  }
  if (FREECAM) {
    try {
      FREECAM.attach({
        THREE, camera, scene,
        getCam: () => camMode,
        setCam: (n) => { camMode = n; tracksideSet = false; $('camLbl').textContent = `📷 ${CAM_NAMES[n] || n}`; updateCabDeskUI(); },
        groundY: (x, z) => hillHeightAt(x, z),
        routeNearest: (x, z) => { const r = routeTrueDist(x, z); return { d: r.d, s: r.u * TRACK_LEN }; },
        trackPose: (sq, off, P, T) => {
          getPointRight(clamp(sq, 0, TRACK_LEN), _fhP, _fhT, _fhR);
          P.set(_fhP.x + _fhR.x * off, _fhP.y, _fhP.z + _fhR.z * off);
          if (T) T.copy(_fhT);
          return P;
        },
        trains: () => {
          const L = [{ label: 'You · ' + ((TRAINS[currentTrainId] && TRAINS[currentTrainId].name) || 'your train'), kind: 'you', s: sPos }];
          for (let i = 0; i < aiTrains.length; i++) L.push({ label: freeTrainLabel(aiTrains[i]), kind: 'ai', s: aiTrains[i].s });
          return L;
        },
        // i = 0 your loco, 1.. AI trains (lead vehicle). P = position, T = horizontal heading (unit)
        trainPose: (i, P, T) => {
          if (i === 0) {
            const v = vehicles[0]; if (!v) return false;
            P.copy(v.position);
            getPointRight(clamp(sPos, 0, TRACK_LEN), _fhP, _fhT, _fhR);
            T.set(_fhT.x * trainDir, 0, _fhT.z * trainDir).normalize();
            return true;
          }
          const ai = aiTrains[i - 1]; if (!ai) return false;
          getPointRight(clamp(ai.s, 0, TRACK_LEN), _fhP, _fhT, _fhR);
          T.set(_fhT.x * ai.dir, 0, _fhT.z * ai.dir).normalize();
          const m = ai.meshes && ai.meshes[0];
          if (ai._vis && m && m.visible) P.copy(m.position);
          else P.set(_fhP.x + _fhR.x * ai.sideOff, _fhP.y + RIDE_Y, _fhP.z + _fhR.z * ai.sideOff);
          return true;
        },
        stations: () => stations.map(st => ({ en: st.en, hi: st.hi, s: st.s })),
        // walking surface of the track bed (sleeper top) across the main line / station yard tracks, else null
        trackBedY: (x, z) => {
          const r = routeTrueDist(x, z); if (r.d > 70) return null;
          const sq = r.u * TRACK_LEN;
          getPointRight(clamp(sq, 0, TRACK_LEN), _fhP, _fhT, _fhR);
          const l = (x - _fhP.x) * _fhR.x + (z - _fhP.z) * _fhR.z;
          const env = yardEnvelopeAt(sq, 0);
          const lo = env ? env.lo : -5.2, hi = env ? env.hi : 0;
          return l >= lo - 2.6 && l <= hi + 2.6 ? _fhP.y - 0.05 : null;
        },
        inTunnelAt: (sq) => sq >= 0 && inBore(sq, 2.5),
        fovMul: () => (save.fov === 1 ? 1.18 : save.fov === 2 ? 0.82 : 1),
        setFocus: (f) => { _freeFocusS = f; },
        exit: () => { camMode = 0; tracksideSet = false; $('camLbl').textContent = `📷 ${CAM_NAMES[0]}`; updateCabDeskUI(); msg(`📷 Camera: ${CAM_NAMES[0]}`); },
        msg: (t) => msg(t, 1800),
        inMenu: () => document.body.classList.contains('inMenu') || !running,
      });
    } catch (e) { console.warn('[U2] free camera unavailable', e); FREECAM = null; }
  }
  // UPDATE-01 (I05): uses the INTERPOLATED render position and reusable vectors
  const _ciA = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3() };
  function camInteriorAnchor(i, sNow) {
    const so = (sNow === undefined ? sPos : sNow) - trainDir * (9.5 + 17.85 * i);
    getPointRight(so, _ciA.p, _ciA.t, _ciA.r);
    _ciA.p.y += RIDE_Y;
    return _ciA;
  }
  const _cwP = new THREE.Vector3(), _cwT = new THREE.Vector3(), _cwR = new THREE.Vector3();
  const _cwP2 = new THREE.Vector3(), _cwT2 = new THREE.Vector3(), _cwR2 = new THREE.Vector3();
  {
    const cvs = document.getElementById('canvas');
    if (cvs) {
      cvs.addEventListener('pointerdown', e => {
        if (camMode !== 11) return;
        freeCam.drag = true; freeCam.px = e.clientX; freeCam.py = e.clientY;
      });
      window.addEventListener('pointermove', e => {
        if (!freeCam.drag) return;
        freeCam.th -= (e.clientX - freeCam.px) * 0.006;
        freeCam.ph = clamp(freeCam.ph + (e.clientY - freeCam.py) * 0.004, 0.06, 1.2);
        freeCam.px = e.clientX; freeCam.py = e.clientY;
      });
      window.addEventListener('pointerup', () => { freeCam.drag = false; });
      cvs.addEventListener('wheel', e => { if (camMode === 11) { freeCam.r = clamp(freeCam.r + e.deltaY * 0.03, 8, 160); e.preventDefault(); } }, { passive: false });
      cvs.addEventListener('touchmove', e => {
        if (camMode !== 11 || e.touches.length !== 2) return;
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (freeCam.pinch) freeCam.r = clamp(freeCam.r * (freeCam.pinch / d), 8, 160);
        freeCam.pinch = d;
      }, { passive: true });
      cvs.addEventListener('touchend', () => { freeCam.pinch = 0; });
    }
  }
  const CINE_ORDER = [0, 5, 6, 3, 7, 9];
  function updateCinematic(dt) {
    if (!autoPilot.cine) return;
    autoPilot.cineT -= dt;
    if (autoPilot.cineT <= 0) {
      autoPilot.cineT = 11;
      const next = CINE_ORDER[(CINE_ORDER.indexOf(camMode) + 1) % CINE_ORDER.length];
      camMode = next;
    }
  }

  // ---- game modes ----
  let modeSession = null;
  function modeTag(name) {
    modeSession = name;
    save.stats.modesTried = Math.max(save.stats.modesTried || 0, (save.stats.modesTried || 0) + (modeSession !== save._lastMode ? 1 : 0));
    save._lastMode = name;
    persist();
  }
  function nearestIdx() {
    let best = 0, bd = Infinity;
    stations.forEach((st, i) => { const d = Math.abs(st.s - sPos); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function chainFromHere(nStops, tol) {
    // build a judged chain of the next nStops ahead (direction aware)
    resetLevelRuntime();
    activeMission = null;
    const stops = [];
    for (const st of stations) {
      if ((st.s - sPos) * trainDir > 60) stops.push({ st: st.idx, tol });
      if (stops.length >= nStops) break;
    }
    if (stops.length) lvlChain = { stops, idx: 0 };
    return stops;
  }
  function startTimetableRun() {
    ensureAudio();
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    const stops = chainFromHere(3, 25);
    lvlRules.onTime = true;
    closeAllMenus();
    running = true;
    modeTag('timetable');
    msg(`🕐 Timetable Run: ${stops.length} judged halts · be on time!`, 4200);
    if (stops.length) unlockAch('timetable');
  }
  function startFreightContract() {
    ensureAudio();
    buildPlayerTrain('wag9');
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    const stops = chainFromHere(2, 30);
    closeAllMenus();
    running = true;
    modeTag('freight');
    save.stats.tonnes = (save.stats.tonnes || 0) + 900;
    award(120, 20, 'Freight contract accepted · 900 t');
    msg(`📦 Freight Contract: haul to ${stations[stops[0] ? stops[0].st : stations.length - 1].en}`, 4200);
    evaluateAch();
  }
  function startPassengerTour() {
    ensureAudio();
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    running = true;
    autoPilot.on = true; autoPilot.phase = 'run'; autoPilot.cine = false; autoPilot.endless = false;
    camMode = 8;
    modeTag('passenger');
    save.stats.modesTried = save.stats.modesTried || 0;
    unlockAch('passenger');
    msg('🪟 Passenger Tour: sit back — the driver has the controls (VIEW to look around)', 5000);
  }
  function startCinematicTour() {
    ensureAudio();
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    running = true;
    autoPilot.on = true; autoPilot.phase = 'run'; autoPilot.endless = false;
    autoPilot.cine = true; autoPilot.cineT = 11;
    document.body.classList.add('cineMode');
    modeTag('cine');
    unlockAch('cine');
    msg('🎬 Cinematic Tour: auto-drive + camera cycling · tap ☰ to exit', 5000);
  }
  function startEndlessJourney() {
    ensureAudio();
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    running = true;
    autoPilot.on = true; autoPilot.phase = 'run'; autoPilot.cine = false; autoPilot.endless = true;
    modeTag('endless');
    msg('♾️ Endless Journey: the train shuttles forever — earn coins per leg', 5000);
  }
  function startChallengeStops() {
    ensureAudio();
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    const stops = chainFromHere(3, 20);
    closeAllMenus();
    running = true;
    modeTag('challenge');
    msg(`🎯 Perfect Stops Challenge: 3 halts within ±20 m`, 4200);
  }
  function startCustomScenario() {
    ensureAudio();
    const sc = save.scenario;
    if (sc) {
      applyTheme(IR_THEMES.findIndex(t => t.name === sc.theme) || 0);
      save.timeScale = (typeof sc.timeScale === 'number' && sc.timeScale >= 0) ? sc.timeScale : 1;
      gameClock = sc.clock || 420;
    }
    buildPlayerTrain(currentTrainId);
    resetRunState(0, 1);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    running = true;
    modeTag('custom');
    unlockAch('custom');
    msg('🧪 Custom Scenario launched (route = planner selection · configure in Game Modes)', 4500);
  }
  function startFestivalSpecial() {
    ensureAudio();
    const diwali = IR_THEMES.findIndex(t => t.fest);
    if (diwali >= 0) applyTheme(diwali);
    save.garland = true;
    buildPlayerTrain(currentTrainId);
    resetRunState(nearestIdx(), trainDir);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    running = true;
    modeTag('festival');
    msg('🪔 Festival Special: Diwali lights, festive crowds, marigold garland on!', 5000);
    evaluateAch();
  }
  function saveScenario() {
    save.scenario = {
      route: location.hash || '#from=tatanagar&to=patna',
      theme: IR_THEMES[save.theme].name,
      timeScale: save.timeScale,
      clock: Math.round(gameClock),
      train: currentTrainId
    };
    persist();
    msg('💾 Scenario saved locally', 3000);
  }

  // mode-mode station stop rewards hook
  const _origMissionStopEvent = missionStopEvent;
  missionStopEvent = function (stIdx, distToCenter) {
    _origMissionStopEvent(stIdx, distToCenter);
    const st = stations[stIdx];
    if (st && jOnce('halt.' + (PAX && PAX.visit ? PAX.visit.id : 'st' + stIdx), modeSession ? 15 : 0, modeSession ? 4 : 0)) {
      save.stats.stops = (save.stats.stops || 0) + 1;
      if (st.stCode === 'BR') save.stats.biharStops = (save.stats.biharStops || 0) + 1;
      else save.stats.jhStops = (save.stats.jhStops || 0) + 1;
      if (distToCenter <= 5) { save.stats.perfect = (save.stats.perfect || 0) + 1; unlockAch('perfect'); }
      if (modeSession) award(15, 4, `${st.en} halt`);
      evaluateAch();
    }
  };

  // ---- camera additions in updateCamera ----
  const _origUpdateCamera = updateCamera;
  updateCamera = function (dt, sNow) {
    const sV = sNow === undefined ? sPos : sNow; // UPDATE-01 (I05): interpolated render position
    updateCinematic(dt);
    if (FREECAM) FREECAM.setActive(camMode === 11);   // UPDATE-02 Phase H (every view; 7-10 return early below)
    { const nearWant = (camMode === 1 && cabShell && cabShell.userData.views) || ((camMode === 7 || camMode === 8) && interiorCoachIdx >= 0 && INTR) ? 0.25 : 0.4;
      if (camera.near !== nearWant) { camera.near = nearWant; camera.updateProjectionMatrix(); } }
    if ((camMode === 7 || camMode === 8) && interiorCoachIdx >= 0 && INTR) {
      ensureInterior();
      const iv = vehicles[interiorCoachIdx], IV = iv && iv.userData.interior && iv.userData.interior.userData.views;
      if (IV) {
        const w = IV[SUBVIEW[camMode][_intrView[camMode] % SUBVIEW[camMode].length]] || IV.aisle;
        const sx = camMode === 7 && (_intrView[7] % 2) === 1 ? -1 : 1;
        const sway = Math.sin(simTime * 1.7) * 0.012 * (camVib() > 0 ? 1 : 0);
        vehLocalToWorld(interiorCoachIdx, sV, w.p[0] * sx, w.p[1] + sway, w.p[2], camera.position);
        vehLocalToWorld(interiorCoachIdx, sV, w.l[0] * sx, w.l[1], w.l[2], camLook);
        const fm = save.fov === 1 ? 1.18 : save.fov === 2 ? 0.82 : 1;
        camera.fov = (camMode === 7 ? 58 : 64) * fm;
        camera.updateProjectionMatrix();
        camera.lookAt(camLook);
        return;
      }
    }
    if (camMode === 8 && INTR && interiorCoachIdx < 0) {   // freight: no passenger interior -> v4.4 flank view
      const fovMul = save.fov === 1 ? 1.18 : save.fov === 2 ? 0.82 : 1;
      _origUpdateCamera(dt, sNow); camera.fov = camera.fov * fovMul; camera.updateProjectionMatrix(); return;
    }
    if (camMode === 8) { // Interior
      const a = camInteriorAnchor(2, sV); // second coach behind the loco
      const fovMul = save.fov === 1 ? 1.18 : save.fov === 2 ? 0.82 : 1;
      const sway = Math.sin(simTime * 1.7) * 0.012 * (camVib() > 0 ? 1 : 0);
      camera.position.set(a.p.x + a.r.x * 0.9 + a.t.x * 6.4, a.p.y + 2.35 + sway, a.p.z + a.r.z * 0.9 + a.t.z * 6.4);
      camLook.set(a.p.x + a.r.x * 0.9 + a.t.x * 34, a.p.y + 2.1, a.p.z + a.r.z * 0.9 + a.t.z * 34);
      camera.position.y += 0; // (UPDATE-01: seated eye height follows the coach floor incl. RIDE_Y)
      camera.fov = 62 * fovMul;
      camera.updateProjectionMatrix();
      camera.lookAt(camLook);
      return;
    }
    if (camMode === 9) { // Wheel
      const so = sV - trainDir * 5;
      const p = _cwP, t = _cwT, r = _cwR;
      getPointRight(so, p, t, r);
      camera.position.set(p.x + r.x * 2.3, p.y + 1.15 + RIDE_Y, p.z + r.z * 2.3);
      camLook.set(p.x + t.x * trainDir * 6, p.y + 0.9 + RIDE_Y, p.z + t.z * trainDir * 6);
      camera.fov = 55;
      camera.updateProjectionMatrix();
      camera.lookAt(camLook);
      return;
    }
    if (camMode === 10) { // Platform
      let best = null, bd = 1e9;
      for (const st of stations) { const d2 = Math.abs(st.s - sPos); if (d2 < bd) { bd = d2; best = st; } }
      if (best) {
        const p = _cwP, t = _cwT, r = _cwR;
        getPointRight(best.s, p, t, r);
        camera.position.set(p.x + r.x * 12.5, 3.4, p.z + r.z * 12.5);
        const tp = _cwP2, tt = _cwT2, tr = _cwR2;
        getPointRight(sV, tp, tt, tr);
        camLook.copy(tp); camLook.y += 2.4;
        camera.fov = 46;
        camera.updateProjectionMatrix();
        camera.lookAt(camLook);
        return;
      }
    }
    if (camMode === 11 && FREECAM && FREECAM.update(dt, sV)) return;
    if (camMode === 11) { // Free (v4.4 fallback)
      const p = _cwP, t = _cwT, r = _cwR;
      getPointRight(sV, p, t, r);
      const cx = p.x + Math.cos(freeCam.th) * Math.cos(freeCam.ph) * freeCam.r;
      const cz = p.z + Math.sin(freeCam.th) * Math.cos(freeCam.ph) * freeCam.r;
      const cy = Math.max(1.4, freeCam.h + Math.sin(freeCam.ph) * freeCam.r);
      camera.position.set(cx, cy, cz);
      camLook.copy(p); camLook.y += 2.6;
      camera.fov = 55;
      camera.updateProjectionMatrix();
      camera.lookAt(camLook);
      return;
    }
    const fovMul = save.fov === 1 ? 1.18 : save.fov === 2 ? 0.82 : 1;
    _origUpdateCamera(dt, sNow);
    camera.fov = camera.fov * fovMul;
    camera.updateProjectionMatrix();
  };

  // STAGE 3: camera vs relief. Any camera (chase, trackside, drone, free,
  // platform, cinematic) that would end up inside a hill is lifted above the
  // ground; inside a tunnel mountain it is kept within the lined bore so the
  // player always sees the train in the tunnel, never the rock's inside.
  const _ccP = new THREE.Vector3(), _ccT = new THREE.Vector3(), _ccR = new THREE.Vector3();
  let _camReliefFix = 0;
  function clampCamRelief(sNow) {
    if (camMode === 11 && FREECAM && !FREECAM.anchoredToPlayer()) return;   // UPDATE-02 Phase H: the module clamps to the ground itself
    if (!RELIEF.length || !running || camMode === 1 || camMode === 8 || camMode === 9 || (camMode === 7 && interiorCoachIdx >= 0 && INTR)) return;
    const cp = camera.position, s0 = sNow === undefined ? sPos : sNow;
    getPointRight(s0, _ccP, _ccT, _ccR);
    let s = s0 + (cp.x - _ccP.x) * _ccT.x + (cp.z - _ccP.z) * _ccT.z;
    if (!reliefSiteAt(s, 40)) return;
    for (let it = 0; it < 2; it++) {
      getPointRight(clamp(s, 0, TRACK_LEN), _ccP, _ccT, _ccR);
      s += (cp.x - _ccP.x) * _ccT.x + (cp.z - _ccP.z) * _ccT.z;
    }
    getPointRight(clamp(s, 0, TRACK_LEN), _ccP, _ccT, _ccR);
    const l = (cp.x - _ccP.x) * _ccR.x + (cp.z - _ccP.z) * _ccR.z;
    if (Math.abs(l) > 455) return;
    const ground = fineTerrainYAt(s, l);
    let moved = false;
    if (inBore(s, 2.5) && cp.y < ground + 1.0) {
      const lim = BORE_HW - 1.4;
      const lc = clamp(l, RELIEF_C - lim, RELIEF_C + lim);
      const dl = (lc - RELIEF_C) / BORE_HW;
      const crown = BORE_WALL + BORE_ARCH * Math.sqrt(Math.max(0, 1 - dl * dl)) - 1.2;
      const y = clamp(cp.y, 1.3, crown);
      if (Math.abs(lc - l) > 1e-3 || Math.abs(y - cp.y) > 1e-3) { cp.set(_ccP.x + _ccR.x * lc, y, _ccP.z + _ccR.z * lc); moved = true; }
    } else if (!inBore(s, 2.5) && cp.y < ground + 1.6) {
      cp.y = ground + 1.6; moved = true;
    }
    if (moved) { _camReliefFix++; camera.lookAt(camLook); }
  }
  const _updCamS2 = updateCamera;
  updateCamera = function (dt, sNow) {
    _updCamS2(dt, sNow);
    clampCamRelief(sNow);
  };

  // ---- road traffic inside chunks ----
  const roadCarGeos = {
    car: new THREE.BoxGeometry(1.8, 1.35, 4.1),
    auto: new THREE.BoxGeometry(1.6, 1.7, 2.9),
    bus: new THREE.BoxGeometry(2.5, 2.9, 9.4),
    truck: new THREE.BoxGeometry(2.4, 2.8, 7.8)
  };
  const roadCarMats = [0xd946ef, 0x3b82f6, 0xfacc15, 0x22c55e, 0xef4444, 0xe2e8f0, 0x0f172a].map(c => new THREE.MeshLambertMaterial({ color: c }));
  const roadPlaneMat = new THREE.MeshLambertMaterial({ color: 0x4a4d52 });
  const ROAD_N = { 0: 0, 1: 2, 2: 4, 3: 6, 4: 8 };
  function addChunkRoad(chunk, plan) {
    // STAGE 3: the parallel road is a flat plain road; it does not climb the hills
    const rng = mulberry32(hashStr('road:' + plan.key));
    const P = landscapeAt((plan.sA + plan.sB) / 2);
    if (P.urban < 0.14 && rng() > 0.55) return;
    const side = (rng() < 0.5 ? 1 : -1) * (plan.rev ? -1 : 1);
    if (RELIEF.some(R => R.sc + R.A > plan.sA - 120 && R.sc - R.A < plan.sB + 120 &&
        (R.kind !== 'side' || (Math.sign(R.lc - RELIEF_C) === side && Math.abs(side * 118 - R.lc) < R.wl + 40)))) return;
    const segLen = 240;
    const nSeg = Math.max(1, Math.round(plan.len / segLen));
    for (let i = 0; i < nSeg; i++) {
      const sMid = plan.sA + (i + 0.5) * (plan.len / nSeg);
      getPointRight(sMid, _tmpP, _tmpT, _tmpR);
      const g = new THREE.PlaneGeometry(7.5, plan.len / nSeg + 2);
      const road = new THREE.Mesh(g, roadPlaneMat);
      road.rotation.x = -Math.PI / 2;
      road.rotation.z = -Math.atan2(_tmpT.x, _tmpT.z);
      const rx = _tmpP.x + _tmpR.x * side * 118, rz = _tmpP.z + _tmpR.z * side * 118;
      road.position.set(rx, hillHeightAtDry(rx, rz) + 0.12, rz);
      road.receiveShadow = false;
      road.userData.noMerge = true;
      chunk.group.add(road);
      chunk.disposables.push(g);
      // UPDATE-02: a road segment over a river/stream gets a deck + piers (never floats or dives)
      if (ENV && ENV.maybeWetS(sMid, plan.len / nSeg)) {
        const half = plan.len / nSeg / 2;
        let wet = false;
        for (let q = -4; q <= 4 && !wet; q++) { const xq = rx + _tmpT.x * half * q / 4, zq = rz + _tmpT.z * half * q / 4; if (ENV.wetAt(xq, zq, 4)) wet = true; }
        if (wet) {
          const yaw = Math.atan2(_tmpT.x, _tmpT.z), deckG = new THREE.BoxGeometry(8.6, 0.8, half * 2 + 2);
          const deck = new THREE.Mesh(deckG, concreteMat); deck.position.set(rx, road.position.y - 0.45, rz); deck.rotation.y = yaw; deck.userData.noMerge = true;
          chunk.group.add(deck); chunk.disposables.push(deckG);
          for (let q = -half + 12; q < half - 6; q += 18) {
            const xq = rx + _tmpT.x * q, zq = rz + _tmpT.z * q, yb = hillHeightAt(xq, zq);
            if (yb > road.position.y - 1.2) continue;
            const ph = road.position.y - 0.85 - yb + 0.8, pg = new THREE.BoxGeometry(7.4, ph, 1.4);
            const pier = new THREE.Mesh(pg, concreteMat); pier.position.set(xq, yb - 0.8 + ph / 2, zq); pier.rotation.y = yaw; pier.userData.noMerge = true;
            chunk.group.add(pier); chunk.disposables.push(pg);
          }
        }
      }
    }
    // vehicles
    const nV = ROAD_N[save.gfx] || 4;
    chunk.roadCars = [];
    for (let i = 0; i < nV; i++) {
      const kind = rng() < 0.4 ? 'car' : rng() < 0.6 ? 'auto' : rng() < 0.75 ? 'bus' : 'truck';
      const mesh = new THREE.Mesh(roadCarGeos[kind], roadCarMats[Math.floor(rng() * roadCarMats.length)]);
      mesh.userData.dyn = true;   // moving traffic (not static world content)
      chunk.group.add(mesh);
      chunk.roadCars.push({ mesh, s: plan.sA + rng() * plan.len, v: 6.5 + rng() * 6, dir: rng() < 0.5 ? 1 : -1, side });
    }
  }
  const _trafP = new THREE.Vector3(), _trafT = new THREE.Vector3(), _trafR = new THREE.Vector3();
  function updateTraffic(dt) {
    const mul = _eff.trafficMul * (GFX_PRESETS[save.gfx].trafficMul || 1);
    worldChunks.forEach(ch => {
      if (!ch.roadCars) return;
      const n = Math.max(0, Math.round(ch.roadCars.length * mul));
      for (let ci = 0; ci < n; ci++) {
        const car = ch.roadCars[ci];
        car.s += car.v * car.dir * dt;
        getPointRight(car.s, _trafP, _trafT, _trafR);
        const lat = car.side * 118 + (car.dir > 0 ? 1.9 : -1.9);
        const x = _trafP.x + _trafR.x * lat, z = _trafP.z + _trafR.z * lat;
        car.mesh.position.set(x, hillHeightAtDry(x, z) + 0.75, z);
        car.mesh.rotation.y = Math.atan2(_trafT.x, _trafT.z) + (car.dir > 0 ? 0 : Math.PI);
        const camD2 = (x - camera.position.x) * (x - camera.position.x) + (z - camera.position.z) * (z - camera.position.z);
        car.mesh.visible = camD2 < 900 * 900;
      }
      for (let ci = n; ci < ch.roadCars.length; ci++) {
        const car = ch.roadCars[ci];
        if (car.mesh.visible) car.mesh.visible = false; // density-throttled cars stay parked off-screen
      }
    });
  }
  // ---- platform crowds: instanced low-poly people per chunk, walking/boarding ----
  const bodyGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.95, 6);
  const headGeo = new THREE.SphereGeometry(0.125, 6, 5);
  const crowdBodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const crowdHeadMat = new THREE.MeshLambertMaterial({ color: 0xc49a6c });
  const CROWD_MAX = 44;
  const crowdPalette = [0xc23a5a, 0xe0a02a, 0x2a7a4a, 0x2a5aa0, 0xe2e8f0, 0xfacc15, 0xd97706, 0x9333ea, 0x16a34a, 0xdc2626].map(c => new THREE.Color(c));
  const crowdDummy = new THREE.Object3D();
  function crowdCount(cat) {
    const base = { major: 26, city: 16, rural: 10, halt: 4 }[cat] || 6;
    const th = IR_THEMES[save.theme];
    const hh = (gameClock / 60) % 24;
    let mul = 1;
    if (th.fest) mul *= 1.4;
    if ((hh > 7.5 && hh < 11) || (hh > 16.5 && hh < 20.5)) mul *= 1.3;
    else if (hh > 22.5 || hh < 5) mul *= 0.25;
    if (save.gfx === 0) mul *= 0.5;
    return Math.min(CROWD_MAX, Math.round(base * mul));
  }
  function addChunkCrowd(chunk, plan) {
    const rng = mulberry32(hashStr('crowd:' + plan.key));
    const sts = stations.filter(st => st.s >= plan.sA - 220 && st.s <= plan.sB + 220);
    if (!sts.length) return;
    const people = [];
    sts.forEach(st => {
      const n = crowdCount(stCat(st));
      for (let i = 0; i < n; i++) {
        const PF = st.yard ? st.yard.pfs[Math.floor(rng() * st.yard.pfs.length)] : null;
        if (!PF || PF.w < 3) continue;
        const sd = rng() < 0.5 ? -1 : 1;
        const off = PF.x + (rng() * 2 - 1) * Math.max(0.3, PF.w / 2 - 1.25);   // behind the yellow line
        const lim = PF.len * 0.42;
        const z0 = (rng() - 0.5) * 2 * lim * 0.85;
        const z1 = clamp(z0 + (rng() - 0.5) * 36, -lim, lim);
        people.push({
          st, sd, off, z0, z1, pf: PF,
          t: rng(), speed: 0.08 + rng() * 0.16,
          boarding: false, gone: 0,
          col: crowdPalette[Math.floor(rng() * crowdPalette.length)],
          h: 0.9 + rng() * 0.25
        });
      }
    });
    // UPDATE-02: pool capacity = people actually generated (a chunk can hold several stations)
    const CAP = Math.max(1, people.length);
    const bodies = new THREE.InstancedMesh(bodyGeo, crowdBodyMat, CAP);
    const heads = new THREE.InstancedMesh(headGeo, crowdHeadMat, CAP);
    bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bodies.frustumCulled = false; heads.frustumCulled = false;
    chunk.group.add(bodies); chunk.group.add(heads);
    people.forEach((p, i) => bodies.setColorAt(i, p.col));
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    chunk.crowd = { bodies, heads, people };
    for (let i = people.length; i < CAP; i++) {
      crowdDummy.position.set(0, -50, 0); crowdDummy.scale.set(0.001, 0.001, 0.001); crowdDummy.updateMatrix();
      bodies.setMatrixAt(i, crowdDummy.matrix); heads.setMatrixAt(i, crowdDummy.matrix);
    }
  }
  const _tmpCrowdP = new THREE.Vector3(), _tmpCrowdT = new THREE.Vector3(), _tmpCrowdR = new THREE.Vector3();
  function updateCrowds(dt) {
    worldChunks.forEach(ch => {
      if (!ch.crowd) return;
      const { bodies, heads, people } = ch.crowd;
      const doors = doorsOpen && Math.abs(speed) < 0.6;
      const nC = Math.min(people.length, bodies.instanceMatrix.count, Math.max(0, Math.round(people.length * _eff.crowdMul * (GFX_PRESETS[save.gfx].crowdMul || 1))));   // never draw past the pool
      if (bodies.count !== nC) { bodies.count = nC; heads.count = nC; }
      for (let i = 0; i < nC; i++) {
        const p = people[i];
        if (p.gone > 0) { p.gone -= dt; if (p.gone <= 0) p.boarding = false; }
        const faceSd = pfFacesPlayer(p.pf);
        const nearTrain = doors && faceSd !== 0 && Math.abs(p.st.s - sPos) < 260;
        if (nearTrain && !p.boarding && p.gone <= 0 && Math.random() < dt * 0.5) p.boarding = true;
        let x, z, walk = 0;
        if (p.boarding) {
          p.t += p.speed * 2.2 * dt;
          if (p.t >= 1) { p.t = 0; p.gone = randi(10, 26); }   // I14: stats.boarding counts real boardings (paxPay)
          const edge = p.pf.x + (faceSd || 1) * (p.pf.w / 2 - 0.45);
          const lat = p.off + (edge - p.off) * Math.min(1, p.t * 1.4);
          getPointRight(p.st.s - p.z0, _tmpCrowdP, _tmpCrowdT, _tmpCrowdR);
          x = _tmpCrowdP.x + _tmpCrowdR.x * lat;
          z = _tmpCrowdP.z + _tmpCrowdR.z * lat;
          walk = 1;
        } else {
          p.t += p.speed * dt;
          if (p.t >= 1) { p.t = 0; const tmp = p.z0; p.z0 = p.z1; p.z1 = tmp; }
          walk = Math.min(1, Math.min(p.t, 1 - p.t) * 6);
          getPointRight(p.st.s - (p.z0 * (1 - p.t) + p.z1 * p.t), _tmpCrowdP, _tmpCrowdT, _tmpCrowdR);
          x = _tmpCrowdP.x + _tmpCrowdR.x * p.off;
          z = _tmpCrowdP.z + _tmpCrowdR.z * p.off;
        }
        const gy = 1.05;   // platform top (UPDATE-01: was terrain level, i.e. under the platform)
        const bob = walk > 0.1 ? Math.abs(Math.sin(simTime * 7 + i)) * 0.035 : 0;
        const hidden = p.gone > 0 ? 0.001 : 1;
        crowdDummy.position.set(x, gy + 0.48 * p.h * hidden + bob, z);
        crowdDummy.scale.set(1, p.h * hidden, 1);
        crowdDummy.rotation.set(0, 0, 0);
        crowdDummy.updateMatrix();
        bodies.setMatrixAt(i, crowdDummy.matrix);
        crowdDummy.position.set(x, gy + 1.08 * p.h * hidden + bob, z);
        crowdDummy.scale.set(1, p.h * hidden, 1);
        crowdDummy.updateMatrix();
        heads.setMatrixAt(i, crowdDummy.matrix);
      }
      bodies.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      const vis = ch.cX === undefined || ((ch.cX - camera.position.x) ** 2 + (ch.cZ - camera.position.z) ** 2) < 700 * 700;
      bodies.visible = vis; heads.visible = vis;
    });
  }

  // ---- FINE CORRIDOR TERRAIN (per chunk) ----
  // The global plane is ~200 m per quad — hills beside the line render as
  // smooth blobs and all regional colour variation averages away. Each chunk
  // now carries a fine 14 m terrain band (±460 m around the route) sampled
  // from the SAME authoritative height function the scenery uses
  // (hillHeightAt → corridor stays flat, hills rise beyond 460 m), with
  // regional vertex colouring: fields, ponds, sandy riverbanks, urban
  // surfaces, rocky highlands. Edge band tapers to the base plane so no
  // cracks appear at chunk borders or between LODs.
  const TERR_STEP_S = 14, TERR_STEP_X = 14, TERR_HALF_W = 462;
  const _terC1 = new THREE.Color(), _terC2 = new THREE.Color();
  // Ground layers are biased BACK in depth (polygonOffset) so everything that
  // rests on them — formation/cess (+9.5 cm), ballast, roads, fields — always
  // wins at shallow viewing angles instead of z-fighting (image 9: grass drew
  // over the track bed 60-500 m ahead although the bed is geometrically on top).
  const fineTerrMat = new THREE.MeshLambertMaterial({ map: grassTex, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4 });
  // UPDATE-03 I16: F = noise fields of the chunk from workers/terrain-worker.js (5 per vertex, vertex index k) —
  // the same fbm2 values bit for bit; stDRow = nearest-station distance of the row (depends on s only).
  function terrainVertexColour(out, x, z, s, d, P, F, k, stDRow) {
    const o5 = F ? k * 5 : 0;
    const n1 = F ? F[o5] : fbm2(x / 260 + 40, z / 260, 3), n2 = F ? F[o5 + 1] : fbm2(x / 90, z / 90 + 9, 2);
    const n3 = F ? F[o5 + 2] : fbm2(x / 55 + 7, z / 55 - 3, 2);
    // fbm2 ranges: 2 octaves max ≈ 0.75 (mean 0.375), 3 octaves max ≈ 0.875
    // (mean 0.44) — thresholds below are calibrated to that, never to [0,1].
    _terC1.copy(P.soil).multiplyScalar(1.6); // per-bio soil (Ranchi laterite, Palamu tan, …)
    _terC2.copy(P.veg).multiplyScalar(1.8);  // lift: vertex colours multiply a mid-green texture
    out.copy(_terC2);
    // large-scale bare-soil patches (stronger in hilly bios) + eroded laterite patches
    const soilMix = clamp((n1 - 0.34) * 2.6, 0, 1) * (0.5 + 0.5 * P.hills);
    const patch = clamp(((F ? F[o5 + 3] : fbm2(x / 170 + 31, z / 170 - 17, 2)) - 0.47) * 3.2, 0, 1);
    out.lerp(_terC1, Math.min(1, soilMix + patch * (0.42 + 0.38 * P.hills)));
    // agricultural cell patchwork on the plains: paddy / fallow / mustard fields
    if (P.hills < 0.35 && P.urban < 0.6) {
      const cx2 = Math.floor(x / 85), cz2 = Math.floor(z / 85);
      const cellH = Math.abs(Math.sin(cx2 * 127.1 + cz2 * 311.7) * 43758.5453) % 1;
      if (cellH < 0.30) out.lerp(_terC1.setHex(0x8fb84e), 0.5);       // wet paddy green
      else if (cellH < 0.46) out.lerp(_terC1, 0.5);                    // fallow = local soil (laterite in JH, tan in Bihar)
      else if (cellH < 0.56) out.lerp(_terC1.setHex(0xd1b54e), 0.5);  // mustard bloom
      const row = Math.sin((s * 0.9 + x * 0.13) / 9.0) * 0.5 + 0.5;
      out.multiplyScalar(0.86 + 0.20 * row * (1 - n2 * 0.5));
    }
    // ponds & wetlands — 2-octave n3 ∈ [0,0.75]: >0.58 hits the top few %
    if (P.urban < 0.45 && d > 130 && n3 > 0.58) {
      // UPDATE-02: wet meadow (was blue paint = fake flat water); real ponds/rivers are carved by ENV
      out.lerp(_terC1.setHex(0x4c6b34), clamp((n3 - 0.58) * 4.0, 0, 0.6));
    }
    if (ENV) ENV.tint(out, x, z);   // sand banks / bars, silt, pond mud from the real water features
    // urban surfaces near stations & industrial regions
    let stD = stDRow;
    if (stD === undefined) { stD = Infinity; for (const st of stations) { const dd = Math.abs(s - st.s); if (dd < stD) stD = dd; } }
    if (stD < 220) {
      out.lerp(_terC1.setHex(0x8f8d88), (1 - stD / 220) * 0.65);
    } else if (P.urban > 0.7) {
      out.lerp(_terC1.setHex(0x8f8d88), 0.5);
    }
    // rocky highlands
    const hN = F ? F[o5 + 4] : fbm2(x / 1400, z / 1400, 4);
    if (hN > 0.55 && P.hills > 0.4) out.lerp(_terC1.setHex(0x7d7466), clamp((hN - 0.55) * 3.2, 0, 0.6));
    // moisture darkening in low noise pockets
    out.multiplyScalar(0.92 + 0.10 * n1);
  }
  // STAGE 3: fine-terrain columns. Uniform 14 m columns plus extra columns
  // exactly at the cutting edges (c ± W) and up the cut faces so a cutting is
  // resolved with a flat floor and clean rock faces (a 14 m grid alone would
  // smear the slope over the cess). xOff runs along −R (see the yaw rotation
  // below), so track lateral l = −xOff.
  let _fineCols = null;
  function fineColumns() {
    if (_fineCols) return _fineCols;
    const nX = Math.floor(TERR_HALF_W / TERR_STEP_X);
    const extra = [];
    [0, 5, 11, 19].forEach(e => { extra.push(-(RELIEF_C - RELIEF_W - e)); extra.push(-(RELIEF_C + RELIEF_W + e)); });
    const cols = extra.slice();
    for (let b = -nX; b <= nX; b++) { const x = b * TERR_STEP_X; if (extra.every(e => Math.abs(e - x) > 1.6)) cols.push(x); }
    cols.sort((p, q) => p - q);
    return (_fineCols = cols);
  }
  function fineRows(plan) {
    const cols = plan.sB - plan.sA;
    const nS = Math.max(2, Math.min(560, Math.round(cols / TERR_STEP_S)));
    const rows = [];
    for (let a = 0; a <= nS; a++) rows.push(plan.sA + (a / nS) * cols);
    // a tunnel portal is a vertical face: two rows 1.2 m apart pin the step
    // from the cutting profile to the whole mountain behind the headwall
    RELIEF.forEach(R => {
      if (R.kind !== 'tunnel') return;
      [R.s0 - 0.6, R.s0 + 0.6, R.s1 - 0.6, R.s1 + 0.6].forEach(v => { if (v > plan.sA + 0.4 && v < plan.sB - 0.4) rows.push(v); });
    });
    rows.sort((p, q) => p - q);
    return rows.filter((v, i) => i === 0 || v - rows[i - 1] > 0.3);
  }
  // exact height of the fine-terrain vertex at row s / column xOff
  function fineVertexY(s, x, z, xOff, hnPre, relPre) {
    const y = fineVertexYDry(s, x, z, xOff, hnPre, relPre);
    return ENV ? ENV.applyCarve(x, z, y) : y;
  }
  function fineVertexYDry(s, x, z, xOff, hnPre, relPre) {
    const d = Math.abs(xOff);
    // Keep hillHeightBase's exact call pattern here: landscapeAt() returns shared
    // colour scratch objects, so even a flat-height lookup participates in the
    // legacy row-colour sequence checked by the byte-level parity gate.
    let inner = hillHeightBase(x, z, hnPre);
    const rel = relPre !== undefined ? relPre : (RELIEF.length ? reliefAt(s, -xOff) : 0);
    if (rel > 0) inner = Math.max(inner, rel - 0.06);
    if (d < 400) return inner;
    const t = clamp((d - 400) / (TERR_HALF_W - 400), 0, 1);
    return inner + (-0.55 - inner) * (t * t * (3 - 2 * t));
  }
  // linear interpolation across columns exactly as the mesh does (audits)
  const _fyP = new THREE.Vector3(), _fyT = new THREE.Vector3(), _fyR = new THREE.Vector3();
  function fineTerrainYAt(s, l) {
    const cols = fineColumns(), xo = -l;
    let j = 0; while (j < cols.length - 2 && cols[j + 1] < xo) j++;
    getPointRight(clamp(s, 0, TRACK_LEN), _fyP, _fyT, _fyR);
    const yaw = Math.atan2(_fyT.x, _fyT.z), sinY = Math.sin(yaw), cosY = Math.cos(yaw);
    const a = cols[j], b = cols[j + 1], f = clamp((xo - a) / (b - a), 0, 1);
    const ya = fineVertexY(s, _fyP.x + cosY * a, _fyP.z - sinY * a, a);
    const yb = fineVertexY(s, _fyP.x + cosY * b, _fyP.z - sinY * b, b);
    return ya + (yb - ya) * f;
  }
  const _rockC = new THREE.Color(0x8b6a50), _rockC2 = new THREE.Color(0x6f655a), _forestC = new THREE.Color(0x3f5a2c);
  // UPDATE-03 I16: the v4.5 wrapper (fine terrain + road + crowd after buildWorldChunk) is now the last stages of
  // buildWorldChunkUnits; fine terrain is built by addChunkTerrainUnits (worker noise + normals).

  // ---- adaptive graphics + perf panel ----
  let _fpsEma = 60, _adaptCd = 0, _perfT = 0, _genMs = 0;
  // ---- ADAPTIVE PERFORMANCE ENGINE ----
  // Degradation ladder (spec order): shadow size → render resolution → weather
  // particles → distant AI detail → road traffic → crowd density → env anim.
  // Core gameplay (player train, branches, stations, missions, controls) is
  // never touched. Recovery is slower than degradation, with cooldowns and
  // hysteresis so quality never oscillates frame to frame.
  let _frameMsEma = 16.7, _degrade = 0, _recoverCd = 0;
  const _rainBaseCount = RAIN_COUNT * 2; // total vertices in the rain geometry
  function applyDegradeLevel(level) {
    const q = GFX_PRESETS[save.gfx];
    // L1 shadow map halved (only when shadows are on)
    if (q.shadows && !MOBILE_LITE) {   // 4.9.0: mobile presets already size the map; re-allocating it mid-drive hitches
      const targetSmap = level >= 1 ? Math.max(512, (q.smap / (level >= 1 ? 2 : 1)) | 0) : q.smap;
      if (sunLight.shadow.mapSize.x !== targetSmap) {
        sunLight.shadow.mapSize.set(targetSmap, targetSmap);
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
    }
    // L2 internal render resolution −10% per extra level, floored at preset resMin
    const stepDown = Math.max(0, level - 1);
    const _rsNew = Math.max(q.resMin || 0.5, 1 - 0.1 * stepDown);
    if (_rsNew !== _resScale) { _resScale = _rsNew; applyRenderScale(); }   // 4.9.0: resize only on a real change
    // L3 weather particle density
    _eff.rainMul = level >= 3 ? 0.5 : 1;
    rainGeo.setDrawRange(0, Math.floor(_rainBaseCount * q.rainMul * _eff.rainMul * (save.batterySaver ? 0.7 : 1)));
    // L4 distant AI detail
    _eff.aiVisMul = level >= 4 ? 0.6 : 1;
    // L5 decorative road traffic
    _eff.trafficMul = level >= 5 ? 0.6 : 1;
    // L6 platform crowd density
    _eff.crowdMul = level >= 6 ? 0.6 : 1;
    // L7 environmental animation frequency
    _eff.envAnim = level >= 7 ? 0.5 : 1;
  }
  function updateAdaptive(dt) {
    _fpsEma += (1 / Math.max(0.001, dt) - _fpsEma) * Math.min(1, dt * 0.5);
    _frameMsEma += (dt * 1000 - _frameMsEma) * 0.05;
    _adaptCd -= dt;
    _recoverCd -= dt;
    const budget = 1000 / Math.max(20, _effFpsTarget());
    if (save.adaptive) {
      if (_adaptCd <= 0) {
        if (_frameMsEma > budget * 1.4 && _degrade < 7) {
          _degrade++;
          applyDegradeLevel(_degrade);
          _adaptCd = 3;
          _recoverCd = 14;
        } else if (_frameMsEma < budget * 0.75 && _degrade > 0 && _recoverCd <= 0) {
          _degrade--;
          applyDegradeLevel(_degrade);
          _recoverCd = 9;
          _adaptCd = 2;
        }
      }
      // preset fallback only after the in-preset ladder is exhausted
      if (_adaptCd <= 0 && _fpsEma < 24 && save.gfx > 0 && _degrade >= 7 && !MOBILE_LITE) {   // 4.9.0: no preset swap (shader recompile stall) on mobile
        applyGraphics(save.gfx - 1);
        _degrade = 0;
        _adaptCd = 30;
      }
    }
    _perfT -= dt;
    if (_perfT <= 0) {
      _perfT = 0.5;
      const pp = document.getElementById('perfPanel');
      if (pp && pp.style.display !== 'none' && !(PERF && PERF.overlayEnabled)) {
        const info = renderer.info;
        pp.innerHTML = `FPS ${Math.round(_fpsEma)} · frame ${(1000 / Math.max(1, _fpsEma)).toFixed(1)}ms<br>` +
          `draw ${info.render.calls} · tris ${(info.render.triangles / 1000).toFixed(0)}k<br>` +
          `geo ${info.memory.geometries} · tex ${info.memory.textures}<br>` +
          `chunks ${worldChunks.size}/${SEG_PLAN.length} · AI ${_aiVisibleCount}/${aiTrains.length}<br>` +
          `${GFX_PRESETS[save.gfx].name} · res ${Math.round(_resScale * 100)}% · ${_effFpsTarget()} fps tgt<br>` +
          `gen ${_genMs ? (_genMs / 1000).toFixed(1) + 's' : '—'} · heap ${window.__dbg.heapMb < 0 ? 'n/a' : Math.round(window.__dbg.heapMb) + 'MB'}`;
      }
    }
  }

  // ---- screens ----
  function renderThemes() {
    const grid = $('themeGrid');
    if (!grid) return;
    grid.innerHTML = '';
    IR_THEMES.forEach((th, i) => {
      const card = document.createElement('div');
      card.className = 'theme-card' + (save.theme === i ? ' sel' : '');
      const sw = `linear-gradient(180deg, #${th.top.toString(16).padStart(6, '0')} 0%, #${th.mid.toString(16).padStart(6, '0')} 55%, #${th.bot.toString(16).padStart(6, '0')} 100%)`;
      card.innerHTML = `<div class="theme-sw" style="background:${sw}"></div>
        <div class="tc-body"><div class="tc-name">${th.ico} ${th.name}</div>
        <div class="tc-desc">${th.desc}<br>⏱ ${String(Math.floor(th.clock / 60)).padStart(2, '0')}:${String(Math.round(th.clock % 60)).padStart(2, '0')} · perf ${th.perf}</div></div>`;
      card.addEventListener('click', () => { ensureAudio(); applyTheme(i); renderThemes(); msg(`${th.ico} ${th.name}`, 2600); });
      grid.appendChild(card);
    });
  }
  // =========================================================================
  // UPDATE-06 (4.8.0) FULL DUTY — a complete turn of duty on a long route (≥ 8 stations)
  //   1 couple    light engine out of the loco shed, couple to the empty rake standing in the coaching sidings
  //   2 platform  change ends, draw the rake into the platform and stop; passengers board
  //   3 journey   the normal run to the terminus (the stabling line there is routed for you)
  //   4 alight    everyone gets off
  //   5 stable    draw the empty rake into the stabling sidings, uncouple the loco
  //   6 shed      light engine into the loco shed  →  duty complete
  // Every step is judged from the real train state (coupling engine, stop zone, yard tracks). Each yard step
  // has a ⏭ Skip (a fade puts the train in place; the step then pays nothing) so nobody is ever stuck.
  // Built by tools/u6/p6_20_duty.py — do not edit game.js by hand.
  // =========================================================================
  var U7 = null, U7_START = false, U7_PEND = false;
  var U7_STEPS = [
    { id: 'couple', ico: '🔗', t: 'Couple to your rake' },
    { id: 'platform', ico: '🚉', t: 'Draw the rake into the platform' },
    { id: 'journey', ico: '🚆', t: 'Run the journey' },
    { id: 'alight', ico: '🚶', t: 'Passengers alight' },
    { id: 'stable', ico: '🅿️', t: 'Stable the empty rake' },
    { id: 'shed', ico: '🏠', t: 'Light engine to the loco shed' }
  ];
  var U7_PAY = { couple: [40, 12], platform: [40, 12], stable: [60, 15], shed: [80, 20] };
  function u7On() { return !!U7; }
  function u7Phase() { return U7 ? U7.phase : ''; }
  function u7Eligible() { return !!(stations.length >= 8 && stations[0].yard && stations[stations.length - 1].yard); }
  // the line used for the rake: highest-numbered non-main platform track that is free, else any free platform track
  function u7PickTrack(st) {
    const Y = st.yard, nos = Y.offs.map((o, i) => i + 1);
    const pf = (no) => !!platformFor(st, no);
    const free = (no) => !Y.occ[no] || Y.occ[no] === PLAYER_TOKEN;
    const loops = nos.filter(no => mainOf(Y.offs[no - 1]) === null);
    return loops.filter(no => pf(no) && free(no)).pop() || nos.filter(no => pf(no) && free(no)).pop() || loops.pop() || Y.n;
  }
  // usable half-length of track `no` towards end e (+1 / -1), relative to st.s
  function u7Clear(st, no, e) {
    const Y = st.yard, off = Y.offs[no - 1];
    let c = Y.Emax - 15;
    if (Y.endOk[e]) { try { const ex = ladderExit(st, dirMain(e), e, off); c = Math.min(c, Math.abs(ex.s0 - st.s) - 8); } catch (err) {} }
    c = Math.min(c, e > 0 ? TRACK_LEN - 62 - st.s : st.s - 62);
    return Math.max(60, c);
  }
  function u7Reserved(st, no) { return !!(U7 && U7.dst === st && U7.Kd === no && U7.phase !== 'done'); }
  function u7Kill() {
    if (U7 && U7.grp) { U7.grp.forEach(g => { if (g.parent) g.parent.remove(g); }); }
    U7 = null;
    try { if (modeSession === 'duty') modeSession = null; } catch (e) { /* boot: modeSession not declared yet */ }
    document.body.classList.remove('dutyYard', 'dutyOn');
    const c = $('dutyCard'); if (c) c.classList.add('hidden');
  }

  // ---------------- visuals: loco shed, coaching-yard gantry, stabling board ----------------
  var _u7Tex = {};
  function u7SignMat(key, l1, l2, bg, fg) {
    if (_u7Tex[key]) return _u7Tex[key];
    const tex = makeTex(1024, 256, (ctx, w, h) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = fg; ctx.lineWidth = 10; ctx.strokeRect(12, 12, w - 24, h - 24);
      ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 84px "Noto Sans Devanagari", "Nirmala UI", sans-serif'; ctx.fillText(l1, w / 2, h * 0.34);
      ctx.font = '900 78px Arial, sans-serif'; ctx.fillText(l2, w / 2, h * 0.72);
    });
    return (_u7Tex[key] = new THREE.MeshLambertMaterial({ map: tex, side: THREE.FrontSide }));
  }
  function u7Frame(s, off) {   // a group whose local x = lateral offset, z = along the track (+s)
    const P = new THREE.Vector3(), T = new THREE.Vector3(), R = new THREE.Vector3();
    getPointRight(clamp(s, 10, TRACK_LEN - 10), P, T, R);
    const g = new THREE.Group();
    g.position.set(P.x + R.x * off, 0, P.z + R.z * off);
    g.rotation.y = Math.atan2(T.x, T.z);
    g.userData.sx = (R.x * T.z - R.z * T.x) > 0 ? 1 : -1;   // local +x is the right-hand side (or its mirror)
    g.userData.noMerge = true;
    return g;
  }
  function u7Sign2(g, w, h, m, x, y, z) {   // readable from both directions (a single double-sided plane reads mirrored from behind)
    [0, Math.PI].forEach((ry, k) => { const sg = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); sg.rotation.y = ry; sg.position.set(x * g.userData.sx, y, z + (k ? -0.03 : 0.03)); g.add(sg); });
  }
  function u7Box(g, w, h, d, m, x, y, z) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x * g.userData.sx, y, z); g.add(b); return b; }
  function u7Gantry(s, off, mat, w) {
    const g = u7Frame(s, off);
    u7Box(g, 0.22, 6.4, 0.22, darkMat, -2.55, 3.2, 0); u7Box(g, 0.22, 6.4, 0.22, darkMat, 2.55, 3.2, 0);
    u7Box(g, 5.4, 0.25, 0.25, darkMat, 0, 6.3, 0);
    u7Sign2(g, w || 4.8, (w || 4.8) * 0.25, mat, 0, 5.5, 0);
    scene.add(g); return g;
  }
  function u7Shed(st, s, off, d) {
    const g = u7Frame(s, off), L = 40, code = u6Code(st);
    const brick = new THREE.MeshLambertMaterial({ color: 0x8c3b2a }), roof = new THREE.MeshLambertMaterial({ color: 0x4b5563, side: THREE.DoubleSide });
    for (let z = -L / 2; z <= L / 2 + 0.01; z += 8) { u7Box(g, 0.35, 6.0, 0.35, brick, -2.6, 3.0, z); u7Box(g, 0.35, 6.0, 0.35, brick, 2.6, 3.0, z); }
    u7Box(g, 0.3, 0.5, L, brick, -2.6, 6.1, 0); u7Box(g, 0.3, 0.5, L, brick, 2.6, 6.1, 0);
    [-1, 1].forEach(sd => { const r = new THREE.Mesh(new THREE.PlaneGeometry(3.4, L + 1), roof); r.rotation.x = -Math.PI / 2; r.rotation.y = sd * g.userData.sx * 0.42; r.position.set(sd * g.userData.sx * 1.55, 7.0, 0); g.add(r); });
    u7Box(g, 0.25, 0.25, L + 1, darkMat, 0, 7.72, 0);
    const sm = u7SignMat('shed:' + code, 'लोको शेड · ' + st.hi.replace(/\s*\(.*/, ''), 'LOCO SHED · ' + code, '#7f1d1d', '#fde68a');
    [-1, 1].forEach(e => u7Sign2(g, 5.0, 1.25, sm, 0, 6.55, e * (L / 2 + 0.2)));
    // pit lights + a stop board for the loco
    const lit = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
    for (let z = -L / 2 + 4; z < L / 2; z += 6) u7Box(g, 0.5, 0.12, 0.5, lit, 0, 5.85, z);
    u7Box(g, 0.1, 1.6, 0.1, darkMat, 2.25, 0.8, d * (L / 2 - 6));
    const stp = u7SignMat('lstop', 'इंजन रोकें', 'LOCO STOP', '#facc15', '#111827');
    u7Sign2(g, 1.3, 0.34, stp, 2.25, 1.75, d * (L / 2 - 6));
    // fuel tank + sand tower on the outer side when there is room (no track within 9 m)
    const Y = st.yard, outer = [1, -1].find(sd => !Y.offs.some(o => (o - off) * sd > 0.5 && Math.abs(o - off) < 9.5));
    if (outer) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 6, 14), new THREE.MeshLambertMaterial({ color: 0xe5e7eb }));
      tank.rotation.x = Math.PI / 2; tank.position.set(outer * 6.8 * g.userData.sx, 1.9, -d * 8); g.add(tank);
      u7Box(g, 2.2, 8, 2.2, new THREE.MeshLambertMaterial({ color: 0x9ca3af }), outer * 6.6, 4, d * 10);
      u7Box(g, 6, 3.4, 9, brick, outer * 8.6, 1.7, d * 2);
    }
    scene.add(g); return g;
  }

  // ---------------- positions ----------------
  function u7Layout(st, no, d) {
    const off = st.yard.offs[no - 1];
    return { off, cBack: u7Clear(st, no, -d), cFwd: u7Clear(st, no, d) };
  }
  function u7RakeOf() { return U7 && CPLS ? CPLS.rakes.find(R => R.id === U7.rakeId) || null : null; }
  function u7Teleport(st, no, s, dir) {
    if (trainDir !== dir) { const sp = speed; speed = 0; turnaroundTrain(); speed = sp; }
    releasePlayerEverywhere();
    const Y = st.yard;
    if (!Y.occ[no]) Y.occ[no] = PLAYER_TOKEN;
    playerYard = { st, no }; playerSideOff = Y.offs[no - 1]; targetSideOff = playerSideOff; laneTrans = null;
    if (typeof s === 'function') s = s();   // targets that depend on the train's extents are computed after changing ends
    sPos = clamp(s, 55, TRACK_LEN - 55); prevS = sPos; speed = 0; throttleNotch = 0; brakeNotch = 0; emgBrake = false;
    placeVehicles(sPos); updateCabDeskUI();
  }
  function u7Fade(fn) {
    let f = $('dutyFade');
    if (!f) { f = document.createElement('div'); f.id = 'dutyFade'; document.body.appendChild(f); }
    f.classList.add('on');
    setTimeout(() => { try { fn(); } catch (e) { console.warn('[duty] skip', e); } setTimeout(() => f.classList.remove('on'), 120); }, 380);
  }

  // ---------------- start / resume ----------------
  function startFullDuty() {
    if (!u7Eligible()) { msg(`🛠 Full Duty needs a long route — plan one with 8 or more stations (this one has ${stations.length}).`, 5200); return; }
    ensureAudio();
    const tid = TRAINS[currentTrainId] && !TRAINS[currentTrainId].freight && TRAINS[currentTrainId].consist.length > 2 && TRAINS[currentTrainId].consist[0][5] ? currentTrainId : 'wap4';
    if (tid !== currentTrainId) msg(`🛠 Full Duty uses a loco-hauled passenger train — taking the ${TRAINS[tid].name}.`, 4200);
    currentTrainId = tid;
    freeOriginIdx = 0; freeDestIdx = stations.length - 1;
    buildPlayerTrain(currentTrainId);
    U7_START = true;
    try { resetRunState(0, 1); } finally { U7_START = false; }
    resetLevelRuntime();
    activeMission = null;
    const o = stations[0], dst = stations[stations.length - 1], d = 1;
    const Ko = u7PickTrack(o), Lo = u7Layout(o, Ko, d);
    // the whole train stands at the back of the coaching sidings, then the loco is cut off and sent to the shed
    const X = trainExt();
    u7Teleport(o, Ko, o.s - d * (Lo.cBack - 4) + d * X.tail, d);
    const before = CPLS ? CPLS.rakes.length : 0;
    if (!cplUncoupleLoco(true) || !CPLS || CPLS.rakes.length === before) { msg('🛠 Full Duty could not prepare the rake — starting a normal journey instead.', 4200); closeAllMenus(); running = true; return; }
    const R = CPLS.rakes[CPLS.rakes.length - 1];
    const rakeEnd = d > 0 ? R.hi : R.lo;
    let shedS = o.s + d * (Lo.cFwd - 22);
    if ((shedS - rakeEnd) * d < 70) shedS = rakeEnd + d * 70;
    u7Teleport(o, Ko, shedS, -d);   // light engine, cab facing the rake
    const Kd = u7PickTrack(dst), Ld = u7Layout(dst, Kd, d);
    const shedD = dst.s + d * (Ld.cFwd - 22);
    U7 = { phase: 'couple', o: 0, dIdx: dst.idx, org: o, dst, d, Ko, Kd, offO: Lo.off, offD: Ld.off, shedO: shedS, shedD,
      stableS: shedD - d * 70, rakeId: R.id, grp: [], paid: {}, skipped: {}, t0: simTime, routed: false, hudT: 0, alightT: 0, coupleGrade: '' };
    u7BuildWorld();
    closeAllMenus();
    running = true;
    modeTag('duty');
    camMode = 0; tracksideSet = false; try { $('camLbl').textContent = `📷 ${CAM_NAMES[0]}`; } catch (e) {}
    document.body.classList.add('dutyOn');
    u7Hud(true);
    msg(`🛠 Full Duty · ${o.en} → ${dst.en}: your loco is in the shed on Track ${Ko}. Drive to the rake and couple at ≤ 5 km/h.`, 6500);
    announce(`Full duty. Loco ${TRAINS[currentTrainId].name} in the shed at ${o.en}. Couple to your rake on track ${Ko}.`);
  }
  function u7BuildWorld() {
    const U = U7, o = U.org, dst = U.dst, d = U.d;
    if (U.phase === 'couple' || U.phase === 'platform') {
      U.grp.push(u7Shed(o, U.shedO, U.offO, d));
      const R = u7RakeOf();
      if (R) U.grp.push(u7Gantry((d > 0 ? R.lo : R.hi) + d * 30, U.offO, u7SignMat('cy:' + u6Code(o), 'कोचिंग यार्ड', 'COACHING YARD · ' + u6Code(o), '#1e3a8a', '#ffffff')));
    }
    U.grp.push(u7Shed(dst, U.shedD, U.offD, d));
    U.grp.push(u7Gantry(U.stableS + d * 12, U.offD, u7SignMat('st', 'रेक यहाँ रोकें', 'STABLE RAKE HERE', '#facc15', '#111827')));
    U.grp.push(u7Gantry(dst.s - d * u7Clear(dst, U.Kd, -d) * 0.55, U.offD, u7SignMat('sl:' + u6Code(dst), 'स्टेबलिंग लाइन ' + U.Kd, 'STABLING LINE ' + U.Kd + ' · ' + u6Code(dst), '#14532d', '#ffffff')));
  }
  // a Full Duty journey resumed from its checkpoint: the yard work at the origin is done, the terminus part is rebuilt
  function u7Resume() {
    U7_PEND = false;
    if (!u7Eligible()) return;
    const dst = stations[stations.length - 1], d = 1, Kd = u7PickTrack(dst), Ld = u7Layout(dst, Kd, d), shedD = dst.s + d * (Ld.cFwd - 22);
    U7 = { phase: 'journey', o: 0, dIdx: dst.idx, org: stations[0], dst, d, Ko: 0, Kd, offO: 0, offD: Ld.off, shedO: 0, shedD, stableS: shedD - d * 70,
      rakeId: null, grp: [], paid: { couple: 1, platform: 1 }, skipped: {}, t0: simTime, routed: false, hudT: 0, alightT: 0, coupleGrade: '', resumed: true };
    u7BuildWorld();
    modeSession = 'duty';
    document.body.classList.add('dutyOn');
    msg(`🛠 Full Duty resumed — run to ${dst.en}, then stable the rake and shed the loco.`, 4200);
  }

  // ---------------- gates used by the game loop ----------------
  function u7StopOk(SS) {   // may the normal stop / boarding logic run for this stop?
    if (!U7) return true;
    const p = U7.phase;
    if (p === 'couple') return false;
    if (p === 'platform') return SS.st.idx === U7.o && trainDir === U7.d && vehicles.length > 1;
    if (p === 'journey' || p === 'alight') return true;
    return SS.st.idx !== U7.dIdx;
  }
  function u7NoMiss(st) { return !!U7 && (st.idx === U7.o || st.idx === U7.dIdx) && U7.phase !== 'journey'; }
  function u7NoCapture() { return !!U7 && U7.phase !== 'journey'; }

  // ---------------- per-step state machine ----------------
  function u7Pay(id) {
    if (U7.paid[id]) return;
    U7.paid[id] = 1;
    if (U7.skipped[id] || !U7_PAY[id]) return;
    const P = U7_PAY[id];
    score += P[0];
    award(P[0], P[1], 'Full Duty · ' + U7_STEPS.find(s => s.id === id).t);
  }
  function u7Go(ph, note) {
    U7.phase = ph; U7.hudT = 0;
    if (note) msg(note, 4600);
    try { playChime(); } catch (e) {}
    u7Hud(true);
  }
  function u7Tick(dt) {
    if (U7_PEND && running) u7Resume();
    if (!U7 || !running) return;
    const U = U7, d = U.d;
    if (U.easeT != null) {   // finish a skipped coupling with the coupling engine's own ease-up (contact → couple)
      U.easeT -= dt;
      if (U.easeT <= 0) { U.easeT = null; if (!cplEase(true)) { const R = u7RakeOf(); if (R) { try { cplCouple(R, 0.3, 'skip'); } catch (e) { console.warn('[duty] couple', e); } } } }
    }
    if (U.phase === 'couple') {
      if (vehicles.length > 1 && !u7RakeOf()) {
        u7Pay('couple');
        u7Go('platform', `🔗 Coupled! Now tap 🔄 Change ends, then draw the rake into the platform at ${U.org.en}.`);
      }
    } else if (U.phase === 'platform') {
      if (vehicles.length < 2) { U.phase = 'couple'; }
      else if (boardedHere && lastStVisited === U.o && trainDir === d) {
        u7Pay('platform');
        TT.start = Math.floor(gameClock);   // the timetable starts when the rake is on the platform
        TT.rows.forEach(r => { r.actual = null; });
        u7Go('journey', `🚉 On the platform at ${U.org.en} — passengers are boarding. Depart when ready for ${U.dst.en}.`);
        try { triggerStationPA(U.org, 'depart'); } catch (e) {}
      }
    } else if (U.phase === 'journey') {
      const jn = nextJunctionAhead();
      if (jn && jn.st.idx === U.dIdx && trainDir === d && !U.routed && (jn.sigS - sPos) * d < 3500) {
        U.routed = true;
        if (!(routeNext && routeNext.jn === jn && routeNext.no === U.Kd)) requestRoute(U.Kd);
        msg(`🛠 Full Duty: Track ${U.Kd} at ${U.dst.en} is your stabling line — the route is set.`, 4800);
      }
      if (boardedHere && lastStVisited === U.dIdx) { U.alightT = 0; u7Go('alight', `🏁 Arrived at ${U.dst.en}. Passengers are alighting…`); }
    } else if (U.phase === 'alight') {
      U.alightT += dt;
      const done = !PAX || !PAX.visit || PAX.exchangeDone || (!PAX.busy && U.alightT > 4) || U.alightT > 40;
      if (done) {
        const onLine = playerYard && playerYard.st === U.dst && playerYard.no === U.Kd;
        u7Go('stable', onLine ? `🅿️ Empty rake: draw forward to the STABLE RAKE HERE board, stop and uncouple the loco.`
          : `🅿️ You are on Track ${playerYard ? playerYard.no : '?'} — the stabling line is Track ${U.Kd}. Shunt across or use ⏭ Skip.`);
      }
    } else if (U.phase === 'stable') {
      const R = CPLS ? CPLS.rakes.find(x => x.kind === 'detached' && x.st === U.dst && x.no === U.Kd) : null;
      if (vehicles.length === 1 && R && (((R.lo + R.hi) / 2 - U.dst.s) * d > 20)) {
        u7Pay('stable');
        u7Go('shed', `✅ Rake stabled. Take the light engine into the loco shed at the end of Track ${U.Kd}.`);
      }
    } else if (U.phase === 'shed') {
      if (vehicles.length === 1 && playerYard && playerYard.st === U.dst && playerYard.no === U.Kd && Math.abs(sPos - U.shedD) <= 12 && Math.abs(speed) < 0.3) {
        u7Pay('shed');
        u7Finish();
      }
    }
    U.hudT -= dt;
    if (U.hudT <= 0) { U.hudT = 0.25; u7Hud(false); }
  }
  function u7Finish() {
    const U = U7;
    U.phase = 'done';
    const clean = U7_STEPS.filter(s => U7_PAY[s.id] && !U.skipped[s.id]).length, mins = Math.round((simTime - U.t0) / 60);
    const coins = 150 + 40 * clean, xp = 50 + 10 * clean;
    score += 200;
    save.stats.duties = (save.stats.duties || 0) + 1;
    award(coins, xp, 'Full Duty complete');
    jDone = true; try { jHook('complete'); } catch (e) {}
    try { playChime(); setTimeout(playChime, 400); } catch (e) {}
    announce(`Full duty complete at ${U.dst.en}. Loco on shed. Well done, driver.`);
    U.summary = `${clean}/4 yard steps done without skipping · ${mins} min · +${coins} 🪙 +${xp} XP`;
    msg(`🏆 Full Duty complete! ${U.summary}`, 8000);
    u7Hud(true);
  }

  // ---------------- skip (fade + place) ----------------
  function u7Skip() {
    if (!U7) return;
    const U = U7, d = U.d, ph = U.phase;
    if (!['couple', 'platform', 'stable', 'shed'].includes(ph)) return;
    if (Math.abs(speed) > 1.5) { msg('⏭ Stop the train first, then skip.', 2200); return; }
    U.skipped[ph] = 1;
    u7Fade(() => {
      if (ph === 'couple') {
        const R = u7RakeOf(); if (!R) return;
        const end = d > 0 ? R.hi : R.lo;
        u7Teleport(U.org, U.Ko, end + d * (trainExt().head + 1.6), -d);
        U.easeT = 0.15;
      } else if (ph === 'platform') {
        if (vehicles.length < 2) return;
        u7Teleport(U.org, U.Ko, () => stopTargetS(U.org, d), d);
      } else if (ph === 'stable') {
        if (vehicles.length > 1) {
          if (PAX && PAX.busy) { msg('⏭ Wait for “Alighting complete” first.', 2400); U.skipped[ph] = 0; return; }
          u7Teleport(U.dst, U.Kd, U.stableS, d);
          cplUncoupleLoco(true);
        }
      } else if (ph === 'shed') {
        if (vehicles.length > 1) return;
        u7Teleport(U.dst, U.Kd, U.shedD, d);
      }
      msg('⏭ Step skipped — no reward for this one.', 2600);
    });
  }
  function u7Frame2() { /* reserved: per-frame duty effects */ }

  // ---------------- HUD card ----------------
  function u7Dom() {
    let c = $('dutyCard');
    if (c) return c;
    c = document.createElement('div');
    c.id = 'dutyCard'; c.className = 'glass hidden';
    c.innerHTML = '<div id="dcHead"></div><div id="dcObj"></div><div id="dcProg"></div><div id="dcBtns"><button id="dcAct" class="dc-btn hidden"></button><button id="dcSkip" class="dc-btn dc-skip">⏭ Skip</button></div>';
    document.body.appendChild(c);
    c.querySelector('#dcAct').addEventListener('click', (e) => { e.stopPropagation(); u7Action(); });
    c.querySelector('#dcSkip').addEventListener('click', (e) => { e.stopPropagation(); u7Skip(); });
    return c;
  }
  function u7Action() {
    if (!U7) return;
    const a = U7.act;
    if (a === 'turn') turnaroundTrain();
    else if (a === 'uncouple') cplUncoupleLoco(false);
    else if (a === 'menu') { running = false; u7Kill(); try { showScreen('scrMain'); } catch (e) {} }
    u7Hud(true);
  }
  function u7Hud(force) {
    const c = u7Dom();
    if (!U7) { c.classList.add('hidden'); return; }
    const U = U7, d = U.d, ph = U.phase, k = U7_STEPS.findIndex(s => s.id === ph);
    const yard = ph !== 'journey';
    document.body.classList.toggle('dutyYard', yard && ph !== 'alight');
    c.classList.toggle('hidden', ph === 'journey' && !force && (simTime - U.t0) > 0 && !(boardedHere && lastStVisited === U.o));
    let obj = '', prog = '', act = '', skip = ['couple', 'platform', 'stable', 'shed'].includes(ph);
    const stopped = Math.abs(speed) < 0.4, kmh = Math.round(Math.abs(speed) * 3.6);
    if (ph === 'couple') {
      const R = u7RakeOf(), end = R ? (d > 0 ? R.hi : R.lo) : sPos, gap = Math.max(0, Math.abs(sPos - end) - trainExt().head);
      obj = `Drive the light engine to your rake on Track ${U.Ko} and touch it at ≤ 5 km/h.`;
      prog = `Rake ${gap >= 100 ? Math.round(gap / 10) * 10 : Math.round(gap)} m ahead · ${kmh} km/h` + (gap < 120 && kmh > 5 ? ' · ⚠️ slow down' : '');
    } else if (ph === 'platform') {
      if (trainDir !== d) { obj = `Coupled. Change ends so the loco leads towards ${U.dst.en}.`; act = stopped ? 'turn' : ''; prog = stopped ? 'Tap 🔄 Change ends' : 'Stop first'; }
      else {
        const S = stopState && stopState.st && stopState.st.idx === U.o ? stopState : null;
        obj = `Draw the rake into the platform at ${U.org.en} and stop with it centred.`;
        prog = S ? (S.inZone && stopped ? '✅ In position — boarding starts…' : `Stop in ${Math.max(0, Math.round(S.d))} m (±${S.tol} m)`) : 'Head for the platform';
      }
    } else if (ph === 'journey') {
      obj = `Passengers are boarding. Depart for ${U.dst.en} (${stations.length - 1} stops on the way).`;
      prog = `Track ${U.Kd} at ${U.dst.en} will be routed for you`;
    } else if (ph === 'alight') {
      obj = `All change at ${U.dst.en} — passengers are getting off.`;
      prog = PAX && PAX.visit ? window.BR3D_GAMEPLAY.PassengerVisuals.phaseText(PAX) || 'Alighting…' : 'Alighting…';
    } else if (ph === 'stable') {
      const onLine = playerYard && playerYard.st === U.dst && playerYard.no === U.Kd;
      if (vehicles.length > 1) {
        const dd = (U.stableS - sPos) * d;
        obj = onLine ? `Draw the empty rake forward to the STABLE RAKE HERE board, stop, then uncouple the loco.` : `The stabling line is Track ${U.Kd}. Shunt across, or ⏭ Skip.`;
        prog = onLine ? (Math.abs(dd) <= 25 ? (stopped ? '✅ Stopped at the board — uncouple the loco' : 'At the board — stop') : (dd > 0 ? `Board in ${Math.round(dd)} m` : `${Math.round(-dd)} m past the board — fine, stop when you can`)) : '';
        act = onLine && stopped && dd <= 40 && (((sPos - U.dst.s) * d) > 60) ? 'uncouple' : '';
      } else {
        obj = 'Loco uncoupled — the rake must stand on the stabling line, past the platform middle.';
        prog = 'Ease back and couple (🔗 SHUNT), move it on, or ⏭ Skip';
      }
    } else if (ph === 'shed') {
      const dd = (U.shedD - sPos) * d;
      obj = `Light engine into the loco shed at the end of Track ${U.Kd} and stop at the LOCO STOP board.`;
      prog = Math.abs(dd) <= 12 ? (stopped ? 'In the shed ✅' : 'In the shed — stop') : (dd > 0 ? `Shed in ${Math.round(dd)} m` : `Overran by ${Math.round(-dd)} m — reverse`);
      if (dd < -12 && stopped && trainDir === d) act = 'turn';
    } else if (ph === 'done') {
      obj = '🏆 Duty complete — loco on shed, rake stabled.';
      prog = U.summary || ''; act = 'menu'; skip = false;
    }
    U.act = act;
    const head = ph === 'done' ? '🛠 FULL DUTY · COMPLETE' : `🛠 FULL DUTY · ${k + 1}/6 · ${U7_STEPS[k].ico} ${U7_STEPS[k].t}`;
    _setTxt('dcHead', head); _setTxt('dcObj', obj); _setTxt('dcProg', prog);
    const ab = c.querySelector('#dcAct'), sb = c.querySelector('#dcSkip');
    ab.classList.toggle('hidden', !act);
    if (act) ab.textContent = act === 'turn' ? '🔄 Change ends' : act === 'uncouple' ? '✂ Uncouple loco' : '🏠 Menu';
    sb.classList.toggle('hidden', !skip);
  }

  const MODES = [
    { ico: '🛠️', name: 'Full Duty', desc: 'Shed → couple → platform → journey → stable rake → shed (8+ stations)', fn: startFullDuty },   // UPDATE-06: first card
    { ico: '🕐', name: 'Timetable Run', desc: '3 judged halts, punctuality scored', fn: startTimetableRun },
    { ico: '📦', name: 'Freight Contract', desc: 'WAG-9 heavy haul with 900 t aboard', fn: startFreightContract },
    { ico: '🪟', name: 'Passenger Tour', desc: 'Ride as passenger, auto-driven', fn: startPassengerTour },
    { ico: '🎬', name: 'Cinematic Tour', desc: 'Auto-drive + camera cycling, HUD hidden', fn: startCinematicTour },
    { ico: '♾️', name: 'Endless Journey', desc: 'Permanent shuttle, coins per leg', fn: startEndlessJourney },
    { ico: '🎯', name: 'Perfect Stops', desc: '3 halts within ±20 m — personal best', fn: startChallengeStops },
    { ico: '🧪', name: 'Custom Scenario', desc: 'Your last saved settings, replayable', fn: startCustomScenario },
    { ico: '🪔', name: 'Festival Special', desc: 'Diwali theme, festive crowds, garland', fn: startFestivalSpecial },
    { ico: '💾', name: 'Save Scenario', desc: 'Store current settings locally', fn: saveScenario }
  ];
  function renderModes() {
    const grid = $('modesGrid');
    if (!grid) return;
    grid.innerHTML = '';
    MODES.forEach(md => {
      const card = document.createElement('div');
      card.className = 'mode-card';
      card.innerHTML = `<div class="mc-ico">${md.ico}</div><div class="mc-name">${md.name}</div><div class="mc-desc">${md.desc}</div>`;
      card.addEventListener('click', () => { ensureAudio(); md.fn(); evaluateAch(); });
      grid.appendChild(card);
    });
    const cp = $('modesCoinPill');
    if (cp) cp.textContent = `🪙 ${save.coins || 0}`;
    const sn = $('scenarioNote');
    if (sn) sn.textContent = save.scenario ? `Saved scenario: ${save.scenario.route} · ${save.scenario.theme} · train ${(TRAINS[save.scenario.train] || {}).name || save.scenario.train}` : 'Tip: save a scenario to replay it anytime. All modes run inside the current regional journey or legacy corridor.';
  }
  function driverRank() {
    const done = Object.values(save.stars).filter(v => v > 0).length;
    const ranks = [[0, 'Trainee Driver'], [5, 'Assistant Driver'], [10, 'Passenger Driver'], [20, 'Freight Specialist'], [30, 'Senior Express Driver'], [41, 'Chief Driver'], [49, 'Railway Legend']];
    let r = ranks[0][1];
    ranks.forEach(([n, name]) => { if (done >= n) r = name; });
    return r;
  }
  function renderProfile() {
    const body = $('profBody');
    if (!body) return;
    const st = save.stats;
    const rp = $('profRankPill');
    if (rp) rp.textContent = driverRank();
    const achHtml = ACHIEVEMENTS.map(a => `<span class="ach-chip ${save.ach[a.id] ? 'got' : ''}" title="${a.desc}">${save.ach[a.id] ? '🏆' : '🔒'} ${a.name}</span>`).join(' ');
    body.innerHTML = `
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:10px">
        <input id="profName" value="${(save.name || 'Driver').replace(/"/g, '')}" maxlength="18"
          style="background:rgba(10,16,28,.7);border:1px solid rgba(148,163,184,.3);border-radius:10px;color:#f8fafc;padding:8px 10px;font-size:14px;width:200px">
        <span style="font-size:11px;color:#94a3b8">Driver name (saved locally)</span>
      </div>
      <div class="mode-grid" style="grid-template-columns:repeat(auto-fill,minmax(130px,1fr))">
        ${[['⭐ Stars', `${totalStarsEarned()} / ${MISSIONS.length * 3}`], ['🪙 Coins', save.coins || 0], ['✨ XP', save.xp || 0],
           ['🛤 Distance', `${(st.distKm || 0).toFixed(1)} km`], ['🚉 Stops', st.stops || 0], ['✅ Perfect', st.perfect || 0],
           ['🏁 Journeys', st.journeys || 0], ['🎯 Missions', st.missionsDone || 0], ['🧍 Boarded', st.boarding || 0],
           ['📦 Tonnes', st.tonnes || 0], ['🚂 Locomotives', st.trainsDriven || 0], ['🧭 Modes tried', st.modesTried || 0]]
          .map(([k, v]) => `<div class="mode-card" style="cursor:default"><div class="mc-name">${k}</div><div class="mc-desc" style="font-size:14px;color:#fbbf24">${v}</div></div>`).join('')}
      </div>
      <div style="margin-top:12px;font-size:11px;color:#93c5fd">Achievements ${Object.keys(save.ach).length}/${ACHIEVEMENTS.length}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${achHtml}</div>`;
    const inp = $('profName');
    if (inp) inp.addEventListener('change', () => { save.name = inp.value.trim() || 'Driver'; persist(); });
  }

  // settings toggles
  onClick('btnOpenThemes', () => { ensureAudio(); renderThemes(); showScreen('scrThemes'); });
  onClick('btnBackThemes', () => showScreen('scrSettings'));
  onClick('btnModes', () => { ensureAudio(); renderModes(); showScreen('scrModes'); });
  onClick('btnBackModes', () => showScreen('scrMain'));
  onClick('btnProfile', () => { ensureAudio(); renderProfile(); showScreen('scrProfile'); });
  onClick('btnBackProfile', () => showScreen('scrMain'));
  const SKY_ORDER = [1, 10, 30, 60, 0];
  function skyLabel(v) { return v === 0 ? '❄️ Frozen' : v === 1 ? 'Real time' : v + '×'; }
  onClick('btnSetTime', () => {
    const cur = skySpeed();
    const i = SKY_ORDER.indexOf(cur);
    save.timeScale = SKY_ORDER[(i < 0 ? 0 : i + 1) % SKY_ORDER.length];
    persist();
    $('btnSetTime').textContent = skyLabel(save.timeScale);
    msg(save.timeScale === 0 ? '🕐 Sky frozen — the timetable keeps running in real time' : `🕐 Sky ×${save.timeScale} — lighting only; the timetable is unaffected`, 2800);
  });
  onClick('btnSetAutoWx', () => {
    save.autoWeather = !save.autoWeather;
    persist();
    $('btnSetAutoWx').textContent = save.autoWeather ? 'ON' : 'OFF';
  });
  onClick('btnSetFlash', () => {
    save.noFlash = !save.noFlash;
    persist();
    $('btnSetFlash').textContent = save.noFlash ? 'ON' : 'OFF';
  });
  onClick('btnSetFov', () => {
    save.fov = ((save.fov || 0) + 1) % 3;
    persist();
    $('btnSetFov').textContent = ['Normal', 'Wide', 'Tele'][save.fov];
  });
  // UPDATE-01: Difficulty / Timetable / Driving mode / Camera vibration (all persisted)
  const DIFF_LBL = { casual: 'Casual', standard: 'Standard', advanced: 'Advanced' };
  const TTM_LBL = { relaxed: 'Relaxed', standard: 'Standard', strict: 'Strict' };
  const VIB_STEPS = [0, 10, 25, 50, 75, 100];
  function paintU1Settings() {
    if ($('btnSetDiff')) $('btnSetDiff').textContent = DIFF_LBL[gameDiff()];
    if ($('btnSetTT')) $('btnSetTT').textContent = TTM_LBL[ttMode()] || 'Standard';
    if ($('btnSetDrive')) $('btnSetDrive').textContent = isAssisted() ? 'Assisted' : 'Manual';
    if ($('btnSetVib')) $('btnSetVib').textContent = save.reducedMotion ? 'OFF (reduced motion)' : `${Math.round(typeof save.vibration === 'number' ? save.vibration : 10)}%`;
  }
  onClick('btnSetDiff', () => {
    const k = ['casual', 'standard', 'advanced'], i = k.indexOf(gameDiff());
    save.difficulty = k[(i + 1) % 3]; persist(); paintU1Settings();
    vcdReset(0);
    const c = vcdCfg();
    msg(`🎚 Difficulty ${DIFF_LBL[save.difficulty]}: stop zone ±${stopTol()} m · ${c ? `vigilance check every ${c.gap[0]}–${c.gap[1]} s, ${c.win} s to respond` : 'no vigilance checks'}`, 3800);
  });
  onClick('btnSetTT', () => {
    const k = ['relaxed', 'standard', 'strict'], i = k.indexOf(ttMode());
    save.ttMode = k[(i + 1) % 3]; persist(); paintU1Settings();
    msg(`🕐 Timetable ${TTM_LBL[save.ttMode]} — applies from the next journey`, 3000);
  });
  onClick('btnSetDrive', () => {
    save.driveMode = isAssisted() ? 'manual' : 'assisted'; persist();
    if (cruiseOn) disengageCruise('driving mode changed');
    if (isAssisted()) { assistPct = clamp(throttleNotch / 8, 0, 1) > 0 ? clamp(Math.abs(speed) / TRAINS[currentTrainId].max, 0, 1) : 0; }
    else { throttleNotch = 0; }
    _hsReset(); paintU1Settings(); updateCabDeskUI();
    msg(isAssisted() ? '🎛 Assisted Driving: the throttle sets a TARGET speed (% of the train\'s max). 0 % = coast.' : '🎛 Manual Simulation: the throttle sets traction power directly.', 4200);
  });
  onClick('btnSetVib', () => {
    const cur = typeof save.vibration === 'number' ? save.vibration : 10;
    const i = VIB_STEPS.indexOf(cur);
    save.vibration = VIB_STEPS[(i + 1) % VIB_STEPS.length]; persist(); paintU1Settings();
    msg(save.reducedMotion ? '📳 Reduced motion is ON — camera vibration stays off' : `📳 Camera vibration ${save.vibration}%`, 2400);
  });
  try { paintU1Settings(); } catch (e) {}
  onClick('btnSetMotion', () => {
    save.reducedMotion = !save.reducedMotion;
    persist();
    $('btnSetMotion').textContent = save.reducedMotion ? 'ON' : 'OFF';
    try { paintU1Settings(); } catch (e) {}
  });
  onClick('btnSetHud', () => {
    document.body.classList.toggle('hudMin');
    $('btnSetHud').textContent = document.body.classList.contains('hudMin') ? 'IMMERSIVE' : 'FULL';
  });
  // HUD scale: cycles 90% → 100% → 115% (Chromium zoom — sharp text, no blur)
  const HUD_SCALES = [1, 0.9, 1.15];
  function applyHudScale() {
    const z = save.hudScale || 1;
    ['topbar', 'controlDock', 'alertStrip', 'drvCluster'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.zoom = z;
    });
    const mm = document.getElementById('minimapWrap') || document.getElementById('minimap');
    if (mm && mm.parentElement) mm.parentElement.style.zoom = z;
    if ($('btnSetHudScale')) $('btnSetHudScale').textContent = Math.round(z * 100) + '%';
  }
  onClick('btnSetHudScale', () => {
    const i = HUD_SCALES.indexOf(save.hudScale || 1);
    save.hudScale = HUD_SCALES[(i + 1) % HUD_SCALES.length];
    persist();
    applyHudScale();
    msg(`🖼 HUD scale ${Math.round((save.hudScale || 1) * 100)}%`, 2200);
  });
  try { applyHudScale(); } catch (e) {}
  const FPS_TARGETS = ['auto', 30, 45, 60, 90, 120];
  function fpsTargetLabel() {
    if (save.batterySaver) return `SAVE 30`;
    return save.fpsTarget === 'auto' ? `AUTO` : `${save.fpsTarget}`;
  }
  onClick('btnSetFps', () => {
    const i = FPS_TARGETS.indexOf(save.fpsTarget);
    save.fpsTarget = FPS_TARGETS[(i + 1) % FPS_TARGETS.length];
    persist();
    $('btnSetFps').textContent = fpsTargetLabel();
    msg(`🎯 FPS target: ${save.fpsTarget === 'auto' ? 'Auto (display rate, ≤60)' : save.fpsTarget + ' fps'}`, 3000);
  });
  try {
    $('btnSetFps').textContent = fpsTargetLabel();
    $('btnSetBattery').textContent = save.batterySaver ? 'ON' : 'OFF';
    $('btnSetAdapt').textContent = save.adaptive ? 'ON' : 'OFF';
  } catch (e) {}
  onClick('btnSetBattery', () => {
    save.batterySaver = !save.batterySaver;
    persist();
    $('btnSetBattery').textContent = save.batterySaver ? 'ON' : 'OFF';
    if (save.batterySaver) { _degrade = Math.max(_degrade, 3); applyDegradeLevel(_degrade); }
    else { applyDegradeLevel(_degrade); }
    $('btnSetFps').textContent = fpsTargetLabel();
    msg(save.batterySaver ? '🔋 Battery saver ON — 30 fps target, reduced effects' : '🔋 Battery saver OFF', 3000);
  });
  onClick('btnSetAdapt', () => {
    save.adaptive = !save.adaptive;
    persist();
    $('btnSetAdapt').textContent = save.adaptive ? 'ON' : 'OFF';
  });
  onClick('btnSetPerf', () => {
    const pp = $('perfPanel');
    pp.style.display = pp.style.display === 'none' ? 'block' : 'none';
    $('btnSetPerf').textContent = pp.style.display === 'none' ? 'OFF' : 'ON';
    if (PERF) PERF.overlayEnabled = pp.style.display !== 'none';
    if (PERF && PERF.overlayEnabled && pp) pp.textContent = PERF.format();
  });
  const VOL_STEPS = [0, 0.25, 0.5, 0.75, 0.8, 0.9, 1, 1.15];
  function nextVol(cur) {
    const i = VOL_STEPS.findIndex(v => Math.abs(v - cur) < 0.01);
    return VOL_STEPS[(i + 1) % VOL_STEPS.length];
  }
  function applyMasterVol() {
    if (masterGain) masterGain.gain.value = 0.9 * (save.vol.master != null ? save.vol.master : 0.9);
  }
  onClick('btnVolMaster', () => {
    save.vol.master = nextVol(save.vol.master != null ? save.vol.master : 0.9);
    persist();
    $('btnVolMaster').textContent = Math.round(save.vol.master * 100) + '%';
    applyMasterVol();
  });
  onClick('btnVolEnv', () => {
    save.vol.env = nextVol(save.vol.env != null ? save.vol.env : 0.8);
    persist();
    $('btnVolEnv').textContent = Math.round(save.vol.env * 100) + '%';
  });

  // Small debug hook for automated browser tests (reads live sim state)
  var __synthNow = 0;
  var __shotCam = null;
  const _crM = new THREE.Matrix4(), _crV = new THREE.Vector3();
  if (/(^#|&)resume=1(&|$)/.test(location.hash)) {   // I17: the page was reloaded onto the saved journey's route
    try { history.replaceState(null, '', location.pathname + location.search + '#' + jRouteHash()); } catch (e) {}
    setTimeout(() => { const J = window.BR3D_JOURNEY; if (!J) return; const r = J.resume({ quarantine: true }); if (!r.ok) msg('⚠️ The saved journey could not be resumed on this route.', 4200); }, 400);
  }
  window.__dbg = {
    lite: () => ({ on: _liteOn, mobile: !!MOBILE_LITE, lowMem: !!LOW_MEM, preset: GFX_PRESETS[save.gfx].name, gfx: save.gfx, pr: +renderer.getPixelRatio().toFixed(3),
      smap: sunLight.shadow.mapSize.x, soft: renderer.shadowMap.type === THREE.PCFSoftShadowMap, fpsTarget: _effFpsTarget(),
      far: aiTrains.map(a => (a.farMeshes[0] && a.farMeshes[0].userData.aiFar) ? 'stock' : 'legacy'), farStock: _aiFarStock, farLegacy: _aiFarLegacy, farTpl: _aiFarTpl.size }),
    aiLodMatch: () => aiTrains.map(a => {
      const ok = aiBuildNear(a);
      const mats = (o) => { const u = new Set(); o.traverse(c => { const m = c.material; if ((c.isMesh || c.isSprite) && m && !Array.isArray(m) && (m.map || c.isSprite)) u.add((m.map ? m.map.uuid : m.uuid)); }); return u; };
      const size = (o) => { const b = new THREE.Box3().setFromObject(o); return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map(v => Math.round(v * 10) / 10); };
      let same = ok && a.nearMeshes.length === a.farMeshes.length, maxD = 0, draws = [0, 0];
      if (same) a.farMeshes.forEach((f, i) => {
        const n = a.nearMeshes[i], fm = mats(f), nm = mats(n);
        if (fm.size !== nm.size || [...fm].some(x => !nm.has(x))) same = false;
        const pf = f.position.clone(), rf = f.rotation.y, pn = n.position.clone(), rn = n.rotation.y;
        f.position.set(0, 0, 0); f.rotation.y = 0; n.position.set(0, 0, 0); n.rotation.y = 0;
        const sf = size(f), sn = size(n); f.position.copy(pf); f.rotation.y = rf; n.position.copy(pn); n.rotation.y = rn;
        maxD = Math.max(maxD, ...sf.map((v, k) => Math.abs(v - sn[k])));
        f.traverse(c => { if (c.isMesh) draws[0]++; }); n.traverse(c => { if (c.isMesh) draws[1]++; });
      });
      return { label: a.label, near: !!ok, same, maxSizeDiff: +maxD.toFixed(2), farDraws: draws[0], nearDraws: draws[1], far: !!(a.farMeshes[0] && a.farMeshes[0].userData.aiFar) };
    }),
    litePeek: (v) => litePeek(v), paceProbe: (hz, tgt, n) => { let next = 0, r = 0; const fm = 1000 / tgt; for (let k = 0; k < n; k++) { const now = k * 1000 / hz; if (now + 0.4 * (1000 / hz) < next) continue; next = Math.max(next + fm, now); r++; } return r * hz / n; },
    curve: { stats: () => CV_STATS.map(c => Object.assign({}, c)), clear: () => cvPlatformClearance() },
    duty: { start: () => startFullDuty(), skip: () => u7Skip(), act: () => u7Action(), eligible: () => u7Eligible(),
      tgt: () => U7 ? stopTargetS(U7.phase === 'platform' ? U7.org : U7.dst, U7.d) : 0,
      warpDest: () => { if (!U7) return false; U7.phase = 'journey'; u7Teleport(U7.dst, U7.Kd, () => stopTargetS(U7.dst, U7.d), U7.d); boardedHere = false; stopTimer = 0; lastStVisited = U7.dIdx - 1; return true; },
      state: () => U7 && { phase: U7.phase, Ko: U7.Ko, Kd: U7.Kd, shedO: U7.shedO, shedD: U7.shedD, stableS: U7.stableS, o: U7.org.s, dst: U7.dst.s, rake: (() => { const R = u7RakeOf(); return R ? { lo: R.lo, hi: R.hi, no: R.no } : null; })(),
        paid: Object.assign({}, U7.paid), skipped: Object.assign({}, U7.skipped), act: U7.act, cars: vehicles.length, trainDir, yard: playerYard ? playerYard.no : 0, session: modeSession } },
    // ---- UPDATE-01 deterministic test hooks ----
    hold(v) { __dbgHold = !!v; __dbgNoLimit = !!v; if (v) { __synthNow = performance.now(); lastTime = __synthNow; _lastRendered = 0; _acc = 0; } else { lastTime = performance.now(); _acc = 0; __dbgNoRender = false; } },
    tick(ms, n, render) {
      __dbgNoRender = !render;
      const out = [];
      __dbgTicking = true;
      try { for (let i = 0; i < (n || 1); i++) { __synthNow += ms; frameCore(__synthNow); } } finally { __dbgTicking = false; _perfLastNow = 0; }
      return out;
    },
    stall(ms) { __stallMs = +ms || 0; },   // UPDATE-03 I15 test hook: the next real frame busy-waits ms
    perf() { return PERF ? { snap: PERF.snapshot(), total: Object.assign({}, PERF.total), lastRawMs: PERF.lastRawMs, lastRafMs: PERF.lastRafMs, lastSimDtMs: PERF.lastSimDtMs, gpuSupported: PERF.gpuSupported, gpuMs: PERF.gpuMs, text: PERF.format() } : null; },
    camRel() {
      const lv = vehicles[0];
      if (!lv) return null;
      lv.updateMatrixWorld(true);
      _crM.copy(lv.matrixWorld).invert();
      _crV.copy(camera.position).applyMatrix4(_crM);
      return { x: _crV.x, y: _crV.y, z: _crV.z, lx: lv.position.x, ly: lv.position.y, lz: lv.position.z, cx: camera.position.x, cy: camera.position.y, cz: camera.position.z, ry: lv.rotation.y };
    },
    setThr(p) { setThrottlePct(p); }, setBrk(p) { setBrakePct(p); },
    get emg() { return emgBrake; },
    set shotCam(v) { __shotCam = v; }, get shotCam() { return __shotCam; },
    get sPos() { return sPos; }, set sPos(v) { sPos = v; prevS = v; },
    get speed() { return speed; }, set speed(v) { speed = v; },
    get regionalDone() { return regionalDone; }, get score() { return score; },
    get running() { return running; },
    get currentTrainId() { return currentTrainId; },   // UPDATE-03 test hook
    cpl: {   // UPDATE-05 test hooks
      get on() { return !!CPLS; },
      state: () => CPLS ? ({ n: vehicles.length, toks: vehicles.map(v => v.userData.cplTok), centers: centers.map(c => Math.round(c * 1000) / 1000), ext: trainExt(),
        rakes: CPLS.rakes.map(R => ({ id: R.id, kind: R.kind, n: R.items.length, lo: Math.round(R.lo * 100) / 100, hi: Math.round(R.hi * 100) / 100, off: R.off, dir: R.dir,
          hb: R.vehicles.some(m => m.userData.cplHb), st: R.st ? R.st.idx : -1, no: R.no, toks: R.items.map(it => it.tok), occ: R.st ? (R.st.yard.occ[R.no] === R.token ? 'rake' : R.st.yard.occ[R.no] === PLAYER_TOKEN ? 'player' : (R.st.yard.occ[R.no] ? 'other' : 'free')) : null })),
        mode: CPLS.mode, bpOk: CPLS.bpOk, hbOn: CPLS.hbOn, bpCharge: CPLS.bpCharge, near: CPLS.near ? { id: CPLS.near.R.id, gap: Math.round(CPLS.near.gap * 100) / 100, sd: CPLS.near.sd } : null,
        powerMul: cplPowerMul, brakeMul: cplBrakeMul, drag: cplDrag, noPower: cplNoPower, jolt: cplJolt, rr: cplRR ? cplRR.ph : -1, ease: !!CPLS.ease,
        jobs: { offer: CPLS.jobs.offer.map(j => j.id), active: CPLS.jobs.active && CPLS.jobs.active.id, done: CPLS.jobs.done.slice() }, run: Object.assign({}, CPLS.run),
        lastGrade: CPLS.lastGrade && CPLS.lastGrade.level, stabledGone: CPLS.stabledGone.slice(), interior: interiorCoachIdx,
        pax: PAX && PAX.trainId ? { coaches: PAX.coaches.map(c => c.code + '@' + c.vi), cap: PAX.passengerCapacity, count: PAX.passengerCount, caps: PAX.vehicleCaps.slice(), cargo: [PAX.cargo.t, PAX.cargo.cap], busy: PAX.busy, inv: PAX.invariants() } : null,
        sPos, speed, trainDir, reverserDir, sideOff: playerSideOff, yard: playerYard ? [playerYard.st.idx, playerYard.no] : null, score, comfort: comfortScore, panel: CPLS.panel }) : null,
      gaps: () => CPLG.gaps(centers).map(g => ({ g: g.g, n: g.n, side: g.side })),
      why: () => cplCutBlock(), uncouple: (g) => cplUncouple(g, true), uncoupleLoco: () => cplUncoupleLoco(true), ease: () => cplEase(true), runRound: () => cplRunRound(true),
      rrPlan: () => { const p = cplRRPlan(); return { why: p.why, no2: p.no2, sB: p.sB, u: p.u }; },
      mode: (m) => cplSetMode(m), bp: () => cplConnectBp(), hbPlayer: (on) => cplHbPlayer(on), hbRake: (id, on) => cplHbRake(id, on),
      panel: (on) => cplTogglePanel(on), panelHtml: () => ($('cplPanel') || {}).innerHTML || '', sel: (g) => { CPLS.sel = g; CPLS.panelKey = ''; },
      takeJob: (id) => cplTakeJob(id), offer: () => { CPLS.jobs.offeredAt = -1; CPLS.standT = 5; cplJobsTick(); return CPLS.jobs.offer.map(j => Object.assign({}, j)); },
      walk: () => CPLS.walkJ ? { kind: CPLS.walkJ.kind, d: Math.round(CPLS.walkJ.d * 100) / 100, lbl: CPLS.walkJ.lbl, x: CPLS.walkJ.x, z: CPLS.walkJ.z } : null, walkAct: () => cplWalkAct(),
      joints: () => CPLG.physOrder(centers).slice(0, -1).map((a, g) => { const s = sPos + trainDir * (centers[a] - cplLen(a) / 2 - CPL_GAP / 2); const w = cplWorld(s, cplOffAt(s), new THREE.Vector3()); return { g, x: w.x, y: w.y, z: w.z }; }),
      rakeEnds: (id) => { const R = CPLS.rakes.find(x => x.id === id); if (!R) return null; const a = cplWorld(R.lo, R.off, new THREE.Vector3()), b = cplWorld(R.hi, R.off, new THREE.Vector3()); return { lo: { x: a.x, z: a.z }, hi: { x: b.x, z: b.z } }; },
      serialize: () => cplSerialize(), haulAway: (id) => { const R = CPLS.rakes.find(x => x.id === id); return R ? cplHaulAway(R) : false; },
      frame: () => { CPLS.uiT = 0; cplFrame(0.016); }
    },
    stS: (id) => { const st = stations.find(x => x.id === id); return st ? st.s : null; },
    journey: { capture: (r) => jCapture(r || 'test'), resume: (cp) => jResume(cp), get id() { return jId; }, get done() { return jDone; },
      ledger: () => Object.keys(save.eventRewards || {}).filter(k => k.startsWith('jl:')), refreshCard: () => jRefreshCard(),
      state: () => ({ sPos, speed, trainDir, gameClock, journeySec, score, energyKwh, totalDist, throttleNotch, brakeNotch, thrResp, brakeApp, brakePipeBar, playerSideOff,
        yard: playerYard ? [playerYard.st.idx, playerYard.no] : null, lastStVisited, boardedHere, stopTimer, departWindow, doorsOpen, modeSession, activeMission,
        chain: lvlChain ? { idx: lvlChain.idx, n: lvlChain.stops.length } : null, xp: save.xp, coins: save.coins, stops: save.stats.stops, boarding: save.stats.boarding,
        tt: TT.rows.map(r => [r.idx, r.actual != null ? +r.actual.toFixed(3) : null]).join(','), creditSec: TT.creditSec, delayMin,
        pax: PAX && PAX.trainId ? { count: PAX.passengerCount, sat: +PAX.satisfaction.toFixed(3), visit: PAX.visit ? [PAX.visit.id, PAX.visit.phase] : null, seq: PAX.visitSeq, tons: PAX.cargoTonnage } : null,
        ev: JEM ? { t: +JEM.t.toFixed(2), active: JEM.active && JEM.active.id, hist: JEM.history.length } : null, cab: CAB ? CAB.snapshot() : null, camMode, running }) },
    get cab() { return CAB; }, get jem() { return JEM; }, get ja() { return JA; }, get jemCtx() { return jemLastCtx; },
    cabInfo: () => ({ climate: cabClimate, cut: cabSpeedCut, warn: cabSpeedWarn, wiperRate: cabWiperRate, wiperOn, headlightOn, headI: headlight ? headlight.intensity : null,
      beam: !!(vehicles[0] && vehicles[0].userData.beam && vehicles[0].userData.beam.visible), glow: currentWindowGlow, energy: energyKwh, radio: cabRadio.log.slice(-5),
      psr: psrNowKmh(_hudNearD), comfortBonus: paxComfortBonus, glowMat: coachGlowMats[0] ? coachGlowMats[0].emissiveIntensity : null,
      shell: cabShell ? (() => { let em = 0, dash = null; cabShell.traverse(o => { if (!o.isMesh || !o.material || Array.isArray(o.material)) return; const m = o.material; if (m.isMeshBasicMaterial && m.map) { if (dash == null) dash = m.color.r; } else if (m.emissive) em += m.emissive.r + m.emissive.g + m.emissive.b; }); return { em: +em.toFixed(3), dash }; })() : null,
      intr: (() => { const v = vehicles[interiorCoachIdx], I = v && v.userData.interior; if (!I) return null; let lp = null; I.traverse(o => { if (lp == null && o.isMesh && !o.isInstancedMesh && o.material && o.material.isMeshBasicMaterial && !o.material.map && !o.material.transparent) lp = o.material.color.r; }); return { fanRot: I.userData.fanRot, fanSpeed: I.userData.fanSpeed, lightPanel: lp }; })(), sheet: [...document.querySelectorAll('#cabSysSecs .cab-sys')].map(s => ({ g: s.dataset.group, c: [...s.querySelectorAll('.cab-ctl')].map(b => b.dataset.ctl) })) }),
    get pax() { return PAX; }, get paxSeed() { return paxSeed; }, get activeMission() { return activeMission; }, paxSync: () => paxSyncInterior(), get departWindow() { return departWindow; },
    get stopTimer() { return stopTimer; }, get boardedHere() { return boardedHere; },
    get trainDir() { return trainDir; }, get emgBrake() { return emgBrake; },
    get thr() { return { notch: throttleNotch, brake: brakeNotch, thrF: thrResp, rev: reverserDir, doors: doorsOpen, ap: autoPilot.on ? autoPilot.phase : null, cam: camMode, panto: pantoRaised }; },
    get camMode() { return camMode; }, set camMode(v) { camMode = v; $('camLbl').textContent = `📷 ${CAM_NAMES[v] || v}`; updateCabDeskUI(); },
    applyGraphics, GFX_PRESETS,
    get gameClock() { return gameClock; }, set gameClock(v) { gameClock = v; },
    get envE() { return envE; }, get envT() { return envT; }, envSnap() { computeEnvTarget(); envFieldsNum.forEach(f => { envE[f] = envT[f]; }); envFieldsCol.forEach(f => { envE[f].copy(envT[f]); }); applyEnvToScene(0.016); }, THEMES: IR_THEMES, applyTheme,
    get save() { return save; },
    get regionalDestId() { return regionalDestId; },
    get chunkCount() { return worldChunks.size; }, get heapMb() { return performance.memory ? performance.memory.usedJSHeapSize / 1048576 : -1; },
    stations, tunnels, TRACK_LEN, NUM_CTRL, REGIONAL_RUN, pathLen: regionalPath.length,
    PERF, perfSnap: () => PERF ? PERF.snapshot() : null,
    get displayHz() { return _dispHz; }, get resScale() { return _resScale; }, get fpsTargetNow() { return _effFpsTarget(); },
    get aiVisible() { return _aiVisibleCount; }, get degrade() { return _degrade; },
    terrProbe: (sProbe) => {
      const P = landscapeAt(sProbe);
      const P3 = new THREE.Vector3(), T3 = new THREE.Vector3(), R3 = new THREE.Vector3();
      getPointRight(sProbe, P3, T3, R3);
      const x = P3.x, z = P3.z;
      const n1 = fbm2(x / 260 + 40, z / 260, 3), n2 = fbm2(x / 90, z / 90 + 9, 2), n3 = fbm2(x / 55 + 7, z / 55 - 3, 2);
      const y = hillHeightAt(x, z);
      const cc = new THREE.Color();
      terrainVertexColour(cc, x, z, sProbe, 0, P);
      return { P: { hills: P.hills, urban: P.urban, soil: [P.soil.r, P.soil.g, P.soil.b], veg: [P.veg.r, P.veg.g, P.veg.b] },
        n: { n1, n2, n3, y }, xyz: { x, z }, colour: [cc.r, cc.g, cc.b],
        nans: { n1: Number.isNaN(n1), n2: Number.isNaN(n2), n3: Number.isNaN(n3), y: Number.isNaN(y), r: Number.isNaN(cc.r), g: Number.isNaN(cc.g), b: Number.isNaN(cc.b) } };
    },
    setFpsTarget(v) { save.fpsTarget = v; persist(); }, setBatterySaver(v) { save.batterySaver = !!v; persist(); if (v) { _degrade = Math.max(_degrade, 3); applyDegradeLevel(_degrade); } else applyDegradeLevel(_degrade); },
    routeNodes, routeEdges: routeEdges.length, segPlans: SEG_PLAN.length, edgeCount: EDGE_CURVES.size,
    rebuildRoute, getEdge, netWorldPos, layoutBounds: { minX: rbMinX, maxX: rbMaxX, minZ: rbMinZ, maxZ: rbMaxZ },
    routeInfo: () => ({ nodes: routeNodes.slice(), edges: routeEdges.length, len: Math.round(TRACK_LEN), plans: SEG_PLAN.length, stationIds: stations.map(st => st.id) }),
    gpR: getPointRight, routeCurveRef: () => routeCurve, vehiclesRef: () => vehicles, centersRef: () => centers, trackDynRef: () => trackDynRoot,
    landscapeAt,
    get bridgeCount() { return BRIDGE_SITES.length; }, get tunnelCount() { return tunnels.length; },
    relief: () => RELIEF.map(R => ({ kind: R.kind, no: R.no, sc: Math.round(R.sc), A: Math.round(R.A), H: Math.round(R.H * 10) / 10, s0: Math.round(R.s0), s1: Math.round(R.s1), lc: R.lc ? Math.round(R.lc) : undefined })),
    reliefAt: (s, l) => reliefAt(s, l), fineY: (s, l) => fineTerrainYAt(s, l), get camReliefFix() { return _camReliefFix; },
    // STAGE 3 audit: for every relief site, every 2 m along the track and
    // across the whole formation (lanes ± 3.5 m): outside a bore the terrain
    // must stay at/below the bed; inside a bore the mountain must cover the
    // crown by ≥ 3 m (so it never shows through the lining) and the cut floor
    // must be flat out to the masts.
    reliefAudit() {
      const out = { sites: RELIEF.length, tunnels: 0, cuts: 0, samples: 0, openBad: 0, openMax: -9, worst: null, boreCoverMin: Infinity, boreSamples: 0, maxDepthCut: 0, maxCoverTunnel: 0 };
      RELIEF.forEach(R => {
        if (R.kind === 'tunnel') out.tunnels++; else if (R.kind === 'side') { out.sideHills = (out.sideHills || 0) + 1; } else out.cuts++;
        for (let s = R.sc - R.A; s <= R.sc + R.A; s += 2) {
          const offs = laneOffsetsAt(s);
          const lo = Math.min(...offs, -13.3) - 1.0, hi = Math.max(...offs, 8.1) + 1.0;   // incl. OHE masts
          // the ±0.7 m portal step band sits inside the headwall (rows at ±0.6)
          if (RELIEF.some(Q => Q.kind === 'tunnel' && (Math.abs(s - Q.s0) < 0.7 || Math.abs(s - Q.s1) < 0.7))) continue;
          const B = inBore(s, 0);
          for (let o = lo; o <= hi + 1e-6; o += 0.5) {
            const y = fineTerrainYAt(s, o);
            out.samples++;
            if (B) { out.boreSamples++; const cover = y - (BORE_WALL + BORE_ARCH); if (cover < out.boreCoverMin) out.boreCoverMin = cover; }
            else if (y > 0.04) { out.openBad++; if (y > out.openMax) { out.openMax = y; out.worst = { s: Math.round(s), off: o }; } }
          }
          const top = reliefRidge(R, s, RELIEF_C);
          if (R.kind === 'cut') out.maxDepthCut = Math.max(out.maxDepthCut, top); else if (B) out.maxCoverTunnel = Math.max(out.maxCoverTunnel, top);
        }
      });
      out.boreCoverMin = out.boreCoverMin === Infinity ? null : Math.round(out.boreCoverMin * 100) / 100;
      out.openMax = Math.round(out.openMax * 1000) / 1000; out.maxDepthCut = Math.round(out.maxDepthCut * 10) / 10; out.maxCoverTunnel = Math.round(out.maxCoverTunnel * 10) / 10;
      return out;
    },
    get segCount() { return SEG_PLAN.length; },
    junctionCount: JUNCTIONS.length, aiCount: aiTrains.length,
    // ---- UPDATE-02 I07 environment probes ----
    env: () => ENV,
    envAudit: () => ENV ? ENV.audit() : null,
    envPlacement() {   // every generated tree / landmark / cluster: inside water? floating / buried?
      const out = { trees: 0, wetTrees: 0, logged: 0, wetLogged: 0, yErr: 0, worst: null, chunks: worldChunks.size };
      const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
      worldChunks.forEach(ch => {
        ch.imList.forEach(im => {
          if (!im.userData.isTreePart || im.geometry !== trunkGeo) return;
          for (let i = 0; i < (im.userData.full || im.count); i++) {
            im.getMatrixAt(i, m4); v.setFromMatrixPosition(m4); out.trees++;
            if (ENV && ENV.wetAt(v.x, v.z, 0)) { out.wetTrees++; out.worst = { x: v.x, z: v.z }; }
          }
        });
        (ch.envLog || []).forEach(e => {
          out.logged++;
          if (ENV && ENV.wetAt(e.x, e.z, 0)) out.wetLogged++;
          const err = Math.abs(hillHeightAt(e.x, e.z) - e.y); if (err > 0.01) out.yErr++;
        });
      });
      return out;
    },
    chunkHash(key, layer) {   // determinism: order-independent fingerprint of all static generated content of one chunk
      const ch = worldChunks.get(key); if (!ch) return null;   // layer 'env' = only the I07 environment layer (water, bridges, landmarks, env trees/rocks)
      let H = 0, n = 0; const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
      const ph = (x, y, z) => { let h = Math.imul(Math.round(x * 10) | 0, 73856093) ^ Math.imul(Math.round(y * 10) | 0, 19349663) ^ Math.imul(Math.round(z * 10) | 0, 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); return h ^ (h >>> 16); };
      ch.group.updateMatrixWorld(true);
      ch.group.traverse(o => {
        if (o.isPoints || o.isSprite || o.userData.dyn) return;   // particles / smoke / moving traffic
        if (layer === 'env' && (!o.userData.u2env || o.userData.u2bridge)) return;   // env layer minus bridge decks (journey lanes)
        if (layer === 'bridge' && !o.userData.u2bridge) return;
        if (layer === 'water' && (!o.userData.u2env || o.userData.u2bridge || o.userData.u2decor)) return;   // rivers, ponds, valley strips
        if (o.isInstancedMesh && o.instanceMatrix.usage === THREE.DynamicDrawUsage) return;   // crowds
        if (o.isInstancedMesh) { const c = o.userData.full || o.count; for (let i = 0; i < c; i++) { o.getMatrixAt(i, m4); v.setFromMatrixPosition(m4); H = (H + ph(v.x, v.y, v.z)) | 0; n++; } }
        else if (o.isMesh && o.geometry && o.geometry.attributes.position) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); H = (H + ph(v.x, v.y, v.z)) | 0; n++; } }
      });
      return { h: H, n, kids: ch.group.children.length };
    },
    chunkParts(key) {   // per-object fingerprints (determinism diagnosis)
      const ch = worldChunks.get(key); if (!ch) return null; const out = []; const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
      ch.group.traverse(o => {
        if (!(o.isMesh || o.isPoints || o.isSprite || o.isLine)) return;
        let h = 0; const _q = []; const mix = (x) => { _q.push(Math.round(x * 10)); if (_q.length === 3) { let k = Math.imul(_q[0], 73856093) ^ Math.imul(_q[1], 19349663) ^ Math.imul(_q[2], 83492791); k = Math.imul(k ^ (k >>> 13), 1274126177); h = (h + (k ^ (k >>> 16))) | 0; _q.length = 0; } };
        let n = 0; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; const bb = () => { lo[0] = Math.min(lo[0], v.x); lo[1] = Math.min(lo[1], v.y); lo[2] = Math.min(lo[2], v.z); hi[0] = Math.max(hi[0], v.x); hi[1] = Math.max(hi[1], v.y); hi[2] = Math.max(hi[2], v.z); };
        if (o.isInstancedMesh) { n = o.userData.full || o.count; for (let i = 0; i < n; i++) { o.getMatrixAt(i, m4); v.setFromMatrixPosition(m4); bb(); mix(v.x); mix(v.y); mix(v.z); } }
        else if (o.geometry && o.geometry.attributes.position) { const p = o.geometry.attributes.position; n = p.count; o.updateMatrixWorld(true); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); bb(); mix(v.x); mix(v.y); mix(v.z); } }
        out.push({ env: !!o.userData.u2env, br: !!o.userData.u2bridge, c: lo.map((q, i) => +((q + hi[i]) / 2).toFixed(1)), sz: lo.map((q, i) => +(hi[i] - q).toFixed(1)), par: o.parent && o.parent !== ch.group ? (o.parent.name || o.parent.type) : '', t: o.isInstancedMesh ? 'IM' : o.type, name: o.name, geo: o.geometry && o.geometry.type, mat: o.material && o.material.color ? o.material.color.getHexString() : (o.material && o.material.type), dyn: !!(o.userData.dyn || (o.isInstancedMesh && o.instanceMatrix.usage === THREE.DynamicDrawUsage)), n, h });
      });
      return out;
    },
    rebuildChunk(key) { const ch = worldChunks.get(key); if (!ch) return false; const pi = ch.pi; disposeChunk(key); const nc = buildWorldChunk(pi); nc.pi = pi; worldChunks.set(key, nc); return true; },
    chunkKeys: () => Array.from(worldChunks.keys()),
    freeCam: () => (FREECAM ? FREECAM.state() : null),   // UPDATE-02 Phase H
    get freeFocus() { return _freeFocusS; },
    segIndexAt: (sq) => segIndexAt(sq), segKeyAt: (i) => (SEG_PLAN[i] ? SEG_PLAN[i].key : null),
    interiorInfo: () => {
      const iv = vehicles[interiorCoachIdx], I = iv && iv.userData.interior;
      let meshes = 0, tris = 0, draw = 0;
      if (I) I.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3; tris += o.isInstancedMesh ? n * o.count : n; } });
      let cm = 0; if (cabShell) cabShell.traverse(o => { if (o.isMesh) cm++; });
      return { enabled: !!INTR, idx: interiorCoachIdx, pending: _intrPending, stockId: iv && iv.userData.stockId, layout: I && I.userData.layout, legacy: !!(I && !I.userData.layout),
        built: !!I, visible: !!(I && I.visible), passengers: I && I.userData.passengers, seats: I && I.userData.seats, meshes, tris, views: I && I.userData.views ? Object.keys(I.userData.views) : [],
        cab: cabShell ? { layout: cabShell.userData.cabGeom && cabShell.userData.cabGeom.layout, geom: cabShell.userData.cabGeom || null, meshes: cm, legacy: !cabShell.userData.cab, visible: cabShell.visible } : null,
        cabPending: _cabPending, sub: Object.assign({}, _intrView), near: camera.near, freight: !!TRAINS[currentTrainId].freight, stats: INTR ? Object.assign({}, INTR.stats) : null };
    },
    setSubView: (mode, i) => { _intrView[mode] = i | 0; return _intrView[mode]; },
    cycleSubView: () => cycleSubView(),
    cycleCamera: () => { cycleCamera(); return camMode; },
    cabState: () => cabState(),
    builder: () => _builderUI, openBuilder: (id) => openBuilder(id),
    customTrains: () => ({ saved: JSON.parse(JSON.stringify(save.customTrains || [])), registered: Object.keys(TRAINS).filter(k => TRAINS[k].custom).map(k => ({ key: k, name: TRAINS[k].name, max: TRAINS[k].max, accel: TRAINS[k].accel, rev: TRAINS[k].rev, freight: TRAINS[k].freight, n: TRAINS[k].consist.length, lengthM: TRAINS[k].lengthM })), problems: _customProblems.slice(), current: currentTrainId }),
    stockInfo: () => ({ enabled: !!STOCK, templates: STOCK ? STOCK.templateCount() : 0, stats: STOCK ? STOCK.stats : null, fallbacks: _stockFallbacks, errors: _stockErr.slice(),
      train: currentTrainId, vehicles: vehicles.map(v => { let meshes = 0, tris = 0; v.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry; tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3; } }); return { id: v.userData.stockId || null, kind: v.userData.stockKind || 'legacy', meshes, tris: Math.round(tris), wheels: (v.userData.wheels || []).length }; }) }),
    aiTraffic: () => ({ recoveries: _aiRecoveries, staleTargetsHeld: _aiStaleFixed, parkedPasses: _aiParkedPass, queuePasses: _aiQueuePass,
      trains: aiTrains.map(a => ({ label: a.label, s: a.s, dir: a.dir, off: a.sideOff, len: a.len, v: a.speed, lane: !!a.laneT, yard: a.yard ? a.yard.st.id + '#' + a.yard.no : null, inStation: !!stationZoneAt(a.s, 60), dw: a.dwell > 0, prec: a._precSt && a._precN === true && a.yard && a.yard.st === a._precSt && !a.exitGo })) }),
    // UPDATE-02 Phase G
    aiClock: () => _aiClock,
    aiTtStats: () => Object.assign({ precedence: Object.assign({}, _aiPrec) }, _aiTtStats),
    aiTimetable: () => aiTrains.map(a => { const sv = aiSvc(a), ex = aiTtExpect(a); const R = (tt) => tt ? tt.rows.map(r => ({ id: stations[r.idx].id, idx: r.idx, kind: r.kind, cls: stClassOf(stations[r.idx]), arr: r.arr, dep: r.dep, dwell: r.dwell, minD: r.minD, aArr: r.aArr, aDep: r.aDep, aPass: r.aPass, plat: r.plat, skipped: !!r.skipped, turned: r.turned, exp: ex && ex.map.get(r) ? ex.map.get(r) : null })) : null;
      return { label: a.label, no: sv ? sv.s.no : null, cls: sv ? sv.s.cls : null, trip: a._ttTrip || 0, dir: a.tt ? a.tt.dir : a.dir, k: a._ttK || 0, delay: ex ? ex.delay : 0, stops: a._stopSet ? Array.from(a._stopSet).map(i => stations[i].id) : [], rows: R(a.tt), next: R(a.ttNext) }; }),
    stationBoard: (id) => { const i = typeof id === 'number' ? id : stations.findIndex(st => st.id === id); return i >= 0 ? stationBoard(i) : null; },
    aiNearOverride: (n) => { _aiNearOv = n === null || n === undefined ? null : Math.max(0, n | 0); return _aiNearOv; },
    aiLod: () => ({ builds: _aiLodBuilds, fails: _aiLodFail, switches: _aiLodSwitches, near: _aiNearCount, budget: GFX_PRESETS[save.gfx].aiNear || 0,
      trains: aiTrains.map(a => { let m = 0, tris = 0; (a.meshes || []).forEach(v => { if (!v.visible) return; v.traverse(o => { if (o.isMesh && o.visible) { m++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } }); });
        return { label: a.label, s: Math.round(a.s), dir: a.dir, lod: a._lod, vis: !!a._vis, plan: !!a.stockPlan, nearBuilt: !!a.nearMeshes, n: a.meshes.length, visMeshes: m, visTris: Math.round(tris), stock: a.nearMeshes ? a.nearMeshes.map(v => v.userData.stockId) : null }; }) }),
    stockFacts: (id, o) => STOCK ? STOCK.facts(id, o) : null,
    stockCatalog: () => STOCK ? STOCK.catalog : null,
    railBlocked: (s, off, hl, hw) => !!(ENV && ENV.railBlocked(s, off, hl, hw)),
    chunkDecor: (key) => { const ch = worldChunks.get(key); return ch && ch.decor ? ch.decor.map(d => ({ kind: d.kind, slot: d.slot, s: +d.s.toFixed(1), off: +d.off.toFixed(1), hl: d.hl, hw: d.hw, seed: d.seed })) : null; },
    sceneKids: () => scene.children.map((o, i) => ({ i, name: o.name, type: o.type, vis: o.visible, n: o.children.length, geo: o.geometry ? (o.geometry.type + ':' + (o.geometry.attributes.position ? o.geometry.attributes.position.count : 0)) : '', mat: o.material ? (o.material.type + (o.material.name ? ':' + o.material.name : '')) : '' })),
    kidInfo(i) {
      const o = scene.children[i]; if (!o) return null; const out = [];
      o.traverse(c => { if (out.length < 40) out.push({ name: c.name, type: c.type, vis: c.visible, pos: [c.position.x, c.position.y, c.position.z].map(v => +v.toFixed(1)), scl: [c.scale.x, c.scale.y, c.scale.z].map(v => +v.toFixed(3)), geo: c.geometry ? c.geometry.type + ':' + (c.geometry.attributes.position ? c.geometry.attributes.position.count : 0) : '', mat: c.material ? (c.material.type + ' ' + (c.material.color ? c.material.color.getHexString() : '') + ' t' + (+c.material.transparent) + ' o' + c.material.opacity) : '', ud: Object.keys(c.userData || {}).join(',') }); });
      return out;
    },
    imStats(i) {
      const o = scene.children[i]; const out = []; const m4 = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
      o.traverse(c => { if (!c.isInstancedMesh) return; let maxS = 0, maxT = 0, minY = 1e9, maxY = -1e9, worst = -1, bad = 0;
        const n = c.instanceMatrix.count; for (let k = 0; k < n; k++) { c.getMatrixAt(k, m4); m4.decompose(P, Q, S); const sc = Math.max(Math.abs(S.x), Math.abs(S.y), Math.abs(S.z)); if (sc > maxS) { maxS = sc; worst = k; } if (!isFinite(sc) || m4.elements.some(e => !isFinite(e))) bad++; minY = Math.min(minY, P.y); maxY = Math.max(maxY, P.y); maxT = Math.max(maxT, Math.hypot(P.x, P.z)); }
        out.push({ count: c.count, cap: n, full: c.userData.full, maxS: +maxS.toFixed(2), worst, bad, minY: +minY.toFixed(1), maxY: +maxY.toFixed(1), maxT: Math.round(maxT), geo: c.geometry.type }); });
      return out;
    },
    setKidVis(i, v) { const o = scene.children[i]; if (o) o.visible = v; return !!o; },
    geoScan(maxR) {   // render-safety probe: meshes with NaN / runaway vertices (black sky spikes)
      const bad = [], v = new THREE.Vector3(); maxR = maxR || 30000;
      scene.updateMatrixWorld(true);
      scene.traverse(o => {
        if (!o.isMesh && !o.isLine && !o.isPoints) return;
        const p = o.geometry && o.geometry.attributes && o.geometry.attributes.position; if (!p) return;
        let nan = 0, far = 0, maxY = -1e9;
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p, i);
          if (!isFinite(v.x) || !isFinite(v.y) || !isFinite(v.z)) { nan++; continue; }
          if (o.isInstancedMesh) continue;
          v.applyMatrix4(o.matrixWorld);
          if (Math.abs(v.y) > 3000 || Math.hypot(v.x - camera.position.x, v.z - camera.position.z) > maxR) far++;
          if (v.y > maxY) maxY = v.y;
        }
        let imBad = 0;
        if (o.isInstancedMesh) { const m4 = new THREE.Matrix4(); for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m4); if (m4.elements.some(e => !isFinite(e)) || Math.abs(m4.elements[13]) > 3000) imBad++; } }
        if (nan || far || imBad) bad.push({ name: o.name || o.type, parent: o.parent && (o.parent.name || o.parent.type), nan, far, imBad, n: p.count, maxY: +maxY.toFixed(1), vis: o.visible, frustum: o.frustumCulled });
      });
      return bad.slice(0, 30);
    },
    segPlanInfo: () => SEG_PLAN.map(p => ({ key: p.key, sA: Math.round(p.sA), sB: Math.round(p.sB), rev: !!p.rev, bridges: (p.bridges || []).map(b => ({ s: Math.round(b.s), kind: b.kind })) })),
    // STAGE 2 yard / traffic diagnostics
    drv: () => ({ mode: activeController(), assistPct, thr: throttleNotch / 8, brk: brakeNotch / 5, emg: emgBrake, retard: assistRetard, kmh: Math.abs(speed) * 3.6, max: TRAINS[currentTrainId].max * 3.6 }),
    setAssist: (p) => { assistPct = clamp(p, 0, 1); },
    vcd: () => ({ timer: vcdTimer, alert: vcdAlert, win: vcdWin, grace: vcdGrace, cfg: vcdCfg(), emg: emgInfo && { code: emgInfo.code, t: emgInfo.t, why: emgInfo.why } }),
    vcdForce: (t) => { vcdTimer = t; vcdGrace = 0; },
    emgRecover: () => emgRecover(),
    stopInfo: () => stopState ? { st: stopState.st.id, no: stopState.no, d: Math.round(stopState.d * 10) / 10, tol: stopState.tol, inZone: stopState.inZone, pfLen: stopState.pfLen, trainLen: Math.round(stopState.trainLen), fits: stopState.fits } : null,
    tt: () => ({ start: TT.start, mode: TT.mode, credit: TT.creditSec, journeySec, now: ttNow(), rows: TT.rows.slice(0, 5).map(r => ({ idx: r.idx, arr: r.arr && Math.round(r.arr * 10) / 10, dep: Math.round(r.dep * 10) / 10, run: r.run })), punct: (() => { const q = ttPunctuality(); return { code: q.code, text: q.text, eta: q.eta, late: q.lateMin }; })() }),
    hudProbe: () => ['nextStName', 'nextStDist', 'clkTime', 'clkStatus', 'clkNext', 'spHead', 'spDist', 'spMsg'].map(id => { const e = document.getElementById(id); return e ? e.textContent : null; }).concat([document.getElementById('stopPanel').className]),
    corridors: () => ({ items: CORR.items.map(it => ({ st: it.st.id, e: it.e, side: it.sd, F: it.F, c: it.c, kind: it.kind, sF: Math.round(it.sF), sT1: Math.round(it.sT1), sR0: Math.round(it.sR0), rejoin: it.rejoin, cLane: it.cLane, joins: it.joins || null, branch: !!it.branch })),
      branches: CORR.branches.map(b => ({ st: b.st.id, e: b.e, sB0: Math.round(b.sB0), sEnd: Math.round(b.sEnd), Fb: Math.round(b.Fb * 10) / 10 })), pieces: CORR.pieces.length, foot: CORR.foot.length }),
    corrFootAt: (sv, off, pad) => corrFootAt(sv, off, pad || 0),
    yards: () => stations.map(st => ({ id: st.id, s: Math.round(st.s), n: st.yard.n, offs: st.yard.offs, Emax: Math.round(st.yard.Emax), P: Math.round(st.yard.P),
      E: st.yard.E, endOk: st.yard.endOk, turnouts: st.yard.turnouts.length, occ: st.yard.occ.map(o => o ? (o.isPlayer ? 'PLAYER' : (o.label || '?')) : null) })),
    get playerTrack() { return { yard: playerYard ? { st: playerYard.st.id, no: playerYard.no } : null, grant: playerGrant ? { st: playerGrant.jn.st.id, no: playerGrant.no } : null,
      route: routeNext ? { st: routeNext.jn.st.id, no: routeNext.no } : null, off: playerSideOff, laneTrans: laneTrans ? { from: laneTrans.from, to: laneTrans.to, s0: laneTrans.s0, s1: laneTrans.s1 } : null,
      kavach: !!kavachLock, emg: emgBrake }; },
    jnAhead: () => { const j = nextJunctionAhead(); return j ? { st: j.st.id, sigS: j.sigS, sE: j.sE, aspect: j.aspect, wait: j._wait || '', want: wantedTrack(j), n: j.st.yard.n } : null; },
    requestTrack: (no) => requestRoute(no),
    // STAGE 3 audio probe: master RMS (dBFS) + per-layer gains
    audio() {
      if (!audioCtx) return null;
      window.__actx = () => audioCtx;
      if (!window.__brAn) { const an = audioCtx.createAnalyser(); an.fftSize = 4096; masterGain.connect(an); window.__brAn = an; }
      const an = window.__brAn, d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d);
      let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const g = (L) => L ? Math.round(L.gain.gain.value * 1000) / 1000 : null;
      return { state: audioCtx.state, samplesOk: SMP.ok, loaded: Object.keys(SMP.buf), rmsDb: Math.round(10 * Math.log10(sum / d.length + 1e-12) * 10) / 10,
        roll: g(smpRoll), loco: g(smpLoco), station: g(smpStation), pass: g(smpPass), synthRoll: rollGain ? Math.round(rollGain.gain.value * 1000) / 1000 : null,
        amb: ambGain ? Math.round(ambGain.gain.value * 1000) / 1000 : null, wind: windGain && +windGain.gain.value.toFixed(4), squeal: squealGain && +squealGain.gain.value.toFixed(4), mot: motGain && +motGain.gain.value.toFixed(4),
        chug: chugGain && +chugGain.gain.value.toFixed(4), steam: steamHissGain && +steamHissGain.gain.value.toFixed(4), rain: rainGain && +rainGain.gain.value.toFixed(4), spd: +speed.toFixed(2), tType: tractionType(), crowd: crowdGain ? Math.round(crowdGain.gain.value * 1000) / 1000 : null, horn: !!hornVoice };
    },
    hornDown() { ensureAudio(); hornHeld = true; playHorn(1.0, true); }, hornState() { return hornVoice ? { t0: hornVoice.t0, g: hornVoice.G.gain.value } : null; }, hornUp() { hornHeld = false; hornStop(); },
    occupy(stId, no, label) { const st = stations.find(x => x.id === stId); if (!st) return false; st.yard.occ[no] = label === null ? null : { label: label || 'test train' }; return true; },
    // test helper: move the player train ds metres through the SAME yard logic the
    // physics step uses (points crossing, ladder traverse, exit, release)
    drive(ds, stepM) {
      const st = stepM || 2; let left = Math.abs(ds);
      while (left > 0) {
        const d = Math.min(st, left); left -= d;
        prevS = sPos; sPos = clamp(sPos + trainDir * d, 50, TRACK_LEN - 50);
        checkJunctionCrossing();
        if (laneTrans) {
          playerSideOff = laneOffsetAt(laneTrans, sPos);
          const tailS = sPos + trainDir * (cplMinC() - 9);
          if ((tailS - laneTrans.s1) * trainDir >= 0) { playerSideOff = laneTrans.to; laneTrans = null; }
        }
        updatePlayerYardExit();
        updateInterlockings(0.05);
      }
      placeVehicles(sPos);
      return this.playerTrack;
    },
    aiState: () => aiTrains.map(a => ({ label: a.label, s: Math.round(a.s), dir: a.dir, v: Math.round(a.speed * 10) / 10, off: Math.round(a.sideOff * 100) / 100,
      yard: a.yard ? a.yard.st.id + '#' + a.yard.no : null, pend: a.pend ? a.pend.st.id + '#' + a.pend.no : null, hold: a.hold ? a.hold.id : null, dwell: Math.round(a.dwell), exitGo: a.exitGo, laneT: !!a.laneT })),
    stepAi: (n, dt) => { for (let i = 0; i < n; i++) updateAiTrains(dt || 0.1, sPos); },
    pathProbe: (tr, s) => ({ off: laneOffsetAt(tr, s), slope: laneSlopeAt(tr, s) }),
    ladderEntry: (stIdx, m, e, o) => ladderEntry(stations[stIdx], m, e, o),
    laneRanges: (o) => laneRangesFor(o), yardOffs: () => YARD_OFFS.slice(),
    get turnoutsThrown() { return _thrown.size; },
    // Wire-integrity diagnostic: every sampled OHE wire vertex must sit within
    // ~0.35 m of an ACTIVE lane centreline at its s (mains full length,
    // loop/PF lanes near stations). Proves "wires follow tracks" numerically.
    oheIntegrity(sampleEvery) {
      // EXACT check over the WHOLE route: each OHE vertex carries the s it was
      // built from; it must sit on its lane centreline at that s (lateral err
      // < 0.05 m), its lane must have track there, and consecutive vertices
      // may never be > 21 m apart along track (no chords across curves).
      const step = sampleEvery || 1;
      const P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3();
      let total = 0, bad = 0, maxErr = 0, worst = null, maxSpan = 0, offTrack = 0, chordMax = 0;
      trackDynRoot.traverse(o => {
        if (!o.isLineSegments || o.__ohe === undefined || !o.userData.sv) return;
        const pos = o.geometry.attributes.position, sv = o.userData.sv, L = o.__ohe;
        const ranges = laneRangesFor(L);
        for (let i = 0; i < pos.count; i += step) {
          const s = sv[i]; getPointRight(s, P, T, Rv);
          const ex = P.x + Rv.x * L - pos.getX(i), ez = P.z + Rv.z * L - pos.getZ(i);
          const e = Math.hypot(ex, ez);
          const inR = ranges.some(([a, b]) => s >= a - 0.01 && s <= b + 0.01);
          total++; if (e > 0.05) bad++; if (!inR) offTrack++;
          if (e > maxErr) { maxErr = e; worst = { lane: L, s: Math.round(s) }; }
        }
        // segment spans + mid-chord deviation from the true lane curve
        if (o.__ohe !== undefined && o.material && pos.count && o.userData.sv !== undefined) {
          for (let i = 0; i + 1 < pos.count; i += 2) {
            const span = Math.abs(sv[i + 1] - sv[i]); if (span > maxSpan) maxSpan = span;
            if (span < 0.01) continue;
            const sm = (sv[i] + sv[i + 1]) / 2; getPointRight(sm, P, T, Rv);
            const mx = (pos.getX(i) + pos.getX(i + 1)) / 2, mz = (pos.getZ(i) + pos.getZ(i + 1)) / 2;
            const dev = Math.hypot(P.x + Rv.x * L - mx, P.z + Rv.z * L - mz); if (dev > chordMax) chordMax = dev;
          }
        }
      });
      return { total, onLanePct: total ? Math.round((1 - bad / total) * 1000) / 10 : 100, maxErrM: Math.round(maxErr * 1000) / 1000, worst, offTrackVerts: offTrack, maxSpanM: Math.round(maxSpan * 10) / 10, maxChordDevM: Math.round(chordMax * 1000) / 1000, trackLenKm: Math.round(TRACK_LEN / 100) / 10 };
    },
    // Whole-network geometry audit (all 151 edges, every node transition).
    networkGeomAudit() {
      const res = { edges: 0, minRadiusM: Infinity, minRadiusEdge: null, tightEdges: [], nodes: 0, throughPairs: 0, throughMaxDeg: 0, reversals: [] };
      const seen = new Set();
      NET_EDGES.forEach(([a, b]) => {
        const rec = getEdge(a, b); if (seen.has(rec.key)) return; seen.add(rec.key); res.edges++;
        const n = Math.max(40, Math.round(rec.len / 10));
        let prevH = null, prevP = null, minR = Infinity;
        for (let i = 0; i <= n; i++) {
          const p = rec.curve.getPointAt(i / n), t = rec.curve.getTangentAt(i / n);
          const h = Math.atan2(t.x, t.z);
          if (prevH !== null) {
            let d = Math.abs(h - prevH); if (d > Math.PI) d = 2 * Math.PI - d;
            const ds = p.distanceTo(prevP); if (d > 1e-6) minR = Math.min(minR, ds / d);
          }
          prevH = h; prevP = p;
        }
        if (minR < res.minRadiusM) { res.minRadiusM = minR; res.minRadiusEdge = rec.key; }
        if (minR < 400) res.tightEdges.push({ e: rec.key, r: Math.round(minR), km: Math.round(rec.len / 100) / 10 });
      });
      ADJ.forEach((nbs, b) => {
        res.nodes++;
        for (let i = 0; i < nbs.length; i++) for (let j = 0; j < nbs.length; j++) {
          if (i === j) continue;
          const ra = getEdge(nbs[i], b), rc = getEdge(b, nbs[j]);
          const tin = edgeTanAtEnd(ra, nbs[i], true), tout = edgeTanAtEnd(rc, b, false);
          const deg = Math.acos(clamp(tin.dot(tout), -1, 1)) * 180 / Math.PI;
          res.throughPairs++;
          if (deg > 90) { if (res.reversals.length < 40 && i < j) res.reversals.push(nbs[i] + '>' + b + '>' + nbs[j]); }
          else res.throughMaxDeg = Math.max(res.throughMaxDeg, deg);
        }
      });
      res.minRadiusM = Math.round(res.minRadiusM);
      res.tightEdges.sort((x, y) => x.r - y.r); res.tightEdges = res.tightEdges.slice(0, 15);
      res.throughMaxDeg = Math.round(res.throughMaxDeg * 10) / 10;
      res.reversalCount = res.reversals.length;
      return res;
    },
    // Terrain-clearance audit: exact rendered height of BOTH terrain layers
    // (coarse world ground: triangle-interpolated from its grid; fine chunk
    // terrain: its own vertex function) at every active lane and the
    // formation edge, every `step` m over the whole route. Track bed top is
    // the ballast toe (y 0.04); any terrain above that covers the track.
    terrainClearance(step) {
      step = step || 10;
      const P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3();
      const geo = groundMesh.geometry, pos = geo.attributes.position;
      geo.computeBoundingBox();
      const bb = geo.boundingBox, n1 = Math.round(Math.sqrt(pos.count));
      const cell = (bb.max.x - bb.min.x) / (n1 - 1);
      const vy = (ix, iz) => pos.getY(ix + n1 * iz);
      const coarseAt = (x, z) => {
        const gx = (x - bb.min.x) / cell, gz = (z - bb.min.z) / cell;
        const ix = Math.max(0, Math.min(n1 - 2, Math.floor(gx))), iz = Math.max(0, Math.min(n1 - 2, Math.floor(gz)));
        const fx = gx - ix, fz = gz - iz;
        const a = vy(ix, iz), b = vy(ix, iz + 1), c = vy(ix + 1, iz + 1), d = vy(ix + 1, iz);
        const h = (fx + fz <= 1) ? a + (d - a) * fx + (b - a) * fz : c + (b - c) * (1 - fx) + (d - c) * (1 - fz);
        return h + groundMesh.position.y;
      };
      let n = 0, coarseBad = 0, fineBad = 0, coarseMax = -9, fineMax = -9, cWorst = null, fWorst = null;
      const runs = []; let inRun = false;
      for (let s = 0; s <= TRACK_LEN; s += step) {
        getPointRight(s, P, T, Rv);
        const offs = laneOffsetsAt(s);
        const lo = Math.min(...offs) - 3.5, hi = Math.max(...offs) + 3.5;
        offs.push(lo, hi);
        let worstHere = -9;
        for (const o of offs) {
          const x = P.x + Rv.x * o, z = P.z + Rv.z * o;
          const hc = coarseAt(x, z);
          // fine terrain: vertex columns every 14 m from the centreline → interpolate
          // STAGE 3: exact mesh columns (incl. cutting-edge columns); inside a
          // tunnel bore the mountain is meant to be overhead (checked in reliefAudit)
          const hf = inBore(s, 0.7) ? -0.06 : fineTerrainYAt(s, o);
          n++;
          if (hc > 0.04) { coarseBad++; if (hc > coarseMax) { coarseMax = hc; cWorst = { s: Math.round(s), off: o }; } }
          if (hf > 0.04) { fineBad++; if (hf > fineMax) { fineMax = hf; fWorst = { s: Math.round(s), off: o }; } }
          worstHere = Math.max(worstHere, hc, hf);
        }
        if (worstHere > 0.04 && !inRun) { runs.push([Math.round(s), Math.round(s)]); inRun = true; }
        else if (worstHere > 0.04) runs[runs.length - 1][1] = Math.round(s);
        else inRun = false;
      }
      const buriedM = runs.reduce((a, r) => a + (r[1] - r[0] + step), 0);
      return { samples: n, cellM: Math.round(cell), coarseBad, fineBad, coarseMaxM: Math.round(coarseMax * 100) / 100, fineMaxM: Math.round(fineMax * 100) / 100, cWorst, fWorst, buriedStretches: runs.length, buriedKm: Math.round(buriedM / 100) / 10, firstRuns: runs.slice(0, 8), trackKm: Math.round(TRACK_LEN / 100) / 10 };
    },
    // Track-bed audit (image 9). For every bed layer actually built (cess,
    // ballast, rails), worst mid-chord deviation of its straight pieces from
    // the true curved track, from the exact s-values each mesh was built at.
    // `legacy` = same metric for the old fixed sampling (cess 1600/route,
    // ballast 44/km, rails 42 m). Also: how close terrain > 1 m gets to the
    // track (design: hills begin 460 m out), new true-distance vs the old
    // nearest-sample distance.
    bedAudit() {
      const P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
      const at = (s, off, out) => { getPointRight(s, P, T, Rv); return out.set(P.x + Rv.x * off, 0, P.z + Rv.z * off); };
      const M = new THREE.Vector3();
      const dev = (s0, s1, off) => { at(s0, off, A); at(s1, off, B); at((s0 + s1) / 2, off, M); return Math.hypot((A.x + B.x) / 2 - M.x, (A.z + B.z) / 2 - M.z); };
      const layers = {};
      trackDynRoot.traverse(o => {
        const runs = o.userData && o.userData.bedRuns; if (!runs) return;
        const k = o.userData.bedLayer;
        const L = layers[k] || (layers[k] = { pieces: 0, maxDevM: 0, maxStepM: 0, worstS: 0 });
        runs.forEach(r => { for (let i = 0; i + 1 < r.sv.length; i++) {
          const d = dev(r.sv[i], r.sv[i + 1], r.off); L.pieces++;
          L.maxStepM = Math.max(L.maxStepM, r.sv[i + 1] - r.sv[i]);
          if (d > L.maxDevM) { L.maxDevM = d; L.worstS = Math.round(r.sv[i]); }
        } });
      });
      const legacyUniform = (step, off) => { let w = 0, ws = 0; for (let s = 0; s + step <= TRACK_LEN; s += step) { const d = dev(s, s + step, off); if (d > w) { w = d; ws = s; } } return { stepM: Math.round(step * 10) / 10, maxDevM: Math.round(w * 100) / 100, worstS: Math.round(ws) }; };
      Object.values(layers).forEach(L => { L.maxDevM = Math.round(L.maxDevM * 1000) / 1000; L.maxStepM = Math.round(L.maxStepM * 10) / 10; });
      const legacy = { cess: legacyUniform(TRACK_LEN / 1600, -2.65), ballast: legacyUniform(1000 / 44, 0), rails: legacyUniform(42, 0) };
      // hill encroachment: every 100 m, march outward both sides
      const geo = groundMesh.geometry, pos = geo.attributes.position; geo.computeBoundingBox();
      const bb = geo.boundingBox, n1 = Math.round(Math.sqrt(pos.count)), cell = (bb.max.x - bb.min.x) / (n1 - 1);
      const vy = (ix, iz) => pos.getY(ix + n1 * iz);
      const coarseAt = (x, z) => { const gx = (x - bb.min.x) / cell, gz = (z - bb.min.z) / cell; const ix = Math.max(0, Math.min(n1 - 2, Math.floor(gx))), iz = Math.max(0, Math.min(n1 - 2, Math.floor(gz))); const fx = gx - ix, fz = gz - iz; const a = vy(ix, iz), b = vy(ix, iz + 1), c = vy(ix + 1, iz + 1), d = vy(ix + 1, iz); return ((fx + fz <= 1) ? a + (d - a) * fx + (b - a) * fz : c + (b - c) * (1 - fx) + (d - c) * (1 - fz)) + groundMesh.position.y; };
      const legacyD = (x, z) => { const bi = routeGridNearest(x, z), s0 = routeSamples[bi]; return Math.hypot(s0.x - x, s0.z - z); };
      let nearNow = Infinity, nearOld = Infinity, nNow = 0, nOld = 0, lines = 0;
      for (let s = 500; s < TRACK_LEN - 500; s += 100) {
        getPointRight(s, P, T, Rv); lines++;
        for (const side of [-1, 1]) {
          let fNow = null, fOld = null;
          for (let d = 20; d <= 1500 && (fNow === null || fOld === null); d += 10) {
            const x = P.x + Rv.x * d * side, z = P.z + Rv.z * d * side;
            if (fNow === null) { const h = d < 462 ? Math.max(hillHeightAt(x, z), coarseAt(x, z)) : coarseAt(x, z); if (h > 1) fNow = d; }
            if (fOld === null) { const hOld = hillHeightRaw(x, z, legacyD(x, z), landscapeAt(s).hills); if (hOld > 1) fOld = d; }
          }
          if (fNow !== null) { nearNow = Math.min(nearNow, fNow); if (fNow < 400) nNow++; }
          if (fOld !== null) { nearOld = Math.min(nearOld, fOld); if (fOld < 400) nOld++; }
        }
      }
      return { layers, legacy, hills: { lineChecks: lines * 2, nearestHillNowM: nearNow === Infinity ? null : nearNow, nearestHillLegacyM: nearOld === Infinity ? null : nearOld, linesWithHillUnder400mNow: nNow, linesWithHillUnder400mLegacy: nOld }, coarseCellM: Math.round(groundMesh.geometry.userData.cell || cell), coarseReachM: Math.round(groundMesh.geometry.userData.reach || 0), trackKm: Math.round(TRACK_LEN / 100) / 10 };
    },
    // Debug: world point at track station s and lateral offset, plus a
    // vertical ray probe returning the top surfaces at that point.
    pointRight(s, off) { const P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3(); getPointRight(s, P, T, Rv); return { x: P.x + Rv.x * off, z: P.z + Rv.z * off }; },
    // Ray from the camera toward a world point: every mesh in between
    // (visible or not), with material flags — finds invisible occluders.
    rayFromCam(x, y, z) {
      const t = new THREE.Vector3(x, y, z), dir = t.clone().sub(camera.position), dist = dir.length(); dir.normalize();
      const rc = new THREE.Raycaster(camera.position.clone(), dir, 0, dist - 0.05);
      const meshes = []; scene.traverse(o => { if (o.isMesh) meshes.push(o); });
      const v = t.clone().project(camera);
      return { px: [Math.round((v.x + 1) * innerWidth / 2), Math.round((1 - v.y) * innerHeight / 2)], dist: Math.round(dist * 10) / 10,
        hits: rc.intersectObjects(meshes, false).slice(0, 6).map(h => { const m = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material; let o = h.object, path = []; while (o && o !== scene && path.length < 4) { path.push(o.name || o.type); o = o.parent; }
          return { d: Math.round(h.distance * 10) / 10, obj: path.join('<'), visibleChain: (() => { let q = h.object; while (q) { if (!q.visible) return false; q = q.parent; } return true; })(), mat: m && m.type, transparent: m && m.transparent, opacity: m && m.opacity, depthWrite: m && m.depthWrite, colorWrite: m && m.colorWrite, side: m && m.side }; }) };
    },
    rayDown(x, z, n) {
      const rc = new THREE.Raycaster(new THREE.Vector3(x, 80, z), new THREE.Vector3(0, -1, 0));
      const meshes = []; scene.traverseVisible(o => { if (o.isMesh) meshes.push(o); });
      return rc.intersectObjects(meshes, false)
        .slice(0, n || 3)
        .map(h => { let o = h.object, path = []; while (o && o !== scene && path.length < 3) { path.push(o.name || o.type); o = o.parent; }
          return { y: Math.round(h.point.y * 1000) / 1000, obj: path.join('<'), layer: h.object.userData.bedLayer || null, col: h.object.material && h.object.material.color ? h.object.material.color.getHexString() : null, map: !!(h.object.material && h.object.material.map), vc: !!(h.object.material && h.object.material.vertexColors), inst: !!h.object.isInstancedMesh }; });
    },
    // Route-geometry audit: heading change per 5 m along the authoritative
    // path. Real track: ≤ ~0.6°/5 m (R≥500 m). Reports every kink > 3°/5 m.
    routeKinks(thrDeg) {
      const thr = (thrDeg || 3) * Math.PI / 180, P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3();
      const out = []; let prev = null, prevP = null, maxD = 0, maxS = 0;
      for (let s = 0; s <= TRACK_LEN; s += 5) {
        getPointRight(s, P, T, Rv);
        const h = Math.atan2(T.x, T.z);
        if (prev !== null) {
          let d = Math.abs(h - prev); if (d > Math.PI) d = 2 * Math.PI - d;
          const step = Math.hypot(P.x - prevP[0], P.z - prevP[1]);
          if (d > maxD) { maxD = d; maxS = s; }
          if (d > thr || step > 7 || step < 3) out.push({ s, deg: Math.round(d * 1800 / Math.PI) / 10, stepM: Math.round(step * 10) / 10 });
        }
        prev = h; prevP = [P.x, P.z];
      }
      const stNear = s => { let b = null, bd = 1e9; stations.forEach(st => { const dd = Math.abs(st.s - s); if (dd < bd) { bd = dd; b = st.name + '@' + Math.round(dd) + 'm'; } }); return b; };
      return { count: out.length, maxDegPer5m: Math.round(maxD * 1800 / Math.PI) / 10, maxAt: maxS, maxNear: stNear(maxS), sample: out.slice(0, 25).map(k => Object.assign(k, { near: stNear(k.s) })) };
    },
    // Emulates the PRE-FIX wire sampling (950 pts over TRACK_LEN) and reports
    // its worst mid-chord deviation from the lane — the "before" number.
    oheLegacyChordDev() {
      const P = new THREE.Vector3(), T = new THREE.Vector3(), Rv = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
      let worst = 0, ws = 0; const n = 950;
      for (let i = 0; i < n; i++) {
        const s0 = (i / n) * TRACK_LEN, s1 = ((i + 1) / n) * TRACK_LEN;
        getPointRight(s0, P, T, Rv); A.copy(P); getPointRight(s1, P, T, Rv); B.copy(P);
        for (let f = 0.25; f < 1; f += 0.25) {
          getPointRight(s0 + (s1 - s0) * f, P, T, Rv);
          const d = Math.hypot(A.x + (B.x - A.x) * f - P.x, A.z + (B.z - A.z) * f - P.z);
          if (d > worst) { worst = d; ws = s0; }
        }
      }
      return { stepM: Math.round(TRACK_LEN / n), worstChordDevM: Math.round(worst * 10) / 10, atS: Math.round(ws) };
    },
    renderer, scene, camera
  };

  // Regional journeys (Mode B) launch straight into the cab; legacy shows the main menu (Mode A)
  const _jKeep = !!(window.BR3D_JOURNEY && window.BR3D_JOURNEY.peek()) || /(^#|&)resume=1(&|$)/.test(location.hash);
  if (REGIONAL_RUN && _jKeep) {
    try { updateMenuModeButtons(); } catch (e) {}
    jRefreshCard();
    if (!/(^#|&)resume=1(&|$)/.test(location.hash)) msg('⏯ You have a saved journey — Resume it, or press DRIVE for a new one', 5000);
  } else if (REGIONAL_RUN) {
    freeOriginIdx = 0;
    freeDestIdx = stations.length - 1;
    buildPlayerTrain(currentTrainId);
    resetRunState(0, 1);
    resetLevelRuntime();
    activeMission = null;
    closeAllMenus();
    updateMenuModeButtons();
    running = true;
    msg(`🗺 Regional Journey: ${stations[0].en} → ${stations[stations.length - 1].en} · ${stations.length} stations`, 5000);
    triggerStationPA(stations[0], 'depart');
  }

  // A mission that rebooted the world resumes here (hash ?mission=idx)
  {
    const _mi = parseInt(routeParams.get('mission') || '', 10);
    if (!isNaN(_mi) && _mi >= 0 && _mi < MISSIONS.length) {
      window.__missionBootTried = true;
      startMission(_mi);
    }
  }

  // performance bootstrap: preset baseline for the degradation ladder + overlay query flag
  try {
    applyDegradeLevel(save.batterySaver ? 3 : 0);
    if (save.batterySaver) { $('btnSetBattery').textContent = 'ON'; }
  } catch (e) {}
  try {
    if (new URLSearchParams(location.search).get('perf') === '1' && PERF) {
      PERF.overlayEnabled = true;
      const pp = document.getElementById('perfPanel');
      if (pp) { pp.style.display = 'block'; document.getElementById('btnSetPerf').textContent = 'ON'; }
    }
  } catch (e) {}
  if (document.readyState === 'complete') {
    lastTime = performance.now();
    animate(lastTime);
  } else {
    window.addEventListener('load', () => {
      lastTime = performance.now();
      animate(lastTime);
    });
  }
  // ---------------------------------------------------------------------------
  // MODULAR MIGRATION DEBUG SHIM (appended inside the closure; game logic above
  // is a verbatim copy of bharat_rail_3d_ultimate.html script block #2).
  // Exposes in-closure data for the JSON extraction pipeline and tests.
  // ---------------------------------------------------------------------------
  try {
    window.__data = {
      NET_RAW, NET_EDGES_RAW, NET_EDGES, LEGACY_STATIONS, REGION, IR_THEMES, MISSIONS, CHAP,
      ACHIEVEMENTS, GFX_PRESETS, SAVE_DEFAULTS,
      STATION_INDEX_BY_ID: [...STATION_INDEX_BY_ID.entries()]
    };
  } catch (e) { window.__dataError = String(e); }
})();
