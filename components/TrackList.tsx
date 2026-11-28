'use client';

import { useRef, type RefObject } from 'react';
import { Pause, Play, RefreshCw, RotateCcw, Search, SearchX, Shuffle, X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  getTrackRowIconState,
  type CollectionFilter,
  type Track,
} from '@/lib/music';
import { AlbumArt } from './AlbumArt';
import { EqualizerBars } from './EqualizerBars';

interface TrackListProps {
  tracks: Track[];
  allTracksCount: number;
  activeTrackId: string | null;
  isPlaying: boolean;
  collections: CollectionFilter[];
  selectedCollection: string;
  searchQuery: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  isRefreshing: boolean;
  onSearchChange: (value: string) => void;
  onSelectCollection: (key: string) => void;
  onSelectTrack: (track: Track) => void;
  onWarmTrack: (track: Track) => void;
  onPlayAll: () => void;
  onShuffleAll: () => void;
  onRefreshLibrary: () => void;
  onClearFilters: () => void;
}

export function TrackList({
  tracks,
  allTracksCount,
  activeTrackId,
  isPlaying,
  collections,
  selectedCollection,
  searchQuery,
  searchInputRef,
  isRefreshing,
  onSearchChange,
  onSelectCollection,
  onSelectTrack,
  onWarmTrack,
  onPlayAll,
  onShuffleAll,
  onRefreshLibrary,
  onClearFilters,
}: TrackListProps) {
  const isFiltered = searchQuery.trim().length > 0 || selectedCollection !== 'all';
  const hoverWarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleHoverWarm = (track: Track) => {
    if (hoverWarmTimerRef.current) {
      clearTimeout(hoverWarmTimerRef.current);
    }
    hoverWarmTimerRef.current = setTimeout(() => {
      onWarmTrack(track);
    }, 220);
  };

  const cancelHoverWarm = () => {
    if (hoverWarmTimerRef.current) {
      clearTimeout(hoverWarmTimerRef.current);
      hoverWarmTimerRef.current = null;
    }
  };

  return (
    <section aria-label="Music Library" className="min-w-0 flex-1">
      {/* Clean iOS-style Large Title Header (No Top Nav Bar) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
            Library
          </h1>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-zinc-400">
            <span className="tabular-nums" data-testid="track-count">
              {isFiltered
                ? `${tracks.length} of ${allTracksCount} tracks`
                : `${allTracksCount} tracks`}
            </span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span>Continuous Play</span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span>FLAC Lossless</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onPlayAll}
            disabled={tracks.length === 0}
            className="inline-flex h-9 items-center gap-2 rounded-full bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 transition-all duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Play All</span>
          </button>
          <button
            type="button"
            onClick={onShuffleAll}
            disabled={tracks.length === 0}
            className="inline-flex h-9 items-center gap-2 rounded-full border border-white/[0.11] bg-white/[0.05] px-4 text-xs font-medium text-zinc-100 backdrop-blur-xl transition-colors duration-150 hover:bg-white/[0.1] active:scale-[0.98] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 whitespace-nowrap shrink-0"
          >
            <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Shuffle</span>
          </button>
          <button
            type="button"
            onClick={onRefreshLibrary}
            disabled={isRefreshing}
            aria-label="Scan library for new tracks"
            title="Scan for new tracks"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.11] bg-white/[0.05] text-zinc-200 backdrop-blur-xl transition-colors duration-150 hover:bg-white/[0.1] hover:text-white active:scale-[0.96] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-amber-300' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Inline iOS-style Frosted Search Bar */}
      <div className="relative mt-5">
        <label htmlFor="track-search" className="sr-only">
          Search songs or artists
        </label>
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
          aria-hidden="true"
        />
        <input
          ref={searchInputRef}
          id="track-search"
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search songs, artists, or albums…"
          className="h-10 w-full rounded-2xl border border-white/[0.1] bg-zinc-950/45 pl-10 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 backdrop-blur-xl transition-colors focus:border-amber-300/45 focus:bg-zinc-950/65 focus:outline-none"
        />
        {searchQuery.length > 0 && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-zinc-400 hover:bg-white/[0.1] hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Interactive Collection Filter Tabs */}
      <div
        role="tablist"
        aria-label="Filter by collection"
        className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-1.5"
      >
        {collections.map((col) => {
          const active = selectedCollection === col.key;
          return (
            <button
              key={col.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectCollection(col.key)}
              className={`relative min-h-[34px] rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                active
                  ? 'text-zinc-950'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="collection-tab-active"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  className="absolute inset-0 rounded-full bg-zinc-100"
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <span>{col.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-zinc-600' : 'text-zinc-500'
                  }`}
                >
                  {col.count}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Track List Rows */}
      <div className="mt-3.5 border-t border-white/[0.08]">
        {tracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-zinc-950/50 text-zinc-400 backdrop-blur-xl">
              <SearchX className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-4 text-sm font-medium text-zinc-200">
              No matching tracks found
            </p>
            <p className="mt-1 text-xs text-zinc-400 max-w-xs">
              Try searching for a song title or artist like YOASOBI, Kotoha×MIMI, supercell, or reset your filters.
            </p>
            {isFiltered && (
              <button
                type="button"
                onClick={onClearFilters}
                className="mt-5 inline-flex h-9 items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.06] px-4 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.05]" data-testid="track-list">
            {tracks.map((track, idx) => {
              const isActive = track.id === activeTrackId;
              const rowState = getTrackRowIconState(isActive, isPlaying);

              return (
                <li key={track.id}>
                  <button
                    type="button"
                    onClick={() => onSelectTrack(track)}
                    onMouseEnter={() => scheduleHoverWarm(track)}
                    onMouseLeave={cancelHoverWarm}
                    aria-current={isActive ? 'true' : undefined}
                    data-row-state={rowState}
                    aria-label={`${rowState === 'playing' ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
                    className={`group flex w-full min-h-[60px] items-center gap-3.5 rounded-2xl px-3 py-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber-300 ${
                      isActive
                        ? 'bg-white/[0.08] text-zinc-50 backdrop-blur-md'
                        : 'text-zinc-200 hover:bg-white/[0.05]'
                    }`}
                  >
                    {/* Index / Equalizer / Play Indicator (NEVER shows Pause when not playing!) */}
                    <div className="flex w-7 shrink-0 items-center justify-center">
                      {rowState === 'playing' ? (
                        <>
                          <EqualizerBars isPlaying className="group-hover:hidden" />
                          <Pause
                            className="hidden h-3.5 w-3.5 fill-current text-amber-300 group-hover:block"
                            aria-hidden="true"
                          />
                        </>
                      ) : rowState === 'selected-paused' ? (
                        <Play
                          className="ml-0.5 h-3.5 w-3.5 fill-current text-amber-300"
                          aria-hidden="true"
                        />
                      ) : (
                        <>
                          <span className="font-mono text-xs tabular-nums text-zinc-500 group-hover:hidden">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <Play
                            className="ml-0.5 hidden h-3.5 w-3.5 fill-current text-zinc-100 group-hover:block"
                            aria-hidden="true"
                          />
                        </>
                      )}
                    </div>

                    {/* Square thumbnail */}
                    <AlbumArt
                      coverKey={track.coverKey}
                      alt=""
                      sizes="42px"
                      priority={idx === 0}
                      className="h-10.5 w-10.5 shrink-0 rounded-xl border border-white/[0.1]"
                    />

                    {/* Title & Artist */}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-sm font-medium ${
                          isActive ? 'text-amber-200' : 'text-zinc-100'
                        }`}
                      >
                        {track.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-zinc-400">
                        {track.artist}
                        <span className="mx-1.5 text-zinc-600 sm:hidden" aria-hidden="true">
                          ·
                        </span>
                        <span className="sm:hidden text-zinc-500">{track.album}</span>
                      </p>
                    </div>

                    {/* Album & Format metadata (Desktop, clean unboxed text) */}
                    <div className="hidden sm:flex flex-col items-end justify-center text-right shrink-0 max-w-[200px]">
                      <span className="truncate max-w-full text-xs text-zinc-400">
                        {track.album}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500">
                        {track.quality}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
