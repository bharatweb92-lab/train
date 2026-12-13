#!/usr/bin/env node
/** Static Android packaging checks (no Android SDK or browser required). */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'www');
let checks = 0;
function check(name, condition, detail = '') {
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`);
  checks += 1;
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
}
const read = (rel, base = ROOT) => fs.readFileSync(path.join(base, rel), 'utf8');
const exists = (rel, base = WEB) => fs.existsSync(path.join(base, rel));

execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'prepare-web.mjs')], { stdio: 'pipe' });

const config = JSON.parse(read('capacitor.config.json'));
const pkg = JSON.parse(read('package.json'));
check('release application id configured', config.appId === 'com.bharatweb92.bharatrail3d', config.appId);
check('Capacitor uses an isolated generated webDir', config.webDir === 'www');
check('mixed content disabled', config.android.allowMixedContent === false);
check('Node engine matches Capacitor 8 CLI', pkg.engines.node.includes('22'));
check('Capacitor core and Android versions match', pkg.dependencies['@capacitor/core'] === pkg.dependencies['@capacitor/android']);
check('4.9.0 game package imported', pkg.version === '4.9.0' && /VERSION\s*=\s*'4\.9\.0'/.test(read('core/Engine.js', WEB)));
const gradle = read('android/app/build.gradle');
check('Android update version is 1.1.0 (versionCode 2)', /versionCode\s+2\b/.test(gradle) && /versionName\s+"1\.1\.0"/.test(gradle));

const html = read('index.html', WEB);
check('no Cloudflare Rocket Loader markup', !/cdn-cgi|rocket-loader|type="[0-9a-f]+-(?:text\/javascript|module)"/i.test(html));

const scripts = [...html.matchAll(/<script\b([^>]*)><\/script>/g)].map((match) => {
  const attrs = match[1];
  return {
    attrs,
    src: (attrs.match(/\bsrc="([^"]+)"/) || [])[1],
    module: /\btype="module"/.test(attrs)
  };
});
check('all scripts have local sources', scripts.length > 20 && scripts.every(s => s.src && s.src.startsWith('./')));
const scriptOrder = scripts.map(s => s.src);
const nativeIndex = scriptOrder.indexOf('./core/native-android.js');
check('native bridge loads before the game', nativeIndex >= 0 && nativeIndex < scriptOrder.indexOf('./core/legacy/game.js'));
check('ES module shell declared correctly', scripts.find(s => s.src === './core/boot.js')?.module === true);

for (const script of scripts) {
  const rel = script.src.slice(2);
  check(`script bundled: ${rel}`, exists(rel));
  if (!script.module) new vm.Script(read(rel, WEB), { filename: rel });
}
checks += 1;
console.log('PASS all classic scripts parse as JavaScript');
new vm.Script(read('service-worker.js', WEB), { filename: 'service-worker.js' });
checks += 1;
console.log('PASS service worker parses as JavaScript');

for (const match of html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/g)) {
  const href = match[1];
  check(`local stylesheet/manifest/icon: ${href}`, href.startsWith('./') && exists(href.slice(2)));
}

const sw = read('service-worker.js', WEB);
const boot = read('core/boot.js', WEB);
const swVersion = sw.match(/const VERSION\s*=\s*'([^']+)'/)[1];
const bootVersion = boot.match(/const SW_VERSION\s*=\s*'([^']+)'/)[1];
check('web and native cache identities match', swVersion === bootVersion, swVersion);
check('native WebView skips redundant service-worker cache', /isNativePlatform\(\)[\s\S]{0,180}native-bundle/.test(boot));
check('native bridge is web-precached too', sw.includes("'./core/native-android.js'"));

const precache = sw.match(/const PRECACHE\s*=\s*\[([\s\S]*?)\];/)[1];
const precacheSet = new Set([...precache.matchAll(/'(\.\/[^']*)'/g)].map(m => m[1]));
for (const src of scriptOrder) check(`offline shell precaches script: ${src}`, precacheSet.has(src));
for (const match of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\.\/[^"]+)"/g)) {
  check(`offline shell precaches stylesheet: ${match[1]}`, precacheSet.has(match[1]));
}
check('Lite HUD disables backdrop compositing on glass layers', /body\.hud-lite \.glass[\s\S]{0,220}backdrop-filter:\s*none\s*!important/.test(read('css/hud-lite.css', WEB)));
check('coarse-pointer rule covers glass HUD panels', /@media \(pointer: coarse\)[\s\S]{0,180}\.glass,[\s\S]{0,260}backdrop-filter:\s*none\s*!important/.test(read('css/main.css', WEB)));
check('native Android forces Lite detection', /const IS_TOUCH = NATIVE_ANDROID \|\|/.test(read('core/legacy/game.js', WEB)));
for (const match of precache.matchAll(/'(\.\/[^']*)'/g)) {
  const rel = match[1].slice(2);
  if (rel) check(`offline asset bundled: ${rel}`, exists(rel));
}

const manifest = JSON.parse(read('manifest.json', WEB));
check('installed web app launches in landscape', manifest.orientation === 'landscape');
for (const icon of manifest.icons) {
  const rel = icon.src.slice(2);
  const png = fs.readFileSync(path.join(WEB, rel));
  check(`PWA icon bundled: ${rel}`, png.length > 1000 && png.subarray(1, 4).toString() === 'PNG');
}

for (const rel of ['android/app/src/main/AndroidManifest.xml', 'android/app/src/main/res/values/styles.xml']) {
  check(`Android project file exists: ${rel}`, fs.existsSync(path.join(ROOT, rel)));
}
const androidManifest = read('android/app/src/main/AndroidManifest.xml');
check('APK requests zero Android permissions', !/<uses-permission\b/.test(androidManifest));
check('hardware acceleration enabled', /android:hardwareAccelerated="true"/.test(androidManifest));
check('launcher activity starts in sensor landscape', /<activity\b[^>]*android:screenOrientation="sensorLandscape"/s.test(androidManifest));
check('cleartext network traffic disabled', /android:usesCleartextTraffic="false"/.test(androidManifest));

const variables = read('android/variables.gradle');
check('Android 16 / API 36 target', /compileSdkVersion\s*=\s*36/.test(variables) && /targetSdkVersion\s*=\s*36/.test(variables));
check('Android 7 / API 24 minimum', /minSdkVersion\s*=\s*24/.test(variables));
const activity = read('android/app/src/main/java/com/bharatweb92/bharatrail3d/MainActivity.java');
check('native edge-to-edge and cutout handling present', /setDecorFitsSystemWindows/.test(activity) && /LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES/.test(activity));
check('screen stays awake during play', /FLAG_KEEP_SCREEN_ON/.test(activity));

for (const forbidden of ['node_modules', 'docs', 'tests', 'tools', 'android', 'dropbox', 'core/legacy/game.v4.bak.js']) {
  check(`excluded from APK web bundle: ${forbidden}`, !exists(forbidden));
}

console.log(`\nALL ANDROID PACKAGE CHECKS PASS (${checks} assertions)`);
