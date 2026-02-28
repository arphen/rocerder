import { useEffect, useMemo, useState } from 'react';
import LooperApp from '../App';
import { SingStarPage } from '../features/singstar/SingStarPage';

type RouteId = 'looper' | 'singstar';

type Route = {
  id: RouteId;
  label: string;
  description: string;
};

const ROUTES: Route[] = [
  {
    id: 'looper',
    label: 'Looper',
    description: 'Record and loop audio (guitar-friendly mic settings).',
  },
  {
    id: 'singstar',
    label: 'SingStar',
    description: 'Prototype pitch detection + target note checking.',
  },
];

function getRouteFromHash(hash: string): RouteId {
  const cleaned = hash.replace(/^#/, '').trim().toLowerCase();
  if (cleaned === 'singstar') return 'singstar';
  return 'looper';
}

export function AppShell() {
  const [routeId, setRouteId] = useState<RouteId>(() =>
    getRouteFromHash(window.location.hash)
  );

  useEffect(() => {
    const onHashChange = () => setRouteId(getRouteFromHash(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const currentRoute = useMemo(() => {
    return ROUTES.find((r) => r.id === routeId) ?? ROUTES[0]!;
  }, [routeId]);

  const content = routeId === 'singstar' ? <SingStarPage /> : <LooperApp />;

  return (
    <div style={{ width: '100vw', height: '100vh', display: 'flex' }}>
      <style>
        {`
          body { display: block; place-items: initial; }
          #root { max-width: none; margin: 0; padding: 0; text-align: initial; width: 100%; height: 100%; }
        `}
      </style>

      <aside
        style={{
          width: 240,
          borderRight: '1px solid rgba(255,255,255,0.12)',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          background: 'rgba(0,0,0,0.15)',
          boxSizing: 'border-box',
        }}
      >
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>Rocerder</div>
          <div style={{ fontSize: 12, opacity: 0.8 }}>Audio playground</div>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ROUTES.map((route) => {
            const active = route.id === routeId;
            return (
              <a
                key={route.id}
                href={`#${route.id}`}
                onClick={() => setRouteId(route.id)}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  textDecoration: 'none',
                  color: 'inherit',
                  border: active
                    ? '1px solid rgba(100, 108, 255, 0.65)'
                    : '1px solid rgba(255,255,255,0.10)',
                  background: active
                    ? 'rgba(100, 108, 255, 0.18)'
                    : 'rgba(255,255,255,0.04)',
                }}
              >
                <div style={{ fontWeight: 600 }}>{route.label}</div>
                <div style={{ fontSize: 12, opacity: 0.8 }}>{route.description}</div>
              </a>
            );
          })}
        </nav>

        <div style={{ marginTop: 'auto', fontSize: 12, opacity: 0.7 }}>
          Route: <span style={{ opacity: 0.9 }}>{currentRoute.label}</span>
        </div>
      </aside>

      <main
        style={{
          flex: 1,
          overflow: 'auto',
          padding: 20,
          boxSizing: 'border-box',
        }}
      >
        {content}
      </main>
    </div>
  );
}
