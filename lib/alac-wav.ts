const M4A_OR_ALAC_EXT = /\.(m4a|alac)$/i;

export function isM4aOrAlacPath(pathOrFileName: string): boolean {
  return M4A_OR_ALAC_EXT.test(pathOrFileName.trim());
}

export interface ContentRangeInfo {
  start: number;
  end: number;
  total: number;
}

/**
 * Parses an HTTP `Content-Range` header (e.g. `bytes 0-65535/43517369`).
 */
export function parseContentRangeHeader(header: string | null): ContentRangeInfo | null {
  if (!header) return null;
  const match = header.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(total) ||
    start < 0 ||
    end < start ||
    total <= end
  ) {
    return null;
  }
  return { start, end, total };
}

/**
 * Determines whether a response supports HTTP byte-range partial fetching.
 */
export function supportsByteRangeRequests(
  status: number,
  acceptRanges: string | null,
  contentRange: string | null
): boolean {
  if (status === 206 && parseContentRangeHeader(contentRange) !== null) {
    return true;
  }
  return Boolean(acceptRanges && /\bbytes\b/i.test(acceptRanges));
}

export interface Mp4BoxInfo {
  type: string;
  offset: number;
  size: number;
  end: number;
}

/**
 * Walks top-level ISO BMFF / MP4 boxes visible inside the initial file prefix.
 */
export function parseTopLevelMp4Boxes(bytes: Uint8Array, totalFileSize: number): Mp4BoxInfo[] {
  const boxes: Mp4BoxInfo[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;

  while (pos + 8 <= bytes.byteLength) {
    let size = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7]
    );

    if (size === 1) {
      if (pos + 16 > bytes.byteLength) break;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 0x1_0000_0000 + lo;
    } else if (size === 0) {
      size = Math.max(0, totalFileSize - pos);
    }

    if (size < 8) break;
    const end = Math.min(totalFileSize, pos + size);
    boxes.push({ type, offset: pos, size, end });

    if (end <= pos || end >= totalFileSize) break;
    pos = end;
  }

  return boxes;
}

export interface ByteRangeSlice {
  start: number;
  end: number; // inclusive HTTP Range end
}

/**
 * Splits `[start, endExclusive)` into bounded inclusive HTTP byte ranges.
 */
export function planByteRangeSlices(
  start: number,
  endExclusive: number,
  chunkSize: number
): ByteRangeSlice[] {
  const slices: ByteRangeSlice[] = [];
  if (endExclusive <= start || chunkSize <= 0) return slices;
  let cursor = start;
  while (cursor < endExclusive) {
    const end = Math.min(endExclusive - 1, cursor + chunkSize - 1);
    slices.push({ start: cursor, end });
    cursor = end + 1;
  }
  return slices;
}

function findChildBox(
  bytes: Uint8Array,
  start: number,
  end: number,
  targetType: string
): { dataStart: number; end: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7]
    );
    let headerLen = 8;
    if (size === 1 && pos + 16 <= end) {
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 0x1_0000_0000 + lo;
      headerLen = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerLen || pos + size > end) break;
    if (type === targetType) {
      return { dataStart: pos + headerLen, end: pos + size };
    }
    pos += size;
  }
  return null;
}

export interface MoovTrimResult {
  trimmedMoov: Uint8Array | null;
  isComplete: boolean;
  hasAlacCodec: boolean;
}

const ESSENTIAL_MOOV_CHILDREN = new Set(['mvhd', 'trak', 'mvex', 'iods']);
const SKIPPABLE_MOOV_CHILDREN = new Set(['udta', 'meta', 'free', 'skip', 'uuid']);

function boxContainsAlacStsd(bytes: Uint8Array, start: number, end: number): boolean {
  const mdia = findChildBox(bytes, start, end, 'mdia');
  const minf = mdia ? findChildBox(bytes, mdia.dataStart, mdia.end, 'minf') : null;
  const stbl = minf ? findChildBox(bytes, minf.dataStart, minf.end, 'stbl') : null;
  const stsd = stbl ? findChildBox(bytes, stbl.dataStart, stbl.end, 'stsd') : null;
  if (!stsd) return false;
  const slice = String.fromCharCode(
    ...bytes.subarray(stsd.dataStart, Math.min(stsd.end, stsd.dataStart + 64))
  );
  return slice.includes('alac');
}

