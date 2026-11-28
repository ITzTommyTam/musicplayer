import { MusicPlayerApp } from '@/components/MusicPlayerApp';
import { fetchLiveMusicCatalog, type Track } from '@/lib/music';

const isStaticExport = process.env.GITHUB_PAGES === 'true';

async function fetchInitialTracks(): Promise<{
  tracks: Track[];
  error: string | null;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    const tracks = await fetchLiveMusicCatalog({
      signal: controller.signal,
      cacheMode: isStaticExport ? undefined : 'no-store',
    });

    clearTimeout(timer);
    return { tracks, error: null };
  } catch (err) {
    return {
      tracks: [],
      error: isStaticExport
        ? null
        : err instanceof Error
          ? err.message
          : 'Unable to reach the music server. Please try again.',
    };
  }
}

export default async function HomePage() {
  const { tracks, error } = await fetchInitialTracks();
  return <MusicPlayerApp initialTracks={tracks} initialError={error} />;
}
