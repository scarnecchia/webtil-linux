import { test, expect } from '@playwright/test';
import { readTerminal, tileControls, waitForAlpine, typeInTerminal } from './tile-page.mjs';

test('typed commands echo and execute; pipes produce real output', async ({ page }) => {
  await page.goto('/');
  await waitForAlpine(page);
  await typeInTerminal(page, 'echo hello-from-tile');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toContain('hello-from-tile');
  await typeInTerminal(page, 'seq 1 100 | tail -1');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/^100$/m);
  expect(await readTerminal(page)).toContain('seq 1 100 | tail -1');
});

test('resizing the tile box reaches the guest as SIGWINCH via stty size', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto('/');
  await waitForAlpine(page);
  await typeInTerminal(page, 'stty size');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/\b\d+ \d+\b/);
  const sizes = async () => [...(await readTerminal(page)).matchAll(/\b(\d+) (\d+)\b/g)].map((match) => ({ rows: Number(match[1]), cols: Number(match[2]) }));
  const before = (await sizes()).at(-1);
  await page.setViewportSize({ width: 700, height: 520 });
  await page.waitForTimeout(500);
  await typeInTerminal(page, 'stty size');
  await expect.poll(async () => (await sizes()).length, { timeout: 20_000 }).toBeGreaterThan(1);
  const after = (await sizes()).at(-1);
  // Fewer rows when the terminal box shrinks.
  expect(after.rows).toBeLessThan(before.rows);
});
