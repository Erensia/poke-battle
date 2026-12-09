import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BattleScreen } from './battle-screen.tsx';
import { DexScreen } from './dex-screen.tsx';
import { EngineClient } from './engine/client.ts';
import { PartiesScreen } from './parties-screen.tsx';
import { SamplesScreen } from './samples-screen.tsx';
import './style.css';

const routes = [
  { path: '/battle/setup', name: '배틀', Screen: BattleScreen },
  { path: '/samples', name: '포켓몬 샘플', Screen: SamplesScreen },
  { path: '/parties', name: '파티 편성', Screen: PartiesScreen },
  { path: '/dex', name: '도감·기술', Screen: DexScreen },
];

function App() {
  const [engine] = useState(() => new EngineClient());
  useEffect(() => () => engine.disconnect(), [engine]);

  const path = window.location.pathname.replace(/\/$/, '');
  const menuPath = path.startsWith('/dex/') || path === '/moves' || path.startsWith('/moves/') ? '/dex' : path;
  const route = routes.find(entry => entry.path === menuPath) ?? routes[0];
  const { Screen } = route;
  return (
    <main>
      <nav className="app-nav" aria-label="주 메뉴">
        {routes.map(entry => (
          <a key={entry.path} href={entry.path} aria-current={entry === route ? 'page' : undefined}>
            {entry.name}
          </a>
        ))}
      </nav>
      <Screen engine={engine} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
