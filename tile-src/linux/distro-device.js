// pattern: Functional Core
// In-memory read-only BlockDevice carrying the Alpine distro image.
//
// Contracts pinned from the vendored unkernel sources (dist/_chunks/index.d.mts):
// - `DistroSource = string | URL | DiskSpec | BlockDevice`; a BlockDevice
//   distro is used "inline only" and wrapped read-only; the guest never
//   writes it.
// - `read(off, views)` fills each view (a subarray of the kernel's memory)
//   from consecutive image bytes starting at byte offset `off`; a method may
//   complete synchronously and must not touch the views after a returned
//   promise settles (this device is fully synchronous).
//
// Serving the image from memory is what keeps the tile host's HTTP Range
// support out of the boot path entirely: the http(s)-URL distro variant is
// read lazily with Range requests, which a tile host does not guarantee.
export class MemoryBlockDevice {
  constructor(bytes, { name = 'alpine.erofs (in memory)' } = {}) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new TypeError('bytes must be a non-empty Uint8Array');
    }
    if (bytes.length % 512 !== 0) {
      throw new RangeError(`device size must be a multiple of 512, got ${bytes.length}`);
    }
    this.bytes = bytes;
    this.size = bytes.length;
    this.name = name;
    this.readOnly = true;
    this.blockSize = 512;
    this.reads = 0;
    this.bytesRead = 0;
  }

  read(off, views) {
    if (!Number.isSafeInteger(off) || off < 0) {
      throw new RangeError(`invalid read offset: ${off}`);
    }
    let cursor = off;
    for (const view of views) {
      const end = cursor + view.length;
      if (end > this.size) {
        throw new RangeError(`read [${off}, ${end}) exceeds device size ${this.size}`);
      }
      view.set(this.bytes.subarray(cursor, end));
      cursor = end;
    }
    this.reads += 1;
    this.bytesRead += cursor - off;
  }

  write() {
    throw new TypeError('the distro device is read-only');
  }
}
