import {
  AlacBlobCache,
  buildMp4FreeBoxHeader,
  extractEssentialMoovBox,
  getSafeSamplesForMdatEnd,
  parseContentRangeHeader,
  parseMoovChunkTable,
  parseTopLevelMp4Boxes,
  planByteRangeSlices,
  supportsByteRangeRequests,
  type DecodedAlacEntry,
} from './alac-wav';
import type { AlacWorkerRequest, AlacWorkerResponse, WorkerChunkSegment } from './alac.worker';

export type AlacDecodeOutcome =
  | { kind: 'decoded'; entry: DecodedAlacEntry }
  | { kind: 'not-alac' }
  | { kind: 'aborted' }
  | { kind: 'error'; message: string };

export interface RangeProbeResult {
  supportsRanges: boolean;
  resolvedUrl: string;
  totalSize: number;
  headBytes: Uint8Array;
  isCompleteFile: boolean;
}

export interface ProgressiveAlacCallbacks {
  signal?: AbortSignal;
  onPartialReady?: (entry: DecodedAlacEntry) => void;
}

const INITIAL_RANGE_PROBE_BYTES = 64 * 1024; // 64 KiB top-level box probe
const INITIAL_MOOV_PROBE_BYTES = 128 * 1024; // 128 KiB moov prefix (skips ~3 MiB embedded udta artwork!)
const INITIAL_MDAT_PREFETCH_BYTES = Math.round(3.2 * 1024 * 1024); // ~14-16s initial lossless audio in 1 burst
const RANGE_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB chunks -> half the HTTP round-trips on CDN
const RANGE_CONCURRENCY = 4;
const MAX_CHUNK_RETRIES = 3;
const SMALL_FILE_THRESHOLD_BYTES = 4 * 1024 * 1024;

interface SessionListener {
  onMessage: (msg: AlacWorkerResponse) => void;
}

const blobCache = new AlacBlobCache(5);
let workerInstance: Worker | null = null;
let nextSessionId = 1;
const sessionListeners = new Map<number, SessionListener>();
let cachedNativeAlacSupport: boolean | null = null;
let predecodeAbortController: AbortController | null = null;
let predecodingTrackId: string | null = null;

export function browserSupportsNativeAlac(): boolean {
  if (cachedNativeAlacSupport !== null) return cachedNativeAlacSupport;
  if (typeof document === 'undefined') return false;
  try {
    const audio = document.createElement('audio');
    const support = audio.canPlayType('audio/mp4; codecs="alac"');
    cachedNativeAlacSupport = support === 'probably' || support === 'maybe';
    return cachedNativeAlacSupport;
  } catch {
    return false;
  }
}

export function getCachedAlacEntry(trackId: string): DecodedAlacEntry | undefined {
  return blobCache.get(trackId);
}

export function evictCachedAlacEntry(trackId: string): void {
  blobCache.delete(trackId);
}

export function cancelPredecodeAlac(): void {
  if (predecodeAbortController) {
    predecodeAbortController.abort();
    predecodeAbortController = null;
  }
  predecodingTrackId = null;
}

export function clearAlacCache(): void {
  cancelPredecodeAlac();
  blobCache.clear();
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
  sessionListeners.clear();
}

function getOrCreateWorker(): Worker {
  if (workerInstance) return workerInstance;
  const worker = new Worker(new URL('./alac.worker.ts', import.meta.url));
  worker.onmessage = (event: MessageEvent<AlacWorkerResponse>) => {
    const msg = event.data;
    const listener = sessionListeners.get(msg.sessionId);
    if (listener) {
      listener.onMessage(msg);
    }
  };
  worker.onerror = () => {
    for (const [sessionId, listener] of sessionListeners) {
      listener.onMessage({
        sessionId,
        stage: 'full',
        status: 'error',
        message: 'ALAC decoder worker crashed.',
      });
    }
    sessionListeners.clear();
    worker.terminate();
    if (workerInstance === worker) {
      workerInstance = null;
    }
  };
  workerInstance = worker;
  return worker;
}

/**
 * Pre-warms the Web Worker thread and WASM ALAC binary on idle so clicking the first
 * `.m4a` track has zero cold-start worker initialization delay.
 */
