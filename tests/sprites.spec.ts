import { createHash } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { readSpriteSurvey, spriteCsp } from '../scripts/sprite-gate.mjs';
import { spriteBase, spriteKey, spriteRevision, type SpriteManifest } from '../src/sprites.ts';
import type { FieldView } from '../src/engine/battle.ts';
import type { MegaEvolution } from '../src/engine/battle-display.ts';
import { fixtureTeams } from '../src/engine/fixtures.ts';
import { createIllusionBattles, publicBattleView } from './fixtures/illusion-battles.ts';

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
    spriteTime?: number;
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

async function holdDecodes(page: Page, hold: readonly string[]) {
  await page.addInitScript(paths => {
    window.spriteDecodeGates = [];
    const now = performance.now.bind(performance);
    performance.now = () => window.spriteTime ?? now();
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!paths.some(path => this.src.endsWith('/' + path))) return decode.call(this);
      return new Promise((resolve, reject) => {
        window.spriteDecodeGates.push({ src: this.src, settle: success => success ? resolve() : reject(new Error('decode')) });
      });
    };
  }, [...hold]);
}

async function openField(page: Page, hold: readonly string[] = []) {
  await holdDecodes(page, hold);
  await page.goto(fixtureOrigin + '/tests/fixtures/sprite-field.html');
}
const image = (page: Page) => page.locator('.field-player .sprite-image');
const awaitGates = (page: Page, count: number) => expect.poll(() => page.evaluate(() => window.spriteDecodeGates.length)).toBe(count);
const release = (page: Page, index: number, success = true) => page.evaluate(({ index, success }) => window.spriteDecodeGates[index].settle(success), { index, success });

async function attach(run: TestInfo, name: string, data: unknown) {
  await run.attach(name, { body: JSON.stringify(data, null, 2), contentType: 'application/json' });
}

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

test('IR-03 2999/3000ms 디코딩 경계, 현재 세대 거부와 늦은 성공의 역순', async ({ page }, run) => {
  const net = await network(page, run);
  await openField(page, [paths.back, paths.front]);
  await page.evaluate(() => { window.spriteTime = 0; });
  await render(page, field());
  await awaitGates(page, 1);
  await page.evaluate(() => { window.spriteTime = 2999; window.spriteDecodeGates[0].settle(true); });
  await expect(image(page)).toHaveAttribute('data-ready', 'true');
  await expect(image(page)).toHaveAttribute('src', spriteBase + paths.back);
  const initial = net.paths();
  expect(initial).toEqual([paths.back]);

  await page.evaluate(() => { window.spriteTime = 0; });
  await render(page, field({ battleId: 'boundary' }));
  await awaitGates(page, 2);
  await page.evaluate(() => { window.spriteTime = 3000; window.spriteDecodeGates[1].settle(true); });
  await awaitGates(page, 3);
  await expect(image(page)).toHaveAttribute('src', spriteBase + paths.front);
  await release(page, 2);
  await expect(image(page)).toHaveAttribute('data-ready', 'true');

  await page.evaluate(() => { window.spriteTime = 0; });
  await render(page, field({ battleId: 'reject' }));
  await awaitGates(page, 4);
  await release(page, 3, false);
  await awaitGates(page, 5);
  await release(page, 4, false);
  await expect(image(page)).toHaveCount(0);

  await page.evaluate(() => { window.spriteTime = 0; });
  await render(page, field({ battleId: 'reverse' }));
  await awaitGates(page, 6);
  await awaitGates(page, 7);
  await release(page, 6);
  await expect(image(page)).toHaveAttribute('data-ready', 'true');
  await release(page, 5);
  await expect(image(page)).toHaveAttribute('src', spriteBase + paths.front);
  await expect(image(page)).toHaveAttribute('data-ready', 'true');
  await attach(run, 'sprite-decode-boundaries', { acceptedMs: 2999, rejectedMs: 3000, currentDecodeFailure: true, frontSucceededBeforeLateBack: true });
  await net.record();
});

