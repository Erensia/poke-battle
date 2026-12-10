import { expect, test } from '@playwright/test';

test('Worker가 M-D 싱글·더블과 편성 제한을 검증한다', async ({ page }) => {
  await page.goto('/');
  const run = page.getByRole('button', { name: '검증 실행' });
  const status = page.getByRole('status');

  await run.click();
  await expect(status.getByText('검증 결과')).toBeVisible();
  await expect(status.getByText('참가 금지 포켓몬, 지닌물건 중복, 5마리 편성을 거부하는 것을 확인했습니다.')).toBeVisible();
  await expect(status.getByRole('listitem')).toHaveCount(2);
  await expect(status.getByText('M-D 싱글배틀')).toBeVisible();
  await expect(status.getByText('M-D 더블배틀')).toBeVisible();

  const first = await status.innerText();
  await run.click();
  await expect(status).toHaveText(first, { useInnerText: true });
});

test('M-D 싱글에서 선출하고 메가진화한 뒤 경기를 마친다', async ({ page }) => {
  await page.goto('/');
  const singles = page.getByRole('region', { name: '싱글배틀' });
  await singles.getByRole('button', { name: '선출 준비' }).click();

  const roster = singles.getByRole('group', { name: '선출 후보' });
  await expect(roster.getByRole('button')).toHaveCount(6);
  const start = singles.getByRole('button', { name: '배틀 시작' });
  await expect(start).toBeDisabled();
  for (const pokemon of ['리자몽', '라이츄', '피카츄']) {
    await roster.getByRole('button', { name: pokemon }).click();
  }
  await expect(roster.getByRole('button', { name: '망나뇽' })).toBeDisabled();
  await start.click();

  const mega = singles.getByRole('checkbox', { name: '메가진화 후 공격' });
  await mega.check();
  const moves = singles.getByRole('group', { name: '기술' });
  await moves.getByRole('button', { name: '화염방사' }).click();
  await moves.getByRole('button', { name: '기술 확정' }).click();
  await expect(singles.getByText('메가리자몽Y', { exact: true })).toBeVisible();
  await expect(mega).toHaveCount(0);

  const done = singles.getByRole('heading', { name: /경기 종료 · (승리|패배|무승부)/ });
  for (let actions = 0; actions < 25 && !await done.isVisible(); actions += 1) {
    await expect(singles).toHaveAttribute('aria-busy', 'false');
    const replacement = singles.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' });
    if (await replacement.isVisible()) {
      await replacement.getByRole('button').first().click();
    } else if (!await done.isVisible()) {
      await moves.getByRole('button').first().click();
      await moves.getByRole('button', { name: '기술 확정' }).click();
    }
  }
  await expect(done).toBeVisible();
  await singles.getByRole('button', { name: '다시 선출' }).click();
  await expect(start).toHaveText('배틀 시작 (0/3)');
  await expect(start).toBeDisabled();
});

test('싱글에서 강제 교체가 끝나면 기술 선택으로 돌아간다', async ({ page }) => {
  await page.goto('/');
  const singles = page.getByRole('region', { name: '싱글배틀' });
  await singles.getByRole('button', { name: '선출 준비' }).click();
  const roster = singles.getByRole('group', { name: '선출 후보' });
  for (const pokemon of ['라이츄', '리자몽', '망나뇽']) {
    await roster.getByRole('button', { name: pokemon }).click();
  }
  await singles.getByRole('button', { name: '배틀 시작' }).click();
  const replacement = singles.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' });
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await expect(singles).toHaveAttribute('aria-busy', 'false');
    if (await replacement.isVisible()) break;
    await singles.getByRole('button', { name: '볼트체인지' }).click();
    await singles.getByRole('button', { name: '기술 확정' }).click();
  }
  await replacement.getByRole('button', { name: '리자몽' }).click();
  await expect(replacement).toHaveCount(0);
  await expect(singles.getByRole('button', { name: '화염방사' })).toBeVisible();
});
