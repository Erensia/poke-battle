import { createHash } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { spriteCsp } from '../scripts/sprite-gate.mjs';
import { spriteBase, spriteRevision, type SpriteManifest } from '../src/sprites.ts';
import type { FieldView } from '../src/engine/battle.ts';
import type { MegaEvolution } from '../src/engine/battle-display.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX2sAAAAASUVORK5CYII=', 'base64');
const paths = {
  back: 'sprites/pokemon/back/991.png',
  front: 'sprites/pokemon/991.png',
  regional: 'sprites/pokemon/992.png',
  mega: 'sprites/pokemon/993.png',
  hidden: 'sprites/pokemon/994.png',
  listing: 'sprites/pokemon/995.png',
} as const;
const manifest: SpriteManifest = { revision: spriteRevision, entries: [
  { formId: 'raichu', orientation: 'back', path: paths.back },
  { formId: 'raichu', orientation: 'front', path: paths.front },
  { formId: 'raichualola', orientation: 'front', path: paths.regional },
  { formId: 'charizardmegay', orientation: 'front', path: paths.mega },
  { formId: 'zoroark', orientation: 'front', path: paths.hidden },
  { formId: 'heatran', orientation: 'front', path: paths.listing },
] };

declare global {
  interface Window {
    renderSpriteField(view: FieldView | null, evolution?: MegaEvolution): void;
    spriteDecodeGates: { src: string; settle: (success: boolean) => void }[];
  }
}

let server: ViteDevServer | undefined;
let fixtureOrigin: string;
test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    publicDir: false,
    cacheDir: 'node_modules/.vite-sprite-test',
    define: { __SPRITE_MANIFEST__: JSON.stringify(manifest) },
    optimizeDeps: { include: ['react', 'react-dom/client', '@pkmn/sim', '@pkmn/mods/champions', '@smogon/calc'] },
    server: { host: '127.0.0.1', port: 4174, strictPort: true, headers: { 'Content-Security-Policy': spriteCsp(manifest) } },
  });
  await server.listen();
  fixtureOrigin = 'http://127.0.0.1:4174';
});

test.afterAll(async () => { await server?.close(); });

function field({
  formId = 'raichu', rival = null, hp = 100, doubles = false, battleId = 'sprite-case',
}: { formId?: string | null; rival?: string | null; hp?: number; doubles?: boolean; battleId?: string } = {}): FieldView {
  const active = {
    required: true, moves: [], canSwitch: false, canMega: false,
    fighter: formId ? {
      formId, name: formId, types: ['Electric'], mega: formId === 'charizardmegay',
      hp, maxHp: 100, status: hp === 100 ? '' : 'brn',
      stats: { atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
    } : null,
  };
  return {
    format: doubles ? 'doubles' : 'singles', battleId, phase: 'actions', revision: 1, turn: 1,
    player: doubles ? [active, { ...active, fighter: null }] : [active],
    opponent: [
      rival ? { formId: rival, name: rival, mega: false, types: ['Electric'], hpPercent: 100, status: null, occupancy: 'active' } : null,
      ...(doubles ? [null] : []),
    ],
    bench: [], replacements: 0, result: null, log: [], megaEvolutions: [], effects: [],
  };
}

async function render(page: Page, view: FieldView | null, evolution?: MegaEvolution) {
  await page.evaluate(({ view, evolution }) => window.renderSpriteField(view, evolution), { view, evolution });
}

async function network(page: Page, run: TestInfo, broken: readonly string[] = []) {
  const requests: { path: string; referer?: string }[] = [];
  const responses: { url: string; status: number; redirected: boolean }[] = [];
  page.on('response', response => {
    if (response.url().startsWith(spriteBase)) responses.push({
      url: response.url(), status: response.status(), redirected: response.request().redirectedFrom() !== null,
    });
  });
  await page.route('https://raw.githubusercontent.com/**', async route => {
    const request = route.request();
    const path = request.url().slice(spriteBase.length);
    requests.push({ path, referer: request.headers().referer });
    if (!request.url().startsWith(spriteBase) || !manifest.entries.some(entry => entry.path === path)) {
      await route.abort();
    } else if (broken.includes(path)) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: 'broken test image' });
    } else {
      await route.fulfill({ status: 200, contentType: 'image/png', body: png });
    }
  });
  return {
    paths: () => requests.map(entry => entry.path),
    async record() {
      expect(requests.every(({ referer }) => referer === undefined)).toBe(true);
      await run.attach('sprite-network', { body: JSON.stringify({
        manifestSha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), requests, responses,
      }, null, 2), contentType: 'application/json' });
    },
  };
}

