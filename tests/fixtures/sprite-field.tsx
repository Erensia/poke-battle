import { createRoot } from 'react-dom/client';
import { BattleField } from '../../src/battle-field.tsx';
import type { FieldView } from '../../src/engine/battle.ts';
import type { MegaEvolution } from '../../src/engine/battle-display.ts';
import '../../src/style.css';

const root = createRoot(document.getElementById('root')!);
Object.assign(window, {
  renderSpriteField(view: FieldView | null, evolution?: MegaEvolution) {
    root.render(view ? <BattleField key={view.battleId} view={view} evolution={evolution} /> : <p>필드 종료</p>);
  },
});
