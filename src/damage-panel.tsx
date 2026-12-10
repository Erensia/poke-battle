import { useEffect, useMemo, useRef, useState } from 'react';
import { pointsTotal, statLabels, statPointCap, stats, totalStatPointCap, type StatPoints } from './builds.ts';
import type { FieldView, SlotAction } from './engine/battle.ts';
import type { EngineClient } from './engine/client.ts';
import type { AnalysisOptions, AnalysisRequest, AnalysisResult, DamageResult } from './engine/damage-preview.ts';
import { ChoiceField, errorMessage } from './library-ui.tsx';

type Pair = Pick<AnalysisRequest, 'revision' | 'ally' | 'opponent'>;
type DraftMove = Extract<SlotAction, { type: 'move' }>;
export type OpponentAssumptions = Pick<AnalysisRequest, 'ability' | 'item' | 'nature' | 'points'> & { incomingMove?: string };
type Props = {
  engine: EngineClient;
  view: FieldView;
  drafts: SlotAction[];
  open: boolean;
  busy: boolean;
  onToggle: (open: boolean) => void;
  assumptions: Record<string, OpponentAssumptions>;
  onAssumptions: (name: string, value: OpponentAssumptions) => void;
};

const emptyPoints: StatPoints = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };

function range(values: [number, number], digits = 0) {
  const first = values[0].toFixed(digits);
  const last = values[1].toFixed(digits);
  return first === last ? first : `${first}~${last}`;
}

function Result({ name, result }: { name: string; result: DamageResult }) {
  return (
    <div className="damage-result" role="group" aria-label={name}>
      <h4>{name}</h4>
      {result.state !== 'assumed' ? <p>{result.message}</p> : (
        <dl>
          <div><dt>예상 데미지</dt><dd>{range(result.damage)} HP ({range(result.percent, 1)}%)</dd></div>
          <div><dt>1타 기절 확률</dt><dd>{range(result.knockout, 1)}%</dd></div>
          <div><dt>피격 후 남는 HP</dt><dd>{range(result.remaining)} HP</dd></div>
          <div><dt>피격 전 HP</dt><dd>{range(result.hp)} / {result.maxHp} HP</dd></div>
          <div><dt>기술의 기본 명중률</dt><dd>{result.accuracy === true ? '명중 판정 없음' : `${result.accuracy}%`}</dd></div>
          {result.targets > 1 && <div><dt>동시 대상</dt><dd>{result.targets}마리 보정 적용</dd></div>}
        </dl>
      )}
    </div>
  );
}