test('IR-03 서로 다른 실제 일루전 경기의 공개 필드·접근성·요청을 비교한다', async ({ browser }, run) => {
  const [disguised, ordinary] = createIllusionBattles(fixtureTeams().player.slice(0, 4));
  const views = [publicBattleView(disguised), publicBattleView(ordinary)];
  expect(disguised.p2.active[0].species.id).toBe('zoroark');
  expect(ordinary.p2.active[0].species.id).toBe('raichu');
  expect(views.map(view => view.opponent[0]?.formId)).toEqual(['raichu', 'raichu']);
  const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 360, height: 740 } })));
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    const observed = await Promise.all(pages.map(async (page, index) => {
      const net = await network(page, run);
      await openField(page);
      await render(page, views[index]);
      const field = page.locator('.field');
      await expect(field.locator('.field-opponent .sprite-image[data-ready=true]')).toHaveCount(1);
      const before = { html: await field.innerHTML(), ax: await field.ariaSnapshot(), requests: net.paths() };
      const screenshot = await field.screenshot({ animations: 'disabled' });
      return { page, net, before, screenshot };
    }));
    expect(observed[0].before).toEqual(observed[1].before);
    expect(observed[0].screenshot).toEqual(observed[1].screenshot);
    expect(observed[0].before.requests).not.toContain(paths.hidden);
    const hidden = disguised.p2.active[0];
    disguised.singleEvent('End', disguised.dex.abilities.get('illusion'), hidden.abilityState, hidden);
    await render(observed[0].page, publicBattleView(disguised));
    await expect(observed[0].page.locator('.field-opponent .sprite-image[src$="994.png"][data-ready=true]')).toHaveCount(1);
    expect(observed[0].net.paths().slice(observed[0].before.requests.length)).toEqual([paths.hidden]);
    expect(observed[1].net.paths()).toEqual(observed[1].before.requests);
    await attach(run, 'real-illusion-browser-pair', {
      publicDomEqual: true, accessibilityEqual: true, pixelsEqual: true,
      before: observed.map(entry => entry.before.requests), after: observed.map(entry => entry.net.paths()),
    });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    disguised.destroy();
    ordinary.destroy();
  }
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
  await expect(page.locator('.field-player .form-emblem[aria-hidden=true]')).toBeVisible();
  await expect(page.getByText('raichu', { exact: true })).toBeVisible();
  await render(page, field({ formId: 'gengar' }));
  await expect(page.locator('.field-player .form-emblem[aria-hidden=true]')).toBeVisible();
  await expect(page.getByText('gengar', { exact: true })).toBeVisible();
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

  test('IR-03 싱글·더블 이미지 실패와 제한 경계의 고정 영역 ' + viewport.width, async ({ page }, run) => {
    await page.setViewportSize(viewport);
    const net = await network(page, run, [paths.regional]);
    await openField(page, [paths.front]);
    const samples = [];
    for (const doubles of [false, true]) {
      await page.evaluate(() => { window.spriteTime = 0; });
      await render(page, field({ doubles, battleId: doubles ? 'double-sizing' : 'single-sizing', formId: 'raichualola', rival: 'raichu' }));
      const gate = doubles ? 1 : 0;
      await awaitGates(page, gate + 1);
      const own = page.locator('.field-player .field-portrait').first();
      const rival = page.locator('.field-opponent .field-portrait').first();
      await expect(own.locator('img')).toHaveCount(0);
      await expect(own.locator('.form-emblem')).toBeVisible();
      await expect(rival.locator('img')).toHaveAttribute('data-ready', 'false');
      const boxes = [await own.boundingBox(), await rival.boundingBox()];
      await page.evaluate(index => {
        window.spriteTime = 3000;
        window.spriteDecodeGates[index].settle(true);
      }, gate);
      await expect(rival.locator('img')).toHaveCount(0);
      await expect(rival.locator('.form-emblem')).toBeVisible();
      expect([await own.boundingBox(), await rival.boundingBox()]).toEqual(boxes);
      await expect(page.locator('.field').getByRole('img')).toHaveCount(0);
      samples.push({ doubles, boxes, failure: 'body', timeoutMs: 3000 });
    }
    await attach(run, 'battle-failure-rectangles', { viewport, samples });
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

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test('IR-03 샘플·파티·도감의 지연 중 조작과 고정 영역 ' + viewport.width, async ({ page }, run) => {
    await page.setViewportSize(viewport);
    const net = await network(page, run);
    await holdDecodes(page, [paths.front]);
    const measured: Record<string, unknown> = {};
    await page.goto(fixtureOrigin + '/samples');
    await page.getByRole('button', { name: '새 샘플', exact: true }).click();
    await page.getByLabel('샘플 이름').fill('지연 중 저장');
    await page.getByLabel('포켓몬', { exact: true }).selectOption('raichu');
    await page.getByLabel('기술 1', { exact: true }).selectOption('thunderbolt');
    await awaitGates(page, 1);
    const sample = page.locator('.sample-form-choice .sprite-portrait');
    const sampleStart = Date.now();
    await page.getByRole('button', { name: '샘플 저장' }).click();
    await expect(page.getByRole('status')).toContainText('샘플을 저장했습니다');
    const sampleMs = Date.now() - sampleStart;
    await expect(sample.locator('img')).toHaveAttribute('data-ready', 'false');
    const sampleBefore = await sample.boundingBox();
    await release(page, 0);
    await expect(sample.locator('img')).toHaveAttribute('data-ready', 'true');
    expect(await sample.boundingBox()).toEqual(sampleBefore);
    measured.sample = { box: sampleBefore, saveWhileDecodingMs: sampleMs };

    await page.goto(fixtureOrigin + '/parties');
    await page.getByLabel('파티 이름').fill('지연 중 편성');
    await page.getByLabel('추가할 샘플').selectOption({ label: '지연 중 저장 · 라이츄' });
    await page.getByRole('button', { name: '슬롯에 추가' }).click();
    const slot = page.locator('.party-slot-name .sprite-portrait');
    await awaitGates(page, 1);
    const partyStart = Date.now();
    await page.getByRole('button', { name: '파티 저장' }).click();
    await expect(page.getByRole('status')).toContainText('파티를 저장했습니다');
    const partyMs = Date.now() - partyStart;
    await expect(slot.locator('img')).toHaveAttribute('data-ready', 'false');
    const partyBefore = await slot.boundingBox();
    await release(page, 0, false);
    await expect(slot.locator('img')).toHaveCount(0);
    await expect(slot.locator('.sprite-initial')).toBeVisible();
    expect(await slot.boundingBox()).toEqual(partyBefore);
    measured.party = { box: partyBefore, saveWhileDecodingMs: partyMs };

    await page.goto(fixtureOrigin + '/dex?q=라이츄');
    const result = page.locator('a[href="/dex/raichu"]');
    await expect(result.locator('img')).toHaveAttribute('data-ready', 'false');
    const detailStart = Date.now();
    await result.click();
    await expect(page.getByRole('heading', { name: '라이츄', exact: true })).toBeVisible();
    const detailMs = Date.now() - detailStart;
    await awaitGates(page, 1);
    const detail = page.locator('.dex-form-heading .sprite-portrait');
    await expect(detail.locator('img')).toHaveAttribute('data-ready', 'false');
    const detailBefore = await detail.boundingBox();
    await release(page, 0);
    await expect(detail.locator('img')).toHaveAttribute('data-ready', 'true');
    expect(await detail.boundingBox()).toEqual(detailBefore);
    await page.goBack();
    await expect(page.getByRole('searchbox')).toHaveValue('라이츄');
    measured.dex = { box: detailBefore, navigationWhileDecodingMs: detailMs };
    await attach(run, 'screen-rectangles-and-progress', { viewport, measured });
    await net.record();
  });
}

test('IR-03 도감에서 이미지 응답 보류 중 빠른 스크롤·검색·화면 이동을 계속 처리한다', async ({ page }, run) => {
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  const requests: string[] = [];
  const navigationTargets: string[] = [];
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('https://raw.githubusercontent.com/**', async route => {
    const url = route.request().url();
    requests.push(url);
    if (url.endsWith(paths.listing)) {
      await gate;
      // The document may have left while the test response was held.
      await route.fulfill({ contentType: 'image/png', body: png }).catch(() => {});
    } else if (manifest.entries.some(entry => url === spriteBase + entry.path)) {
      await route.fulfill({ contentType: 'image/png', body: png });
    } else {
      await route.abort();
    }
  });
  const elapsed: number[] = [];
  try {
    await page.goto(fixtureOrigin + '/dex');
    const heatran = page.getByRole('link', { name: /히드런/ });
    await expect(heatran).toHaveCount(1);
    expect(requests).not.toContain(spriteBase + paths.listing);
    await heatran.evaluate(node => node.scrollIntoView({ behavior: 'instant' }));
    await expect.poll(() => requests.includes(spriteBase + paths.listing)).toBe(true);
    await expect(heatran.locator('img')).toHaveAttribute('data-ready', 'false');
    const start = Date.now();
    await page.getByRole('searchbox').fill('라이츄');
    await expect(page.getByRole('status')).toContainText('검색 결과 2건');
    elapsed.push(Date.now() - start);
    const moveStarted = Date.now();
    await page.locator('a[href="/dex/raichu"]').click();
    await expect(page.getByRole('heading', { name: '라이츄', exact: true })).toBeVisible();
    elapsed.push(Date.now() - moveStarted);
    navigationTargets.push(new URL(page.url()).pathname);
    await page.goBack();
    await expect(page.getByRole('searchbox')).toHaveValue('라이츄');
    navigationTargets.push(new URL(page.url()).pathname);
  } finally {
    unblock();
  }
  expect(requests.filter(url => url.endsWith(paths.listing))).toHaveLength(1);
  const iconSearch = Date.now();
  await page.getByRole('searchbox').fill('피카츄');
  await expect(page.getByRole('status')).toContainText('검색 결과 1건');
  await expect(page.locator('a[href="/dex/pikachu"] .sprite-initial')).toBeVisible();
  await attach(run, 'held-image-library-navigation', { requests,
    elapsedMs: { heldImageSearch: elapsed[0], heldImageDetail: elapsed[1], iconOnlySearch: Date.now() - iconSearch },
    navigationTargets,
  });
});

test('IR-03 실제 배틀에서 스프라이트 디코딩 중 기술 조작을 계속한다', async ({ page }, run) => {
  const net = await network(page, run);
  await holdDecodes(page, [paths.back]);
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = 42;
        return array;
      }
      return random(array);
    };
  });
  await page.goto(fixtureOrigin + '/battle/setup');
  const battle = page.getByRole('region', { name: '싱글배틀' });
  await battle.getByRole('button', { name: '선출 준비' }).click();
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of ['라이츄', '리자몽', '피카츄']) await roster.getByRole('button', { name }).click();
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  await awaitGates(page, 1);
  const pending = page.getByRole('group', { name: '아군', exact: true }).locator('.sprite-image');
  await expect(pending).toHaveAttribute('data-ready', 'false');
  const moves = battle.getByRole('group', { name: '기술', exact: true });
  const started = Date.now();
  await moves.getByRole('button').first().click();
  await moves.getByRole('button', { name: '기술 확정' }).click();
  await expect(battle.getByText(/라이츄의 10만볼트/)).toBeVisible();
  await expect(battle).toHaveAttribute('aria-busy', 'false');
  await expect(pending).toHaveAttribute('data-ready', 'false');
  const turnMs = Date.now() - started;
  await release(page, 0);
  await expect(pending).toHaveAttribute('data-ready', 'true');
  await attach(run, 'turn-while-decoding', { action: '10만볼트', turnMs, spriteReadyAtActionResult: false });
  await net.record();
});

