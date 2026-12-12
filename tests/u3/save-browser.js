// UPDATE-03 I18 — save handling in the real game (Playwright, SwiftShader).
// usage: NODE_PATH=/tmp/pw/node_modules node tests/u3/save-browser.js [base] [v45base]
//   R1 unreadable main save + valid backup -> restored from backup, corrupt copy kept, ONE navigation (no reload loop), notice shown
//   R2 unreadable main save, no backup     -> defaults, corrupt copy kept, game boots
//   R3 parseable but invalid career value, no backup -> invalid value reset, all other progress kept, original kept
//   R4 save from a newer version            -> kept untouched (…_future), game boots, notice
//   R5 quota exceeded while saving          -> previous save intact, player told, backup released + retried
//   R6 real V4.5 save (written by the V4.5 build) -> V4.6 boots with every value preserved
//   R7 import UI: accepted file -> result shown, Apply -> backup + apply + reload; rejected file (markup in it) -> no Apply, text only
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { launch, openGame, makeReporter } = require('./_harness');
const BASE = process.argv[2] || 'http://localhost:8000/bharat-rail-3d';
const V45 = process.argv[3] || 'http://localhost:8000/.cache/v45/br';
const { check, info, done } = makeReporter('save-browser');
const KEY = 'bharatRail3Dsave';
const ONLY = process.env.ONLY || '';   // e.g. ONLY=R7 re-runs one block
const want = (id) => !ONLY || ONLY.split(',').includes(id);

