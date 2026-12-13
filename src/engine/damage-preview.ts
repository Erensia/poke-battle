import { toID, type Battle, type Move, type Pokemon } from '@pkmn/sim';
import { calculate, Field, Generations, Move as CalcMove, Pokemon as CalcPokemon, type State } from '@smogon/calc';
import { dataVersion, pointsTotal, statPointCap, stats, totalStatPointCap, type Option, type StatPoints } from '../builds.ts';
import { getCatalog } from './catalog.ts';
import { displayName } from './names.ts';
import { publicLines, readPublicSlots, type PublicEntry, type PublicHp, type PublicSlots } from './public-slots.ts';
import { resolvePreviewWeather, type PreviewWeather, type WeatherFactor } from './preview-weather.ts';

type Pair = { battleId: string; revision: number; ally: number; opponent: number };
export type AnalysisOptionsRequest = Pair & { type: 'analysis-options' };
export type AnalysisRequest = Pair & {
  type: 'damage-analysis';
  outgoingMove: number | null;
  incomingMove: string;
  ability: string;
  item: string;
  nature: string;
  points: StatPoints;
  mega: boolean;
};

export type AnalysisOptions = {
  opponent: string;
  moves: (Option & { revealed: boolean })[];
  abilities: Option[];
  items: Option[];
  natures: Option[];
  knownAbility: Option | null;
  knownItem: Option | null;
};

type Range = [number, number];
export type DamageResult =
  | { state: 'unavailable'; message: string; reason?: 'weather-unresolved' }
  | { state: 'no-damage'; message: string }
  | { state: 'assumed'; damage: Range; percent: Range; knockout: Range; remaining: Range; hp: Range; maxHp: number; accuracy: number | true; targets: number };
export type AnalysisResult = { battleId: string; revision: number; version: string; weather: PreviewWeather; outgoing: DamageResult; incoming: DamageResult };

const generation = Generations.get(0);
type CalcGeneration = typeof generation;
type CalcItem = NonNullable<ReturnType<CalcGeneration['items']['get']>>;

// Water Compaction raises Defense after a Water hit. Existing stages already include previous triggers.
const postHitAbilities = new Set(['watercompaction']);

const weather: Record<string, State.Field['weather']> = {
  sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', hail: 'Hail',
  desolateland: 'Harsh Sunshine', primordialsea: 'Heavy Rain', deltastream: 'Strong Winds',
};
const terrain: Record<string, State.Field['terrain']> = {
  electricterrain: 'Electric', grassyterrain: 'Grassy', psychicterrain: 'Psychic', mistyterrain: 'Misty',
};

const supportedVolatiles = new Set([
  'confusion', 'taunt', 'encore', 'disable', 'torment', 'leechseed', 'ingrain', 'attract', 'yawn',
  'partiallytrapped', 'trapped', 'mustrecharge', 'choicelock', 'aquaring', 'healblock', 'protwiped',
  'charge', 'helpinghand', 'powertrick', 'stall', 'flinch',
]);
const protectedItems = new Set(['focussash', 'focusband']);

const unavailable = (message: string): DamageResult => ({ state: 'unavailable', message });
const publicFormRequired = '상대의 공개 폼을 확인할 수 없어 분석을 보류했어요.';
const publicStateRequired = '현재 공개 정보로 이 방향의 데미지 계산에 필요한 조건을 확인할 수 없어요.';

function optionsFor(battle: Battle, opponent: PublicEntry, species: Pokemon['species']): AnalysisOptions {
  const { forms, natures } = getCatalog();
  const originalForms = typeof species.battleOnly === 'string' ? [species.battleOnly] : species.battleOnly ?? [];
  const form = [species.id, ...originalForms.map(toID), toID(species.baseSpecies)]
    .map(id => forms.find(candidate => candidate.id === id)).find(candidate => candidate !== undefined);
  const byId = new Map((form?.moves ?? []).map(move => [move.id, { ...move, revealed: false }]));
  for (const name of opponent.moves) {
    const move = battle.dex.moves.get(name);
    if (move.exists) byId.set(move.id, { id: move.id, name: displayName(move.name), revealed: true });
  }
  const abilities = form?.id === species.id ? form.abilities :
    Object.values(species.abilities).map(name => ({ id: toID(name), name: displayName(name) }));
  return {
    opponent: displayName(species.name),
    moves: [...byId.values()].sort((left, right) => Number(right.revealed) - Number(left.revealed)),
    abilities,
    items: form?.items ?? [],
    natures,
    knownAbility: opponent.abilityId ? { id: opponent.abilityId, name: displayName(battle.dex.abilities.get(opponent.abilityId).name) } : null,
    knownItem: opponent.item === null ? null : { id: opponent.item, name: opponent.item ? displayName(battle.dex.items.get(opponent.item).name) : '없음' },
  };
}

