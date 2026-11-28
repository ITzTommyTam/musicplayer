import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackStreamUrl,
  buildLiveCatalogUrl,
  buildStreamUrl,
  buildWarmUrl,
  createShuffleOrder,
  cycleRepeatMode,
  decodeHtmlEntities,
  filterTracks,
  formatTime,
  getCollectionFilters,
  getNextTrackIndex,
  getPrevTrackIndex,
  getTrackRowIconState,
  getUpcomingQueue,
  isPlayableTrack,
  normalizeTracks,
  parseNextLinkHeader,
  reconcileTrackCatalog,
  type RawTrack,
} from './music';
import {
  buildRetryStreamUrl,
  getRecoveryPlan,
  MAX_PLAYBACK_RETRIES,
  resolveBufferedEnd,
  shouldIgnorePauseEvent,
} from './playback-state';
import {
  capByteRange,
  isValidMusicPath,
  parseByteRange,
  ProgressiveTrackBuffer,
  ProgressiveTrackCache,
} from './stream-cache';

const SAMPLE_RAW: RawTrack[] = [
  {
    name: '._01 - STAY',
    fileName: '._01 - STAY.flac',
    album: 'Ngoài cùng',
    path: '/dav/Koofr/._01 - STAY.flac',
  },
  {
    name: '01 - STAY',
    fileName: '01 - STAY.flac',
    album: 'Ngoài cùng',
    path: '/dav/Koofr/01 - STAY.flac',
  },
  {
    name: '01. アイドル',
    fileName: '01. アイドル.flac',
    album: '[2023.04.12]TVアニメ『【推しの子】』OP「アイドル」／YOASOBI[FLAC 96kHz 24bit]',
    path: '/dav/Koofr/[2023.04.12]/01. アイドル.flac',
  },
  {
    name: '01. 透明夜',
    fileName: '01. 透明夜.flac',
    album: '[2026.09.23] Kotoha×MIMI コラボミニアルバム「透明夜」[FLAC 48kHz／24bit]',
    path: '/dav/Koofr/[2026.09.23]/01. 透明夜.flac',
  },
  {
    name: '06. ワールドイズマイン',
    fileName: '06. ワールドイズマイン.flac',
    album: '[Underwater] ryo - Hatsune Miku - supercell [FLAC &amp; Scans]',
    path: '/dav/Koofr/supercell/06. ワールドイズマイン.flac',
  },
  {
    name: '02 メルト 【5th Anniversary ver.】',
    fileName: '02 メルト 【5th Anniversary ver.】.flac',
    album: 'MS21-F',
    path: '/dav/Koofr/MS21-F/02 メルト.flac',
  },
];

test('filters out macOS AppleDouble files and non-audio entries', () => {
  assert.equal(isPlayableTrack(SAMPLE_RAW[0]), false);
  assert.equal(isPlayableTrack(SAMPLE_RAW[1]), true);
  assert.equal(normalizeTracks(SAMPLE_RAW).length, 5);
});

test('parses Hugging Face dataset tree entries, preserves NFD CDN URLs, and normalizes NFC display text', () => {
  const nfdIdol = 'アイト\u3099ル'; // macOS NFD decomposed kana
  const hfEntries = [
    { type: 'directory', path: 'MS21-F' },
    { type: 'file', path: '.gitattributes', size: 1500 },
    { type: 'file', path: 'MS21-F/Cover.jpg', size: 1000000 },
    { type: 'file', path: 'MS21-F/01 舞台.flac', size: 103719864 },
    {
      type: 'file',
      path: `[2023.04.12]TVアニメ『【推しの子】』OP「${nfdIdol}」／YOASOBI[FLAC 96kHz 24bit]/01. ${nfdIdol}.flac`,
      size: 94347713,
    },
    {
      type: 'file',
      path: '[Underwater] ryo - Hatsune Miku - supercell [FLAC & Scans]/06. ワールト\u3099イス\u3099マイン.flac',
      size: 30900000,
    },
    {
      type: 'file',
      path: '[Underwater] ryo - Hatsune Miku - supercell [FLAC & Scans]/Scans/cover.jpg',
      size: 3300000,
    },
  ];

  const tracks = normalizeTracks(hfEntries);
  assert.equal(tracks.length, 3);
  assert.equal(tracks[0].title, '舞台');
  assert.equal(tracks[0].artist, 'Hatsune Miku Symphony');
  assert.equal(
    tracks[0].streamUrl,
    'https://huggingface.co/datasets/tamdayne2009/my-music/resolve/main/MS21-F/01%20%E8%88%9E%E5%8F%B0.flac'
  );
  // Display title is NFC normalized while raw path keeps exact NFD bytes for CDN URL
  assert.equal(tracks[1].title, 'アイドル');
  assert.equal(tracks[1].artist, 'YOASOBI');
  assert.equal(tracks[1].quality, 'FLAC · 96kHz / 24bit');
  assert.ok(tracks[1].path.includes(nfdIdol));
  assert.equal(tracks[2].artist, 'ryo (supercell) · Hatsune Miku');
  assert.equal(tracks[2].title, 'ワールドイズマイン');
});

