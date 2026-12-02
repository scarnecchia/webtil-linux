import { test, expect } from '@playwright/test';
import { readTerminal, tileControls, waitForAlpine } from './tile-page.mjs';

test('a delayed kernel part still completes the real boot exactly once', async ({ page, context, request }) => {
  const response = await request.get('/unkernel/parts.json');
  const index = await response.json();
  const delayedPart = new URL(index['/unkernel/unkernel.wasm'].parts[1], response.url()).pathname;
  let intercepted = 0;
  let releasePart;
  const deliveryGate = new Promise((resolve) => { releasePart = resolve; });
  await context.route((url) => url.pathname === delayedPart, async (route) => {
    intercepted += 1;
    await deliveryGate;
    await route.continue();
  });
  // Wrap the worker before the served app runs, preserving the real runtime:
  // count createKernel calls to prove a single instantiation (same pattern as
  // the proven webtilR suite — no production test hook).
  await context.route('**/linux/linux-worker.js', async (route) => {
    const workerResponse = await route.fetch();
    const source = await workerResponse.text();
    const anchor = 'kernel = await createKernel({';
    expect(source.split(anchor).length).toBe(2);
    const wrapped = source.replace(anchor, 'globalThis.__createKernelCallsForTest = (globalThis.__createKernelCallsForTest || 0) + 1;\n  kernel = await createKernel({');
    await route.fulfill({ response: workerResponse, body: wrapped });
  });
  try {
    await page.goto('/');
    await expect.poll(() => intercepted).toBe(1);
    await expect(tileControls(page).status).toContainText(/Booting Linux|Downloading|Compiling|Allocating|Starting/i);
    // This delay is the injected slow-network condition, not a readiness wait.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    releasePart();
    await waitForAlpine(page);
    await expect.poll(() => readTerminal(page), { timeout: 30_000 }).toMatch(/Linux/i);
    const worker = page.workers().find((candidate) => candidate.url().includes('linux-worker.js'));
    expect(worker, 'tile worker must be visible to the runner').toBeTruthy();
    expect(await worker.evaluate(() => globalThis.__createKernelCallsForTest)).toBe(1);
    expect(intercepted).toBe(1);
  } finally {
    releasePart();
  }
});
