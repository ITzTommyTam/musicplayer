export interface FrequencyMetrics {
  bass: number;
  mid: number;
  treble: number;
  overall: number;
}

export interface WavePoint {
  x: number;
  y: number;
}

/**
 * Smooth Hann window `[0..1]` that gracefully tapers wave displacement to 0 at both
 * horizontal edges (`t = 0` and `t = 1`) so ribbons dissolve organically with zero hard clips.
 */
export function hannWindow(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 * (1 - Math.cos(2 * Math.PI * clamped));
}

/**
 * Maps raw FFT frequency magnitudes (`0..255`) into `bandCount` perceptually weighted
 * normalized bands (`0..1`) using an exponential frequency curve so musical bass and
 * vocal mids occupy the richest portion of the wave rather than compressing into 2 bins.
 */
export function extractFrequencyBands(
  frequencyData: Uint8Array,
  bandCount: number
): number[] {
  if (bandCount <= 0) return [];
  const binCount = frequencyData.length;
  if (binCount === 0) return new Array<number>(bandCount).fill(0);

  // Use the musically active ~78% of FFT bins (avoids dead ultra-high Nyquist bins)
  const usableBins = Math.max(1, Math.floor(binCount * 0.78));
  const result = new Array<number>(bandCount);

  for (let i = 0; i < bandCount; i += 1) {
    const startFrac = Math.pow(i / bandCount, 1.45);
    const endFrac = Math.pow((i + 1) / bandCount, 1.45);
    const startIdx = Math.min(usableBins - 1, Math.floor(startFrac * usableBins));
    const endIdx = Math.min(usableBins, Math.max(startIdx + 1, Math.ceil(endFrac * usableBins)));

    let sum = 0;
    let peak = 0;
    const count = endIdx - startIdx;
    for (let b = startIdx; b < endIdx; b += 1) {
      const val = frequencyData[b] / 255;
      sum += val;
      if (val > peak) peak = val;
    }

    const avg = count > 0 ? sum / count : 0;
    // Blend average + peak for responsive transients without jitter
    const blended = avg * 0.65 + peak * 0.35;
    result[i] = Math.max(0, Math.min(1, blended));
  }

  return result;
}

/**
 * Summarizes FFT spectrum energy into bass, mid, treble, and overall intensity `[0..1]`.
 */
export function computeBandMetrics(frequencyData: Uint8Array): FrequencyMetrics {
  const len = frequencyData.length;
  if (len === 0) return { bass: 0, mid: 0, treble: 0, overall: 0 };

  const bassEnd = Math.max(1, Math.floor(len * 0.12));
  const midEnd = Math.max(bassEnd + 1, Math.floor(len * 0.48));
  const trebleEnd = Math.max(midEnd + 1, Math.floor(len * 0.82));

  const avgSlice = (from: number, to: number) => {
    let acc = 0;
    const count = Math.max(1, to - from);
    for (let i = from; i < to; i += 1) {
      acc += frequencyData[i] / 255;
    }
    return Math.max(0, Math.min(1, acc / count));
  };

  const bass = avgSlice(0, bassEnd);
  const mid = avgSlice(bassEnd, midEnd);
  const treble = avgSlice(midEnd, trebleEnd);
  const overall = Math.min(1, bass * 0.45 + mid * 0.38 + treble * 0.17);

  return { bass, mid, treble, overall };
}

/**
 * Asymmetric attack/release smoothing so wave peaks rise sharply on drum hits and
 * relax fluidly like silk on decay.
 */
export function smoothValues(
  previous: ReadonlyArray<number>,
  target: ReadonlyArray<number>,
  attack = 0.38,
  release = 0.14
): number[] {
  const len = target.length;
  const out = new Array<number>(len);
  for (let i = 0; i < len; i += 1) {
    const prev = i < previous.length ? previous[i] : 0;
    const next = target[i];
    const factor = next > prev ? attack : release;
    out[i] = prev + (next - prev) * factor;
  }
  return out;
}

/**
 * Generates smooth horizontal wave contour points driven by live frequency bands
 * with gentle harmonic modulation and Hann-windowed edge tapering.
 */
export function buildWaveContour(
  bands: ReadonlyArray<number>,
  width: number,
  height: number,
  phase: number,
  amplitudeScale: number,
  polarity: 1 | -1 = 1
): WavePoint[] {
  const count = bands.length;
  if (count < 2 || width <= 0 || height <= 0) return [];

  const centerY = height * 0.5;
  const maxAmp = height * 0.44 * amplitudeScale;
  const points: WavePoint[] = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const x = t * width;
    const win = hannWindow(t);

    // Symmetrically mirror bands from center outward so bass blooms at the heart of the stage
    const distFromCenter = Math.abs(t - 0.5) * 2; // 0 at center, 1 at edges
    const bandIndex = Math.min(count - 1, Math.floor(distFromCenter * (count - 1)));
    const energy = bands[bandIndex] ?? 0;

    // Gentle acoustic travelling wave carrier modulated by real FFT frequency energy
    const carrier =
      0.58 +
      0.42 * Math.sin(t * Math.PI * 5.5 + phase) * Math.cos(t * Math.PI * 2.2 - phase * 0.6);
    const displacement = (energy * 0.88 + 0.04) * carrier * win * maxAmp;

    points[i] = {
      x,
      y: centerY - polarity * displacement,
    };
  }

  return points;
}
