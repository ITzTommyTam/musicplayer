'use client';

import { useEffect, useRef } from 'react';
import type { CoverKey } from '@/lib/music';

interface SmokePalette {
  primary: [number, number, number];
  secondary: [number, number, number];
  accent: [number, number, number];
  cssGlowA: string;
  cssGlowB: string;
}

const SMOKE_PALETTES: Record<CoverKey, SmokePalette> = {
  midnight: {
    primary: [242, 168, 102], // warm amber incense smoke
    secondary: [108, 128, 232], // twilight indigo mist
    accent: [176, 118, 224], // soft violet plume
    cssGlowA: 'rgba(242, 168, 102, 0.24)',
    cssGlowB: 'rgba(108, 128, 232, 0.24)',
  },
  translucent: {
    primary: [152, 206, 242], // moonlit silver-blue mist
    secondary: [112, 148, 224], // calm dusk blue
    accent: [236, 194, 148], // distant warm lantern haze
    cssGlowA: 'rgba(152, 206, 242, 0.24)',
    cssGlowB: 'rgba(112, 148, 224, 0.22)',
  },
  symphony: {
    primary: [236, 192, 122], // warm champagne gold smoke
    secondary: [168, 134, 96], // smoked bronze haze
    accent: [122, 146, 192], // cool slate mist
    cssGlowA: 'rgba(236, 192, 122, 0.24)',
    cssGlowB: 'rgba(122, 146, 192, 0.20)',
  },
  underwater: {
    primary: [76, 204, 212], // luminous ocean teal vapor
    secondary: [58, 134, 198], // abyssal sapphire smoke
    accent: [134, 228, 206], // ethereal seafoam wisp
    cssGlowA: 'rgba(76, 204, 212, 0.25)',
    cssGlowB: 'rgba(58, 134, 198, 0.23)',
  },
};

interface SmokePuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rotation: number;
  rotationSpeed: number;
  alpha: number;
  phase: number;
  colorSlot: 0 | 1 | 2;
  spriteIndex: number;
}

