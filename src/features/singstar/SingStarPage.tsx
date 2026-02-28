import { SingStarPanel } from './SingStarPanel';

export function SingStarPage() {
  return (
    <div style={{ maxWidth: 980, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0 }}>SingStar (Pitch Prototype)</h1>
      <p style={{ marginTop: 0, opacity: 0.85 }}>
        Plays nicely with guitar too: the app estimates the fundamental frequency and
        maps it to a musical note.
      </p>
      <SingStarPanel />
    </div>
  );
}
