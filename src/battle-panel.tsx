import { useState, type ReactNode } from 'react';
import { DamagePanel, type OpponentAssumptions } from './damage-panel.tsx';
import type { BattleCommand, BattleView, FieldView, SlotAction } from './engine/battle.ts';
import type { EngineClient } from './engine/client.ts';
import { battleFormats } from './engine/formats.ts';
import { ChoiceField } from './library-ui.tsx';
import { matchOutcomeLabels } from './streak.ts';

const statuses: Record<string, string> = {
  brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', psn: '독', tox: '맹독',
};

type Props = { engine: EngineClient; view: BattleView; busy: boolean; send: (command: BattleCommand) => void; resultActions?: ReactNode };
type ActionProps = {
  view: FieldView; busy: boolean; submit: (actions: SlotAction[]) => void;
  analysis: Omit<React.ComponentProps<typeof DamagePanel>, 'view' | 'busy' | 'drafts'>;
};

function moveLabel(move: { name: string; pp?: number }) {
  return move.pp === undefined ? move.name : `${move.name} · PP ${move.pp}`;
}

function SingleActions({ view, busy, submit, analysis }: ActionProps) {
  const [mega, setMega] = useState(false);
  const [selectedMove, setSelectedMove] = useState<number>();
  const slot = view.player[0];
  const draft: SlotAction | undefined = selectedMove !== undefined && slot.moves.some(move => move.slot === selectedMove)
    ? { type: 'move', position: 0, slot: selectedMove, mega: mega && slot.canMega } : undefined;
  return (
    <>
      {view.phase === 'actions' && (
        <fieldset disabled={busy}>
          <legend>기술</legend>
          {slot.canMega && (
            <label className="mega-option">
              <input type="checkbox" checked={mega} onChange={event => setMega(event.target.checked)} />
              메가진화 후 공격
            </label>
          )}
          <div className="actions">
            {slot.moves.map(move => (
              <button className="secondary" type="button" key={move.slot} aria-pressed={draft?.slot === move.slot} onClick={() => setSelectedMove(move.slot)}>
                {moveLabel(move)}
              </button>
            ))}
          </div>
          <button className="move-confirm" type="button" disabled={!draft} onClick={() => { if (draft) submit([draft]); }}>기술 확정</button>
        </fieldset>
      )}
      {view.phase === 'actions' && <DamagePanel {...analysis} view={view} busy={busy} drafts={draft ? [draft] : []} />}
      {slot.canSwitch && (
        <fieldset className="actions" disabled={busy}>
          <legend>{view.phase === 'replacement' ? '교체할 포켓몬을 선택해 주세요' : '교체'}</legend>
          {view.bench.map(pokemon => (
            <button type="button" key={pokemon.slot} onClick={() => submit([{ type: 'switch', position: 0, slot: pokemon.slot }])}>
              {pokemon.name} · HP {pokemon.hp}/{pokemon.maxHp}
            </button>
          ))}
        </fieldset>
      )}
    </>
  );
}

function DoubleActions({ view, busy, submit, analysis }: ActionProps) {
  const [actions, setActions] = useState<Record<number, SlotAction>>({});
  const [megaPosition, setMegaPosition] = useState<number>();
  const required = view.player.flatMap((slot, position) => slot.required ? [{ slot, position }] : []);
  const selected = required.flatMap(({ position }) => actions[position] ? [actions[position]] : []);
  const replacement = view.phase === 'replacement';
  const ready = selected.length === required.length && selected.every(action => {
    if (action.type !== 'move') return true;
    const move = view.player[action.position].moves.find(option => option.slot === action.slot);
    return move && (!move.targets.length || action.target !== undefined);
  }) && (!replacement || selected.filter(action => action.type === 'switch').length === view.replacements);

  function choose(action: SlotAction) {
    if (action.type !== 'move' && megaPosition === action.position) setMegaPosition(undefined);
    setActions(previous => ({ ...previous, [action.position]: action }));
  }

  return (
    <>
      {replacement && <p>교체할 포켓몬을 {view.replacements}마리 선택해 주세요.</p>}
      {required.map(({ slot, position }) => {
        const action = actions[position];
        const move = action?.type === 'move' ? slot.moves.find(option => option.slot === action.slot) : undefined;
        const label = `아군 ${position === 0 ? 'A' : 'B'}`;
        return (
          <fieldset key={position} disabled={busy} className="turn-slot">
            <legend>{label} · {slot.fighter?.name ?? '빈 자리'}</legend>
            {slot.moves.length > 0 && (
              <div className="actions">
                {slot.moves.map(option => (
                  <button className="secondary" type="button" key={option.slot} aria-pressed={move?.slot === option.slot}
                    onClick={() => choose({ type: 'move', position, slot: option.slot, mega: false,
                      target: option.targets.length === 1 ? option.targets[0].location : undefined })}>
                    {moveLabel(option)}
                  </button>
                ))}
              </div>
            )}
            {action?.type === 'move' && move && move.targets.length > 0 && (
              <ChoiceField title={`${label} 기술 대상`} value={action.target?.toString() ?? ''} empty="대상 선택"
                options={move.targets.map(target => ({ id: String(target.location), name: target.label }))}
                onChange={id => choose({ ...action, target: id ? Number(id) : undefined })} />
            )}
            {slot.canMega && (
              <label className="mega-option">
                <input type="checkbox" checked={megaPosition === position}
                  disabled={megaPosition !== undefined && megaPosition !== position || action?.type === 'switch'}
                  onChange={event => setMegaPosition(event.target.checked ? position : undefined)} />
                메가진화 후 공격
              </label>
            )}
            {slot.canSwitch && (
              <div className="actions">
                {view.bench.map(pokemon => (
                  <button className="secondary" type="button" key={pokemon.slot}
                    aria-pressed={action?.type === 'switch' && action.slot === pokemon.slot}
                    disabled={selected.some(other => other.position !== position && other.type === 'switch' && other.slot === pokemon.slot)}
                    onClick={() => choose({ type: 'switch', position, slot: pokemon.slot })}>
                    {pokemon.name}(으)로 교체
                  </button>
                ))}
              </div>
            )}
            {replacement && view.replacements < required.length && (
              <button className="secondary" type="button" aria-pressed={action?.type === 'pass'} onClick={() => choose({ type: 'pass', position })}>
                빈 자리로 두기
              </button>
            )}
          </fieldset>
        );
      })}
      {!replacement && <DamagePanel {...analysis} view={view} busy={busy} drafts={selected.map(action =>
        action.type === 'move' ? { ...action, mega: megaPosition === action.position } : action)} />}
      <button type="button" disabled={busy || !ready}
        onClick={() => submit(selected.map(action => action.type === 'move' ? { ...action, mega: megaPosition === action.position } : action))}>
        {replacement ? '교체 확정' : '턴 확정'}
      </button>
    </>
  );
}