function createSmokeSprite(
  rgb: [number, number, number],
  seed: number
): HTMLCanvasElement {
  const size = 256;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const [r, g, b] = rgb;
  // Multi-lobe organic cloud puff (asymmetric wispy smoke shape, not a rigid circle)
  const lobes = [
    { dx: 0, dy: 0, rad: 0.44, a: 0.26 },
    { dx: Math.cos(seed) * 0.16, dy: Math.sin(seed) * 0.14, rad: 0.36, a: 0.22 },
    { dx: Math.cos(seed + 2.1) * 0.19, dy: Math.sin(seed + 2.1) * 0.16, rad: 0.34, a: 0.19 },
    { dx: Math.cos(seed + 4.3) * 0.14, dy: Math.sin(seed + 4.3) * 0.18, rad: 0.31, a: 0.18 },
  ];

  for (const lobe of lobes) {
    const cx = size * (0.5 + lobe.dx);
    const cy = size * (0.5 + lobe.dy);
    const rad = size * lobe.rad;
    const grad = ctx.createRadialGradient(cx, cy, rad * 0.04, cx, cy, rad);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${lobe.a})`);
    grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, ${lobe.a * 0.48})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return off;
}

interface AmbientBackdropProps {
  coverKey: CoverKey;
  isPlaying: boolean;
}

export function AmbientBackdrop({ coverKey, isPlaying }: AmbientBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ coverKey, isPlaying });
  const spritesRef = useRef<HTMLCanvasElement[]>([]);

  useEffect(() => {
    stateRef.current.coverKey = coverKey;
    stateRef.current.isPlaying = isPlaying;

    const palette = SMOKE_PALETTES[coverKey] ?? SMOKE_PALETTES.underwater;
    if (typeof document !== 'undefined') {
      spritesRef.current = [
        createSmokeSprite(palette.primary, 0.7),
        createSmokeSprite(palette.secondary, 2.4),
        createSmokeSprite(palette.accent, 4.1),
      ];
    }
  }, [coverKey, isPlaying]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;

    const resize = () => {
      // Half-resolution canvas scaled cleanly via CSS + blur for buttery smooth volumetric smoke
      width = Math.max(320, Math.floor(window.innerWidth * 0.55));
      height = Math.max(320, Math.floor(window.innerHeight * 0.55));
      canvas.width = width;
      canvas.height = height;
    };
    resize();
    window.addEventListener('resize', resize);

    const palette = SMOKE_PALETTES[stateRef.current.coverKey] ?? SMOKE_PALETTES.underwater;
    spritesRef.current = [
      createSmokeSprite(palette.primary, 0.7),
      createSmokeSprite(palette.secondary, 2.4),
      createSmokeSprite(palette.accent, 4.1),
    ];

    // Seed 20 billowing volumetric smoke puffs distributed naturally across the viewport
    const puffs: SmokePuff[] = Array.from({ length: 20 }, (_, i) => {
      const col = i % 5;
      const row = Math.floor(i / 5);
      return {
        x: ((col + 0.5 + (Math.sin(i * 1.9) * 0.35)) / 5) * width,
        y: ((row + 0.5 + (Math.cos(i * 2.3) * 0.35)) / 4) * height,
        vx: (0.18 + (i % 4) * 0.08) * (i % 2 === 0 ? 1 : -0.65),
        vy: -(0.14 + (i % 3) * 0.08),
        radius: Math.max(width, height) * (0.24 + (i % 4) * 0.06),
        rotation: (i * 0.9) % (Math.PI * 2),
        rotationSpeed: (i % 2 === 0 ? 1 : -1) * (0.0018 + (i % 3) * 0.0008),
        alpha: 0.42 + (i % 4) * 0.1,
        phase: i * 1.17,
        colorSlot: (i % 3) as 0 | 1 | 2,
        spriteIndex: i % 3,
      };
    });

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(48, now - lastTime) / 16.667;
      lastTime = now;
      const speedMult = stateRef.current.isPlaying ? 1.55 : 0.78;
      elapsed += 0.012 * dt * speedMult;

      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'screen';

      const sprites = spritesRef.current;

      for (const puff of puffs) {
        // Organic swirling smoke curl drift
        const curlX = Math.sin(elapsed * 0.7 + puff.phase + puff.y * 0.004) * 0.42;
        const curlY = Math.cos(elapsed * 0.55 + puff.phase + puff.x * 0.003) * 0.24;

        puff.x += (puff.vx + curlX) * dt * speedMult;
        puff.y += (puff.vy + curlY) * dt * speedMult;
        puff.rotation += puff.rotationSpeed * dt * speedMult;

        const pad = puff.radius * 0.65;
        if (puff.y < -pad) {
          puff.y = height + pad * 0.75;
          puff.x = ((puff.x + width * 0.23) % width + width) % width;
        }
        if (puff.x < -pad) puff.x = width + pad * 0.7;
        if (puff.x > width + pad) puff.x = -pad * 0.7;

        const breath = 0.88 + Math.sin(elapsed * 0.9 + puff.phase) * 0.16;
        const drawSize = puff.radius * 2 * breath;
        const sprite = sprites[puff.spriteIndex];
        if (!sprite) continue;

        ctx.save();
        ctx.translate(puff.x, puff.y);
        ctx.rotate(puff.rotation);
        ctx.globalAlpha =
          puff.alpha *
          (stateRef.current.isPlaying ? 1.0 : 0.78) *
          (0.84 + Math.sin(elapsed * 0.65 + puff.phase) * 0.16);
        ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
        ctx.restore();
      }

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame(performance.now());

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  const palette = SMOKE_PALETTES[coverKey] ?? SMOKE_PALETTES.underwater;

  return (
    <div
      aria-hidden="true"
      data-testid="ambient-backdrop"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#060609]"
    >
      {/* Base billowing mist layer */}
      <div
        className="aurora-a absolute -left-[12%] -top-[10%] h-[62vw] max-h-[700px] w-[62vw] max-w-[700px] rounded-full blur-[110px] transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle, ${palette.cssGlowA} 0%, transparent 70%)`,
          animationDuration: isPlaying ? '14s' : '22s',
        }}
      />
      <div
        className="aurora-b absolute -bottom-[15%] -right-[8%] h-[64vw] max-h-[720px] w-[64vw] max-w-[720px] rounded-full blur-[115px] transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle, ${palette.cssGlowB} 0%, transparent 70%)`,
          animationDuration: isPlaying ? '17s' : '26s',
        }}
      />

      {/* Live volumetric billowing smoke canvas */}
      <canvas
        ref={canvasRef}
        data-testid="smoke-canvas"
        className="h-full w-full opacity-95 blur-[18px] scale-110"
      />

      {/* Whisper-light edge vignette so smoke stays lush while text stays crisp */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(6,6,9,0.08)_0%,rgba(6,6,9,0.52)_100%)]" />
    </div>
  );
}
