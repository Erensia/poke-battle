import { useEffect, useRef, useState } from 'react';
import { BattlePanel } from './battle-panel.tsx';
import { partySize, type Party } from './builds.ts';
import type { BattleCommand, BattleView, FieldView } from './engine/battle.ts';
import { EngineConnectionError, type EngineClient } from './engine/client.ts';
import type { EngineResponse } from './engine/engine.worker.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';
import { ChoiceField, errorMessage } from './library-ui.tsx';
import { listRecords, readStreak, recordStreakMatch, startStreak } from './storage.ts';
import { canResumeStreak, matchOutcomeLabels, newStreak, type StreakProgress } from './streak.ts';

type Verification = Extract<EngineResponse, { type: 'verification' }>;
type ScreenCommand = BattleCommand | { type: 'verify' };
type Pending = ScreenCommand['type'] | 'save-result';
type Settlement = Awaited<ReturnType<typeof recordStreakMatch>>;
const modes = { practice: '단판 연습', streak: '연승 챌린지' } as const;
type Mode = keyof typeof modes;

function setBattleQuery(key: 'mode' | 'format', value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
}

export function BattleScreen({ engine }: { engine: EngineClient }) {
  const pendingRef = useRef(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<{ message: string; area: 'battle' | 'verification' }>();
  const [verification, setVerification] = useState<Verification>();
  const [battle, setBattle] = useState<BattleView>();
  const [mode, setMode] = useState<Mode>(() => new URLSearchParams(window.location.search).get('mode') === 'streak' ? 'streak' : 'practice');
  const [format, setFormat] = useState<BattleFormat>(() => new URLSearchParams(window.location.search).get('format') === 'doubles' ? 'doubles' : 'singles');
  const [parties, setParties] = useState<Party[]>([]);
  const [partyId, setPartyId] = useState(() => new URLSearchParams(window.location.search).get('party') ?? '');
  const [loadingParties, setLoadingParties] = useState(false);
  const [partyError, setPartyError] = useState<string>();
  const [streaks, setStreaks] = useState<Partial<Record<BattleFormat, StreakProgress | null>>>({});
  const [streakRound, setStreakRound] = useState<StreakProgress>();
  const [settlement, setSettlement] = useState<Settlement>();
  const [streakError, setStreakError] = useState<string>();
  const [streakRefresh, setStreakRefresh] = useState(0);

  const currentStreak = streaks[format];
  const canResume = Boolean(currentStreak && canResumeStreak(currentStreak));
  const resultPending = Boolean(streakRound && battle?.phase === 'finished' && !settlement);
  const confirmLeave = Boolean(streakRound && battle && (resultPending || battle.phase === 'actions' || battle.phase === 'replacement'));

  function showStreak(format: BattleFormat, progress?: StreakProgress) {
    setStreaks(previous => ({ ...previous, [format]: progress ?? null }));
  }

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

  useEffect(() => {
    if (mode !== 'streak') return;
    let cancelled = false;
    setStreakError(undefined);
    readStreak(format).then(progress => {
      if (!cancelled) showStreak(format, progress);
    }).catch(failure => {
      if (!cancelled) setStreakError(errorMessage(failure));
    });
    return () => { cancelled = true; };
  }, [format, mode, streakRefresh]);

  useEffect(() => {
    if (!confirmLeave) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [confirmLeave]);

  async function runAction(type: Pending, action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(type);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof EngineConnectionError && type !== 'verify') {
        setBattle(undefined);
        setStreakRound(undefined);
        setSettlement(undefined);
        setStreakRefresh(value => value + 1);
      }
      setError({ message: errorMessage(failure), area: type === 'verify' ? 'verification' : 'battle' });
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  }

  async function saveResult(round: StreakProgress, view: FieldView) {
    if (!view.result) return;
    const saved = await recordStreakMatch(round, view.battleId, view.result);
    showStreak(round.format, saved.latest);
    setSettlement(saved);
  }

  function send(command: ScreenCommand) {
    return runAction(command.type, async () => {
      if (command.type === 'verify') {
        setVerification(undefined);
        setVerification(await engine.request(command, 'verification'));
        return;
      }
      const { view } = await engine.request(command, 'battle');
      setBattle(view);
      if (streakRound && view.phase === 'finished') await saveResult(streakRound, view);
    });
  }

  function closeBattle() {
    setBattle(undefined);
    setStreakRound(undefined);
    setSettlement(undefined);
    setError(undefined);
    setStreakRefresh(value => value + 1);
    void reloadParties();
  }

  function prepareStreak(startNew: boolean) {
    return runAction('prepare', async () => {
      const latest = await readStreak(format);
      showStreak(format, latest);
      if (startNew && latest?.revision !== currentStreak?.revision) {
        throw new Error('다른 탭에서 도전 기록을 변경했습니다. 최신 기록을 확인한 뒤 다시 시작해 주세요.');
      }
      if (startNew && latest?.active && !window.confirm('진행 중인 도전을 종료하고 새 도전을 시작할까요? 최고 기록은 유지됩니다.')) return;
      if (!startNew && (!latest || !canResumeStreak(latest) || (streakRound && latest.runId !== streakRound.runId))) {
        closeBattle();
        throw new Error('이어서 진행할 수 있는 라운드가 없습니다. 최신 도전 기록을 확인해 주세요.');
      }

      const round = startNew || !latest ? newStreak(format, party ?? null, latest) : latest;
      const { view } = await engine.request({ type: 'prepare', party: round.partySnapshot, format,
        streak: { runSeed: round.runSeed, round: round.round } }, 'battle');
      if (startNew && !await startStreak(round)) {
        showStreak(format, await readStreak(format));
        throw new Error('다른 탭에서 도전 기록을 변경했습니다. 최신 기록을 확인한 뒤 다시 시작해 주세요.');
      }
      showStreak(format, round);
      setStreakRound(round);
      setSettlement(undefined);
      setBattle(view);
    });
  }

  const party = parties.find(entry => entry.id === partyId);
  const rules = battleFormats[battle?.format ?? format];
  const canPrepare = pending === null && (partyId === '' || (party && !loadingParties));

  const streakResult = streakRound && battle?.phase === 'finished' && (
    <>
      {settlement?.match && <p role="status">{settlement.match.streak}연승 · 최고 {settlement.match.bestStreak}연승 · 저장 완료</p>}
      {settlement && !settlement.match && <p role="alert" className="feedback">다른 탭에서 이 라운드를 먼저 처리했습니다. 배틀 준비에서 최신 기록을 확인해 주세요.</p>}
      <div className="actions">
        {!settlement && pending === null && (
          <button type="button" onClick={() => void runAction('save-result', () => saveResult(streakRound, battle))}>결과 저장 다시 시도</button>
        )}
        {resultPending && pending !== null && pending !== 'verify' && <p role="status">경기 결과 저장 중…</p>}
        {settlement?.match?.outcome === 'win' && settlement.latest?.runId === streakRound.runId && settlement.latest.active && (
          <button type="button" disabled={pending !== null} onClick={() => void prepareStreak(false)}>다음 경기</button>
        )}
        {settlement && <button className="secondary" type="button" disabled={pending !== null} onClick={closeBattle}>배틀 준비로</button>}
      </div>
    </>
  );
  return (
    <>
      <h1>M-D 배틀 연습</h1>
      <section aria-labelledby="battle-heading" aria-busy={pending !== null && pending !== 'verify'}>
        <h2 id="battle-heading">{rules.label}</h2>
        <p>파티에서 {rules.picks}마리를 선출해 연습 상대와 대전합니다. 100턴까지 승부가 나지 않으면 무승부로 끝납니다.</p>
        {(!battle || battle.phase === 'selection') && <p>연습 상대 AI는 내 파티 전체와 확정한 선출·행동을 보고 대응합니다.</p>}
        {streakRound && <p>연승 챌린지 · {streakRound.round}라운드 · 상대 {battle?.opponentName}</p>}
        {battle ? (
          <>
            <BattlePanel key={streakRound ? `${streakRound.runId}:${streakRound.round}` : 'practice'}
              engine={engine} view={battle} busy={pending !== null} send={send} resultActions={streakResult || undefined} />
            {(battle.phase === 'selection' || (!streakRound && battle.phase === 'finished')) && (
              <button className="secondary" type="button" disabled={pending !== null} onClick={closeBattle}>
                {streakRound ? '배틀 준비로' : '파티·형식 변경'}
              </button>
            )}
          </>
        ) : (
          <div className="party-picker">
            <div className="actions" role="group" aria-label="배틀 모드">
              {(Object.keys(modes) as Mode[]).map(id => (
                <button className="secondary" type="button" key={id} aria-pressed={mode === id} disabled={pending !== null}
                  onClick={() => { setMode(id); setBattleQuery('mode', id === 'streak' ? id : null); setError(undefined); }}>{modes[id]}</button>
              ))}
            </div>
            <div className="actions" role="group" aria-label="배틀 형식">
              {(Object.keys(battleFormats) as BattleFormat[]).map(id => (
                <button className="secondary" type="button" key={id} aria-pressed={format === id} disabled={pending !== null}
                  onClick={() => { setFormat(id); setBattleQuery('format', id === 'doubles' ? id : null); setError(undefined); }}>{battleFormats[id].label}</button>
              ))}
            </div>
            {mode === 'streak' && (
              <div aria-label="연승 기록" role="group">
                <p>같은 파티로 연속 대전합니다. 패배·무승부·기권 시 도전이 끝납니다.</p>
                {currentStreak !== undefined && <p>최고 {currentStreak?.bestStreak ?? 0}연승</p>}
                {canResume && currentStreak && (
                  <p>진행 중 · {currentStreak.streak}연승 · {currentStreak.round}라운드 · {currentStreak.partySnapshot?.name ?? '기본 연습 파티'}</p>
                )}
                {currentStreak?.active && !canResume && <p>이 도전은 이전 버전에서 시작했습니다. 기록을 유지하고 새 도전을 시작할 수 있습니다.</p>}
                {currentStreak && !currentStreak.active && currentStreak.lastOutcome && (
                  <p>지난 도전 · {currentStreak.streak}연승 · {matchOutcomeLabels[currentStreak.lastOutcome]}</p>
                )}
                {streakError ? <>
                  <p role="alert" className="feedback">{streakError}</p>
                  <button className="secondary" type="button" onClick={() => setStreakRefresh(value => value + 1)}>연승 기록 다시 불러오기</button>
                </> : currentStreak === undefined && <p role="status">연승 기록 불러오는 중…</p>}
              </div>
            )}
            <ChoiceField title="배틀 파티" value={partyId} empty="기본 연습 파티" oldLabel="저장한 파티"
              options={parties.map(entry => ({ id: entry.id, name: `${entry.name} (${entry.slots.length}/${partySize})` }))}
              onChange={id => { setPartyId(id); setError(undefined); }} />
            <div className="actions">
              {mode === 'streak' ? <>
                {canResume && <button type="button" disabled={pending !== null || Boolean(streakError)} onClick={() => void prepareStreak(false)}>도전 이어하기</button>}
                <button className={canResume ? 'secondary' : undefined} type="button"
                  disabled={!canPrepare || currentStreak === undefined || Boolean(streakError)} onClick={() => void prepareStreak(true)}>
                  새 도전 시작
                </button>
              </> : (
                <button type="button" disabled={!canPrepare} onClick={() => void send({ type: 'prepare', party: party ?? null, format, streak: null })}>
                  {pending === 'prepare' ? '편성 검사 중…' : '선출 준비'}
                </button>
              )}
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
        <button type="button" disabled={pending !== null || resultPending} onClick={() => void send({ type: 'verify' })}>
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
