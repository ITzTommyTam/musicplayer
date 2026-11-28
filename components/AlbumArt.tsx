'use client';

import Image, { type StaticImageData } from 'next/image';
import { Disc3 } from 'lucide-react';
import { useState } from 'react';
import type { CoverKey } from '@/lib/music';

import coverMidnight from '@/src/assets/images/cover_midnight_vinyl_1795869745322.jpg';
import coverTranslucent from '@/src/assets/images/cover_translucent_night_1795869746822.jpg';
import coverSymphony from '@/src/assets/images/cover_symphony_gold_1795869748041.jpg';
import coverUnderwater from '@/src/assets/images/cover_underwater_prism_1795869748198.jpg';

const COVER_MAP: Record<CoverKey, { src: StaticImageData; scaleClass: string; fallbackBg: string }> = {
  midnight: {
    src: coverMidnight,
    scaleClass: 'scale-[1.15]',
    fallbackBg: 'from-slate-900 via-zinc-900 to-amber-950/60',
  },
  translucent: {
    src: coverTranslucent,
    scaleClass: 'scale-[1.10]',
    fallbackBg: 'from-slate-800 via-zinc-900 to-sky-950/50',
  },
  symphony: {
    src: coverSymphony,
    scaleClass: 'scale-[1.03]',
    fallbackBg: 'from-zinc-900 via-stone-900 to-amber-950/50',
  },
  underwater: {
    src: coverUnderwater,
    scaleClass: 'scale-[1.04]',
    fallbackBg: 'from-slate-950 via-teal-950/70 to-zinc-950',
  },
};

interface AlbumArtProps {
  coverKey: CoverKey;
  alt: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
}

export function AlbumArt({
  coverKey,
  alt,
  sizes = '(max-width: 768px) 80px, 320px',
  priority = false,
  className = '',
}: AlbumArtProps) {
  const [hasError, setHasError] = useState(false);
  const config = COVER_MAP[coverKey] ?? COVER_MAP.midnight;

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${config.fallbackBg} ${className}`}
    >
      {hasError ? (
        <div className="flex h-full w-full items-center justify-center text-zinc-500">
          <Disc3 className="h-1/3 w-1/3 stroke-[1.5]" aria-hidden="true" />
        </div>
      ) : (
        <Image
          src={config.src}
          alt={alt}
          fill
          sizes={sizes}
          priority={priority}
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className={`object-cover ${config.scaleClass} select-none`}
        />
      )}
    </div>
  );
}