export function warmAlacWorker(): void {
  if (typeof Worker === 'undefined' || browserSupportsNativeAlac()) return;
  try {
    const worker = getOrCreateWorker();
    worker.postMessage({ type: 'warm' } satisfies AlacWorkerRequest);
  } catch {
    // ignore environments without worker support
  }
}

/**
 * Probes the remote audio URL with an explicit `Range` header (`bytes=0-65535`)
 * to verify partial-fetch support (`206 Partial Content`, `Accept-Ranges`, `Content-Range`)
 * before downloading the full file. Falls back gracefully if the server returns `200 OK`.
 */
export async function probeAlacRangeSupport(
  url: string,
  signal?: AbortSignal
): Promise<RangeProbeResult> {
  const probeEnd = INITIAL_RANGE_PROBE_BYTES - 1;
  const response = await fetch(url, {
    headers: { Range: `bytes=0-${probeEnd}` },
    signal,
  });

  if (!response.ok && response.status !== 206) {
    throw new Error(`HTTP ${response.status} while probing ALAC source`);
  }

  const resolvedUrl = response.url || url;
  const acceptRanges = response.headers.get('Accept-Ranges');
  const contentRangeHeader = response.headers.get('Content-Range');
  const parsedRange = parseContentRangeHeader(contentRangeHeader);
  const supportsRanges = supportsByteRangeRequests(
    response.status,
    acceptRanges,
    contentRangeHeader
  );

  const headBytes = new Uint8Array(await response.arrayBuffer());

  if (response.status === 206 && parsedRange) {
    const isCompleteFile = headBytes.byteLength >= parsedRange.total;
    return {
      supportsRanges: true,
      resolvedUrl,
      totalSize: parsedRange.total,
      headBytes,
      isCompleteFile,
    };
  }

  // Server ignored Range and returned the complete file (200 OK)
  return {
    supportsRanges,
    resolvedUrl,
    totalSize: headBytes.byteLength,
    headBytes,
    isCompleteFile: true,
  };
}

/**
 * Fetches a single inclusive byte range (`bytes=start-end`) with retries and automatic
 * fallback to `fallbackUrl` if the resolved CDN signed URL expires or drops mid-stream.
 */
