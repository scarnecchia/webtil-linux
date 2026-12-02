// pattern: Imperative Shell
// Main-thread controller: support gate, worker lifecycle, xterm.js rendering.
//
// Forcing constraints:
// - checkSupport() runs HERE, before any worker or kernel fetch: JSPI needs
//   Chrome 137+ / Firefox 153+ / Safari 27+, and unsupported browsers get an
//   explicit card, not a degraded boot.
// - The kernel runs in our module worker at /linux/linux-worker.js; the
//   main thread only renders the pty byte stream with xterm.js.
// - Boot failure (missing kernel part, BootError) shows the non-live
//   fallback card with the terminal disabled, never a fake shell.
import { Terminal } from '/vendor/xterm/xterm.mjs';
import { FitAddon } from '/vendor/xterm/addon-fit.mjs';

const tile = document.querySelector('#tile');
const status = document.querySelector('#status');
const terminalHost = document.querySelector('#terminal');
const termPanel = document.querySelector('#term-panel');
const fallback = document.querySelector('#fallback');
const unsupported = document.querySelector('#unsupported');
const unsupportedReasons = document.querySelector('#unsupported-reasons');

const BOOT_TIMEOUT_MS = 180_000;
const MEMORY_MIB = 256;
const MEMORY_FALLBACK_MIB = [192, 128, 96];

const terminal = new Terminal({
  fontFamily: 'ui-monospace, "SFMono-Regular", Consolas, monospace',
  fontSize: 13,
  cursorBlink: true,
  scrollback: 2000,
  theme: {
    background: '#0c0e12',
    foreground: '#d6d9e0',
    cursor: '#d6d9e0',
    selectionBackground: '#3a4152',
  },
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalHost);
terminal.options.disableStdin = true;
// Fit before boot so the guest console starts at the real tile box size,
// not xterm's 80x24 construction defaults.
fitTerminal();

let worker = null;
let ready = false;
let failed = false;
let sessionEnded = false;
let bootTimer;

function setStatus(text, isError = false) {
  status.textContent = text;
  status.dataset.error = String(isError);
}

function fitTerminal() {
  try { fit.fit(); } catch { /* zero-size layout between tile resizes */ }
}

function terminalSize() {
  return { cols: terminal.cols, rows: terminal.rows };
}

function showUnsupported(problems) {
  if (failed) return;
  failed = true;
  clearTimeout(bootTimer);
  tile.dataset.state = 'unsupported';
  tile.setAttribute('aria-busy', 'false');
  unsupported.hidden = false;
  termPanel.hidden = true;
  unsupportedReasons.replaceChildren(
    ...problems.map((problem) => {
      const item = document.createElement('li');
      item.textContent = problem;
      return item;
    }),
  );
  setStatus('This browser lacks the required WebAssembly support.', true);
}

function showFallback(reason) {
  if (failed) return;
  failed = true;
  ready = false;
  clearTimeout(bootTimer);
  tile.dataset.state = 'failed';
  tile.setAttribute('aria-busy', 'false');
  fallback.hidden = false;
  termPanel.hidden = true;
  terminal.options.disableStdin = true;
  setStatus(`Linux failed to start (${reason}). Showing a static explanation, not a live shell.`, true);
}

function stopWorker() {
  if (worker) worker.terminate();
  worker = null;
}

function handleWorkerMessage(event) {
  const message = event.data;
  switch (message.type) {
    case 'progress':
      setStatus(message.label ?? 'Booting Linux…');
      break;
    case 'ready': {
      // A ready that trails an already-ended session is stale; never
      // re-enable input or advertise a live shell after exit.
      if (sessionEnded || failed) break;
      ready = true;
      clearTimeout(bootTimer);
      tile.dataset.state = 'ready';
      tile.setAttribute('aria-busy', 'false');
      termPanel.hidden = false;
      terminal.options.disableStdin = false;
      // Apply any geometry that changed while booting and push the resulting
      // size to the guest — the boot message carries the pre-boot dimensions,
      // and changing xterm's size does not re-trigger the host ResizeObserver.
      fitTerminal();
      worker?.postMessage({ type: 'resize', ...terminalSize() });
      setStatus('Alpine ready — interactive shell below. Click the terminal and type.');
      terminal.focus();
      break;
    }
    case 'output':
      terminal.write(message.bytes);
      break;
    case 'exited': {
      sessionEnded = true;
      ready = false;
      terminal.options.disableStdin = true;
      tile.dataset.state = 'ended';
      const end = message.end ?? {};
      const detail = end.type === 'exit' ? `exit code ${end.code}`
        : end.type === 'signal' ? `signal ${end.signal}`
        : end.type ?? 'ended';
      setStatus(`Guest session ended (${detail}). Reload the tile for a fresh Alpine.`, true);
      break;
    }
    case 'boot-failed':
      stopWorker();
      showFallback(message.message ?? 'boot failed');
      break;
    case 'unsupported':
      stopWorker();
      showUnsupported(message.problems ?? ['JavaScript promise integration (JSPI) is unavailable.']);
      break;
    default:
      break;
  }
}

terminalHost.addEventListener('click', () => {
  if (ready) terminal.focus();
});

// Keystrokes flow terminal → worker → guest pty; the pty accepts UTF-8 strings.
terminal.onData((text) => {
  if (ready && worker) worker.postMessage({ type: 'input', text });
});

new ResizeObserver(() => {
  if (!ready) return;
  fitTerminal();
  worker?.postMessage({ type: 'resize', ...terminalSize() });
}).observe(terminalHost);

async function boot() {
  bootTimer = setTimeout(() => {
    showFallback(`boot timed out after ${Math.round(BOOT_TIMEOUT_MS / 1000)} seconds; reload to retry`);
    stopWorker();
  }, BOOT_TIMEOUT_MS);
  try {
    // Gate on the vendored SDK's own report before any fetch or worker starts.
    const { checkSupport } = await import('/unkernel/web.mjs');
    const report = await checkSupport();
    if (!report.ok) {
      showUnsupported(report.problems);
      return;
    }
    const size = terminalSize();
    worker = new Worker('/linux/linux-worker.js', { type: 'module' });
    worker.onmessage = handleWorkerMessage;
    worker.postMessage({
      type: 'boot',
      memoryMiB: MEMORY_MIB,
      memoryFallbackMiB: MEMORY_FALLBACK_MIB,
      cols: size.cols,
      rows: size.rows,
    });
  } catch (error) {
    showFallback(error instanceof Error ? error.message : String(error));
  }
}

void boot();
