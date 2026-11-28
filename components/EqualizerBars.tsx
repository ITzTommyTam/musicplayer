'use client';

import { motion } from 'motion/react';

interface EqualizerBarsProps {
  isPlaying: boolean;
  className?: string;
}

export function EqualizerBars({ isPlaying, className = '' }: EqualizerBarsProps) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-3.5 items-end gap-[2.5px] ${className}`}
    >
      {[0, 1, 2].map((bar) => (
        <motion.span
          key={bar}
          className="h-full w-[2.5px] origin-bottom rounded-full bg-amber-300"
          animate={
            isPlaying
              ? {
                  scaleY:
                    bar === 0
                      ? [0.32, 0.95, 0.45, 0.85, 0.32]
                      : bar === 1
                        ? [0.75, 0.35, 1, 0.4, 0.75]
                        : [0.45, 0.88, 0.3, 0.92, 0.45],
                }
              : { scaleY: 0.25 }
          }
          transition={
            isPlaying
              ? {
                  duration: 0.95 + bar * 0.14,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }
              : { duration: 0.2 }
          }
        />
      ))}
    </span>
  );
}
