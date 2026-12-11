import { extractChannelMessages, toID, type Battle, type Move, type Pokemon } from '@pkmn/sim';
import { calculate, Field, Generations, Move as CalcMove, Pokemon as CalcPokemon, type State } from '@smogon/calc';
import { dataVersion, pointsTotal, statPointCap, stats, totalStatPointCap, type Option, type StatPoints } from '../builds.ts';
import { getCatalog } from './catalog.ts';
import { displayName } from './names.ts';

type Pair = { revision: number; ally: number; opponent: number };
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
  | { state: 'unavailable' | 'no-damage'; message: string }
  | { state: 'assumed'; damage: Range; percent: Range; knockout: Range; remaining: Range; hp: Range; maxHp: number; accuracy: number | true; targets: number };
export type AnalysisResult = { revision: number; version: string; outgoing: DamageResult; incoming: DamageResult };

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

function visibleMoveAndEquipment(battle: Battle, nickname: string) {
  const names = new Set<string>();
  let ability = '';
  let item: string | null = null;
  // Only the public protocol channel may contribute opponent observations.
  const lines = extractChannelMessages(battle.log.join('\n'), [0])[0];
  for (const line of lines) {
    const [, event, actor, effect, ...details] = line.split('|');
    if (!actor || !/^p2[a-z]?: /.test(actor) || actor.slice(actor.indexOf(': ') + 2) !== nickname) continue;
    if (event === 'move' && !details.some(value => value.startsWith('[from]'))) names.add(effect);
    if (event === '-ability') ability = effect;
    if (event === '-endability') ability = '';
    if (event === '-item') item = effect;
    if (event === '-enditem') item = '';
    if (event === '-mega' && battle.dex.items.get(details[0] ?? '').megaStone) item = details[0];
  }
  return { names, ability, item };
}

function optionsFor(battle: Battle, opponent: Pokemon): AnalysisOptions {
  const { forms, natures } = getCatalog();
  const { species } = opponent;
  const originalForms = typeof species.battleOnly === 'string' ? [species.battleOnly] : species.battleOnly ?? [];
  const form = [species.id, ...originalForms.map(toID), toID(species.baseSpecies)]
    .map(id => forms.find(candidate => candidate.id === id)).find(candidate => candidate !== undefined);
  const published = visibleMoveAndEquipment(battle, opponent.name);
  const byId = new Map((form?.moves ?? []).map(move => [move.id, { ...move, revealed: false }]));
  for (const name of published.names) {
    const move = battle.dex.moves.get(name);
    if (move.exists) byId.set(move.id, { id: move.id, name: displayName(move.name), revealed: true });
  }
  const abilities = form?.id === species.id ? form.abilities :
    Object.values(species.abilities).map(name => ({ id: toID(name), name: displayName(name) }));
  return {
    opponent: displayName(opponent.species.name),
    moves: [...byId.values()].sort((left, right) => Number(right.revealed) - Number(left.revealed)),
    abilities,
    items: form?.items ?? [],
    natures,
    knownAbility: published.ability ? { id: toID(published.ability), name: displayName(published.ability) } : null,
    knownItem: published.item === null ? null : { id: toID(published.item), name: published.item ? displayName(published.item) : '없음' },
  };
}

function activePair(battle: Battle, pair: Pair) {
  const ally = battle.p1.active[pair.ally];
  const opponent = battle.p2.active[pair.opponent];
  if (!ally || ally.fainted || !opponent || opponent.fainted) throw new Error('필드에 있는 포켓몬을 선택해 주세요.');
  return { ally, opponent };
}

export function analysisOptions(battle: Battle, query: AnalysisOptionsRequest) {
  return optionsFor(battle, activePair(battle, query).opponent);
}

