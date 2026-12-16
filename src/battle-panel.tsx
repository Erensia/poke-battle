import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BattleField, fieldSlotLabel } from './battle-field.tsx';
import { DamagePanel, type OpponentAssumptions } from './damage-panel.tsx';
import { moveCategories, typeNames, type MegaEvolution } from './engine/battle-display.ts';
import type { BattleCommand, BattleView, FieldView, MoveChoice, SlotAction } from './engine/battle.ts';
import type { EngineClient } from './engine/client.ts';
import { battleFormats } from './engine/formats.ts';
import { ChoiceField } from './library-ui.tsx';
import { matchOutcomeLabels } from './streak.ts';

type Props = { engine: EngineClient; view: BattleView; busy: boolean; send: (command: BattleCommand) => void;
  selectionAction?: ReactNode; resultActions?: ReactNode; evolution?: MegaEvolution; onSkipEvolution: () => void };
type TurnProps = {
  view: FieldView; busy: boolean; submit: (actions: SlotAction[]) => void; forfeit: () => void;
  evolution?: MegaEvolution; onSkipEvolution: () => void;
  analysis: Omit<React.ComponentProps<typeof DamagePanel>, 'view' | 'busy' | 'drafts'>;
};

function MoveLabel({ name, pp, details }: Pick<MoveChoice, 'name' | 'pp' | 'details'>) {
  const labels = details ? [
    typeNames[details.type] ?? details.type,
    moveCategories[details.category],
    details.accuracy === true ? '명중 판정 없음' : `기본 명중률 ${details.accuracy}%`,
  ] : [];
  if (pp !== undefined) labels.push(`PP ${pp}`);
  return (
    <>
      <span>{name}</span>
      {labels.length > 0 && <small>{labels.join(' · ')}</small>}
    </>
  );
}
function evaluateSlot(view: FieldView, position: number, choice: SlotAction | undefined, megaPosition: number | undefined) {
  const slot = view.player[position];
  if (!slot.required || !choice) return { status: '행동 선택 필요' };
  if (choice.type === 'pass') {
    return view.phase === 'replacement' && view.replacements < view.player.filter(entry => entry.required).length
      ? { status: '선택 완료', detail: '빈 자리로 두기', draft: choice, complete: choice }
      : { status: '행동 선택 필요' };
  }
  if (choice.type === 'switch') {
    const reserve = slot.canSwitch && view.bench.find(pokemon => pokemon.slot === choice.slot);
    return reserve
      ? { status: '선택 완료', detail: `교체 → ${reserve.name}`, draft: choice, complete: choice }
      : { status: '행동 선택 필요' };
  }
  const move = slot.moves.find(option => option.slot === choice.slot);
  if (!move) return { status: '행동 선택 필요' };
  const target = move.targets.find(option => option.location === choice.target);
  const draft = { ...choice, mega: slot.canMega && megaPosition === position };
  const detail = target ? `${move.name} → ${target.label}` : move.name;
  return move.targets.length && !target
    ? { status: '대상 선택 필요', detail, move, draft }
    : { status: '선택 완료', detail, move, draft, complete: draft };
}

function BattleLog({ log, onReturn }: { log: string[]; onReturn?: () => void }) {
  return (
    <section className="battle-record" aria-labelledby="battle-record-heading">
      <h3 id="battle-record-heading" tabIndex={-1}>최근 배틀 기록</h3>
      <ol className="battle-log" aria-live="polite">{log.map((event, index) => <li key={index}>{event}</li>)}</ol>
      {onReturn && <button className="secondary" type="button" onClick={onReturn}>행동으로 돌아가기</button>}
    </section>
  );
}

function BattleArena({ view, evolution, onSkipEvolution, actionStatuses }: Pick<TurnProps, 'view' | 'evolution' | 'onSkipEvolution'> & {
  actionStatuses?: Record<number, string>;
}) {
  return (
    <>
      <BattleField view={view} evolution={evolution} actionStatuses={actionStatuses} />
      {evolution && (
        <div className="actions evolution-controls">
          <p role="status">{fieldSlotLabel(evolution.side, evolution.position, view.format === 'doubles')} · {evolution.form.name} 메가진화</p>
          <button className="secondary" type="button" data-battle-focus="" onClick={onSkipEvolution}>연출 건너뛰기</button>
        </div>
      )}
    </>
  );
}

