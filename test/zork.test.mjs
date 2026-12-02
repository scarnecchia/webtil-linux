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
  // A unique post-exit command proves the shell took over again; a bare
  // prompt match could hit a stale prompt left above the game output.
  await typeInTerminal(page, 'echo zork-exit-ok');
  await expect.poll(() => readTerminal(page), { timeout: 20_000 }).toMatch(/^zork-exit-ok$/m);
});