test('parses English metadata, HTML entities, quality, and direct HF + fallback URLs', () => {
  assert.equal(decodeHtmlEntities('FLAC &amp; Scans'), 'FLAC & Scans');
  const tracks = normalizeTracks(SAMPLE_RAW);
  assert.equal(tracks[0].title, 'STAY');
  assert.equal(tracks[0].artist, 'Selected Singles');
  assert.equal(tracks[0].streamUrl, buildStreamUrl('/dav/Koofr/01 - STAY.flac'));
  assert.match(
    tracks[0].streamUrl,
    /^https:\/\/huggingface\.co\/datasets\/tamdayne2009\/my-music\/resolve\/main\//
  );
  assert.equal(tracks[0].fallbackStreamUrl, buildFallbackStreamUrl('/dav/Koofr/01 - STAY.flac'));
  assert.equal(tracks[0].warmUrl, buildWarmUrl('/dav/Koofr/01 - STAY.flac'));
  assert.equal(tracks[1].artist, 'YOASOBI');
  assert.equal(tracks[1].quality, 'FLAC · 96kHz / 24bit');
});

test('filters tracks by title, artist, album, and collection', () => {
  const tracks = normalizeTracks(SAMPLE_RAW);
  assert.equal(filterTracks(tracks, 'yoasobi').length, 1);
  assert.equal(filterTracks(tracks, 'hatsune miku').length, 2);
  assert.equal(getCollectionFilters(tracks)[0].label, 'All');
});

test('track row icon state never shows playing state before playback starts', () => {
  assert.equal(getTrackRowIconState(true, false), 'selected-paused');
  assert.equal(getTrackRowIconState(true, true), 'playing');
  assert.equal(getTrackRowIconState(false, false), 'idle');
  assert.equal(getTrackRowIconState(false, true), 'idle');
});

test('continuous playback transitions handle repeat modes, auto-advance, and shuffle', () => {
  assert.equal(getNextTrackIndex(4, 5, 'all', null, true), 0);
  assert.equal(getNextTrackIndex(2, 5, 'one', null, true), 2);
  assert.equal(getNextTrackIndex(2, 5, 'one', null, false), 3);
  assert.equal(getNextTrackIndex(4, 5, 'off', null, true), null);

  const order = createShuffleOrder(5, 2, () => 0.5);
  assert.equal(order[0], 2);
  assert.equal(new Set(order).size, 5);

  assert.deepEqual(getPrevTrackIndex(2, 5, 'all', null, 12), {
    index: 2,
    restartOnly: true,
  });
  assert.equal(getUpcomingQueue(normalizeTracks(SAMPLE_RAW), 3, 'all', null, 10).length, 4);
  assert.equal(formatTime(65), '1:05');
  assert.equal(cycleRepeatMode('all'), 'one');
});

test('playback state guards ignore transient buffering/switch pauses and plan retries cleanly', () => {
  // Transient pause during track switch or low readyState while wanting to play -> ignored
  assert.equal(
    shouldIgnorePauseEvent({
      isSwitchingTrack: true,
      wantPlaying: true,
      ended: false,
      readyState: 4,
      seeking: false,
    }),
    true
  );
  assert.equal(
    shouldIgnorePauseEvent({
      isSwitchingTrack: false,
      wantPlaying: true,
      ended: false,
      readyState: 1,
      seeking: false,
    }),
    true
  );
  // Genuine user/OS pause when readyState >= 3 -> respected
  assert.equal(
    shouldIgnorePauseEvent({
      isSwitchingTrack: false,
      wantPlaying: true,
      ended: false,
      readyState: 4,
      seeking: false,
    }),
    false
  );

  // Recovery plan escalates and uses fallback proxy on final retry
  const r1 = getRecoveryPlan(0);
  assert.equal(r1.shouldRetry, true);
  assert.equal(r1.useFallbackProxy, false);
  const rLast = getRecoveryPlan(MAX_PLAYBACK_RETRIES - 1);
  assert.equal(rLast.shouldRetry, true);
  assert.equal(rLast.useFallbackProxy, true);
  const rDone = getRecoveryPlan(MAX_PLAYBACK_RETRIES);
  assert.equal(rDone.shouldRetry, false);

  assert.equal(
    buildRetryStreamUrl('https://example.com/api/stream?path=%2Fdav%2Fa.flac', 2),
    'https://example.com/api/stream?path=%2Fdav%2Fa.flac&retry=2'
  );

  const mockRanges = {
    length: 2,
    start: (i: number) => (i === 0 ? 0 : 40),
    end: (i: number) => (i === 0 ? 18 : 75),
  };
  assert.equal(resolveBufferedEnd(mockRanges, 10), 18);
  assert.equal(resolveBufferedEnd(mockRanges, 42), 75);
});