/**
 * Inspects a prefix of an MP4 `moov` box (typically the first 128 KiB) and strips
 * trailing non-audio bloat (such as 3 MB embedded cover art inside `udta`/`meta`)
 * whenever it can prove mathematically that all `mvhd`/`trak` boxes are complete
 * and the skipped box extends cleanly to `expectedMoovSize`.
 */
export function extractEssentialMoovBox(
  moovPrefix: Uint8Array,
  expectedMoovSize: number
): MoovTrimResult {
  if (moovPrefix.byteLength < 16 || expectedMoovSize < 16) {
    return { trimmedMoov: null, isComplete: false, hasAlacCodec: false };
  }

  const topType = String.fromCharCode(
    moovPrefix[4],
    moovPrefix[5],
    moovPrefix[6],
    moovPrefix[7]
  );
  if (topType !== 'moov') {
    return { trimmedMoov: null, isComplete: false, hasAlacCodec: false };
  }

  const view = new DataView(moovPrefix.buffer, moovPrefix.byteOffset, moovPrefix.byteLength);
  const topSize32 = view.getUint32(0, false);
  const moovHeaderSize = topSize32 === 1 ? 16 : 8;
  const effectiveMoovSize =
    topSize32 > 1 ? Math.min(expectedMoovSize, topSize32) : expectedMoovSize;

  let pos = moovHeaderSize;
  let hasMvhd = false;
  let hasTrak = false;
  let hasAlacCodec = false;
  let reachedEndSafely = false;
  const keptChildren: Uint8Array[] = [];

  while (pos + 8 <= moovPrefix.byteLength && pos < effectiveMoovSize) {
    let childSize = view.getUint32(pos, false);
    const childType = String.fromCharCode(
      moovPrefix[pos + 4],
      moovPrefix[pos + 5],
      moovPrefix[pos + 6],
      moovPrefix[pos + 7]
    );
    let headerLen = 8;
    if (childSize === 1) {
      if (pos + 16 > moovPrefix.byteLength) break;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      childSize = hi * 0x1_0000_0000 + lo;
      headerLen = 16;
    } else if (childSize === 0) {
      childSize = effectiveMoovSize - pos;
    }

    if (childSize < headerLen || pos + childSize > effectiveMoovSize) {
      break;
    }

    const childEnd = pos + childSize;

    if (SKIPPABLE_MOOV_CHILDREN.has(childType)) {
      if (childEnd === effectiveMoovSize) {
        reachedEndSafely = true;
        break;
      }
      if (childEnd > moovPrefix.byteLength) {
        // Another unknown box follows this skipped box past our prefix -> must fetch full moov
        break;
      }
      pos = childEnd;
      continue;
    }

    if (childEnd > moovPrefix.byteLength) {
      // Essential box is truncated past our prefix -> must fetch full moov
      break;
    }

    if (ESSENTIAL_MOOV_CHILDREN.has(childType)) {
      keptChildren.push(moovPrefix.subarray(pos, childEnd));
      if (childType === 'mvhd') hasMvhd = true;
      if (childType === 'trak') {
        hasTrak = true;
        if (boxContainsAlacStsd(moovPrefix, pos + headerLen, childEnd)) {
          hasAlacCodec = true;
        }
      }
    }

    pos = childEnd;
    if (pos === effectiveMoovSize) {
      reachedEndSafely = true;
      break;
    }
  }

  if (!reachedEndSafely || !hasMvhd || !hasTrak || keptChildren.length === 0) {
    return { trimmedMoov: null, isComplete: false, hasAlacCodec };
  }

  const trimmedSize = 8 + keptChildren.reduce((sum, child) => sum + child.byteLength, 0);
  const trimmedMoov = new Uint8Array(trimmedSize);
  const outView = new DataView(trimmedMoov.buffer);
  outView.setUint32(0, trimmedSize, false);
  trimmedMoov[4] = 0x6d; // 'm'
  trimmedMoov[5] = 0x6f; // 'o'
  trimmedMoov[6] = 0x6f; // 'o'
  trimmedMoov[7] = 0x76; // 'v'

  let offset = 8;
  for (const child of keptChildren) {
    trimmedMoov.set(child, offset);
    offset += child.byteLength;
  }

  return { trimmedMoov, isComplete: true, hasAlacCodec };
}

