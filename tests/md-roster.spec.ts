import { toID } from '@pkmn/sim';
import { expect, test } from '@playwright/test';
import { newBuild, newRecord, partyIssues, type Party } from '../src/builds.ts';
import { BattleSession } from '../src/engine/battle.ts';
import { getCatalog, validateBattleTeam, validateBuild } from '../src/engine/catalog.ts';
import { fixtureTeams } from '../src/engine/fixtures.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

const heatran = { ...newBuild(), formId: 'heatran', abilityId: 'flashfire', itemId: 'heatranite', moveIds: ['earthpower'] };

function savedParty(): Party {
  const builds = fixtureTeams().player.slice(0, 5).map(set => ({
    ...newBuild(), formId: toID(set.species), abilityId: toID(set.ability),
    itemId: toID(set.item) || null, moveIds: set.moves.map(toID),
  }));
  return { ...newRecord(), name: '히드런 연습 파티', slots: [...builds, heatran].map(build => ({
    id: build.formId, sourceSampleId: build.formId, sourceRevision: 1, sourceDataVersion: 'test',
    name: build.formId, build, labels: validateBuild(build),
  })) };
}

test('M-D 폼 단위로 참가 자격과 특성을 적용하고 같은 종의 다른 폼은 중복으로 본다', () => {
  registerChampions();
  const catalog = getCatalog();
  expect(catalog.forms).toHaveLength(288);
  const ids = catalog.forms.map(form => form.id);
  expect(ids).toEqual(expect.arrayContaining(['mausholdfour', 'vivillonfancy', 'squawkabillyyellow', 'floetteeternal']));
  for (const excluded of ['maushold', 'vivillon', 'squawkabillyblue', 'floette']) expect(ids).not.toContain(excluded);

  const greninja = { ...newBuild(), formId: 'greninjabond', abilityId: 'battlebond', moveIds: ['watershuriken'] };
  expect(validateBuild(greninja).ability).toBe('유대변화');
  expect(() => validateBuild({ ...greninja, formId: 'greninja' })).toThrow('특성을 지정해 주세요');
  expect(() => validateBuild({ ...greninja, abilityId: 'torrent' })).toThrow('특성을 지정해 주세요');
  expect(() => validateBuild({ ...heatran, formId: 'heatranmega' })).toThrow('M-D 참가 목록에 없는 폼');
  const team = fixtureTeams().player;
  team[0] = { ...team[0], species: 'Squawkabilly-Blue', ability: 'Intimidate', item: '', moves: ['Brave Bird'] };
  expect(() => validateBattleTeam(team, 'doubles')).toThrow('폼은 M-D에 참가할 수 없습니다');
  team[0] = { ...fixtureTeams().player[0], item: 'Heavy-Duty Boots' };
  expect(() => validateBattleTeam(team, 'singles')).toThrow('M-D에서 사용할 수 없습니다');

  const party = savedParty();
  for (const [slot, formId] of ['tatsugiri', 'tatsugiridroopy'].entries()) {
    const build = { ...newBuild(), formId, abilityId: 'commander', moveIds: ['protect'] };
    party.slots[slot] = { ...party.slots[slot], build, labels: validateBuild(build) };
  }
  expect(partyIssues(party.slots, catalog)).toEqual([expect.stringContaining('같은 종')]);
});

for (const format of ['singles', 'doubles'] as const) {
  test(`${format}에서 새 폼이 포함된 저장 파티로 선출하고 메가히드런으로 전환한다`, () => {
    registerChampions();
    const session = new BattleSession();
    const setup = session.respond({ type: 'prepare', format, party: savedParty() });
    const opening = session.respond({ type: 'start', revision: setup.revision, picks: format === 'singles' ? [5, 0, 2] : [5, 0, 2, 3] });
    if (opening.phase !== 'actions') throw new Error('배틀이 시작되지 않았습니다.');
    expect(opening.player[0].canMega).toBe(true);
    expect(opening.player[0].fighter?.formId).toBe('heatran');
    const result = session.respond({ type: 'submit', revision: opening.revision, actions: opening.player.map((slot, position) => ({
      type: 'move', position, slot: slot.moves[0].slot, target: slot.moves[0].targets[0]?.location, mega: position === 0,
    })) });
    if (result.phase === 'selection') throw new Error('첫 턴을 처리하지 못했습니다.');
    expect(result.megaEvolutions).toContainEqual(expect.objectContaining({ side: 'player', position: 0,
      form: expect.objectContaining({ formId: 'heatranmega', name: '메가히드런' }) }));
  });
}
