import { useEffect, useMemo, useRef, useState } from 'react';
import { pointsTotal, statLabels, statPointCap, stats, totalStatPointCap, type StatPoints } from './builds.ts';
import type { FieldView, SlotAction } from './engine/battle.ts';
import type { EngineClient } from './engine/client.ts';
import type { AnalysisOptions, AnalysisRequest, AnalysisResult, DamageResult } from './engine/damage-preview.ts';
import { ChoiceField, errorMessage } from './library-ui.tsx';

type Pair = Pick<AnalysisRequest, 'battleId' | 'revision' | 'ally' | 'opponent'>;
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

const weatherNames = { sunnyday: '쾌청', raindance: '비', sandstorm: '모래바람', snowscape: '눈' };

function weatherNotice({ weather, outgoing, incoming }: AnalysisResult) {
  if (outgoing.state !== 'assumed' && incoming.state !== 'assumed') return;
  if (weather.status === 'suppressed') return `${weatherNames[weather.candidate]} 효과가 무효화된 상태로 계산했어요.`;
  if (weather.status === 'applied' && weather.omittedUnrevealedSlots) return '다른 상대 포켓몬의 미공개 특성은 날씨 무효화 판정에 반영하지 않았어요.';
}

function Result({ name, result, equivalentWeather }: { name: string; result: DamageResult; equivalentWeather: boolean }) {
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
      {result.state === 'assumed' && equivalentWeather && <p>이 피해 수치는 날씨 적용 여부와 관계없이 같아요.</p>}
    </div>
  );
}

function Calculator({ engine, view, pair, options, move, assumptions, onAssumptions, busy }: {
  engine: EngineClient; view: FieldView; pair: Pair; options: AnalysisOptions; move?: DraftMove; busy: boolean;
  assumptions?: OpponentAssumptions; onAssumptions: (name: string, value: OpponentAssumptions) => void;
}) {
  const savedAbility = assumptions?.ability ?? '';
  const savedItem = assumptions?.item ?? '';
  const selected: OpponentAssumptions = {
    ability: options.abilities.some(option => option.id === savedAbility) ? savedAbility : options.abilities.length === 1 ? options.abilities[0].id : '',
    item: options.items.some(option => option.id === savedItem) ? savedItem : '',
    nature: assumptions?.nature ?? 'hardy', points: assumptions?.points ?? emptyPoints,
    incomingMove: assumptions?.incomingMove === '' || options.moves.some(option => option.id === assumptions?.incomingMove) ? assumptions?.incomingMove : undefined,
  };
  const { ability, item, nature, points } = selected;
  const incoming = selected.incomingMove ?? options.moves.find(option => option.revealed)?.id ?? '';
  const change = (value: Partial<OpponentAssumptions>) => onAssumptions(options.opponent, { ...selected, ...value });
  const [mega, setMega] = useState<boolean>();
  const [calculation, setCalculation] = useState<{ engine: EngineClient; request: AnalysisRequest; result?: AnalysisResult; error?: string }>();
  const canMega = view.player[pair.ally].canMega;
  const previewMega = canMega && (mega ?? Boolean(move?.mega));
  const outgoingMove = move?.target !== undefined && move.target < 0 ? null : move?.slot ?? null;
  const { battleId, revision, ally, opponent } = pair;
  const abilityId = options.knownAbility?.id ?? ability;
  const itemId = options.knownItem?.id ?? item;
  const request = useMemo<AnalysisRequest>(() => ({
    type: 'damage-analysis', battleId, revision, ally, opponent, outgoingMove, incomingMove: incoming,
    ability: abilityId, item: itemId, nature, points, mega: previewMega,
  }), [battleId, revision, ally, opponent, outgoingMove, incoming, abilityId, itemId, nature, points, previewMega]);
  const ready = Boolean(abilityId) && (outgoingMove !== null || Boolean(incoming));
  const current = calculation?.engine === engine && calculation.request === request ? calculation : undefined;

  useEffect(() => {
    if (!ready || busy || current) return;
    let active = true;
    engine.request(request, 'damage-analysis').then(({ result }) => {
      if (active && result.battleId === request.battleId && result.revision === request.revision) setCalculation({ engine, request, result });
    }).catch(error => {
      if (active) setCalculation({ engine, request, error: errorMessage(error) });
    });
    return () => { active = false; };
  }, [engine, ready, busy, request, current]);

  const notice = current?.result && weatherNotice(current.result);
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
      {!busy && !ready && <p role="status">상대 특성과 분석할 기술을 선택해 주세요.</p>}
      {!busy && ready && !current && <p role="status">현재 턴의 피해를 계산하고 있습니다.</p>}
      {!busy && ready && current?.error && <p role="alert">{current.error}</p>}
      {!busy && ready && current?.result && (
        <div className="damage-results" aria-live="polite">
          {notice && <p>{notice}</p>}
          <Result name="주는 피해" result={current.result.outgoing} equivalentWeather={current.result.weather.status === 'indeterminate'} />
          <Result name="받는 피해" result={current.result.incoming} equivalentWeather={current.result.weather.status === 'indeterminate'} />
          <p className="dex-source">데이터 버전 {current.result.version}</p>
        </div>
      )}
    </>
  );
}

