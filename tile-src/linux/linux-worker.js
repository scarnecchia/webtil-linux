// pattern: Imperative Shell
// The tile's own module worker: reassembles and verifies the split kernel,
// fetches the Alpine image once, boots the unkernel kernel on THIS worker's
// thread (createKernel's default; no `worker` option), and bridges a pty to
// the main thread over postMessage.
//
// Forcing constraints (do not simplify away):
// - Tile-file workers are allowed by the tile spec, but blob-backed workers
//   are not; the SDK's experimental `worker: true` mode constructs its worker
//   by an unspecified mechanism, so it is never used here.
// - The kernel is passed to createKernel() as BYTES. The SDK's bundled
//   default resolves `new URL("./unkernel.wasm", import.meta.url)` next to
//   web.mjs — a single 12.1 MiB fetch, which would exceed the tile's 4.5 MiB
//   per-resource cap. CreateKernelOptions.kernel accepts bytes (verified
//   against the pinned dist/_chunks/index.d.mts).
// - The distro image is fetched whole (one same-origin GET) and served from
//   memory through distro-device.js, because an http(s)-URL distro is read
//   lazily with HTTP Range requests that the tile host does not guarantee.
// - No `net` option is passed and every fetch here targets a same-origin
//   tile path; test/no-egress.test.mjs asserts that across boot and
//   interaction.
import { MemoryBlockDevice } from './distro-device.js';

const KERNEL_INDEX = '/unkernel/parts.json';
const DISTRO_INDEX = '/distros/index.json';
const DISTRO_URL = '/distros/alpine.erofs';

let booted = false;
let kernel = null;
let pty = null;
let sessionEnded = false;

function post(message, transfer) {
  postMessage(message, transfer ?? []);
}

// Reassemble the split kernel and verify the SHA-256 recorded in parts.json
// before anything is compiled. Any mismatch aborts the boot.
async function fetchKernelBytes() {
  const indexResponse = await fetch(KERNEL_INDEX);
  if (!indexResponse.ok) throw new Error(`${KERNEL_INDEX} returned ${indexResponse.status}`);
  const index = await indexResponse.json();
  const entry = index['/unkernel/unkernel.wasm'];
  if (!entry || !Array.isArray(entry.parts) || !entry.parts.length) {
    throw new Error('kernel part index is missing the kernel entry');
  }
  const chunks = [];
  for (const path of entry.parts) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`kernel part ${path} returned ${response.status}`);
    chunks.push(new Uint8Array(await response.arrayBuffer()));
  }
  const bytes = new Uint8Array(entry.size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (bytes.length !== entry.size) throw new Error('reassembled kernel size mismatch');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== entry.sha256) throw new Error('reassembled kernel SHA-256 mismatch');
  return bytes;
}

async function fetchDistroBytes() {
  const indexResponse = await fetch(DISTRO_INDEX);
  if (!indexResponse.ok) throw new Error(`${DISTRO_INDEX} returned ${indexResponse.status}`);
  const index = await indexResponse.json();
  const response = await fetch(DISTRO_URL);
  if (!response.ok) throw new Error(`${DISTRO_URL} returned ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== index.size) {
    throw new Error(`distro image size mismatch: ${bytes.length}`);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== index.sha256) throw new Error('distro image SHA-256 mismatch');
  return bytes;
}

function progressLabel(progress) {
  switch (progress.stage) {
    case 'download': return `Downloading Linux… ${Math.round((progress.loaded ?? 0) / 1024)} KiB`;
    case 'compile': return 'Compiling the Linux kernel…';
    case 'compiled': return 'Kernel compiled.';
    case 'memory': return 'Allocating guest memory…';
    case 'instantiate': return 'Starting the kernel…';
    case 'start': return 'Booting Alpine…';
    default: return 'Booting Linux…';
  }
}

// The scripted welcome doubles as the proof that the guest is real: its
// output reaches the terminal through the pty, not through any host shortcut.
const WELCOME_COMMANDS = [
  'uname -a',
  'cat /etc/alpine-release',
  'echo "No network in this guest, so apk installs fail. Guest state resets on reload."',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runPty() {
  const reader = pty.output.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      post({ type: 'output', bytes: value }, [value.buffer]);
    }
  } finally {
    // The pty ends with the session (exit, signal, close, or kernel exit).
    sessionEnded = true;
    let end;
    try { end = await pty.ended; } catch (error) { end = { type: 'error', message: error?.message ?? String(error) }; }
    post({ type: 'exited', end });
  }
}

async function boot(options) {
  if (booted) return;
  booted = true;
  try {
    post({ type: 'progress', label: 'Checking browser support…' });
    const { createKernel, checkSupport } = await import('/unkernel/web.mjs');
    const report = await checkSupport();
    if (!report.ok) {
      post({ type: 'unsupported', problems: report.problems });
      return;
    }
    post({ type: 'progress', label: 'Downloading Linux… ~19 MB first load' });
    const kernelBytes = await fetchKernelBytes();
    const distroBytes = await fetchDistroBytes();
    const distro = new MemoryBlockDevice(distroBytes);
    kernel = await createKernel({
      kernel: kernelBytes,
      distro,
      memoryMiB: options.memoryMiB,
      memoryFallbackMiB: options.memoryFallbackMiB,
      consoleSize: { cols: options.cols, rows: options.rows },
      onProgress: (progress) => post({ type: 'progress', stage: progress.stage, label: progressLabel(progress) }),
    });
    pty = await kernel.spawn('/bin/sh', ['-i'], { cols: options.cols, rows: options.rows });
    const runPtyDone = runPty();
    // The welcome is typed through the real pty before 'ready': the welcome
    // commands are submitted before the main thread enables input, so user
    // keystrokes cannot interleave with them.
    for (const command of WELCOME_COMMANDS) {
      await sleep(500);
      if (!pty || sessionEnded) return;
      await pty.write(command + '\n');
    }
    await sleep(400);
    if (sessionEnded) return;
    post({ type: 'ready' });
    await runPtyDone;
  } catch (error) {
    post({ type: 'boot-failed', message: error?.message ?? String(error) });
  }
}

onmessage = (event) => {
  const data = event.data;
  if (data?.type === 'boot') {
    boot(data).catch((error) => post({ type: 'boot-failed', message: error?.message ?? String(error) }));
    return;
  }
  if (data?.type === 'input' && pty) {
    pty.write(typeof data.text === 'string' ? data.text : new Uint8Array(data.bytes));
    return;
  }
  if (data?.type === 'resize' && pty) {
    pty.resize(data.cols, data.rows);
  }
};