/**
 * Builds a valid ISO BMFF `free` box header for padding stripped head-`moov` artwork gaps
 * so subsequent `mdat` byte offsets (`stco`/`co64`) remain bit-exact.
 */
export function buildMp4FreeBoxHeader(gapSize: number): Uint8Array | null {
  if (gapSize < 8) return null;
  if (gapSize <= 0xffffffff) {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setUint32(0, gapSize, false);
    out[4] = 0x66; // 'f'
    out[5] = 0x72; // 'r'
    out[6] = 0x65; // 'e'
    out[7] = 0x65; // 'e'
    return out;
  }
  if (gapSize < 16) return null;
  const out = new Uint8Array(16);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 1, false);
  out[4] = 0x66;
  out[5] = 0x72;
  out[6] = 0x65;
  out[7] = 0x65;
  dv.setUint32(8, Math.floor(gapSize / 0x1_0000_0000), false);
  dv.setUint32(12, gapSize >>> 0, false);
  return out;
}

/**
 * Computes the highest contiguous byte offset starting from `initialEnd` covered by
 * `completedRanges` (which may arrive out of order from parallel Range requests).
 */
export function computeContiguousEnd(
  initialEnd: number,
  completedRanges: ReadonlyArray<{ start: number; endExclusive: number }>
): number {
  if (completedRanges.length === 0) return initialEnd;
  const sorted = [...completedRanges].sort((a, b) => a.start - b.start);
  let frontier = initialEnd;
  for (const range of sorted) {
    if (range.start <= frontier) {
      if (range.endExclusive > frontier) {
        frontier = range.endExclusive;
      }
    } else {
      break;
    }
  }
  return frontier;
}

export interface MoovChunkTable {
  chunkOffsets: number[];
  stscEntries: Array<{ firstChunk: number; packetsPerChunk: number }>;
  sttsEntries: Array<{ packetCount: number; sampleDelta: number }>;
}

/**
 * Parses `moov -> trak -> mdia -> minf -> stbl -> stts/stsc/stco|co64` once so
 * incremental Range downloads can compute safe sample frontiers in microseconds.
 */