function Calculator({ engine, view, pair, options, move, enabled, assumptions, onAssumptions }: {
  engine: EngineClient; view: FieldView; pair: Pair; options: AnalysisOptions; move?: DraftMove; enabled: boolean;
  assumptions?: OpponentAssumptions; onAssumptions: (name: string, value: OpponentAssumptions) => void;
}) {
  const selected: OpponentAssumptions = assumptions ?? {
    ability: options.abilities.length === 1 ? options.abilities[0].id : '',
    item: '', nature: 'hardy', points: emptyPoints,
  };
  const { ability, item, nature, points } = selected;
  const incoming = selected.incomingMove ?? options.moves.find(option => option.revealed)?.id ?? '';
  const change = (value: Partial<OpponentAssumptions>) => onAssumptions(options.opponent, { ...selected, ...value });
  const [mega, setMega] = useState<boolean>();
  const [calculation, setCalculation] = useState<{ request: AnalysisRequest; result?: AnalysisResult; error?: string }>();
  const canMega = view.player[pair.ally].canMega;
  const previewMega = canMega && (mega ?? Boolean(move?.mega));
  const outgoingMove = move?.target !== undefined && move.target < 0 ? null : move?.slot ?? null;
  const { revision, ally, opponent } = pair;
  const abilityId = options.knownAbility?.id ?? ability;
  const itemId = options.knownItem?.id ?? item;
  const request = useMemo<AnalysisRequest>(() => ({
    type: 'damage-analysis', revision, ally, opponent, outgoingMove, incomingMove: incoming,
    ability: abilityId, item: itemId, nature, points, mega: previewMega,
  }), [revision, ally, opponent, outgoingMove, incoming, abilityId, itemId, nature, points, previewMega]);
  const ready = Boolean(abilityId) && (outgoingMove !== null || Boolean(incoming));

  useEffect(() => {
    if (!enabled || !ready) return;
    let current = true;
    engine.request(request, 'damage-analysis').then(({ result }) => {
      if (current && result.revision === request.revision) setCalculation({ request, result });
    }).catch(error => {
      if (current) setCalculation({ request, error: errorMessage(error) });
    });
    return () => { current = false; };
  }, [enabled, engine, ready, request]);

  const current = calculation?.request === request ? calculation : undefined;
  const abilityName = options.knownAbility?.name ?? options.abilities.find(option => option.id === ability)?.name;
  const itemName = options.knownItem?.name ?? options.items.find(option => option.id === item)?.name ?? '없음';
  const natureName = options.natures.find(option => option.id === nature)?.name;
  return (
    <>
      <p className="damage-assumptions">상대 가정 · 성격 {natureName} · 포인트 {pointsTotal(points)} · 특성 {abilityName ?? '선택 필요'}{options.knownAbility && ' (공개)'} · 지닌물건 {itemName}{options.knownItem && ' (공개)'}</p>
      {!options.knownAbility && (
        <ChoiceField title="상대 특성 가정" value={ability} options={options.abilities} empty="특성 선택" onChange={id => change({ ability: id })} />
      )}
      <ChoiceField title="상대가 사용할 기술" value={incoming} options={options.moves.map(option => ({ ...option, name: option.revealed ? `${option.name} · 공개` : option.name }))}
        empty="기술 선택" onChange={id => change({ incomingMove: id })} />
      <details className="damage-details">
        <summary>상대 성격·지닌물건·포인트 가정</summary>
        <div className="form-grid">
          <ChoiceField title="상대 성격" value={nature} options={options.natures} empty="성격 선택" onChange={id => change({ nature: id })} />
          {!options.knownItem && <ChoiceField title="상대 지닌물건" value={item} options={options.items} empty="없음" onChange={id => change({ item: id })} />}
        </div>
        <fieldset>
          <legend>상대 능력치 포인트 ({pointsTotal(points)}/{totalStatPointCap})</legend>
          <div className="form-grid stat-grid">
            {stats.map(stat => (
              <label key={stat}>상대 {statLabels[stat]}
                <input type="number" min={0} max={statPointCap} step={1} value={points[stat]}
                  onChange={event => change({ points: { ...points, [stat]: Number(event.target.value) } })} />
              </label>
            ))}
          </div>
        </fieldset>
      </details>
      {canMega && (
        <label className="mega-option">
          <input type="checkbox" checked={previewMega} onChange={event => setMega(event.target.checked)} />
          아군 메가진화 후 분석
        </label>
      )}
      <p>명중하고 급소에 맞지 않았을 때의 예상치입니다. 기절 확률과 피격 후 HP에는 이후 회복·반동·턴 종료 효과를 포함하지 않습니다.</p>
      {move?.target !== undefined && move.target < 0 && <p>선택한 기술은 아군을 대상으로 합니다.</p>}
      {!ready && <p role="status">상대 특성과 분석할 기술을 선택해 주세요.</p>}
      {enabled && ready && !current && <p role="status">현재 턴의 피해를 계산하고 있습니다.</p>}
      {enabled && current?.error && <p role="alert">{current.error}</p>}
      {enabled && current?.result && (
        <div className="damage-results" aria-live="polite">
          <Result name="주는 피해" result={current.result.outgoing} />
          <Result name="받는 피해" result={current.result.incoming} />
          <p className="dex-source">데이터 버전 {current.result.version}</p>
        </div>
      )}
    </>
  );
}

