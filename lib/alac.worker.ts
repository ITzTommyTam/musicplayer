/// <reference lib="webworker" />

import { closeTrack, decodeTrack, openTrack } from '@mgz-dev/alac';
import { buildPcmWavHeader } from './alac-wav';

export interface WorkerChunkSegment {
  offset: number;
  buffer: ArrayBuffer;
}

export type AlacWorkerRequest =
  | {
      type: 'warm';
    }
  | {
      type: 'init-session';
      sessionId: number;
      bufferSize: number;
      segments: WorkerChunkSegment[];
      partialSampleCount: number;
      emitPartial: boolean;
    }
  | {
      type: 'append-chunk';
      sessionId: number;
      offset: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'finalize-session';
      sessionId: number;
    }
  | {
      type: 'decode-full';
      sessionId: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'cancel-session';
      sessionId: number;
    };

export type AlacWorkerResponse =
  | {
      sessionId: number;
      stage: 'partial' | 'full';
      status: 'ok';
      headerBuffer: ArrayBuffer;
      pcmBuffers: ArrayBuffer[];
      sampleRate: number;
      channels: number;
      bits: number;
      duration: number;
      decodedDuration: number;
    }
  | {
      sessionId: number;
      stage: 'partial' | 'full';
      status: 'not-alac';
    }
  | {
      sessionId: number;
      stage: 'partial' | 'full';
      status: 'error';
      message: string;
    };

interface ActiveSession {
  bytes: Uint8Array;
  firstPcmBuffer: ArrayBuffer | null;
  decodedSamples: number;
  sampleRate: number;
  channels: number;
  bits: number;
  totalSamples: number;
}

const sessions = new Map<number, ActiveSession>();
const workerScope = self as DedicatedWorkerGlobalScope;

function decodeFullBufferAndReply(sessionId: number, fileBytes: Uint8Array): void {
  const alacTrack = openTrack(fileBytes);
  if (!alacTrack) {
    workerScope.postMessage({
      sessionId,
      stage: 'full',
      status: 'not-alac',
    } satisfies AlacWorkerResponse);
    return;
  }

  try {
    const { sampleRate, channels, bits, samples } = alacTrack;
    const pcm = decodeTrack(alacTrack, 0, samples);
    const header = buildPcmWavHeader({
      sampleRate,
      channels,
      bitsPerSample: bits,
      pcmByteLength: pcm.byteLength,
    });

    const headerBuffer = header.buffer as ArrayBuffer;
    const pcmBuffer = new Uint8Array(pcm).buffer;
    const duration = sampleRate > 0 ? samples / sampleRate : 0;

    workerScope.postMessage(
      {
        sessionId,
        stage: 'full',
        status: 'ok',
        headerBuffer,
        pcmBuffers: [pcmBuffer],
        sampleRate,
        channels,
        bits,
        duration,
        decodedDuration: duration,
      } satisfies AlacWorkerResponse,
      [headerBuffer, pcmBuffer]
    );
  } finally {
    closeTrack(alacTrack);
  }
}

