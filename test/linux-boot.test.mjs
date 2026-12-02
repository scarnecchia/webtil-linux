import { test, expect } from '@playwright/test';

async function terminalText(page) {
  return page.evaluate(() => document.querySelector('#terminal .xterm-rows')?.innerText ?? '');
}

test('Linux boots under the tile policy and the welcome script renders', async ({ page }) => {
  const violations = [];
  const pageErrors = [];
  const consoleLines = [];
  await page.addInitScript(() => {
    globalThis.tilePolicyViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      globalThis.tilePolicyViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText(/Alpine ready/i, { timeout: 170_000 });
  await expect(page.locator('#terminal')).toBeVisible();
  // The scripted welcome types `uname -a` through the real pty; wait for its
  // output to land in the terminal rather than for the shell prompt alone.
  await expect.poll(async () => terminalText(page), { timeout: 30_000 }).toMatch(/Linux/i);
  const output = await terminalText(page);
  // uname -a from the scripted welcome: a Linux kernel identity line.
  expect(output).toMatch(/Linux .*Linux/i);
  // cat /etc/alpine-release: a semantic-version line from the guest.
  expect(output).toMatch(/\b\d+\.\d+\.\d+\b/);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(false);
  expect(await page.evaluate(() => globalThis.tilePolicyViolations)).toEqual([]);
  expect(violations).toEqual([]);
  expect(consoleLines.filter((line) => line.includes('Refused to'))).toEqual([]);
});
