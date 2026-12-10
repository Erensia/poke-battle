import { dataVersion, type Party } from './builds.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';
import type { MatchOutcome, StreakRound } from './streak.ts';

export const initialRating = 1000;
const engineVersion = 'pkmn-0.11.2-rank-1';

export const rankOpponents = {
  offense: { name: '속공 팀', rating: 850 },
  defense: { name: '수비 팀', rating: 1000 },
  pivot: { name: '교체 팀', rating: 1150 },
} as const;
type OpponentId = keyof typeof rankOpponents;
const opponentIds = Object.keys(rankOpponents) as OpponentId[];

export type RankRound = StreakRound & { opponentId: OpponentId };
export type RankProgress = RankRound & {
  id: string;
  format: BattleFormat;
  revision: number;
  runId: string;
  partySnapshot: Party | null;
  dataVersion: string;
  engineVersion: string;
  active: boolean;
  rating: number;
  cpuRating: number;
};

export type RankMatch = {
  id: string;
  runId: string;
  round: number;
  outcome: MatchOutcome;
  oldRating: number;
  cpuRating: number;
  newRating: number;
};

export function rankId(format: BattleFormat) {
  return `${battleFormats[format].id}:rank:${format}`;
}

export function canResumeRank(progress: RankProgress) {
  return progress.active && progress.dataVersion === dataVersion && progress.engineVersion === engineVersion;
}

export function rankOpponentId(rating: number, seed: number) {
  const distance = (id: OpponentId) => Math.abs(rankOpponents[id].rating - rating);
  const closest = Math.min(...opponentIds.map(distance));
  const candidates = opponentIds.filter(id => distance(id) === closest);
  return candidates[seed % candidates.length];
}

export function newRank(format: BattleFormat, party: Party | null, previous?: RankProgress): RankProgress {
  const rating = previous?.rating ?? initialRating;
  const runSeed = crypto.getRandomValues(new Uint32Array(1))[0];
  const opponentId = rankOpponentId(rating, runSeed);
  return {
    id: rankId(format), format, revision: (previous?.revision ?? 0) + 1,
    runId: crypto.randomUUID(), runSeed, round: 1, partySnapshot: structuredClone(party),
    dataVersion, engineVersion, active: true, rating, opponentId, cpuRating: rankOpponents[opponentId].rating,
  };
}

export function updateRating(oldRating: number, cpuRating: number, outcome: MatchOutcome) {
  const score = { win: 1, draw: 0.5, loss: 0, forfeit: 0 }[outcome];
  return Math.max(0, Math.round(oldRating + 32 * (score - expectedScore(oldRating, cpuRating))));
}

export function expectedScore(rating: number, opponentRating: number) {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400));
}