workerScope.onmessage = (event: MessageEvent<AlacWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'warm') {
    return;
  }

  if (msg.type === 'cancel-session') {
    sessions.delete(msg.sessionId);
    return;
  }

  if (msg.type === 'init-session') {
    sessions.delete(msg.sessionId);
    try {
      const bytes = new Uint8Array(msg.bufferSize);
      for (const seg of msg.segments) {
        bytes.set(new Uint8Array(seg.buffer), seg.offset);
      }

      // Open ONLY long enough to decode the initial partial slice, then close immediately!
      // Because wasm-bindgen copies `bytes` into WASM linear memory on `openTrack()`, keeping
      // an open handle across later `append-chunk` writes would read stale zeros for the rest of the song.
      const partialTrack = openTrack(bytes);
      if (!partialTrack) {
        workerScope.postMessage({
          sessionId: msg.sessionId,
          stage: 'partial',
          status: 'not-alac',
        } satisfies AlacWorkerResponse);
        return;
      }

      let firstPcmBuffer: ArrayBuffer | null = null;
      let decodedSamples = 0;
      const { sampleRate, channels, bits, samples } = partialTrack;

      try {
        const initialSamples =
          msg.partialSampleCount > 0 ? Math.min(samples, msg.partialSampleCount) : 0;
        if (initialSamples > 0) {
          const pcm = decodeTrack(partialTrack, 0, initialSamples);
          firstPcmBuffer = new Uint8Array(pcm).buffer;
          decodedSamples = initialSamples;
        }
      } finally {
        closeTrack(partialTrack);
      }

      sessions.set(msg.sessionId, {
        bytes,
        firstPcmBuffer,
        decodedSamples,
        sampleRate,
        channels,
        bits,
        totalSamples: samples,
      });

      if (msg.emitPartial && firstPcmBuffer && firstPcmBuffer.byteLength > 0) {
        // Send a copy for immediate playback while retaining `firstPcmBuffer` to stitch zero-redecode at finalize
        const partialCopy = firstPcmBuffer.slice(0);
        const header = buildPcmWavHeader({
          sampleRate,
          channels,
          bitsPerSample: bits,
          pcmByteLength: partialCopy.byteLength,
        });
        const headerBuffer = header.buffer as ArrayBuffer;
        const duration = sampleRate > 0 ? samples / sampleRate : 0;
        const decodedDuration = sampleRate > 0 ? decodedSamples / sampleRate : 0;

        workerScope.postMessage(
          {
            sessionId: msg.sessionId,
            stage: 'partial',
            status: 'ok',
            headerBuffer,
            pcmBuffers: [partialCopy],
            sampleRate,
            channels,
            bits,
            duration,
            decodedDuration,
          } satisfies AlacWorkerResponse,
          [headerBuffer, partialCopy]
        );
      } else {
        const emptyHeader = new ArrayBuffer(0);
        workerScope.postMessage(
          {
            sessionId: msg.sessionId,
            stage: 'partial',
            status: 'ok',
            headerBuffer: emptyHeader,
            pcmBuffers: [],
            sampleRate,
            channels,
            bits,
            duration: sampleRate > 0 ? samples / sampleRate : 0,
            decodedDuration: 0,
          } satisfies AlacWorkerResponse,
          [emptyHeader]
        );
      }
    } catch (err) {
      sessions.delete(msg.sessionId);
      workerScope.postMessage({
        sessionId: msg.sessionId,
        stage: 'partial',
        status: 'error',
        message: err instanceof Error ? err.message : 'Failed to decode partial ALAC audio',
      } satisfies AlacWorkerResponse);
    }
    return;
  }

  if (msg.type === 'append-chunk') {
    const session = sessions.get(msg.sessionId);
    if (!session) return;
    session.bytes.set(new Uint8Array(msg.buffer), msg.offset);
    return;
  }

  if (msg.type === 'finalize-session') {
    const session = sessions.get(msg.sessionId);
    sessions.delete(msg.sessionId);
    if (!session) return;

    // Open a FRESH WASM track handle on the completed `session.bytes` buffer so WASM
    // receives 100% of the downloaded mdat audio packets, then stitch cleanly with `firstPcmBuffer`.
    const fullTrack = openTrack(session.bytes);
    if (!fullTrack) {
      workerScope.postMessage({
        sessionId: msg.sessionId,
        stage: 'full',
        status: 'not-alac',
      } satisfies AlacWorkerResponse);
      return;
    }

    try {
      const { sampleRate, channels, bits, samples } = fullTrack;
      const pcmBuffers: ArrayBuffer[] = [];
      let totalPcmBytes = 0;

      if (session.firstPcmBuffer && session.decodedSamples > 0 && session.decodedSamples < samples) {
        pcmBuffers.push(session.firstPcmBuffer);
        totalPcmBytes += session.firstPcmBuffer.byteLength;

        const remainingCount = samples - session.decodedSamples;
        const tailPcm = decodeTrack(fullTrack, session.decodedSamples, remainingCount);
        const tailBuf = new Uint8Array(tailPcm).buffer;
        pcmBuffers.push(tailBuf);
        totalPcmBytes += tailBuf.byteLength;
      } else if (session.firstPcmBuffer && session.decodedSamples >= samples) {
        pcmBuffers.push(session.firstPcmBuffer);
        totalPcmBytes += session.firstPcmBuffer.byteLength;
      } else {
        const allPcm = decodeTrack(fullTrack, 0, samples);
        const allBuf = new Uint8Array(allPcm).buffer;
        pcmBuffers.push(allBuf);
        totalPcmBytes += allBuf.byteLength;
      }

      const header = buildPcmWavHeader({
        sampleRate,
        channels,
        bitsPerSample: bits,
        pcmByteLength: totalPcmBytes,
      });
      const headerBuffer = header.buffer as ArrayBuffer;
      const duration = sampleRate > 0 ? samples / sampleRate : 0;

      workerScope.postMessage(
        {
          sessionId: msg.sessionId,
          stage: 'full',
          status: 'ok',
          headerBuffer,
          pcmBuffers,
          sampleRate,
          channels,
          bits,
          duration,
          decodedDuration: duration,
        } satisfies AlacWorkerResponse,
        [headerBuffer, ...pcmBuffers]
      );
    } catch (err) {
      workerScope.postMessage({
        sessionId: msg.sessionId,
        stage: 'full',
        status: 'error',
        message: err instanceof Error ? err.message : 'Failed to finalize ALAC audio',
      } satisfies AlacWorkerResponse);
    } finally {
      closeTrack(fullTrack);
    }
    return;
  }

  if (msg.type === 'decode-full') {
    try {
      decodeFullBufferAndReply(msg.sessionId, new Uint8Array(msg.buffer));
    } catch (err) {
      workerScope.postMessage({
        sessionId: msg.sessionId,
        stage: 'full',
        status: 'error',
        message: err instanceof Error ? err.message : 'Failed to decode ALAC audio',
      } satisfies AlacWorkerResponse);
    }
  }
};