function activePair(battle: Battle, pair: Pair, publicState: PublicSlots) {
  if (!Number.isInteger(pair.ally) || !Number.isInteger(pair.opponent)) throw new Error('필드에 있는 포켓몬을 선택해 주세요.');
  const ally = battle.p1.active[pair.ally];
  const opponent = publicState.slots.p2[pair.opponent];
  if (!ally || ally.fainted || opponent?.occupancy !== 'active') throw new Error('필드에 있는 포켓몬을 선택해 주세요.');
  const species = battle.dex.species.get(opponent.publicFormId ?? '');
  if (!species.exists) throw new Error(publicFormRequired);
  return { ally, opponent, species };
}

export function analysisOptions(battle: Battle, query: AnalysisOptionsRequest) {
  const { opponent, species } = activePair(battle, query, readPublicSlots(battle.dex, publicLines(battle), battle.activePerHalf));
  return optionsFor(battle, opponent, species);
}

export function publicHpCandidates({ percent, color }: PublicHp, maxHp: number) {
  if (percent < 1 || percent > 100) return [];
  const minimum = percent === 1 ? 1 : Math.ceil(percent * maxHp / 100);
  const maximum = Math.min(maxHp, Math.ceil((percent + 1) * maxHp / 100) - 1);
  const candidates = Array.from({ length: Math.max(0, maximum - minimum + 1) }, (_, offset) => minimum + offset);
  if (percent === 20 && color) return candidates.filter(hp => (hp * 5 > maxHp ? 'y' : 'r') === color);
  if (percent === 50 && color) return candidates.filter(hp => (hp * 2 > maxHp ? 'g' : 'y') === color);
  return candidates;
}

export function summarizeDamage(samples: { hp: number; rolls: number[] }[], maxHp: number) {
  const rolls = samples.flatMap(sample => sample.rolls);
  const damage: Range = [Math.min(...rolls), Math.max(...rolls)];
  const probabilities = samples.map(({ hp, rolls }) => rolls.filter(value => value >= hp).length * 100 / rolls.length);
  const hp: Range = [Math.min(...samples.map(sample => sample.hp)), Math.max(...samples.map(sample => sample.hp))];
  const remaining: Range = [
    Math.min(...samples.map(sample => Math.max(0, sample.hp - Math.max(...sample.rolls)))),
    Math.max(...samples.map(sample => Math.max(0, sample.hp - Math.min(...sample.rolls)))),
  ];
  return {
    damage, hp, remaining, maxHp,
    percent: [damage[0] * 100 / maxHp, damage[1] * 100 / maxHp] as Range,
    knockout: [Math.min(...probabilities), Math.max(...probabilities)] as Range,
  };
}

function sideOf(hasSideEffect: (id: string) => boolean, hasVolatile: (id: string) => boolean): State.Side {
  return {
    isReflect: hasSideEffect('reflect'), isLightScreen: hasSideEffect('lightscreen'), isAuroraVeil: hasSideEffect('auroraveil'),
    isTailwind: hasSideEffect('tailwind'), isCharge: hasVolatile('charge'),
    isHelpingHand: hasVolatile('helpinghand'), isPowerTrick: hasVolatile('powertrick'),
  };
}

function hasUnsupportedState(pokemon: Pokemon) {
  return Object.keys(pokemon.volatiles).some(id => !supportedVolatiles.has(id)) ||
    pokemon.getTypes().join(',') !== pokemon.species.types.join(',');
}

function targetCount(attacker: CalcFighter, move: Move, publicState: PublicSlots, battle: Battle) {
  const own = battle.p1.active.filter(mon => mon && !mon.fainted && !mon.volatiles.commanding).length;
  const foes = publicState.slots.p2.filter(entry => entry?.occupancy === 'active' && !entry.effects.has('commanding')).length;
  if (move.target === 'allAdjacent') return own + foes - 1;
  if (move.target === 'allAdjacentFoes') return attacker.side === 'p1' ? foes : own;
  return 1;
}

