export const championsSingles = 'gen9championsbssregmd';
export const championsDoubles = 'gen9championsvgc2026regmd';
export const championsFormats = [championsSingles, championsDoubles] as const;

export const battleFormats = {
  singles: { id: championsSingles, label: '싱글배틀', picks: 3, active: 1 },
  doubles: { id: championsDoubles, label: '더블배틀', picks: 4, active: 2 },
} as const;

export type BattleFormat = keyof typeof battleFormats;
