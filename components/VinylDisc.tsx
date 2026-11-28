'use client';

import type { CoverKey } from '@/lib/music';
import { AlbumArt } from './AlbumArt';

interface VinylDiscProps {
  coverKey: CoverKey;
  title: string;
  isPlaying: boolean;
  size?: 'mini' | 'card' | 'stage';
  showTonearm?: boolean;
  priority?: boolean;
}

export function VinylDisc({
  coverKey,
  title,
  isPlaying,
  size = 'card',
  showTonearm = false,
  priority = false,
}: VinylDiscProps) {
  const isMini = size === 'mini';

  const dimensions =
    size === 'mini'
      ? 'h-9 w-9'
      : size === 'stage'
        ? 'h-[248px] w-[248px] sm:h-[296px] sm:w-[296px]'
        : 'h-[224px] w-[224px] sm:h-[244px] sm:w-[244px]';

  const labelSize =
    size === 'mini'
      ? 'h-[58%] w-[58%]'
      : size === 'stage'
        ? 'h-[48%] w-[48%]'
        : 'h-[50%] w-[50%]';

  const spindleSize =
    size === 'mini' ? 'h-2 w-2' : size === 'stage' ? 'h-5 w-5' : 'h-4 w-4';

  return (
    <div
      data-testid={size === 'mini' ? 'vinyl-disc-mini' : 'vinyl-disc'}
      data-playing={isPlaying ? 'true' : 'false'}
      className={`relative inline-flex items-center justify-center select-none ${dimensions}`}
    >
      {/* Subtle outer halo behind the disc when playing */}
      {!isMini && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-3 rounded-full bg-white/[0.06] blur-2xl transition-opacity duration-700 ${
            isPlaying ? 'opacity-90' : 'opacity-25'
          }`}
        />
      )}

      {/* Rotating Vinyl Record */}
      <div
        className={`relative h-full w-full rounded-full ${
          isMini ? 'vinyl-spin-mini' : 'vinyl-spin'
        } shadow-[0_24px_60px_-14px_rgba(0,0,0,0.92)]`}
        style={{
          animationPlayState: isPlaying ? 'running' : 'paused',
          background:
            'repeating-radial-gradient(circle at center, #0e0e12 0px, #0e0e12 2px, #17171d 2.5px, #0a0a0d 4.5px)',
        }}
      >
        {/* Rim highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/[0.14]"
        />

        {/* Angled metallic vinyl light sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full opacity-55"
          style={{
            background:
              'conic-gradient(from 35deg, transparent 0deg, rgba(255,255,255,0.16) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.12) 212deg, transparent 250deg)',
          }}
        />

        {/* Inner vinyl run-out groove ring */}
        {!isMini && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[22%] rounded-full border border-white/[0.07]"
          />
        )}

        {/* Center Album Art Label */}
        <div
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border border-white/[0.2] shadow-inner ${labelSize}`}
        >
          <AlbumArt
            coverKey={coverKey}
            alt={isMini ? '' : `${title} vinyl label`}
            sizes={isMini ? '36px' : size === 'stage' ? '160px' : '140px'}
            priority={priority}
            className="h-full w-full"
          />
        </div>

        {/* Center Metallic Spindle Hole */}
        <div
          aria-hidden="true"
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/25 bg-[#09090C] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] ${spindleSize}`}
        />
      </div>

      {/* Minimalist Precision Turntable Tonearm */}
      {showTonearm && !isMini && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-3 -top-2 z-20 origin-[16px_16px] transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{
            transform: isPlaying ? 'rotate(18deg)' : 'rotate(-6deg)',
          }}
        >
          {/* Pivot base */}
          <div className="h-8 w-8 rounded-full border border-white/20 bg-zinc-900/90 shadow-lg backdrop-blur-md flex items-center justify-center">
            <div className="h-2.5 w-2.5 rounded-full bg-zinc-300/80" />
          </div>
          {/* Arm rod */}
          <div className="ml-[14px] -mt-1 h-24 w-[3px] rounded-full bg-gradient-to-b from-zinc-200 via-zinc-400 to-zinc-300 shadow" />
          {/* Stylus cartridge head */}
          <div className="ml-[9px] -mt-1 h-5 w-3 -rotate-[18deg] rounded-sm border border-white/20 bg-zinc-200 shadow-md" />
        </div>
      )}
    </div>
  );
}
