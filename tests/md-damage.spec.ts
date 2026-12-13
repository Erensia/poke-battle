import { Battle, toID, type Pokemon, type PokemonSet } from '@pkmn/sim';
import { expect, test } from '@playwright/test';
import { analysisOptions, previewDamage, type AnalysisRequest } from '../src/engine/damage-preview.ts';
import { fixtureTeams } from '../src/engine/fixtures.ts';
import { championsSingles } from '../src/engine/formats.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

const { player, opponent } = fixtureTeams();
const heatran = { ...player[0], name: 'Heatran', species: 'Heatran', ability: 'Flash Fire', moves: ['Earth Power'], item: 'Heatranite' };
const lati = ['Latias', 'Latios'].map(species => ({
  ...player[0], name: species, species, ability: 'Levitate', moves: ['Draco Meteor'], item: `${species}ite`,
}));
const machamp = { ...opponent[3], moves: ['Knock Off'] };
const blastoise = opponent[1];

function activePair(ally: PokemonSet, foe: PokemonSet) {
  registerChampions();
  const team = (lead: PokemonSet, bench: PokemonSet[]) => [lead, ...bench.filter(pokemon => pokemon.species !== lead.species).slice(0, 5)];
  const battle = new Battle({ formatid: championsSingles as Battle['format']['id'], seed: '1,2,3,4',
    p1: { name: '아군', team: team(ally, player) }, p2: { name: '상대', team: team(foe, opponent) } });
  battle.p1.choose('team 1, 2, 3');
  battle.p2.choose('team 1, 2, 3');
  battle.commitChoices();
  return { battle, ally: battle.p1.active[0], foe: battle.p2.active[0] };
}

function query(foe: PokemonSet): AnalysisRequest {
  return { type: 'damage-analysis', battleId: 'fixture', revision: 1, ally: 0, opponent: 0, outgoingMove: 1, incomingMove: toID(foe.moves[0]),
    ability: toID(foe.ability), item: '', nature: 'hardy', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, mega: false };
}

function engineDamage(battle: Battle, source: Pokemon, target: Pokemon, name: string) {
  const rolls = Array.from({ length: 16 }, (_, roll) => {
    battle.randomizer = base => Math.floor(base * (100 - roll) / 100);
    const move = battle.dex.getActiveMove(name);
    move.willCrit = false;
    battle.setActiveMove(move, source, target);
    const damage = battle.actions.getDamage(source, target, move, true);
    if (typeof damage !== 'number') throw new Error(`배틀 엔진에서 피해를 계산하지 못했습니다. ${name}`);
    return damage;
  });
  return [Math.min(...rolls), Math.max(...rolls)];
}

for (const set of [heatran, ...lati]) {
  test(`${set.species}의 일반·메가 양방향 데미지가 엔진의 16개 난수 범위와 일치한다`, () => {
    const { battle, ally, foe } = activePair(set, blastoise);
    try {
      const before = JSON.stringify(battle.toJSON());
      const base = previewDamage(battle, query(blastoise));
      const mega = previewDamage(battle, { ...query(blastoise), mega: true });
      expect(JSON.stringify(battle.toJSON())).toBe(before);
      expect(base.outgoing).toMatchObject({ state: 'assumed', damage: engineDamage(battle, ally, foe, set.moves[0]) });
      expect(base.incoming).toMatchObject({ state: 'assumed', damage: engineDamage(battle, foe, ally, 'Surf') });
      expect(battle.actions.runMegaEvo(ally)).toBe(true);
      expect(mega.outgoing).toMatchObject({ state: 'assumed', damage: engineDamage(battle, ally, foe, set.moves[0]) });
      expect(mega.incoming).toMatchObject({ state: 'assumed', damage: engineDamage(battle, foe, ally, 'Surf') });
    } finally {
      battle.destroy();
    }
  });
}

test('상대가 메가진화할 때 공개된 스톤을 적용하고 탁쳐서떨구기 피해를 대조한다', () => {
  const { battle, ally, foe } = activePair(machamp, heatran);
  const alternate = activePair(machamp, { ...heatran, item: 'Leftovers' });
  try {
    const request = { ...query(heatran), item: 'leftovers' };
    expect(analysisOptions(battle, request).knownItem).toBeNull();
    const ordinaryItem = previewDamage(battle, request).outgoing;
    const megaStone = previewDamage(battle, { ...request, item: 'heatranite' }).outgoing;
    expect(ordinaryItem).toMatchObject({ state: 'assumed', damage: engineDamage(alternate.battle, alternate.ally, alternate.foe, 'Knock Off') });
    expect(megaStone).toMatchObject({ state: 'assumed', damage: engineDamage(battle, ally, foe, 'Knock Off') });
    expect(ordinaryItem).not.toEqual(megaStone);

    expect(battle.actions.runMegaEvo(foe)).toBe(true);
    expect(analysisOptions(battle, request).knownItem).toEqual({ id: 'heatranite', name: '히드런나이트' });
    const result = previewDamage(battle, { ...request, ability: 'watercompaction' });
    expect(result.outgoing).toMatchObject({ state: 'assumed', damage: engineDamage(battle, ally, foe, 'Knock Off') });
  } finally {
    alternate.battle.destroy();
    battle.destroy();
  }
});

test('상대 가정은 공개된 폼의 기술·특성 목록을 사용한다', () => {
  const rotom = { ...blastoise, name: 'Rotom-Wash', species: 'Rotom-Wash', ability: 'Levitate', moves: ['Hydro Pump'] };
  const { battle } = activePair(heatran, rotom);
  try {
    const options = analysisOptions(battle, query(rotom));
    expect(options.moves.map(move => move.id)).toContain('hydropump');
    expect(options.moves.map(move => move.id)).not.toContain('overheat');
    expect(previewDamage(battle, query(rotom))).toMatchObject({
      outgoing: { state: 'assumed', damage: [0, 0] }, incoming: { state: 'assumed' },
    });
  } finally {
    battle.destroy();
  }
});
