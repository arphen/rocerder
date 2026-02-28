import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPitchDetector, type PitchFrame } from './createPitchDetector';

export type UsePitchDetectorState = {
  running: boolean;
  lastFrame: PitchFrame | null;
  error: unknown | null;
};

export function usePitchDetector(): {
  state: UsePitchDetectorState;
  start: () => Promise<void>;
  stop: () => Promise<void>;
} {
  const [running, setRunning] = useState(false);
  const [lastFrame, setLastFrame] = useState<PitchFrame | null>(null);
  const [error, setError] = useState<unknown | null>(null);

  const detectorRef = useRef<ReturnType<typeof createPitchDetector> | null>(null);

  const callbacks = useMemo(
    () => ({
      onFrame: (frame: PitchFrame) => {
        setLastFrame(frame);
      },
      onError: (err: unknown) => {
        setError(err);
      },
    }),
    []
  );

  useEffect(() => {
    detectorRef.current = createPitchDetector(callbacks, {
      fftSize: 4096, // Larger buffer for better low-frequency resolution
      autocorrelation: {
        minHz: 60,   // Drop D tuning (~73 Hz) and below
        maxHz: 1200, // High frets on high E
        rmsThreshold: 0.003, // Lower threshold for acoustic/quieter playing
      },
    });

    return () => {
      const d = detectorRef.current;
      detectorRef.current = null;
      void d?.stop();
    };
  }, [callbacks]);

  const start = useCallback(async () => {
    setError(null);
    const d = detectorRef.current;
    if (!d) return;
    await d.start();
    setRunning(true);
  }, []);

  const stop = useCallback(async () => {
    const d = detectorRef.current;
    if (!d) return;
    await d.stop();
    setRunning(false);
    setLastFrame(null);
  }, []);

  return {
    state: { running, lastFrame, error },
    start,
    stop,
  };
}