export function parseMoovChunkTable(moovBytes: Uint8Array): MoovChunkTable | null {
  if (moovBytes.byteLength < 16) return null;

  const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
  const moovHeaderSize = view.getUint32(0, false) === 1 ? 16 : 8;
  const moovEnd = moovBytes.byteLength;

  // Locate the audio trak containing stbl -> stsd -> alac (or fallback to first stbl)
  let stblRange: { dataStart: number; end: number } | null = null;
  let pos = moovHeaderSize;
  while (pos + 8 <= moovEnd) {
    const boxSize = view.getUint32(pos, false);
    const boxType = String.fromCharCode(
      moovBytes[pos + 4],
      moovBytes[pos + 5],
      moovBytes[pos + 6],
      moovBytes[pos + 7]
    );
    if (boxSize < 8 || pos + boxSize > moovEnd) break;
    if (boxType === 'trak') {
      const mdia = findChildBox(moovBytes, pos + 8, pos + boxSize, 'mdia');
      const minf = mdia ? findChildBox(moovBytes, mdia.dataStart, mdia.end, 'minf') : null;
      const stbl = minf ? findChildBox(moovBytes, minf.dataStart, minf.end, 'stbl') : null;
      if (stbl) {
        const stsd = findChildBox(moovBytes, stbl.dataStart, stbl.end, 'stsd');
        if (stsd) {
          const stsdSlice = String.fromCharCode(
            ...moovBytes.subarray(stsd.dataStart, Math.min(stsd.end, stsd.dataStart + 64))
          );
          if (stsdSlice.includes('alac')) {
            stblRange = stbl;
            break;
          }
        }
        if (!stblRange) stblRange = stbl;
      }
    }
    pos += boxSize;
  }

  if (!stblRange) return null;

  const stco = findChildBox(moovBytes, stblRange.dataStart, stblRange.end, 'stco');
  const co64 = !stco ? findChildBox(moovBytes, stblRange.dataStart, stblRange.end, 'co64') : null;
  const stsc = findChildBox(moovBytes, stblRange.dataStart, stblRange.end, 'stsc');
  const stts = findChildBox(moovBytes, stblRange.dataStart, stblRange.end, 'stts');

  if ((!stco && !co64) || !stsc || !stts) return null;

  const chunkOffsets: number[] = [];
  if (stco && stco.dataStart + 8 <= stco.end) {
    const count = view.getUint32(stco.dataStart + 4, false);
    for (let i = 0; i < count; i += 1) {
      const off = stco.dataStart + 8 + i * 4;
      if (off + 4 > stco.end) break;
      chunkOffsets.push(view.getUint32(off, false));
    }
  } else if (co64 && co64.dataStart + 8 <= co64.end) {
    const count = view.getUint32(co64.dataStart + 4, false);
    for (let i = 0; i < count; i += 1) {
      const off = co64.dataStart + 8 + i * 8;
      if (off + 8 > co64.end) break;
      const hi = view.getUint32(off, false);
      const lo = view.getUint32(off + 4, false);
      chunkOffsets.push(hi * 0x1_0000_0000 + lo);
    }
  }

  if (chunkOffsets.length < 2) return null;

  const stscEntries: Array<{ firstChunk: number; packetsPerChunk: number }> = [];
  if (stsc.dataStart + 8 <= stsc.end) {
    const count = view.getUint32(stsc.dataStart + 4, false);
    for (let i = 0; i < count; i += 1) {
      const off = stsc.dataStart + 8 + i * 12;
      if (off + 12 > stsc.end) break;
      stscEntries.push({
        firstChunk: view.getUint32(off, false),
        packetsPerChunk: view.getUint32(off + 4, false),
      });
    }
  }
  if (stscEntries.length === 0) return null;

  const sttsEntries: Array<{ packetCount: number; sampleDelta: number }> = [];
  if (stts.dataStart + 8 <= stts.end) {
    const count = view.getUint32(stts.dataStart + 4, false);
    for (let i = 0; i < count; i += 1) {
      const off = stts.dataStart + 8 + i * 8;
      if (off + 8 > stts.end) break;
      sttsEntries.push({
        packetCount: view.getUint32(off, false),
        sampleDelta: view.getUint32(off + 4, false),
      });
    }
  }
  if (sttsEntries.length === 0) return null;

  return { chunkOffsets, stscEntries, sttsEntries };
}

/**
 * Computes the exact number of audio samples whose encoded ALAC packets live strictly
 * inside `[0, readyMdatEnd)` using a pre-parsed `MoovChunkTable`.
 */
