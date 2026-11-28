interface AudioAnalyserGraph {
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  analyser: AnalyserNode;
}

const graphRegistry = new WeakMap<HTMLAudioElement, AudioAnalyserGraph>();

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (typeof AudioContext !== 'undefined') return AudioContext;
  const win = window as unknown as { webkitAudioContext?: typeof AudioContext };
  return win.webkitAudioContext ?? null;
}

/**
 * Lazily creates and wires a singleton Web Audio `AudioContext -> AnalyserNode -> destination`
 * graph for the given `HTMLAudioElement`, and resumes suspended contexts during user gestures.
 */
export function ensureAudioAnalyser(audio: HTMLAudioElement | null): AnalyserNode | null {
  if (!audio) return null;

  const existing = graphRegistry.get(audio);
  if (existing) {
    if (existing.context.state === 'suspended') {
      void existing.context.resume().catch(() => {});
    }
    return existing.analyser;
  }

  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return null;

  try {
    const context = new AudioCtx();
    const source = context.createMediaElementSource(audio);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -18;

    source.connect(analyser);
    analyser.connect(context.destination);

    if (context.state === 'suspended') {
      void context.resume().catch(() => {});
    }

    graphRegistry.set(audio, { context, source, analyser });
    return analyser;
  } catch {
    return null;
  }
}

export function getAudioAnalyser(audio: HTMLAudioElement | null): AnalyserNode | null {
  if (!audio) return null;
  return graphRegistry.get(audio)?.analyser ?? null;
}
