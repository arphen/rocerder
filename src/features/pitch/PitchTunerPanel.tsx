import { useMemo } from 'react';
import { usePitchDetector } from './usePitchDetector';

function formatHz(hz: number): string {
  if (!Number.isFinite(hz)) return '—';
  if (hz >= 100) return `${hz.toFixed(1)} Hz`;
  return `${hz.toFixed(2)} Hz`;
}

export function PitchTunerPanel() {
  const { state, start, stop } = usePitchDetector();

  const display = useMemo(() => {
    const frame = state.lastFrame;
    if (!frame) {
      return {
        hz: '—',
        note: '—',
        cents: '—',
        clarity: '—',
        rms: '—',
      };
    }

    const { detection, note } = frame;

    return {
      hz: formatHz(detection.hz),
      note: note ? `${note.name}${note.octave}` : '—',
      cents: note ? `${note.centsOff >= 0 ? '+' : ''}${note.centsOff.toFixed(0)} cents` : '—',
      clarity: `${(detection.clarity * 100).toFixed(0)}%`,
      rms: detection.rms.toFixed(3),
    };
  }, [state.lastFrame]);

  return (
    <section style={{ padding: 16, border: '1px solid #ddd', borderRadius: 12 }}>
      <h2 style={{ marginTop: 0 }}>Pitch Tuner (Prototype)</h2>

      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button type="button" onClick={() => void start()} disabled={state.running}>
          Start mic
        </button>
        <button type="button" onClick={() => void stop()} disabled={!state.running}>
          Stop
        </button>
      </div>

      {state.error ? (
        <p style={{ color: 'crimson' }}>
          Error: {String(state.error)}
        </p>
      ) : null}

      <dl style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 8, margin: 0 }}>
        <dt>Frequency</dt>
        <dd style={{ margin: 0 }}>{display.hz}</dd>

        <dt>Note</dt>
        <dd style={{ margin: 0 }}>{display.note}</dd>

        <dt>Detune</dt>
        <dd style={{ margin: 0 }}>{display.cents}</dd>

        <dt>Clarity</dt>
        <dd style={{ margin: 0 }}>{display.clarity}</dd>

        <dt>RMS</dt>
        <dd style={{ margin: 0 }}>{display.rms}</dd>
      </dl>

      <p style={{ marginTop: 12, marginBottom: 0, fontSize: 12, opacity: 0.8 }}>
        Tip: use a wired mic/headphones; Bluetooth adds latency.
      </p>
    </section>
  );
}