function BattleTurn({ view, busy, submit, forfeit, evolution, onSkipEvolution, analysis }: TurnProps) {
  const [choices, setChoices] = useState<Record<number, SlotAction>>({});
  const [megaPosition, setMegaPosition] = useState<number>();
  const [recentPosition, setRecentPosition] = useState<number>();
  const recordTrigger = useRef<HTMLButtonElement>(null);
  const turn = useRef<HTMLDivElement>(null);
  const doubles = view.format === 'doubles';
  const replacing = view.phase === 'replacement';
  const required = view.player.flatMap((slot, position) =>
    slot.required ? [{ slot, position, assessment: evaluateSlot(view, position, choices[position], megaPosition) }] : []);
  const drafts = required.flatMap(({ assessment }) => assessment.draft ? [assessment.draft] : []);
  const actions = required.flatMap(({ assessment }) => assessment.complete ? [assessment.complete] : []);
  const switchCount = actions.filter(action => action.type === 'switch').length;
  const ready = (doubles || actions.length > 0) && actions.length === required.length
    && (!replacing || switchCount === view.replacements);
  const current = required.find(entry => entry.position === recentPosition)
    ?? required.find(entry => !entry.assessment.complete) ?? required[0];

  function choose(action: SlotAction) {
    if (action.type !== 'move' && megaPosition === action.position) setMegaPosition(undefined);
    setRecentPosition(action.position);
    setChoices(previous => ({ ...previous, [action.position]: action }));
  }

  function confirm() {
    if (ready && !busy) submit(actions);
  }

  const actionStatuses = Object.fromEntries(required.map(({ position, assessment }) => [position, assessment.status]));
  const summary = busy ? '턴 처리 중'
    : replacing ? `교체 ${view.replacements}마리 필요`
    : ready ? (doubles ? '턴 확정 가능' : '기술 확정 가능')
    : current ? `${fieldSlotLabel('player', current.position, doubles)} · ${current.assessment.status}` : '행동 대기';
  const confirmReason = busy ? '턴 처리 중'
    : replacing && switchCount !== view.replacements ? `교체 ${switchCount}/${view.replacements}마리 선택`
    : required.filter(entry => !entry.assessment.complete).map(({ position, assessment }) =>
      `${fieldSlotLabel('player', position, doubles)} · ${assessment.status}`).join(' / ');

  function moveOptions(slot: FieldView['player'][number], position: number, selectedMove: MoveChoice | undefined) {
    return (
      <div className="move-options">
        {slot.moves.map(move => (
          <button className="secondary" type="button" key={move.slot} data-battle-focus="" aria-pressed={selectedMove?.slot === move.slot}
            onClick={() => choose(doubles
              ? { type: 'move', position, slot: move.slot, mega: false,
                target: move.targets.length === 1 ? move.targets[0].location : undefined }
              : { type: 'move', position, slot: move.slot, mega: false })}>
            <MoveLabel {...move} />
          </button>
        ))}
      </div>
    );
  }

  function megaOption(position: number, draft: SlotAction | undefined) {
    return (
      <label className="mega-option">
        <input type="checkbox" checked={megaPosition === position}
          disabled={(megaPosition !== undefined && megaPosition !== position) || draft?.type === 'switch'}
          onChange={event => setMegaPosition(event.target.checked ? position : undefined)} />
        메가진화 후 공격
      </label>
    );
  }

  function switchOptions(position: number, draft?: SlotAction) {
    return view.bench.map(pokemon => (
      <button className={doubles ? 'secondary' : undefined} type="button" key={pokemon.slot}
        data-battle-focus={replacing ? '' : undefined}
        aria-pressed={doubles ? draft?.type === 'switch' && draft.slot === pokemon.slot : undefined}
        disabled={doubles && actions.some(other => other.position !== position && other.type === 'switch' && other.slot === pokemon.slot)}
        onClick={() => {
          const action: SlotAction = { type: 'switch', position, slot: pokemon.slot };
          if (doubles) choose(action);
          else if (!busy) submit([action]);
        }}>
        {doubles ? `${pokemon.name}(으)로 교체` : `${pokemon.name} · HP ${pokemon.hp}/${pokemon.maxHp}`}
      </button>
    ));
  }

  return (
    <>
      <p className="battle-turn-summary">{summary}</p>
      <BattleArena view={view} evolution={evolution} onSkipEvolution={onSkipEvolution} actionStatuses={actionStatuses} />
      <div className="battle-turn" ref={turn}>
        <div className="battle-turn-layout">
          <div className="battle-actions">
            {doubles ? (
              <>
                {replacing && <p>교체할 포켓몬을 {view.replacements}마리 선택해 주세요.</p>}
                {required.map(({ slot, position, assessment }) => {
                  const { draft, move, status, detail } = assessment;
                  const label = fieldSlotLabel('player', position, true);
                  return (
                    <fieldset key={position} disabled={busy} className="turn-slot" onFocus={() => setRecentPosition(position)}>
                      <legend>{label} · {slot.fighter?.name ?? '빈 자리'}</legend>
                      <p className="battle-slot-summary">{status}{detail && ` · ${detail}`}</p>
                      {slot.moves.length > 0 && moveOptions(slot, position, move)}
                      {draft?.type === 'move' && move && move.targets.length > 0 && (
                        <ChoiceField title={`${label} 기술 대상`} value={draft.target?.toString() ?? ''} empty="대상 선택"
                          options={move.targets.map(target => ({ id: String(target.location), name: target.label }))}
                          onChange={id => choose({ ...draft, target: id ? Number(id) : undefined })} />
                      )}
                      {slot.canMega && megaOption(position, draft)}
                      {slot.canSwitch && <div className="actions">{switchOptions(position, draft)}</div>}
                      {replacing && view.replacements < required.length && (
                        <button className="secondary" type="button" aria-pressed={draft?.type === 'pass'}
                          onClick={() => choose({ type: 'pass', position })}>빈 자리로 두기</button>
                      )}
                    </fieldset>
                  );
                })}
                {(!ready || busy) && confirmReason && <p id="battle-confirm-reason">{confirmReason}</p>}
                <button type="button" disabled={busy || !ready} onClick={confirm}
                  aria-describedby={(!ready || busy) && confirmReason ? 'battle-confirm-reason' : undefined}>
                  {replacing ? '교체 확정' : '턴 확정'}
                </button>
              </>
            ) : (
              <>
                {!replacing && (
                  <fieldset disabled={busy}>
                    <legend>기술</legend>
                    <p className="battle-slot-summary" id="battle-confirm-reason">
                      {current?.assessment.status}{current?.assessment.detail && ` · ${current.assessment.detail}`}
                    </p>
                    {view.player[0].canMega && megaOption(0, current?.assessment.draft)}
                    {moveOptions(view.player[0], 0, current?.assessment.move)}
                    <button className="move-confirm" type="button" disabled={!ready}
                      aria-describedby="battle-confirm-reason" onClick={confirm}>기술 확정</button>
                  </fieldset>
                )}
                {view.player[0].canSwitch && (
                  <fieldset className="actions" disabled={busy}>
                    <legend>{replacing ? '교체할 포켓몬을 선택해 주세요' : '교체'}</legend>
                    {switchOptions(0)}
                  </fieldset>
                )}
              </>
            )}
            <button className="secondary forfeit-button" type="button" disabled={busy} onClick={forfeit}>기권</button>
          </div>
          <div className="battle-support">
            <div className="battle-support-controls">
              <button className="secondary" type="button" ref={recordTrigger}
                onClick={() => turn.current?.querySelector<HTMLElement>('#battle-record-heading')?.focus()}>배틀 기록 보기</button>
              {!replacing && <DamagePanel {...analysis} view={view} busy={busy} drafts={drafts} />}
            </div>
            <BattleLog log={view.log} onReturn={() => recordTrigger.current?.focus()} />
          </div>
        </div>
      </div>
    </>
  );
}