async function openField(page: Page, hold: readonly string[] = []) {
  await page.addInitScript(paths => {
    window.spriteDecodeGates = [];
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!paths.some(path => this.src.endsWith('/' + path))) return decode.call(this);
      return new Promise((resolve, reject) => {
        window.spriteDecodeGates.push({ src: this.src, settle: success => success ? resolve() : reject(new Error('decode')) });
      });
    };
  }, [...hold]);
  await page.goto(fixtureOrigin + '/tests/fixtures/sprite-field.html');
}
const image = (page: Page) => page.locator('.field-player .sprite-image');
const awaitGates = (page: Page, count: number) => expect.poll(() => page.evaluate(() => window.spriteDecodeGates.length)).toBe(count);
const release = (page: Page, index: number, success = true) => page.evaluate(({ index, success }) => window.spriteDecodeGates[index].settle(success), { index, success });

test('P2-02-03 디코딩 전에는 아이콘이고 3초 제한 뒤 같은 폼의 앞면으로 진행한다', async ({ page }, run) => {
  const net = await network(page, run);
  await openField(page, [paths.back, paths.front]);
  const started = Date.now();
  await render(page, field());
  await awaitGates(page, 1);
  await expect(image(page)).toHaveAttribute('data-ready', 'false');
  await render(page, field({ hp: 93 }));
  await expect(page.getByText('HP 93/100 화상', { exact: true })).toBeVisible();
  expect(net.paths()).toEqual([paths.back]);
  await awaitGates(page, 2);
  expect(Date.now() - started).toBeGreaterThanOrEqual(2900);
  await release(page, 0);
  await expect(image(page)).toHaveAttribute('data-ready', 'false');
  await release(page, 1);
  await expect(image(page)).toHaveAttribute('data-ready', 'true');
  await render(page, field({ hp: 72 }));
  await expect(page.getByText('HP 72/100 화상', { exact: true })).toBeVisible();
  expect(net.paths()).toEqual([paths.back, paths.front]);
  await net.record();
});

test('P2-02-03 A→B→A와 빈 슬롯·이탈은 폐기한 디코딩 결과를 적용하지 않는다', async ({ page }, run) => {
  const net = await network(page, run);
  await openField(page, [paths.back, paths.regional]);
  await render(page, field());
  await awaitGates(page, 1);
  await render(page, field({ formId: 'raichualola' }));
  await awaitGates(page, 2);
  await render(page, field());
  await awaitGates(page, 3);
  await release(page, 0);
  await release(page, 1, false);
  await expect(image(page)).toHaveAttribute('data-ready', 'false');
  await release(page, 2);
  await expect(image(page)).toHaveAttribute('data-ready', 'true');
  await render(page, field({ formId: 'raichualola' }));
  await awaitGates(page, 4);
  await render(page, field({ formId: null }));
  await expect(page.getByRole('group', { name: '아군', exact: true }).getByText('빈 자리')).toBeVisible();
  await release(page, 3);
  await expect(image(page)).toHaveCount(0);
  await render(page, field());
  await awaitGates(page, 5);
  await render(page, null);
  await expect(page.getByText('필드 종료')).toBeVisible();
  await release(page, 4, false);
  expect(await page.evaluate(() => window.spriteDecodeGates.map(gate => gate.src))).toEqual(
    [paths.back, paths.regional, paths.back, paths.regional, paths.back].map(path => spriteBase + path),
  );
  expect(net.paths()).toEqual([paths.back, paths.regional]);
  await net.record();
});