function canHit(battle: Battle, move: Move) {
  if (!battle.actions.targetTypeChoices(move.target)) return true;
  // Every foe is adjacent in the supported singles and doubles formats.
  return move.target !== 'adjacentAlly' && move.target !== 'adjacentAllyOrSelf';
}

type CalcOptions = NonNullable<ConstructorParameters<typeof CalcPokemon>[2]>;
type CalcSpecies = NonNullable<CalcOptions['overrides']>;

function withEngineMegaStones(battle: Battle): CalcGeneration {
  return {
    ...generation,
    items: {
      get(id) {
        const item = battle.dex.items.get(id);
        if (!item.megaStone || item.isNonstandard) return generation.items.get(id);
        return { id, kind: 'Item', name: item.name as CalcItem['name'], megaStone: item.megaStone as CalcItem['megaStone'] };
      },
      [Symbol.iterator]() { return generation.items[Symbol.iterator](); },
    },
  };
}

function calcOptions(species: Pokemon['species'], state: Pick<CalcOptions, 'status' | 'boosts' | 'level'>,
  build: Pick<CalcOptions, 'ability' | 'item' | 'evs' | 'nature'>): CalcOptions {
  return {
    ...build,
    level: state.level,
    status: state.status,
    boosts: { ...state.boosts },
    overrides: {
      name: species.name as CalcSpecies['name'],
      baseStats: { ...species.baseStats },
      types: [...species.types] as NonNullable<CalcSpecies['types']>,
      weightkg: species.weightkg,
      nfe: species.nfe,
    },
  };
}

type CalcFighter = {
  name: string; options: CalcOptions; hp: number[]; maxHp: number; side: 'p1' | 'p2'; fieldSide: State.Side;
  unsupported: boolean; missingState: boolean;
};
export type DamageSample = { attackerHp: number; hp: number; rolls: number[] };
type DirectionEvaluation = { result: DamageResult; samples?: DamageSample[]; alternate?: DamageSample[] };

export function sameDamageSamples(first: DamageSample[], second: DamageSample[]) {
  const key = ({ attackerHp, hp }: DamageSample) => `${attackerHp}:${hp}`;
  if (!first.length || first.length !== second.length) return false;
  const byHp = new Map(second.map(sample => [key(sample), sample.rolls]));
  if (byHp.size !== second.length || new Set(first.map(key)).size !== first.length) return false;
  return first.every(sample => {
    const other = byHp.get(key(sample));
    if (!other || !sample.rolls.length || sample.rolls.length !== other.length) return false;
    const sorted = [...sample.rolls].sort((a, b) => a - b);
    return [...other].sort((a, b) => a - b).every((roll, index) => Number.isInteger(roll) && roll === sorted[index]);
  });
}

