export interface ByteRange {
  start: number;
  end: number;
}

export function parseByteRange(
  rangeHeader: string | null,
  totalSize: number
): ByteRange | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  let start: number;
  let end: number;

  if (rawStart === '') {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd === '' ? totalSize - 1 : Number.parseInt(rawEnd, 10);
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return null;
  }

  return {
    start,
    end: Math.min(end, totalSize - 1),
  };
}

export function capByteRange(
  parsed: ByteRange | null,
  totalSize: number,
  maxChunkBytes: number
): ByteRange {
  const safeTotal = Math.max(1, totalSize);
  const start = parsed ? parsed.start : 0;
  const requestedEnd = parsed ? parsed.end : safeTotal - 1;
  const cappedEnd = Math.min(requestedEnd, start + Math.max(1, maxChunkBytes) - 1, safeTotal - 1);
  return {
    start,
    end: Math.max(start, cappedEnd),
  };
}

export function isValidMusicPath(path: string | null): path is string {
  if (!path || typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed.length > 1024) return false;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  if (trimmed.startsWith('//')) return false;
  return true;
}

/**
 * Progressive in-memory chunk buffer for a single audio track.
 * Allows one upstream fetch to feed multiple concurrent HTTP 206 Range readers
 * with <2ms latency for any already-buffered byte offset and immediate wake-up
 * as soon as the very first audio chunk arrives.
 */
export class ProgressiveTrackBuffer {
  private readonly chunks: Uint8Array[] = [];
  private readonly chunkOffsets: number[] = [];
  private _bufferedBytes = 0;
  private _totalSize = 0;
  private _contentType = 'audio/flac';
  private _etag: string | null = null;
  private _done = false;
  private _failed = false;
  private _headersReady = false;
  private readonly waiters = new Set<() => void>();
  public lastAccessedAt = Date.now();

  get bufferedBytes(): number {
    return this._bufferedBytes;
  }

  get totalSize(): number {
    return this._totalSize;
  }

  get contentType(): string {
    return this._contentType;
  }

  get etag(): string | null {
    return this._etag;
  }

  get done(): boolean {
    return this._done;
  }

  get failed(): boolean {
    return this._failed;
  }

  get headersReady(): boolean {
    return this._headersReady;
  }

  setMetadata(totalSize: number, contentType: string, etag: string | null = null): void {
    this._totalSize = totalSize;
    this._contentType = contentType || 'audio/flac';
    this._etag = etag;
    this._headersReady = true;
    this.notifyWaiters();
  }

  append(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.chunkOffsets.push(this._bufferedBytes);
    this.chunks.push(chunk);
    this._bufferedBytes += chunk.byteLength;
    this.lastAccessedAt = Date.now();
    this.notifyWaiters();
  }

  finish(): void {
    this._done = true;
    if (this._totalSize === 0) {
      this._totalSize = this._bufferedBytes;
    }
    this._headersReady = true;
    this.notifyWaiters();
  }

  fail(): void {
    this._failed = true;
    this._done = true;
    this.notifyWaiters();
  }

  /**
   * Read contiguous bytes in [start, end] (inclusive) from already-buffered chunks.
   */
  readSlice(start: number, endInclusive: number): Uint8Array {
    this.lastAccessedAt = Date.now();
    const clampedEnd = Math.min(endInclusive, this._bufferedBytes - 1);
    if (start < 0 || clampedEnd < start) {
      return new Uint8Array(0);
    }

    const length = clampedEnd - start + 1;
    const out = new Uint8Array(length);

    // Binary search for first chunk containing `start`
    let lo = 0;
    let hi = this.chunkOffsets.length - 1;
    let idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const chunkStart = this.chunkOffsets[mid];
      const chunkEnd = chunkStart + this.chunks[mid].byteLength;
      if (start < chunkStart) {
        hi = mid - 1;
      } else if (start >= chunkEnd) {
        lo = mid + 1;
      } else {
        idx = mid;
        break;
      }
    }

    let writePos = 0;
    let cursor = start;
    while (writePos < length && idx < this.chunks.length) {
      const chunk = this.chunks[idx];
      const chunkStart = this.chunkOffsets[idx];
      const offsetInChunk = cursor - chunkStart;
      const available = chunk.byteLength - offsetInChunk;
      const toCopy = Math.min(available, length - writePos);

      out.set(chunk.subarray(offsetInChunk, offsetInChunk + toCopy), writePos);
      writePos += toCopy;
      cursor += toCopy;
      idx += 1;
    }

    return out;
  }

  waitForMetadata(signal?: AbortSignal): Promise<boolean> {
    if (this._headersReady) return Promise.resolve(!this._failed);
    if (this._done) return Promise.resolve(false);
    return new Promise((resolve) => {
      const onChange = () => {
        if (this._headersReady || this._done) {
          cleanup();
          resolve(this._headersReady && !this._failed);
        }
      };
      const onAbort = () => {
        cleanup();
        resolve(false);
      };
      const cleanup = () => {
        this.waiters.delete(onChange);
        signal?.removeEventListener('abort', onAbort);
      };
      this.waiters.add(onChange);
      if (signal) {
        if (signal.aborted) {
          cleanup();
          resolve(false);
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  waitForBytes(minBytes: number, signal?: AbortSignal): Promise<void> {
    if (this._bufferedBytes >= minBytes || this._done) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const onChange = () => {
        if (this._bufferedBytes >= minBytes || this._done) {
          cleanup();
          resolve();
        }
      };
      const onAbort = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        this.waiters.delete(onChange);
        signal?.removeEventListener('abort', onAbort);
      };
      this.waiters.add(onChange);
      if (signal) {
        if (signal.aborted) {
          cleanup();
          resolve();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private notifyWaiters(): void {
    for (const fn of Array.from(this.waiters)) {
      fn();
    }
  }
}

export class ProgressiveTrackCache {
  private readonly map = new Map<string, ProgressiveTrackBuffer>();

  constructor(private readonly maxBytes: number) {}

  get(key: string): ProgressiveTrackBuffer | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    entry.lastAccessedAt = Date.now();
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key: string, entry: ProgressiveTrackBuffer): void {
    this.map.delete(key);
    this.map.set(key, entry);
    this.prune(key);
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  prune(protectedKey?: string): void {
    let total = 0;
    for (const item of this.map.values()) {
      total += item.bufferedBytes;
    }
    if (total <= this.maxBytes) return;

    for (const [key, item] of Array.from(this.map.entries())) {
      if (total <= this.maxBytes) break;
      if (key === protectedKey) continue;
      if (!item.done) continue;
      total -= item.bufferedBytes;
      this.map.delete(key);
    }
  }

  get totalBufferedBytes(): number {
    let total = 0;
    for (const item of this.map.values()) {
      total += item.bufferedBytes;
    }
    return total;
  }

  get size(): number {
    return this.map.size;
  }
}
