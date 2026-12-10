import { Dex, type Move } from '@pkmn/sim';
import { dataVersion } from '../builds.ts';
import type { DexCatalog, DexMove } from '../dex.ts';
import { getCatalog } from './catalog.ts';
import { displayName, displayNames } from './names.ts';
import { moveDescriptions } from './move-descriptions-ko.ts';

const types: Record<string, string> = {
  Normal: '노말', Fire: '불꽃', Water: '물', Electric: '전기', Grass: '풀', Ice: '얼음',
  Fighting: '격투', Poison: '독', Ground: '땅', Flying: '비행', Psychic: '에스퍼', Bug: '벌레',
  Rock: '바위', Ghost: '고스트', Dragon: '드래곤', Dark: '악', Steel: '강철', Fairy: '페어리',
};

const categories = { Physical: '물리', Special: '특수', Status: '변화' };

const targets: Record<Move['target'], string> = {
  adjacentAlly: '인접한 아군', adjacentAllyOrSelf: '인접한 아군 또는 자신', adjacentFoe: '인접한 상대',
  all: '필드 전체', allAdjacent: '인접한 모든 포켓몬', allAdjacentFoes: '인접한 모든 상대',
  allies: '아군 전원', allySide: '아군 진영', allyTeam: '아군 파티 전체', any: '자신을 제외한 포켓몬 하나',
  foeSide: '상대 진영', normal: '인접한 포켓몬 하나', randomNormal: '인접한 상대 중 무작위',
  scripted: '기술 효과에 따라 지정', self: '자신',
};

let dexCatalog: DexCatalog | undefined;

function powerOf(move: Move): DexMove['power'] {
  if (move.category === 'Status') return '변화 기술';
  if (move.ohko) return '일격기';
  if (move.damage || move.damageCallback) return '고정 데미지';
  if (move.basePowerCallback || move.basePower === 0) return '가변';
  return move.basePower;
}

export function getDexCatalog(): DexCatalog {
  if (dexCatalog) return dexCatalog;
  const dex = Dex.mod('champions');
  const { forms: buildForms } = getCatalog();
  const forms = buildForms.map(form => {
    const species = dex.species.get(form.id);
    return {
      id: form.id,
      names: displayNames(species.name),
      number: species.num,
      types: species.types.map(type => types[type] ?? type),
      baseStats: { ...species.baseStats },
      abilities: form.abilities,
      megas: form.items.flatMap(item => {
        const mega = dex.items.get(item.id).megaStone?.[species.name];
        return mega ? [{ form: displayName(mega), item: item.name }] : [];
      }),
      moveIds: form.moves.map(move => move.id),
    };
  });
  const moves = [...new Set(forms.flatMap(form => form.moveIds))].map(id => {
    const move = dex.moves.get(id);
    return {
      id,
      names: displayNames(move.name),
      type: types[move.type] ?? move.type,
      category: categories[move.category],
      power: powerOf(move),
      accuracy: move.accuracy,
      pp: move.pp,
      target: targets[move.target],
      description: moveDescriptions[id] ?? '이 기술의 한국어 효과 설명을 준비 중입니다.',
    };
  });
  dexCatalog = { version: dataVersion, forms, moves };
  return dexCatalog;
}
