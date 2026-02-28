import {
  detectPitchHzAutocorrelation,
  noteFromHz,
  type AutocorrelationOptions,
  type PitchDetectionResult,
  type PitchNote,
} from './pitchMath';

export type PitchFrame = {
  timestampMs: number;
  detection: PitchDetectionResult;
  note: PitchNote | null;
  timeDomain: Float32Array; // raw waveform for visualization
};

export type PitchDetectorOptions = {
  fftSize?: number;
  tuningAHz?: number;
  autocorrelation?: AutocorrelationOptions;
};

export type PitchDetectorCallbacks = {
  onFrame?: (frame: PitchFrame) => void;
  onError?: (error: unknown) => void;
};

export type PitchDetector = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  isRunning: () => boolean;
};

export function createPitchDetector(
  callbacks: PitchDetectorCallbacks = {},
  options: PitchDetectorOptions = {}
): PitchDetector {
  const fftSize = options.fftSize ?? 2048;
  const tuningAHz = options.tuningAHz ?? 440;

  let audioContext: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let mediaStream: MediaStream | null = null;
  let rafId: number | null = null;
  let running = false;

  let frameBuffer = new Float32Array(fftSize);

  const loop = (): void => {
    if (!running || !analyser || !audioContext) return;

    analyser.getFloatTimeDomainData(frameBuffer);

    const detection = detectPitchHzAutocorrelation(
      frameBuffer,
      audioContext.sampleRate,
      options.autocorrelation
    );

    const timestampMs = performance.now();
    const note = detection.hz > 0 ? noteFromHz(detection.hz, tuningAHz) : null;

    // Pass a copy of timeDomain so visualization doesn't get overwritten
    callbacks.onFrame?.({
      timestampMs,
      detection,
      note,
      timeDomain: frameBuffer.slice(),
    });

    rafId = window.requestAnimationFrame(loop);
  };

  const start = async (): Promise<void> => {
    if (running) return;

    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      audioContext = new AudioContextClass();

      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true,
        },
      });

      const source = audioContext.createMediaStreamSource(mediaStream);

      analyser = audioContext.createAnalyser();
      analyser.fftSize = fftSize;
      analyser.smoothingTimeConstant = 0;

      source.connect(analyser);
      frameBuffer = new Float32Array(analyser.fftSize);

      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      running = true;
      rafId = window.requestAnimationFrame(loop);
    } catch (error) {
      callbacks.onError?.(error);
      await stop();
      throw error;
    }
  };

  const stop = async (): Promise<void> => {
    running = false;

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }

    analyser = null;

    if (audioContext) {
      await audioContext.close();
      audioContext = null;
    }
  };

  const isRunning = (): boolean => running;

  return { start, stop, isRunning };
}
