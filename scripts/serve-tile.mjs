// pattern: Imperative Shell
// Adapted from the proven webtilR harness; policy replicated from
// https://dasl.ing/tiles.html. The random tile origins and the runtime
// service worker still require the manual Blastile gate before publishing.
import express from 'express';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const policy = [
  "default-src 'self' blob: data:",
  "script-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
  "style-src 'self' blob: data: 'unsafe-inline'",
  "connect-src 'self' blob: data:",
  "frame-src 'self' blob: data:",
  "form-action 'self'",
  "manifest-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "webrtc 'block'",
  'sandbox allow-downloads allow-forms allow-modals allow-same-origin allow-scripts',
].join('; ');

const root = fileURLToPath(new URL('../dist-tile/', import.meta.url));
await access(resolve(root, 'index.html'));
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('invalid PORT: expected an integer from 1 to 65535');
}
const app = express();
app.disable('x-powered-by');
app.use((_request, response, next) => {
  response.set({
    'Content-Security-Policy': policy,
    'Connection-Allowlist': '(response-origin)',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Origin-Agent-Cluster': '?1',
    'Permissions-Policy': 'interest-cohort=(), browsing-topics=()',
    'Cache-Control': 'no-store',
  });
  next();
});
app.use(express.static(root, { etag: false, lastModified: false, fallthrough: true }));
app.use((_request, response) => response.status(404).type('text/plain').send('tile resource not found'));
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`Tile policy harness: http://127.0.0.1:${port}`);
});
server.on('error', (error) => {
  console.error(`failed to start tile policy harness: ${error.message}`);
  process.exitCode = 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
