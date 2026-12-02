import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { MemoryBlockDevice } from '../tile-src/linux/distro-device.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('constructs only from a non-empty, 512-multiple Uint8Array', () => {
  assert.throws(() => new MemoryBlockDevice(new Uint8Array(0)), /non-empty/);
  assert.throws(() => new MemoryBlockDevice('x'), /non-empty/);
  assert.throws(() => new MemoryBlockDevice(new Uint8Array(511)), /multiple of 512/);
  const device = new MemoryBlockDevice(new Uint8Array(1024));
  assert.equal(device.size, 1024);
  assert.equal(device.blockSize, 512);
  assert.equal(device.readOnly, true);
});

test('read copies exact slices at offsets', () => {
  const bytes = Uint8Array.from({ length: 1024 }, (_, i) => i % 251);
  const device = new MemoryBlockDevice(bytes);
  const view = new Uint8Array(16);
  device.read(500, [view]);
  assert.deepEqual([...view], [...bytes.subarray(500, 516)]);
});

test('read fans out multi-view requests contiguously', () => {
  const bytes = Uint8Array.from({ length: 1536 }, (_, i) => i % 256);
  const device = new MemoryBlockDevice(bytes);
  const head = new Uint8Array(1024);
  const tail = new Uint8Array(512);
  device.read(0, [head, tail]);
  assert.deepEqual([...head], [...bytes.subarray(0, 1024)]);
  assert.deepEqual([...tail], [...bytes.subarray(1024, 1536)]);
});

test('the first 64 KiB head read pattern works on a large device', async () => {
  const bytes = await readFile(join(ROOT, '.cache/guest-image/alpine.erofs'));
  const device = new MemoryBlockDevice(bytes);
  const head = new Uint8Array(65536);
  device.read(0, [head]);
  assert.deepEqual([...head.subarray(0, 512)], [...bytes.subarray(0, 512)]);
  assert.equal(device.bytesRead, 65536);
});

test('out-of-bounds reads are rejected, boundary reads are not', () => {
  const device = new MemoryBlockDevice(new Uint8Array(1024));
  const view = new Uint8Array(512);
  device.read(512, [view]);
  assert.throws(() => device.read(513, [view]), /exceeds device size/);
  assert.throws(() => device.read(1024, [view]), /exceeds device size/);
  assert.throws(() => device.read(-1, [view]), /invalid read offset/);
  assert.throws(() => device.read(1.5, [view]), /invalid read offset/);
});

test('writes are refused and reads complete synchronously', () => {
  const device = new MemoryBlockDevice(new Uint8Array(512));
  assert.throws(() => device.write(0, [new Uint8Array(4)]), /read-only/);
  const view = new Uint8Array(8);
  assert.equal(device.read(0, [view]), undefined);
});

test('the real pinned distro image stays a valid device', async () => {
  const bytes = await readFile(join(ROOT, '.cache/guest-image/alpine.erofs'));
  assert.equal(bytes.length, 4206592);
  assert.equal(bytes.length % 512, 0);
  const device = new MemoryBlockDevice(bytes);
  assert.equal(device.size, bytes.length);
  const last = new Uint8Array(512);
  device.read(bytes.length - 512, [last]);
  assert.deepEqual([...last], [...bytes.subarray(bytes.length - 512)]);
});