test('P2-02-02 배포 목록과 CSP 및 출처 직접 진입을 확인한다', async ({ page, request }, run) => {
  const spriteRequests: string[] = [];
  const manifestResponse = await request.get('/sprite-manifest.json');
  const published: SpriteManifest = await manifestResponse.json();
  const survey = await readSpriteSurvey(process.cwd());
  expect(published.revision).toBe(spriteRevision);
  expect(published.entries).toHaveLength(752);
  expect(new Map(published.entries.map(entry => [spriteKey(entry.formId, entry.orientation), entry.path])))
    .toEqual(new Map([...survey].map(([key, material]) => [key, material.path])));
  const allowed = new Set(published.entries.map(entry => spriteBase + entry.path));
  await page.route('https://raw.githubusercontent.com/**', route => {
    const image = route.request();
    expect(image.resourceType()).toBe('image');
    expect(image.headers().referer).toBeUndefined();
    expect(allowed.has(image.url())).toBe(true);
    spriteRequests.push(image.url());
    return route.fulfill({ contentType: 'image/png', body: png });
  });
  for (const path of ['/dex?q=라이츄', '/dex/raichu', '/samples', '/parties', '/battle/setup', '/sources']) {
    const response = await page.goto(path);
    expect(response?.headers()['content-security-policy']).toBe(spriteCsp(published));
    await expect(page.locator('main h1')).toBeVisible();
    if (path === '/dex/raichu') await expect(page.locator('.dex-form-heading img[data-ready=true]')).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: '출처 및 권리 안내' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '권리 문의' })).toBeVisible();
  await expect(page.getByText(/비공식 팬 프로젝트/)).toBeVisible();
  await expect(page.getByText(/Nintendo, Creatures Inc/)).toBeVisible();
  await expect(page.getByText(/카탈로그 버전 champions-md-pkmn-0.11.2/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'PokéAPI 스프라이트 출처' })).toBeVisible();
  await expect(page.getByRole('link', { name: '@pkmn/sim 및 @pkmn/mods', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '@smogon/calc', exact: true })).toBeVisible();
  await expect(page.getByText('권리 문의 채널이 확정되면 이 페이지에 게시합니다.')).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  for (const path of ['/licenses/pokeapi.txt', '/licenses/battle-libraries.txt']) expect((await request.get(path)).ok()).toBe(true);
  const blocked = await page.evaluate(url => new Promise<boolean>(resolve => {
    const img = new Image();
    img.onload = () => resolve(false);
    img.onerror = () => resolve(true);
    img.src = url;
  }), 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/26.png');
  expect(blocked).toBe(true);
  expect(spriteRequests).toContain(spriteBase + 'sprites/pokemon/26.png');
  await run.attach('published-sprite-network', { body: JSON.stringify({
    manifestSha256: createHash('sha256').update(await manifestResponse.body()).digest('hex'), spriteRequests, cspBlocked: blocked,
  }, null, 2), contentType: 'application/json' });
});

