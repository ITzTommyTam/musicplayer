'use client';

import { Maximize2, Pause, Play, Radio } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { Track } from '@/lib/music';
import { formatTime } from '@/lib/music';
import { EqualizerBars } from './EqualizerBars';
import { VinylDisc } from './VinylDisc';

interface NowPlayingCardProps {
  track: Track | null;
  isPlaying: boolean;
  hasStarted: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onOpenFocus: () => void;
}

export function NowPlayingCard({
  track,
  isPlaying,
  hasStarted,
  isBuffering,
  currentTime,
  duration,
  onTogglePlay,
  onOpenFocus,
}: NowPlayingCardProps) {
  if (!track) {
    return (
      <aside className="rounded-[28px] border border-white/[0.08] bg-zinc-950/45 p-6 backdrop-blur-2xl">
        <div className="aspect-square w-full rounded-2xl bg-white/[0.03] flex items-center justify-center text-zinc-600">
          <Radio className="h-10 w-10 stroke-[1.25]" aria-hidden="true" />
        </div>
        <p className="mt-5 text-sm text-zinc-400">
          Select a track from the library to start continuous playback.
        </p>
      </aside>
    );
  }

  const statusText = isBuffering
    ? 'Buffering…'
    : isPlaying
      ? 'Now Playing'
      : hasStarted
        ? 'Paused'
        : 'Ready';

  return (
    <aside
      aria-label="Now Playing"
      className="relative rounded-[28px] border border-white/[0.1] bg-zinc-950/48 p-6 backdrop-blur-2xl shadow-[0_24px_80px_-32px_rgba(0,0,0,0.85)]"
    >
      {/* Spinning Vinyl Disc Showcase */}
      <div className="relative flex flex-col items-center justify-center py-3">
        <VinylDisc
          coverKey={track.coverKey}
          title={track.title}
          isPlaying={isPlaying && !isBuffering}
          size="card"
          showTonearm
          priority
        />

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause current track' : 'Play current track'}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-zinc-50 px-5 text-xs font-semibold text-zinc-950 shadow-lg transition-transform duration-150 hover:scale-[1.03] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 whitespace-nowrap shrink-0"
          >
            {isPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenFocus}
            aria-label="Open Focus mode"
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-zinc-100 backdrop-blur-md transition-colors hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 whitespace-nowrap shrink-0"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Focus</span>
          </button>
        </div>
      </div>

      {/* Track details */}
      <div className="mt-4 space-y-1.5 border-t border-white/[0.07] pt-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-amber-300/90 flex items-center gap-2">
            {isPlaying && !isBuffering ? (
              <EqualizerBars isPlaying />
            ) : (
              <Play className="h-3 w-3 fill-current text-zinc-400" aria-hidden="true" />
            )}
            <span data-testid="now-playing-status" className={isPlaying ? 'text-amber-300' : 'text-zinc-400'}>
              {statusText}
            </span>
          </p>
          <span className="font-mono text-xs tabular-nums text-zinc-400">
            {formatTime(currentTime)} / {duration > 0 ? formatTime(duration) : '--:--'}
          </span>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={track.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <h2 className="font-display text-xl font-semibold tracking-tight text-zinc-50 leading-snug line-clamp-2">
              {track.title}
            </h2>
            <p className="mt-1 text-sm text-zinc-300 truncate">{track.artist}</p>
          </motion.div>
        </AnimatePresence>

        <div className="pt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
          <span className="truncate max-w-[175px]">{track.album}</span>
          <span aria-hidden="true" className="text-zinc-600">
            ·
          </span>
          <span className="font-mono text-[11px] tabular-nums text-zinc-400">
            {track.quality}
          </span>
        </div>
      </div>
    </aside>
  );
}
