import type { CSSProperties } from 'react';
import { statLabels, stats } from './builds.ts';
import type { FieldView } from './engine/battle.ts';
import { typeNames, type BattleForm, type MegaEvolution } from './engine/battle-display.ts';
import type { FieldEffect } from './engine/field-effects.ts';
import { SpriteImage } from './sprite-image.tsx';
import type { SpriteDirection } from './sprites.ts';

const statuses: Record<string, string> = {
  brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', psn: '독', tox: '맹독',
};
const typeColors: Record<string, string> = {
  Normal: '#a9b2bf', Fire: '#f58c6a', Water: '#7caeff', Electric: '#f1d56e', Grass: '#8fd49b', Ice: '#9fe9f0',
  Fighting: '#f79b80', Poison: '#c89ef2', Ground: '#e3b27d', Flying: '#a8afff', Psychic: '#f29ac6',
  Bug: '#c2d879', Rock: '#cfbd99', Ghost: '#b5a0ee', Dragon: '#a598ff', Dark: '#a59bc2', Steel: '#b0c8d4', Fairy: '#ffc5e8',
};
const effectScopes = { field: '전체 필드', player: '아군 진영', opponent: '상대 진영' };

export function fieldSlotLabel(side: MegaEvolution['side'], position: number, doubles: boolean) {
  const label = side === 'player' ? '아군' : '상대';
  return doubles ? `${label} ${position === 0 ? 'A' : 'B'}` : label;
}

function FormEmblem({ form, reveal = false }: { form: BattleForm | Rival; reveal?: boolean }) {
  const [primary, secondary] = form.types;
  const angle = [...(form.formId ?? '')].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) % 360, 0);
  const style = {
    '--form-primary': typeColors[primary] ?? typeColors.Normal,
    '--form-secondary': typeColors[secondary] ?? '#394761',
    '--form-angle': `${angle}deg`,
  } as CSSProperties;
  return (
    <span className="form-emblem" data-form={form.formId} data-mega={form.mega} data-reveal={reveal} style={style}
      aria-hidden="true">
      <span>{form.name.slice(0, 1)}</span>
    </span>
  );
}

type Ally = NonNullable<FieldView['player'][number]['fighter']>;
type Rival = NonNullable<FieldView['opponent'][number]>;

function FieldCard({ fighter, slot, direction, evolution, actionStatus }: {
  fighter: Ally | Rival | null; slot: string; direction: SpriteDirection; evolution?: MegaEvolution; actionStatus?: string;
}) {
  const ally = fighter && 'stats' in fighter ? fighter : undefined;
  const hpPercent = fighter && ('hpPercent' in fighter ? fighter.hpPercent : Math.ceil(100 * fighter.hp / fighter.maxHp));
  const fainted = fighter && ('occupancy' in fighter ? fighter.occupancy === 'fainted' : fighter.hp === 0);
  return (
    <div className="field-card" role="group" aria-label={slot}>
      <span className="field-slot">{slot}</span>
      {fighter ? (
        <>
          <div className="field-portrait" data-evolving={Boolean(evolution)}>
            <SpriteImage formId={fighter.formId} direction={direction} name={fighter.name} fallback={<FormEmblem form={fighter} />} />
            {evolution && <FormEmblem key={evolution.form.formId} form={evolution.form} reveal />}
          </div>
          <div className="field-identity">
            <strong className="field-name">{fighter.name}</strong>
            <span className="field-types">{fighter.types.map(type => typeNames[type] ?? type).join(' · ')}</span>
          </div>
          {hpPercent !== null && <progress aria-label={`${slot} HP`} max={100} value={hpPercent} />}
          <span className="field-health" data-hp={hpPercent === null ? 'unknown' : fainted ? 'fainted' : 'known'}>
            {ally ? `HP ${ally.hp}/${ally.maxHp}` : hpPercent === null ? 'HP 미확인' : `HP ${hpPercent}%`}{' '}
            {fainted ? '기절' : statuses[fighter.status ?? '']}
          </span>
          {ally && (
            <details className="field-stats">
              <summary>아군 능력치</summary>
              <dl>
                {stats.filter(stat => stat !== 'hp').map(stat => (
                  <div key={stat}><dt>{statLabels[stat]}</dt><dd>{ally.stats[stat]}</dd></div>
                ))}
              </dl>
            </details>
          )}
        </>
      ) : <strong className="field-empty">빈 자리</strong>}
      {actionStatus && <span className="field-action-status">{actionStatus}</span>}
    </div>
  );
}

export function BattleField({ view, evolution, actionStatuses }: {
  view: FieldView; evolution?: MegaEvolution; actionStatuses?: Record<number, string>;
}) {
  const doubles = view.format === 'doubles';
  return (
    <div className="field" role="group" aria-label="배틀 필드">
      {(['opponent', 'player'] as const).map(side => (
        <div className={`field-side field-${side}`} key={side} data-doubles={doubles}>
          {(side === 'opponent' ? view.opponent : view.player.map(slot => slot.fighter)).map((fighter, position) => (
            <FieldCard key={position} fighter={fighter} slot={fieldSlotLabel(side, position, doubles)}
              direction={side === 'player' ? 'back' : 'front'} actionStatus={side === 'player' ? actionStatuses?.[position] : undefined}
              evolution={evolution?.side === side && evolution.position === position ? evolution : undefined} />
          ))}
        </div>
      ))}
      {view.effects.length > 0 && <FieldEffects effects={view.effects} />}
    </div>
  );
}

function FieldEffects({ effects }: { effects: FieldEffect[] }) {
  return (
    <div className="field-effects" role="group" aria-label="현재 필드 효과">
      {Object.entries(effectScopes).map(([scope, label]) => {
        const active = effects.filter(effect => effect.scope === scope);
        return active.length > 0 && (
          <div className="field-effect-row" key={scope}>
            <strong>{label}</strong>
            {active.map(effect => (
              <span key={effect.id}>{effect.name}
                {effect.layers !== undefined && ` · ${effect.layers}겹`}
                {effect.turns !== undefined && ` · ${effect.turns}턴 남음`}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