function AnalysisContent({ engine, view, pair, move, assumptions, onAssumptions, busy }: Pick<Props, 'engine' | 'view' | 'assumptions' | 'onAssumptions' | 'busy'> & { pair: Pair; move?: DraftMove }) {
  const [response, setResponse] = useState<{ engine: EngineClient; options?: AnalysisOptions; error?: string }>();
  useEffect(() => {
    let current = true;
    engine.request({ type: 'analysis-options', ...pair }, 'analysis-options').then(({ battleId, revision, options }) => {
      if (current && battleId === pair.battleId && revision === pair.revision) setResponse({ engine, options });
    }).catch(error => {
      if (current) setResponse({ engine, error: errorMessage(error) });
    });
    return () => { current = false; };
  }, [engine, pair]);

  const data = response?.engine === engine ? response : undefined;
  if (!data) return <p role="status">분석 조건을 불러오고 있습니다.</p>;
  if (data.error) return <p role="alert">{data.error}</p>;
  if (!data.options) return null;
  return <Calculator engine={engine} view={view} pair={pair} options={data.options} move={move} busy={busy}
    assumptions={assumptions[data.options.opponent]} onAssumptions={onAssumptions} />;
}

export function DamagePanel({ engine, view, drafts, open, busy, onToggle, assumptions, onAssumptions }: Props) {
  const [allyPosition, setAllyPosition] = useState<number>();
  const [opponentPosition, setOpponentPosition] = useState<number>();
  const trigger = useRef<HTMLButtonElement>(null);
  const allies = view.player.flatMap((slot, position) => slot.fighter && slot.fighter.hp > 0 ? [{ position, name: slot.fighter.name }] : []);
  const opponents = view.opponent.flatMap((slot, position) => slot?.occupancy === 'active' ? [{ position, name: slot.name }] : []);
  const ally = allies.find(slot => slot.position === allyPosition) ?? allies[0];
  const move = drafts.find((action): action is DraftMove => action.type === 'move' && action.position === ally?.position);
  const selectedTarget = move?.target && move.target > 0 ? move.target - 1 : undefined;
  const opponent = opponents.find(slot => slot.position === (selectedTarget ?? opponentPosition)) ?? opponents[0];
  const selectedAlly = ally?.position;
  const selectedOpponent = opponent?.position;
  const { battleId, revision } = view;
  const key = `${battleId}:${revision}:${selectedAlly}:${selectedOpponent}`;
  const pair = useMemo(() => selectedAlly === undefined || selectedOpponent === undefined ? undefined : {
    battleId, revision, ally: selectedAlly, opponent: selectedOpponent,
  }, [battleId, revision, selectedAlly, selectedOpponent]);

  return (
    <div className="damage-inspector">
      <button ref={trigger} type="button" className="secondary" aria-expanded={open} aria-controls="damage-preview-panel"
        disabled={busy && !open} onClick={() => onToggle(!open)}>{open ? '데미지 분석 닫기' : '데미지 분석 열기'}</button>
      <section hidden={!open} className="damage-panel" id="damage-preview-panel" aria-label="데미지 분석">
        <h3>데미지 분석</h3>
        {open && (pair ? (
          <fieldset className="damage-inputs" disabled={busy}>
            {busy && <p>턴을 처리하고 있습니다.</p>}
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
            <AnalysisContent key={key} engine={engine} view={view} pair={pair} move={move} busy={busy} assumptions={assumptions} onAssumptions={onAssumptions} />
          </fieldset>
        ) : <p>필드에 양쪽 포켓몬이 있어야 분석할 수 있습니다.</p>)}
        <button className="secondary" type="button" onClick={() => { onToggle(false); trigger.current?.focus(); }}>분석 닫기</button>
      </section>
    </div>
  );
}
