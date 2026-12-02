#!/usr/bin/env node
// pattern: Imperative Shell
// Captures the booted guest's installed-package inventory as the pinned
// fixture fixtures/guest-packages.json. This is the authoritative list of
// what the tile distributes and defines which components need
// corresponding-source artifacts (AC.10).
//
// The tile's own worker is wrapped route-side: the appended code shares the
// worker's module scope, so it can call the booted kernel's exec() directly
// — no production test hook needed.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const PORT = 4399;
const BASE = `http://127.0.0.1:${PORT}`;
const pins = JSON.parse(await readFile(join(ROOT, 'scripts/pins.json'), 'utf8'));

function parseInstalledDb(text) {
  const packages = [];
  let current = null;
  for (const line of text.split('\n')) {
    if (line === '') {
      if (current) packages.push(current);
      current = null;
      continue;
    }
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);
    if (key === 'P') {
      if (current) packages.push(current);
      current = { name: value };
    } else if (current && key === 'V') current.version = value;
    else if (current && key === 'L') current.license = value;
    else if (current && key === 'A') current.architecture = value;
  }
  if (current) packages.push(current);
  packages.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return packages;
}

const server = spawn('node', ['scripts/serve-tile.mjs'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'ignore', 'inherit'],
});
try {
  await sleep(1_500);
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.route('**/linux/linux-worker.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    // Appended module-scope code: wait for the booted kernel instance, then
    // read the apk installed-package database through the kernel itself.
    const suffix = `
const __captureInventory = async () => {
  while (!kernel) await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 3_000));
  const result = await kernel.exec('cat', ['/lib/apk/db/installed'], { encoding: 'utf8' });
  globalThis.__inventoryText = result.stdout;
};
void __captureInventory();
`;
    await route.fulfill({ response, body: `${source}\n${suffix}` });
  });
  const page = await context.newPage();
  await page.goto(BASE);
  await page.getByRole('status').filter({ hasText: /Alpine ready/i }).waitFor({ timeout: 170_000 });
  const worker = page.workers().find((candidate) => candidate.url().includes('linux-worker.js'));
  if (!worker) throw new Error('tile worker not visible to the test runner');
  let inventoryText = null;
  for (let i = 0; i < 100 && !inventoryText; i++) {
    await sleep(300);
    inventoryText = await worker.evaluate(() => globalThis.__inventoryText ?? null);
  }
  if (!inventoryText?.trim()) throw new Error('guest inventory capture came back empty');
  const packages = parseInstalledDb(inventoryText);
  if (!packages.length) throw new Error('no packages parsed from the installed db');
  const image = pinsOf(packages);
  const fixture = {
    capturedAt: new Date().toISOString().slice(0, 10),
    image,
    imageSha256: pins.distro.sha256,
    source: '/lib/apk/db/installed, read from the booted guest via kernel.exec',
    packages,
  };
  await mkdir(join(ROOT, 'fixtures'), { recursive: true });
  await writeFile(join(ROOT, 'fixtures/guest-packages.json'), `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`pinned ${packages.length} guest packages to fixtures/guest-packages.json`);
  const gpl = packages.filter((pkg) => /GPL/i.test(pkg.license ?? ''));
  console.log(`GPL-licensed guest packages (${gpl.length}):`);
  for (const pkg of gpl) console.log(`  ${pkg.name} ${pkg.version} [${pkg.license}]`);
  await browser.close();
  function pinsOf(list) {
    const digest = createHash('sha256').update(inventoryText).digest('hex').slice(0, 16);
    return `alpine.erofs pinned image (installed db sha256:${digest})`;
  }
} finally {
  server.kill('SIGTERM');
}
