import { useEffect, useRef } from 'react';
import { usePitchDetector } from '../pitch/usePitchDetector';
import { midiToHz, hzToMidi } from '../pitch/pitchMath';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Range for the pitch display (MIDI note numbers)
// Guitar standard tuning: E2 (40) to ~E5 (76) with high frets
const MIN_MIDI = 38; // D2 - just below low E
const MAX_MIDI = 79; // G5 - covers high frets
const HISTORY_LENGTH = 300; // More history for slower scrolling

type PitchSample = {
  midi: number; // 0 = silence/no pitch
  clarity: number;
};

export function SingStarPanel() {
  const { state, start, stop } = usePitchDetector();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const historyRef = useRef<PitchSample[]>([]);

  // Update pitch history when we get a new frame
  useEffect(() => {
    const frame = state.lastFrame;
    if (!frame) return;

    const { detection } = frame;
    const midi = detection.hz > 0 ? hzToMidi(detection.hz) : 0;

    historyRef.current.push({
      midi: detection.clarity > 0.15 ? midi : 0, // Lower threshold for guitar
      clarity: detection.clarity,
    });

    // Trim history
    if (historyRef.current.length > HISTORY_LENGTH) {
      historyRef.current = historyRef.current.slice(-HISTORY_LENGTH);
    }
  }, [state.lastFrame]);

  // Draw the pitch timeline
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const history = historyRef.current;
    const frame = state.lastFrame;

    // Background
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    // Draw horizontal grid lines for each octave
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.font = '10px system-ui';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.4)';

    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi += 12) {
      const y = midiToY(midi, h);
      ctx.beginPath();
      ctx.moveTo(50, y);
      ctx.lineTo(w, y);
      ctx.stroke();

      const noteName = NOTE_NAMES[midi % 12] + Math.floor(midi / 12 - 1);
      ctx.fillText(noteName, 45, y + 4);
    }

    // Draw note lane lines (lighter for C notes)
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      if (midi % 12 === 0) continue; // Already drew C lines above
      const y = midiToY(midi, h);
      ctx.beginPath();
      ctx.moveTo(50, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!state.running && history.length === 0) {
      ctx.fillStyle = '#555';
      ctx.font = '14px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('Press "Start mic" to begin', w / 2, h / 2);
      return;
    }

    // Draw pitch history as a scrolling line
    const graphWidth = w - 60;
    const graphX = 55;

    if (history.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = '#4caf50';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      let drawing = false;

      for (let i = 0; i < history.length; i++) {
        const sample = history[i]!;
        const x = graphX + (i / HISTORY_LENGTH) * graphWidth;

        if (sample.midi === 0) {
          // No pitch - break the line
          if (drawing) {
            ctx.stroke();
            ctx.beginPath();
            drawing = false;
          }
          continue;
        }

        const y = midiToY(sample.midi, h);

        if (!drawing) {
          ctx.moveTo(x, y);
          drawing = true;
        } else {
          ctx.lineTo(x, y);
        }
      }

      if (drawing) {
        ctx.stroke();
      }

      // Draw dots at each pitch point
      ctx.fillStyle = '#81c784';
      for (let i = 0; i < history.length; i++) {
        const sample = history[i]!;
        if (sample.midi === 0) continue;

        const x = graphX + (i / HISTORY_LENGTH) * graphWidth;
        const y = midiToY(sample.midi, h);
        const radius = 2 + sample.clarity * 3;

        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw current note info
    if (frame) {
      const { detection, note } = frame;

      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px system-ui';
      ctx.textAlign = 'left';

      const noteStr = note ? `${note.name}${note.octave}` : '—';
      const hzStr = detection.hz > 0 ? `${detection.hz.toFixed(1)} Hz` : '—';
      const centsStr = note ? `${note.centsOff >= 0 ? '+' : ''}${note.centsOff.toFixed(0)}¢` : '';

      ctx.fillText(noteStr, 10, 24);

      ctx.font = '12px system-ui';
      ctx.fillStyle = '#aaa';
      ctx.fillText(hzStr, 10, 42);

      if (centsStr) {
        ctx.fillStyle = Math.abs(note!.centsOff) < 15 ? '#4caf50' : '#ffeb3b';
        ctx.fillText(centsStr, 10, 58);
      }

      // RMS level bar at bottom
      ctx.fillStyle = '#333';
      ctx.fillRect(graphX, h - 12, graphWidth, 8);

      const level = Math.min(1, detection.rms * 10);
      const levelGradient = ctx.createLinearGradient(graphX, 0, graphX + graphWidth * level, 0);
      levelGradient.addColorStop(0, '#4caf50');
      levelGradient.addColorStop(1, '#81c784');
      ctx.fillStyle = levelGradient;
      ctx.fillRect(graphX, h - 12, graphWidth * level, 8);
    }
  }, [state.lastFrame, state.running]);

  // Clear history when stopping
  useEffect(() => {
    if (!state.running) {
      historyRef.current = [];
    }
  }, [state.running]);

  return (
    <section style={{ padding: 16, border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => void start()} disabled={state.running}>
          Start mic
        </button>
        <button type="button" onClick={() => void stop()} disabled={!state.running}>
          Stop
        </button>
      </div>

      {state.error ? (
        <p style={{ color: 'crimson', margin: '0 0 12px' }}>
          Error: {String(state.error)}
        </p>
      ) : null}

      <canvas
        ref={canvasRef}
        width={700}
        height={300}
        style={{
          width: '100%',
          maxWidth: 700,
          height: 300,
          borderRadius: 8,
          background: '#0d1117',
          display: 'block',
        }}
      />

      <p style={{ marginTop: 12, marginBottom: 0, fontSize: 12, opacity: 0.7 }}>
        Sing or play a note — the green line tracks your pitch over time. The Y-axis shows musical
        notes from C2 to C5. The level bar at the bottom shows input volume.
      </p>
    </section>
  );
}

function midiToY(midi: number, height: number): number {
  // Map MIDI note to Y position (higher notes = higher on screen = lower Y)
  const range = MAX_MIDI - MIN_MIDI;
  const normalized = (midi - MIN_MIDI) / range;
  const padding = 20;
  return height - padding - normalized * (height - padding * 2);
}
