import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'www');
const rootFiles = ['index.html', 'manifest.json', 'service-worker.js'];
const runtimeDirs = ['assets', 'core', 'css', 'data', 'gameplay', 'icons', 'workers', 'world'];

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

for (const file of rootFiles) {
  await cp(path.join(root, file), path.join(outDir, file));
}

for (const dir of runtimeDirs) {
  await cp(path.join(root, dir), path.join(outDir, dir), {
    recursive: true,
    filter(source) {
      const rel = path.relative(root, source);
      return !rel.endsWith('.bak.js') && !rel.endsWith('.map') && !rel.includes('__pycache__');
    }
  });
}

async function exists(relativePath) {
  try {
    return (await stat(path.join(outDir, relativePath))).isFile();
  } catch {
    return false;
  }
}

const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
if (/cdn-cgi|rocket-loader|type="[0-9a-f]+-(?:text\/javascript|module)"/i.test(html)) {
  throw new Error('Cloudflare Rocket Loader markup found in index.html; restore native script tags first.');
}
if (!html.includes('src="./core/native-android.js"')) {
  throw new Error('Android native bridge is not loaded by index.html.');
}

const missing = new Set();
for (const match of html.matchAll(/(?:src|href)="(\.\/[^"?#]+)"/g)) {
  const rel = match[1].slice(2);
  if (!(await exists(rel))) missing.add(rel);
}

const sw = await readFile(path.join(outDir, 'service-worker.js'), 'utf8');
const precacheBlock = sw.match(/const PRECACHE\s*=\s*\[([\s\S]*?)\];/);
if (!precacheBlock) throw new Error('Could not read service-worker PRECACHE list.');
for (const match of precacheBlock[1].matchAll(/['"](\.\/[^'"]*)['"]/g)) {
  const rel = match[1].slice(2);
  if (rel && !(await exists(rel))) missing.add(rel);
}

if (missing.size) {
  throw new Error(`Android web bundle is missing files:\n${[...missing].sort().map(f => `  - ${f}`).join('\n')}`);
}

let files = 0;
let bytes = 0;
async function measure(dir) {
  const { readdir } = await import('node:fs/promises');
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await measure(full);
    else if (entry.isFile()) {
      files += 1;
      bytes += (await stat(full)).size;
    }
  }
}
await measure(outDir);
console.log(`Android web bundle ready: www/ (${files} files, ${(bytes / 1024 / 1024).toFixed(2)} MiB)`);
