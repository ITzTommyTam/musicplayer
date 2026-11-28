export const HF_DATASET_REPO = 'tamdayne2009/my-music';
export const HF_DATASET_REVISION = 'main';
export const MUSIC_API_BASE = `https://huggingface.co/datasets/${HF_DATASET_REPO}/resolve/${HF_DATASET_REVISION}`;
export const MUSIC_LIST_URL = `https://huggingface.co/api/datasets/${HF_DATASET_REPO}/tree/${HF_DATASET_REVISION}?recursive=true`;
export const AUTO_SCAN_INTERVAL_MS = 60_000;
export const FOCUS_RESCAN_COOLDOWN_MS = 5_000;

export type CoverKey = 'midnight' | 'translucent' | 'symphony' | 'underwater';

export type RepeatMode = 'all' | 'one' | 'off';

export interface RawTrack {
  name: string;
  fileName: string;
  album: string;
  path: string;
}

export interface HfTreeEntry {
  type: 'file' | 'directory' | string;
  path: string;
  size?: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  collectionKey: string;
  collectionLabel: string;
  trackNumber: string | null;
  releaseYear: string | null;
  quality: string;
  fileName: string;
  rawName: string;
  rawAlbum: string;
  path: string;
  streamUrl: string;
  fallbackStreamUrl: string;
  warmUrl: string;
  coverKey: CoverKey;
  ambientGlow: string;
}

export interface CollectionFilter {
  key: string;
  label: string;
  count: number;
}

const AUDIO_EXTENSIONS = /\.(flac|mp3|wav|m4a|ogg|opus|aac|alac)$/i;

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

export function isPlayableTrack(raw: Partial<RawTrack> | null | undefined): raw is RawTrack {
  if (!raw || typeof raw.path !== 'string' || typeof raw.fileName !== 'string') {
    return false;
  }
  const fileName = raw.fileName.trim();
  const name = (raw.name ?? '').trim();

  if (fileName.startsWith('._') || name.startsWith('._') || fileName.startsWith('.')) {
    return false;
  }

  return AUDIO_EXTENSIONS.test(fileName);
}

export function hfEntryToRawTrack(entry: unknown): RawTrack | null {
  if (!entry || typeof entry !== 'object') return null;
  const record = entry as Partial<HfTreeEntry & RawTrack>;

  // Already a RawTrack object
  if (typeof record.fileName === 'string' && typeof record.path === 'string') {
    return isPlayableTrack(record) ? record : null;
  }

  // Hugging Face dataset tree entry ({ type: 'file', path: 'Folder/01 Song.flac' })
  if (record.type !== 'file' || typeof record.path !== 'string') {
    return null;
  }

  const cleanPath = record.path.replace(/^\/+/, '');
  if (!cleanPath) return null;

  const segments = cleanPath.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] ?? '';
  if (!fileName || fileName.startsWith('._') || fileName.startsWith('.')) {
    return null;
  }
  if (!AUDIO_EXTENSIONS.test(fileName)) {
    return null;
  }

  const album = segments.length > 1 ? segments[0] : 'Singles';
  const name = fileName.replace(AUDIO_EXTENSIONS, '');

  return {
    name,
    fileName,
    album,
    path: cleanPath,
  };
}

function extractQuality(rawAlbum: string, fileName: string): string {
  const hiResMatch = rawAlbum.match(/\[?(FLAC)\s*(\d+kHz)\s*[／/ ]+\s*(\d+bit)\]?/i);
  if (hiResMatch) {
    return `FLAC · ${hiResMatch[2]} / ${hiResMatch[3]}`;
  }
  const extMatch = fileName.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toUpperCase() : 'AUDIO';
  return ext === 'FLAC' ? 'FLAC Lossless' : ext;
}

function extractReleaseYear(rawAlbum: string): string | null {
  const dateMatch = rawAlbum.match(/\[(\d{4})\.\d{2}\.\d{2}\]/);
  return dateMatch ? dateMatch[1] : null;
}

