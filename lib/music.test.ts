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
  AlacBlobCache,
  buildMp4FreeBoxHeader,
  buildPcmWavHeader,
  computeContiguousEnd,
  computeSafePartialSamples,
  downconvert24To16Pcm,
  extractEssentialMoovBox,
  isM4aOrAlacPath,
  parseContentRangeHeader,
  parseTopLevelMp4Boxes,
  planByteRangeSlices,
  supportsByteRangeRequests,
} from './alac-wav';
import {
  capByteRange,
  isValidMusicPath,
  parseByteRange,
  ProgressiveTrackBuffer,
  ProgressiveTrackCache,
} from './stream-cache';
import {
  buildWaveContour,
  computeBandMetrics,
  extractFrequencyBands,
  hannWindow,
  smoothValues,
} from './audio-visualizer';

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

test('ALAC WAV header builder, 24-bit PCM conversion, and LRU Blob URL cache work cleanly', () => {
  assert.equal(isM4aOrAlacPath('01 - Time (Alan Walker Remix).m4a'), true);
  assert.equal(isM4aOrAlacPath('Track.ALAC'), true);
  assert.equal(isM4aOrAlacPath('01 - STAY.flac'), false);

  const header = buildPcmWavHeader({
    sampleRate: 44100,
    channels: 2,
    bitsPerSample: 24,
    pcmByteLength: 600,
  });
  assert.equal(header.byteLength, 44);
  const view = new DataView(header.buffer);
  assert.equal(String.fromCharCode(...header.slice(0, 4)), 'RIFF');
  assert.equal(view.getUint32(4, true), 636);
  assert.equal(String.fromCharCode(...header.slice(8, 12)), 'WAVE');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 2); // Stereo
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 44100 * 6); // byteRate
  assert.equal(view.getUint16(32, true), 6); // blockAlign
  assert.equal(view.getUint16(34, true), 24); // bitsPerSample
  assert.equal(view.getUint32(40, true), 600); // dataSize

  const pcm16 = downconvert24To16Pcm(new Uint8Array([0x11, 0x22, 0x33, 0xaa, 0xbb, 0xcc]));
  assert.deepEqual(Array.from(pcm16), [0x22, 0x33, 0xbb, 0xcc]);

  const revoked: string[] = [];
  const cache = new AlacBlobCache(2, (url) => revoked.push(url));
  cache.set('a', {
    blobUrl: 'blob:a',
    sampleRate: 44100,
    channels: 2,
    bits: 24,
    duration: 100,
    decodedDuration: 100,
    isPartial: false,
  });
  cache.set('b', {
    blobUrl: 'blob:b',
    sampleRate: 44100,
    channels: 2,
    bits: 24,
    duration: 100,
    decodedDuration: 100,
    isPartial: false,
  });
  assert.equal(cache.get('a')?.blobUrl, 'blob:a'); // touch 'a' so 'b' becomes LRU
  cache.set('c', {
    blobUrl: 'blob:c',
    sampleRate: 44100,
    channels: 2,
    bits: 24,
    duration: 100,
    decodedDuration: 100,
    isPartial: false,
  });
  assert.deepEqual(revoked, ['blob:b']);
  assert.equal(cache.size, 2);
  cache.clear();
  assert.equal(cache.size, 0);
  assert.deepEqual(revoked, ['blob:b', 'blob:a', 'blob:c']);
});

