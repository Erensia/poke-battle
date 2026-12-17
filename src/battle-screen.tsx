import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BattlePanel } from './battle-panel.tsx';
import { partySize, type Party } from './builds.ts';
import type { BattleCommand, BattleView, FieldView } from './engine/battle.ts';
import type { MegaEvolution } from './engine/battle-display.ts';
import { EngineConnectionError, type EngineClient } from './engine/client.ts';
import type { EngineResponse } from './engine/engine.worker.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';
import { ChoiceField, errorMessage } from './library-ui.tsx';
import { canResumeRank, initialRating, newRank, type RankProgress } from './rank.ts';
import { listRecords, readRank, readStreak, readTournament, recordRankMatch, recordStreakMatch,
  recordTournamentMatch, startModeRound } from './storage.ts';
import { canResumeStreak, matchOutcomeLabels, newStreak, type StreakProgress } from './streak.ts';
import { TournamentBracket } from './tournament-bracket.tsx';
import { canResumeTournament, newTournament, tournamentBattle, tournamentRounds, type TournamentProgress } from './tournament.ts';

type Verification = Extract<EngineResponse, { type: 'verification' }>;
type ScreenCommand = BattleCommand | { type: 'verify' };
type Pending = ScreenCommand['type'] | 'save-result';
type ModeRound = StreakProgress | RankProgress | TournamentProgress;
type Settlement =
  | ({ mode: 'streak' } & Awaited<ReturnType<typeof recordStreakMatch>>)
  | ({ mode: 'rank' } & Awaited<ReturnType<typeof recordRankMatch>>)
  | ({ mode: 'tournament' } & Awaited<ReturnType<typeof recordTournamentMatch>>);
const modes = { practice: '단판 연습', streak: '연승 챌린지', rank: '랭크 연습', tournament: '토너먼트' } as const;
const progressLabels = { streak: '연승 기록', rank: '랭크 기록', tournament: '토너먼트 기록' };
type Mode = keyof typeof modes;
const battlePaths = { selection: '/battle/setup', actions: '/battle/play', replacement: '/battle/play', finished: '/battle/result' };

function setBattleQuery(key: 'mode' | 'format' | 'party', value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
}

