'use client';

import { Play, Repeat, Repeat1, Shuffle } from 'lucide-react';
import type { RepeatMode, Track } from '@/lib/music';
import { AlbumArt } from './AlbumArt';
import { EqualizerBars } from './EqualizerBars';

interface QueueViewProps {
  currentTrack: Track | null;
  upcoming: Array<{ track: Track; index: number }>;
  history: Track[];
  isPlaying: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  onSelectTrack: (track: Track) => void;
  onWarmTrack: (track: Track) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
}

export function QueueView({
  currentTrack,
  upcoming,
  history,
  isPlaying,
  isShuffle,
  repeatMode,
  onSelectTrack,
  onWarmTrack,
  onToggleShuffle,
  onCycleRepeat,
}: QueueViewProps) {
  const repeatLabel =
    repeatMode === 'all'
      ? 'Repeat All'
      : repeatMode === 'one'
        ? 'Repeat One'
        : 'Repeat Off';

  return (
    <section aria-label="Playback Queue" className="mx-auto w-full max-w-4xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50">
            Queue
          </h1>
          <p className="mt-1.5 text-xs text-zinc-400">
            Continuous playback order with automatic track preloading.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-pressed={isShuffle}
            className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
              isShuffle
                ? 'border-amber-300/40 bg-amber-300/15 text-amber-200'
                : 'border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isShuffle ? 'Shuffle On' : 'Shuffle Off'}</span>
          </button>

          <button
            type="button"
            onClick={onCycleRepeat}
            className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
              repeatMode !== 'off'
                ? 'border-amber-300/40 bg-amber-300/15 text-amber-200'
                : 'border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{repeatLabel}</span>
          </button>
        </div>
      </div>

      {/* Currently Playing */}
      {currentTrack && (
        <div className="mt-6">
          <h2 className="text-xs font-medium text-zinc-400">Now Playing</h2>
          <div className="mt-2.5 flex items-center gap-4 rounded-2xl border border-white/[0.1] bg-white/[0.05] p-3.5 backdrop-blur-xl">
            <AlbumArt
              coverKey={currentTrack.coverKey}
              alt={`${currentTrack.title} cover`}
              sizes="48px"
              className="h-12 w-12 shrink-0 rounded-xl border border-white/[0.1]"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-amber-200">
                {currentTrack.title}
              </p>
              <p className="mt-0.5 truncate text-xs text-zinc-300">
                {currentTrack.artist} · <span className="text-zinc-400">{currentTrack.album}</span>
              </p>
            </div>
            <div className="pr-2">
              <EqualizerBars isPlaying={isPlaying} />
            </div>
          </div>
        </div>
      )}

      {/* Up Next */}
      <div className="mt-8">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium text-zinc-400">
            Up Next ({upcoming.length})
          </h2>
          {repeatMode === 'one' && (
            <span className="text-xs text-amber-300/80">
              Repeating current track
            </span>
          )}
        </div>

        {upcoming.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-6 text-center text-xs text-zinc-400">
            End of queue. Enable Repeat All for uninterrupted playback.
          </p>
        ) : (
          <ul className="mt-2.5 divide-y divide-white/[0.04] border-t border-white/[0.07]">
            {upcoming.map(({ track }, idx) => (
              <li key={`${track.id}-up-${idx}`}>
                <button
                  type="button"
                  onClick={() => onSelectTrack(track)}
                  onMouseEnter={() => onWarmTrack(track)}
                  onPointerDown={() => onWarmTrack(track)}
                  aria-label={`Play ${track.title} by ${track.artist}`}
                  className="group flex w-full min-h-[58px] items-center gap-3.5 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber-300"
                >
                  <span className="w-6 text-center font-mono text-xs tabular-nums text-zinc-500 group-hover:hidden">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <Play
                    className="hidden h-3.5 w-6 fill-current text-zinc-100 group-hover:block"
                    aria-hidden="true"
                  />
                  <AlbumArt
                    coverKey={track.coverKey}
                    alt=""
                    sizes="40px"
                    className="h-10 w-10 shrink-0 rounded-xl border border-white/[0.08]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-100">
                      {track.title}
                    </p>
                    <p className="truncate text-xs text-zinc-400">{track.artist}</p>
                  </div>
                  <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-zinc-500">
                    {track.quality}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Recently Played */}
      {history.length > 0 && (
        <div className="mt-8">
          <h2 className="text-xs font-medium text-zinc-400">Recently Played</h2>
          <ul className="mt-2.5 divide-y divide-white/[0.04] border-t border-white/[0.07]">
            {history.slice(0, 6).map((track, idx) => (
              <li key={`${track.id}-hist-${idx}`}>
                <button
                  type="button"
                  onClick={() => onSelectTrack(track)}
                  onMouseEnter={() => onWarmTrack(track)}
                  aria-label={`Replay ${track.title}`}
                  className="flex w-full min-h-[54px] items-center gap-3.5 rounded-2xl px-3 py-2 text-left text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber-300"
                >
                  <AlbumArt
                    coverKey={track.coverKey}
                    alt=""
                    sizes="36px"
                    className="h-9 w-9 shrink-0 rounded-xl opacity-80"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{track.title}</p>
                    <p className="truncate text-xs text-zinc-500">{track.artist}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
