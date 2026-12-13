import { Battle } from '@pkmn/sim';
import { expect, test } from '@playwright/test';
import { chooseAiAction } from '../src/engine/ai-policy.ts';
import { previewDamage } from '../src/engine/damage-preview.ts';
import { fixtureTeams, practiceOpponent } from '../src/engine/fixtures.ts';
import { battleFormats, type BattleFormat } from '../src/engine/formats.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

const aiSeed = '5,6,7,8';

function battleFor(format: BattleFormat, practice = true) {
  registerChampions();
  const { player, opponent } = fixtureTeams();
  return new Battle({
    formatid: battleFormats[format].id as Battle['format']['id'], seed: '1,2,3,4',
    p1: { name: '테스트 사용자', team: player }, p2: { name: '테스트 상대', team: practice ? practiceOpponent() : opponent },
  });
}

function lead(battle: Battle, player: string, ai: string) {
  expect(battle.p1.choose(player)).toBe(true);
  expect(battle.p2.choose(ai)).toBe(true);
  battle.commitChoices();
}

test('확정된 싱글 행동에 따라 AI가 공격 또는 교체를 선택하고 실제 난수를 조회하지 않는다', () => {
  for (const [action, expected] of [['move 1', 'switch 2'], ['switch 2', 'move 1']]) {
    const battle = battleFor('singles');
    try {
      lead(battle, 'team 2, 1, 3', 'team 3, 1, 2');
      expect(battle.p1.choose(action)).toBe(true);
      const state = JSON.stringify(battle.toJSON());
      const getSeed = battle.prng.getSeed;
      battle.prng.getSeed = () => { throw new Error('실제 경기 난수에 접근했습니다.'); };
      try {
        expect(chooseAiAction(battle, aiSeed)).toBe(expected);
        expect(chooseAiAction(battle, aiSeed)).toBe(expected);
      } finally {
        battle.prng.getSeed = getSeed;
      }
      expect(JSON.stringify(battle.toJSON())).toBe(state);
    } finally {
      battle.destroy();
    }
  }
});

test('더블 AI가 한 조합만 확정하고 동시 기절을 서로 다른 대기 포켓몬으로 교체한다', () => {
  const battle = battleFor('doubles');
  try {
    lead(battle, 'team 1, 2, 3, 4', 'team 1, 2, 3, 4');
    expect(battle.p2.activeRequest && 'active' in battle.p2.activeRequest &&
      battle.p2.activeRequest.active.every(slot => slot.canMegaEvo)).toBe(true);
    expect(battle.p1.choose('move 1 1 mega, move 1 2')).toBe(true);
    const answer = chooseAiAction(battle, aiSeed);
    expect(answer.split(', ')).toHaveLength(2);
    expect(answer.match(/ mega/g)?.length ?? 0).toBeLessThanOrEqual(1);
    expect(battle.p2.choose(answer)).toBe(true);
    expect(battle.p2.isChoiceDone()).toBe(true);

    battle.clearRequest();
    for (const pokemon of battle.p2.active) pokemon.faint();
    battle.resolveFaints();
    battle.checkFainted();
    battle.makeRequest('switch');
    const replacements = chooseAiAction(battle, aiSeed);
    expect(replacements.split(', ').sort()).toEqual(['switch 3', 'switch 4']);
    expect(battle.p2.choose(replacements)).toBe(true);
    battle.commitChoices();
    expect(battle.p2.active.every(pokemon => !pokemon.fainted)).toBe(true);
  } finally {
    battle.destroy();
  }
});

test('고정 편성의 데미지와 더블 전체 공격 보정을 그대로 계산한다', () => {
  const opponent = battleFor('doubles', false);
  try {
    lead(opponent, 'team 1, 2, 3, 4', 'team 1, 2, 3, 4');
    const query = {
      type: 'damage-analysis', battleId: 'fixture', revision: 1, ally: 0, opponent: 1, outgoingMove: 1, incomingMove: 'surf',
      ability: 'torrent', item: '', nature: 'hardy', points: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, mega: false,
    } as const;
    const result = previewDamage(opponent, query);
    expect(result.outgoing).toMatchObject({ damage: [26, 31] });
    expect(result.incoming).toMatchObject({ damage: [78, 92], targets: 3 });
    expect(previewDamage(opponent, { ...query, opponent: 0, ability: 'overgrow', incomingMove: 'sludgebomb' }).outgoing)
      .toMatchObject({ damage: [110, 132] });
  } finally {
    opponent.destroy();
  }
});
