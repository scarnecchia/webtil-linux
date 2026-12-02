import { test, expect } from '@playwright/test';
import { readTerminal, waitForAlpine, typeInTerminal } from './tile-page.mjs';

// Zork I ships inside the guest image: the `zork` wrapper starts dfrotz on
// the pinned story file, and the game's opening room is the proof.
test('zork runs the Zork I story file in the guest', async ({ page }) => {
  await page.goto('/');
  await waitForAlpine(page);
  await typeInTerminal(page, 'zork');
  await expect.poll(() => readTerminal(page), { timeout: 30_000 }).toContain('West of House');
  // Leave the game cleanly so the pty returns to the shell.
  await typeInTerminal(page, 'quit');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toContain('affirmative');
  await typeInTerminal(page, 'y');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/~ \$ /m);
});
