import type { LocalizedNames, Option, StatPoints } from './builds.ts';

type DexEntry = { id: string; names: LocalizedNames };

export type DexForm = DexEntry & {
  number: number;
  types: string[];
  baseStats: StatPoints;
  abilities: Option[];
  megas: { form: string; item: string }[];
  moveIds: string[];
};

export type DexMove = DexEntry & {
  type: string;
  category: string;
  power: number | '변화 기술' | '가변' | '고정 데미지' | '일격기';
  accuracy: number | true;
  pp: number;
  target: string;
  description: string;
};

export type DexCatalog = { version: string; forms: DexForm[]; moves: DexMove[] };

export function indexDex(catalog: DexCatalog) {
  const formById = new Map(catalog.forms.map(form => [form.id, form]));
  const moveById = new Map(catalog.moves.map(move => [move.id, move]));
  const formsByMoveId = new Map<string, DexForm[]>();
  const movesByFormId = new Map<string, DexMove[]>();

  for (const form of catalog.forms) {
    const moves: DexMove[] = [];
    for (const moveId of form.moveIds) {
      const move = moveById.get(moveId);
      if (!move) throw new Error(`습득 기술 정보를 찾을 수 없습니다. (${moveId})`);
      moves.push(move);
      const forms = formsByMoveId.get(moveId) ?? [];
      forms.push(form);
      formsByMoveId.set(moveId, forms);
    }
    movesByFormId.set(form.id, moves);
  }

  return { formById, moveById, formsByMoveId, movesByFormId };
}

function normalize(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchRank(entry: DexEntry, query: string) {
  if (!query) return 0;
  const names = [entry.id, entry.names.ko, entry.names.ja, entry.names.en].map(normalize);
  if (names.includes(query) || entry.id === query.replace(/[^a-z0-9]/g, '')) return 0;
  if (names.some(name => name.startsWith(query))) return 1;
  if (names.some(name => name.includes(query))) return 2;
  return -1;
}

function orderedMatches<T extends DexEntry>(entries: T[], query: string, order: (left: T, right: T) => number) {
  return entries.map(entry => ({ entry, rank: matchRank(entry, query) }))
    .filter(({ rank }) => rank >= 0)
    .sort((left, right) => left.rank - right.rank || order(left.entry, right.entry))
    .map(({ entry }) => entry);
}

export function searchForms<T extends DexEntry & { number: number }>(forms: T[], input: string) {
  const query = normalize(input);
  if (/^#?\d+$/.test(query)) {
    return forms.filter(form => form.number === Number(query.replace(/^#/, '')))
      .sort((left, right) => left.id.localeCompare(right.id));
  }
  return orderedMatches(forms, query, (left, right) => left.number - right.number || left.id.localeCompare(right.id));
}

export function searchMoves(moves: DexMove[], input: string) {
  return orderedMatches(moves, normalize(input), (left, right) =>
    left.names.ko.localeCompare(right.names.ko, 'ko') || left.id.localeCompare(right.id));
}
