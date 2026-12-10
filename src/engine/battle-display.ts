export const typeNames: Record<string, string> = {
  Normal: '노말', Fire: '불꽃', Water: '물', Electric: '전기', Grass: '풀', Ice: '얼음',
  Fighting: '격투', Poison: '독', Ground: '땅', Flying: '비행', Psychic: '에스퍼', Bug: '벌레',
  Rock: '바위', Ghost: '고스트', Dragon: '드래곤', Dark: '악', Steel: '강철', Fairy: '페어리',
};

export const moveCategories = { Physical: '물리', Special: '특수', Status: '변화' } as const;

export type BattleForm = { formId: string; name: string; types: string[]; mega: boolean };
type FieldSlot = { side: 'player' | 'opponent'; position: number };
export type MegaEvolution = FieldSlot & { form: BattleForm };

export function megaSlots(lines: readonly string[]): FieldSlot[] {
  return lines.flatMap(line => {
    const match = /^\|-mega\|p([12])([ab])?: /.exec(line);
    return match ? [{ side: match[1] === '1' ? 'player' : 'opponent', position: match[2] === 'a' ? 0 : 1 }] : [];
  });
}