export function getSafeSamplesForMdatEnd(
  table: MoovChunkTable | null,
  readyMdatEnd: number
): number {
  if (!table || readyMdatEnd <= 0) return 0;
  const { chunkOffsets, stscEntries, sttsEntries } = table;

  // Binary search for highest chunk index whose next chunk starts <= readyMdatEnd
  let lo = 0;
  let hi = chunkOffsets.length - 2;
  let completeChunks = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (chunkOffsets[mid + 1] <= readyMdatEnd) {
      completeChunks = mid + 1;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (completeChunks <= 0) return 0;

  let safePackets = 0;
  for (let e = 0; e < stscEntries.length; e += 1) {
    const startChunk1 = stscEntries[e].firstChunk;
    if (startChunk1 > completeChunks) break;
    const nextStartChunk1 =
      e + 1 < stscEntries.length ? stscEntries[e + 1].firstChunk : completeChunks + 1;
    const endChunk1 = Math.min(completeChunks, nextStartChunk1 - 1);
    const numChunks = Math.max(0, endChunk1 - startChunk1 + 1);
    safePackets += numChunks * stscEntries[e].packetsPerChunk;
  }
  if (safePackets <= 0) return 0;

  let remainingPackets = safePackets;
  let safeSamples = 0;
  for (const entry of sttsEntries) {
    if (remainingPackets <= 0) break;
    const take = Math.min(remainingPackets, entry.packetCount);
    safeSamples += take * entry.sampleDelta;
    remainingPackets -= take;
  }

  return safeSamples;
}

/**
 * Inspects an MP4 `moov` box (`trak -> mdia -> minf -> stbl -> stts/stsc/stco|co64`)
 * to compute the exact number of audio samples whose encoded ALAC packets live strictly
 * inside `[0, readyMdatEnd)` so partial decoding never reads undownloaded bytes.
 */
export function computeSafePartialSamples(
  moovBytes: Uint8Array,
  readyMdatEnd: number
): number {
  return getSafeSamplesForMdatEnd(parseMoovChunkTable(moovBytes), readyMdatEnd);
}

export interface WavHeaderParams {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcmByteLength: number;
}

/**
 * Builds a canonical 44-byte RIFF/WAVE PCM header (format tag 1 = linear PCM)
 * compatible with 16-bit and 24-bit little-endian interleaved PCM samples.
 */
export function buildPcmWavHeader({
  sampleRate,
  channels,
  bitsPerSample,
  pcmByteLength,
}: WavHeaderParams): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);

  const bytesPerSamplePerChannel = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSamplePerChannel;
  const byteRate = sampleRate * blockAlign;

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + pcmByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, pcmByteLength, true);

  return new Uint8Array(header);
}

/**
 * Converts 24-bit little-endian signed PCM into 16-bit little-endian signed PCM
 * by taking the upper 16 bits of each 3-byte sample.
 */
export function downconvert24To16Pcm(pcm24: Uint8Array): Uint8Array {
  const sampleCount = Math.floor(pcm24.length / 3);
  const pcm16 = new Uint8Array(sampleCount * 2);
  for (let i = 0, j = 0; i < sampleCount * 3; i += 3, j += 2) {
    pcm16[j] = pcm24[i + 1];
    pcm16[j + 1] = pcm24[i + 2];
  }
  return pcm16;
}

export interface DecodedAlacEntry {
  blobUrl: string;
  sampleRate: number;
  channels: number;
  bits: number;
  duration: number;
  decodedDuration: number;
  isPartial: boolean;
}

/**
 * Bounded LRU cache for decoded ALAC Blob URLs that automatically revokes
 * evicted object URLs so browser memory stays bounded across long listening sessions.
 */
export class AlacBlobCache {
  private readonly maxEntries: number;
  private readonly revokeUrl: (url: string) => void;
  private readonly entries = new Map<string, DecodedAlacEntry>();

  constructor(
    maxEntries: number = 3,
    revokeUrl: (url: string) => void = (url) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
  ) {
    this.maxEntries = Math.max(1, maxEntries);
    this.revokeUrl = revokeUrl;
  }

  get(key: string): DecodedAlacEntry | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    // Refresh recency
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  set(key: string, entry: DecodedAlacEntry): void {
    const existing = this.entries.get(key);
    if (existing) {
      if (existing.blobUrl !== entry.blobUrl) {
        this.revokeUrl(existing.blobUrl);
      }
      this.entries.delete(key);
    }
    this.entries.set(key, entry);

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.revokeUrl(oldest.blobUrl);
      }
    }
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    this.revokeUrl(existing.blobUrl);
    return true;
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      this.revokeUrl(entry.blobUrl);
    }
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
