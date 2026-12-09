import { useState } from 'react';
import type { SinglesCommand, SinglesView } from './engine/singles.ts';

const statuses: Record<string, string> = {
  brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', psn: '독', tox: '맹독',
};

type Props = {
  view: SinglesView;
  busy: boolean;
  send: (command: SinglesCommand) => void;
};

export function SinglesPanel({ view, busy, send }: Props) {
  const [picks, setPicks] = useState<number[]>([]);
  const [megaRevision, setMegaRevision] = useState<number>();
  const { revision } = view;

  if (view.phase === 'selection') {
    return (
      <>
        <h3>{view.partyName}</h3>
        <p>선택한 순서대로 선출합니다. 첫 번째 포켓몬이 선발입니다.</p>
        <div className="roster" aria-label="선출 후보" role="group">
          {view.roster.map((pokemon, index) => {
            const order = picks.indexOf(index);
            return (
              <button
                type="button"
                key={pokemon.name}
                aria-pressed={order >= 0}
                disabled={busy || (order < 0 && picks.length === view.pickCount)}
                onClick={() => setPicks(previous => previous.includes(index)
                  ? previous.filter(pick => pick !== index)
                  : [...previous, index])}
              >
                <strong>{pokemon.name}</strong>
                {pokemon.label && <span>{pokemon.label}</span>}
                <span>{pokemon.moves.join(' · ')}</span>
                {order >= 0 && <span>{order === 0 ? '선발' : `${order + 1}번째 선출`}</span>}
              </button>
            );
          })}
        </div>
        <button type="button" disabled={busy || picks.length !== view.pickCount} onClick={() => send({ type: 'start', revision, picks })}>
          배틀 시작 ({picks.length}/{view.pickCount})
        </button>
      </>
    );
  }

  const mega = view.canMega && megaRevision === revision;
  const playerHpPercent = Math.ceil(100 * view.player.hp / view.player.maxHp);
  return (
    <>
      <h3 aria-live="polite">{view.outcome ? `경기 종료 · ${view.outcome}` : `${view.turn}턴`}</h3>
      <div className="field">
        <div>
          <span>아군</span>
          <strong>{view.player.name}</strong>
          <progress aria-label="아군 HP" max={100} value={playerHpPercent} />
          <span>HP {view.player.hp}/{view.player.maxHp} {statuses[view.player.status]}</span>
        </div>
        <div>
          <span>상대</span>
          <strong>{view.opponent.name}</strong>
          <progress aria-label="상대 HP" max={100} value={view.opponent.hpPercent} />
          <span>HP {view.opponent.hpPercent}% {statuses[view.opponent.status]}</span>
        </div>
      </div>

      {view.phase === 'finished' ? (
        <button type="button" disabled={busy} onClick={() => { setPicks([]); send({ type: 'prepare' }); }}>
          다시 선출
        </button>
      ) : (
        <>
          {view.phase === 'actions' && (
            <fieldset disabled={busy}>
              <legend>기술</legend>
              {view.canMega && (
                <label className="mega-option">
                  <input type="checkbox" checked={mega} onChange={event => setMegaRevision(event.target.checked ? revision : undefined)} />
                  메가진화 후 공격
                </label>
              )}
              <div className="actions">
                {view.moves.map(move => (
                  <button type="button" key={move.slot} onClick={() => send({ type: 'move', revision, slot: move.slot, mega })}>
                    {move.name}{move.pp !== undefined && ` · PP ${move.pp}`}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {view.bench.length > 0 && (
            <fieldset className="actions" disabled={busy}>
              <legend>{view.phase === 'replacement' ? '교체할 포켓몬을 선택해 주세요' : '교체'}</legend>
              {view.bench.map(pokemon => (
                <button type="button" key={pokemon.slot} onClick={() => send({ type: 'switch', revision, slot: pokemon.slot })}>
                  {pokemon.name} · HP {pokemon.hp}/{pokemon.maxHp}
                </button>
              ))}
            </fieldset>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={() => {
            if (window.confirm('경기를 기권할까요?')) send({ type: 'forfeit', revision });
          }}>기권</button>
        </>
      )}

      <h3>최근 배틀 기록</h3>
      <ol className="battle-log">{view.log.map((event, index) => <li key={index}>{event}</li>)}</ol>
    </>
  );
}
