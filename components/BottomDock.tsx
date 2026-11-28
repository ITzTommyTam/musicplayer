'use client';

import {
  Disc3,
  ListMusic,
  ListOrdered,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import type { RepeatMode, Track } from '@/lib/music';
import { formatTime } from '@/lib/music';
import { VinylDisc } from './VinylDisc';

export type AppView = 'library' | 'focus' | 'queue';

interface BottomDockProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  onFocusSearch: () => void;
  currentTrack: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  bufferedTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: typeof ListMusic }> = [
  { id: 'library', label: 'Library', icon: ListMusic },
  { id: 'focus', label: 'Focus', icon: Disc3 },
  { id: 'queue', label: 'Queue', icon: ListOrdered },
];

export function BottomDock({
  activeView,
  onChangeView,
  onFocusSearch,
  currentTrack,
  isPlaying,
  isBuffering,
  currentTime,
  bufferedTime,
  duration,
  volume,
  isMuted,
  isShuffle,
  repeatMode,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
}: BottomDockProps) {
  const [showVolumePopover, setShowVolumePopover] = useState(false);
  const [dragTime, setDragTime] = useState<number | null>(null);

  const displayedTime = dragTime !== null ? dragTime : currentTime;
  const progressPct = duration > 0 ? Math.min(100, (displayedTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedTime / duration) * 100) : 0;
  const effectiveVolume = isMuted ? 0 : volume;
  const repeatTitle =
    repeatMode === 'all'
      ? 'Repeat All'
      : repeatMode === 'one'
        ? 'Repeat One'
        : 'Repeat Off';

  const commitDrag = () => {
    if (dragTime !== null) {
      const target = dragTime;
      setDragTime(null);
      onSeek(target);
    }
  };

  return (
    <div
      data-testid="bottom-dock"
      className="fixed bottom-3 sm:bottom-5 left-1/2 z-40 w-[calc(100%-1.25rem)] sm:w-auto sm:min-w-[580px] sm:max-w-[680px] -translate-x-1/2"
    >
      <div className="relative rounded-[22px] border border-white/[0.12] bg-zinc-950/75 backdrop-blur-2xl shadow-[0_20px_60px_-14px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.09)]">
        {/* Zero-Lag Scrubber Line with Buffered Progress Indicator */}
        <div className="group relative h-2.5 w-full overflow-hidden rounded-t-[22px] flex items-center">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-white/[0.08]">
            <div
              className="absolute inset-y-0 left-0 bg-white/[0.22] transition-[width] duration-300"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="relative h-full bg-gradient-to-r from-amber-300/85 via-amber-200 to-white transition-[width] duration-75"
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
            onPointerUp={commitDrag}
            onTouchEnd={commitDrag}
            onKeyUp={commitDrag}
            onBlur={commitDrag}
            disabled={!currentTrack}
            aria-label="Seek track progress"
            className="audio-range relative z-10 h-3 w-full opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          />
        </div>

        {/* COMPACT DESKTOP iOS DOCK */}
        <div className="hidden md:flex items-center justify-between gap-3 px-3 pb-2 pt-0.5">
          {/* Left: Mini Spinning Vinyl + Compact Title */}
          <div className="flex min-w-0 max-w-[170px] items-center gap-2.5">
            {currentTrack ? (
              <button
                type="button"
                onClick={() => onChangeView(activeView === 'focus' ? 'library' : 'focus')}
                aria-label={`Open Focus view for ${currentTrack.title}`}
                className="group flex min-w-0 items-center gap-2.5 rounded-full pr-1.5 text-left transition-colors hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                <VinylDisc
                  coverKey={currentTrack.coverKey}
                  title={currentTrack.title}
                  isPlaying={isPlaying && !isBuffering}
                  size="mini"
                />
                <div className="min-w-0">
                  <p
                    data-testid="dock-track-title"
                    className="truncate text-xs font-medium text-zinc-100 group-hover:text-amber-200 transition-colors"
                  >
                    {currentTrack.title}
                  </p>
                  <p className="font-mono text-[10px] tabular-nums text-zinc-400 whitespace-nowrap">
                    {formatTime(displayedTime)} / {duration > 0 ? formatTime(duration) : '--:--'}
                  </p>
                </div>
              </button>
            ) : (
              <span className="text-[11px] text-zinc-500 pl-1">No track</span>
            )}
          </div>

          {/* Center: Compact Centered Playback Controls + Compact View Switcher */}
          <div className="flex items-center justify-center gap-2.5">
            <div
              className="flex items-center justify-center gap-0.5"
              role="group"
              aria-label="Playback controls"
            >
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label="Shuffle"
                aria-pressed={isShuffle}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                  isShuffle
                    ? 'bg-amber-300/18 text-amber-300'
                    : 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onPrev}
                disabled={!currentTrack}
                aria-label="Previous track"
                className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                <SkipBack className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={onTogglePlay}
                disabled={!currentTrack}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                aria-pressed={isPlaying}
                className="mx-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-zinc-50 text-zinc-950 shadow-md transition-colors hover:bg-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                {isBuffering ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-900 border-t-transparent" />
                ) : isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
              </motion.button>

              <button
                type="button"
                onClick={onNext}
                disabled={!currentTrack}
                aria-label="Next track"
                className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                <SkipForward className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={repeatTitle}
                aria-pressed={repeatMode !== 'off'}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                  repeatMode !== 'off'
                    ? 'bg-amber-300/18 text-amber-300'
                    : 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="h-5 w-px bg-white/[0.1]" aria-hidden="true" />

            {/* Compact Centered View Navigation */}
            <nav
              aria-label="View navigation"
              className="flex items-center gap-0.5 rounded-full bg-white/[0.05] p-0.5 border border-white/[0.06]"
            >
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const isActive = activeView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChangeView(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                      isActive ? 'text-zinc-950' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="dock-nav-active-desktop"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 rounded-full bg-zinc-100"
                        aria-hidden="true"
                      />
                    )}
                    <Icon className="relative z-10 h-3 w-3" aria-hidden="true" />
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Compact Volume Button with Hover Popover */}
          <div
            className="relative flex items-center"
            onMouseEnter={() => setShowVolumePopover(true)}
            onMouseLeave={() => setShowVolumePopover(false)}
          >
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              aria-pressed={isMuted}
              className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              {isMuted || effectiveVolume === 0 ? (
                <VolumeX className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <AnimatePresence>
              {showVolumePopover && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.96 }}
                  transition={{ duration: 0.14 }}
                  className="absolute bottom-full right-0 mb-2 flex items-center gap-2 rounded-full border border-white/[0.12] bg-zinc-950/90 px-3 py-2 shadow-xl backdrop-blur-2xl"
                >
                  <div className="relative flex w-24 items-center">
                    <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/[0.14]">
                      <div
                        className="h-full bg-zinc-100"
                        style={{ width: `${Math.round(effectiveVolume * 100)}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={effectiveVolume}
                      onChange={(e) => onVolumeChange(Number(e.target.value))}
                      aria-label="Volume"
                      className="audio-range relative z-10 h-4 w-full"
                    />
                  </div>
                  <span className="w-7 text-right font-mono text-[10px] tabular-nums text-zinc-300">
                    {Math.round(effectiveVolume * 100)}%
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* ULTRA-COMPACT MOBILE iOS DOCK (~82px total height) */}
        <div className="flex flex-col md:hidden">
          <div className="flex h-11 items-center justify-between gap-2 px-2.5">
            <button
              type="button"
              onClick={() => onChangeView('focus')}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              aria-label={currentTrack ? `Now playing: ${currentTrack.title}` : 'Open player'}
            >
              {currentTrack && (
                <VinylDisc
                  coverKey={currentTrack.coverKey}
                  title={currentTrack.title}
                  isPlaying={isPlaying && !isBuffering}
                  size="mini"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-zinc-100">
                  {currentTrack ? currentTrack.title : 'No track selected'}
                </p>
                <p className="truncate text-[10px] text-zinc-400">
                  {currentTrack ? currentTrack.artist : 'Ready'}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={onPrev}
                disabled={!currentTrack}
                aria-label="Previous track"
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 active:scale-95 disabled:opacity-35"
              >
                <SkipBack className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={!currentTrack}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-zinc-50 text-zinc-950 active:scale-95 disabled:opacity-35"
              >
                {isBuffering ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-900 border-t-transparent" />
                ) : isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                disabled={!currentTrack}
                aria-label="Next track"
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 active:scale-95 disabled:opacity-35"
              >
                <SkipForward className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>
            </div>
          </div>

          <nav
            aria-label="Primary navigation"
            className="grid grid-cols-4 items-center border-t border-white/[0.07] px-1"
          >
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const isActive = activeView === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeView(id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex h-9.5 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                    isActive ? 'text-amber-300' : 'text-zinc-400'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={onFocusSearch}
              className="flex h-9.5 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-zinc-400 transition-colors hover:text-zinc-100 whitespace-nowrap"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Search</span>
            </button>
          </nav>
        </div>
      </div>
    </div>
  );
}
