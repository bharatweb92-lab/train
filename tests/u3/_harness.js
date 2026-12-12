// UPDATE-03 shared browser-test harness (Playwright + SwiftShader). Not a test by itself.
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ARGS = ['--enable-unsafe-swiftshader', '--use-gl=swiftshader', '--ignore-gpu-blocklist'];

function makeReporter(name) {
  const R = { suite: name, date: new Date().toISOString(), checks: [], info: {} };
  let fails = 0;
  const check = (id, ok, detail) => {
    R.checks.push({ id, ok: !!ok, detail });
    if (!ok) fails++;
    console.log((ok ? 'PASS ' : 'FAIL ') + id + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  };
  const info = (k, v) => { R.info[k] = v; console.log('INFO ' + k + ' ' + (typeof v === 'string' ? v : JSON.stringify(v))); };
  const done = (jsonOut) => {
    R.fails = fails;
    if (jsonOut) { fs.mkdirSync(path.dirname(jsonOut), { recursive: true }); fs.writeFileSync(jsonOut, JSON.stringify(R, null, 1)); }
    console.log(fails ? `FAILURES ${fails}` : `ALL ${name.toUpperCase()} CHECKS PASS`);
    return fails;
  };
  return { R, check, info, done, get fails() { return fails; } };
}

async function launch(extraArgs) { return chromium.launch({ args: ARGS.concat(extraArgs || []) }); }

/**
 * Open the game. opts: { base, W, H, save (object merged into the save), hash, query, keepStorage, freeDrive (default true), hold (default true) }
 */
async function openGame(browser, opts) {
  opts = opts || {};
  const base = opts.base || 'http://localhost:8000/bharat-rail-3d';
  const ctx = opts.context || await browser.newContext({ viewport: { width: opts.W || 844, height: opts.H || 390 }, hasTouch: !!opts.touch });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  if (!opts.keepStorage) {
    await p.goto(`${base}/manifest.json?x=${Date.now()}`).catch(() => {});
    await p.evaluate((sv) => {
      localStorage.clear();
      try { indexedDB.deleteDatabase('br3d'); } catch (e) {}
      if (sv) localStorage.setItem('bharatRail3Dsave', JSON.stringify(sv));
    }, opts.save || { selTrain: 'wap4', difficulty: 'casual' });
  }
  await p.goto(`${base}/index.html?t=${Date.now()}${opts.query || ''}${opts.hash != null ? opts.hash : '#from=tatanagar&to=katihar'}`, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__dbg && window.__dbg.stations, null, { timeout: 150000 });
  if (opts.freeDrive !== false) {
    const hold = opts.hold !== false;
    await p.evaluate((h) => { document.getElementById('btnFreeDrive').click(); if (h) __dbg.hold(true); }, hold);
    await p.waitForTimeout(1500);
    if (hold) await p.evaluate(() => __dbg.tick(1000 / 60, 60, false));
  }
  const T = (n, render) => p.evaluate(([k, r]) => __dbg.tick(1000 / 60, k, !!r), [n, render]);
  return { p, ctx, errs, T };
}

async function shot(p, file) {
  await p.evaluate(() => __dbg.tick(1000 / 60, 2, true));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await p.screenshot({ path: file, type: 'jpeg', quality: 80, timeout: 120000 });
}

module.exports = { launch, openGame, makeReporter, shot, ARGS };
