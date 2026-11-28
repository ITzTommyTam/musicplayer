'use client';

import { AlertCircle, RefreshCw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  browserSupportsNativeAlac,
  clearAlacCache,
  decodeAlacTrackToBlobUrl,
  evictCachedAlacEntry,
  getCachedAlacEntry,
  predecodeAlacTrack,
  warmAlacWorker,
} from '@/lib/alac-client';
import { isM4aOrAlacPath } from '@/lib/alac-wav';
import { ensureAudioAnalyser } from '@/lib/audio-analyser';
import {
  AUTO_SCAN_INTERVAL_MS,
  createShuffleOrder,
  cycleRepeatMode,
  fetchLiveMusicCatalog,
  filterTracks,
  FOCUS_RESCAN_COOLDOWN_MS,
  getCollectionFilters,
  getNextTrackIndex,
  getPrevTrackIndex,
  getUpcomingQueue,
  reconcileTrackCatalog,
  type RepeatMode,
  type Track,
} from '@/lib/music';
import {
  BUFFER_INDICATOR_DELAY_MS,
  buildRetryStreamUrl,
  getRecoveryPlan,
  resolveBufferedEnd,
  SEEK_STALL_RECOVERY_MS,
  shouldIgnorePauseEvent,
  STALL_RECOVERY_MS,
} from '@/lib/playback-state';
import { AmbientBackdrop } from './AmbientBackdrop';
import { BottomDock, type AppView } from './BottomDock';
import { FocusStage } from './FocusStage';
import { NowPlayingCard } from './NowPlayingCard';
import { QueueView } from './QueueView';
import { TrackList } from './TrackList';

interface MusicPlayerAppProps {
  initialTracks: Track[];
  initialError: string | null;
}