export function DamagePanel({ engine, view, drafts, open, busy, onToggle, assumptions, onAssumptions }: Props) {
  const [allyPosition, setAllyPosition] = useState<number>();
  const [opponentPosition, setOpponentPosition] = useState<number>();
  const [data, setData] = useState<{ key: string; options?: AnalysisOptions; error?: string }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const allies = view.player.flatMap((slot, position) => slot.fighter && slot.fighter.hp > 0 ? [{ position, name: slot.fighter.name }] : []);
  const opponents = view.opponent.flatMap((slot, position) => slot && slot.hpPercent > 0 ? [{ position, name: slot.name }] : []);
  const ally = allies.find(slot => slot.position === allyPosition) ?? allies[0];
  const move = drafts.find((action): action is DraftMove => action.type === 'move' && action.position === ally?.position);
  const selectedTarget = move?.target && move.target > 0 ? move.target - 1 : undefined;
  const opponent = opponents.find(slot => slot.position === (selectedTarget ?? opponentPosition)) ?? opponents[0];
  const selectedAlly = ally?.position;
  const selectedOpponent = opponent?.position;
  const key = `${view.revision}:${selectedAlly}:${selectedOpponent}`;
  const pair = useMemo(() => selectedAlly === undefined || selectedOpponent === undefined ? undefined : {
    revision: view.revision, ally: selectedAlly, opponent: selectedOpponent,
  }, [view.revision, selectedAlly, selectedOpponent]);

  useEffect(() => {
    if (!open || busy || !pair) return;
    let current = true;
    engine.request({ type: 'analysis-options', ...pair }, 'analysis-options').then(({ options }) => {
      if (current) setData({ key, options });
    }).catch(error => {
      if (current) setData({ key, error: errorMessage(error) });
    });
    return () => { current = false; };
  }, [open, busy, engine, key, pair]);

  const visible = data?.key === key ? data : undefined;
  return (
    <div className="damage-inspector">
      <button ref={trigger} type="button" className="secondary" aria-expanded={open} aria-controls="damage-preview-panel"
        onClick={() => onToggle(!open)}>{open ? '데미지 분석 닫기' : '데미지 분석 열기'}</button>
      <section hidden={!open} className="damage-panel" id="damage-preview-panel" aria-label="데미지 분석">
        <h3>데미지 분석</h3>
        {pair ? (
          <>
            {view.format === 'doubles' && (
              <div className="form-grid">
                <ChoiceField title="분석할 아군" value={String(pair.ally)} empty="아군 선택"
                  options={allies.map(slot => ({ id: String(slot.position), name: slot.name }))} onChange={id => setAllyPosition(id ? Number(id) : undefined)} />
                {selectedTarget === undefined ? (
                  <ChoiceField title="분석할 상대" value={String(pair.opponent)} empty="상대 선택"
                    options={opponents.map(slot => ({ id: String(slot.position), name: slot.name }))} onChange={id => setOpponentPosition(id ? Number(id) : undefined)} />
                ) : <p>선택한 공격 대상 · {opponent?.name}</p>}
              </div>
            )}
            {busy && <p role="status">턴을 처리하고 있습니다.</p>}
            {!busy && !visible && <p role="status">분석 조건을 불러오고 있습니다.</p>}
            {!busy && visible?.error && <p role="alert">{visible.error}</p>}
            {visible?.options && <Calculator key={key} engine={engine} view={view} pair={pair} options={visible.options} move={move}
              enabled={open && !busy} assumptions={assumptions[visible.options.opponent]} onAssumptions={onAssumptions} />}
          </>
        ) : <p>필드에 양쪽 포켓몬이 있어야 분석할 수 있습니다.</p>}
        <button className="secondary" type="button" onClick={() => { onToggle(false); trigger.current?.focus(); }}>분석 닫기</button>
      </section>
    </div>
  );
}
