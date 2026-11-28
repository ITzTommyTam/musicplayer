'use client';

import { useEffect, useRef } from 'react';
import {
  buildWaveContour,
  computeBandMetrics,
  extractFrequencyBands,
  hannWindow,
  smoothValues,
  type WavePoint,
} from '@/lib/audio-visualizer';
import type { CoverKey } from '@/lib/music';

interface WavePalette {
  crest: string;
  secondary: string;
  fillTop: string;
  fillBottom: string;
  glow: string;
  hairline: string;
}

const WAVE_PALETTES: Record<CoverKey, WavePalette> = {
  midnight: {
    crest: 'rgba(252, 211, 134, 0.95)',
    secondary: 'rgba(139, 158, 255, 0.65)',
    fillTop: 'rgba(242, 168, 102, 0.24)',
    fillBottom: 'rgba(108, 128, 232, 0.04)',
    glow: 'rgba(245, 186, 110, 0.45)',
    hairline: 'rgba(255, 255, 255, 0.14)',
  },
  translucent: {
    crest: 'rgba(196, 232, 255, 0.95)',
    secondary: 'rgba(132, 174, 246, 0.65)',
    fillTop: 'rgba(152, 206, 242, 0.22)',
    fillBottom: 'rgba(112, 148, 224, 0.04)',
    glow: 'rgba(164, 218, 250, 0.42)',
    hairline: 'rgba(255, 255, 255, 0.14)',
  },
  symphony: {
    crest: 'rgba(250, 218, 152, 0.95)',
    secondary: 'rgba(188, 156, 118, 0.65)',
    fillTop: 'rgba(236, 192, 122, 0.23)',
    fillBottom: 'rgba(168, 134, 96, 0.04)',
    glow: 'rgba(242, 200, 128, 0.42)',
    hairline: 'rgba(255, 255, 255, 0.14)',
  },
  underwater: {
    crest: 'rgba(146, 238, 232, 0.95)',
    secondary: 'rgba(84, 178, 224, 0.68)',
    fillTop: 'rgba(76, 204, 212, 0.24)',
    fillBottom: 'rgba(58, 134, 198, 0.04)',
    glow: 'rgba(112, 228, 224, 0.44)',
    hairline: 'rgba(255, 255, 255, 0.14)',
  },
};

const BAND_COUNT = 56;