test('P2-02-03 손상된 양방향 후보는 아이콘으로 끝나고 미승인 폼은 요청하지 않는다', async ({ page }, run) => {
  const net = await network(page, run, [paths.back, paths.front]);
  await openField(page);
  await render(page, field());
  await expect.poll(net.paths).toEqual([paths.back, paths.front]);
  await expect(image(page)).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'raichu 폼 아이콘' })).toBeVisible();
  await render(page, field({ formId: 'gengar' }));
  await expect(page.getByRole('img', { name: 'gengar 폼 아이콘' })).toBeVisible();
  expect(net.paths()).toEqual([paths.back, paths.front]);
  await net.record();
});

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test('P2-02-04 공개 폼·전환과 고정 영역 ' + viewport.width, async ({ page }, run) => {
    await page.setViewportSize(viewport);
    const net = await network(page, run);
    await openField(page, [paths.regional]);
    await render(page, field({ formId: 'raichualola', rival: 'raichu', doubles: true }));
    await awaitGates(page, 1);
    const boxes = () => page.locator('.field-portrait').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    const loading = await boxes();
    await release(page, 0);
    await expect(image(page)).toHaveAttribute('data-ready', 'true');
    expect(await boxes()).toEqual(loading);
    const before = net.paths();
    expect(before.sort()).toEqual([paths.front, paths.regional].sort());
    const form = { formId: 'charizardmegay', name: '메가리자몽Y', types: ['Fire'], mega: true };
    await render(page, field({ formId: 'raichualola', rival: 'raichu', doubles: true }), { side: 'opponent', position: 0, form });
    await expect(page.locator('[data-reveal=true]')).toHaveCount(1);
    expect(net.paths()).not.toContain(paths.mega);
    await render(page, field({ formId: 'raichualola', rival: 'charizardmegay', doubles: true }));
    await expect(page.locator('.field-opponent .sprite-image')).toHaveAttribute('data-ready', 'true');
    await render(page, field({ formId: 'raichualola', rival: 'zoroark', doubles: true }));
    await expect(page.locator('.field-opponent .sprite-image')).toHaveAttribute('src', spriteBase + paths.hidden);
    expect(net.paths().slice(2)).toEqual([paths.mega, paths.hidden]);
    await run.attach('portrait-boxes', { body: JSON.stringify({ viewport, loading, last: await boxes() }, null, 2), contentType: 'application/json' });
    await run.attach('sprite-field', { body: await page.locator('.field').screenshot(), contentType: 'image/png' });
    await net.record();
  });
}

test('P2-02-03 도감의 가시 영역과 검색 교체가 요청 범위를 정한다', async ({ page }, run) => {
  const net = await network(page, run);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(fixtureOrigin + '/dex');
  const heatran = page.getByRole('link', { name: /히드런/ });
  await expect(heatran).toHaveCount(1);
  expect(net.paths()).not.toContain(paths.listing);
  await heatran.scrollIntoViewIfNeeded();
  await expect(heatran.locator('img')).toHaveAttribute('data-ready', 'true');
  const search = page.getByRole('searchbox');
  await search.fill('라이츄');
  await expect(page.getByRole('status')).toContainText('검색 결과 2건');
  const regional = page.getByRole('link', { name: /라이츄 \(알로라의 모습\)/ });
  await regional.scrollIntoViewIfNeeded();
  await expect(regional.locator('img')).toHaveAttribute('data-ready', 'true');
  const count = net.paths().length;
  await search.fill('#26');
  await expect(page.getByRole('status')).toContainText('검색 결과 2건');
  expect(net.paths()).toHaveLength(count);
  await search.fill('히드런');
  await expect(page.getByRole('status')).toContainText('검색 결과 1건');
  await expect(page.getByRole('link', { name: /히드런/ }).locator('img')).toHaveAttribute('data-ready', 'true');
  await net.record();
});