export function BattleScreen({ engine }: { engine: EngineClient }) {
  const pendingRef = useRef(false);
  const battleSection = useRef<HTMLElement>(null);
  const focusBeforeAction = useRef<HTMLElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<{ message: string; area: 'battle' | 'verification' }>();
  const [verification, setVerification] = useState<Verification>();
  const [battle, setBattle] = useState<BattleView>();
  const [evolution, setEvolution] = useState<MegaEvolution>();
  const skipEvolution = useRef<() => void>(null);
  const [mode, setMode] = useState<Mode>(() => {
    const query = new URLSearchParams(window.location.search).get('mode');
    return query === 'streak' || query === 'rank' || query === 'tournament' ? query : 'practice';
  });
  const [format, setFormat] = useState<BattleFormat>(() => new URLSearchParams(window.location.search).get('format') === 'doubles' ? 'doubles' : 'singles');
  const [parties, setParties] = useState<Party[]>([]);
  const [partyId, setPartyId] = useState(() => new URLSearchParams(window.location.search).get('party') ?? '');
  const [loadingParties, setLoadingParties] = useState(false);
  const [partyError, setPartyError] = useState<string>();
  const [streaks, setStreaks] = useState<Partial<Record<BattleFormat, StreakProgress | null>>>({});
  const [ranks, setRanks] = useState<Partial<Record<BattleFormat, RankProgress | null>>>({});
  const [tournaments, setTournaments] = useState<Partial<Record<BattleFormat, TournamentProgress | null>>>({});
  const [modeRound, setModeRound] = useState<ModeRound>();
  const [settlement, setSettlement] = useState<Settlement>();
  const [progressError, setProgressError] = useState<string>();
  const [progressRefresh, setProgressRefresh] = useState(0);

  const currentStreak = streaks[format];
  const canResume = Boolean(currentStreak && canResumeStreak(currentStreak));
  const currentRank = ranks[format];
  const currentTournament = tournaments[format];
  const rankRound = modeRound && 'opponentId' in modeRound ? modeRound : undefined;
  const streakRound = modeRound && 'streak' in modeRound ? modeRound : undefined;
  const tournamentRound = modeRound && 'entrants' in modeRound ? modeRound : undefined;
  const canResumeBracket = Boolean(currentTournament && canResumeTournament(currentTournament));
  const canResumeRankMatch = Boolean(currentRank && canResumeRank(currentRank));
  const resultPending = Boolean(modeRound && battle?.phase === 'finished' && !settlement);
  const phase = battle?.phase;
  const confirmLeave = resultPending || phase === 'actions' || phase === 'replacement';

  function showStreak(format: BattleFormat, progress?: StreakProgress) {
    setStreaks(previous => ({ ...previous, [format]: progress ?? null }));
  }

  function showRank(format: BattleFormat, progress?: RankProgress) {
    setRanks(previous => ({ ...previous, [format]: progress ?? null }));
  }

  function showTournament(format: BattleFormat, progress?: TournamentProgress) {
    setTournaments(previous => ({ ...previous, [format]: progress ?? null }));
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
  useEffect(() => () => { skipEvolution.current?.(); }, []);

  useEffect(() => {
    if (mode === 'practice') return;
    let cancelled = false;
    setProgressError(undefined);
    async function loadProgress() {
      switch (mode) {
        case 'streak': {
          const progress = await readStreak(format);
          if (!cancelled) showStreak(format, progress);
          break;
        }
        case 'rank': {
          const progress = await readRank(format);
          if (!cancelled) showRank(format, progress);
          break;
        }
        case 'tournament': {
          const progress = await readTournament(format);
          if (!cancelled) showTournament(format, progress);
          break;
        }
      }
    }
    loadProgress().catch(failure => {
      if (!cancelled) setProgressError(errorMessage(failure));
    });
    return () => { cancelled = true; };
  }, [format, mode, progressRefresh]);

  useLayoutEffect(() => {
    const url = new URL(window.location.href);
    if (!phase && !url.pathname.startsWith('/battle/')) return;
    const path = battlePaths[phase ?? 'selection'];
    if (url.pathname !== path) {
      url.pathname = path;
      window.history.replaceState(window.history.state, '', url);
    }
  }, [phase]);

  useEffect(() => {
    if (!confirmLeave) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [confirmLeave]);

  function rememberBattleFocus() {
    const active = document.activeElement;
    focusBeforeAction.current = active instanceof HTMLElement && battleSection.current?.contains(active) ? active : null;
  }

  useLayoutEffect(() => {
    const section = battleSection.current;
    const previous = focusBeforeAction.current;
    if (!section || !previous || (pending !== null && !evolution)) return;
    if (!evolution) focusBeforeAction.current = null;

    // Disabled and replaced turn controls can release focus to the document body.
    const active = document.activeElement;
    if (active !== document.body && active !== previous) return;
    if (!evolution && section.contains(previous) && !previous.matches(':disabled') && previous.getClientRects().length) {
      previous.focus();
      return;
    }
    const next = [...section.querySelectorAll<HTMLElement>('[data-battle-focus]:not(:disabled)')]
      .find(element => element.getClientRects().length)
      ?? section.querySelector<HTMLElement>('[data-battle-heading]') ?? section.querySelector('h2');
    next?.focus();
  }, [battle, pending, evolution]);

  async function runAction(type: Pending, action: () => Promise<void>) {
    if (pendingRef.current) return;
    if (type !== 'verify') rememberBattleFocus();
    pendingRef.current = true;
    setPending(type);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof EngineConnectionError && type !== 'verify') {
        setBattle(undefined);
        setModeRound(undefined);
        setSettlement(undefined);
        setProgressRefresh(value => value + 1);
      }
      setError({ message: errorMessage(failure), area: type === 'verify' ? 'verification' : 'battle' });
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  }

  async function saveResult(round: ModeRound, view: FieldView) {
    if (!view.result) return;
    if ('entrants' in round) {
      const saved = await recordTournamentMatch(round, view.battleId, view.result);
      showTournament(round.format, saved.latest);
      setSettlement({ mode: 'tournament', ...saved });
    } else if ('opponentId' in round) {
      const saved = await recordRankMatch(round, view.battleId, view.result);
      showRank(round.format, saved.latest);
      setSettlement({ mode: 'rank', ...saved });
    } else {
      const saved = await recordStreakMatch(round, view.battleId, view.result);
      showStreak(round.format, saved.latest);
      setSettlement({ mode: 'streak', ...saved });
    }
  }

  function playEvolutions(events: MegaEvolution[]) {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!events.length || motion.matches) return;
    return new Promise<void>(resolve => {
      let index = 0;
      let timer = 0;

      function finish() {
        window.clearTimeout(timer);
        motion.removeEventListener('change', onMotionChange);
        skipEvolution.current = null;
        setEvolution(undefined);
        resolve();
      }

      function onMotionChange(event: MediaQueryListEvent) {
        if (event.matches) finish();
      }

      function next() {
        const event = events[index++];
        if (!event) {
          finish();
          return;
        }
        setEvolution(event);
        timer = window.setTimeout(next, 600);
      }

      skipEvolution.current = finish;
      motion.addEventListener('change', onMotionChange);
      next();
    });
  }

  function send(command: ScreenCommand) {
    return runAction(command.type, async () => {
      if (command.type === 'verify') {
        setVerification(undefined);
        setVerification(await engine.request(command, 'verification'));
        return;
      }
      const { view } = await engine.request(command, 'battle');
      if (view.phase !== 'selection' && view.megaEvolutions.length) await playEvolutions(view.megaEvolutions);
      setBattle(view);
      if (modeRound && view.phase === 'finished') await saveResult(modeRound, view);
    });
  }

  function closeBattle() {
    rememberBattleFocus();
    setBattle(undefined);
    setModeRound(undefined);
    setSettlement(undefined);
    setError(undefined);
    setProgressRefresh(value => value + 1);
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
        match: { mode: 'streak', runSeed: round.runSeed, round: round.round } }, 'battle');
      if (startNew && !await startModeRound(round)) {
        showStreak(format, await readStreak(format));
        throw new Error('다른 탭에서 도전 기록을 변경했습니다. 최신 기록을 확인한 뒤 다시 시작해 주세요.');
      }
      showStreak(format, round);
      setModeRound(round);
      setSettlement(undefined);
      setBattle(view);
    });
  }

  function prepareRank() {
    return runAction('prepare', async () => {
      const latest = await readRank(format);
      showRank(format, latest);
      if (latest?.revision !== currentRank?.revision || latest?.runId !== currentRank?.runId) {
        throw new Error('다른 탭에서 랭크 기록을 변경했습니다. 최신 기록을 확인해 주세요.');
      }

      const resumed = latest && canResumeRank(latest) ? latest : undefined;
      const round = resumed ?? newRank(format, party ?? null, latest);
      const { opponentId, runSeed } = round;
      const { view } = await engine.request({ type: 'prepare', party: round.partySnapshot, format,
        match: { mode: 'rank', opponentId, runSeed, round: round.round } }, 'battle');
      if (!resumed && !await startModeRound(round)) {
        showRank(format, await readRank(format));
        throw new Error('다른 탭에서 랭크 기록을 변경했습니다. 최신 기록을 확인해 주세요.');
      }
      showRank(format, round);
      setModeRound(round);
      setSettlement(undefined);
      setBattle(view);
    });
  }

  function prepareTournament(startNew: boolean) {
    return runAction('prepare', async () => {
      const latest = await readTournament(format);
      showTournament(format, latest);
      const expected = settlement?.mode === 'tournament' ? settlement.latest : currentTournament;
      if (latest?.revision !== expected?.revision || latest?.runId !== expected?.runId
          || (!startNew && (!latest || !canResumeTournament(latest)))) {
        if (battle) closeBattle();
        throw new Error('이어서 진행할 수 있는 대진이 변경되었습니다. 최신 토너먼트 기록을 확인해 주세요.');
      }
      if (startNew && latest?.active && !window.confirm('진행 중인 토너먼트를 종료하고 새 대진을 시작할까요?')) return;

      const round = startNew || !latest ? newTournament(format, party ?? null, latest) : latest;
      const { view } = await engine.request({ type: 'prepare', party: round.partySnapshot, format,
        match: { mode: 'tournament', ...tournamentBattle(round) } }, 'battle');
      if (startNew && !await startModeRound(round)) {
        showTournament(format, await readTournament(format));
        throw new Error('다른 탭에서 토너먼트를 변경했습니다. 최신 기록을 확인해 주세요.');
      }
      showTournament(format, round);
      setModeRound(round);
      setSettlement(undefined);
      setBattle(view);
    });
  }

  const party = parties.find(entry => entry.id === partyId);
  const rules = battleFormats[battle?.format ?? format];
  const canPrepare = pending === null && (partyId === '' || (party && !loadingParties));
  const chooseParty = mode !== 'rank' || !canResumeRankMatch;

  const streakMatch = settlement?.mode === 'streak' ? settlement.match : undefined;
  const rankMatch = settlement?.mode === 'rank' ? settlement.match : undefined;
  const tournamentMatch = settlement?.mode === 'tournament' ? settlement.match : undefined;
  const latestBracket = settlement?.mode === 'tournament' && settlement.latest?.runId === tournamentRound?.runId
    ? settlement.latest : tournamentRound;
  const canContinueBracket = tournamentMatch && latestBracket?.active
    && (tournamentMatch.outcome === 'win' || tournamentMatch.outcome === 'draw');
  const rematch = tournamentMatch?.outcome === 'draw' && latestBracket?.round === tournamentMatch.round;
  const tournamentResult = tournamentMatch && (tournamentMatch.outcome === 'win'
    ? (tournamentRounds[tournamentMatch.round] ? `${tournamentRounds[tournamentMatch.round]} 진출` : '토너먼트 우승')
    : tournamentMatch.outcome === 'draw' ? '같은 상대와 재경기' : `${tournamentRounds[tournamentMatch.round - 1]} 탈락`);
  const delta = rankMatch ? rankMatch.newRating - rankMatch.oldRating : 0;
  const modeResult = modeRound && battle?.phase === 'finished' && (
    <section className="mode-result-card" aria-labelledby="mode-result-heading">
      <h4 id="mode-result-heading">{modes[mode]} 결과</h4>
      {streakMatch && <p role="status">{streakMatch.streak}연승 · 최고 {streakMatch.bestStreak}연승 · 저장 완료</p>}
      {rankMatch && <p role="status">레이팅 {rankMatch.oldRating} → {rankMatch.newRating} ({delta > 0 ? '+' : ''}{delta}) · 저장 완료</p>}
      {tournamentResult && <p role="status">{tournamentResult} · 저장 완료</p>}
      {error?.area === 'battle' && <p role="alert" className="feedback">{error.message}</p>}
      {settlement && !settlement.match && <p role="alert" className="feedback">다른 탭에서 이 라운드를 먼저 처리했습니다. 배틀 준비에서 최신 기록을 확인해 주세요.</p>}
      <div className="actions">
        {!settlement && pending === null && (
          <button type="button" onClick={() => void runAction('save-result', () => saveResult(modeRound, battle))}>결과 저장 다시 시도</button>
        )}
        {resultPending && pending !== null && pending !== 'verify' && <p role="status">경기 결과 저장 중…</p>}
        {settlement?.mode === 'streak' && streakMatch?.outcome === 'win' && settlement.latest?.runId === modeRound.runId && settlement.latest.active && (
          <button type="button" disabled={pending !== null} onClick={() => void prepareStreak(false)}>다음 경기</button>
        )}
        {canContinueBracket && (
          <button type="button" disabled={pending !== null} onClick={() => void prepareTournament(false)}>
            {rematch ? '재경기' : '다음 경기'}
          </button>
        )}
        {settlement && <button className="secondary" type="button" disabled={pending !== null} onClick={closeBattle}>배틀 준비로</button>}
      </div>
    </section>
  );
  return (
    <>
      <h1>M-D 배틀 연습</h1>
      <section className="battle-ui" ref={battleSection} aria-labelledby="battle-heading" aria-busy={pending !== null && pending !== 'verify'}>
        <h2 id="battle-heading" tabIndex={-1}>{rules.label}</h2>
        <p>파티에서 {rules.picks}마리를 선출해 연습 상대와 대전합니다. 100턴까지 승부가 나지 않으면 무승부로 끝납니다.</p>
        {(!battle || battle.phase === 'selection') && <p>연습 상대 AI는 내 파티 전체와 확정한 선출·행동을 보고 대응합니다.</p>}
        {streakRound && <p>연승 챌린지 · {streakRound.round}라운드 · 상대 {battle?.opponentName}</p>}
        {rankRound && <p>랭크 연습 · 내 레이팅 {rankRound.rating} · 상대 {battle?.opponentName} ({rankRound.cpuRating})</p>}
        {tournamentRound && (
          <p>토너먼트 · {tournamentRounds[tournamentRound.round - 1]} · 상대 {battle?.opponentName}
            {tournamentRound.attempt > 1 && ` · 재경기 ${tournamentRound.attempt - 1}차`}</p>
        )}
        {battle ? (
          <>
            <BattlePanel key={modeRound ? `${modeRound.runId}:${modeRound.round}:${tournamentRound?.attempt ?? 1}` : 'practice'}
              engine={engine} view={battle} busy={pending !== null} send={send} resultActions={modeResult || undefined}
              selectionAction={battle.phase === 'selection' && (
                <button className="secondary" type="button" disabled={pending !== null} onClick={closeBattle}>
                  {modeRound ? '배틀 준비로' : '파티·형식 변경'}
                </button>
              )}
              evolution={evolution} onSkipEvolution={() => skipEvolution.current?.()} />
            {!modeRound && battle.phase === 'finished' && (
              <button className="secondary" type="button" disabled={pending !== null} onClick={closeBattle}>
                파티·형식 변경
              </button>
            )}
            {latestBracket && <TournamentBracket progress={latestBracket} expanded={battle.phase === 'selection' || battle.phase === 'finished'} />}
          </>
        ) : (
          <div className="party-picker menu-battle">
            <div className="battle-mode-picker">
              <div className="actions battle-mode-options" role="group" aria-label="배틀 모드">
                {(Object.keys(modes) as Mode[]).map(id => (
                  <button className="secondary" type="button" key={id} aria-pressed={mode === id} disabled={pending !== null}
                    onClick={() => { setMode(id); setBattleQuery('mode', id === 'practice' ? null : id); setError(undefined); }}>{modes[id]}</button>
                ))}
              </div>
              <div className="actions" role="group" aria-label="배틀 형식">
                {(Object.keys(battleFormats) as BattleFormat[]).map(id => (
                  <button className="secondary" type="button" key={id} aria-pressed={format === id} disabled={pending !== null}
                    onClick={() => { setFormat(id); setBattleQuery('format', id === 'doubles' ? id : null); setError(undefined); }}>{battleFormats[id].label}</button>
                ))}
              </div>
            </div>
            {mode === 'streak' && (
              <div className="battle-progress-card" aria-label="연승 기록" role="group">
                <p>같은 파티로 연속 대전합니다. 패배·무승부·기권 시 도전이 끝납니다.</p>
                {currentStreak !== undefined && <p>최고 {currentStreak?.bestStreak ?? 0}연승</p>}
                {canResume && currentStreak && (
                  <p>진행 중 · {currentStreak.streak}연승 · {currentStreak.round}라운드 · {currentStreak.partySnapshot?.name ?? '기본 연습 파티'}</p>
                )}
                {currentStreak?.active && !canResume && <p>이 도전은 이전 버전에서 시작했습니다. 기록을 유지하고 새 도전을 시작할 수 있습니다.</p>}
                {currentStreak && !currentStreak.active && currentStreak.lastOutcome && (
                  <p>지난 도전 · {currentStreak.streak}연승 · {matchOutcomeLabels[currentStreak.lastOutcome]}</p>
                )}
                {!progressError && currentStreak === undefined && <p role="status">연승 기록 불러오는 중…</p>}
              </div>
            )}
            {mode === 'rank' && (
              <div className="battle-progress-card" aria-label="랭크 기록" role="group">
                {currentRank !== undefined && <p>현재 레이팅 {currentRank?.rating ?? initialRating}</p>}
                {canResumeRankMatch && currentRank && (
                  <p>진행 중 · 상대 레이팅 {currentRank.cpuRating} · {currentRank.partySnapshot?.name ?? '기본 연습 파티'}</p>
                )}
                {currentRank?.active && !canResumeRankMatch && <p>이전 버전에서 시작한 경기입니다. 현재 레이팅으로 새 경기를 시작할 수 있습니다.</p>}
                {!progressError && currentRank === undefined && <p role="status">랭크 기록 불러오는 중…</p>}
              </div>
            )}
            {mode === 'tournament' && (
              <div className="battle-progress-card" role="group" aria-label="토너먼트 기록">
                <p>같은 파티로 8강부터 결승까지 진행합니다. 무승부면 같은 상대와 다시 경기합니다.</p>
                {currentTournament?.active && (
                  <p>{tournamentRounds[currentTournament.round - 1]} 진행 중 · {currentTournament.partySnapshot?.name ?? '기본 연습 파티'}
                    {currentTournament.lastOutcome === 'draw' && ' · 재경기 대기'}</p>
                )}
                {currentTournament && !currentTournament.active && (
                  <p>지난 토너먼트 · {currentTournament.lastOutcome === 'win' ? '우승' : `${tournamentRounds[currentTournament.round - 1]} 탈락`}</p>
                )}
                {currentTournament?.active && !canResumeBracket && <p>이전 버전에서 시작한 대진입니다. 대진표를 확인하거나 새 토너먼트를 시작할 수 있습니다.</p>}
                {!progressError && currentTournament === undefined && <p role="status">토너먼트 기록 불러오는 중…</p>}
              </div>
            )}
            {mode === 'tournament' && currentTournament === null && <p>진행 기록이 없습니다.</p>}
            {mode !== 'practice' && progressError && (
              <>
                <p role="alert" className="feedback">{progressError}</p>
                <button className="secondary" type="button" onClick={() => setProgressRefresh(value => value + 1)}>
                  {progressLabels[mode]} 다시 불러오기
                </button>
              </>
            )}
            {chooseParty && loadingParties && <p className="mode-preparation-note">파티 목록을 불러오는 중…</p>}
            {chooseParty && <ChoiceField title="배틀 파티" value={partyId} empty="기본 연습 파티" oldLabel="저장한 파티"
              options={parties.map(entry => ({ id: entry.id, name: `${entry.name} (${entry.slots.length}/${partySize})` }))}
              onChange={id => { setPartyId(id); setBattleQuery('party', id || null); setError(undefined); }} />}
            <div className="actions">
              {mode === 'streak' ? <>
                {canResume && <button type="button" disabled={pending !== null || Boolean(progressError)} onClick={() => void prepareStreak(false)}>도전 이어하기</button>}
                <button className={canResume ? 'secondary' : undefined} type="button"
                  disabled={!canPrepare || currentStreak === undefined || Boolean(progressError)} onClick={() => void prepareStreak(true)}>
                  새 도전 시작
                </button>
              </> : null}
              {mode === 'rank' && (
                <button type="button"
                  disabled={pending !== null || currentRank === undefined || Boolean(progressError) || (!canResumeRankMatch && !canPrepare)}
                  onClick={() => void prepareRank()}>
                  {canResumeRankMatch ? '랭크 경기 이어하기' : '랭크 선출 준비'}
                </button>
              )}
              {mode === 'tournament' && (
                <>
                  {canResumeBracket && <button type="button" disabled={pending !== null || Boolean(progressError)}
                    onClick={() => void prepareTournament(false)}>토너먼트 이어하기</button>}
                  <button className={canResumeBracket ? 'secondary' : undefined} type="button"
                    disabled={!canPrepare || currentTournament === undefined || Boolean(progressError)} onClick={() => void prepareTournament(true)}>
                    새 토너먼트 시작
                  </button>
                </>
              )}
              {mode === 'practice' && (
                <button type="button" disabled={!canPrepare} onClick={() => void send({ type: 'prepare', party: party ?? null, format, match: null })}>
                  {pending === 'prepare' ? '편성 검사 중…' : '선출 준비'}
                </button>
              )}
              {chooseParty && <button className="secondary" type="button" disabled={loadingParties || pending !== null} onClick={() => void reloadParties()}>
                파티 목록 새로고침
              </button>}
              <a className="action-link" href="/parties">파티 편성</a>
            </div>
            {chooseParty && !loadingParties && partyId && !party && <p>저장한 파티를 찾을 수 없습니다. 다른 파티를 선택해 주세요.</p>}
            {chooseParty && partyError && <p role="alert" className="feedback">{partyError}</p>}
            {mode === 'tournament' && currentTournament && <TournamentBracket progress={currentTournament} expanded />}
          </div>
        )}
        {!modeResult && error?.area === 'battle' && <p role="alert" className="feedback">{error.message}</p>}
        {!evolution && (pending === 'start' || pending === 'submit') && <p role="status">연습 상대가 행동을 고르고 있습니다.</p>}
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