function previewDirection(battle: Battle, publicState: PublicSlots, move: Move, atk: CalcFighter, def: CalcFighter, common: PreviewWeather): DirectionEvaluation {
  const fail = (message: string): DirectionEvaluation => ({ result: unavailable(message) });
  if (move.category === 'Status' && move.id !== 'painsplit') return { result: { state: 'no-damage', message: '직접 피해를 주지 않는 변화 기술입니다.' } };
  if (!canHit(battle, move)) return fail('선택한 포켓몬은 이 기술의 대상이 될 수 없습니다.');
  if (move.multihit || move.basePowerCallback || move.damageCallback || move.ohko || move.id === 'painsplit' || move.willCrit) {
    return fail('연속 공격, 가변 위력, 일격기 또는 확정 급소 등 이 기술의 효과는 아직 분석을 지원하지 않습니다.');
  }
  if (atk.unsupported || def.unsupported) return fail('현재 포켓몬에게 적용된 효과 중 아직 분석할 수 없는 조건이 있습니다.');
  if (atk.missingState || def.missingState) return fail(publicStateRequired);
  if (protectedItems.has(toID(def.options.item)) || toID(def.options.ability) === 'sturdy') {
    return fail('기절을 막는 지닌물건이나 특성이 포함된 경우는 아직 분석을 지원하지 않습니다.');
  }
  if (!atk.hp.length || !def.hp.length) return fail('공개 HP 비율에 맞는 정수 HP가 없습니다. 상대 능력치 가정을 조정해 주세요.');
  if (!generation.moves.get(move.id)) return fail('현재 계산기가 이 기술을 지원하지 않습니다.');
  const calcGeneration = withEngineMegaStones(battle);
  for (const { options } of [atk, def]) {
    if (options.item && !calcGeneration.items.get(toID(options.item))) {
      return fail('현재 계산기가 이 지닌물건을 지원하지 않습니다.');
    }
    const ability = toID(options.ability);
    if (ability && !generation.abilities.get(ability) && !postHitAbilities.has(ability)) {
      return fail('현재 계산기가 이 특성을 지원하지 않습니다.');
    }
  }

  const targets = targetCount(atk, move, publicState, battle);
  const fieldOptions = {
    gameType: battle.gameType === 'doubles' ? 'Doubles' as const : 'Singles' as const,
    terrain: terrain[battle.field.terrain],
    isGravity: Boolean(battle.field.pseudoWeather.gravity), isMagicRoom: Boolean(battle.field.pseudoWeather.magicroom),
    isWonderRoom: Boolean(battle.field.pseudoWeather.wonderroom),
  };
  const moveOptions = {
    isCrit: false,
    overrides: {
      basePower: move.basePower,
      type: move.type as NonNullable<NonNullable<ConstructorParameters<typeof CalcMove>[2]>['overrides']>['type'],
      target: targets <= 1 ? 'normal' as const : move.target as 'allAdjacent' | 'allAdjacentFoes',
    },
  };
  function fighter({ name, options }: CalcFighter, hp: number) {
    const { overrides } = options;
    const ability = common.status !== 'legacy' && toID(options.ability) === 'cloudnine' ? 'No Ability' : options.ability;
    return new CalcPokemon(calcGeneration, name, {
      ...options, ability, curHP: hp, boosts: { ...options.boosts }, evs: { ...options.evs },
      overrides: overrides && { ...overrides, baseStats: { ...overrides.baseStats } as CalcSpecies['baseStats'], types: overrides.types && [...overrides.types] },
    });
  }
  function samplesFor(candidate: State.Field['weather']) {
    const samples: DamageSample[] = [];
    for (const attackerHp of atk.hp) {
      for (const hp of def.hp) {
        const field = new Field({ ...fieldOptions, weather: candidate, attackerSide: { ...atk.fieldSide }, defenderSide: { ...def.fieldSide } });
        const hit = new CalcMove(calcGeneration, move.name, { ...moveOptions, overrides: { ...moveOptions.overrides } });
        try {
          const result = calculate(calcGeneration, fighter(atk, attackerHp), fighter(def, hp), hit, field);
          const rolls = typeof result.damage === 'number' ? [result.damage] : result.damage;
          if ((rolls.length !== 1 && rolls.length !== 16) || !rolls.every(roll => typeof roll === 'number' && Number.isInteger(roll))) return;
          samples.push({ attackerHp, hp, rolls: rolls as number[] });
        } catch {
          return;
        }
      }
    }
    return samples;
  }
  const candidate = common.status === 'legacy' ? weather[battle.field.weather] :
    common.status === 'suppressed' || !common.candidate ? undefined : weather[common.candidate];
  const samples = samplesFor(candidate);
  const alternate = common.status === 'indeterminate' ? samplesFor(undefined) : undefined;
  if (common.status === 'indeterminate' && (!samples || !alternate || !sameDamageSamples(samples, alternate))) {
    return { samples, alternate, result: { state: 'unavailable', reason: 'weather-unresolved',
      message: '날씨 적용 여부를 확인할 수 없어 이 방향의 데미지 계산을 보류했어요.' } };
  }
  if (!samples) return fail('현재 효과의 피해 분포를 검증할 수 없습니다.');
  return { samples, alternate, result: { state: 'assumed', ...summarizeDamage(samples, def.maxHp), accuracy: move.accuracy, targets } };
}

function allyWeatherFactor(ally: Pokemon, assumedAbility?: string): WeatherFactor {
  const ending = !assumedAbility && ally.abilityState.ending;
  return !ally.fainted && !ally.volatiles.gastroacid && !ending && (assumedAbility ?? ally.ability) === 'cloudnine' ? 'active' : 'inactive';
}

