'use client';

import { useState } from 'react';
import { ArrowLeft, ChevronRight, Disc3, Pause, Play } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { Track } from '@/lib/music';
import { formatTime } from '@/lib/music';
import { AlbumArt } from './AlbumArt';
import { AudioWaveVisualizer } from './AudioWaveVisualizer';
import { EqualizerBars } from './EqualizerBars';
import { VinylDisc } from './VinylDisc';

interface FocusStageProps {
  track: Track | null;
  nextTrack: Track | null;
  isPlaying: boolean;
  hasStarted: boolean;
  isBuffering: boolean;
  currentTime: number;
  bufferedTime: number;
  duration: number;
  analyser: AnalyserNode | null;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onPlayNext: () => void;
  onBackToLibrary: () => void;
}

export function FocusStage({
  track,
  nextTrack,
  isPlaying,
  hasStarted,
  isBuffering,
  currentTime,
  bufferedTime,
  duration,
  analyser,
  onSeek,
  onTogglePlay,
  onPlayNext,
  onBackToLibrary,
}: FocusStageProps) {
  const [dragTime, setDragTime] = useState<number | null>(null);

  if (!track) {
    return (
      <section className="flex min-h-[65vh] flex-col items-center justify-center text-center">
        <Disc3 className="h-12 w-12 text-zinc-600 stroke-[1.25]" aria-hidden="true" />
        <p className="mt-4 text-sm text-zinc-400">No track selected yet.</p>
        <button
          type="button"
          onClick={onBackToLibrary}
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.05] px-5 text-xs font-medium text-zinc-100 hover:bg-white/[0.1]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Library</span>
        </button>
      </section>
    );
  }

  const displayedTime = dragTime !== null ? dragTime : currentTime;
  const progressPct = duration > 0 ? Math.min(100, (displayedTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedTime / duration) * 100) : 0;

  const commitDrag = () => {
    if (dragTime !== null) {
      const target = dragTime;
      setDragTime(null);
      onSeek(target);
    }
  };

  const statusText = isBuffering
    ? 'Buffering…'
    : isPlaying
      ? 'Now Playing'
      : hasStarted
        ? 'Paused'
        : 'Ready';

  return (
    <section
      aria-label="Focus Listening Stage"
      className="mx-auto flex min-h-[calc(100vh-140px)] w-full max-w-2xl flex-col items-center justify-center py-4 text-center"
    >
      {/* Sculptural Spinning Vinyl Stage */}
      <div className="relative flex items-center justify-center py-2">
        <VinylDisc
          coverKey={track.coverKey}
          title={track.title}
          isPlaying={isPlaying && !isBuffering}
          size="stage"
          showTonearm
        />
      </div>

      {/* Track typography */}
      <div className="mt-7 w-full max-w-xl px-2">
        <div className="inline-flex items-center gap-2 text-xs text-amber-300/90">
          {isPlaying && !isBuffering ? (
            <EqualizerBars isPlaying />
          ) : (
            <Play className="h-3 w-3 fill-current text-zinc-400" aria-hidden="true" />
          )}
          <span className={isPlaying ? 'text-amber-300' : 'text-zinc-400'}>
            {statusText}
          </span>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={track.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <h1 className="mt-1.5 font-display text-2xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
              {track.title}
            </h1>
            <p className="mt-1.5 text-sm sm:text-base text-zinc-300">{track.artist}</p>
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400">
              <span>{track.album}</span>
              <span aria-hidden="true" className="text-zinc-600">
                ·
              </span>
              <span className="font-mono text-[11px] tabular-nums">{track.quality}</span>
              {track.releaseYear && (
                <>
                  <span aria-hidden="true" className="text-zinc-600">
                    ·
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {track.releaseYear}
                  </span>
                </>
              )}
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Real-time AudioContext frequency-responsive acoustic wave visualizer */}
        <AudioWaveVisualizer
          analyser={analyser}
          coverKey={track.coverKey}
          isPlaying={isPlaying && !isBuffering}
        />

        {/* Zero-Lag Spotify-style Scrubber (commits seek on release, shows buffered track) */}
        <div className="mt-3 w-full">
          <div className="relative flex items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-white/[0.1]">
              {/* Buffered bar */}
              <div
                className="absolute inset-y-0 left-0 bg-white/[0.22] transition-[width] duration-300"
                style={{ width: `${bufferedPct}%` }}
              />
              {/* Active playback / scrub bar */}
              <div
                className="relative h-full bg-amber-300 transition-[width] duration-75"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.25}
              value={Math.min(displayedTime, duration > 0 ? duration : 100)}
              onPointerDown={() => setDragTime(currentTime)}
              onChange={(e) => setDragTime(Number(e.target.value))}
              onPointerUp={(e) => {
                commitDrag();
                e.currentTarget.blur();
              }}
              onTouchEnd={commitDrag}
              onKeyUp={commitDrag}
              onBlur={commitDrag}
              aria-label="Seek track position"
              className="audio-range relative z-10 h-6 w-full"
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-zinc-400">
            <span>{formatTime(displayedTime)}</span>
            <span>{duration > 0 ? formatTime(duration) : '--:--'}</span>
          </div>
        </div>

        {/* Stage Play Button + Up Next Preview */}
        <div className="mt-5 flex flex-col items-center gap-3.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-11 items-center gap-2.5 rounded-full bg-zinc-50 px-7 text-sm font-semibold text-zinc-950 shadow-lg transition-transform duration-150 hover:scale-[1.03] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            {isPlaying ? (
              <>
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </button>

          {nextTrack && (
            <button
              type="button"
              onClick={onPlayNext}
              aria-label={`Play next: ${nextTrack.title}`}
              className="group inline-flex max-w-full items-center gap-3 rounded-full border border-white/[0.1] bg-zinc-950/50 pl-2.5 pr-4 py-1.5 text-left backdrop-blur-xl transition-colors hover:bg-white/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              <AlbumArt
                coverKey={nextTrack.coverKey}
                alt=""
                sizes="32px"
                className="h-8 w-8 shrink-0 rounded-full border border-white/[0.12]"
              />
              <div className="min-w-0">
                <p className="text-[10px] text-zinc-400">Up Next</p>
                <p className="truncate text-xs font-medium text-zinc-100">
                  {nextTrack.title} · <span className="text-zinc-400">{nextTrack.artist}</span>
                </p>
              </div>
              <ChevronRight
                className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200"
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
