import { test, expect } from '@playwright/test';
import { readTerminal, waitForAlpine, typeInTerminal } from './tile-page.mjs';

test('boot, welcome, and interaction make only same-origin requests including worker fetches', async ({ page, context, baseURL }) => {
  const requests = [];
  const sockets = [];
  context.on('request', (request) => requests.push({ url: request.url(), worker: Boolean(request.serviceWorker()) }));
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await page.goto('/');
  await waitForAlpine(page);
  await expect.poll(() => readTerminal(page), { timeout: 30_000 }).toMatch(/Linux/i);
  // Execution evidence observed while the request log is still open: the
  // output (42) appears nowhere in the typed input.
  await typeInTerminal(page, 'expr 21 \\* 2');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/^42$/m);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.some(({ url }) => new URL(url).pathname.includes('/unkernel/parts/')),
    'context must observe worker kernel-part downloads').toBe(true);
  // With the distro served from memory, the boot's image delivery is exactly one same-origin GET.
  const distroRequests = requests.filter(({ url }) => new URL(url).pathname === '/distros/alpine.erofs');
  expect(distroRequests.length).toBe(1);
  const origin = new URL(baseURL).origin;
  expect(requests.filter(({ url }) => new URL(url).origin !== origin)).toEqual([]);
  expect(sockets).toEqual([]);
});
