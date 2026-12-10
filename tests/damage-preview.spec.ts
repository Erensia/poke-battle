import { expect, test, type Page } from '@playwright/test';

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
  await analysis.getByLabel('상대 특성 가정').selectOption('overgrow');
  await analysis.getByLabel('상대가 사용할 기술').selectOption('sludgebomb');
  const outgoing = analysis.getByRole('group', { name: '주는 피해' });
  const incoming = analysis.getByRole('group', { name: '받는 피해' });
  await expect(outgoing).toContainText('110~132 HP (71.0~85.2%)');
  await expect(outgoing).toContainText('154~155 / 155 HP');
  await expect(incoming).toContainText('58~70 HP');

  await analysis.getByRole('checkbox', { name: '아군 메가진화 후 분석' }).check();
  await expect(outgoing).toContainText('230~272 HP');
  await expect(battle.getByRole('checkbox', { name: '메가진화 후 공격', exact: true })).not.toBeChecked();
  await analysis.getByRole('button', { name: '분석 닫기', exact: true }).click();
  await expect(analysis).toBeHidden();
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();

  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue('sludgebomb');
  await battle.getByRole('group', { name: '교체', exact: true }).getByRole('button', { name: '라이츄' }).click();
  await expect(battle.getByRole('heading', { name: '2턴', exact: true })).toBeVisible();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue('sludgebomb');
  await expect(analysis.getByLabel('상대가 사용할 기술').locator('option:checked')).toHaveText('오물폭탄 · 공개');
  await expect(analysis.getByLabel('상대 특성 가정')).toHaveValue('overgrow');
  await expect(outgoing).toContainText('아군이 사용할 기술을 먼저 선택해 주세요.');
});

test('더블에서 실제로 고른 상대와 동시 대상 수를 반영한다', async ({ page }) => {
  const battle = await startBattle(page, true);
  const slotA = battle.getByRole('group', { name: '아군 A · 리자몽' });
  await slotA.getByRole('button', { name: '화염방사' }).click();
  await slotA.getByLabel('아군 A 기술 대상').selectOption('2');
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const analysis = battle.getByRole('region', { name: '데미지 분석', exact: true });
  await expect(analysis.getByText('선택한 공격 대상 · 거북왕')).toBeVisible();
  await analysis.getByLabel('상대 특성 가정').selectOption('torrent');
  await analysis.getByLabel('상대가 사용할 기술').selectOption('surf');
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('26~31 HP');
  await expect(analysis.getByRole('group', { name: '받는 피해' })).toContainText('3마리 보정 적용');

  await slotA.getByLabel('아군 A 기술 대상').selectOption('1');
  await expect(analysis.getByText('선택한 공격 대상 · 이상해꽃')).toBeVisible();
  await expect(analysis.getByText('26~31 HP', { exact: false })).toHaveCount(0);
  await analysis.getByLabel('상대 특성 가정').selectOption('overgrow');
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('110~132 HP');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
});
