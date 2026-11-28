export const MAX_PLAYBACK_RETRIES = 3;
export const STALL_RECOVERY_MS = 12_000;
export const SEEK_STALL_RECOVERY_MS = 22_000;
export const BUFFER_INDICATOR_DELAY_MS = 250;

export interface PauseGuardInput {
  isSwitchingTrack: boolean;
  wantPlaying: boolean;
  ended: boolean;
  readyState: number;
  seeking: boolean;
}

/**
 * Determines whether a native HTMLMediaElement `pause` event is a transient
 * side-effect (track switch `audio.load()`, seeking, or mid-buffer hiccup)
 * rather than an explicit user/OS pause action.
 */
export function shouldIgnorePauseEvent(input: PauseGuardInput): boolean {
  if (input.isSwitchingTrack) return true;
  if (input.ended) return true;
  // During an active seek or before media has enough future data (HAVE_FUTURE_DATA = 3),
  // browsers may emit transient pause/suspend events while the user still intends to play.
  if (input.wantPlaying && (input.seeking || input.readyState < 3)) {
    return true;
  }
  return false;
}

export interface RecoveryPlan {
  shouldRetry: boolean;
  nextAttempt: number;
  delayMs: number;
  useFallbackProxy: boolean;
}

/**
 * Computes the next automatic recovery step when a stream stalls or errors.
 * Retries direct Cloudflare Worker first (with cache-busting query param), then
 * falls back to the same-origin capped-chunk `/api/stream` proxy on the final try.
 */
export function getRecoveryPlan(currentAttempts: number): RecoveryPlan {
  const nextAttempt = currentAttempts + 1;
  if (nextAttempt > MAX_PLAYBACK_RETRIES) {
    return {
      shouldRetry: false,
      nextAttempt,
      delayMs: 0,
      useFallbackProxy: false,
    };
  }

  const delays = [900, 2200, 3200];
  return {
    shouldRetry: true,
    nextAttempt,
    delayMs: delays[nextAttempt - 1] ?? 2500,
    useFallbackProxy: nextAttempt === MAX_PLAYBACK_RETRIES,
  };
}

/**
 * Appends a harmless cache-busting parameter to a stream URL during error recovery
 * so the browser discards any truncated/poisoned partial range entry.
 */
export function buildRetryStreamUrl(baseUrl: string, attempt: number): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}retry=${attempt}`;
}

export interface TimeRangeLike {
  length: number;
  start(index: number): number;
  end(index: number): number;
}

/**
 * Finds the buffered horizon relevant to the current playback position.
 */
export function resolveBufferedEnd(
  ranges: TimeRangeLike | null | undefined,
  currentTime: number
): number {
  if (!ranges || ranges.length === 0) return 0;

  for (let i = 0; i < ranges.length; i += 1) {
    const start = ranges.start(i);
    const end = ranges.end(i);
    if (start <= currentTime + 1.5 && end >= currentTime - 0.5) {
      return end;
    }
  }

  // Fallback to the range closest ahead of currentTime, or last range
  let best = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const end = ranges.end(i);
    if (end > best) best = end;
  }
  return best;
}