test('IR-03 제품 CSP에서 CSS·srcset·preload 이미지 시도를 차단하고 리소스 힌트가 없다', async ({ page, context }, run) => {
  const attempted: string[] = [];
  await context.route('https://raw.githubusercontent.com/**', route => {
    attempted.push(route.request().url());
    return route.abort();
  });
  await page.goto('/sources');
  await expect(page.getByRole('heading', { name: '출처 및 권리 안내' })).toBeVisible();
  await expect(page.locator('link[rel=preconnect], link[rel=dns-prefetch], link[rel=preload][as=image]')).toHaveCount(0);
  expect(attempted).toEqual([]);
  const blocked = await page.evaluate(async base => {
    async function probe(channel: string, create: (url: string) => HTMLElement) {
      const url = base + 'sprites/pokemon/991.png?' + channel;
      let element: HTMLElement;
      const violation = await new Promise<SecurityPolicyViolationEvent>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Missing image CSP violation: ' + channel)), 2000);
        function onViolation(event: SecurityPolicyViolationEvent) {
          if (event.blockedURI !== url) return;
          document.removeEventListener('securitypolicyviolation', onViolation);
          clearTimeout(timer);
          resolve(event);
        }
        document.addEventListener('securitypolicyviolation', onViolation);
        element = create(url);
        document.body.append(element);
      });
      element!.remove();
      return { channel, directive: violation.effectiveDirective, blocked: violation.blockedURI };
    }
    const css = await probe('css', url => {
      const span = document.createElement('span');
      span.style.backgroundImage = 'url(' + url + ')';
      span.textContent = 'CSP verification';
      return span;
    });
    const srcset = await probe('srcset', url => {
      const img = document.createElement('img');
      img.srcset = url + ' 1x';
      return img;
    });
    const preload = await probe('preload', url => {
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'image';
      link.href = url;
      return link;
    });
    return [css, srcset, preload];
  }, 'https://raw.githubusercontent.com/PokeAPI/sprites/master/');
  expect(blocked.map(event => event.directive)).toEqual(['img-src', 'img-src', 'img-src']);
  expect(blocked.map(event => new URL(event.blocked).origin)).toEqual(Array(3).fill('https://raw.githubusercontent.com'));
  expect(attempted).toEqual([]);
  await attach(run, 'csp-alternate-image-channels', { blocked, providerRouteCalls: attempted, initialHints: 0 });
});
