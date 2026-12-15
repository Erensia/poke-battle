import { Battle, type PokemonSet } from '@pkmn/sim';
import { BattleSession, type FieldView } from '../../src/engine/battle.ts';
import { battleFormats } from '../../src/engine/formats.ts';
import { registerChampions } from '../../src/engine/register-champions.ts';

export function createIllusionBattles(player: PokemonSet[]) {
  registerChampions();
  const mon = (species: string, ability: string): PokemonSet => ({
    ...player[0], species, name: species, ability, moves: ['Protect'], item: '', gender: 'M',
  });
  const opponent = [
    mon('Zoroark', 'Illusion'),
    { ...mon('Blastoise', 'Torrent'), moves: ['Water Pulse', 'Protect'] },
    mon('Gengar', 'Cursed Body'),
    { ...mon('Raichu', 'Static'), moves: ['Thunderbolt'] },
  ];
  return ['1234', '4231'].map(picks => {
    const battle = new Battle({ formatid: battleFormats.doubles.id as Battle['format']['id'], seed: '1,2,3,4',
      p1: { name: 'P1', team: structuredClone(player) }, p2: { name: 'P2', team: structuredClone(opponent) } });
    battle.makeChoices('team 1234', 'team ' + picks);
    return battle;
  }) as [Battle, Battle];
}

export function publicBattleView(battle: Battle) {
  const session = Object.assign(new BattleSession(), { battle, revision: 1, battleId: 'fixture', format: battle.gameType });
  return (session as unknown as { readField(battle: Battle): FieldView }).readField(battle);
}