test('ALAC Range header validation, MP4 box parser, chunk planner, and safe partial sample window work cleanly', () => {
  assert.deepEqual(parseContentRangeHeader('bytes 0-65535/43517369'), {
    start: 0,
    end: 65535,
    total: 43517369,
  });
  assert.equal(parseContentRangeHeader('bytes */43517369'), null);
  assert.equal(parseContentRangeHeader(null), null);

  assert.equal(supportsByteRangeRequests(206, 'bytes', 'bytes 0-65535/43517369'), true);
  assert.equal(supportsByteRangeRequests(200, 'bytes', null), true);
  assert.equal(supportsByteRangeRequests(200, 'none', null), false);
  assert.equal(supportsByteRangeRequests(200, null, null), false);

  // Build top-level MP4 boxes: ftyp (24B), mdat (64-bit extended size = 100000B), trailing moov
  const makeBox = (type: string, payload: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + payload.byteLength);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, out.byteLength, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payload, 8);
    return out;
  };
  const concat = (...parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) {
      out.set(p, offset);
      offset += p.byteLength;
    }
    return out;
  };

  const headBuf = new Uint8Array(40);
  const headDv = new DataView(headBuf.buffer);
  // Box 1: ftyp, size 24 at offset 0
  headDv.setUint32(0, 24, false);
  headBuf.set([0x66, 0x74, 0x79, 0x70], 4);
  // Box 2: mdat, 64-bit extended size (size32=1, size64=100000) at offset 24
  headDv.setUint32(24, 1, false);
  headBuf.set([0x6d, 0x64, 0x61, 0x74], 28);
  headDv.setUint32(32, 0, false);
  headDv.setUint32(36, 100_000, false);

  const boxes = parseTopLevelMp4Boxes(headBuf, 105_024);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].type, 'ftyp');
  assert.equal(boxes[0].offset, 0);
  assert.equal(boxes[0].size, 24);
  assert.equal(boxes[1].type, 'mdat');
  assert.equal(boxes[1].offset, 24);
  assert.equal(boxes[1].size, 100_000);
  assert.equal(boxes[1].end, 100_024);

  // Chunk planner produces inclusive byte ranges covering [start, endExclusive)
  assert.deepEqual(planByteRangeSlices(100, 350, 100), [
    { start: 100, end: 199 },
    { start: 200, end: 299 },
    { start: 300, end: 349 },
  ]);
  assert.deepEqual(planByteRangeSlices(500, 500, 100), []);

  // Synthetic moov with ALAC stsd + 3 chunks of 2 packets each (4096 samples/packet):
  // Chunk 1 at offset 1000, Chunk 2 at offset 5000, Chunk 3 at offset 9000.
  // If readyMdatEnd = 8500, chunks 1 and 2 are fully inside, while chunk 2 ends at 9000 (> 8500),
  // so only chunk 1 (2 packets = 8192 samples) is guaranteed strictly below readyMdatEnd!
  const stsdPayload = new Uint8Array(16);
  stsdPayload.set([0x61, 0x6c, 0x61, 0x63], 12); // 'alac' marker
  const sttsPayload = new Uint8Array(16);
  new DataView(sttsPayload.buffer).setUint32(4, 1, false); // entryCount = 1
  new DataView(sttsPayload.buffer).setUint32(8, 6, false); // 6 packets
  new DataView(sttsPayload.buffer).setUint32(12, 4096, false); // 4096 samples/packet
  const stscPayload = new Uint8Array(20);
  new DataView(stscPayload.buffer).setUint32(4, 1, false); // entryCount = 1
  new DataView(stscPayload.buffer).setUint32(8, 1, false); // firstChunk = 1
  new DataView(stscPayload.buffer).setUint32(12, 2, false); // samplesPerChunk = 2
  new DataView(stscPayload.buffer).setUint32(16, 1, false); // descIndex = 1
  const stcoPayload = new Uint8Array(20);
  new DataView(stcoPayload.buffer).setUint32(4, 3, false); // 3 chunks
  new DataView(stcoPayload.buffer).setUint32(8, 1000, false);
  new DataView(stcoPayload.buffer).setUint32(12, 5000, false);
  new DataView(stcoPayload.buffer).setUint32(16, 9000, false);

  const stbl = makeBox(
    'stbl',
    concat(
      makeBox('stsd', stsdPayload),
      makeBox('stts', sttsPayload),
      makeBox('stsc', stscPayload),
      makeBox('stco', stcoPayload)
    )
  );
  const moov = makeBox('moov', makeBox('trak', makeBox('mdia', makeBox('minf', stbl))));

  assert.equal(computeSafePartialSamples(moov, 8500), 8192);
  assert.equal(computeSafePartialSamples(moov, 9000), 16384);
  assert.equal(computeSafePartialSamples(moov, 1500), 0);

  // Test moov artwork stripping: mvhd + trak(alac) + huge 3MB trailing udta truncated in prefix
  const mvhd = makeBox('mvhd', new Uint8Array(100));
  const trak = makeBox('trak', makeBox('mdia', makeBox('minf', stbl)));
  const fakeUdtaSize = 3_000_000;
  const udtaHeaderOnly = new Uint8Array(16);
  new DataView(udtaHeaderOnly.buffer).setUint32(0, fakeUdtaSize, false);
  udtaHeaderOnly.set([0x75, 0x64, 0x74, 0x61], 4); // 'udta'
  const expectedFullMoovSize = 8 + mvhd.byteLength + trak.byteLength + fakeUdtaSize;
  const moovPrefix = new Uint8Array(8 + mvhd.byteLength + trak.byteLength + udtaHeaderOnly.byteLength);
  new DataView(moovPrefix.buffer).setUint32(0, expectedFullMoovSize, false);
  moovPrefix.set([0x6d, 0x6f, 0x6f, 0x76], 4); // 'moov'
  moovPrefix.set(mvhd, 8);
  moovPrefix.set(trak, 8 + mvhd.byteLength);
  moovPrefix.set(udtaHeaderOnly, 8 + mvhd.byteLength + trak.byteLength);

  const trimmed = extractEssentialMoovBox(moovPrefix, expectedFullMoovSize);
  assert.equal(trimmed.isComplete, true);
  assert.equal(trimmed.hasAlacCodec, true);
  assert.equal(trimmed.trimmedMoov?.byteLength, 8 + mvhd.byteLength + trak.byteLength);
  assert.equal(computeSafePartialSamples(trimmed.trimmedMoov!, 9000), 16384);

  // Verify non-ALAC (AAC) moov is identified cleanly for instant native <audio> fallback
  const aacStsdPayload = new Uint8Array(16);
  aacStsdPayload.set([0x6d, 0x70, 0x34, 0x61], 12); // 'mp4a'
  const aacTrak = makeBox('trak', makeBox('mdia', makeBox('minf', makeBox('stbl', makeBox('stsd', aacStsdPayload)))));
  const aacMoov = makeBox('moov', concat(mvhd, aacTrak));
  const aacRes = extractEssentialMoovBox(aacMoov, aacMoov.byteLength);
  assert.equal(aacRes.isComplete, true);
  assert.equal(aacRes.hasAlacCodec, false);

  // Verify free-box padding header and out-of-order contiguous frontier calculation
  const freeHdr = buildMp4FreeBoxHeader(1024);
  assert.ok(freeHdr);
  assert.equal(new DataView(freeHdr.buffer).getUint32(0, false), 1024);
  assert.equal(String.fromCharCode(...freeHdr.slice(4, 8)), 'free');

  assert.equal(
    computeContiguousEnd(1000, [
      { start: 3000, endExclusive: 4000 },
      { start: 1000, endExclusive: 2000 },
    ]),
    2000
  );
  assert.equal(
    computeContiguousEnd(1000, [
      { start: 3000, endExclusive: 4000 },
      { start: 2000, endExclusive: 3000 },
      { start: 1000, endExclusive: 2000 },
    ]),
    4000
  );
});

