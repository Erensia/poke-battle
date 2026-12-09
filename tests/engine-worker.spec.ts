import { expect, test } from '@playwright/test';

test('프로덕션 빌드에서 Worker가 경기를 재현한다', async ({ page }) => {
  await page.goto('/');
  const run = page.getByRole('button', { name: '검증 실행' });
  const status = page.getByRole('status');

  await run.click();
  await expect(status.getByText('검증 결과')).toBeVisible();
  await expect(status.getByText('브라우저 패키지의 M-D 규칙 · 미포함')).toBeVisible();
  await expect(status.getByRole('listitem')).toHaveCount(2);
  await expect(status.getByText('싱글배틀')).toBeVisible();
  await expect(status.getByText('더블배틀')).toBeVisible();

  const first = await status.innerText();
  await run.click();
  await expect(status).toHaveText(first, { useInnerText: true });
});
