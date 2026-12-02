import { test, expect } from '@playwright/test';
import { tileControls } from './tile-page.mjs';

test('without JSPI the unsupported card shows before any kernel fetch', async ({ page, context, request }) => {
  const kernelRequests = [];
  await page.addInitScript(() => {
    // Remove exactly what checkSupport() probes for JSPI.
    delete WebAssembly.Suspending;
    delete WebAssembly.promising;
  });
  context.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/unkernel/parts/')) kernelRequests.push(request.url());
  });
  await page.goto('/');
  const controls = tileControls(page);
  await expect(controls.unsupported).toBeVisible({ timeout: 20_000 });
  await expect(controls.unsupported).toContainText(/can't run linux|JSPI|promise integration/i);
  await expect(controls.status).toContainText(/support|browser/i);
  await expect(controls.terminal).toBeHidden();
  await expect(controls.fallback).toBeHidden();
  expect(kernelRequests).toEqual([]);
  expect(page.workers().length).toBe(0);
});
