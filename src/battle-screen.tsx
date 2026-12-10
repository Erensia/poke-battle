import { useEffect, useRef, useState } from 'react';
import { BattlePanel } from './battle-panel.tsx';
import { partySize, type Party } from './builds.ts';
import type { BattleCommand, BattleView } from './engine/battle.ts';
import { EngineConnectionError, type EngineClient } from './engine/client.ts';
import type { EngineResponse } from './engine/engine.worker.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';
import { ChoiceField, errorMessage } from './library-ui.tsx';
import { listRecords } from './storage.ts';

type Verification = Extract<EngineResponse, { type: 'verification' }>;
type ScreenCommand = BattleCommand | { type: 'verify' };

export function BattleScreen({ engine }: { engine: EngineClient }) {
  const pendingRef = useRef(false);
  const [pending, setPending] = useState<ScreenCommand['type'] | null>(null);
  const [error, setError] = useState<{ message: string; area: 'battle' | 'verification' }>();
  const [verification, setVerification] = useState<Verification>();
  const [battle, setBattle] = useState<BattleView>();
  const [format, setFormat] = useState<BattleFormat>('singles');
  const [parties, setParties] = useState<Party[]>([]);
  const [partyId, setPartyId] = useState(() => new URLSearchParams(window.location.search).get('party') ?? '');
  const [loadingParties, setLoadingParties] = useState(false);
  const [partyError, setPartyError] = useState<string>();

  async function reloadParties() {
    setLoadingParties(true);
    setPartyError(undefined);
    try {
      setParties(await listRecords('parties'));
    } catch (failure) {
      setPartyError(errorMessage(failure));
    } finally {
      setLoadingParties(false);
    }
  }

  useEffect(() => { void reloadParties(); }, []);

  async function send(command: ScreenCommand) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(command.type);
    setError(undefined);

    try {
      if (command.type === 'verify') {
        setVerification(undefined);
        setVerification(await engine.request(command, 'verification'));
      } else {
        const { view } = await engine.request(command, 'battle');
        setBattle(view);
      }
    } catch (failure) {
      if (failure instanceof EngineConnectionError) setBattle(undefined);
      setError({ message: errorMessage(failure), area: command.type === 'verify' ? 'verification' : 'battle' });
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  }

  const party = parties.find(entry => entry.id === partyId);
  const rules = battleFormats[battle?.format ?? format];
  return (
    <>
      <h1>M-D 배틀 연습</h1>
      <section aria-labelledby="battle-heading" aria-busy={pending !== null && pending !== 'verify'}>
        <h2 id="battle-heading">{rules.label}</h2>
        <p>파티에서 {rules.picks}마리를 선출해 연습 상대와 대전합니다. 100턴까지 승부가 나지 않으면 무승부로 끝납니다.</p>
        {(!battle || battle.phase === 'selection') && <p>연습 상대 AI는 내 파티 전체와 확정한 선출·행동을 보고 대응합니다.</p>}
        {battle ? (
          <>
            <BattlePanel engine={engine} view={battle} busy={pending !== null} send={send} />
            {['selection', 'finished'].includes(battle.phase) && (
              <button className="secondary" type="button" disabled={pending !== null} onClick={() => {
                setBattle(undefined);
                setError(undefined);
                void reloadParties();
              }}>파티·형식 변경</button>
            )}
          </>
        ) : (
          <div className="party-picker">
            <div className="actions" role="group" aria-label="배틀 형식">
              {(Object.keys(battleFormats) as BattleFormat[]).map(id => (
                <button className="secondary" type="button" key={id} aria-pressed={format === id} disabled={pending !== null}
                  onClick={() => { setFormat(id); setError(undefined); }}>{battleFormats[id].label}</button>
              ))}
            </div>
            <ChoiceField title="배틀 파티" value={partyId} empty="기본 연습 파티" oldLabel="저장한 파티"
              options={parties.map(entry => ({ id: entry.id, name: `${entry.name} (${entry.slots.length}/${partySize})` }))}
              onChange={id => { setPartyId(id); setError(undefined); }} />
            <div className="actions">
              <button type="button" disabled={pending !== null || (partyId !== '' && (!party || loadingParties))}
                onClick={() => void send({ type: 'prepare', party: party ?? null, format })}>
                {pending === 'prepare' ? '편성 검사 중…' : '선출 준비'}
              </button>
              <button className="secondary" type="button" disabled={loadingParties || pending !== null} onClick={() => void reloadParties()}>
                파티 목록 새로고침
              </button>
              <a className="action-link" href="/parties">파티 편성</a>
            </div>
            {!loadingParties && partyId && !party && <p>저장한 파티를 찾을 수 없습니다. 다른 파티를 선택해 주세요.</p>}
            {partyError && <p role="alert" className="feedback">{partyError}</p>}
          </div>
        )}
        {error?.area === 'battle' && <p role="alert" className="feedback">{error.message}</p>}
        {(pending === 'start' || pending === 'submit') && <p role="status">연습 상대가 행동을 고르고 있습니다.</p>}
      </section>

      <section aria-labelledby="verify-heading">
        <h2 id="verify-heading">배틀 엔진 검증</h2>
        <button type="button" disabled={pending !== null} onClick={() => void send({ type: 'verify' })}>
          {pending === 'verify' ? '검증 중…' : '검증 실행'}
        </button>
        {error?.area === 'verification' && <p role="alert" className="feedback">{error.message}</p>}
        <div role="status">
          {pending === 'verify' && <p>브라우저에서 M-D 싱글·더블 경기를 실행하고 있습니다.</p>}
          {verification && (
            <>
              <h3>검증 결과</h3>
              <p>M-D를 적용한 싱글·더블에서 같은 시드로 경기 기록을 재현했습니다.</p>
              <p>참가 금지 포켓몬, 지닌물건 중복, 5마리 편성을 거부하는 것을 확인했습니다.</p>
              <ul>
                {verification.matches.map(match => (
                  <li key={match.formatId}>
                    <strong>M-D {match.doubles ? '더블' : '싱글'}배틀</strong>
                    <span>{match.turns}턴 종료 · {match.winner === '무승부' ? match.winner : `${match.winner} 승리`}</span>
                    <span>엔진 데미지 {match.engineDamage} HP · 계산기 {match.range.join('–')} HP</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </>
  );
}