async function bootWith(b, storage, extra) {
  const ctx = await b.newContext({ viewport: { width: 844, height: 390 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  let navs = 0;
  p.on('framenavigated', f => { if (f === p.mainFrame() && /index\.html/.test(f.url())) navs++; });
  await p.goto(`${BASE}/manifest.json?x=${Date.now()}`);
  await p.evaluate((st) => { localStorage.clear(); Object.keys(st).forEach(k => localStorage.setItem(k, st[k])); }, storage);
  await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations && window.BR3D, null, { timeout: 150000 });
  await p.waitForTimeout(2500);
  return { ctx, p, errs, navs: () => navs };
}
const state = (p) => p.evaluate((K) => {
  const g = (k) => localStorage.getItem(k);
  let main = null; try { main = JSON.parse(g(K)); } catch (e) {}
  const n = document.getElementById('saveNotice');
  const L = window.__BR3D_SAVELOAD;
  return { main, loaded: L && L.save ? JSON.parse(JSON.stringify(L.save)) : null, corrupt: g(K + '_corrupt'), backup: g(K + '_backup'), future: g(K + '_future'), load: window.__BR3D_SAVELOAD && { status: window.__BR3D_SAVELOAD.status, source: window.__BR3D_SAVELOAD.source, notes: window.__BR3D_SAVELOAD.notes }, notice: n ? n.textContent : null, noticeHtml: n ? n.innerHTML.length : 0 };
}, KEY);

(async () => {
  const b = await launch();
  const good = { v: 4, app: '4.6.0', xp: 3210, coins: 987, stars: { 'Dawn Patrol': 3 }, ach: { first: true }, stats: { journeys: 7, distKm: 333.3, stops: 40, perfect: 5, missionsDone: 2, nightRuns: 1, rainRuns: 0, boarding: 500 }, selTrain: 'vande', theme: 2, name: 'Backup Ravi' };
  try {
    // R1
    if (want('R1')) {
      const t = await bootWith(b, { [KEY]: '{"v":3,"xp":12,"coins": oops', [KEY + '_backup']: JSON.stringify(good) });
      const s = await state(t.p);
      check('R1 unreadable save + valid backup → restored from backup (XP 3210, train vande), corrupt copy kept, single page load, notice shown as text',
        s.load.status === 'restored' && s.loaded.xp === 3210 && s.loaded.selTrain === 'vande' && s.main.xp >= 3210 && s.corrupt === '{"v":3,"xp":12,"coins": oops' && t.navs() === 1 && /restored from the last good backup/.test(s.notice || '') && t.errs.length === 0,
        { load: s.load.status, loadedXp: s.loaded && s.loaded.xp, xpNow: s.main && s.main.xp, navs: t.navs(), notice: s.notice, errs: t.errs });
      const tr = await t.p.evaluate(() => __dbg.currentTrainId || null);
      info('R1 game train after restore', tr);
      await t.ctx.close();
    }
    // R2
    if (want('R2')) {
      const t = await bootWith(b, { [KEY]: '\u0000\u0001garbage{{' });
      const s = await state(t.p);
      check('R2 unreadable save, no backup → defaults, corrupt copy kept, game running, single page load', s.load.status === 'reset' && s.corrupt === '\u0000\u0001garbage{{' && t.navs() === 1 && t.errs.length === 0 && !!s.notice,
        { load: s.load, navs: t.navs(), notice: s.notice });
      await t.ctx.close();
    }
    // R3
    if (want('R3')) {
      const bad = Object.assign({}, good, { coins: -999999, theme: 77 });
      const t = await bootWith(b, { [KEY]: JSON.stringify(bad) });
      const s = await state(t.p);
      check('R3 invalid career value (coins −999999), no backup → coins reset to default, XP/stars/achievements/train kept, original kept as corrupt copy',
        s.load.status === 'repaired-loss' && s.loaded.coins === 400 && s.loaded.xp === 3210 && s.loaded.stars['Dawn Patrol'] === 3 && s.loaded.ach.first === true && s.loaded.selTrain === 'vande' && s.loaded.theme === 4 && JSON.parse(s.corrupt).coins === -999999 && t.navs() === 1,
        { load: s.load, coins: s.loaded && s.loaded.coins, xp: s.loaded && s.loaded.xp, note: 'values after boot include legitimate awards: coins ' + (s.main && s.main.coins) });
      await t.ctx.close();
    }
    // R4
    if (want('R4')) {
      const fut = JSON.stringify(Object.assign({}, good, { v: 9, newThing: { x: 1 } }));
      const t = await bootWith(b, { [KEY]: fut });
      // a later write must not destroy the newer-version save
      await t.p.evaluate(() => document.getElementById('btnSetFov') && document.getElementById('btnSetFov').click());
      const s = await state(t.p);
      check('R4 save from a newer version → kept unchanged as …_future, game boots on defaults, notice explains', s.future === fut && s.load.status === 'reset' && /newer game version/.test(s.notice || '') && t.errs.length === 0, { load: s.load, futureKept: s.future === fut });
      await t.ctx.close();
    }
    // R5 quota
    if (want('R5')) {
      const t = await bootWith(b, { [KEY]: JSON.stringify(good), [KEY + '_backup']: JSON.stringify(good) });
      const r = await t.p.evaluate((K) => {
        const before = localStorage.getItem(K);
        const orig = Storage.prototype.setItem;
        let calls = 0;
        Storage.prototype.setItem = function (k, v) { if (k === K) { calls++; const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return orig.call(this, k, v); };
        document.getElementById('btnSetFov').click();     // a real settings change → persist()
        Storage.prototype.setItem = orig;
        const toast = document.getElementById('toast') ? document.getElementById('toast').textContent : '';
        return { lastWrite: window.__BR3D_LASTWRITE, intact: localStorage.getItem(K) === before, calls, backupGone: localStorage.getItem(K + '_backup') === null, toast };
      }, KEY);
      check('R5 quota exceeded → write reported as failed, previous save intact, backup released and the write retried once, player warned',
        r.lastWrite && r.lastWrite.ok === false && r.lastWrite.error === 'quota' && r.intact && r.calls === 2 && r.backupGone && /storage is full/i.test(r.toast), r);
      await t.ctx.close();
    }
    // R6 real V4.5 save → V4.6 (same origin, the V4.5 build writes the document itself)
    if (want('R6')) {
      const ctx = await b.newContext({ viewport: { width: 844, height: 390 } });
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
      await p.goto(`${V45}/manifest.json?x=1`);
      const BUILDER = require('../../core/u2/train-builder.js');
      const ct = BUILDER.fromPredefined('duronto', JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/rolling-stock.json'), 'utf8')), 'Ganga Arrow'); ct.id = 'ganga1';
      await p.evaluate(([K, ct]) => { localStorage.clear(); localStorage.setItem(K, JSON.stringify({ v: 3, stars: { 'Dawn Patrol': 2, 'Whistle Run': 3 }, xp: 777, coins: 1555, ach: { first: true, ten: true }, selTrain: 'c_ganga1', theme: 6, difficulty: 'advanced', vibration: 50, name: 'Meera', fpsTarget: 60, customTrains: [ct] })); }, [KEY, ct]);
      await p.goto(`${V45}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
      await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
      await p.evaluate(() => document.getElementById('btnSetFov').click());   // V4.5 persists its full in-memory document
      const v45doc = await p.evaluate(() => localStorage.getItem('bharatRail3Dsave'));
      const src = JSON.parse(v45doc);
      await p.goto(`${BASE}/index.html?t=${Date.now()}#from=tatanagar&to=katihar`, { waitUntil: 'load', timeout: 120000 });
      await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
      await p.waitForTimeout(2000);
      const s = await state(p);
      const tr = await p.evaluate(() => ({ cur: __dbg.currentTrainId, custom: __dbg.customTrains ? __dbg.customTrains().registered.map(r => r.key) : null }));
      const keys = ['xp', 'coins', 'stars', 'ach', 'selTrain', 'theme', 'difficulty', 'vibration', 'name', 'fpsTarget', 'fov', 'customTrains', 'stats'];
      const diff = keys.filter(k => JSON.stringify(s.loaded[k]) !== JSON.stringify(src[k]));
      check('R6 a save written by the real V4.5 build (incl. a custom train) loads in V4.6 with every value preserved; schema → v4',
        src.v === 3 && src.customTrains.length === 1 && s.load.status === 'accepted' && diff.length === 0 && s.main.v === 4 && tr.cur === 'c_ganga1' && errs.length === 0, { load: s.load, diff, train: tr, srcV: src.v, srcCustom: src.customTrains.length, errs });
      await ctx.close();
    }
    // R7 import UI
    if (want('R7')) {
      const t = await bootWith(b, { [KEY]: JSON.stringify(Object.assign({}, good, { xp: 100, coins: 50, name: 'Current' })) });
      const p = t.p;
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'br3d-'));
      const okFile = path.join(tmp, 'ok.json'), badFile = path.join(tmp, 'bad.json');
      fs.writeFileSync(okFile, JSON.stringify({ v: 3, xp: 4444, coins: 2222, stars: { 'Dawn Patrol': 3 }, ach: { first: true, bogus_ach: true }, selTrain: 'tejas', customTrains: [] }));
      fs.writeFileSync(badFile, '{"v":3,"xp":5,"name":"<img src=x onerror=window.__pwned=1>","__proto__":{"x":1}}');
      const openSettings = async () => p.evaluate(() => { const b2 = document.getElementById('btnSettings') || document.querySelector('[data-screen=scrSettings]'); if (b2) b2.click(); });
      await openSettings();
      // rejected file
      let [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#btnSaveImport')]);
      await fc.setFiles(badFile);
      await p.waitForFunction(() => document.getElementById('saveToolsStatus').textContent.length > 0, null, { timeout: 60000 });
      const rej = await p.evaluate(() => ({ text: document.getElementById('saveToolsStatus').textContent, applyVisible: document.getElementById('saveImportConfirm').style.display !== 'none', imgs: document.querySelectorAll('#saveToolsStatus *').length, pwned: !!window.__pwned }));
      check('R7a rejected import: reason shown as plain text, no Apply button, nothing executed', /^⛔ Rejected — /.test(rej.text) && /unsafe key/.test(rej.text) && !rej.applyVisible && rej.imgs === 0 && !rej.pwned, rej);
      // accepted (repaired) file -> Apply
      const xpBefore = await p.evaluate((K) => JSON.parse(localStorage.getItem(K)).xp, KEY);
      [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#btnSaveImport')]);
      await fc.setFiles(okFile);
      await p.waitForFunction(() => /Repaired|Accepted|Rejected — (?!unsafe)/.test(document.getElementById('saveToolsStatus').textContent), null, { timeout: 60000 });
      const pre = await p.evaluate((K) => ({ text: document.getElementById('saveToolsStatus').textContent, applyVisible: document.getElementById('saveImportConfirm').style.display !== 'none', mainXp: JSON.parse(localStorage.getItem(K)).xp }), KEY);
      check('R7b import preview: result shown (Repaired — unknown achievement), Apply offered, NOTHING written before Apply', /^🛠 Repaired — V4\.5/.test(pre.text) && /achievement/.test(pre.text) && pre.applyVisible && pre.mainXp === xpBefore, Object.assign(pre, { xpBefore }));
      await Promise.all([p.waitForEvent('framenavigated', { timeout: 30000 }), p.click('#btnSaveImportApply')]);
      await p.waitForFunction(() => window.__dbg && window.__dbg.stations && window.BR3D, null, { timeout: 150000 });
      await p.waitForTimeout(2000);
      const after = await p.evaluate((K) => { const m = JSON.parse(JSON.stringify(window.__BR3D_SAVELOAD.save)); const bk = JSON.parse(localStorage.getItem(K + '_preimport')); return { xp: m.xp, coins: m.coins, sel: m.selTrain, bogus: 'bogus_ach' in m.ach, backupXp: bk && bk.xp, train: __dbg.currentTrainId, load: window.__BR3D_SAVELOAD.status }; }, KEY);
      after.xpBefore = xpBefore;
      check('R7c Apply → previous save backed up, validated save applied, one reload, game boots with the imported progress', after.xp === 4444 && after.coins === 2222 && after.backupXp === xpBefore && after.sel === 'tejas' && !after.bogus && after.train === 'tejas' && after.load === 'accepted', after);
      await t.ctx.close();
    }
  } finally { await b.close(); }
  process.exit(done(path.join(__dirname, '../../docs/u3/save-browser.json')) ? 1 : 0);
})();
