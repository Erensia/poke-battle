import { expect, test, type Locator } from '@playwright/test';
import vercel from '../vercel.json' with { type: 'json' };

async function selectLeads(battle: Locator, names: string[]) {
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of names) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
}

test('공개용 화면 경로를 리라이트하고 프로덕션 빌드에서 하위 화면과 정적 파일을 불러온다', async ({ page, request }) => {
  const screens = ['/battle/setup', '/battle/play', '/battle/result', '/samples', '/parties', '/sources', '/dex', '/dex/:formId', '/moves/:moveId'];
  expect(vercel).toMatchObject({ framework: 'vite', installCommand: 'npm ci', buildCommand: 'npm run build', outputDirectory: 'dist' });
  expect(vercel.git.deploymentEnabled['data/phase-2.0-pokemon-sprites']).toBe(false);
  expect(vercel.rewrites).toEqual(screens.map(source => ({ source, destination: '/index.html' })));

  const worker = page.waitForEvent('worker');
  await page.goto('/dex/heatran');
  await expect(page.getByRole('heading', { name: '히드런', exact: true })).toBeVisible();
  const bundle = await request.get((await worker).url());
  expect(bundle.status()).toBe(200);
  expect(bundle.headers()['content-type']).toMatch(/javascript/);

  const license = await request.get('/licenses/pokeapi.txt');
  expect(license.status()).toBe(200);
  expect(license.headers()['content-type']).toMatch(/^text\/plain/);
  const missing = await request.get('/assets/test-missing.js', { headers: { accept: 'application/javascript' } });
  expect(missing.status()).toBe(404);

  await page.goto('/moves/earthpower');
  await expect(page.getByRole('heading', { name: '대지의힘', exact: true })).toBeVisible();
});

test('세션 없이 진행·결과 주소로 접속하면 준비 화면과 쿼리 조건이 복원된다', async ({ page }) => {
  const query = '?mode=rank&format=doubles&party=sample-party';
  for (const path of ['/battle/play', '/battle/result']) {
    await page.goto(`${path}${query}`);
    await expect(page).toHaveURL(url => url.pathname === '/battle/setup' && url.search === query);
    await expect(page.getByRole('region', { name: '더블배틀', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '랭크 연습', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
});

test('진행 중 새로고침하면 같은 랭크 경기를 재개하고 결과를 저장한 뒤 준비 주소로 돌아온다', async ({ page }) => {
  const query = '?mode=rank&format=doubles';
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`/battle/setup${query}`);
  const battle = page.getByRole('region', { name: '더블배틀', exact: true });
  const picks = ['리자몽', '라이츄', '망나뇽', '팬텀'];

  await battle.getByRole('button', { name: '랭크 선출 준비' }).click();
  await expect(page).toHaveURL(url => url.pathname === '/battle/setup' && url.search === query);
  await selectLeads(battle, picks);
  await expect(page).toHaveURL(url => url.pathname === '/battle/play' && url.search === query);
  await page.reload();
  await expect(page).toHaveURL(url => url.pathname === '/battle/setup' && url.search === query);
  await expect(battle.getByText('현재 레이팅 1000', { exact: true })).toBeVisible();
  await battle.getByRole('button', { name: '랭크 경기 이어하기' }).click();
  await selectLeads(battle, picks);
  await battle.getByRole('button', { name: '기권', exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === '/battle/result' && url.search === query);
  await expect(battle.getByText('레이팅 1000 → 984 (-16) · 저장 완료')).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(url => url.pathname === '/battle/setup' && url.search === query);
  await expect(battle.getByText('현재 레이팅 984', { exact: true })).toBeVisible();
});

test('단판 연습에서 다른 화면으로 이동하기 전에 진행 중인 경기를 알린다', async ({ page }) => {
  await page.goto('/battle/setup');
  const battle = page.getByRole('region', { name: '싱글배틀', exact: true });
  await battle.getByRole('button', { name: '선출 준비' }).click();
  await selectLeads(battle, ['리자몽', '라이츄', '망나뇽']);

  const dex = page.getByRole('navigation').getByRole('link', { name: '도감·기술' });
  const warning = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss();
    expect(dialog.type()).toBe('beforeunload');
  });
  await Promise.all([warning, dex.click()]);
  await expect(page).toHaveURL(/\/battle\/play$/);
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();

  page.once('dialog', dialog => dialog.accept());
  await dex.click();
  await expect(page).toHaveURL(/\/dex$/);
});

test('IR-03 진행 중인 배틀에서 출처 안내 이탈 확인을 적용한다', async ({ page }) => {
  await page.goto('/battle/setup');
  const battle = page.getByRole('region', { name: '싱글배틀', exact: true });
  await battle.getByRole('button', { name: '선출 준비' }).click();
  await selectLeads(battle, ['리자몽', '라이츄', '피카츄']);
  const sources = page.getByRole('link', { name: '출처 및 권리 안내', exact: true });
  const denied = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
  });
  await Promise.all([denied, sources.click()]);
  await expect(page).toHaveURL(/\/battle\/play$/);
  page.once('dialog', dialog => dialog.accept());
  await sources.click();
  await expect(page).toHaveURL(/\/sources$/);
  await expect(page.getByRole('heading', { name: '출처 및 권리 안내' })).toBeVisible();
});