export function BattlePanel({ engine, view, busy, send, selectionAction, resultActions, evolution, onSkipEvolution }: Props) {
  const [picks, setPicks] = useState<number[]>([]);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [assumptions, setAssumptions] = useState<Record<string, OpponentAssumptions>>({});
  const { phase, revision } = view;
  const battleId = phase === 'selection' ? undefined : view.battleId;
  const rules = battleFormats[view.format];

  useEffect(() => {
    if (phase !== 'actions') setAnalysisOpen(false);
  }, [phase]);

  if (phase === 'selection') {
    return (
      <>
        <h3>{view.partyName}</h3>
        {view.notice && <p role="alert">{view.notice}</p>}
        <p>선출 {picks.length}/{rules.picks} · {rules.active === 1 ? '첫 번째 포켓몬이 선발입니다.' : '처음 고른 2마리가 선발입니다.'}</p>
        <ol className="battle-picks" aria-label="현재 선출 순서">
          {picks.map((pick, order) => (
            <li key={pick}>
              {order + 1}. {view.roster[pick].name}
              {order < rules.active && ` · ${fieldSlotLabel('player', order, rules.active > 1).replace('아군', '선발')}`}
            </li>
          ))}
        </ol>
        <div className="roster" aria-label="선출 후보" role="group">
          {view.roster.map((pokemon, index) => {
            const order = picks.indexOf(index);
            return (
              <button type="button" key={index} data-battle-focus="" aria-pressed={order >= 0}
                disabled={busy || (order < 0 && picks.length === rules.picks)}
                onClick={() => setPicks(previous => previous.includes(index) ? previous.filter(pick => pick !== index) : [...previous, index])}>
                <strong>{pokemon.name}</strong>
                {pokemon.label && <span>{pokemon.label}</span>}
                <span>{pokemon.moves.join(' · ')}</span>
                {order >= 0 && <span>{order + 1}번째 선출{order < rules.active && (rules.active === 1 ? ' · 선발' : ` · 선발 ${order === 0 ? 'A' : 'B'}`)}</span>}
              </button>
            );
          })}
        </div>
        <div className="actions">
          <button type="button" disabled={busy || picks.length !== rules.picks} onClick={() => send({ type: 'start', revision, picks })}>
            배틀 시작 ({picks.length}/{rules.picks})
          </button>
          {selectionAction}
        </div>
      </>
    );
  }

  return (
    <>
      <h3 aria-live="polite" tabIndex={-1} data-battle-heading="" data-battle-focus={phase === 'finished' ? '' : undefined}>
        {view.result ? `경기 종료 · ${matchOutcomeLabels[view.result]}` : `${view.turn}턴`}
      </h3>
      {phase === 'finished' ? (
        <>
          <BattleArena view={view} evolution={evolution} onSkipEvolution={onSkipEvolution} />
          {resultActions ?? <button type="button" disabled={busy} onClick={() => {
            setPicks([]);
            setAnalysisOpen(false);
            setAssumptions({});
            send({ type: 'prepare' });
          }}>다시 선출</button>}
          <BattleLog log={view.log} />
        </>
      ) : (
        <BattleTurn key={`${battleId}:${revision}`} view={view} busy={busy} evolution={evolution} onSkipEvolution={onSkipEvolution}
          analysis={{
            engine, open: analysisOpen, onToggle: setAnalysisOpen, assumptions,
            onAssumptions: (name, value) => setAssumptions(previous => ({ ...previous, [name]: value })),
          }}
          submit={actions => send({ type: 'submit', revision, actions })}
          forfeit={() => { if (window.confirm('경기를 기권할까요?')) send({ type: 'forfeit', revision }); }} />
      )}
    </>
  );
}
