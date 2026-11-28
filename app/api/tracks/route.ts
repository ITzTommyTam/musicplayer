import { NextResponse } from 'next/server';
import { MUSIC_LIST_URL, normalizeTracks } from '@/lib/music';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    const response = await fetch(MUSIC_LIST_URL, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    clearTimeout(timer);

    if (!response.ok) {
      return NextResponse.json(
        { error: `Unable to load music catalog (HTTP ${response.status}).` },
        { status: 502 }
      );
    }

    const raw = await response.json();
    const tracks = normalizeTracks(raw);

    return NextResponse.json({
      tracks,
      total: tracks.length,
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Connection to the music server timed out.'
        : 'Unable to reach the music server. Please try again.';

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