test('P2-02-03 샘플 폼과 파티는 저장된 복사본의 앞면을 표시한다', async ({ page }, run) => {
  const net = await network(page, run);
  await page.goto(fixtureOrigin + '/samples');
  await page.getByRole('button', { name: '새 샘플', exact: true }).click();
  await page.getByLabel('샘플 이름').fill('폼 표시 검증');
  const choice = page.getByLabel('포켓몬', { exact: true });
  await choice.selectOption('raichualola');
  await expect(page.locator('.sample-form-choice img')).toHaveAttribute('src', spriteBase + paths.regional);
  await choice.selectOption('raichu');
  await expect(page.locator('.sample-form-choice img')).toHaveAttribute('data-ready', 'true');
  await page.getByLabel('특성', { exact: true }).selectOption('static');
  await page.getByLabel('기술 1', { exact: true }).selectOption('thunderbolt');
  await page.getByRole('button', { name: '샘플 저장' }).click();
  await expect(page.getByRole('status')).toContainText('샘플을 저장했습니다');
  await page.goto(fixtureOrigin + '/parties');
  await page.getByLabel('파티 이름').fill('복사본 표시 검증');
  await page.getByLabel('추가할 샘플').selectOption({ label: '폼 표시 검증 · 라이츄' });
  await page.getByRole('button', { name: '슬롯에 추가' }).click();
  await page.getByRole('button', { name: '파티 저장' }).click();
  await expect(page.getByRole('status')).toContainText('파티를 저장했습니다');
  await page.goto(fixtureOrigin + '/samples');
  await page.getByRole('button', { name: '폼 표시 검증', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '샘플 삭제' }).click();
  await expect(page.getByRole('status')).toContainText('샘플을 삭제했습니다');
  await page.goto(fixtureOrigin + '/parties');
  await page.getByRole('button', { name: '복사본 표시 검증', exact: true }).click();
  await expect(page.getByText(/원본 샘플을 찾을 수 없습니다/)).toBeVisible();
  await expect(page.locator('.party-slot-name img')).toHaveAttribute('src', spriteBase + paths.front);
  await expect(page.locator('.party-slot-name img')).toHaveAttribute('data-ready', 'true');
  await net.record();
});

test('P2-02-02 실제 빈 목록과 CSP 및 출처 직접 진입을 확인한다', async ({ page, request }, run) => {
  const spriteRequests: string[] = [];
  const imageRequests: string[] = [];
  page.on('request', item => { if (item.resourceType() === 'image') imageRequests.push(item.url()); });
  await page.route('https://raw.githubusercontent.com/**', route => {
    spriteRequests.push(route.request().url());
    return route.abort();
  });
  const manifestResponse = await request.get('/sprite-manifest.json');
  expect(await manifestResponse.json()).toEqual({ revision: spriteRevision, entries: [] });
  for (const path of ['/dex?q=라이츄', '/dex/raichu', '/samples', '/parties', '/battle/setup', '/sources']) {
    const response = await page.goto(path);
    expect(response?.headers()['content-security-policy']).toBe("img-src 'self'");
    await expect(page.locator('main h1')).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: '출처 및 권리 안내' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '권리 문의' })).toBeVisible();
  for (const path of ['/licenses/pokeapi.txt', '/licenses/battle-libraries.txt']) expect((await request.get(path)).ok()).toBe(true);
  const blocked = await page.evaluate(url => new Promise<boolean>(resolve => {
    const img = new Image();
    img.onload = () => resolve(false);
    img.onerror = () => resolve(true);
    img.src = url;
  }), spriteBase + paths.front);
  expect(blocked).toBe(true);
  expect(spriteRequests).toEqual([]);
  await run.attach('empty-list-network', { body: JSON.stringify({
    manifestSha256: createHash('sha256').update(await manifestResponse.body()).digest('hex'), spriteRequests, imageRequests, cspBlocked: blocked,
  }, null, 2), contentType: 'application/json' });
});