export function MusicPlayerApp({
  initialTracks,
  initialError,
}: MusicPlayerAppProps) {
  const [tracks, setTracks] = useState<Track[]>(initialTracks);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [currentIndex, setCurrentIndex] = useState<number>(
    initialTracks.length > 0 ? 0 : -1
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [shuffleOrder, setShuffleOrder] = useState<number[] | null>(null);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [history, setHistory] = useState<Track[]>([]);

  const [activeView, setActiveView] = useState<AppView>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCollection, setSelectedCollection] = useState('all');
  const [hudMessage, setHudMessage] = useState<string | null>(null);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preloadAudioRef = useRef<HTMLAudioElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallWatchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Playback state machine refs (prevents stale promises & transient pause glitches)
  const wantPlayingRef = useRef(false);
  const isSwitchingTrackRef = useRef(false);
  const playTokenRef = useRef(0);
  const retryCountRef = useRef(0);
  const lastGoodTimeRef = useRef(0);
  const lastObservedTimeRef = useRef(0);
  const pendingSeekTargetRef = useRef<number | null>(null);
  const pendingSeekOnLoadedRef = useRef<number | null>(null);
  const activeTrackRef = useRef<Track | null>(null);
  const tracksRef = useRef<Track[]>(initialTracks);
  const isShuffleRef = useRef(false);
  const shuffleOrderRef = useRef<number[] | null>(null);
  const syncInFlightRef = useRef(false);
  const lastSyncTimestampRef = useRef(0);
  const alacAbortControllerRef = useRef<AbortController | null>(null);
  const alacSessionTokenRef = useRef(0);
  const isDecodingAlacRef = useRef(false);
  const alacAttemptedTrackIdRef = useRef<string | null>(null);
  const knownAlacTrackIdsRef = useRef<Set<string>>(new Set());
  const knownNativeM4aTrackIdsRef = useRef<Set<string>>(new Set());
  const alacFullDurationRef = useRef<number | null>(null);
  const activePartialBlobUrlRef = useRef<string | null>(null);

  const currentTrack =
    currentIndex >= 0 && currentIndex < tracks.length ? tracks[currentIndex] : null;

  useEffect(() => {
    activeTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(() => {
    isShuffleRef.current = isShuffle;
  }, [isShuffle]);

  useEffect(() => {
    shuffleOrderRef.current = shuffleOrder;
  }, [shuffleOrder]);

  const collections = useMemo(() => getCollectionFilters(tracks), [tracks]);
  const filteredTracks = useMemo(
    () => filterTracks(tracks, searchQuery, selectedCollection),
    [tracks, searchQuery, selectedCollection]
  );

  const upcomingQueue = useMemo(
    () => getUpcomingQueue(tracks, currentIndex, repeatMode, shuffleOrder, 20),
    [tracks, currentIndex, repeatMode, shuffleOrder]
  );

  const nextTrack = upcomingQueue.length > 0 ? upcomingQueue[0].track : null;

  const showHud = useCallback((message: string) => {
    setHudMessage(message);
    if (hudTimerRef.current) {
      clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = setTimeout(() => {
      setHudMessage(null);
    }, 1400);
  }, []);

  const clearRecoveryTimers = useCallback(() => {
    if (bufferIndicatorTimerRef.current) {
      clearTimeout(bufferIndicatorTimerRef.current);
      bufferIndicatorTimerRef.current = null;
    }
    if (stallWatchdogTimerRef.current) {
      clearTimeout(stallWatchdogTimerRef.current);
      stallWatchdogTimerRef.current = null;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const setBufferingDeferred = useCallback((immediate: boolean) => {
    if (!wantPlayingRef.current) return;
    if (immediate) {
      if (bufferIndicatorTimerRef.current) {
        clearTimeout(bufferIndicatorTimerRef.current);
        bufferIndicatorTimerRef.current = null;
      }
      setIsBuffering(true);
      return;
    }
    if (bufferIndicatorTimerRef.current) return;
    bufferIndicatorTimerRef.current = setTimeout(() => {
      bufferIndicatorTimerRef.current = null;
      if (wantPlayingRef.current) {
        setIsBuffering(true);
      }
    }, BUFFER_INDICATOR_DELAY_MS);
  }, []);

  const clearBufferingNow = useCallback(() => {
    if (bufferIndicatorTimerRef.current) {
      clearTimeout(bufferIndicatorTimerRef.current);
      bufferIndicatorTimerRef.current = null;
    }
    if (stallWatchdogTimerRef.current) {
      clearTimeout(stallWatchdogTimerRef.current);
      stallWatchdogTimerRef.current = null;
    }
    setIsBuffering(false);
  }, []);

  const revokePartialBlobUrl = useCallback((url?: string | null) => {
    const target = url ?? activePartialBlobUrlRef.current;
    if (!target) return;
    if (target === activePartialBlobUrlRef.current) {
      activePartialBlobUrlRef.current = null;
    }
    try {
      URL.revokeObjectURL(target);
    } catch {
      // ignore invalid or already-revoked URL
    }
  }, []);

  const abortAlacDecode = useCallback(() => {
    alacSessionTokenRef.current += 1;
    if (alacAbortControllerRef.current) {
      alacAbortControllerRef.current.abort();
      alacAbortControllerRef.current = null;
    }
    isDecodingAlacRef.current = false;
    alacFullDurationRef.current = null;
    revokePartialBlobUrl();
  }, [revokePartialBlobUrl]);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      if (seekDebounceTimerRef.current) clearTimeout(seekDebounceTimerRef.current);
      clearRecoveryTimers();
      abortAlacDecode();
      clearAlacCache();
    };
  }, [abortAlacDecode, clearRecoveryTimers]);

  const updateBufferedProgress = useCallback((audio: HTMLAudioElement) => {
    try {
      setBufferedTime(resolveBufferedEnd(audio.buffered, audio.currentTime));
    } catch {
      // ignore invalid range reads
    }
  }, []);

  // Intentionally do NOT fire background full-track fetches on row hover:
  // Koofr WebDAV throttles concurrent downloads, so keeping 100% of bandwidth
  // dedicated to the actively playing track prevents mid-song buffering stalls.
  const warmTrack = useCallback((_track: Track | null) => {
    // no-op: active playback gets exclusive Worker/Koofr bandwidth
  }, []);

  // Pre-warm the ALAC WebAssembly worker on mount so the first `.m4a` click has zero worker cold-start lag
  useEffect(() => {
    const timer = window.setTimeout(() => {
      warmAlacWorker();
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);

  // Preload the upcoming Next track during the final 35 seconds of the current track:
  // - For `.m4a` ALAC tracks on non-Safari browsers: silently pre-decode into the 5-track LRU Blob cache (0 ms next transition!)
  // - For FLAC/AAC tracks: preload metadata via the lightweight hidden <audio> element
  useEffect(() => {
    if (
      !nextTrack ||
      !isPlaying ||
      duration <= 0 ||
      duration - currentTime > 35 ||
      bufferedTime < currentTime + 15
    ) {
      return;
    }

    if (
      isM4aOrAlacPath(nextTrack.fileName) &&
      !browserSupportsNativeAlac() &&
      !knownNativeM4aTrackIdsRef.current.has(nextTrack.id)
    ) {
      predecodeAlacTrack(nextTrack.id, nextTrack.streamUrl);
      return;
    }

    const preloader = preloadAudioRef.current;
    if (!preloader) return;
    if (preloader.dataset.trackId !== nextTrack.id) {
      preloader.dataset.trackId = nextTrack.id;
      preloader.src = nextTrack.streamUrl;
      preloader.load();
    }
  }, [bufferedTime, currentTime, duration, isPlaying, nextTrack]);

  // Attach initial track metadata on mount without starting playback
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (!audio.dataset.trackId) {
      audio.dataset.trackId = currentTrack.id;
      audio.src = currentTrack.streamUrl;
    }
  }, [currentTrack]);

  const triggerRecoveryRef = useRef<((reason: 'stall' | 'error') => void) | null>(null);
  const startAlacDecodeRef = useRef<((track: Track, resumeAt?: number | null) => void) | null>(
    null
  );

  const armStallWatchdog = useCallback((isSeeking = false) => {
    if (!wantPlayingRef.current) return;
    if (stallWatchdogTimerRef.current) {
      clearTimeout(stallWatchdogTimerRef.current);
    }
    const snapshotTime = audioRef.current?.currentTime ?? lastGoodTimeRef.current;
    const timeoutMs = isSeeking ? SEEK_STALL_RECOVERY_MS : STALL_RECOVERY_MS;
    stallWatchdogTimerRef.current = setTimeout(() => {
      stallWatchdogTimerRef.current = null;
      const audio = audioRef.current;
      if (!audio || !wantPlayingRef.current || isDecodingAlacRef.current) return;
      const progressed = Math.abs(audio.currentTime - snapshotTime) > 0.15;
      if (!progressed && !audio.ended) {
        triggerRecoveryRef.current?.('stall');
      }
    }, timeoutMs);
  }, []);

  const executePlay = useCallback(
    (
      track: Track,
      options: {
        forceReload?: boolean;
        overrideUrl?: string;
        resumeAt?: number | null;
        preserveRetries?: boolean;
        isDecodedAlac?: boolean;
        keepAlacDecodeAlive?: boolean;
        silentUpgrade?: boolean;
      } = {}
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      // Unlock / attach the singleton AudioContext AnalyserNode inside the user playback gesture
      const liveAnalyser = ensureAudioAnalyser(audio);
      if (liveAnalyser) {
        setAnalyserNode((prev) => (prev === liveAnalyser ? prev : liveAnalyser));
      }

      if (seekDebounceTimerRef.current) {
        clearTimeout(seekDebounceTimerRef.current);
        seekDebounceTimerRef.current = null;
        pendingSeekTargetRef.current = null;
      }
      clearRecoveryTimers();
      if (!options.keepAlacDecodeAlive) {
        abortAlacDecode();
      }

      if (!options.preserveRetries) {
        retryCountRef.current = 0;
      }
      if (!options.isDecodedAlac && alacAttemptedTrackIdRef.current !== track.id) {
        alacAttemptedTrackIdRef.current = null;
      }

      // Fast path for `.m4a` tracks on browsers without native ALAC (Chrome/Edge/Firefox):
      // 1) Reuse cached decoded WAV Blob URL immediately (0 ms start!)
      // 2) Go STRAIGHT to the Range-backed ALAC probe/decoder instead of wasting 3-4 seconds
      //    waiting for native <audio> to download and fail with MEDIA_ERR_SRC_NOT_SUPPORTED.
      //    If the file turns out to be native AAC (`not-alac`), it falls back to <audio> in < 0.5s.
      let resolvedUrl = options.overrideUrl ?? track.streamUrl;
      let usingDecodedAlac = Boolean(options.isDecodedAlac);

      if (!options.overrideUrl && isM4aOrAlacPath(track.fileName) && !browserSupportsNativeAlac()) {
        const cached = getCachedAlacEntry(track.id);
        if (cached) {
          resolvedUrl = cached.blobUrl;
          usingDecodedAlac = true;
        } else if (!knownNativeM4aTrackIdsRef.current.has(track.id)) {
          startAlacDecodeRef.current?.(track, options.resumeAt ?? null);
          return;
        }
      }

      const token = ++playTokenRef.current;
      wantPlayingRef.current = true;

      setAudioError(null);
      setHasStarted(true);
      setIsPlaying(true);

      const needsSourceChange =
        options.forceReload ||
        usingDecodedAlac !== audio.src.startsWith('blob:') ||
        audio.dataset.trackId !== track.id ||
        !audio.src;

      if (needsSourceChange) {
        isSwitchingTrackRef.current = true;
        if (options.resumeAt !== undefined && options.resumeAt !== null && options.resumeAt > 0.5) {
          pendingSeekOnLoadedRef.current = options.resumeAt;
        } else {
          pendingSeekOnLoadedRef.current = null;
        }
        if (!options.silentUpgrade) {
          setBufferingDeferred(true);
        }
        audio.dataset.trackId = track.id;
        audio.src = resolvedUrl;
        audio.load();
      } else if (audio.readyState < 3 && !options.silentUpgrade) {
        setBufferingDeferred(false);
      }

      armStallWatchdog();

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            if (playTokenRef.current !== token) return;
            isSwitchingTrackRef.current = false;
            if (wantPlayingRef.current) {
              setIsPlaying(true);
              if (audio.readyState >= 3) {
                clearBufferingNow();
              }
            }
          })
          .catch((err) => {
            if (playTokenRef.current !== token) return;
            isSwitchingTrackRef.current = false;
            // AbortError occurs when a rapid track switch or reload supersedes this play()
            if (err && err.name === 'AbortError') return;
            if (err && err.name === 'NotAllowedError') {
              wantPlayingRef.current = false;
              setIsPlaying(false);
              clearBufferingNow();
              return;
            }
            // Genuine stream/codec failure -> trigger automatic ALAC decode or network recovery
            triggerRecoveryRef.current?.('error');
          });
      }
    },
    [abortAlacDecode, armStallWatchdog, clearBufferingNow, clearRecoveryTimers, setBufferingDeferred]
  );

  // Off-main-thread WebAssembly ALAC decoder for browsers without native ALAC support.
  // Uses HTTP Range partial fetching to start decoding and playing early before the full file finishes downloading.
  useEffect(() => {
    startAlacDecodeRef.current = (track, resumeAt = null) => {
      abortAlacDecode();
      clearRecoveryTimers();

      const controller = new AbortController();
      alacAbortControllerRef.current = controller;
      isDecodingAlacRef.current = true;
      alacAttemptedTrackIdRef.current = track.id;

      const sessionToken = ++alacSessionTokenRef.current;
      playTokenRef.current += 1;
      wantPlayingRef.current = true;
      isSwitchingTrackRef.current = true;

      setAudioError(null);
      setHasStarted(true);
      setIsPlaying(true);
      setBufferingDeferred(true);

      void decodeAlacTrackToBlobUrl(track.id, track.streamUrl, {
        signal: controller.signal,
        onPartialReady: (partialEntry) => {
          if (
            controller.signal.aborted ||
            alacSessionTokenRef.current !== sessionToken ||
            !wantPlayingRef.current ||
            activeTrackRef.current?.id !== track.id
          ) {
            revokePartialBlobUrl(partialEntry.blobUrl);
            return;
          }

          knownAlacTrackIdsRef.current.add(track.id);
          alacFullDurationRef.current = partialEntry.duration;
          setDuration(partialEntry.duration);
          setBufferedTime(partialEntry.decodedDuration);

          const requestedStart = pendingSeekOnLoadedRef.current ?? resumeAt ?? 0;
          if (requestedStart > Math.max(0, partialEntry.decodedDuration - 1)) {
            // Requested seek position lies past the initial partial chunk; wait for full decode.
            revokePartialBlobUrl(partialEntry.blobUrl);
            return;
          }

          revokePartialBlobUrl();
          activePartialBlobUrlRef.current = partialEntry.blobUrl;

          executePlay(track, {
            forceReload: true,
            overrideUrl: partialEntry.blobUrl,
            resumeAt: requestedStart > 0.5 ? requestedStart : null,
            isDecodedAlac: true,
            keepAlacDecodeAlive: true,
          });
        },
      }).then((outcome) => {
        if (
          controller.signal.aborted ||
          alacSessionTokenRef.current !== sessionToken ||
          activeTrackRef.current?.id !== track.id
        ) {
          return;
        }

        isDecodingAlacRef.current = false;
        alacAbortControllerRef.current = null;
        alacFullDurationRef.current = null;

        if (outcome.kind === 'decoded') {
          knownAlacTrackIdsRef.current.add(track.id);
          const audio = audioRef.current;
          const oldPartialUrl = activePartialBlobUrlRef.current;
          activePartialBlobUrlRef.current = null;

          const upgradeResumeAt =
            pendingSeekOnLoadedRef.current ??
            (oldPartialUrl && audio
              ? audio.ended
                ? Math.max(0, (audio.duration || lastGoodTimeRef.current) - 0.05)
                : audio.currentTime > 0.1
                  ? audio.currentTime
                  : resumeAt
              : resumeAt);

          if (wantPlayingRef.current) {
            executePlay(track, {
              forceReload: true,
              overrideUrl: outcome.entry.blobUrl,
              resumeAt: upgradeResumeAt,
              isDecodedAlac: true,
              keepAlacDecodeAlive: true,
              silentUpgrade: Boolean(oldPartialUrl && !audio?.ended),
            });
          } else if (audio && oldPartialUrl) {
            audio.dataset.trackId = track.id;
            if (upgradeResumeAt && upgradeResumeAt > 0.5) {
              pendingSeekOnLoadedRef.current = upgradeResumeAt;
            }
            audio.src = outcome.entry.blobUrl;
            audio.load();
          }

          if (oldPartialUrl) {
            window.setTimeout(() => revokePartialBlobUrl(oldPartialUrl), 500);
          }
          return;
        }

        revokePartialBlobUrl();

        if (outcome.kind === 'aborted' || !wantPlayingRef.current) {
          return;
        }

        // If this `.m4a` is standard AAC rather than ALAC, play it natively via <audio> immediately!
        if (outcome.kind === 'not-alac') {
          knownNativeM4aTrackIdsRef.current.add(track.id);
          executePlay(track, {
            forceReload: true,
            overrideUrl: track.streamUrl,
            resumeAt,
          });
          return;
        }

        wantPlayingRef.current = false;
        isSwitchingTrackRef.current = false;
        clearRecoveryTimers();
        setIsBuffering(false);
        setIsPlaying(false);
        setAudioError(
          'Unable to decode this Apple Lossless track. Click Retry to try again.'
        );
      });
    };
  }, [abortAlacDecode, clearRecoveryTimers, executePlay, revokePartialBlobUrl, setBufferingDeferred]);

  // Automatic stall & error recovery: decodes ALAC (.m4a) via WebAssembly on Chrome/Edge/Firefox,
  // and retries transient network interruptions cleanly before showing an error state.
  useEffect(() => {
    triggerRecoveryRef.current = (reason) => {
      const track = activeTrackRef.current;
      const audio = audioRef.current;
      if (!track || !audio || !wantPlayingRef.current || isDecodingAlacRef.current) return;

      const errCode = audio.error?.code;
      const isCodecUnsupported =
        errCode === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ||
        errCode === MediaError.MEDIA_ERR_DECODE;

      if (
        reason === 'error' &&
        isM4aOrAlacPath(track.fileName) &&
        !browserSupportsNativeAlac() &&
        !audio.src.startsWith('blob:') &&
        alacAttemptedTrackIdRef.current !== track.id
      ) {
        const resumeAt = Math.max(audio.currentTime || 0, lastGoodTimeRef.current || 0);
        startAlacDecodeRef.current?.(track, resumeAt);
        return;
      }

      if (reason === 'error' && isCodecUnsupported && audio.src.startsWith('blob:')) {
        wantPlayingRef.current = false;
        isSwitchingTrackRef.current = false;
        clearRecoveryTimers();
        setIsBuffering(false);
        setIsPlaying(false);
        setAudioError("This audio format isn't supported by your browser.");
        return;
      }

      // On first stall where media already has data, try a gentle play() nudge first
      if (reason === 'stall' && retryCountRef.current === 0 && audio.readyState >= 2) {
        retryCountRef.current = 1;
        setBufferingDeferred(true);
        audio.play().catch(() => {});
        armStallWatchdog();
        return;
      }

      const plan = getRecoveryPlan(retryCountRef.current);
      if (!plan.shouldRetry) {
        wantPlayingRef.current = false;
        isSwitchingTrackRef.current = false;
        clearRecoveryTimers();
        setIsBuffering(false);
        setIsPlaying(false);
        setAudioError(
          isCodecUnsupported
            ? "This audio format isn't supported by your browser."
            : 'Audio stream connection was interrupted. Click Retry to resume playback.'
        );
        return;
      }

      retryCountRef.current = plan.nextAttempt;
      setBufferingDeferred(true);
      const resumeAt = Math.max(audio.currentTime || 0, lastGoodTimeRef.current || 0);
      const isStaticExport = process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true';
      const baseUrl =
        plan.useFallbackProxy && !isStaticExport
          ? track.fallbackStreamUrl
          : track.streamUrl;
      const retryUrl = buildRetryStreamUrl(baseUrl, plan.nextAttempt);

      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (!wantPlayingRef.current || activeTrackRef.current?.id !== track.id) return;
        executePlay(track, {
          forceReload: true,
          overrideUrl: retryUrl,
          resumeAt,
          preserveRetries: true,
        });
      }, plan.delayMs);
    };
  }, [armStallWatchdog, clearRecoveryTimers, executePlay, setBufferingDeferred]);

  const startAudioForTrack = useCallback(
    (track: Track) => {
      executePlay(track);
    },
    [executePlay]
  );

  const syncLibraryFromRemote = useCallback(
    async (options: { manual?: boolean; signal?: AbortSignal } = {}) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;

      try {
        const fetched = await fetchLiveMusicCatalog({
          bustCache: true,
          cacheMode: 'no-store',
          signal: options.signal,
        });
        if (options.signal?.aborted) return;

        lastSyncTimestampRef.current = Date.now();
        const prevTracks = tracksRef.current;
        const activePath = activeTrackRef.current?.path ?? null;

        const reconciled = reconcileTrackCatalog(
          prevTracks,
          fetched,
          activePath,
          isShuffleRef.current,
          shuffleOrderRef.current
        );

        setLoadError(null);

        if (reconciled.hasChanges) {
          setTracks(reconciled.tracks);
          setCurrentIndex(reconciled.currentIndex);
          setShuffleOrder(reconciled.shuffleOrder);

          if (prevTracks.length > 0) {
            if (reconciled.addedCount > 0 && reconciled.removedCount === 0) {
              const plural = reconciled.addedCount === 1 ? 'track' : 'tracks';
              showHud(`+${reconciled.addedCount} new ${plural} synced`);
            } else if (reconciled.addedCount > 0 || reconciled.removedCount > 0) {
              showHud(`Library updated · ${reconciled.tracks.length} tracks`);
            }
          } else if (options.manual) {
            showHud(`Loaded ${reconciled.tracks.length} tracks`);
          }
        } else if (options.manual) {
          showHud(`Library up to date · ${reconciled.tracks.length} tracks`);
        }
      } catch (err) {
        if (options.signal?.aborted) return;
        if (options.manual || tracksRef.current.length === 0) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to reach the music server.'
          );
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [showHud]
  );

  const handleRefreshLibrary = useCallback(async () => {
    if (syncInFlightRef.current) return;
    setIsRefreshing(true);
    setLoadError(null);
    try {
      await syncLibraryFromRemote({ manual: true });
    } finally {
      setIsRefreshing(false);
    }
  }, [syncLibraryFromRemote]);

  // Automatic live Hugging Face scanner:
  // 1) Immediately syncs on mount (crucial for static GitHub Pages builds)
  // 2) Polls every 60s while the tab is visible
  // 3) Re-scans immediately when returning to the tab or regaining internet
  useEffect(() => {
    const controller = new AbortController();
    const initialTimerId = window.setTimeout(() => {
      void syncLibraryFromRemote({ signal: controller.signal });
    }, 0);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncLibraryFromRemote({ signal: controller.signal });
      }
    }, AUTO_SCAN_INTERVAL_MS);

    const triggerCooldownSync = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastSyncTimestampRef.current < FOCUS_RESCAN_COOLDOWN_MS) return;
      void syncLibraryFromRemote({ signal: controller.signal });
    };

    window.addEventListener('focus', triggerCooldownSync);
    window.addEventListener('online', triggerCooldownSync);
    document.addEventListener('visibilitychange', triggerCooldownSync);

    return () => {
      controller.abort();
      window.clearTimeout(initialTimerId);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', triggerCooldownSync);
      window.removeEventListener('online', triggerCooldownSync);
      document.removeEventListener('visibilitychange', triggerCooldownSync);
    };
  }, [syncLibraryFromRemote]);

  const recordHistory = useCallback((prevTrack: Track | null) => {
    if (!prevTrack) return;
    setHistory((prev) => {
      const deduped = prev.filter((item) => item.id !== prevTrack.id);
      return [prevTrack, ...deduped].slice(0, 12);
    });
  }, []);

  const playIndex = useCallback(
    (targetIndex: number) => {
      if (targetIndex < 0 || targetIndex >= tracks.length) return;
      const targetTrack = tracks[targetIndex];
      if (currentIndex !== targetIndex && currentTrack) {
        recordHistory(currentTrack);
      }
      lastGoodTimeRef.current = 0;
      lastObservedTimeRef.current = 0;
      setCurrentIndex(targetIndex);
      setCurrentTime(0);
      setBufferedTime(0);
      setDuration(0);
      startAudioForTrack(targetTrack);
    },
    [currentIndex, currentTrack, recordHistory, startAudioForTrack, tracks]
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
    audio.muted = isMuted;
  }, [volume, isMuted]);

  const handleTogglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;

    if (wantPlayingRef.current || isPlaying) {
      wantPlayingRef.current = false;
      isSwitchingTrackRef.current = false;
      playTokenRef.current += 1;
      clearRecoveryTimers();
      abortAlacDecode();
      audio.pause();
      setIsPlaying(false);
      setIsBuffering(false);
      return;
    }

    executePlay(currentTrack, {
      resumeAt: lastGoodTimeRef.current > 0.5 ? lastGoodTimeRef.current : null,
    });
  }, [abortAlacDecode, clearRecoveryTimers, currentTrack, executePlay, isPlaying]);

  const handleRetryTrack = useCallback(() => {
    if (!currentTrack) return;
    alacAttemptedTrackIdRef.current = null;
    evictCachedAlacEntry(currentTrack.id);
    executePlay(currentTrack, {
      forceReload: true,
      resumeAt: lastGoodTimeRef.current,
    });
  }, [currentTrack, executePlay]);

  const handleSelectTrack = useCallback(
    (track: Track) => {
      const idx = tracks.findIndex((t) => t.id === track.id);
      if (idx === -1) return;
      if (idx === currentIndex) {
        handleTogglePlay();
        return;
      }
      if (isShuffle) {
        setShuffleOrder(createShuffleOrder(tracks.length, idx));
      }
      playIndex(idx);
    },
    [currentIndex, handleTogglePlay, isShuffle, playIndex, tracks]
  );

  const handleNext = useCallback(
    (isAutoAdvance: boolean = false) => {
      const nextIdx = getNextTrackIndex(
        currentIndex,
        tracks.length,
        repeatMode,
        shuffleOrder,
        isAutoAdvance
      );
      if (nextIdx === null) {
        wantPlayingRef.current = false;
        setIsPlaying(false);
        clearBufferingNow();
        return;
      }
      if (nextIdx === currentIndex && audioRef.current) {
        lastGoodTimeRef.current = 0;
        lastObservedTimeRef.current = 0;
        audioRef.current.currentTime = 0;
        setCurrentTime(0);
        wantPlayingRef.current = true;
        audioRef.current.play().catch(() => {});
        return;
      }
      playIndex(nextIdx);
    },
    [clearBufferingNow, currentIndex, playIndex, repeatMode, shuffleOrder, tracks.length]
  );

  const handlePrev = useCallback(() => {
    const result = getPrevTrackIndex(
      currentIndex,
      tracks.length,
      repeatMode,
      shuffleOrder,
      currentTime
    );
    if (!result) return;
    if (result.restartOnly && audioRef.current) {
      lastGoodTimeRef.current = 0;
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    playIndex(result.index);
  }, [currentIndex, currentTime, playIndex, repeatMode, shuffleOrder, tracks.length]);

  // Direct commit seek (called once on scrubber pointerUp / release -> zero Range request storms!)
  const handleSeek = useCallback(
    (nextTime: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const maxDuration =
        alacFullDurationRef.current ??
        (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration);
      const clamped = Math.max(
        0,
        Number.isFinite(maxDuration) && maxDuration > 0
          ? Math.min(maxDuration, nextTime)
          : nextTime
      );
      pendingSeekTargetRef.current = null;
      if (seekDebounceTimerRef.current) {
        clearTimeout(seekDebounceTimerRef.current);
        seekDebounceTimerRef.current = null;
      }
      lastGoodTimeRef.current = clamped;
      setCurrentTime(clamped);

      const isBeyondPartialAlac =
        isDecodingAlacRef.current &&
        activePartialBlobUrlRef.current !== null &&
        Number.isFinite(audio.duration) &&
        clamped > Math.max(0, audio.duration - 0.5);

      if (audio.readyState < 1 || isBeyondPartialAlac) {
        pendingSeekOnLoadedRef.current = clamped;
        if (isBeyondPartialAlac && wantPlayingRef.current) {
          setBufferingDeferred(true);
        }
        return;
      }

      audio.currentTime = clamped;
      if (wantPlayingRef.current) {
        setBufferingDeferred(false);
        armStallWatchdog(true);
      }
    },
    [armStallWatchdog, duration, setBufferingDeferred]
  );

  // Coalesced rapid keyboard seek (pressing Right arrow 5x fast fires ONE clean seek after 150ms!)
  const handleSeekRelative = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      if (!audio || !currentTrack) return;

      const base =
        pendingSeekTargetRef.current !== null
          ? pendingSeekTargetRef.current
          : audio.currentTime || currentTime;
      const max =
        alacFullDurationRef.current ??
        (Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : base + Math.max(0, deltaSeconds));
      const target = Math.max(0, Math.min(max, base + deltaSeconds));

      pendingSeekTargetRef.current = target;
      lastGoodTimeRef.current = target;
      setCurrentTime(target);
      showHud(deltaSeconds > 0 ? `Forward +${deltaSeconds}s` : `Back ${deltaSeconds}s`);

      if (seekDebounceTimerRef.current) {
        clearTimeout(seekDebounceTimerRef.current);
      }
      seekDebounceTimerRef.current = setTimeout(() => {
        const finalTarget = pendingSeekTargetRef.current;
        pendingSeekTargetRef.current = null;
        seekDebounceTimerRef.current = null;
        if (finalTarget !== null && audioRef.current) {
          const isBeyondPartialAlac =
            isDecodingAlacRef.current &&
            activePartialBlobUrlRef.current !== null &&
            Number.isFinite(audioRef.current.duration) &&
            finalTarget > Math.max(0, audioRef.current.duration - 0.5);

          if (audioRef.current.readyState < 1 || isBeyondPartialAlac) {
            pendingSeekOnLoadedRef.current = finalTarget;
            if (isBeyondPartialAlac && wantPlayingRef.current) {
              setBufferingDeferred(true);
            }
          } else {
            audioRef.current.currentTime = finalTarget;
            if (wantPlayingRef.current) {
              setBufferingDeferred(false);
              armStallWatchdog(true);
            }
          }
        }
      }, 150);
    },
    [armStallWatchdog, currentTime, currentTrack, setBufferingDeferred, showHud]
  );

  const handleToggleShuffle = useCallback(() => {
    setIsShuffle((prev) => {
      const next = !prev;
      if (next) {
        setShuffleOrder(createShuffleOrder(tracks.length, currentIndex));
        showHud('Shuffle On');
      } else {
        setShuffleOrder(null);
        showHud('Shuffle Off');
      }
      return next;
    });
  }, [currentIndex, showHud, tracks.length]);

  const handleCycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      const next = cycleRepeatMode(prev);
      const label =
        next === 'all' ? 'Repeat All' : next === 'one' ? 'Repeat One' : 'Repeat Off';
      showHud(label);
      return next;
    });
  }, [showHud]);

  const handleVolumeChange = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, Number(nextVol.toFixed(2))));
    setVolume(clamped);
    if (clamped > 0) {
      setIsMuted(false);
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      showHud(next ? 'Muted' : `Volume ${Math.round(volume * 100)}%`);
      return next;
    });
  }, [showHud, volume]);

  const handlePlayAll = useCallback(() => {
    if (filteredTracks.length === 0) return;
    setIsShuffle(false);
    setShuffleOrder(null);
    const firstIdx = tracks.findIndex((t) => t.id === filteredTracks[0].id);
    if (firstIdx !== -1) {
      playIndex(firstIdx);
    }
  }, [filteredTracks, playIndex, tracks]);

  const handleShuffleAll = useCallback(() => {
    if (tracks.length === 0) return;
    const randomStart = Math.floor(Math.random() * tracks.length);
    setIsShuffle(true);
    setShuffleOrder(createShuffleOrder(tracks.length, randomStart));
    playIndex(randomStart);
    showHud('Shuffling library');
  }, [playIndex, showHud, tracks.length]);

  const handleFocusSearch = useCallback(() => {
    setActiveView('library');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 60);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeView]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !currentTrack) {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
      });
      navigator.mediaSession.setActionHandler('play', () => {
        if (!wantPlayingRef.current) handleTogglePlay();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (wantPlayingRef.current) handleTogglePlay();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => handlePrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => handleNext(false));
    } catch {
      // Ignore unsupported MediaSession actions
    }
  }, [currentTrack, handleNext, handlePrev, handleTogglePlay]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInputFocused =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        handleFocusSearch();
        return;
      }

      if (event.key === 'Escape') {
        if (isInputFocused) {
          if (searchQuery.length > 0) {
            setSearchQuery('');
          }
          target.blur();
          return;
        }
        if (activeView !== 'library') {
          setActiveView('library');
        }
        return;
      }

      if (isInputFocused || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const key = event.key;
      const lower = key.toLowerCase();

      if (key === '/') {
        event.preventDefault();
        handleFocusSearch();
      } else if (key === ' ' || lower === 'k') {
        event.preventDefault();
        handleTogglePlay();
        showHud(wantPlayingRef.current ? 'Playing' : 'Paused');
      } else if (key === 'ArrowRight' && event.shiftKey) {
        event.preventDefault();
        handleNext(false);
        showHud('Next Track');
      } else if (key === 'ArrowLeft' && event.shiftKey) {
        event.preventDefault();
        handlePrev();
        showHud('Previous Track');
      } else if (lower === 'n') {
        event.preventDefault();
        handleNext(false);
        showHud('Next Track');
      } else if (lower === 'p') {
        event.preventDefault();
        handlePrev();
        showHud('Previous Track');
      } else if (key === 'ArrowRight' || lower === 'l') {
        event.preventDefault();
        handleSeekRelative(5);
      } else if (key === 'ArrowLeft' || lower === 'j') {
        event.preventDefault();
        handleSeekRelative(-5);
      } else if (key === 'ArrowUp') {
        event.preventDefault();
        const nextVol = Math.min(1, Number((volume + 0.05).toFixed(2)));
        handleVolumeChange(nextVol);
        showHud(`Volume ${Math.round(nextVol * 100)}%`);
      } else if (key === 'ArrowDown') {
        event.preventDefault();
        const nextVol = Math.max(0, Number((volume - 0.05).toFixed(2)));
        handleVolumeChange(nextVol);
        showHud(`Volume ${Math.round(nextVol * 100)}%`);
      } else if (lower === 'm') {
        event.preventDefault();
        handleToggleMute();
      } else if (lower === 's') {
        event.preventDefault();
        handleToggleShuffle();
      } else if (lower === 'r') {
        event.preventDefault();
        handleCycleRepeat();
      } else if (lower === 'f') {
        event.preventDefault();
        setActiveView((prev) => (prev === 'focus' ? 'library' : 'focus'));
      } else if (lower === 'q') {
        event.preventDefault();
        setActiveView((prev) => (prev === 'queue' ? 'library' : 'queue'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeView,
    handleCycleRepeat,
    handleFocusSearch,
    handleNext,
    handlePrev,
    handleSeekRelative,
    handleToggleMute,
    handleTogglePlay,
    handleToggleShuffle,
    handleVolumeChange,
    searchQuery,
    showHud,
    volume,
  ]);

  return (
    <div className="relative min-h-screen w-full overflow-x-clip bg-[#060609] text-zinc-100">
      {/* Direct Hugging Face CDN Audio Engine with Stall Watchdog & Auto-Recovery */}
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="auto"
        onTimeUpdate={(e) => {
          const audio = e.currentTarget;
          const t = audio.currentTime;
          if (pendingSeekTargetRef.current === null) {
            setCurrentTime(t);
          }
          if (t > lastObservedTimeRef.current + 0.05) {
            lastGoodTimeRef.current = t;
            retryCountRef.current = 0;
            if (isBuffering) {
              clearBufferingNow();
            }
          }
          lastObservedTimeRef.current = t;
          updateBufferedProgress(audio);
        }}
        onProgress={(e) => updateBufferedProgress(e.currentTarget)}
        onLoadedMetadata={(e) => {
          const audio = e.currentTarget;
          const resolvedDuration = alacFullDurationRef.current ?? (audio.duration || 0);
          setDuration(resolvedDuration);
          updateBufferedProgress(audio);
          if (pendingSeekOnLoadedRef.current !== null) {
            const isPartialAlac =
              isDecodingAlacRef.current && activePartialBlobUrlRef.current !== null;
            if (
              isPartialAlac &&
              Number.isFinite(audio.duration) &&
              pendingSeekOnLoadedRef.current > Math.max(0, audio.duration - 0.5)
            ) {
              // Keep pendingSeekOnLoadedRef intact until the full ALAC WAV replaces the partial blob.
              return;
            }
            const target = Math.min(
              pendingSeekOnLoadedRef.current,
              Number.isFinite(audio.duration) && audio.duration > 0
                ? Math.max(0, audio.duration - 0.5)
                : pendingSeekOnLoadedRef.current
            );
            pendingSeekOnLoadedRef.current = null;
            audio.currentTime = target;
            setCurrentTime(target);
            if (wantPlayingRef.current && audio.paused) {
              audio.play().catch(() => {});
            }
          }
        }}
        onLoadedData={(e) => {
          updateBufferedProgress(e.currentTarget);
          if (e.currentTarget.readyState >= 3) {
            clearBufferingNow();
          }
        }}
        onSeeking={() => {
          if (wantPlayingRef.current) {
            setBufferingDeferred(false);
          }
        }}
        onSeeked={(e) => {
          updateBufferedProgress(e.currentTarget);
          if (e.currentTarget.readyState >= 3 || !wantPlayingRef.current) {
            clearBufferingNow();
          }
        }}
        onWaiting={(e) => {
          if (wantPlayingRef.current) {
            setBufferingDeferred(false);
            armStallWatchdog(e.currentTarget.seeking);
          }
        }}
        onStalled={(e) => {
          if (wantPlayingRef.current) {
            setBufferingDeferred(false);
            armStallWatchdog(e.currentTarget.seeking);
          }
        }}
        onCanPlay={(e) => {
          clearBufferingNow();
          updateBufferedProgress(e.currentTarget);
          if (wantPlayingRef.current && e.currentTarget.paused && !isSwitchingTrackRef.current) {
            e.currentTarget.play().catch(() => {});
          }
        }}
        onCanPlayThrough={(e) => {
          clearBufferingNow();
          updateBufferedProgress(e.currentTarget);
        }}
        onPlaying={() => {
          isSwitchingTrackRef.current = false;
          retryCountRef.current = 0;
          setIsPlaying(true);
          setHasStarted(true);
          clearBufferingNow();
          setAudioError(null);
        }}
        onPause={(e) => {
          const audio = e.currentTarget;
          if (
            shouldIgnorePauseEvent({
              isSwitchingTrack: isSwitchingTrackRef.current,
              wantPlaying: wantPlayingRef.current,
              ended: audio.ended,
              readyState: audio.readyState,
              seeking: audio.seeking,
            })
          ) {
            return;
          }
          wantPlayingRef.current = false;
          clearRecoveryTimers();
          setIsPlaying(false);
          setIsBuffering(false);
        }}
        onEnded={(e) => {
          if (isDecodingAlacRef.current && activePartialBlobUrlRef.current) {
            // Reached the end of the temporary partial ALAC chunk while remaining Range chunks finish downloading.
            wantPlayingRef.current = true;
            setIsPlaying(true);
            pendingSeekOnLoadedRef.current = Math.max(
              0,
              (e.currentTarget.duration || lastGoodTimeRef.current) - 0.05
            );
            setBufferingDeferred(true);
            return;
          }
          clearRecoveryTimers();
          handleNext(true);
        }}
        onError={() => {
          if (!wantPlayingRef.current) return;
          triggerRecoveryRef.current?.('error');
        }}
      />

      {/* Lightweight Metadata-Only Preloader for Upcoming Next Track */}
      <audio ref={preloadAudioRef} preload="metadata" muted aria-hidden="true" className="hidden" />

      {/* Rich Animated Volumetric Drifting Smoke Background */}
      <AmbientBackdrop
        coverKey={currentTrack?.coverKey ?? 'underwater'}
        isPlaying={isPlaying}
      />

      {/* Subtle Transient HUD Toast for Shortcuts */}
      <AnimatePresence>
        {hudMessage && (
          <motion.div
            key={hudMessage}
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed top-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/[0.12] bg-zinc-900/80 px-4 py-1.5 text-xs font-medium text-zinc-100 shadow-xl backdrop-blur-2xl"
          >
            {hudMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Borderless iOS-style Main Content Stage */}
      <main className="relative z-10 mx-auto max-w-6xl px-4 sm:px-8 pt-8 sm:pt-12 pb-32 sm:pb-28">
        {(loadError || audioError) && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/25 bg-amber-950/35 px-4 py-3 text-xs text-amber-100 backdrop-blur-xl"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <span>{loadError || audioError}</span>
            </div>
            <button
              type="button"
              onClick={loadError ? handleRefreshLibrary : handleRetryTrack}
              disabled={isRefreshing}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-300/15 px-3.5 text-xs font-medium text-amber-100 hover:bg-amber-300/25"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Retry</span>
            </button>
          </div>
        )}

        {activeView === 'library' && (
          <motion.div
            key="view-library"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 gap-8 lg:grid-cols-[332px_minmax(0,1fr)] lg:items-start"
          >
            <div className="hidden lg:block lg:sticky lg:top-10">
              <NowPlayingCard
                track={currentTrack}
                isPlaying={isPlaying}
                hasStarted={hasStarted}
                isBuffering={isBuffering}
                currentTime={currentTime}
                duration={duration}
                onTogglePlay={handleTogglePlay}
                onOpenFocus={() => setActiveView('focus')}
              />
            </div>

            <TrackList
              tracks={filteredTracks}
              allTracksCount={tracks.length}
              activeTrackId={currentTrack?.id ?? null}
              isPlaying={isPlaying}
              collections={collections}
              selectedCollection={selectedCollection}
              searchQuery={searchQuery}
              searchInputRef={searchInputRef}
              isRefreshing={isRefreshing}
              onSearchChange={setSearchQuery}
              onSelectCollection={setSelectedCollection}
              onSelectTrack={handleSelectTrack}
              onWarmTrack={warmTrack}
              onPlayAll={handlePlayAll}
              onShuffleAll={handleShuffleAll}
              onRefreshLibrary={handleRefreshLibrary}
              onClearFilters={() => {
                setSearchQuery('');
                setSelectedCollection('all');
              }}
            />
          </motion.div>
        )}

        {activeView === 'focus' && (
          <motion.div
            key="view-focus"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            <FocusStage
              track={currentTrack}
              nextTrack={nextTrack}
              isPlaying={isPlaying}
              hasStarted={hasStarted}
              isBuffering={isBuffering}
              currentTime={currentTime}
              bufferedTime={bufferedTime}
              duration={duration}
              analyser={analyserNode}
              onSeek={handleSeek}
              onTogglePlay={handleTogglePlay}
              onPlayNext={() => handleNext(false)}
              onBackToLibrary={() => setActiveView('library')}
            />
          </motion.div>
        )}

        {activeView === 'queue' && (
          <motion.div
            key="view-queue"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <QueueView
              currentTrack={currentTrack}
              upcoming={upcomingQueue}
              history={history}
              isPlaying={isPlaying}
              isShuffle={isShuffle}
              repeatMode={repeatMode}
              onSelectTrack={handleSelectTrack}
              onWarmTrack={warmTrack}
              onToggleShuffle={handleToggleShuffle}
              onCycleRepeat={handleCycleRepeat}
            />
          </motion.div>
        )}
      </main>

      {/* Ultra-Compact Floating Centered iOS Bottom Navigation & Playback Controls */}
      <BottomDock
        activeView={activeView}
        onChangeView={setActiveView}
        onFocusSearch={handleFocusSearch}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        currentTime={currentTime}
        bufferedTime={bufferedTime}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(false)}
        onSeek={handleSeek}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
      />
    </div>
  );
}
