import { expect, test, type Page } from '@playwright/test';
import { rankOpponentId, updateRating } from '../src/rank.ts';

test('랭크 매칭은 가장 가까운 상대를 고르고 기획서의 레이팅 공식을 적용한다', () => {
  expect(rankOpponentId(1000, 0)).toBe('defense');
  expect(rankOpponentId(800, 0)).toBe('offense');
  expect(rankOpponentId(1200, 0)).toBe('pivot');
  expect(rankOpponentId(925, 0)).toBe('offense');
  expect(rankOpponentId(925, 1)).toBe('defense');
  expect(updateRating(1000, 1000, 'win')).toBe(1016);
  expect(updateRating(1000, 1000, 'draw')).toBe(1000);
  expect(updateRating(1000, 1000, 'loss')).toBe(984);
  expect(updateRating(1000, 1000, 'forfeit')).toBe(984);
  expect(updateRating(1000, 1150, 'win')).toBe(1023);
  expect(updateRating(1000, 850, 'loss')).toBe(977);
  expect(updateRating(1, 1, 'loss')).toBe(0);
});

async function startBattle(page: Page, doubles = false) {
  const roster = page.getByRole('group', { name: '선출 후보' });
  const picks = doubles ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀'];
  for (const name of picks) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  await page.getByRole('button', { name: '배틀 시작' }).click();
  await expect(page.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
}

test('랭크 경기를 재개하고 두 탭의 결과를 한 번만 반영하며 싱글과 더블을 따로 저장한다', async ({ page, context }) => {
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/battle/setup');
  await page.getByRole('button', { name: '랭크 연습', exact: true }).click();
  await expect(page.getByText('현재 레이팅 1000', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '랭크 선출 준비' }).click();
  const pairing = page.getByText('랭크 연습 · 내 레이팅 1000 · 상대 수비 팀 (1000)');
  await expect(pairing).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: '랭크 경기 이어하기' }).click();
  await expect(pairing).toBeVisible();
  await startBattle(page);

  const other = await context.newPage();
  other.on('dialog', dialog => dialog.accept());
  await other.goto('/battle/setup?mode=rank');
  await other.getByRole('button', { name: '랭크 경기 이어하기' }).click();
  await startBattle(other);

  await page.getByRole('button', { name: '기권', exact: true }).click();
  const receipt = '레이팅 1000 → 984 (-16) · 저장 완료';
  await expect(page.getByRole('status').filter({ hasText: receipt })).toBeVisible();
  await other.getByRole('button', { name: '기권', exact: true }).click();
  await expect(other.getByRole('alert')).toContainText('다른 탭에서 이 라운드를 먼저 처리했습니다.');
  await other.getByRole('button', { name: '배틀 준비로' }).click();
  await expect(other.getByText('현재 레이팅 984', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '배틀 준비로' }).click();
  await page.getByRole('button', { name: '더블배틀', exact: true }).click();
  await expect(page.getByText('현재 레이팅 1000', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '랭크 선출 준비' }).click();
  await startBattle(page, true);
  await page.getByRole('button', { name: '기권', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: receipt })).toBeVisible();
  await page.reload();
  await expect(page.getByText('현재 레이팅 984', { exact: true })).toBeVisible();
});
