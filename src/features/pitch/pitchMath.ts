export type PitchNote = {
  hz: number;
  midi: number;
  name: string;
  octave: number;
  centsOff: number;
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function hzToMidi(hz: number, tuningAHz = 440): number {
  return Math.round(12 * Math.log2(hz / tuningAHz) + 69);
}

export function midiToHz(midi: number, tuningAHz = 440): number {
  return tuningAHz * Math.pow(2, (midi - 69) / 12);
}

export function noteFromHz(hz: number, tuningAHz = 440): PitchNote | null {
  if (!Number.isFinite(hz) || hz <= 0) return null;

  const midi = hzToMidi(hz, tuningAHz);
  const idealHz = midiToHz(midi, tuningAHz);
  const centsOff = 1200 * Math.log2(hz / idealHz);

  const name = NOTE_NAMES[((midi % 12) + 12) % 12] ?? 'C';
  const octave = Math.floor(midi / 12) - 1;

  return { hz, midi, name, octave, centsOff };
}

export type AutocorrelationOptions = {
  minHz?: number;
  maxHz?: number;
  rmsThreshold?: number;
};

export type PitchDetectionResult = {
  hz: number;
  clarity: number;
  rms: number;
};

function rootMeanSquare(values: Float32Array): number {
  let sumSquares = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    sumSquares += v * v;
  }
  return Math.sqrt(sumSquares / values.length);
}

/**
 * Autocorrelation pitch detection (YIN-inspired).
 * Always returns a result with RMS; hz=0 means no pitch detected.
 */
export function detectPitchHzAutocorrelation(
  timeDomain: Float32Array,
  sampleRate: number,
  options: AutocorrelationOptions = {}
): PitchDetectionResult {
  const rmsThreshold = options.rmsThreshold ?? 0.003;
  const minHz = options.minHz ?? 60;
  const maxHz = options.maxHz ?? 1200;

  const rms = rootMeanSquare(timeDomain);

  if (timeDomain.length < 64 || rms < rmsThreshold) {
    return { hz: 0, clarity: 0, rms };
  }

  const size = timeDomain.length;

  // DC offset removal
  let mean = 0;
  for (let i = 0; i < size; i++) mean += timeDomain[i] ?? 0;
  mean /= size;

  const buffer = new Float32Array(size);
  for (let i = 0; i < size; i++) buffer[i] = (timeDomain[i] ?? 0) - mean;

  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.min(size / 2, Math.floor(sampleRate / minHz));

  // Compute normalized squared difference function (YIN step 2+3 combined)
  const nsdf = new Float32Array(maxLag + 1);

  for (let tau = minLag; tau <= maxLag; tau++) {
    let acf = 0;
    let divisor = 0;
    for (let i = 0; i < size - tau; i++) {
      const a = buffer[i] ?? 0;
      const b = buffer[i + tau] ?? 0;
      acf += a * b;
      divisor += a * a + b * b;
    }
    nsdf[tau] = divisor > 0 ? (2 * acf) / divisor : 0;
  }

  // Find peaks in the NSDF - collect all local maxima above threshold
  const threshold = 0.1; // Lower threshold for guitar
  const peaks: { tau: number; val: number }[] = [];

  for (let tau = minLag + 1; tau < maxLag; tau++) {
    const prev = nsdf[tau - 1] ?? 0;
    const curr = nsdf[tau] ?? 0;
    const next = nsdf[tau + 1] ?? 0;

    // Is this a local maximum above threshold?
    if (curr > prev && curr >= next && curr > threshold) {
      peaks.push({ tau, val: curr });
    }
  }

  if (peaks.length === 0) {
    return { hz: 0, clarity: 0, rms };
  }

  // Pick the first peak that's at least 80% of the maximum peak value
  // This helps avoid octave errors (picking harmonic instead of fundamental)
  const maxPeakVal = Math.max(...peaks.map((p) => p.val));
  const acceptThreshold = maxPeakVal * 0.8;

  let bestPeak = peaks[0]!;
  for (const peak of peaks) {
    if (peak.val >= acceptThreshold) {
      bestPeak = peak;
      break; // Take the first (lowest frequency) peak that's strong enough
    }
  }

  const bestTau = bestPeak.tau;
  const bestVal = bestPeak.val;

  // Parabolic interpolation
  const y0 = nsdf[bestTau - 1] ?? 0;
  const y1 = nsdf[bestTau] ?? 0;
  const y2 = nsdf[bestTau + 1] ?? 0;
  const denom = 2 * y1 - y0 - y2;
  const delta = denom !== 0 ? (y2 - y0) / (2 * denom) : 0;
  const refinedTau = bestTau + delta;

  const hz = sampleRate / refinedTau;

  if (!Number.isFinite(hz) || hz < minHz || hz > maxHz) {
    return { hz: 0, clarity: bestVal, rms };
  }

  return { hz, clarity: Math.max(0, Math.min(1, bestVal)), rms };
}