test('audio visualizer FFT band mapping, metrics, Hann window, smoothing, and wave contours stay bounded and responsive', () => {
  // Hann window tapers cleanly to 0 at edges and peaks at 1 in center
  assert.equal(Number(hannWindow(0).toFixed(6)), 0);
  assert.equal(Number(hannWindow(0.5).toFixed(6)), 1);
  assert.equal(Number(hannWindow(1).toFixed(6)), 0);

  // Silent FFT -> zero bands and zero metrics
  const silence = new Uint8Array(128);
  const silentBands = extractFrequencyBands(silence, 32);
  assert.equal(silentBands.length, 32);
  assert.ok(silentBands.every((v) => v === 0));
  assert.deepEqual(computeBandMetrics(silence), { bass: 0, mid: 0, treble: 0, overall: 0 });

  // Bass-heavy FFT -> bass metric exceeds treble metric and overall > 0
  const bassHeavy = new Uint8Array(128);
  for (let i = 0; i < 16; i += 1) bassHeavy[i] = 240;
  for (let i = 16; i < 64; i += 1) bassHeavy[i] = 120;
  for (let i = 64; i < 128; i += 1) bassHeavy[i] = 30;
  const metrics = computeBandMetrics(bassHeavy);
  assert.ok(metrics.bass > metrics.mid && metrics.mid > metrics.treble);
  assert.ok(metrics.overall > 0.4 && metrics.overall <= 1);

  const activeBands = extractFrequencyBands(bassHeavy, 24);
  assert.equal(activeBands.length, 24);
  assert.ok(activeBands[0] > activeBands[23]);

  // Asymmetric attack/release smoothing rises faster than it decays
  const rising = smoothValues([0, 0], [1, 1], 0.4, 0.1);
  const falling = smoothValues([1, 1], [0, 0], 0.4, 0.1);
  assert.equal(Number(rising[0].toFixed(2)), 0.4);
  assert.equal(Number(falling[0].toFixed(2)), 0.9);

  // Wave contour pins edges strictly to centerY and displaces center upward/downward by polarity
  const upper = buildWaveContour(activeBands, 400, 80, 0.5, 1, 1);
  const lower = buildWaveContour(activeBands, 400, 80, 0.5, 1, -1);
  assert.equal(upper.length, 24);
  assert.equal(upper[0].x, 0);
  assert.equal(upper[0].y, 40);
  assert.equal(upper[23].x, 400);
  assert.equal(upper[23].y, 40);
  assert.ok(upper[12].y < 40);
  assert.ok(lower[12].y > 40);
});


