import { test, expect } from '@playwright/test';
import { firstKernelPart, tileControls } from './tile-page.mjs';

test('a missing kernel part shows a clearly non-live fallback with the terminal disabled', async ({ page, context, request }) => {
  const part = await firstKernelPart(request);
  let intercepted = 0;
  await context.route((url) => url.pathname === part, async (route) => {
    intercepted += 1;
    await route.fulfill({ status: 404, contentType: 'text/plain', body: 'required kernel part deliberately missing' });
  });
  await page.goto('/');
  const controls = tileControls(page);
  await expect(controls.fallback).toBeVisible();
  await expect(controls.fallback).toContainText(/not.live|non.live|no live shell/i);
  await expect(controls.status).toContainText(/fail|unavailable|error|timed out/i);
  await expect(controls.terminal).toBeHidden();
  expect(intercepted).toBeGreaterThan(0);
});