function Field({ view }: { view: FieldView }) {
  const doubles = view.format === 'doubles';
  return (
    <div className="field" role="group" aria-label="배틀 필드">
      {view.player.map(({ fighter }, index) => {
        const label = doubles ? `아군 ${index === 0 ? 'A' : 'B'}` : '아군';
        return (
          <div key={label} role="group" aria-label={label}>
            <span>{label}</span>
            <strong>{fighter?.name ?? '빈 자리'}</strong>
            {fighter && <>
              <progress aria-label={`${label} HP`} max={100} value={Math.ceil(100 * fighter.hp / fighter.maxHp)} />
              <span>HP {fighter.hp}/{fighter.maxHp} {statuses[fighter.status]}</span>
            </>}
          </div>
        );
      })}
      {view.opponent.map((fighter, index) => {
        const label = doubles ? `상대 ${index === 0 ? 'A' : 'B'}` : '상대';
        return (
          <div key={label} role="group" aria-label={label}>
            <span>{label}</span>
            <strong>{fighter?.name ?? '빈 자리'}</strong>
            {fighter && <>
              <progress aria-label={`${label} HP`} max={100} value={fighter.hpPercent} />
              <span>HP {fighter.hpPercent}% {statuses[fighter.status]}</span>
            </>}
          </div>
        );
      })}
    </div>
  );
}

export function BattlePanel({ engine, view, busy, send, resultActions }: Props) {
  const [picks, setPicks] = useState<number[]>([]);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [assumptions, setAssumptions] = useState<Record<string, OpponentAssumptions>>({});
  const { revision } = view;
  const rules = battleFormats[view.format];

  if (view.phase === 'selection') {
    return (
      <>
        <h3>{view.partyName}</h3>
        {view.notice && <p role="alert">{view.notice}</p>}
        <p>{rules.active === 1 ? '첫 번째 포켓몬이 선발입니다.' : '처음 고른 2마리가 선발입니다.'}</p>
        <div className="roster" aria-label="선출 후보" role="group">
          {view.roster.map((pokemon, index) => {
            const order = picks.indexOf(index);
            return (
              <button type="button" key={pokemon.name} aria-pressed={order >= 0}
                disabled={busy || (order < 0 && picks.length === rules.picks)}
                onClick={() => setPicks(previous => previous.includes(index) ? previous.filter(pick => pick !== index) : [...previous, index])}>
                <strong>{pokemon.name}</strong>
                {pokemon.label && <span>{pokemon.label}</span>}
                <span>{pokemon.moves.join(' · ')}</span>
                {order >= 0 && <span>{order < rules.active ? (rules.active === 1 ? '선발' : `선발 ${order === 0 ? 'A' : 'B'}`) : `${order + 1}번째 선출`}</span>}
              </button>
            );
          })}
        </div>
        <button type="button" disabled={busy || picks.length !== rules.picks} onClick={() => send({ type: 'start', revision, picks })}>
          배틀 시작 ({picks.length}/{rules.picks})
        </button>
      </>
    );
  }

  const Actions = view.format === 'singles' ? SingleActions : DoubleActions;
  return (
    <>
      <h3 aria-live="polite">{view.result ? `경기 종료 · ${matchOutcomeLabels[view.result]}` : `${view.turn}턴`}</h3>
      <Field view={view} />
      {view.phase === 'finished' ? (
        resultActions ?? <button type="button" disabled={busy} onClick={() => {
          setPicks([]);
          setAnalysisOpen(false);
          setAssumptions({});
          send({ type: 'prepare' });
        }}>다시 선출</button>
      ) : (
        <>
          <Actions key={revision} view={view} busy={busy} analysis={{
            engine, open: analysisOpen, onToggle: setAnalysisOpen, assumptions,
            onAssumptions: (name, value) => setAssumptions(previous => ({ ...previous, [name]: value })),
          }}
            submit={actions => send({ type: 'submit', revision, actions })} />
          <button className="secondary forfeit-button" type="button" disabled={busy} onClick={() => {
            if (window.confirm('경기를 기권할까요?')) send({ type: 'forfeit', revision });
          }}>기권</button>
        </>
      )}
      <h3>최근 배틀 기록</h3>
      <ol className="battle-log">{view.log.map((event, index) => <li key={index}>{event}</li>)}</ol>
    </>
  );
}