test('capped byte ranges and progressive buffer cache enforce safe chunk sizes', async () => {
  assert.equal(isValidMusicPath('/dav/Koofr/01 - STAY.flac'), true);
  assert.equal(isValidMusicPath('/dav/Koofr/../secret'), false);
  assert.deepEqual(parseByteRange('bytes=0-1023', 5000), { start: 0, end: 1023 });
  assert.deepEqual(parseByteRange('bytes=-500', 5000), { start: 4500, end: 4999 });

  // Open-ended 300 MB Range request is capped strictly to 4 MiB on fallback proxy
  const fourMiB = 4 * 1024 * 1024;
  const openEnded = parseByteRange('bytes=0-', 308_704_127);
  assert.deepEqual(capByteRange(openEnded, 308_704_127, fourMiB), {
    start: 0,
    end: fourMiB - 1,
  });

  const buf = new ProgressiveTrackBuffer();
  buf.setMetadata(10, 'audio/flac');
  buf.append(new Uint8Array([10, 11, 12, 13]));
  buf.append(new Uint8Array([14, 15, 16, 17, 18, 19]));
  buf.finish();

  assert.equal(buf.bufferedBytes, 10);
  assert.deepEqual(Array.from(buf.readSlice(2, 6)), [12, 13, 14, 15, 16]);

  const cache = new ProgressiveTrackCache(12);
  const buf2 = new ProgressiveTrackBuffer();
  buf2.setMetadata(8, 'audio/flac');
  buf2.append(new Uint8Array(8));
  buf2.finish();

  cache.set('track1', buf);
  cache.set('track2', buf2);
  assert.equal(cache.get('track1'), undefined);
  assert.equal(cache.get('track2')?.bufferedBytes, 8);
});

test('auto-scan pagination parser and live catalog reconciliation preserve active playback across updates', () => {
  assert.equal(
    parseNextLinkHeader(
      '<https://huggingface.co/api/datasets/tamdayne2009/my-music/tree/main?recursive=true&cursor=abc>; rel="next", <https://huggingface.co/last>; rel="last"'
    ),
    'https://huggingface.co/api/datasets/tamdayne2009/my-music/tree/main?recursive=true&cursor=abc'
  );
  assert.equal(parseNextLinkHeader('<https://huggingface.co/prev>; rel="prev"'), null);
  assert.match(buildLiveCatalogUrl('https://huggingface.co/api/tree?recursive=true', true), /&_t=\d+$/);

  const initial = normalizeTracks([
    { type: 'file', path: 'Disc 1/1.01 Future Overture.flac' },
    { type: 'file', path: 'MS21-F/01 舞台.flac' },
    { type: 'file', path: 'MS21-F/02 メルト.flac' },
  ]);

  // Disc-prefixed track numbers stripped cleanly & custom folders get their own collection tab
  assert.equal(initial[0].title, 'Future Overture');
  assert.equal(initial[0].trackNumber, '01');
  assert.equal(initial[0].collectionLabel, 'Disc 1');

  // Stable path-based IDs
  assert.equal(initial[1].id, 'MS21-F/01 舞台.flac');

  // Unchanged scan -> no state churn
  const unchanged = reconcileTrackCatalog(initial, initial, initial[2].path, false, null);
  assert.equal(unchanged.hasChanges, false);
  assert.equal(unchanged.addedCount, 0);
  assert.equal(unchanged.currentIndex, 2);

  // New track uploaded at the start of the repo -> active track index shifts cleanly from 2 to 3
  const updated = normalizeTracks([
    { type: 'file', path: 'AAA New Single/01 New Song.flac' },
    { type: 'file', path: 'Disc 1/1.01 Future Overture.flac' },
    { type: 'file', path: 'MS21-F/01 舞台.flac' },
    { type: 'file', path: 'MS21-F/02 メルト.flac' },
  ]);
  const withAdded = reconcileTrackCatalog(
    initial,
    updated,
    initial[2].path,
    true,
    [2, 0, 1],
    () => 0.4
  );
  assert.equal(withAdded.hasChanges, true);
  assert.equal(withAdded.addedCount, 1);
  assert.equal(withAdded.removedCount, 0);
  assert.equal(withAdded.currentIndex, 3);
  assert.equal(withAdded.tracks[withAdded.currentIndex].path, 'MS21-F/02 メルト.flac');
  assert.equal(withAdded.shuffleOrder?.[0], 3);
  assert.equal(withAdded.shuffleOrder?.length, 4);

  // Active track deleted -> safely falls back to index 0
  const withRemoved = reconcileTrackCatalog(
    updated,
    updated.slice(0, 3),
    'MS21-F/02 メルト.flac',
    false,
    null
  );
  assert.equal(withRemoved.hasChanges, true);
  assert.equal(withRemoved.removedCount, 1);
  assert.equal(withRemoved.currentIndex, 0);
});

