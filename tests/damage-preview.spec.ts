import { expect, test, type Locator, type Page } from '@playwright/test';

const damageMoves: Record<string, string> = {
  이상해꽃: 'sludgebomb', 거북왕: 'surf', 갸라도스: 'waterfall', 괴력몬: 'stoneedge', 잠만보: 'bodyslam', 루카리오: 'aurasphere',
};

async function setOpponentAssumptions(panel: Locator, opponent: string) {
  const move = panel.getByLabel('상대가 사용할 기술');
  await expect(move).toBeVisible();
  const ability = panel.getByLabel('상대 특성 가정');
  if (await ability.isVisible()) await ability.selectOption({ index: 1 });
  const id = damageMoves[opponent];
  expect(id).toBeTruthy();
  await move.selectOption(id);
  return id;
}

async function startBattle(page: Page, doubles = false) {
  await page.goto('/battle/setup');
  if (doubles) await page.getByRole('button', { name: '더블배틀', exact: true }).click();
  const battle = page.getByRole('region', { name: doubles ? '더블배틀' : '싱글배틀' });
  await battle.getByRole('button', { name: '선출 준비' }).click();
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of doubles ? ['리자몽', '라이츄', '피카츄', '망나뇽'] : ['리자몽', '라이츄', '피카츄']) {
    await roster.getByRole('button', { name }).click();
  }
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  return battle;
}

test('싱글에서 주는 피해와 받는 피해를 보고 기술 선택을 유지한다', async ({ page }) => {
  const battle = await startBattle(page);
  const move = battle.getByRole('button', { name: '화염방사' });
  await move.click();
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const analysis = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const defender = await battle.getByRole('group', { name: '상대', exact: true }).locator('strong').innerText();
  const incomingMove = await setOpponentAssumptions(analysis, defender);
  const outgoing = analysis.getByRole('group', { name: '주는 피해' });
  const incoming = analysis.getByRole('group', { name: '받는 피해' });
  await expect(outgoing).toContainText('예상 데미지');
  await expect(incoming).toContainText('예상 데미지');
  const before = await outgoing.innerText();

  await analysis.getByRole('checkbox', { name: '아군 메가진화 후 분석' }).check();
  await expect(outgoing).not.toHaveText(before);
  await expect(outgoing).toContainText('예상 데미지');
  await expect(battle.getByRole('checkbox', { name: '메가진화 후 공격', exact: true })).not.toBeChecked();
  await analysis.getByRole('button', { name: '분석 닫기', exact: true }).click();
  await expect(analysis).toBeHidden();
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();

  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue(incomingMove);
});

test('더블에서 실제로 고른 상대의 가정과 피해로 갱신한다', async ({ page }) => {
  const battle = await startBattle(page, true);
  const slotA = battle.getByRole('group', { name: '아군 A · 리자몽' });
  await slotA.getByRole('button', { name: '화염방사' }).click();
  await slotA.getByLabel('아군 A 기술 대상').selectOption('2');
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const analysis = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const foeA = await battle.getByRole('group', { name: '상대 A', exact: true }).locator('strong').innerText();
  const foeB = await battle.getByRole('group', { name: '상대 B', exact: true }).locator('strong').innerText();
  await expect(analysis.getByText(`선택한 공격 대상 · ${foeB}`)).toBeVisible();
  await setOpponentAssumptions(analysis, foeB);
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('예상 데미지');
  await expect(analysis.getByRole('group', { name: '받는 피해' })).toContainText('예상 데미지');

  await slotA.getByLabel('아군 A 기술 대상').selectOption('1');
  await expect(analysis.getByText(`선택한 공격 대상 · ${foeA}`)).toBeVisible();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue('');
  await setOpponentAssumptions(analysis, foeA);
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('예상 데미지');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
});
