import { dataVersion, type Party } from './builds.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';

export type MatchOutcome = 'win' | 'loss' | 'draw' | 'forfeit';

export const matchOutcomeLabels = { win: '승리', loss: '패배', draw: '무승부', forfeit: '기권' };

export type StreakRound = { runSeed: number; round: number };

export type StreakProgress = StreakRound & {
  id: string;
  format: BattleFormat;
  revision: number;
  runId: string;
  partySnapshot: Party | null;
  dataVersion: string;
  engineVersion: string;
  active: boolean;
  streak: number;
  bestStreak: number;
  lastOutcome: MatchOutcome | null;
};

export type StreakMatch = {
  id: string;
  runId: string;
  round: number;
  outcome: MatchOutcome;
  streak: number;
  bestStreak: number;
};

const engineVersion = 'pkmn-0.11.2-streak-1';

export function streakId(format: BattleFormat) {
  return `${battleFormats[format].id}:streak:${format}`;
}

export function canResumeStreak(progress: StreakProgress) {
  return progress.active && progress.dataVersion === dataVersion && progress.engineVersion === engineVersion;
}

export function newStreak(format: BattleFormat, party: Party | null, previous?: StreakProgress): StreakProgress {
  return {
    id: streakId(format), format, revision: (previous?.revision ?? 0) + 1,
    runId: crypto.randomUUID(), runSeed: crypto.getRandomValues(new Uint32Array(1))[0], round: 1,
    partySnapshot: structuredClone(party), dataVersion, engineVersion,
    active: true, streak: 0, bestStreak: previous?.bestStreak ?? 0, lastOutcome: null,
  };
}
