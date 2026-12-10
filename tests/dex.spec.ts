import { expect, test } from '@playwright/test';

test('포켓몬 이름과 도감 번호로 찾고 습득 기술을 양방향으로 확인한다', async ({ page }) => {
  await page.goto('/dex');
  const search = page.getByRole('searchbox', { name: '포켓몬 이름 또는 도감 번호' });
  const link = page.getByRole('link', { name: /리자몽/ });
  for (const query of ['리자몽', 'リザードン', '  ＣＨＡＲＩＺＡＲＤ  ', '＃００６', '6']) {
    await search.fill(query);
    await expect(page.getByRole('status')).toHaveText('검색 결과 1건');
    await expect(link).toHaveAttribute('href', '/dex/charizard');
  }

  await link.click();
  await expect(page.getByRole('heading', { name: '리자몽', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '종족값' })).toBeVisible();
  await expect(page.getByText('메가리자몽Y · 리자몽나이트Y')).toBeVisible();
  const learnset = page.getByRole('region', { name: /습득 기술/ });
  await learnset.getByRole('link', { name: /화염방사/ }).click();
  await expect(page).toHaveURL(/\/moves\/flamethrower$/);
  await expect(page.getByRole('heading', { name: '화염방사' })).toBeVisible();
  await expect(page.getByText('90', { exact: true })).toBeVisible();
  await expect(page.getByText('100%', { exact: true })).toBeVisible();
  await expect(page.getByText('10% 확률로 대상에게 화상을 입힙니다.')).toBeVisible();
  await expect(page.getByText('Flamethrower', { exact: true })).toBeHidden();
  await page.getByText('다른 언어 이름', { exact: true }).click();
  await expect(page.getByText('Flamethrower', { exact: true })).toBeVisible();
  const learners = page.getByRole('region', { name: /이 기술을 배우는 포켓몬/ });
  await expect(learners.getByRole('link', { name: /거북왕/ })).toHaveCount(0);
  await learners.getByRole('link', { name: /리자몽/ }).click();
  await expect(page).toHaveURL(/\/dex\/charizard$/);
  await expect(learnset.getByRole('link', { name: /화염방사/ })).toBeVisible();

  await page.goto('/samples');
  await page.getByLabel('폼', { exact: true }).selectOption('charizard');
  const firstMove = page.getByLabel('기술 1', { exact: true });
  await firstMove.selectOption({ label: '화염방사' });
  await expect(firstMove).toHaveValue('flamethrower');
});

test('기술 검색 순서, 검색 조건 복원, 가변 위력과 잘못된 주소를 확인한다', async ({ page }) => {
  await page.goto('/dex?view=moves');
  const search = page.getByRole('searchbox', { name: '기술 이름' });
  await search.fill('thunder');
  await expect(page.locator('.dex-links a').first()).toHaveAttribute('href', '/moves/thunder');
  await search.fill(' くさむすび ');
  await expect(page.getByRole('status')).toHaveText('검색 결과 1건');
  await page.getByRole('link', { name: /풀묶기/ }).click();
  await expect(page.getByRole('heading', { name: '풀묶기' })).toBeVisible();
  await expect(page.getByText('가변', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue(' くさむすび ');

  await search.fill('수록되지 않은 기술');
  await expect(page.getByRole('status')).toHaveText('검색 결과 0건');
  await page.getByRole('button', { name: '검색어 지우기' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('status')).toHaveText('검색 결과 297건');

  await page.goto('/moves/unknown-move');
  await expect(page.getByRole('heading', { name: '등록된 항목을 찾을 수 없습니다' })).toBeVisible();
  await page.getByRole('link', { name: '도감·기술 목록으로 돌아가기' }).click();
  await expect(page.getByRole('searchbox', { name: '기술 이름' })).toBeVisible();
});
