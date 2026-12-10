import { expect, test, type Page } from '@playwright/test';
import { validateBattleTeam } from '../src/engine/catalog.ts';
import { tournamentOpponent } from '../src/engine/fixtures.ts';
import { registerChampions } from '../src/engine/register-champions.ts';
import { advanceTournament, newTournament, tournamentBattle, tournamentBracket, tournamentOpponents,
  type TournamentOpponentId } from '../src/tournament.ts';

test('시드로 8인 대진을 재현하고 AI 팀마다 싱글·더블 참가 자격을 검증한다', () => {
  registerChampions();
  const started = newTournament('singles', null, undefined, 42);
  const replay = newTournament('singles', null, undefined, 42);
  expect(tournamentBracket(started)).toEqual(tournamentBracket(replay));
  expect(tournamentBracket(started).map(round => round.length)).toEqual([4, 2, 1]);
  expect(started.winners.filter(Boolean)).toHaveLength(3);
  expect(new Set(started.entrants.map(entry => entry.id)).size).toBe(8);
  const opponents = (Object.keys(tournamentOpponents) as TournamentOpponentId[]).map(tournamentOpponent);
  expect(new Set(opponents.map(({ team }) => team.map(set => set.species).sort().join(','))).size).toBe(7);
  for (const { team } of opponents) {
    validateBattleTeam(team, 'singles');
    validateBattleTeam(team, 'doubles');
  }
});

test('무승부 후 같은 상대와 재경기하고, 세 번 이기면 우승하며, 패배·기권하면 AI가 남은 대진을 마친다', () => {
  const started = newTournament('singles', null, undefined, 42);
  const replay = advanceTournament(started, 'draw');
  expect(replay.round).toEqual(started.round);
  expect(replay.revision).toBe(started.revision + 1);
  expect(replay.attempt).toBe(2);
  expect(replay.winners).toEqual(started.winners);
  expect(tournamentBattle(replay).opponentId).toBe(tournamentBattle(started).opponentId);
  expect(tournamentBattle(replay).runSeed).not.toBe(tournamentBattle(started).runSeed);

  const semifinal = advanceTournament(replay, 'win');
  const final = advanceTournament(semifinal, 'win');
  const champion = advanceTournament(final, 'win');
  expect(semifinal).toMatchObject({ round: 2, attempt: 1, active: true });
  expect(final).toMatchObject({ round: 3, attempt: 1, active: true });
  expect(champion.active).toBe(false);
  expect(champion.winners[6]).toBe('player');
  expect(champion.winners.filter(Boolean)).toHaveLength(7);
  expect(started.winners.filter(Boolean)).toHaveLength(3);

  for (const outcome of ['loss', 'forfeit'] as const) {
    const eliminated = advanceTournament(semifinal, outcome);
    expect(eliminated).toMatchObject({ active: false, round: 2, lastOutcome: outcome });
    expect(eliminated.winners.filter(Boolean)).toHaveLength(7);
    expect(eliminated.winners[6]).not.toBe('player');
  }
});

async function selectParty(page: Page, doubles: boolean) {
  const roster = page.getByRole('group', { name: '선출 후보' });
  const picks = doubles ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀'];
  for (const name of picks) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  await page.getByRole('button', { name: '배틀 시작' }).click();
  await expect(page.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
}

for (const format of ['singles', 'doubles'] as const) {
  test(`${format} 토너먼트 대진을 재개하고 저장 재시도와 다른 탭의 결과를 한 번만 반영한다`, async ({ page, context }) => {
    page.on('dialog', dialog => dialog.accept());
    const url = `/battle/setup?mode=tournament&format=${format}`;
    await page.goto(url);
    await page.getByRole('button', { name: '새 토너먼트 시작' }).click();
    const pairing = page.getByText(/^토너먼트 · 8강 · 상대 /);
    await expect(pairing).toBeVisible();
    const opponent = await pairing.textContent();
    await expect(page.getByRole('list', { name: '8강 대진' }).getByRole('listitem')).toHaveCount(4);

    await page.reload();
    await page.getByRole('button', { name: '토너먼트 이어하기' }).click();
    await expect(pairing).toHaveText(opponent!);
    await selectParty(page, format === 'doubles');

    const other = await context.newPage();
    other.on('dialog', dialog => dialog.accept());
    await other.goto(url);
    await other.getByRole('button', { name: '토너먼트 이어하기' }).click();
    await selectParty(other, format === 'doubles');

    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (...args) {
        const request = original.apply(this, args);
        if (this.name === 'appliedMatches') {
          IDBObjectStore.prototype.add = original;
          this.transaction.abort();
        }
        return request;
      };
    });
    await page.getByRole('button', { name: '기권', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('브라우저 저장소를 사용할 수 없습니다.');
    await page.getByRole('button', { name: '결과 저장 다시 시도' }).click();
    await expect(page.getByText('8강 탈락 · 저장 완료', { exact: true })).toBeVisible();
    await expect(page.getByText(/^우승 · /)).toBeVisible();

    await other.getByRole('button', { name: '기권', exact: true }).click();
    await expect(other.getByRole('alert')).toContainText('다른 탭에서 이 라운드를 먼저 처리했습니다.');
    await other.getByRole('button', { name: '배틀 준비로' }).click();
    await expect(other.getByText('지난 토너먼트 · 8강 탈락')).toBeVisible();
    await expect(other.getByRole('button', { name: '토너먼트 이어하기' })).toHaveCount(0);
  });
}