export function publicHpCandidates(percent: number, maxHp: number) {
  const minimum = Math.max(1, Math.floor((percent - 1) * maxHp / 100) + 1);
  const maximum = Math.min(maxHp, Math.floor(percent * maxHp / 100));
  return Array.from({ length: Math.max(0, maximum - minimum + 1) }, (_, offset) => minimum + offset);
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

function sideOf(pokemon: Pokemon): State.Side {
  const flags = pokemon.side.sideConditions;
  return {
    isReflect: Boolean(flags.reflect), isLightScreen: Boolean(flags.lightscreen), isAuroraVeil: Boolean(flags.auroraveil),
    isTailwind: Boolean(flags.tailwind), isCharge: Boolean(pokemon.volatiles.charge),
    isHelpingHand: Boolean(pokemon.volatiles.helpinghand), isPowerTrick: Boolean(pokemon.volatiles.powertrick),
  };
}

function hasUnsupportedState(pokemon: Pokemon) {
  return Object.keys(pokemon.volatiles).some(id => !supportedVolatiles.has(id)) ||
    pokemon.getTypes().join(',') !== pokemon.species.types.join(',');
}

function targetCount(attacker: Pokemon, move: Move) {
  const count = (side: Pokemon[]) => side.filter(mon => mon && mon !== attacker && !mon.fainted && !mon.volatiles.commanding).length;
  if (move.target === 'allAdjacent') return count(attacker.side.active) + count(attacker.side.foe.active);
  if (move.target === 'allAdjacentFoes') return count(attacker.side.foe.active);
  return 1;
}

function canHit(attacker: Pokemon, defender: Pokemon, move: Move) {
  if (move.category === 'Status' || ['allAdjacent', 'allAdjacentFoes'].includes(move.target)) return true;
  const battle = attacker.battle;
  return !battle.actions.targetTypeChoices(move.target) || battle.validTarget(defender, attacker, move.target);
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

function calcOptions(pokemon: Pokemon, species: Pokemon['species'], build: Pick<CalcOptions, 'ability' | 'item' | 'evs' | 'nature'>): CalcOptions {
  return {
    ...build,
    level: 50,
    status: pokemon.status as CalcOptions['status'],
    boosts: { ...pokemon.boosts },
    overrides: {
      name: species.name as CalcSpecies['name'],
      baseStats: { ...species.baseStats },
      types: [...species.types] as NonNullable<CalcSpecies['types']>,
      weightkg: species.weightkg,
      nfe: species.nfe,
    },
  };
}

type CalcFighter = { name: string; options: CalcOptions; hp: number[]; maxHp: number };

function previewDirection(battle: Battle, source: Pokemon, target: Pokemon, move: Move, atk: CalcFighter, def: CalcFighter, megaWeather?: State.Field['weather']): DamageResult {
  if (move.category === 'Status' && move.id !== 'painsplit') return { state: 'no-damage', message: '직접 피해를 주지 않는 변화 기술입니다.' };
  if (!canHit(source, target, move)) return unavailable('선택한 포켓몬은 이 기술의 대상이 될 수 없습니다.');
  if (move.multihit || move.basePowerCallback || move.damageCallback || move.ohko || move.id === 'painsplit' || move.willCrit) {
    return unavailable('연속 공격, 가변 위력, 일격기 또는 확정 급소 등 이 기술의 효과는 아직 분석을 지원하지 않습니다.');
  }
  if (hasUnsupportedState(source) || hasUnsupportedState(target)) return unavailable('현재 포켓몬에게 적용된 효과 중 아직 분석할 수 없는 조건이 있습니다.');
  if (protectedItems.has(toID(def.options.item)) || toID(def.options.ability) === 'sturdy') {
    return unavailable('기절을 막는 지닌물건이나 특성이 포함된 경우는 아직 분석을 지원하지 않습니다.');
  }
  if (!atk.hp.length || !def.hp.length) return unavailable('공개 HP 비율에 맞는 정수 HP가 없습니다. 상대 능력치 가정을 조정해 주세요.');
  if (!generation.moves.get(move.id)) return unavailable('현재 계산기가 이 기술을 지원하지 않습니다.');
  const calcGeneration = withEngineMegaStones(battle);
  for (const { options } of [atk, def]) {
    if (options.item && !calcGeneration.items.get(toID(options.item))) {
      return unavailable('현재 계산기가 이 지닌물건을 지원하지 않습니다.');
    }
    const ability = toID(options.ability);
    if (ability && !generation.abilities.get(ability) && !postHitAbilities.has(ability)) {
      return unavailable('현재 계산기가 이 특성을 지원하지 않습니다.');
    }
  }

  const targets = targetCount(source, move);
  const samples: { hp: number; rolls: number[] }[] = [];
  for (const attackerHp of atk.hp) {
    for (const defenderHp of def.hp) {
      const field = new Field({
        gameType: battle.gameType === 'doubles' ? 'Doubles' : 'Singles',
        weather: megaWeather ?? weather[battle.field.weather], terrain: terrain[battle.field.terrain],
        isGravity: Boolean(battle.field.pseudoWeather.gravity), isMagicRoom: Boolean(battle.field.pseudoWeather.magicroom),
        isWonderRoom: Boolean(battle.field.pseudoWeather.wonderroom),
        attackerSide: sideOf(source), defenderSide: sideOf(target),
      });
      const hit = new CalcMove(calcGeneration, move.name, {
        isCrit: false,
        overrides: {
          basePower: move.basePower,
          type: move.type as NonNullable<NonNullable<ConstructorParameters<typeof CalcMove>[2]>['overrides']>['type'],
          target: targets <= 1 ? 'normal' : move.target as 'allAdjacent' | 'allAdjacentFoes',
        },
      });
      const result = calculate(calcGeneration, new CalcPokemon(calcGeneration, atk.name, { ...atk.options, curHP: attackerHp }),
        new CalcPokemon(calcGeneration, def.name, { ...def.options, curHP: defenderHp }), hit, field);
      const rolls = typeof result.damage === 'number' ? [result.damage] : result.damage;
      if (!rolls.length || !rolls.every(roll => typeof roll === 'number' && Number.isFinite(roll))) {
        return unavailable('현재 효과의 피해 분포를 검증할 수 없습니다.');
      }
      samples.push({ hp: defenderHp, rolls: rolls as number[] });
    }
  }
  return { state: 'assumed', ...summarizeDamage(samples, def.maxHp), accuracy: move.accuracy, targets };
}

export function previewDamage(battle: Battle, query: AnalysisRequest): AnalysisResult {
  const { ally, opponent } = activePair(battle, query);
  const options = optionsFor(battle, opponent);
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
  const megaWeather = temporaryMega && allyAbility === 'Drought' ? 'Sun' : temporaryMega && allyAbility === 'Drizzle' ? 'Rain' : undefined;

  const publicOptions = calcOptions(opponent, opponent.species, {
    ability: battle.dex.abilities.get(ability).name,
    item: item ? battle.dex.items.get(item).name : undefined,
    nature: battle.dex.natures.get(query.nature).name,
    evs: { ...query.points },
  });
  const opponentMaxHp = new CalcPokemon(0, opponent.species.name, publicOptions).maxHP();
  const them = {
    name: opponent.species.name, options: publicOptions, maxHp: opponentMaxHp,
    hp: publicHpCandidates(Math.ceil(100 * opponent.hp / opponent.maxhp), opponentMaxHp),
  };
  const us = {
    name: allySpecies.name,
    options: calcOptions(ally, allySpecies, { ability: allyAbility, item: ally.getItem().name, nature: ally.set.nature, evs: { ...ally.set.evs } }),
    maxHp: ally.maxhp, hp: [ally.hp],
  };
  const playerRequest = battle.p1.activeRequest;
  const currentMove = query.outgoingMove === null || !playerRequest || !('active' in playerRequest)
    ? undefined : playerRequest.active[query.ally]?.moves[query.outgoingMove - 1];
  const outgoing = currentMove && !currentMove.disabled
    ? previewDirection(battle, ally, opponent, battle.dex.moves.get(currentMove.id), us, them, megaWeather)
    : unavailable('아군이 사용할 기술을 먼저 선택해 주세요.');
  const incoming = options.moves.some(move => move.id === query.incomingMove)
    ? previewDirection(battle, opponent, ally, battle.dex.moves.get(query.incomingMove), them, us, megaWeather)
    : unavailable('상대가 사용할 기술을 선택해 주세요.');
  return { revision: query.revision, version: dataVersion, outgoing, incoming };
}