function stripTrackNumber(rawName: string): { title: string; trackNumber: string | null } {
  const trimmed = decodeHtmlEntities(rawName).trim();
  const match = trimmed.match(/^(?:\d{1,2}[.-])?(\d{1,2})(?:\s*[-.]\s*|\s+)(.+)$/);
  if (match && match[2].trim().length > 0) {
    return {
      trackNumber: match[1].padStart(2, '0'),
      title: match[2].trim(),
    };
  }
  return {
    trackNumber: null,
    title: trimmed,
  };
}

interface ParsedAlbumMeta {
  artist: string;
  album: string;
  collectionKey: string;
  collectionLabel: string;
  coverKey: CoverKey;
  ambientGlow: string;
}

function parseAlbumAndArtist(rawAlbumDecoded: string): ParsedAlbumMeta {
  const cleaned = rawAlbumDecoded
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/\s*\[FLAC[^\]]*\]\s*$/i, '')
    .trim();

  if (rawAlbumDecoded === 'Ngoài cùng' || rawAlbumDecoded === 'Singles' || cleaned === '') {
    return {
      artist: 'Selected Singles',
      album: 'Singles',
      collectionKey: 'singles',
      collectionLabel: 'Singles',
      coverKey: 'underwater',
      ambientGlow: 'rgba(45, 168, 188, 0.28)',
    };
  }

  if (rawAlbumDecoded === 'MS21-F') {
    return {
      artist: 'Hatsune Miku Symphony',
      album: 'MS21-F · 5th Anniversary',
      collectionKey: 'ms21-f',
      collectionLabel: 'MS21-F',
      coverKey: 'symphony',
      ambientGlow: 'rgba(228, 178, 102, 0.26)',
    };
  }

  const slashParts = cleaned.split(/[／/]/);
  if (slashParts.length >= 2) {
    const artist = slashParts[slashParts.length - 1].trim();
    const leftSide = slashParts.slice(0, -1).join(' / ').trim();
    const quotedTitles = [...leftSide.matchAll(/「([^」]+)」/g)].map((m) => m[1]);
    const albumTitle =
      quotedTitles.length > 0 ? quotedTitles[quotedTitles.length - 1] : leftSide;

    const isYoasobi = /yoasobi/i.test(artist);
    return {
      artist,
      album: albumTitle,
      collectionKey: isYoasobi ? 'yoasobi' : 'anime-singles',
      collectionLabel: isYoasobi ? 'YOASOBI' : 'Anime & Covers',
      coverKey: 'midnight',
      ambientGlow: isYoasobi
        ? 'rgba(240, 168, 104, 0.28)'
        : 'rgba(124, 146, 232, 0.26)',
    };
  }

  if (/Kotoha×MIMI/i.test(cleaned)) {
    const quoteMatch = cleaned.match(/「([^」]+)」/);
    return {
      artist: 'Kotoha×MIMI',
      album: quoteMatch ? quoteMatch[1] : cleaned,
      collectionKey: 'kotoha-mimi',
      collectionLabel: 'Kotoha×MIMI',
      coverKey: 'translucent',
      ambientGlow: 'rgba(148, 188, 226, 0.28)',
    };
  }

  if (/supercell/i.test(cleaned)) {
    return {
      artist: 'ryo (supercell) · Hatsune Miku',
      album: 'supercell',
      collectionKey: 'supercell',
      collectionLabel: 'supercell',
      coverKey: 'underwater',
      ambientGlow: 'rgba(56, 172, 188, 0.28)',
    };
  }

  const dashMatch = cleaned.match(/^(.+?)\s+-\s+(.+)$/);
  if (dashMatch) {
    return {
      artist: dashMatch[1].trim(),
      album: dashMatch[2].trim(),
      collectionKey: 'anime-singles',
      collectionLabel: 'Anime & Covers',
      coverKey: 'midnight',
      ambientGlow: 'rgba(156, 138, 224, 0.26)',
    };
  }

  const slug =
    cleaned
      .toLowerCase()
      .replace(/[^a-z0-9\p{L}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'other';
  const shortLabel = cleaned.length > 22 ? `${cleaned.slice(0, 20).trim()}…` : cleaned;

  return {
    artist: cleaned,
    album: cleaned,
    collectionKey: `folder-${slug}`,
    collectionLabel: shortLabel,
    coverKey: 'symphony',
    ambientGlow: 'rgba(228, 178, 102, 0.24)',
  };
}

export function encodePathSegments(rawPath: string): string {
  return rawPath
    .replace(/^\/+/, '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildStreamUrl(path: string): string {
  return `${MUSIC_API_BASE}/${encodePathSegments(path)}`;
}

export function buildFallbackStreamUrl(path: string): string {
  return `/api/stream?path=${encodeURIComponent(path)}`;
}

export function buildWarmUrl(path: string): string {
  return `/api/stream?path=${encodeURIComponent(path)}&warm=1`;
}

export function parseTrackMetadata(raw: RawTrack, index: number): Track {
  // Normalize display strings to NFC (macOS uploads to HF often use NFD decomposed kana),
  // while keeping `raw.path` untouched byte-for-byte for exact CDN URL resolution.
  const decodedName = decodeHtmlEntities(raw.name).normalize('NFC');
  const decodedAlbum = decodeHtmlEntities(raw.album).normalize('NFC');
  const decodedFileName = decodeHtmlEntities(raw.fileName).normalize('NFC');

  const { title, trackNumber } = stripTrackNumber(decodedName);
  const albumMeta = parseAlbumAndArtist(decodedAlbum);

  return {
    id: raw.path,
    title,
    artist: albumMeta.artist,
    album: albumMeta.album,
    collectionKey: albumMeta.collectionKey,
    collectionLabel: albumMeta.collectionLabel,
    trackNumber,
    releaseYear: extractReleaseYear(decodedAlbum),
    quality: extractQuality(decodedAlbum, decodedFileName),
    fileName: decodedFileName,
    rawName: decodedName,
    rawAlbum: decodedAlbum,
    path: raw.path,
    streamUrl: buildStreamUrl(raw.path),
    fallbackStreamUrl: buildFallbackStreamUrl(raw.path),
    warmUrl: buildWarmUrl(raw.path),
    coverKey: albumMeta.coverKey,
    ambientGlow: albumMeta.ambientGlow,
  };
}

export function normalizeTracks(rawList: unknown): Track[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const playable: RawTrack[] = [];
  for (const item of rawList) {
    const converted = hfEntryToRawTrack(item);
    if (converted) {
      playable.push(converted);
    }
  }
  return playable.map((item, idx) => parseTrackMetadata(item, idx));
}

export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function filterTracks(
  tracks: Track[],
  query: string,
  collectionKey: string = 'all'
): Track[] {
  const normalizedQuery = normalizeSearchText(query);
  const tokens = normalizedQuery.length > 0 ? normalizedQuery.split(/\s+/) : [];

  return tracks.filter((track) => {
    if (collectionKey !== 'all' && track.collectionKey !== collectionKey) {
      return false;
    }
    if (tokens.length === 0) {
      return true;
    }
    const haystack = normalizeSearchText(
      `${track.title} ${track.artist} ${track.album} ${track.rawName} ${track.rawAlbum} ${track.collectionLabel}`
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export function getCollectionFilters(tracks: Track[]): CollectionFilter[] {
  const map = new Map<string, CollectionFilter>();
  for (const track of tracks) {
    const existing = map.get(track.collectionKey);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(track.collectionKey, {
        key: track.collectionKey,
        label: track.collectionLabel,
        count: 1,
      });
    }
  }
  return [
    { key: 'all', label: 'All', count: tracks.length },
    ...Array.from(map.values()),
  ];
}

export function createShuffleOrder(
  total: number,
  currentIndex: number,
  rng: () => number = Math.random
): number[] {
  if (total <= 0) return [];
  const rest: number[] = [];
  for (let i = 0; i < total; i += 1) {
    if (i !== currentIndex) {
      rest.push(i);
    }
  }
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }
  return currentIndex >= 0 && currentIndex < total ? [currentIndex, ...rest] : rest;
}

export function getNextTrackIndex(
  currentIndex: number,
  total: number,
  repeatMode: RepeatMode,
  shuffleOrder: number[] | null,
  isAutoAdvance: boolean
): number | null {
  if (total <= 0) return null;
  if (currentIndex < 0 || currentIndex >= total) return 0;

  if (isAutoAdvance && repeatMode === 'one') {
    return currentIndex;
  }

  if (shuffleOrder && shuffleOrder.length === total) {
    const pos = shuffleOrder.indexOf(currentIndex);
    const safePos = pos === -1 ? 0 : pos;
    if (safePos + 1 < shuffleOrder.length) {
      return shuffleOrder[safePos + 1];
    }
    return repeatMode === 'off' && isAutoAdvance ? null : shuffleOrder[0];
  }

  if (currentIndex + 1 < total) {
    return currentIndex + 1;
  }

  if (repeatMode === 'off' && isAutoAdvance) {
    return null;
  }

  return 0;
}

export function getPrevTrackIndex(
  currentIndex: number,
  total: number,
  repeatMode: RepeatMode,
  shuffleOrder: number[] | null,
  currentTimeSeconds: number
): { index: number; restartOnly: boolean } | null {
  if (total <= 0) return null;
  if (currentIndex < 0 || currentIndex >= total) {
    return { index: 0, restartOnly: false };
  }

  if (currentTimeSeconds > 3) {
    return { index: currentIndex, restartOnly: true };
  }

  if (shuffleOrder && shuffleOrder.length === total) {
    const pos = shuffleOrder.indexOf(currentIndex);
    const safePos = pos === -1 ? 0 : pos;
    if (safePos - 1 >= 0) {
      return { index: shuffleOrder[safePos - 1], restartOnly: false };
    }
    return {
      index: repeatMode === 'off' ? shuffleOrder[0] : shuffleOrder[shuffleOrder.length - 1],
      restartOnly: repeatMode === 'off',
    };
  }

  if (currentIndex - 1 >= 0) {
    return { index: currentIndex - 1, restartOnly: false };
  }

  if (repeatMode === 'off') {
    return { index: 0, restartOnly: true };
  }

  return { index: total - 1, restartOnly: false };
}

export function getUpcomingQueue(
  tracks: Track[],
  currentIndex: number,
  repeatMode: RepeatMode,
  shuffleOrder: number[] | null,
  limit: number = 15
): Array<{ track: Track; index: number }> {
  const total = tracks.length;
  if (total === 0 || currentIndex < 0 || currentIndex >= total) {
    return [];
  }

  const order =
    shuffleOrder && shuffleOrder.length === total
      ? shuffleOrder
      : Array.from({ length: total }, (_, i) => i);

  const pos = order.indexOf(currentIndex);
  if (pos === -1) return [];

  const upcomingIndices: number[] = [];
  for (let i = pos + 1; i < order.length && upcomingIndices.length < limit; i += 1) {
    upcomingIndices.push(order[i]);
  }

  if (repeatMode === 'all' && upcomingIndices.length < limit) {
    for (let i = 0; i < pos && upcomingIndices.length < limit; i += 1) {
      upcomingIndices.push(order[i]);
    }
  }

  return upcomingIndices.map((idx) => ({ track: tracks[idx], index: idx }));
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(seconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  if (current === 'all') return 'one';
  if (current === 'one') return 'off';
  return 'all';
}

export type TrackRowIconState = 'playing' | 'selected-paused' | 'idle';

export function getTrackRowIconState(
  isActive: boolean,
  isPlaying: boolean
): TrackRowIconState {
  if (isActive && isPlaying) return 'playing';
  if (isActive) return 'selected-paused';
  return 'idle';
}

export function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>\s*;\s*rel=["']?next["']?/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return null;
}

export function buildLiveCatalogUrl(baseUrl: string = MUSIC_LIST_URL, bustCache = false): string {
  if (!bustCache) return baseUrl;
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}_t=${Date.now()}`;
}

export async function fetchLiveMusicCatalog(options?: {
  signal?: AbortSignal;
  bustCache?: boolean;
  cacheMode?: RequestCache;
  maxPages?: number;
}): Promise<Track[]> {
  const maxPages = options?.maxPages ?? 20;
  const allEntries: unknown[] = [];
  let nextUrl: string | null = buildLiveCatalogUrl(
    MUSIC_LIST_URL,
    options?.bustCache ?? false
  );
  let pageCount = 0;

  while (nextUrl && pageCount < maxPages) {
    pageCount += 1;
    const fetchInit: RequestInit = {
      headers: { Accept: 'application/json' },
      signal: options?.signal,
    };
    if (options?.cacheMode) {
      fetchInit.cache = options.cacheMode;
    }

    const res = await fetch(nextUrl, fetchInit);
    if (!res.ok) {
      throw new Error(`Unable to load tracks (HTTP ${res.status}).`);
    }

    const pageData = await res.json();
    if (Array.isArray(pageData)) {
      allEntries.push(...pageData);
    }

    const nextLink = parseNextLinkHeader(res.headers.get('Link'));
    nextUrl = nextLink ? buildLiveCatalogUrl(nextLink, options?.bustCache ?? false) : null;
  }

  return normalizeTracks(allEntries);
}

export interface CatalogReconcileResult {
  tracks: Track[];
  currentIndex: number;
  shuffleOrder: number[] | null;
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
}

export function reconcileTrackCatalog(
  prevTracks: Track[],
  nextTracks: Track[],
  currentTrackPath: string | null,
  isShuffle: boolean,
  prevShuffleOrder: number[] | null,
  rng: () => number = Math.random
): CatalogReconcileResult {
  const prevPaths = new Set(prevTracks.map((t) => t.path));
  const nextPaths = new Set(nextTracks.map((t) => t.path));

  let addedCount = 0;
  for (const path of nextPaths) {
    if (!prevPaths.has(path)) addedCount += 1;
  }

  let removedCount = 0;
  for (const path of prevPaths) {
    if (!nextPaths.has(path)) removedCount += 1;
  }

  const orderChanged =
    prevTracks.length !== nextTracks.length ||
    prevTracks.some((track, idx) => track.path !== nextTracks[idx]?.path);

  const hasChanges = addedCount > 0 || removedCount > 0 || orderChanged;

  let nextCurrentIndex = -1;
  if (nextTracks.length > 0) {
    if (currentTrackPath) {
      const matched = nextTracks.findIndex((t) => t.path === currentTrackPath);
      nextCurrentIndex = matched !== -1 ? matched : 0;
    } else {
      nextCurrentIndex = 0;
    }
  }

  let nextShuffleOrder: number[] | null = prevShuffleOrder;
  if (isShuffle) {
    if (nextTracks.length === 0) {
      nextShuffleOrder = [];
    } else if (!hasChanges && prevShuffleOrder && prevShuffleOrder.length === nextTracks.length) {
      nextShuffleOrder = prevShuffleOrder;
    } else {
      nextShuffleOrder = createShuffleOrder(nextTracks.length, nextCurrentIndex, rng);
    }
  } else {
    nextShuffleOrder = null;
  }

  return {
    tracks: hasChanges ? nextTracks : prevTracks,
    currentIndex: nextCurrentIndex,
    shuffleOrder: nextShuffleOrder,
    addedCount,
    removedCount,
    hasChanges,
  };
}


