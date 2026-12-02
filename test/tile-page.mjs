// pattern: Imperative Shell
import { expect } from '@playwright/test';

export function tileControls(page) {
  return {
    status: page.getByRole('status'),
    terminal: page.locator('#terminal'),
    terminalText: page.locator('#terminal .xterm-rows'),
    fallback: page.getByRole('region', { name: /not live/i }),
    unsupported: page.getByRole('region', { name: /can't run linux/i }),
  };
}

export async function waitForAlpine(page) {
  const controls = tileControls(page);
  await expect(controls.status).toContainText(/Alpine ready/i);
  await expect(controls.terminal).toBeVisible();
  return controls;
}

// The reassembled kernel's first part, from the build's own parts.json index.
export async function firstKernelPart(request) {
  const response = await request.get('/unkernel/parts.json');
  expect(response.ok()).toBe(true);
  const index = await response.json();
  const entry = index['/unkernel/unkernel.wasm'];
  expect(entry.parts.length).toBeGreaterThan(0);
  return new URL(entry.parts[0], response.url()).pathname;
}

export async function readTerminal(page) {
  return page.evaluate(() => document.querySelector('#terminal .xterm-rows')?.innerText ?? '');
}

export async function typeInTerminal(page, text) {
  await page.locator('#terminal').click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