export function evaluateDamage(battle: Battle, query: AnalysisRequest) {
  const publicState = readPublicSlots(battle.dex, publicLines(battle), battle.activePerHalf);
  const { ally, opponent, species } = activePair(battle, query, publicState);
  const options = optionsFor(battle, opponent, species);
  const ability = options.knownAbility?.id ?? query.ability;
  const item = options.knownItem?.id ?? query.item;
  if (!ability || (!options.knownAbility && !options.abilities.some(candidate => candidate.id === ability))) {
    throw new Error('상대 특성을 선택해 주세요.');
  }
  if ((item && !options.knownItem && !options.items.some(candidate => candidate.id === item)) ||
      !options.natures.some(candidate => candidate.id === query.nature)) throw new Error('상대의 성격과 지닌물건 가정을 확인해 주세요.');
  if (stats.some(stat => !Number.isInteger(query.points[stat]) || query.points[stat] < 0 || query.points[stat] > statPointCap) ||
      pointsTotal(query.points) > totalStatPointCap) throw new Error('상대 능력치 포인트는 항목당 0~32, 합계 66 이하로 입력해 주세요.');

  const temporaryMega = query.mega && ally.canMegaEvo && !battle.p1.pokemon.some(pokemon => pokemon.species.isMega)
    ? battle.dex.species.get(ally.canMegaEvo) : null;
  if (query.mega && !temporaryMega) throw new Error('이 포켓몬은 지금 메가진화 후 분석을 할 수 없습니다.');
  const allySpecies = temporaryMega ?? ally.species;
  const allyAbility = temporaryMega ? temporaryMega.abilities[0] : ally.getAbility().name;
  const validMegaWeather = temporaryMega && !ally.volatiles.gastroacid;
  const megaWeather = validMegaWeather && allyAbility === 'Drought' ? 'sunnyday' : validMegaWeather && allyAbility === 'Drizzle' ? 'raindance' : undefined;
  const allyFactors = battle.p1.active.map(mon => mon ? allyWeatherFactor(mon, mon === ally && temporaryMega ? toID(allyAbility) : undefined) : 'inactive');
  const common = resolvePreviewWeather(battle.field.weather, megaWeather, allyFactors, publicState.slots.p2, query.opponent, ability);

  const publicOptions = calcOptions(species, { level: opponent.level, status: (opponent.status ?? '') as CalcOptions['status'], boosts: opponent.boosts }, {
    ability: battle.dex.abilities.get(ability).name,
    item: item ? battle.dex.items.get(item).name : undefined,
    nature: battle.dex.natures.get(query.nature).name,
    evs: { ...query.points },
  });
  const opponentMaxHp = new CalcPokemon(generation, species.name, publicOptions).maxHP();
  const them: CalcFighter = {
    name: species.name, options: publicOptions, maxHp: opponentMaxHp, side: 'p2',
    hp: opponent.hp ? publicHpCandidates(opponent.hp, opponentMaxHp) : [],
    fieldSide: sideOf(id => publicState.sideEffects.p2.has(id), id => opponent.effects.has(id) || opponent.turnEffects.has(id)),
    unsupported: [...opponent.effects].some(id => !supportedVolatiles.has(id)),
    missingState: opponent.transformed || !opponent.hp || opponent.status === null,
  };
  const us: CalcFighter = {
    name: allySpecies.name,
    options: calcOptions(allySpecies, { level: ally.level, status: ally.status as CalcOptions['status'], boosts: ally.boosts },
      { ability: allyAbility, item: ally.getItem().name, nature: ally.set.nature, evs: { ...ally.set.evs } }),
    maxHp: ally.maxhp, hp: [ally.hp], side: 'p1',
    fieldSide: sideOf(id => Boolean(ally.side.sideConditions[id]), id => Boolean(ally.volatiles[id])),
    unsupported: hasUnsupportedState(ally), missingState: ally.transformed,
  };
  const playerRequest = battle.p1.activeRequest;
  const currentMove = query.outgoingMove === null || !playerRequest || !('active' in playerRequest)
    ? undefined : playerRequest.active[query.ally]?.moves[query.outgoingMove - 1];
  const outgoing: DirectionEvaluation = currentMove && !currentMove.disabled
    ? previewDirection(battle, publicState, battle.dex.moves.get(currentMove.id), us, them, common)
    : { result: unavailable('아군이 사용할 기술을 먼저 선택해 주세요.') };
  const incoming: DirectionEvaluation = options.moves.some(move => move.id === query.incomingMove)
    ? previewDirection(battle, publicState, battle.dex.moves.get(query.incomingMove), them, us, common)
    : { result: unavailable('상대가 사용할 기술을 선택해 주세요.') };
  const result: AnalysisResult = { battleId: query.battleId, revision: query.revision, version: dataVersion, weather: common, outgoing: outgoing.result, incoming: incoming.result };
  return { result, outgoing, incoming };
}

export function previewDamage(battle: Battle, query: AnalysisRequest): AnalysisResult {
  return evaluateDamage(battle, query).result;
}
