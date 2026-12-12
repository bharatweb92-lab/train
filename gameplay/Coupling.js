/* UPDATE-05 — coupling, uncoupling and shunting (pure logic, no DOM, no THREE).
 *
 * The game glue (tools/u5/coupling_glue.js, patched into core/legacy/game.js) owns the meshes and the track; this module
 * owns every rule so it can be unit-tested in node:
 *   - physical order of a consist from its centre offsets (vehicle 0 = the locomotive, centre 0; + ahead, − behind)
 *   - where a cut may be made and which side stays with the locomotive
 *   - coupling grades from the closing speed (realistic but forgiving: never fails, a hard hit only costs points)
 *   - mass proxy + inelastic coupling speed, light-engine traction multiplier, hand-brake drag, brake-pipe effects
 *   - run-round track choice
 *   - shunting jobs (offer → active → done) evaluated from plain facts
 *   - checkpoint state validation
 *   - the shunting panel / train strip HTML (string render, events are wired by the glue through data-act attributes)
 * UMD: self.BR3D_GAMEPLAY.Coupling / module.exports.Coupling */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BR3D_GAMEPLAY = Object.assign(root.BR3D_GAMEPLAY || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CFG = {
    gap: 1.35,            // body-to-body spacing of two coupled vehicles (m) — same as the train builder
    smoothKmh: 5,         // ≤ this: a clean automatic coupling
    firmKmh: 10,          // ≤ this: firm — small penalty
    hardKmh: 20,          // ≤ this: hard — jolt, bigger penalty; above: collision (emergency brake, still couples)
    standMs: 0.3,         // "at a stand" for uncoupling / run-round (m/s)
    easeUpM: 8,           // stopped this close to a rake: the "ease up and couple" action is offered (forgiving)
    bpChargeSec: 5,       // automatic brake test after coupling (traction held)
    kavachKmh: 25,        // closing on a rake above this speed: Kavach brakes down to shunting speed
    walkReach: 3.4        // walk mode: a coupler within this horizontal distance can be operated
  };

  const GRADES = {
    smooth: { score: 10, comfort: 0, sat: 0, jolt: 0.04, icon: '✅', t: 'Coupled smoothly' },
    firm: { score: -10, comfort: 8, sat: 1.5, jolt: 0.10, icon: '⚠️', t: 'Firm coupling' },
    hard: { score: -40, comfort: 25, sat: 6, jolt: 0.22, icon: '💥', t: 'Hard coupling' },
    crash: { score: -120, comfort: 45, sat: 15, jolt: 0.38, icon: '💥', t: 'Collision with the rake' }
  };
  /* closing speed (m/s) → grade */
  function grade(vms, cfg) {
    const c = Object.assign({}, CFG, cfg || {}), kmh = Math.abs(vms) * 3.6;
    const level = kmh <= c.smoothKmh + 1e-9 ? 'smooth' : kmh <= c.firmKmh ? 'firm' : kmh <= c.hardKmh ? 'hard' : 'crash';
    return Object.assign({ level, kmh: Math.round(kmh * 10) / 10 }, GRADES[level]);
  }

  /* centre offsets → vehicle indices front (highest centre) to back */
  function physOrder(centers) { return centers.map((c, i) => i).sort((a, b) => centers[b] - centers[a] || a - b); }
  /* every possible cut: g = position in the physical order (cut between P[g] and P[g+1]) */
  function gaps(centers) {
    const P = physOrder(centers), pL = P.indexOf(0), out = [];
    for (let g = 0; g < P.length - 1; g++) {
      const cut = g >= pL ? P.slice(g + 1) : P.slice(0, g + 1);
      out.push({ g, a: P[g], b: P[g + 1], side: g >= pL ? 'rear' : 'front', cut, n: cut.length, nearLoco: g === pL || g + 1 === pL });
    }
    return out;
  }
  /* which vehicle indices leave the train when cutting at g (the side holding vehicle 0 stays) */
  function splitAt(centers, g) {
    const G = gaps(centers)[g];
    if (!G) return null;
    const cut = G.cut.slice().sort((a, b) => a - b), cs = new Set(cut);
    const keep = centers.map((c, i) => i).filter(i => !cs.has(i));
    const remap = new Array(centers.length).fill(-1);
    keep.forEach((i, k) => { remap[i] = k; });
    return { keep, cut, remap, side: G.side };
  }
  /* the cut that leaves only the locomotive (cars on one side) — null when cars sit on both sides */
  function locoCut(centers) {
    const G = gaps(centers);
    if (!G.length) return null;
    const ahead = centers.some(c => c > 0.01), behind = centers.some(c => c < -0.01);
    if (ahead && behind) return null;
    const pL = physOrder(centers).indexOf(0);
    return behind ? pL : pL - 1;
  }
  /* body extents of a set of vehicles: centres (absolute s) + lengths → { lo, hi } */
  function extent(cs, lens) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < cs.length; i++) { const h = (lens[i] || 16.5) / 2; lo = Math.min(lo, cs[i] - h); hi = Math.max(hi, cs[i] + h); }
    return { lo, hi };
  }
  /* mass proxy (t) of a consist entry [len, sTex, fTex, isLoco, flip, traction?] or { len, loco, wagon, loadT } */
  function vehicleMass(e, freight) {
    const len = Array.isArray(e) ? e[0] : e.len, loco = Array.isArray(e) ? !!(e.length > 5 ? e[5] : e[3]) : !!e.loco;   // [5] = traction flag set by the game (see cplTagTraction)
    if (loco) return 112;
    if (freight) return 24 + (Array.isArray(e) ? 0 : (e.loadT || 0));
    return len >= 20 ? 62 : 48;
  }
  function consistMass(list, freight) { return list.reduce((a, e) => a + vehicleMass(e, freight), 0); }
  /* speed after an inelastic coupling (momentum conserved) */
  function inelastic(v, m1, m2) { return m1 + m2 > 0 ? v * m1 / (m1 + m2) : 0; }
  /* traction multiplier: a lighter train accelerates harder, a heavier one slower (the game's accel is per train type) */
  function powerMul(m0, m) { return m > 0 && m0 > 0 ? clamp(Math.pow(m0 / m, 0.5), 0.72, 2.0) : 1; }
  /* brake effectiveness with the brake pipe not connected behind the loco: only the loco (and its own coaches) brake */
  function brakeMul(mBraked, mTotal) { return mTotal > 0 ? clamp(mBraked / mTotal, 0.3, 1) : 1; }
  /* hand-brake drag (m/s²) for n vehicles with the hand brake on */
  function handBrakeDrag(n) { return n > 0 ? Math.min(0.55, 0.14 + 0.03 * n) : 0; }

  /* run-round: nearest free track (by lateral distance) other than the current one; occ[no] null = free */
  function pickRunRoundTrack(offs, occ, no) {
    const cur = offs[no - 1];
    let best = 0, bd = Infinity;
    for (let k = 1; k <= offs.length; k++) {
      if (k === no || occ[k]) continue;
      const d = Math.abs(offs[k - 1] - cur);
      if (d < bd - 1e-6) { bd = d; best = k; }
    }
    return best;
  }

  /* ---------------- shunting jobs ---------------- */
  const JOB_REWARD = { slip: [150, 70], pickup: [250, 120], runround: [200, 100] };
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  /* ctx: { seed, stIdx, stName, term, dir, cars (non-loco vehicles), mu, freight, stabled: [{ key, no, n, kind }], doneTypes: Set|[] } */
  function offerJobs(ctx) {
    const out = [], h = hash(String(ctx.seed) + ':' + ctx.stIdx), unit = ctx.freight ? 'wagons' : 'coaches';
    if (ctx.mu) return out;
    if (ctx.term && ctx.cars >= 1) {
      out.push({ id: 'rr' + ctx.stIdx, type: 'runround', st: ctx.stIdx, dir0: ctx.dir, cars: ctx.cars + 1,
        title: `Run round at ${ctx.stName}`, desc: `Uncouple the loco, run it round the train on a free track, couple at the other end and depart.`,
        reward: JOB_REWARD.runround });
    }
    if (ctx.cars >= 6) {
      const n = clamp(2 + (h % 3), 2, ctx.cars - 3);
      out.push({ id: 'sl' + ctx.stIdx, type: 'slip', st: ctx.stIdx, n,
        title: `Slip ${n} ${unit} at ${ctx.stName}`, desc: `Detach the last ${n} ${unit} here, leave them in the station with the hand brake on, then depart.`,
        reward: JOB_REWARD.slip });
    }
    const sb = (ctx.stabled || []).filter(r => r.n >= 2);
    if (sb.length) {
      const r = sb[h % sb.length], n = Math.min(r.n, 2 + ((h >> 3) % 2));
      out.push({ id: 'pk' + ctx.stIdx + '_' + r.no, type: 'pickup', st: ctx.stIdx, n, rake: r.key, no: r.no,
        title: `Collect ${n} spare ${r.kind === 'wagon' ? 'wagons' : 'coaches'} from track ${r.no}`,
        desc: `Pull out, reverse, set the route into track ${r.no} (calling-on), couple at ≤ 5 km/h, keep ${n} and depart with them.`,
        reward: JOB_REWARD.pickup });
    }
    const done = new Set(ctx.doneTypes || []);
    return out.filter(j => !done.has(j.id));
  }
  /* facts: { left (the train has left job.st), dir, locoLeads, cars, slipAt: { stIdx: count of own vehicles stabled there }, spareFrom: { rakeKey: count in train } } */
  function evalJob(job, f) {
    if (!job || !f || !f.left) return null;
    if (job.type === 'runround') return f.dir === -job.dir0 && f.locoLeads && f.cars >= job.cars ? 'done' : null;
    if (job.type === 'slip') return ((f.slipAt && f.slipAt[job.st]) || 0) >= job.n ? 'done' : 'failed';
    if (job.type === 'pickup') return ((f.spareFrom && f.spareFrom[job.rake]) || 0) >= job.n ? 'done' : 'failed';
    return null;
  }

  /* ---------------- checkpoint state ---------------- */
  const TOK = /^(o\d{1,3}|sp:[a-z]{2,6}:[A-Za-z0-9_]{1,24}:\d{1,3})$/;
  function validateState(S) {
    const e = [];
    if (S == null) return { ok: true, errors: e };
    if (typeof S !== 'object' || Array.isArray(S)) return { ok: false, errors: ['not an object'] };
    if (S.v !== 1) e.push('unknown version');
    const P = S.player;
    if (!Array.isArray(P) || !P.length || P.length > 80) e.push('player consist missing');
    else {
      if (P[0] !== 'o0') e.push('the locomotive must lead the list');
      P.forEach((t, i) => { if (typeof t !== 'string' || !TOK.test(t)) e.push('bad vehicle token ' + i); });
      if (!Array.isArray(S.centers) || S.centers.length !== P.length || S.centers.some(c => typeof c !== 'number' || !isFinite(c) || Math.abs(c) > 2000)) e.push('centres do not match');
      else if (Math.abs(S.centers[0]) > 1e-6) e.push('locomotive centre must be 0');
    }
    const seen = new Set();
    const use = (t) => { if (seen.has(t)) e.push('vehicle used twice: ' + t); seen.add(t); };
    (P || []).forEach(use);
    if (!Array.isArray(S.rakes) || S.rakes.length > 40) e.push('rakes missing');
    else S.rakes.forEach((R, k) => {
      if (!R || typeof R !== 'object') { e.push('rake ' + k + ' invalid'); return; }
      if (!Array.isArray(R.items) || !R.items.length || R.items.length > 60) e.push('rake ' + k + ' has no vehicles');
      else R.items.forEach(t => { if (typeof t !== 'string' || !TOK.test(t)) e.push('rake ' + k + ' bad token'); else use(t); });
      if (!Array.isArray(R.cs) || !R.items || R.cs.length !== R.items.length || R.cs.some(c => typeof c !== 'number' || !isFinite(c))) e.push('rake ' + k + ' positions invalid');
      if (typeof R.off !== 'number' || !isFinite(R.off) || Math.abs(R.off) > 80) e.push('rake ' + k + ' offset invalid');
      if (R.dir !== 1 && R.dir !== -1) e.push('rake ' + k + ' direction invalid');
    });
    if (S.stabledGone != null && (!Array.isArray(S.stabledGone) || S.stabledGone.some(x => typeof x !== 'string' || x.length > 24))) e.push('stabled list invalid');
    return { ok: !e.length, errors: e };
  }

  /* ---------------- UI (HTML strings) ---------------- */
  /* model.strip: [{ i, code, kind: 'loco'|'coach'|'wagon'|'spare', hb }] front → back; model.sel: selected gap; model.gaps: gaps() result */
  function renderStrip(m) {
    const S = m.strip || [];
    let h = '<div class="cpl-strip" role="listbox" aria-label="Train, front to back">';
    h += `<span class="cpl-dir">${m.dirLbl || '◀ front'}</span>`;
    S.forEach((v, k) => {
      h += `<span class="cpl-veh k-${esc(v.kind)}${v.hb ? ' hb' : ''}" title="${esc(v.title || v.code)}">${esc(v.code)}</span>`;
      if (k < S.length - 1) {
        const on = m.sel === k, cut = m.gaps && m.gaps[k];
        h += `<button class="cpl-gap${on ? ' sel' : ''}" data-act="sel" data-g="${k}" aria-label="Cut here${cut ? ' — ' + cut.n + ' leave' : ''}">${on ? '✂' : '·'}</button>`;
      }
    });
    h += '</div>';
    return h;
  }
  function btn(act, label, o) {
    o = o || {};
    return `<button class="cpl-b${o.cls ? ' ' + o.cls : ''}" data-act="${act}"${o.data ? ' ' + o.data : ''}${o.dis ? ' disabled' : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${label}</button>`;
  }
  /* full panel. m: { title, status, strip…, sel, selTxt, can: { cut, loco, rr, ease }, why: { cut, loco, rr }, rakes: [...], mode, bp, hbOn, jobs: { offer: [], active, done }, stats, tips } */
  function renderPanel(m) {
    let h = `<div class="cpl-head"><b>🔗 Shunting</b><span class="cpl-sub">${esc(m.title || '')}</span><button class="cpl-x" data-act="close" aria-label="Close">✕</button></div>`;
    h += `<div class="cpl-status">${esc(m.status || '')}</div>`;
    if (m.mu) {
      h += `<div class="cpl-note">This is a fixed-formation trainset — it cannot be split. Coupling and shunting work with locomotive-hauled trains.</div>`;
      return h;
    }
    h += renderStrip(m);
    h += `<div class="cpl-seltxt">${esc(m.selTxt || '')}</div>`;
    h += '<div class="cpl-row">';
    h += btn('cut', '✂ Uncouple here', { cls: 'warn', dis: !m.can.cut, title: m.why.cut });
    h += btn('loco', '🚂 Uncouple loco', { dis: !m.can.loco, title: m.why.loco });
    if (m.can.ease) h += btn('ease', '🔗 Ease up &amp; couple', { cls: 'go', title: 'Close the last metres and couple at walking pace' });
    h += btn('rr', '🔄 Run round', { dis: !m.can.rr, title: m.why.rr });
    h += '</div>';
    const why = [m.why.cut, m.why.rr].filter(Boolean)[0];
    if (why && (!m.can.cut || !m.can.rr)) h += `<div class="cpl-why">${esc(why)}</div>`;
    // brakes
    h += '<div class="cpl-sec"><div class="cpl-st">Brakes</div><div class="cpl-row">';
    h += `<button class="cpl-seg${m.mode === 'auto' ? ' on' : ''}" data-act="mode" data-v="auto">Auto</button><button class="cpl-seg${m.mode === 'manual' ? ' on' : ''}" data-act="mode" data-v="manual">Manual</button>`;
    h += `<span class="cpl-chip ${m.bp ? 'ok' : 'bad'}">BP ${m.bp ? 'connected' : 'NOT connected'}</span>`;
    h += `<span class="cpl-chip ${m.hbOn ? 'bad' : 'ok'}">Hand brakes ${m.hbOn ? m.hbOn + ' on' : 'off'}</span>`;
    if (m.mode === 'manual') {
      if (!m.bp) h += btn('bp', '🔧 Connect brake pipe', { cls: 'go' });
      if (m.hbOn) h += btn('hbrel', '✋ Release hand brakes', { cls: 'go' });
    }
    h += '</div></div>';
    // rakes
    h += '<div class="cpl-sec"><div class="cpl-st">Rakes nearby</div>';
    if (!m.rakes || !m.rakes.length) h += '<div class="cpl-dim">No detached or stabled rakes within 2 km.</div>';
    else m.rakes.forEach(r => {
      h += `<div class="cpl-rake"><span>${esc(r.label)}</span><small>${esc(r.where)}</small>`;
      h += `<button class="cpl-mini${r.hb ? ' on' : ''}" data-act="hb" data-r="${esc(r.id)}" title="Hand brake">✋ ${r.hb ? 'ON' : 'off'}</button></div>`;
    });
    h += '</div>';
    // jobs
    h += '<div class="cpl-sec"><div class="cpl-st">Shunting jobs</div>';
    const J = m.jobs || {};
    if (J.active) {
      h += `<div class="cpl-job act"><b>🧰 ${esc(J.active.title)}</b><small>${esc(J.active.desc)}</small><small class="cpl-prog">${esc(J.active.prog || '')}</small>${btn('jcancel', 'Cancel', { cls: 'mini' })}</div>`;
    } else if (J.offer && J.offer.length) {
      J.offer.forEach(j => { h += `<div class="cpl-job"><b>${esc(j.title)}</b><small>${esc(j.desc)}</small><small class="cpl-prog">🪙 ${j.reward[0]} · ⭐ ${j.reward[1]} XP</small>${btn('jtake', 'Accept', { cls: 'go mini', data: `data-j="${esc(j.id)}"` })}</div>`; });
    } else h += `<div class="cpl-dim">${esc(J.hint || 'Stop at a station platform to see shunting jobs.')}</div>`;
    if (m.stats) h += `<div class="cpl-dim">Career: ${m.stats.couplings | 0} couplings (${m.stats.smooth | 0} smooth) · ${m.stats.jobs | 0} jobs · ${m.stats.runRounds | 0} run-rounds</div>`;
    h += '</div>';
    h += `<details class="cpl-tips"><summary>How shunting works</summary><ul>
<li>Stop, pick a gap in the train strip and tap <b>Uncouple here</b> — the far side stays behind with its hand brake on.</li>
<li>Drive onto a rake at <b>≤ 5 km/h</b>: the couplers lock automatically. Faster hits still couple but jolt the train and cost points.</li>
<li>To reach a rake on another track: pull out past the points, tap <b>Reverse</b>, then pick its track in the track picker (yellow calling-on aspect).</li>
<li><b>Run round</b> moves a light engine round its rake on a free track; then set the reverser to REV and ease back to couple.</li>
<li>In <b>Walk</b> mode, walk up to a coupler (yellow ring) and tap the prompt to uncouple or couple.</li>
<li><b>Manual</b> brakes: connect the brake pipe and release hand brakes yourself — forget and the train drags or brakes weakly.</li></ul></details>`;
    return h;
  }

  const Coupling = { CFG, GRADES, grade, physOrder, gaps, splitAt, locoCut, extent, vehicleMass, consistMass, inelastic, powerMul, brakeMul,
    handBrakeDrag, pickRunRoundTrack, offerJobs, evalJob, JOB_REWARD, validateState, renderStrip, renderPanel, esc };
  return { Coupling };
});
