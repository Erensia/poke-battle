import { dataVersion, type Party } from './builds.ts';
import { battleFormats, type BattleFormat } from './engine/formats.ts';
import { expectedScore, rankOpponents } from './rank.ts';
import type { MatchOutcome } from './streak.ts';

export const tournamentOpponents = {
  ...rankOpponents,
  coverage: { name: '견제 팀', rating: 875 },
  priority: { name: '선제공격 팀', rating: 925 },
  pressure: { name: '화력 팀', rating: 1050 },
  balance: { name: '균형 팀', rating: 1100 },
} as const;

export type TournamentOpponentId = keyof typeof tournamentOpponents;
type EntrantId = 'player' | TournamentOpponentId;
type Entrant = { id: EntrantId; name: string; strength: number | null };
export const tournamentRounds = ['8강', '준결승', '결승'] as const;
const fixturesByRound = [[0, 1, 2, 3], [4, 5], [6]] as const;
const engineVersion = 'pkmn-0.11.2-tournament-1';

export type TournamentProgress = {
  id: string;
  format: BattleFormat;
  revision: number;
  runId: string;
  runSeed: number;
  round: number;
  attempt: number;
  partySnapshot: Party | null;
  dataVersion: string;
  engineVersion: string;
  active: boolean;
  entrants: Entrant[];
  winners: (EntrantId | null)[];
  lastOutcome: MatchOutcome | null;
};

export type TournamentMatch = {
  id: string;
  runId: string;
  round: number;
  attempt: number;
  outcome: MatchOutcome;
};

export function tournamentId(format: BattleFormat) {
  return `${battleFormats[format].id}:tournament:${format}`;
}

export function canResumeTournament(progress: TournamentProgress) {
  return progress.active && progress.dataVersion === dataVersion && progress.engineVersion === engineVersion;
}

// The bracket makes its own draws, independently of the battle and AI decision seeds.
function bracketRandom(seed: number, draw: number) {
  let mixed = (seed + Math.imul(draw, 0x9e3779b9)) | 0;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x21f0aaad);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32;
}

export function tournamentBracket(progress: TournamentProgress) {
  return fixturesByRound.map(fixtures => fixtures.map(index => getFixture(progress, index)));
}

function getFixture({ entrants, winners }: TournamentProgress, index: number) {
  const previous = (index - 4) * 2;
  const left = index < 4 ? entrants[index * 2] : entrants.find(entry => entry.id === winners[previous]);
  const right = index < 4 ? entrants[index * 2 + 1] : entrants.find(entry => entry.id === winners[previous + 1]);
  return { index, left, right, winner: winners[index] };
}

function resolveCpuMatches(progress: TournamentProgress, throughRound: number) {
  for (const fixtures of fixturesByRound.slice(0, throughRound)) {
    for (const index of fixtures) {
      const { left, right, winner } = getFixture(progress, index);
      if (winner || !left || !right || left.strength === null || right.strength === null) continue;
      const chance = expectedScore(left.strength, right.strength);
      progress.winners[index] = bracketRandom(progress.runSeed, 8 + index) < chance ? left.id : right.id;
    }
  }
}

export function newTournament(
  format: BattleFormat, party: Party | null, previous?: TournamentProgress,
  runSeed = crypto.getRandomValues(new Uint32Array(1))[0],
): TournamentProgress {
  const entrants: Entrant[] = [{ id: 'player', name: '나', strength: null }];
  for (const id of Object.keys(tournamentOpponents) as TournamentOpponentId[]) {
    const { name, rating } = tournamentOpponents[id];
    entrants.push({ id, name, strength: rating });
  }
  for (let index = entrants.length - 1; index > 0; index -= 1) {
    const other = Math.floor(bracketRandom(runSeed, index) * (index + 1));
    [entrants[index], entrants[other]] = [entrants[other], entrants[index]];
  }
  const progress: TournamentProgress = {
    id: tournamentId(format), format, revision: (previous?.revision ?? 0) + 1,
    runId: crypto.randomUUID(), runSeed, round: 1, attempt: 1, partySnapshot: structuredClone(party),
    dataVersion, engineVersion, active: true, entrants, winners: Array(7).fill(null), lastOutcome: null,
  };
  resolveCpuMatches(progress, 1);
  return progress;
}

function playerMatch(progress: TournamentProgress) {
  const fixture = fixturesByRound[progress.round - 1]
    .map(index => getFixture(progress, index))
    .find(({ left, right }) => left?.id === 'player' || right?.id === 'player');
  const opponent = fixture?.left?.id === 'player' ? fixture.right : fixture?.left;
  if (!fixture || !opponent || opponent.id === 'player') throw new Error('토너먼트 상대를 확인할 수 없습니다.');
  return { index: fixture.index, opponentId: opponent.id };
}

export function tournamentBattle(progress: TournamentProgress) {
  const { opponentId } = playerMatch(progress);
  return { opponentId, round: progress.round,
    runSeed: (progress.runSeed ^ Math.imul(progress.attempt - 1, 0x9e3779b9)) >>> 0 };
}

export function advanceTournament(progress: TournamentProgress, outcome: MatchOutcome): TournamentProgress {
  const updated = { ...progress, revision: progress.revision + 1, lastOutcome: outcome, winners: [...progress.winners] };
  if (outcome === 'draw') {
    updated.attempt += 1;
    return updated;
  }

  const { index, opponentId } = playerMatch(progress);
  const won = outcome === 'win';
  updated.winners[index] = won ? 'player' : opponentId;
  updated.active = won && progress.round < tournamentRounds.length;
  if (updated.active) {
    updated.round += 1;
    updated.attempt = 1;
  }
  resolveCpuMatches(updated, updated.active ? updated.round : tournamentRounds.length);
  return updated;
}
