import { Battle, PRNG, toID, type Move, type Pokemon, type PokemonSet } from '@pkmn/sim';
import { calculate, Generations, Move as CalcMove, Pokemon as CalcPokemon } from '@smogon/calc';

type Seed = ReturnType<PRNG['getSeed']>;
type Choice = { text: string; bench?: number; mega?: boolean };
type Candidate = { text: string; switching: boolean };
type Score = { outcome: number; value: number };
type Side = Battle['p2'];
const scenarioCount = 5;
const shortlistThreshold = 32;
const shortlistSize = 12;
const generation = Generations.get(0);

export class AiDecisionError extends Error {
  constructor(cause?: unknown) {
    super('연습 상대의 행동을 계산할 수 없어 경기가 중단되었습니다. 다시 선출해 주세요.', { cause });
  }
}

function seedFrom(rng: PRNG): Seed {
  return `gen5,${Array.from({ length: 4 }, () => rng.random(0x10000).toString(16).padStart(4, '0')).join('')}`;
}

function scenarios(battle: Battle, seed: Seed) {
  const rng = new PRNG(seed);
  // A decision uses its own reproducible sample stream, without reading the battle RNG.
  const phaseOffset = battle.turn * 8 + battle.switchRequestsThisTurn * 2 + (battle.requestState === 'switch' ? 1 : 0);
  for (let step = 0; step < phaseOffset; step += 1) rng.random();
  return { seeds: Array.from({ length: scenarioCount }, () => seedFrom(rng)), tieBreaker: rng };
}

function chooseBest(candidates: Candidate[], getScore: (candidate: Candidate) => Score | null, rng: PRNG) {
  let best: Score | null = null;
  let tied: Candidate[] = [];
  for (const candidate of candidates) {
    const score = getScore(candidate);
    if (!score) continue;
    if (!best || score.outcome > best.outcome || (score.outcome === best.outcome && score.value > best.value + 1e-9)) {
      best = score;
      tied = [candidate];
    } else if (score.outcome === best.outcome && Math.abs(score.value - best.value) <= 1e-9) {
      tied.push(candidate);
    }
  }
  if (!tied.length) throw new AiDecisionError();
  return rng.sample(tied).text;
}

function compareScores(left: Score, right: Score) {
  return right.outcome - left.outcome || right.value - left.value;
}

function benchChoices(side: Side) {
  return side.pokemon.flatMap((pokemon, index) =>
    index >= side.active.length && !pokemon.fainted && !side.choice.switchIns.has(index)
      ? [{ text: `switch ${index + 1}`, bench: index }]
      : []);
}

function moveTargets(battle: Battle, source: Pokemon, targetType: string) {
  if (battle.activePerHalf === 1 || !battle.actions.targetTypeChoices(targetType)) return [0];
  const positions = [1, 2, -1, -2].filter(location => battle.validTargetLoc(location, source, targetType));
  const present = positions.filter(location => {
    const target = source.getAtLoc(location);
    return target && !target.fainted && !target.volatiles.commanding;
  });
  return present.length ? present : positions;
}

function combinations(slots: Choice[][], forced?: number, position = 0, current: Choice[] = [], output: Candidate[] = []) {
  if (position === slots.length) {
    const switches = current.flatMap(choice => choice.bench === undefined ? [] : [choice.bench]);
    if ((forced === undefined || switches.length === forced) && new Set(switches).size === switches.length &&
        current.filter(choice => choice.mega).length <= 1) {
      output.push({ text: current.map(choice => choice.text).join(', '), switching: switches.length > 0 });
    }
    return output;
  }
  for (const choice of slots[position]) combinations(slots, forced, position + 1, [...current, choice], output);
  return output;
}

function battleCandidates(battle: Battle) {
  const side = battle.p2;
  const request = side.activeRequest;
  const bench = benchChoices(side);
  const pass = { text: 'pass' };
  if (request?.forceSwitch) {
    const required = request.forceSwitch.filter(Boolean).length;
    const forced = side.choice.forcedSwitchesLeft;
    return combinations(request.forceSwitch.map(needed => !needed ? [pass] : forced < required ? [...bench, pass] : bench), forced);
  }
  if (!request || !('active' in request)) throw new AiDecisionError();

  const megaUsed = side.pokemon.some(pokemon => pokemon.species.isMega);
  const slots = side.active.map((pokemon, position): Choice[] => {
    const input = request.active[position];
    if (!pokemon || pokemon.fainted || pokemon.volatiles.commanding || !input) return [pass];
    const moves = input.moves.flatMap((move, index) => {
      if (move.disabled) return [];
      const targets = moveTargets(battle, pokemon, move.target ?? battle.dex.moves.get(move.id).target);
      return targets.flatMap(target => {
        const text = `move ${index + 1}${target ? ` ${target}` : ''}`;
        return input.canMegaEvo && !megaUsed ? [{ text }, { text: `${text} mega`, mega: true }] : [{ text }];
      });
    });
    return input.trapped ? moves : [...moves, ...bench];
  });
  return combinations(slots);
}