function traceSmoothCurve(ctx: CanvasRenderingContext2D, points: ReadonlyArray<WavePoint>): void {
  if (points.length < 2) return;
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const midX = (points[i].x + points[i + 1].x) * 0.5;
    const midY = (points[i].y + points[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

interface AudioWaveVisualizerProps {
  analyser: AnalyserNode | null;
  coverKey: CoverKey;
  isPlaying: boolean;
}

export function AudioWaveVisualizer({
  analyser,
  coverKey,
  isPlaying,
}: AudioWaveVisualizerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ analyser, coverKey, isPlaying });

  useEffect(() => {
    propsRef.current = { analyser, coverKey, isPlaying };
  }, [analyser, coverKey, isPlaying]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let cssWidth = 560;
    let cssHeight = 84;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      cssWidth = Math.max(240, Math.round(rect.width));
      cssHeight = Math.max(64, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let smoothedBands = new Array<number>(BAND_COUNT).fill(0);
    let freqBuffer: Uint8Array<ArrayBuffer> | null = null;
    let timeBuffer: Uint8Array<ArrayBuffer> | null = null;
    let phase = 0;
    let smoothedEnergy = 0;
    let lastNow = performance.now();
    let rafId = 0;

    const drawFrame = (now: number) => {
      const dt = Math.min(48, now - lastNow) / 16.667;
      lastNow = now;

      const { analyser: activeAnalyser, coverKey: activeCover, isPlaying: activePlaying } =
        propsRef.current;
      const palette = WAVE_PALETTES[activeCover] ?? WAVE_PALETTES.underwater;

      let targetBands: number[];
      let overall = 0;
      let bass = 0;
      let treble = 0;
      let hasTimeDomain = false;

      if (activeAnalyser && activePlaying) {
        const binCount = activeAnalyser.frequencyBinCount;
        if (!freqBuffer || freqBuffer.length !== binCount) {
          freqBuffer = new Uint8Array(new ArrayBuffer(binCount));
        }
        if (!timeBuffer || timeBuffer.length !== activeAnalyser.fftSize) {
          timeBuffer = new Uint8Array(new ArrayBuffer(activeAnalyser.fftSize));
        }
        activeAnalyser.getByteFrequencyData(freqBuffer);
        activeAnalyser.getByteTimeDomainData(timeBuffer);
        targetBands = extractFrequencyBands(freqBuffer, BAND_COUNT);
        const metrics = computeBandMetrics(freqBuffer);
        overall = metrics.overall;
        bass = metrics.bass;
        treble = metrics.treble;
        hasTimeDomain = true;
      } else {
        targetBands = new Array<number>(BAND_COUNT).fill(0);
      }

      smoothedBands = smoothValues(smoothedBands, targetBands, 0.42, 0.14);
      smoothedEnergy += (overall - smoothedEnergy) * (overall > smoothedEnergy ? 0.32 : 0.12);
      phase += (0.045 + bass * 0.08 + smoothedEnergy * 0.04) * dt;

      // Expose quantized live signal energy for non-intrusive inspection/verification
      canvas.dataset.signalEnergy = smoothedEnergy.toFixed(3);

      const width = cssWidth;
      const height = cssHeight;
      const centerY = height * 0.5;

      ctx.clearRect(0, 0, width, height);

      // Subtle resting center acoustic horizon
      const horizonGrad = ctx.createLinearGradient(0, 0, width, 0);
      horizonGrad.addColorStop(0, 'rgba(255,255,255,0)');
      horizonGrad.addColorStop(0.18, palette.hairline);
      horizonGrad.addColorStop(0.82, palette.hairline);
      horizonGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = horizonGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, centerY);
      ctx.lineTo(width, centerY);
      ctx.stroke();

      // Build upper and mirrored lower silk frequency contours
      const activity = Math.max(0.06, Math.min(1.15, 0.22 + smoothedEnergy * 1.15));
      const upperPoints = buildWaveContour(smoothedBands, width, height, phase, activity, 1);
      const lowerPoints = buildWaveContour(
        smoothedBands,
        width,
        height,
        phase * 0.88 + 0.9,
        activity * 0.72,
        -1
      );

      // Layer 1: Luminous harmonic translucent fill between mirrored waves
      if (upperPoints.length > 1 && lowerPoints.length > 1) {
        const fillGrad = ctx.createLinearGradient(0, centerY - height * 0.42, 0, centerY + height * 0.42);
        fillGrad.addColorStop(0, palette.fillTop);
        fillGrad.addColorStop(0.5, palette.fillBottom);
        fillGrad.addColorStop(1, palette.fillTop);

        ctx.save();
        ctx.fillStyle = fillGrad;
        ctx.beginPath();
        traceSmoothCurve(ctx, upperPoints);
        const reversedLower = [...lowerPoints].reverse();
        for (let i = 0; i < reversedLower.length; i += 1) {
          ctx.lineTo(reversedLower[i].x, reversedLower[i].y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Layer 2: Secondary lower acoustic harmonic ribbon
      if (lowerPoints.length > 1) {
        ctx.save();
        ctx.strokeStyle = palette.secondary;
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        traceSmoothCurve(ctx, lowerPoints);
        ctx.stroke();
        ctx.restore();
      }

      // Layer 3: Real-time time-domain oscilloscope filament synced to instantaneous audio pressure
      if (hasTimeDomain && timeBuffer && smoothedEnergy > 0.015) {
        ctx.save();
        const samples = timeBuffer.length;
        const step = Math.max(1, Math.floor(samples / 72));
        const oscPoints: WavePoint[] = [];
        const oscAmp = height * (0.28 + treble * 0.24);
        for (let i = 0; i < samples; i += step) {
          const t = i / (samples - 1);
          const centered = (timeBuffer[i] - 128) / 128;
          const y = centerY + centered * hannWindow(t) * oscAmp;
          oscPoints.push({ x: t * width, y });
        }
        ctx.strokeStyle = palette.secondary;
        ctx.globalAlpha = 0.45 + treble * 0.45;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        traceSmoothCurve(ctx, oscPoints);
        ctx.stroke();
        ctx.restore();
      }

      // Layer 4: Primary crest frequency ribbon with gentle energy-coupled luminance
      if (upperPoints.length > 1) {
        ctx.save();
        ctx.strokeStyle = palette.crest;
        ctx.lineWidth = 2.0;
        ctx.lineCap = 'round';
        ctx.shadowColor = palette.glow;
        ctx.shadowBlur = 4 + smoothedEnergy * 14;
        ctx.beginPath();
        traceSmoothCurve(ctx, upperPoints);
        ctx.stroke();
        ctx.restore();
      }

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame(performance.now());

    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative mt-5 h-20 w-full overflow-hidden sm:h-[88px]"
      style={{
        maskImage: 'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
        WebkitMaskImage:
          'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
      }}
    >
      <canvas
        ref={canvasRef}
        data-testid="focus-wave-visualizer"
        role="img"
        aria-label={
          isPlaying
            ? 'Live frequency-responsive audio wave visualizer'
            : 'Audio wave visualizer resting'
        }
        className="h-full w-full"
      />
    </div>
  );
}
