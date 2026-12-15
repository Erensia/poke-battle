import { expect, test } from '@playwright/test';

test('더블에서 4마리를 선출하고 두 슬롯의 행동과 대상을 함께 확정해 완주한다', async ({ page }) => {
  test.setTimeout(45_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/battle/setup');
  await page.getByRole('group', { name: '배틀 형식' }).getByRole('button', { name: '더블배틀' }).click();
  const doubles = page.getByRole('region', { name: '더블배틀' });
  await doubles.getByRole('button', { name: '선출 준비' }).click();
  const roster = doubles.getByRole('group', { name: '선출 후보' });
  for (const name of ['리자몽', '라이츄', '피카츄', '망나뇽']) {
    await roster.getByRole('button', { name }).click();
  }
  await expect(roster.getByRole('button', { name: '핫삼' })).toBeDisabled();
  await doubles.getByRole('button', { name: '배틀 시작 (4/4)' }).click();

  const field = doubles.getByRole('group', { name: '배틀 필드' });
  await expect(field.getByRole('progressbar')).toHaveCount(4);
  await expect(field.locator('.form-emblem[aria-hidden=true]')).toHaveCount(4);
  await expect(field.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const slotA = doubles.getByRole('group', { name: '아군 A · 리자몽' });
  const slotB = doubles.getByRole('group', { name: '아군 B · 라이츄' });
  await slotA.getByRole('button', { name: /피카츄.*교체/ }).click();
  await expect(slotB.getByRole('button', { name: /피카츄.*교체/ })).toBeDisabled();

  const confirm = doubles.getByRole('button', { name: '턴 확정' });
  await slotA.getByRole('button', { name: '화염방사' }).click();
  await slotA.getByLabel('아군 A 기술 대상').selectOption('2');
  await slotA.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
  await expect(confirm).toBeDisabled();
  await slotB.getByRole('button', { name: '10만볼트' }).click();
  await slotB.getByLabel('아군 B 기술 대상').selectOption('1');
  await expect(doubles.getByRole('heading', { name: '1턴' })).toBeVisible();
  await confirm.click();
  await expect(field.getByText('메가리자몽Y')).toBeVisible();
  await expect(doubles.getByRole('button', { name: '연출 건너뛰기' })).toHaveCount(0);
  await expect(doubles.getByText(/화염방사 →/)).toBeVisible();

  const done = doubles.getByRole('heading', { name: /경기 종료 · (승리|패배|무승부)/ });
  for (let turns = 0; turns < 30 && !await done.isVisible(); turns += 1) {
    await expect(doubles).toHaveAttribute('aria-busy', 'false');
    if (await done.isVisible()) break;
    const choices = doubles.getByRole('group', { name: /^아군 [AB] ·/ });
    const replace = doubles.getByRole('button', { name: '교체 확정' });
    for (const slot of await choices.all()) {
      if (await replace.isVisible()) {
        const candidate = slot.getByRole('button', { name: /교체/, disabled: false }).first();
        if (await candidate.isVisible()) await candidate.click();
        else await slot.getByRole('button', { name: '빈 자리로 두기' }).click();
      } else {
        const move = slot.getByRole('button', { name: /PP|발버둥/ }).first();
        await move.click();
        const targets = slot.getByLabel(/기술 대상/);
        if (await targets.isVisible()) {
          const foe = await targets.locator('option').filter({ hasText: /^상대/ }).first().getAttribute('value');
          await targets.selectOption(foe!);
        }
      }
    }
    await doubles.getByRole('button', { name: /^(턴|교체) 확정$/ }).click();
  }
  await expect(done).toBeVisible();
});
