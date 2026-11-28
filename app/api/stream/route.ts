import { NextRequest, NextResponse } from 'next/server';
import { MUSIC_API_BASE } from '@/lib/music';
import { capByteRange, isValidMusicPath, parseByteRange } from '@/lib/stream-cache';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Keep every fallback proxy response strictly <= 4 MiB so Cloud Run's 32 MiB
// HTTP/1.1 response ceiling and memory limits are never triggered—even for
// 100–300 MB Hi-Res 96kHz/24bit FLAC tracks.
const MAX_PROXY_CHUNK_BYTES = 4 * 1024 * 1024;
const METADATA_TTL_MS = 10 * 60 * 1000;

interface TrackHeadMeta {
  totalSize: number;
  contentType: string;
  etag: string | null;
  fetchedAt: number;
}

const globalForMeta = globalThis as unknown as {
  __waveHeadMetaCache?: Map<string, TrackHeadMeta>;
};

const headMetaCache = globalForMeta.__waveHeadMetaCache ?? new Map<string, TrackHeadMeta>();
globalForMeta.__waveHeadMetaCache = headMetaCache;

function buildUpstreamUrl(path: string): string {
  return `${MUSIC_API_BASE}/api/stream?path=${encodeURIComponent(path)}`;
}

async function resolveTrackMeta(
  path: string,
  signal: AbortSignal
): Promise<TrackHeadMeta | null> {
  const cached = headMetaCache.get(path);
  if (cached && Date.now() - cached.fetchedAt < METADATA_TTL_MS && cached.totalSize > 0) {
    return cached;
  }

  const headRes = await fetch(buildUpstreamUrl(path), {
    method: 'HEAD',
    cache: 'no-store',
    signal,
  });

  if (!headRes.ok) return null;

  const size = Number.parseInt(headRes.headers.get('content-length') || '0', 10);
  if (!Number.isFinite(size) || size <= 0) return null;

  const meta: TrackHeadMeta = {
    totalSize: size,
    contentType: headRes.headers.get('content-type') || 'audio/flac',
    etag: headRes.headers.get('etag'),
    fetchedAt: Date.now(),
  };

  if (headMetaCache.size > 128) {
    const oldestKey = headMetaCache.keys().next().value;
    if (oldestKey) headMetaCache.delete(oldestKey);
  }
  headMetaCache.set(path, meta);
  return meta;
}

export async function HEAD(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const path = searchParams.get('path');
  if (!isValidMusicPath(path)) {
    return new NextResponse(null, { status: 400 });
  }

  try {
    const meta = await resolveTrackMeta(path, request.signal);
    if (!meta) {
      return new NextResponse(null, { status: 502 });
    }
    return new NextResponse(null, {
      status: 200,
      headers: {
        'Content-Type': meta.contentType,
        'Content-Length': String(meta.totalSize),
        'Accept-Ranges': 'bytes',
        ...(meta.etag ? { ETag: meta.etag } : {}),
        'X-Stream-Mode': 'FALLBACK-HEAD',
      },
    });
  } catch {
    if (request.signal.aborted) {
      return new NextResponse(null, { status: 499 });
    }
    return new NextResponse(null, { status: 502 });
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const path = searchParams.get('path');
  const warmOnly = searchParams.get('warm') === '1';

  if (!isValidMusicPath(path)) {
    return NextResponse.json({ error: 'Invalid track path.' }, { status: 400 });
  }

  // Lightweight metadata-only warm check (never spawns competing full-file downloads)
  if (warmOnly) {
    return NextResponse.json(
      { ok: true, mode: 'direct-worker' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const meta = await resolveTrackMeta(path, request.signal);
    if (!meta) {
      return NextResponse.json(
        { error: 'Unable to load audio metadata.' },
        { status: 502 }
      );
    }

    const rangeHeader = request.headers.get('range');
    const parsedRange = parseByteRange(rangeHeader, meta.totalSize);
    const bounded = capByteRange(parsedRange, meta.totalSize, MAX_PROXY_CHUNK_BYTES);

    const upstream = await fetch(buildUpstreamUrl(path), {
      method: 'GET',
      headers: {
        Range: `bytes=${bounded.start}-${bounded.end}`,
      },
      cache: 'no-store',
      signal: request.signal,
    });

    if (!upstream.ok && upstream.status !== 206) {
      return new NextResponse(null, { status: upstream.status });
    }

    const resHeaders = new Headers({
      'Content-Type': upstream.headers.get('content-type') || meta.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'X-Stream-Mode': 'FALLBACK-CHUNKED-206',
    });

    const contentRange =
      upstream.headers.get('content-range') ||
      `bytes ${bounded.start}-${bounded.end}/${meta.totalSize}`;
    resHeaders.set('Content-Range', contentRange);

    const contentLength =
      upstream.headers.get('content-length') ||
      String(bounded.end - bounded.start + 1);
    resHeaders.set('Content-Length', contentLength);

    if (meta.etag) {
      resHeaders.set('ETag', meta.etag);
    }

    return new NextResponse(upstream.body, {
      status: 206,
      headers: resHeaders,
    });
  } catch {
    if (request.signal.aborted) {
      return new NextResponse(null, { status: 499 });
    }
    return NextResponse.json(
      { error: 'Unable to stream audio track.' },
      { status: 502 }
    );
  }
}
