import { MusicPlayerApp } from '@/components/MusicPlayerApp';
import { MUSIC_LIST_URL, normalizeTracks, type Track } from '@/lib/music';

const isStaticExport = process.env.GITHUB_PAGES === 'true';

async function fetchInitialTracks(): Promise<{
  tracks: Track[];
  error: string | null;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    const res = await fetch(MUSIC_LIST_URL, {
      ...(isStaticExport ? {} : { cache: 'no-store' as const }),
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    clearTimeout(timer);

    if (!res.ok) {
      return {
        tracks: [],
        error: `Unable to load music catalog (HTTP ${res.status}).`,
      };
    }

    const raw = await res.json();
    const tracks = normalizeTracks(raw);
    return { tracks, error: null };
  } catch {
    return {
      tracks: [],
      error: isStaticExport
        ? null
        : 'Unable to reach the music server. Please try again.',
    };
  }
}

export default async function HomePage() {
  const { tracks, error } = await fetchInitialTracks();
  return <MusicPlayerApp initialTracks={tracks} initialError={error} />;
}
