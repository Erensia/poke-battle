import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { getDexCatalog } from '../src/engine/dex-catalog.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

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
  await page.getByLabel('포켓몬', { exact: true }).selectOption('charizard');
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
  await expect(page.getByRole('status')).toHaveText('검색 결과 520건');

  await page.goto('/moves/unknown-move');
  await expect(page.getByRole('heading', { name: '등록된 항목을 찾을 수 없습니다' })).toBeVisible();
  await page.getByRole('link', { name: '도감·기술 목록으로 돌아가기' }).click();
  await expect(page.getByRole('searchbox', { name: '기술 이름' })).toBeVisible();
});

test('M-D 공식 폼을 검색해 새 폼의 기술·특성·메가스톤을 지정한 샘플을 저장한다', async ({ page }) => {
  await page.goto('/dex?q=%23479');
  await expect(page.getByRole('status')).toHaveText('검색 결과 6건');
  await expect(page.locator('a[href="/dex/rotomwash"]')).toBeVisible();
  const search = page.getByRole('searchbox');
  await search.fill('Mewtwo');
  await expect(page.getByRole('status')).toHaveText('검색 결과 0건');
  await search.fill('ヒードラン');
  await page.getByRole('link', { name: /히드런/ }).click();
  await expect(page.getByText('메가히드런 · 히드런나이트')).toBeVisible();
  await page.getByRole('region', { name: /습득 기술/ }).getByRole('link', { name: /대지의힘/ }).click();
  await expect(page.getByRole('region', { name: /이 기술을 배우는 포켓몬/ }).getByRole('link', { name: /히드런/ })).toBeVisible();

  await page.goto('/samples');
  const form = page.getByLabel('포켓몬', { exact: true });
  await page.getByRole('searchbox', { name: '포켓몬 검색' }).fill('#485');
  await expect(form.locator('option')).toHaveCount(2);
  await form.selectOption('heatran');
  await page.getByLabel('샘플 이름').fill('히드런 연습');
  await page.getByLabel('특성').selectOption({ label: '타오르는불꽃' });
  await page.getByLabel('지닌물건').selectOption({ label: '히드런나이트' });
  await page.getByLabel('기술 1').selectOption({ label: '대지의힘' });
  await page.getByRole('button', { name: '샘플 저장' }).click();
  await expect(page.getByRole('status')).toHaveText('히드런 연습 샘플을 저장했습니다.');
  await page.reload();
  await page.getByRole('button', { name: '히드런 연습' }).click();
  await expect(form).toHaveValue('heatran');
  await expect(page.getByLabel('지닌물건')).toHaveValue('heatranite');
});

const representativeMoves = [
  { id: 'moonblast', action: 'new' },
  { id: 'protect', action: 'revise' },
  { id: 'flamethrower', action: 'keep' },
  { id: 'tripleaxel', action: 'new' },
];

for (const { id, action } of representativeMoves) {
  test(`${id}의 검증 문구와 카탈로그 정보를 두 경로에서 표시한다`, async ({ page }) => {
    const ledgerUrl = new URL('../docs/01_Phase/01_phase1.0/02_dex-move-descriptions/move-effect-verification.json', import.meta.url);
    const ledger = JSON.parse(readFileSync(ledgerUrl, 'utf8')) as {
      moves: { id: string; status: string; action: string; review: { text: string } }[];
    };
    registerChampions();
    const catalog = getDexCatalog();
    const record = ledger.moves.find(move => move.id === id)!;
    expect(record.status).toBe('verified');
    expect(record.action).toBe(action);
    const move = catalog.moves.find(move => move.id === id)!;
    const learners = catalog.forms.filter(form => form.moveIds.includes(id));
    const assertDetail = async () => {
      await expect(page.getByRole('heading', { name: move.names.ko, exact: true })).toBeVisible();
      await expect(page.locator('.dex-description span')).toHaveText(record.review.text);
      const facts = page.locator('.dex-facts dd');
      await expect(facts.nth(2)).toHaveText(String(move.power));
      await expect(facts.nth(3)).toHaveText(move.accuracy === true ? '명중 판정 없음' : `${move.accuracy}%`);
      await expect(facts.nth(4)).toHaveText(String(move.pp));
      const links = page.getByRole('region', { name: /이 기술을 배우는 포켓몬/ }).getByRole('link');
      await expect(links).toHaveCount(learners.length);
      const hrefs = await links.evaluateAll(elements => elements.map(el => el.getAttribute('href')).sort());
      expect(hrefs).toEqual(learners.map(form => `/dex/${form.id}`).sort());
    };
    await page.goto(`/moves/${id}`);
    await assertDetail();
    await page.goto(`/dex/${learners[0].id}`);
    await page.getByRole('region', { name: /습득 기술/ }).locator(`a[href="/moves/${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/moves/${id}$`));
    await assertDetail();
  });
}