type Matchup = { dealt: number; received: number };

function baseDamageFraction(source: Pokemon, target: Pokemon, move: Move) {
  const dex = source.battle.dex;
  if (move.category === 'Status' || !dex.getImmunity(move, target)) return 0;
  const physical = move.category === 'Physical';
  const modifier = 2 ** dex.getEffectiveness(move, target);
  const stab = source.hasType(move.type) ? 1.5 : 1;
  return 0.44 * move.basePower * modifier * stab * source.storedStats[physical ? 'atk' : 'spa'] /
    (target.storedStats[physical ? 'def' : 'spd'] * target.maxhp);
}

function calculatorFighter({ set }: Pokemon) {
  if (!generation.species.get(toID(set.species)) || (set.item && !generation.items.get(toID(set.item))) ||
      (set.ability && !generation.abilities.get(toID(set.ability)))) return undefined;
  return new CalcPokemon(0, set.species, { ability: set.ability, item: set.item, nature: set.nature, evs: set.evs });
}

function expectedStrike(battle: Battle, source: Pokemon, target: Pokemon) {
  const from = calculatorFighter(source);
  const to = calculatorFighter(target);
  return Math.max(0, ...source.set.moves.map(name => {
    const move = battle.dex.moves.get(name);
    if (move.category === 'Status') return 0;
    const accuracy = move.accuracy === true ? 1 : move.accuracy / 100;
    if (from && to && generation.moves.get(move.id)) {
      const result = calculate(0, from, to, new CalcMove(0, name, { overrides: { basePower: move.basePower } }));
      const [min, max] = result.range();
      if (Number.isFinite(min + max)) return Math.min(2, (min + max) / (2 * to.maxHP())) * accuracy;
    }
    // Team preview can still compare the engine's types, stats and move power for forms the calculator lacks.
    return Math.min(2, baseDamageFraction(source, target, move)) * accuracy;
  }));
}

function leadScore(matchup: Matchup) {
  return matchup.dealt - matchup.received + (matchup.dealt >= 1 ? 1 : 0) - (matchup.received >= 1 ? 1 : 0);
}

function teamOrders(size: number, picks: number, selected: number[] = [], output: number[][] = []) {
  if (selected.length === picks) {
    output.push(selected);
    return output;
  }
  for (let index = 0; index < size; index += 1) {
    if (!selected.includes(index)) teamOrders(size, picks, [...selected, index], output);
  }
  return output;
}

function chooseTeam(battle: Battle, rng: PRNG) {
  const confirmed = battle.p1.choice.actions.flatMap(action => action.choice === 'team' && action.pokemon ? [action.pokemon] : []);
  if (confirmed.length !== battle.p1.pickedTeamSize()) throw new AiDecisionError();

  const matchups = battle.p2.pokemon.map(source => confirmed.map(target => ({
    dealt: expectedStrike(battle, source, target), received: expectedStrike(battle, target, source),
  })));
  const activeCount = battle.activePerHalf;
  const orders = teamOrders(battle.p2.team.length, battle.p2.pickedTeamSize());
  const candidates = orders.map(order => ({ text: `team ${order.map(index => index + 1).join(', ')}`, switching: false }));
  const scores = new Map(candidates.map(({ text }, index) => {
    const order = orders[index];
    const leads = order.slice(0, activeCount);
    const reserves = order.slice(activeCount);
    const pressure = leads.reduce((sum, entry) => sum + Math.max(...matchups[entry].slice(0, activeCount).map(leadScore)), 0);
    const coverage = confirmed.reduce((sum, _, opponent) => sum + Math.max(...reserves.map(entry => leadScore(matchups[entry][opponent]))), 0);
    return [text, pressure + 0.45 * coverage / confirmed.length];
  }));
  return chooseBest(candidates, ({ text }) => ({ outcome: 0, value: scores.get(text) ?? 0 }), rng);
}

const statusEffect: Record<string, number> = { brn: 0.18, frz: 0.45, par: 0.24, psn: 0.12, slp: 0.34, tox: 0.20 };

function sideValue(side: Side) {
  let hp = 0;
  let effects = 0;
  for (const pokemon of side.pokemon) {
    if (pokemon.fainted) continue;
    hp += pokemon.hp / pokemon.maxhp;
    effects -= statusEffect[pokemon.status] ?? 0;
    if (pokemon.isActive) {
      const total = Object.values(pokemon.boosts).reduce((sum, value) => sum + value, 0);
      effects += Math.min(0.4, Math.max(-0.4, total * 0.07));
      if (pokemon.volatiles.substitute) effects += 0.17;
      if (pokemon.volatiles.confusion || pokemon.volatiles.taunt) effects -= 0.12;
    }
  }
  for (const condition of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) {
    if (side.sideConditions[condition]) effects += 0.12;
  }
  return { alive: side.pokemonLeft, hp, effects: Math.min(1, Math.max(-1, effects)) };
}