async function fetchByteRangeWithRetry(
  url: string,
  fallbackUrl: string,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  let lastError: unknown = null;
  let activeUrl = url;

  for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const res = await fetch(activeUrl, {
        headers: { Range: `bytes=${start}-${end}` },
        signal,
      });

      if (res.status !== 206 && !res.ok) {
        if ((res.status === 401 || res.status === 403 || res.status === 410) && activeUrl !== fallbackUrl) {
          activeUrl = fallbackUrl;
        }
        throw new Error(`HTTP ${res.status} for byte range ${start}-${end}`);
      }

      const bytes = new Uint8Array(await res.arrayBuffer());
      const expectedLen = end - start + 1;

      if (
        res.status === 200 &&
        bytes.byteLength > expectedLen &&
        start + expectedLen <= bytes.byteLength
      ) {
        return bytes.slice(start, end + 1);
      }

      if (bytes.byteLength === expectedLen || res.status === 206) {
        return bytes;
      }

      throw new Error(
        `Truncated range response: expected ${expectedLen} bytes, received ${bytes.byteLength}`
      );
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
      if (activeUrl !== fallbackUrl) {
        activeUrl = fallbackUrl;
      }
      if (attempt + 1 < MAX_CHUNK_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to fetch byte range ${start}-${end}`);
}

/**
 * Fetches a byte span `[start, endExclusive)` in parallel bounded Range chunks.
 */
async function fetchSpanParallel(
  url: string,
  fallbackUrl: string,
  start: number,
  endExclusive: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  const length = endExclusive - start;
  if (length <= 0) return new Uint8Array(0);
  if (length <= RANGE_CHUNK_SIZE) {
    return fetchByteRangeWithRetry(url, fallbackUrl, start, endExclusive - 1, signal);
  }

  const slices = planByteRangeSlices(start, endExclusive, RANGE_CHUNK_SIZE);
  const out = new Uint8Array(length);
  let cursor = 0;

  const run = async () => {
    while (cursor < slices.length) {
      if (signal?.aborted) return;
      const slice = slices[cursor++];
      const chunk = await fetchByteRangeWithRetry(
        url,
        fallbackUrl,
        slice.start,
        slice.end,
        signal
      );
      out.set(chunk, slice.start - start);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(RANGE_CONCURRENCY, slices.length) }, () => run())
  );
  return out;
}

function createEntryFromWorkerMessage(
  msg: Extract<AlacWorkerResponse, { status: 'ok' }>
): DecodedAlacEntry {
  const wavBlob = new Blob([msg.headerBuffer, ...msg.pcmBuffers], {
    type: 'audio/wav',
  });
  const blobUrl = URL.createObjectURL(wavBlob);
  return {
    blobUrl,
    sampleRate: msg.sampleRate,
    channels: msg.channels,
    bits: msg.bits,
    duration: msg.duration,
    decodedDuration: msg.decodedDuration,
    isPartial: msg.stage === 'partial',
  };
}

function sendWorkerAndWait(
  worker: Worker,
  sessionId: number,
  expectedStage: 'partial' | 'full',
  request: AlacWorkerRequest,
  transfer: Transferable[],
  signal?: AbortSignal
): Promise<AlacWorkerResponse | null> {
  return new Promise((resolve) => {
    const onAbort = () => {
      sessionListeners.delete(sessionId);
      worker.postMessage({
        type: 'cancel-session',
        sessionId,
      } satisfies AlacWorkerRequest);
      resolve(null);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    sessionListeners.set(sessionId, {
      onMessage: (msg) => {
        if (msg.stage !== expectedStage && msg.status === 'ok') return;
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        sessionListeners.delete(sessionId);
        resolve(msg);
      },
    });

    worker.postMessage(request, transfer);
  });
}

/**
 * Low-priority background pre-decoder for the upcoming Next `.m4a` track so
 * track-to-track transitions start in 0 ms from the LRU Blob URL cache.
 */
export function predecodeAlacTrack(trackId: string, streamUrl: string): void {
  if (typeof Worker === 'undefined' || browserSupportsNativeAlac()) return;
  if (blobCache.get(trackId) || predecodingTrackId === trackId) return;

  cancelPredecodeAlac();
  const controller = new AbortController();
  predecodeAbortController = controller;
  predecodingTrackId = trackId;

  void decodeAlacTrackToBlobUrl(trackId, streamUrl, { signal: controller.signal }, true).finally(
    () => {
      if (predecodeAbortController === controller) {
        predecodeAbortController = null;
        predecodingTrackId = null;
      }
    }
  );
}

/**
 * Fetches and decodes an Apple Lossless (`.m4a`) track using HTTP `Range` partial fetching:
 * 1) Probes `Range` support (`206 Partial Content` + `Content-Range` + `Accept-Ranges`).
 * 2) Fetches ONLY the first 128 KiB of `moov` in parallel with ~3.2 MiB of initial `mdat`,
 *    stripping multi-megabyte embedded cover artwork (`udta`/`meta`) so startup skips ~3 MB.
 * 3) Begins playing immediately (`onPartialReady`) while remaining 4 MiB `mdat` chunks download
 *    in parallel, then opens a fresh WASM handle on the complete buffer to decode the remaining tail
 *    bit-identically without re-decoding the initial segment.
 */
export async function decodeAlacTrackToBlobUrl(
  trackId: string,
  streamUrl: string,
  options?: AbortSignal | ProgressiveAlacCallbacks,
  isBackgroundPredecode = false
): Promise<AlacDecodeOutcome> {
  const signal = options instanceof AbortSignal ? options : options?.signal;
  const onPartialReady = options instanceof AbortSignal ? undefined : options?.onPartialReady;

  if (!isBackgroundPredecode) {
    cancelPredecodeAlac();
  }

  const cached = blobCache.get(trackId);
  if (cached && !cached.isPartial) {
    return { kind: 'decoded', entry: cached };
  }

  if (signal?.aborted) {
    return { kind: 'aborted' };
  }

  const worker = getOrCreateWorker();
  const sessionId = nextSessionId++;

  try {
    const probe = await probeAlacRangeSupport(streamUrl, signal);
    if (signal?.aborted) return { kind: 'aborted' };

    // Fast path: server returned entire file in initial response (small file or no Range support)
    if (probe.isCompleteFile || !probe.supportsRanges) {
      const fullBuf: ArrayBuffer = new Uint8Array(probe.headBytes).buffer;
      const response = await sendWorkerAndWait(
        worker,
        sessionId,
        'full',
        { type: 'decode-full', sessionId, buffer: fullBuf },
        [fullBuf],
        signal
      );

      if (!response || signal?.aborted) return { kind: 'aborted' };
      if (response.status === 'not-alac') return { kind: 'not-alac' };
      if (response.status === 'error') return { kind: 'error', message: response.message };

      const entry = createEntryFromWorkerMessage(response);
      blobCache.set(trackId, entry);
      return { kind: 'decoded', entry };
    }

    const { resolvedUrl, totalSize, headBytes } = probe;
    const boxes = parseTopLevelMp4Boxes(headBytes, totalSize);
    const moovBox = boxes.find((b) => b.type === 'moov');
    const mdatBox = boxes.find((b) => b.type === 'mdat');

    // Small file fallback (<= 4 MiB): download remainder in parallel Range slices and decode once
    if (totalSize <= SMALL_FILE_THRESHOLD_BYTES || (!moovBox && !mdatBox)) {
      const rest = await fetchSpanParallel(
        resolvedUrl,
        streamUrl,
        headBytes.byteLength,
        totalSize,
        signal
      );
      if (signal?.aborted) return { kind: 'aborted' };

      const fullBytes = new Uint8Array(totalSize);
      fullBytes.set(headBytes, 0);
      fullBytes.set(rest, headBytes.byteLength);

      const fullBuf = fullBytes.buffer as ArrayBuffer;
      const response = await sendWorkerAndWait(
        worker,
        sessionId,
        'full',
        { type: 'decode-full', sessionId, buffer: fullBuf },
        [fullBuf],
        signal
      );

      if (!response || signal?.aborted) return { kind: 'aborted' };
      if (response.status === 'not-alac') return { kind: 'not-alac' };
      if (response.status === 'error') return { kind: 'error', message: response.message };

      const entry = createEntryFromWorkerMessage(response);
      blobCache.set(trackId, entry);
      return { kind: 'decoded', entry };
    }

    // Locate moov & mdat layout (supports both tail-moov and head-moov MP4/M4A containers)
    const moovStart = moovBox ? moovBox.offset : mdatBox!.end;
    const moovEndExclusive = moovBox ? moovBox.end : totalSize;
    const moovSize = moovEndExclusive - moovStart;
    const isTailMoov = moovStart >= (mdatBox ? mdatBox.end : moovStart);

    const mdatStart = mdatBox ? mdatBox.offset : moovEndExclusive;
    const mdatEndExclusive = mdatBox ? mdatBox.end : totalSize;

    // Step 1: Fetch ONLY 128 KiB moov prefix (skipping ~3 MB cover art!) + initial 3.2 MiB mdat IN PARALLEL (1 RTT!)
    const moovProbeEndExclusive = Math.min(moovEndExclusive, moovStart + INITIAL_MOOV_PROBE_BYTES);
    const initialMdatStart = Math.max(headBytes.byteLength, mdatStart);
    const initialMdatTargetEnd = Math.min(
      mdatEndExclusive,
      Math.max(headBytes.byteLength, mdatStart + INITIAL_MDAT_PREFETCH_BYTES)
    );
    const initialMdatEndExclusive =
      moovStart > initialMdatStart
        ? Math.min(initialMdatTargetEnd, moovStart)
        : initialMdatTargetEnd;

    const needsMoovPrefixFetch = moovProbeEndExclusive > headBytes.byteLength;
    const moovPrefixFetchStart = Math.max(headBytes.byteLength, moovStart);
    const needsInitialMdatFetch = initialMdatEndExclusive > initialMdatStart;

    const [moovPrefixTail, initialMdatBytes] = await Promise.all([
      needsMoovPrefixFetch
        ? fetchByteRangeWithRetry(
            resolvedUrl,
            streamUrl,
            moovPrefixFetchStart,
            moovProbeEndExclusive - 1,
            signal
          )
        : Promise.resolve(null),
      needsInitialMdatFetch
        ? fetchByteRangeWithRetry(
            resolvedUrl,
            streamUrl,
            initialMdatStart,
            initialMdatEndExclusive - 1,
            signal
          )
        : Promise.resolve(null),
    ]);

    if (signal?.aborted) return { kind: 'aborted' };

    // Assemble moov prefix (combining headBytes overlap if any)
    let moovPrefix: Uint8Array;
    if (!needsMoovPrefixFetch) {
      moovPrefix = headBytes.subarray(moovStart, moovProbeEndExclusive);
    } else {
      moovPrefix = new Uint8Array(moovProbeEndExclusive - moovStart);
      if (moovStart < headBytes.byteLength) {
        moovPrefix.set(headBytes.subarray(moovStart, headBytes.byteLength), 0);
      }
      if (moovPrefixTail) {
        moovPrefix.set(moovPrefixTail, moovPrefixFetchStart - moovStart);
      }
    }

    // Attempt artwork-stripping fast path (`mvhd + trak`, skipping ~3 MB `udta`)
    const trimmed = extractEssentialMoovBox(moovPrefix, moovSize);

    // If moov is completely parsed and is NOT ALAC (e.g. native AAC .m4a), bail immediately in < 500ms!
    if (trimmed.isComplete && !trimmed.hasAlacCodec) {
      return { kind: 'not-alac' };
    }

    let finalMoovBytes: Uint8Array;
    let workerBufferSize = totalSize;
    let headMoovGapFreeHeader: { offset: number; bytes: Uint8Array } | null = null;

    if (trimmed.isComplete && trimmed.trimmedMoov) {
      finalMoovBytes = trimmed.trimmedMoov;
      if (isTailMoov) {
        workerBufferSize = moovStart + finalMoovBytes.byteLength;
      } else {
        const gapSize = moovEndExclusive - (moovStart + finalMoovBytes.byteLength);
        if (gapSize === 0) {
          headMoovGapFreeHeader = null;
        } else {
          const freeHdr = buildMp4FreeBoxHeader(gapSize);
          if (freeHdr) {
            headMoovGapFreeHeader = {
              offset: moovStart + finalMoovBytes.byteLength,
              bytes: freeHdr,
            };
          } else {
            finalMoovBytes = new Uint8Array(moovSize);
            finalMoovBytes.set(moovPrefix, 0);
            const moovRest = await fetchSpanParallel(
              resolvedUrl,
              streamUrl,
              moovProbeEndExclusive,
              moovEndExclusive,
              signal
            );
            finalMoovBytes.set(moovRest, moovPrefix.byteLength);
          }
        }
      }
    } else {
      finalMoovBytes = new Uint8Array(moovSize);
      finalMoovBytes.set(moovPrefix, 0);
      if (moovProbeEndExclusive < moovEndExclusive) {
        const moovRest = await fetchSpanParallel(
          resolvedUrl,
          streamUrl,
          moovProbeEndExclusive,
          moovEndExclusive,
          signal
        );
        if (signal?.aborted) return { kind: 'aborted' };
        finalMoovBytes.set(moovRest, moovPrefix.byteLength);
      }
    }

    const moovChunkTable = parseMoovChunkTable(finalMoovBytes);
    const initialContiguousEnd = Math.max(headBytes.byteLength, initialMdatEndExclusive);
    const safePartialSamples = getSafeSamplesForMdatEnd(moovChunkTable, initialContiguousEnd);

    // Prepare zero-copy initial worker segments
    const workerSegments: WorkerChunkSegment[] = [];
    const transfers: Transferable[] = [];

    const headCopy: ArrayBuffer = new Uint8Array(headBytes).buffer;
    workerSegments.push({ offset: 0, buffer: headCopy });
    transfers.push(headCopy);

    const moovCopy: ArrayBuffer = new Uint8Array(finalMoovBytes).buffer;
    workerSegments.push({ offset: moovStart, buffer: moovCopy });
    transfers.push(moovCopy);

    if (headMoovGapFreeHeader) {
      const freeCopy: ArrayBuffer = new Uint8Array(headMoovGapFreeHeader.bytes).buffer;
      workerSegments.push({ offset: headMoovGapFreeHeader.offset, buffer: freeCopy });
      transfers.push(freeCopy);
    }

    if (initialMdatBytes && initialMdatBytes.byteLength > 0) {
      const mdatCopy = initialMdatBytes.buffer as ArrayBuffer;
      workerSegments.push({ offset: initialMdatStart, buffer: mdatCopy });
      transfers.push(mdatCopy);
    }

    // Step 2: Kick off immediate partial decode in worker BEFORE downloading the rest of the file!
    const emitPartial = Boolean(onPartialReady && safePartialSamples > 0);
    const partialRes = await sendWorkerAndWait(
      worker,
      sessionId,
      'partial',
      {
        type: 'init-session',
        sessionId,
        bufferSize: workerBufferSize,
        segments: workerSegments,
        partialSampleCount: safePartialSamples,
        emitPartial,
      },
      transfers,
      signal
    );

    if (!partialRes || signal?.aborted) {
      worker.postMessage({ type: 'cancel-session', sessionId } satisfies AlacWorkerRequest);
      return { kind: 'aborted' };
    }

    if (partialRes.status === 'not-alac') {
      worker.postMessage({ type: 'cancel-session', sessionId } satisfies AlacWorkerRequest);
      return { kind: 'not-alac' };
    }

    if (partialRes.status === 'error') {
      worker.postMessage({ type: 'cancel-session', sessionId } satisfies AlacWorkerRequest);
      return { kind: 'error', message: partialRes.message };
    }

    // Notify caller IMMEDIATELY so lossless audio begins playing while remaining Range chunks stream!
    if (emitPartial && onPartialReady && partialRes.pcmBuffers.length > 0) {
      const partialEntry = createEntryFromWorkerMessage(partialRes);
      onPartialReady(partialEntry);
    }

    // Step 3: Stream remaining mdat in parallel 4 MiB Range chunks into the worker buffer
    const remainingStart = initialContiguousEnd;
    const remainingEndExclusive = isTailMoov ? moovStart : mdatEndExclusive;
    const remainingSlices = planByteRangeSlices(
      remainingStart,
      remainingEndExclusive,
      RANGE_CHUNK_SIZE
    );

    let nextIdx = 0;

    const downloadRemainingWorker = async () => {
      while (nextIdx < remainingSlices.length) {
        if (signal?.aborted) return;
        const slice = remainingSlices[nextIdx++];
        const chunk = await fetchByteRangeWithRetry(
          resolvedUrl,
          streamUrl,
          slice.start,
          slice.end,
          signal
        );
        if (signal?.aborted) return;

        const chunkBuf = chunk.buffer as ArrayBuffer;
        worker.postMessage(
          {
            type: 'append-chunk',
            sessionId,
            offset: slice.start,
            buffer: chunkBuf,
          } satisfies AlacWorkerRequest,
          [chunkBuf]
        );
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(RANGE_CONCURRENCY, remainingSlices.length) }, () =>
        downloadRemainingWorker()
      )
    );

    if (signal?.aborted) {
      worker.postMessage({ type: 'cancel-session', sessionId } satisfies AlacWorkerRequest);
      return { kind: 'aborted' };
    }

    // Step 4: Finalize full lossless WAV in worker (fresh WASM handle over 100% of mdat, zero re-decode of initial segment!)
    const fullRes = await sendWorkerAndWait(
      worker,
      sessionId,
      'full',
      { type: 'finalize-session', sessionId },
      [],
      signal
    );

    if (!fullRes || signal?.aborted) return { kind: 'aborted' };
    if (fullRes.status === 'not-alac') return { kind: 'not-alac' };
    if (fullRes.status === 'error') return { kind: 'error', message: fullRes.message };

    const fullEntry = createEntryFromWorkerMessage(fullRes);
    blobCache.set(trackId, fullEntry);
    return { kind: 'decoded', entry: fullEntry };
  } catch (err) {
    worker.postMessage({ type: 'cancel-session', sessionId } satisfies AlacWorkerRequest);
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      return { kind: 'aborted' };
    }
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'Failed to fetch ALAC stream.',
    };
  }
}
