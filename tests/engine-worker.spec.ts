import { expect, test } from '@playwright/test';
import { readFieldEffects } from '../src/engine/field-effects.ts';

test('필드 효과는 공개된 중첩 수와 지속시간만 전달한다', () => {
  const own: Record<string, object> = {};
  const opposing: Record<string, object> = {};
  const p1 = { sideConditions: own };
  const p2 = { sideConditions: opposing };
  own.reflect = { duration: 7, source: { side: p2 } };
  opposing.lightscreen = { duration: 7, source: { side: p1 } };
  opposing.tailwind = { duration: 3, source: { side: p2 } };
  opposing.spikes = { layers: 2, source: { side: p1 } };

  const state = {
    p1, p2,
    field: {
      weather: 'sunnyday',
      weatherState: { duration: 4, source: { side: p1 } },
      terrain: 'grassyterrain',
      terrainState: { duration: 7, source: { side: p2 } },
      pseudoWeather: { trickroom: { duration: 3 }, unknown: { duration: 2 } },
    },
  };
  const view = () => readFieldEffects(state as unknown as Parameters<typeof readFieldEffects>[0]);
  expect(view()).toEqual([
    { id: 'sunnyday', scope: 'field', name: '쾌청', turns: 4 },
    { id: 'grassyterrain', scope: 'field', name: '그래스필드' },
    { id: 'trickroom', scope: 'field', name: '트릭룸', turns: 3 },
    { id: 'reflect', scope: 'player', name: '리플렉터' },
    { id: 'lightscreen', scope: 'opponent', name: '빛의장막', turns: 7 },
    { id: 'tailwind', scope: 'opponent', name: '순풍', turns: 3 },
    { id: 'spikes', scope: 'opponent', name: '압정뿌리기', layers: 2 },
  ]);
  state.field.terrain = '';
  delete opposing.tailwind;
  expect(view().map(effect => effect.id)).not.toContain('grassyterrain');
  expect(view().map(effect => effect.id)).not.toContain('tailwind');
});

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

for (const format of ['singles', 'doubles'] as const) {
  test(`배틀 필드는 아군 하단 왼쪽과 상대 상단 오른쪽을 유지한다 (${format})`, async ({ page }) => {
    const doubles = format === 'doubles';
    await page.goto(`/battle/setup?format=${format}`);
    const battle = page.getByRole('region', { name: doubles ? '더블배틀' : '싱글배틀', exact: true });
    await battle.getByRole('button', { name: '선출 준비' }).click();
    const picks = battle.getByRole('group', { name: '선출 후보' }).getByRole('button');
    for (let position = 0; position < (doubles ? 4 : 3); position += 1) {
      await picks.nth(position).click();
    }
    await battle.getByRole('button', { name: '배틀 시작' }).click();

    const field = battle.getByRole('group', { name: '배틀 필드' });
    const ally = field.getByRole('group', { name: doubles ? '아군 A' : '아군', exact: true });
    const opponent = field.getByRole('group', { name: doubles ? '상대 A' : '상대', exact: true });
    await expect(ally).toBeVisible();
    await expect(opponent).toBeVisible();

    for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      const allyPosition = (await ally.boundingBox())!;
      const opponentPosition = (await opponent.boundingBox())!;
      expect(allyPosition.x).toBeLessThan(opponentPosition.x);
      expect(allyPosition.y).toBeGreaterThan(opponentPosition.y + opponentPosition.height);
      expect(await field.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(
        await field.evaluate(element => element.clientWidth),
      );

      if (doubles) {
        const allyB = (await field.getByRole('group', { name: '아군 B', exact: true }).boundingBox())!;
        const opponentB = (await field.getByRole('group', { name: '상대 B', exact: true }).boundingBox())!;
        expect(allyB.x).toBeGreaterThan(allyPosition.x);
        expect(opponentB.x).toBeGreaterThan(opponentPosition.x);
        expect(allyB.y).toBe(allyPosition.y);
        expect(opponentB.y).toBe(opponentPosition.y);
      }
    }
  });
}

test('M-D 싱글에서 선출하고 메가진화한 뒤 경기를 마친다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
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

  const field = singles.getByRole('group', { name: '배틀 필드' });
  const ally = field.getByRole('group', { name: '아군', exact: true });
  const opponent = field.getByRole('group', { name: '상대', exact: true });
  await expect(ally.locator('.form-emblem')).toBeVisible();
  await expect(opponent.locator('.form-emblem')).toBeVisible();
  await expect(ally.getByText('리자몽', { exact: true })).toBeVisible();
  await expect(field.getByRole('img')).toHaveCount(0);
  await expect(ally.getByRole('progressbar', { name: '아군 HP' })).toBeVisible();
  const before = await ally.ariaSnapshot();
  expect(before).toContain('strong: 리자몽');
  expect(before).not.toContain('폼 아이콘');
  await expect(opponent.getByText('아군 능력치')).toHaveCount(0);
  await ally.getByText('아군 능력치').click();
  const specialAttack = ally.getByText('특수공격', { exact: true }).locator('..').locator('dd');
  const previousAttack = Number(await specialAttack.textContent());

  const mega = singles.getByRole('checkbox', { name: '메가진화 후 공격' });
  await mega.check();
  const moves = singles.getByRole('group', { name: '기술' });
  const flamethrower = moves.getByRole('button', { name: '화염방사' });
  await expect(flamethrower).toHaveText(/불꽃 · 특수 · 기본 명중률 100% · PP \d+/);
  await flamethrower.click();
  await moves.getByRole('button', { name: '기술 확정' }).click();
  await expect(singles.getByRole('button', { name: '연출 건너뛰기' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(singles.getByText('메가리자몽Y', { exact: true })).toBeVisible();
  await expect(ally.locator('.form-emblem')).toBeVisible();
  await expect(field.getByRole('img')).toHaveCount(0);
  const after = await ally.ariaSnapshot();
  expect(after).toContain('strong: 메가리자몽Y');
  expect(after).not.toContain('폼 아이콘');
  await expect(field.getByRole('group', { name: '현재 필드 효과' }).getByText(/쾌청 · \d+턴 남음/)).toBeVisible();
  expect(Number(await specialAttack.textContent())).toBeGreaterThan(previousAttack);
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