function nextPressure(battle: Battle) {
  // A cheap pressure term breaks ties between switches with similar immediate results.
  const allies = battle.p2.active.filter(pokemon => pokemon && !pokemon.fainted);
  const foes = battle.p1.active.filter(pokemon => pokemon && !pokemon.fainted);
  return allies.reduce((sum, ally) => sum + Math.max(0, ...foes.flatMap(foe =>
    foe.moveSlots.filter(slot => slot.pp > 0 && !slot.disabled).map(slot => {
      const move = battle.dex.moves.get(slot.id);
      return Math.min(1, baseDamageFraction(foe, ally, move));
    }))), 0);
}

type BattleSnapshot = ReturnType<Battle['toJSON']>;

function replay(snapshot: BattleSnapshot, seed: Seed) {
  return Battle.fromJSON({
    ...snapshot,
    prng: seed,
    prngSeed: seed,
    log: [],
    // Showdown reuses each set and the log during restoration. Give each run its own copies.
    sides: snapshot.sides.map((side: { pokemon: { set: PokemonSet }[] }) => ({
      ...side, pokemon: side.pokemon.map(pokemon => ({ ...pokemon, set: structuredClone(pokemon.set) })),
    })),
  });
}

function simulateCandidate(snapshot: BattleSnapshot, candidate: Candidate, seeds: Seed[], baseline: number, pressureBefore: number): Score | null {
  let outcome = 0;
  let value = 0;
  for (const seed of seeds) {
    const trial = replay(snapshot, seed);
    try {
      if (!trial.p2.choose(candidate.text) || !trial.p2.isChoiceDone()) return null;
      trial.commitChoices();
      const ai = sideValue(trial.p2);
      const user = sideValue(trial.p1);
      if (trial.ended && trial.winner) outcome += trial.winner === trial.p2.name ? 1 : -1;
      value += 3 * (ai.alive - user.alive) + ai.hp - user.hp + ai.effects - user.effects - baseline;
      if (candidate.switching) value += 0.35 * (pressureBefore - nextPressure(trial));
    } finally {
      trial.destroy();
    }
  }
  return { outcome: outcome / seeds.length, value: value / seeds.length };
}

export function chooseAiAction(battle: Battle, seed: Seed) {
  if (!battle.p2.activeRequest || battle.p2.activeRequest.wait) return '';
  const { seeds, tieBreaker } = scenarios(battle, seed);
  if (battle.requestState === 'teampreview') return chooseTeam(battle, tieBreaker);

  const candidates = battleCandidates(battle);
  // Serialize the same state with evaluation-owned RNG and logs. No live references survive JSON encoding.
  const evaluation = Object.assign(Object.create(Battle.prototype), battle, {
    prng: new PRNG(seeds[0]), prngSeed: seeds[0], log: [], inputLog: [], messageLog: [], sentLogPos: 0,
  });
  const snapshot = structuredClone(evaluation.toJSON());
  const ai = sideValue(battle.p2);
  const user = sideValue(battle.p1);
  const baseline = 3 * (ai.alive - user.alive) + ai.hp - user.hp + ai.effects - user.effects;
  const pressureBefore = battle.requestState === 'switch' ? 0 : nextPressure(battle);
  const evaluate = (candidate: Candidate, samples: Seed[]) => simulateCandidate(snapshot, candidate, samples, baseline, pressureBefore);
  if (candidates.length <= shortlistThreshold) return chooseBest(candidates, candidate => evaluate(candidate, seeds), tieBreaker);

  // Large doubles turns still screen every legal combination on the same sample.
  const initial = candidates.flatMap(candidate => {
    const score = evaluate(candidate, seeds.slice(0, 1));
    return score ? [{ candidate, score, tie: tieBreaker.random() }] : [];
  });
  initial.sort((left, right) => compareScores(left.score, right.score) || left.tie - right.tie);
  const shortlist = initial.slice(0, shortlistSize);
  const values = new Map(shortlist.map(entry => [entry.candidate.text, entry.score]));
  return chooseBest(shortlist.map(entry => entry.candidate), candidate => {
    const first = values.get(candidate.text)!;
    const rest = evaluate(candidate, seeds.slice(1));
    if (!rest) return null;
    const weight = seeds.length - 1;
    return { outcome: (first.outcome + rest.outcome * weight) / seeds.length, value: (first.value + rest.value * weight) / seeds.length };
  }, tieBreaker);
}
