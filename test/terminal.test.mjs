import { test, expect } from '@playwright/test';
import { firstKernelPart, readTerminal, tileControls, waitForAlpine, typeInTerminal } from './tile-page.mjs';

// stty prints on the line after its echoed command; anchor on that command so
// pre-existing digit pairs (kernel timestamps) can never satisfy the read.
async function readLastStty(page) {
  const output = await readTerminal(page);
  const index = output.lastIndexOf('stty size');
  if (index === -1) return null;
  const match = output.slice(index).match(/\b(\d+) (\d+)\b/);
  return match ? { rows: Number(match[1]), cols: Number(match[2]) } : null;
}

test('typed commands echo and execute; pipes produce real output', async ({ page }) => {
  await page.goto('/');
  await waitForAlpine(page);
  // `expr` proves execution: its output (42) appears nowhere in the input.
  await typeInTerminal(page, 'expr 6 \\* 7');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/^42$/m);
  await typeInTerminal(page, 'seq 1 100 | tail -1');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/^100$/m);
  expect(await readTerminal(page)).toContain('seq 1 100 | tail -1');
});

test('resizing the tile box reaches the guest as SIGWINCH via stty size', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto('/');
  await waitForAlpine(page);
  await typeInTerminal(page, 'stty size');
  await expect.poll(() => readLastStty(page), { timeout: 20_000 }).not.toBeNull();
  const before = await readLastStty(page);
  await page.setViewportSize({ width: 700, height: 520 });
  await page.waitForTimeout(500);
  await typeInTerminal(page, 'stty size');
  await expect.poll(async () => {
    const after = await readLastStty(page);
    return after && after.rows !== before.rows ? after : null;
  }, { timeout: 20_000 }).not.toBeNull();
  const after = await readLastStty(page);
  // Fewer rows when the terminal box shrinks.
  expect(after.rows).toBeLessThan(before.rows);
});

test('a resize while booting reaches the guest without any further viewport change', async ({ page, context, request }) => {
  const part = await firstKernelPart(request);
  let releasePart;
  const gate = new Promise((resolve) => { releasePart = resolve; });
  await context.route((url) => url.pathname === part, async (route) => {
    await gate;
    await route.continue();
  });
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto('/');
  await expect(tileControls(page).status).toContainText(/Booting Linux|Downloading|Compiling|Allocating|Starting/i, { timeout: 30_000 });
  await page.setViewportSize({ width: 700, height: 520 });
  await page.waitForTimeout(500);
  releasePart();
  await waitForAlpine(page);
  // SIGWINCH delivery to the foreground shell is asynchronous; let it land
  // before asking the guest for its size.
  await page.waitForTimeout(400);
  await typeInTerminal(page, 'stty size');
  await expect.poll(() => readLastStty(page), { timeout: 20_000 }).not.toBeNull();
  // The guest geometry must match the live xterm geometry with no further
  // viewport change — this is what the ready-time resize sync guarantees.
  const domRows = await page.evaluate(() => document.querySelector('#terminal .xterm-rows').childElementCount);
  const stty = await readLastStty(page);
  expect(Math.abs(stty.rows - domRows), `stty=${JSON.stringify(stty)} domRows=${domRows}`).toBeLessThanOrEqual(1);
});
