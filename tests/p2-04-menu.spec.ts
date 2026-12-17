import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, test, type Page, type TestInfo } from '@playwright/test';
import { copySample, newBuild, newRecord, normalizeBuildForSave, normalizeRecordName, type Party, type Sample } from '../src/builds.ts';
import type { EngineReply, EngineRequest } from '../src/engine/engine.worker.ts';
import { createEditorOperations, editorCopies, samePartyInput, sameSampleInput } from '../src/library-editor.ts';
import { spriteBase, type SpriteManifest } from '../src/sprites.ts';

const stores = ['samples', 'parties', 'modeProgress', 'appliedMatches'] as const;
const sampleName = 'P2-04 비교용 샘플';
const partyName = 'P2-04 비교용 파티';

declare global {
  interface Window { menuCommands: EngineRequest['command'][]; menuSyntheticDraw: boolean }
}

async function traceCommands(page: Page) {
  await page.addInitScript(() => {
    window.menuCommands = [];
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = 42;
        return array;
      }
      return random(array);
    };
    const syntheticReplies = new WeakMap<Worker, number>();
    const listener = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage')!;
    Object.defineProperty(Worker.prototype, 'onmessage', {
      ...listener,
      set(this: Worker, callback: Worker['onmessage']) {
        listener.set!.call(this, callback && ((event: MessageEvent<EngineReply>) => {
          const { id, response } = event.data;
          if (syntheticReplies.get(this) !== id || response.type !== 'battle' || response.view.phase !== 'finished') {
            callback.call(this, event);
            return;
          }
          syntheticReplies.delete(this);
          callback.call(this, new MessageEvent('message', {
            data: { id, response: { ...response, view: { ...response.view, result: 'draw' } } },
          }));
        }));
      },
    });
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (request: EngineRequest, options?: Transferable[]) {
      window.menuCommands.push(structuredClone(request.command));
      if (request.command.type === 'forfeit' && window.menuSyntheticDraw) {
        window.menuSyntheticDraw = false;
        syntheticReplies.set(this, request.id);
      }
      return send.call(this, request, options ?? []);
    };
  });
}

function data(run: TestInfo, name: string, value: unknown) {
  return writeFile(run.outputPath(name + '.json'), JSON.stringify(value, null, 2) + '\n');
}

async function screen(page: Page, run: TestInfo, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.screenshot({ path: run.outputPath(name + '.png'), animations: 'disabled' });
}

async function storage(page: Page) {
  return page.evaluate(async names => {
    const open = indexedDB.open('poke-battle');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onupgradeneeded = () => open.transaction?.abort();
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    try {
      const transaction = db.transaction(names, 'readonly');
      const values = await Promise.all(names.map(name => new Promise<Record<string, any>[]>((resolve, reject) => {
        const query = transaction.objectStore(name).getAll();
        query.onerror = () => reject(query.error);
        query.onsuccess = () => resolve(query.result);
      })));
      return { version: db.version, stores: [...db.objectStoreNames], samples: values[0],
        parties: values[1], progress: values[2], matches: values[3] };
    } finally {
      db.close();
    }
  }, [...stores]);
}

async function makeSample(page: Page, name = sampleName) {
  await page.goto('/samples');
  await page.getByRole('button', { name: '새 샘플', exact: true }).click();
  await page.getByLabel('샘플 이름', { exact: true }).fill(name);
  await page.getByLabel('포켓몬', { exact: true }).selectOption('charizard');
  await page.getByLabel('기술 1', { exact: true }).selectOption('flamethrower');
}

async function saveSample(page: Page, name = sampleName) {
  await page.getByRole('button', { name: '샘플 저장', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(name + ' 샘플을 저장했습니다.');
}

async function makeParty(page: Page, name = partyName) {
  await page.goto('/parties');
  await page.getByRole('button', { name: '새 파티', exact: true }).click();
  await page.getByLabel('파티 이름', { exact: true }).fill(name);
  await page.getByLabel('추가할 샘플').selectOption({ label: sampleName + ' · 리자몽' });
  await page.getByRole('button', { name: '슬롯에 추가', exact: true }).click();
  await saveParty(page, name);
}

async function saveParty(page: Page, name = partyName) {
  await page.getByRole('button', { name: '파티 저장', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(name + ' 파티를 저장했습니다.');
}

test('P2-04-02·03 중첩 변경, 저장 입력과 독립 기준, 오래된 작업의 완료·실패·정리', async ({}, run) => {
  const sample: Sample = {
    ...newRecord(), name: ' 테스트 ', build: { ...newBuild(), moveIds: ['', 'flamethrower', 'airslash'] },
    labels: { form: '리자몽', ability: '맹화', nature: '노력', item: '', moves: ['화염방사', '에어슬래시'] },
  };
  const copies = editorCopies(sample);
  const submitted = structuredClone(copies.draft);
  submitted.name = normalizeRecordName(submitted.name);
  submitted.build = normalizeBuildForSave(submitted.build);
  expect(sameSampleInput(copies.baseline, submitted)).toBe(true);
  expect(copies.draft.build.statPoints).not.toBe(copies.baseline.build.statPoints);
  expect(copies.draft.build.moveIds).not.toBe(copies.baseline.build.moveIds);
  copies.draft.build.statPoints.hp = 10;
  copies.draft.build.moveIds.reverse();
  expect(sameSampleInput(copies.baseline, copies.draft)).toBe(false);
  expect(sample.build.statPoints.hp).toBe(0);
  expect(copies.baseline.build.moveIds).toEqual(['', 'flamethrower', 'airslash']);
  copies.draft.build.statPoints.hp = 0;
  copies.draft.build.moveIds.reverse();
  expect(sameSampleInput(copies.baseline, copies.draft)).toBe(true);
  copies.draft.name = '테 스 트';
  expect(sameSampleInput(copies.baseline, copies.draft)).toBe(false);

  const party: Party = { ...newRecord(), slots: [copySample(sample), copySample(sample)] };
  const partyCopies = editorCopies(party);
  expect(partyCopies.draft.slots).not.toBe(partyCopies.baseline.slots);
  partyCopies.draft.slots.reverse();
  expect(samePartyInput(partyCopies.draft, partyCopies.baseline)).toBe(false);
  partyCopies.draft.slots.reverse();
  partyCopies.draft.slots[0].labels.moves[0] = '달라진 기술';
  expect(partyCopies.baseline.slots[0].labels.moves[0]).toBe('화염방사');
  expect(samePartyInput(partyCopies.draft, partyCopies.baseline)).toBe(false);
  partyCopies.draft.slots[0].labels.moves[0] = '화염방사';
  expect(samePartyInput(partyCopies.draft, partyCopies.baseline)).toBe(true);

  const operations = createEditorOperations();
  const delayed = operations.begin()!;
  expect(operations.begin()).toBeUndefined();
  operations.openContext();
  const current = operations.begin()!;
  const effects: string[] = [];
  if (delayed.isCurrent()) effects.push('완료');
  if (delayed.isCurrent()) effects.push('실패');
  if (delayed.finish()) effects.push('정리');
  expect(effects).toEqual([]);
  expect(current.isCurrent()).toBe(true);
  expect(current.finish()).toBe(true);
  expect(current.finish()).toBe(false);
  await data(run, 'editor-contract', { nestedCopies: true, undo: true, requestNormalization: submitted.build.moveIds,
    staleEffects: effects, currentOperationFinished: true });
});

test('P2-04-02 샘플 입력을 실제 저장값과 대조하고 변경·원복 및 마지막 저장을 구별한다', async ({ page }, run) => {
  await traceCommands(page);
  await makeSample(page, '  ' + sampleName + '  ');
  await expect(page.getByText('신규 작성 · 저장 전')).toBeVisible();
  await saveSample(page);
  const first = await storage(page);
  const validation = (await page.evaluate(() => window.menuCommands)).findLast(command => command.type === 'validate-build');
  expect(validation?.build).toEqual(first.samples[0].build);
  expect(first.samples[0]).toMatchObject({ name: sampleName, revision: 1 });
  await expect(page.getByText('저장본과 동일')).toBeVisible();

  const technique1 = page.getByLabel('기술 1', { exact: true });
  const technique2 = page.getByLabel('기술 2', { exact: true });
  await technique1.selectOption('');
  await technique2.selectOption('flamethrower');
  await expect(page.getByText('저장본과 동일')).toBeVisible();
  await page.getByLabel('샘플 이름', { exact: true }).fill(sampleName + ' 편집');
  await page.getByRole('spinbutton', { name: 'HP', exact: true }).fill('15');
  await expect(page.getByText('미저장 변경')).toBeVisible();
  await expect(page.getByText('마지막 저장 · ' + sampleName)).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await screen(page, run, 'sample-unsaved');
  await page.getByLabel('샘플 이름', { exact: true }).fill(sampleName);
  await page.getByRole('spinbutton', { name: 'HP', exact: true }).fill('0');
  await expect(page.getByText('저장본과 동일')).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await saveSample(page);
  await expect(technique1).toHaveValue('flamethrower');
  await expect(technique2).toHaveValue('');
  const saved = await storage(page);
  expect(saved.samples[0]).toMatchObject({ id: first.samples[0].id, name: sampleName, revision: 2 });
  await data(run, 'sample-edit', { validation, first: first.samples[0], saved: saved.samples[0] });
});

test('P2-04-03 파티 복사본, 원본 갱신, 슬롯 초점과 다른 탭의 최신 저장을 보존한다', async ({ page, context }, run) => {
  await makeSample(page);
  await saveSample(page);
  await makeParty(page);
  const before = (await storage(page)).parties[0];
  const other = await context.newPage();
  await other.goto('/samples');
  await other.getByRole('button', { name: sampleName, exact: true }).click();
  await other.getByLabel('샘플 이름').fill(sampleName + ' 최신');
  await saveSample(other, sampleName + ' 최신');
  await page.getByRole('button', { name: '목록 새로고침', exact: true }).click();
  await expect(page.getByText('원본 변경 · 저장된 복사본')).toBeVisible();
  await expect(page.getByText('저장본과 동일')).toBeVisible();
  expect((await storage(page)).parties[0]).toEqual(before);
  await page.getByRole('button', { name: '1번 슬롯 원본에서 갱신' }).click();
  await expect(page.locator('[data-slot-heading]')).toBeFocused();
  await expect(page.getByText('미저장 변경')).toBeVisible();
  await page.getByRole('button', { name: partyName, exact: true }).click();
  await expect(page.getByRole('heading', { name: '파티 편집' })).toBeFocused();
  await expect(page.getByText('저장본과 동일')).toBeVisible();

  await other.goto('/parties');
  await other.getByRole('button', { name: partyName, exact: true }).click();
  await other.getByLabel('파티 이름').fill(partyName + ' 최신');
  await saveParty(other, partyName + ' 최신');
  await page.getByLabel('파티 이름').fill(partyName + ' 내 초안');
  await page.getByRole('button', { name: '파티 저장', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('다른 탭에서 이 항목을 수정하거나 삭제했습니다.');
  await expect(page.getByLabel('파티 이름')).toHaveValue(partyName + ' 내 초안');
  await expect(page.getByText('미저장 변경')).toBeVisible();
  await page.getByRole('button', { name: '목록 새로고침', exact: true }).click();
  await expect(page.getByRole('button', { name: partyName + ' 최신', exact: true })).toBeVisible();
  await expect(page.getByLabel('파티 이름')).toHaveValue(partyName + ' 내 초안');
  const after = (await storage(page)).parties[0];
  expect(after).toMatchObject({ id: before.id, name: partyName + ' 최신', revision: before.revision + 1, slots: before.slots });
  await data(run, 'party-conflict', { before, after, draft: await page.getByLabel('파티 이름').inputValue() });
});

test('P2-04-04 키보드 도감 탐색과 뒤로 가기, 빈 결과의 검색 복귀', async ({ page }, run) => {
  await page.goto('/dex?view=moves&q=thunder');
  const search = page.getByRole('searchbox', { name: '기술 이름' });
  await expect(search).toHaveValue('thunder');
  const result = page.locator('.dex-links a').first();
  await result.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/moves\/thunder$/);
  await expect(page.getByRole('heading', { name: '번개', exact: true })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue('thunder');
  await search.fill('해당없는기술');
  await expect(page.getByRole('status')).toHaveText('검색 결과 0건');
  await screen(page, run, 'dex-empty');
  await page.getByRole('button', { name: '검색어 지우기' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page).toHaveURL(/\/dex\?view=moves$/);
  await page.goto('/moves/missing');
  await expect(page.getByRole('heading', { name: '등록된 항목을 찾을 수 없습니다' })).toBeVisible();
  await data(run, 'dex-navigation', { initial: '/dex?view=moves&q=thunder', detail: '/moves/thunder',
    clearTarget: '/dex?view=moves', focusAfterClear: '기술 이름', missing: await page.getByRole('heading').textContent() });
});

const modes = [
  { mode: 'practice', newButton: '선출 준비', resumeButton: '', result: '다시 선출' },
  { mode: 'streak', newButton: '새 도전 시작', resumeButton: '도전 이어하기', result: '0연승 · 최고 0연승 · 저장 완료' },
  { mode: 'rank', newButton: '랭크 선출 준비', resumeButton: '랭크 경기 이어하기', result: '레이팅 1000 → 984 (-16) · 저장 완료' },
  { mode: 'tournament', newButton: '새 토너먼트 시작', resumeButton: '토너먼트 이어하기', result: '8강 탈락 · 저장 완료' },
] as const;

async function beginBattle(page: Page, doubles = false) {
  const group = page.getByRole('group', { name: '선출 후보' });
  const names = doubles ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀'];
  for (const name of names) await group.getByRole('button', { name: new RegExp('^' + name + ' ') }).click();
  await page.getByRole('button', { name: /^배틀 시작/ }).click();
  await expect(page.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
}

async function forfeit(page: Page, result = '기권') {
  await page.getByRole('button', { name: '기권', exact: true }).click();
  await expect(page.getByRole('heading', { name: '경기 종료 · ' + result, exact: true })).toBeVisible();
}

function sha256(value: Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

async function verifyAssets(page: Page, output: string) {
  const loaded = new Map<string, Promise<Buffer>>();
  const receive = (response: import('@playwright/test').Response) => {
    const path = new URL(response.url()).pathname;
    if (response.status() === 200 && (path === '/samples' || /^\/assets\/index-.*\.(js|css)$/.test(path))) {
      loaded.set(path, response.body());
    }
  };
  page.on('response', receive);
  const html = await readFile(join(output, 'index.html'));
  const paths = [...html.toString('utf8').matchAll(/["'](\/assets\/index-[^"']+\.(?:css|js))["']/g)]
    .map(match => match[1]);
  expect(paths.map(path => path.split('.').pop()).sort()).toEqual(['css', 'js']);
  await page.goto('/samples');
  await expect(page.getByLabel('포켓몬', { exact: true })).toBeVisible();
  page.off('response', receive);
  const assets = await Promise.all(['/samples', ...paths].map(async path => {
    const observed = await loaded.get(path);
    const file = path === '/samples' ? 'index.html' : path.slice(1);
    const expected = path === '/samples' ? html : await readFile(join(output, file));
    const actualHash = observed && sha256(observed);
    expect(actualHash, file).toBe(sha256(expected));
    return { path, file, sha256: actualHash };
  }));
  return assets;
}

if (process.env.P204_BASELINE_DIST && process.env.P203_BASELINE_URL) {
  test('P2-04-02·03·05 동일 오리진에서 실제 두 빌드의 자산과 IndexedDB v2의 업무값을 대조한다', async ({ browser }, run) => {
    test.setTimeout(90_000);
    const origin = run.project.use.baseURL!;
    const baselineOrigin = process.env.P203_BASELINE_URL!;
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'block' });
    try {
      const bridge = async (route: import('@playwright/test').Route) => {
        const url = new URL(route.request().url());
        await route.fulfill({ response: await route.fetch({ url: baselineOrigin + url.pathname + url.search }) });
      };
      await context.route(origin + '/**', bridge);
      const initial = await context.newPage();
      const baselineAssets = await verifyAssets(initial, process.env.P204_BASELINE_DIST!);
      await makeSample(initial);
      await saveSample(initial);
      await makeParty(initial);
      for (const mode of modes.slice(1)) {
        await initial.goto('/battle/setup?mode=' + mode.mode);
        await initial.getByRole('button', { name: mode.newButton, exact: true }).click();
        await expect(initial.getByRole('group', { name: '선출 후보' })).toBeVisible();
      }
      const before = await storage(initial);
      expect(before.version).toBe(2);
      expect(before.stores.sort()).toEqual([...stores].sort());
      expect(before.progress).toHaveLength(3);
      await initial.close();
      await context.unroute(origin + '/**', bridge);

      const candidate = await context.newPage();
      candidate.on('dialog', dialog => dialog.accept());
      const candidateAssets = await verifyAssets(candidate, 'dist');
      expect(candidateAssets).not.toEqual(baselineAssets);
      expect(new URL(candidate.url()).origin).toBe(origin);
      expect(await storage(candidate)).toEqual(before);
      await candidate.getByRole('button', { name: sampleName, exact: true }).click();
      await candidate.getByLabel('샘플 이름').fill(sampleName + ' 변경');
      await saveSample(candidate, sampleName + ' 변경');
      await candidate.goto('/parties');
      await candidate.getByRole('button', { name: partyName, exact: true }).click();
      await candidate.getByLabel('파티 이름').fill(partyName + ' 변경');
      await saveParty(candidate, partyName + ' 변경');

      for (const mode of modes.slice(1)) {
        await candidate.goto('/battle/setup?mode=' + mode.mode);
        await candidate.getByRole('button', { name: mode.resumeButton, exact: true }).click();
        await beginBattle(candidate);
        await forfeit(candidate);
        await expect(candidate.getByText(mode.result, { exact: true })).toBeVisible();
      }
      await candidate.goto('/samples');
      await candidate.getByRole('button', { name: sampleName + ' 변경', exact: true }).click();
      await expect(candidate.getByLabel('기술 1', { exact: true })).toHaveValue('flamethrower');
      const after = await storage(candidate);
      expect(after.version).toBe(before.version);
      expect(after.stores).toEqual(before.stores);
      for (const key of ['samples', 'parties'] as const) {
        const old = before[key][0];
        const newer = after[key][0];
        expect(after[key]).toHaveLength(1);
        expect(newer).toEqual({ ...old, name: old.name + ' 변경', revision: old.revision + 1, updatedAt: newer.updatedAt });
        expect(Date.parse(newer.updatedAt)).toBeGreaterThan(Date.parse(old.updatedAt));
      }
      expect(after.matches).toHaveLength(3);
      for (const earlier of before.progress) {
        const later = after.progress.find(record => record.id === earlier.id)!;
        expect(later).toMatchObject({ runId: earlier.runId, partySnapshot: earlier.partySnapshot,
          revision: earlier.revision + 1, active: false });
      }
      await data(run, 'same-origin-assets-and-storage', { origin, baselineAssets, candidateAssets, before, after });
    } finally {
      await context.close();
    }
  });

  test('P2-04-05 기준·후보의 모드 준비·재개 명령과 저장 실패·재시도·중복 정산을 비교한다', async ({ browser }, run) => {
    test.setTimeout(120_000);
    const baseline = process.env.P203_BASELINE_URL!;
    const candidate = run.project.use.baseURL!;
    const report: Array<Record<string, unknown>> = [];
    for (const [name, url] of [['baseline', baseline], ['candidate', candidate]]) {
      const context = await browser.newContext({ baseURL: url, viewport: { width: 1280, height: 800 } });
      try {
        for (const mode of modes) {
          const doubles = mode.mode === 'tournament';
          const path = '/battle/setup?mode=' + mode.mode + (doubles ? '&format=doubles' : '');
          const page = await context.newPage();
          await traceCommands(page);
          page.on('dialog', dialog => dialog.accept());
          await page.goto(path);
          await page.getByRole('button', { name: mode.newButton, exact: true }).click();
          await expect(page.getByRole('group', { name: '선출 후보' })).toBeVisible();
          const fresh = await page.evaluate(() => window.menuCommands);
          if (mode.resumeButton) {
            await page.reload();
            await page.getByRole('button', { name: mode.resumeButton, exact: true }).click();
          }
          const second = mode.mode === 'tournament' ? await context.newPage() : undefined;
          if (second) {
            await traceCommands(second);
            second.on('dialog', dialog => dialog.accept());
            await second.goto(path);
            await second.getByRole('button', { name: mode.resumeButton, exact: true }).click();
            await beginBattle(second, doubles);
            await page.evaluate(() => {
              const add = IDBObjectStore.prototype.add;
              IDBObjectStore.prototype.add = function (...args) {
                const request = add.apply(this, args);
                if (this.name === 'appliedMatches') {
                  IDBObjectStore.prototype.add = add;
                  this.transaction.abort();
                }
                return request;
              };
            });
          }
          await beginBattle(page, doubles);
          const before = await storage(page);
          await forfeit(page, mode.mode === 'practice' ? '패배' : '기권');
          let failure: Awaited<ReturnType<typeof storage>> | undefined;
          if (second) {
            await expect(page.getByRole('alert')).toContainText('브라우저 저장소를 사용할 수 없습니다.');
            failure = await storage(page);
            expect(failure).toEqual(before);
            const sent = await page.evaluate(() => window.menuCommands.length);
            await page.getByRole('button', { name: '결과 저장 다시 시도', exact: true }).click();
            await expect(page.getByText(mode.result, { exact: true })).toBeVisible();
            expect(await page.evaluate(() => window.menuCommands.length)).toBe(sent);
          }
          if (mode.mode === 'practice') await expect(page.getByRole('button', { name: mode.result, exact: true })).toBeVisible();
          else await expect(page.getByText(mode.result, { exact: true })).toBeVisible();
          const after = await storage(page);
          expect(after.matches.length - before.matches.length).toBe(mode.mode === 'practice' ? 0 : 1);
          if (second) {
            await forfeit(second);
            await expect(second.getByRole('alert')).toContainText('다른 탭에서 이 라운드를 먼저 처리했습니다.');
            await expect(second.getByRole('button', { name: '배틀 준비로', exact: true })).toBeEnabled();
            expect(await storage(second)).toEqual(after);
            await second.close();
          }
          const commands = await page.evaluate(() => window.menuCommands);
          const visible = await page.getByRole('button').allTextContents();
          report.push({ name, mode: mode.mode, path, fresh, commands, before, failure, after, visible });
          if (mode.mode === 'tournament') await screen(page, run, name + '-tournament-result');
          await page.close();
        }
      } finally {
        await context.close();
      }
    }
    for (let index = 0; index < modes.length; index++) {
      const first = report[index], second = report[index + modes.length];
      expect(second.fresh, modes[index].mode + ' 신규 준비').toEqual(first.fresh);
      const relatedCommands = (value: unknown) => {
        const battleIds = new Map<string, number>();
        return (value as EngineRequest['command'][]).map(command => {
          if (!('battleId' in command)) return command;
          if (!battleIds.has(command.battleId)) battleIds.set(command.battleId, battleIds.size + 1);
          return { ...command, battleId: battleIds.get(command.battleId) };
        });
      };
      expect(relatedCommands(second.commands), modes[index].mode + ' 실제 명령').toEqual(relatedCommands(first.commands));
      const relevant = (value: unknown) => (value as Awaited<ReturnType<typeof storage>>).progress
        .map(({ runId: _runId, ...record }) => record);
      expect(relevant(second.after), modes[index].mode + ' 정산').toEqual(relevant(first.after));
    }
    await data(run, 'mode-commands-and-settlement', report);
  });
}

function contrast(first: string, second: string) {
  const luminance = (color: string) => {
    const components = color.match(/\d+/g)!.slice(0, 3).map(number => {
      const value = Number(number) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return .2126 * components[0] + .7152 * components[1] + .0722 * components[2];
  };
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test('P2-04-06 실제 메뉴·편집기·모드·도감 콘텐츠 폭 전환의 직전·일치·직후', async ({ page }, run) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const measured: object[] = [];
  for (const { path, container, grid, edges, columns } of [
    { path: '/samples', container: '.app-header', grid: '.app-nav', edges: [18, 36], columns: [1, 2, 4] },
    { path: '/samples', container: '.library-page', grid: '.library-workspace', edges: [48], columns: [1, 2] },
    { path: '/parties', container: '.library-page', grid: '.library-workspace', edges: [48], columns: [1, 2] },
    { path: '/samples', container: '.library-editor', grid: '.library-editor .form-grid', edges: [30], columns: [1, 2] },
    { path: '/dex/charizard', container: '.dex-page', grid: '.dex-facts', edges: [32], columns: [1, 2] },
    { path: '/battle/setup', container: '.battle-mode-picker', grid: '.battle-mode-options', edges: [18, 36], columns: [1, 2, 4] },
  ]) {
    await page.goto(path);
    const area = page.locator(grid).first();
    await expect(area).toBeVisible();
    const sampleInput = path === '/samples' ? page.getByLabel('샘플 이름', { exact: true }) : undefined;
    const focus = sampleInput ?? page.getByRole('link', { name: '도감·기술', exact: true });
    if (sampleInput) await sampleInput.fill('긴 이름으로 반응형 전환을 확인하는 합성 샘플');
    await focus.focus();
    for (const [index, limit] of edges.entries()) {
      for (const delta of [-1, 0, 1]) {
        const result = await page.locator(container).evaluate((element, { limit, delta, grid }) => {
          const target = element as HTMLElement;
          const width = limit * parseFloat(getComputedStyle(document.documentElement).fontSize) + delta;
          Object.assign(target.style, { width: width + 'px', maxWidth: 'none', boxSizing: 'content-box' });
          const layout = document.querySelector<HTMLElement>(grid)!;
          const root = document.documentElement;
          return {
            width: parseFloat(getComputedStyle(target).width), columns: getComputedStyle(layout).gridTemplateColumns.split(' ').length,
            overflows: root.scrollWidth > root.clientWidth || layout.scrollWidth > layout.clientWidth,
          };
        }, { limit, delta, grid });
        expect(result.columns, path + ' ' + grid + ' ' + limit + 'rem ' + delta).toBe(columns[index + Number(delta >= 0)]);
        expect(result.overflows).toBe(false);
        await expect(focus).toBeFocused();
        if (sampleInput) await expect(sampleInput).toHaveValue('긴 이름으로 반응형 전환을 확인하는 합성 샘플');
        measured.push({ path, grid, limit, delta, ...result });
      }
    }
  }
  await data(run, 'menu-breakpoints', measured);
});

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test(`P2-04-01·06 ${viewport.width}px 화면 증적, 메뉴 위치·대비·초점·네트워크`, async ({ browser }, run) => {
    test.setTimeout(60_000);
    const base = run.project.use.baseURL!;
    const baseline = process.env.P203_BASELINE_URL;
    const observations: object[] = [];
    for (const [label, url] of [...(baseline ? [['baseline', baseline]] : []), ['candidate', base]]) {
      const context = await browser.newContext({ baseURL: url, viewport });
      try {
        const page = await context.newPage();
        const externalImages: string[] = [];
        page.on('request', request => {
          if (request.resourceType() === 'image' && new URL(request.url()).origin !== url) externalImages.push(request.url());
        });
        await makeSample(page);
        await saveSample(page);
        await makeParty(page);
        for (const scenario of [
          { path: '/samples', main: '포켓몬 샘플', slug: 'samples', menu: '포켓몬 샘플', ready: '샘플 저장' },
          { path: '/parties', main: '파티 편성', slug: 'parties', menu: '파티 편성', ready: '파티 저장' },
          { path: '/dex?q=%23006', main: '도감·기술', slug: 'dex', menu: '도감·기술' },
          { path: '/dex/charizard', main: '리자몽', slug: 'form-detail', menu: '도감·기술' },
          { path: '/moves/flamethrower', main: '화염방사', slug: 'move-detail', menu: '도감·기술' },
          { path: '/battle/setup?mode=rank', main: 'M-D 배틀 연습', slug: 'battle-setup', menu: '배틀', ready: '랭크 선출 준비' },
        ]) {
          await page.goto(scenario.path);
          await expect(page.getByRole('heading', { name: scenario.main, level: 1, exact: true })).toBeVisible();
          if (scenario.ready) await expect(page.getByRole('button', { name: scenario.ready, exact: true })).toBeEnabled();
          if (scenario.slug === 'samples' || scenario.slug === 'parties') {
            await page.getByRole('button', { name: scenario.slug === 'samples' ? sampleName : partyName, exact: true }).click();
          }
          const menu = page.getByRole('navigation', { name: '주 메뉴' });
          const current = menu.getByRole('link', { name: scenario.menu, exact: true });
          await expect(current).toHaveAttribute('aria-current', 'page');
          await screen(page, run, label + '-' + viewport.width + '-' + scenario.slug);
          const result = await current.evaluate(element => {
            const metrics = getComputedStyle(element);
            const parent = getComputedStyle(element.parentElement!);
            const body = getComputedStyle(document.documentElement);
            return {
              height: element.getBoundingClientRect().height, mainWidth: parseFloat(getComputedStyle(document.querySelector('main')!).width),
              rootSize: parseFloat(body.fontSize), color: metrics.color, background: metrics.backgroundColor,
              columns: parent.display === 'grid' ? parent.gridTemplateColumns.split(' ').length : null,
              textFits: element.scrollWidth <= element.clientWidth,
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            };
          });
          if (label === 'candidate') {
            expect(result.height).toBeGreaterThanOrEqual(result.rootSize * 2.75);
            expect(result.columns).toBe(viewport.width === 360 ? 2 : 4);
            expect(contrast(result.color, result.background)).toBeGreaterThanOrEqual(4.5);
            expect(result.textFits).toBe(true);
            expect(result.overflow).toBe(false);
          }
          observations.push({ label, viewport, scenario: scenario.slug, ...result });
        }
        if (label === 'candidate') {
          await page.goto('/samples');
          await page.keyboard.press('Tab');
          const navLink = page.getByRole('navigation', { name: '주 메뉴' }).getByRole('link', { name: '배틀', exact: true });
          await expect(navLink).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(page.getByRole('navigation', { name: '주 메뉴' }).getByRole('link', { name: '포켓몬 샘플', exact: true })).toBeFocused();
          await page.keyboard.press('Shift+Tab');
          await expect(navLink).toBeFocused();
          const focus = await navLink.evaluate(element => {
            const style = getComputedStyle(element);
            return { width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor,
              surface: getComputedStyle(document.documentElement).backgroundColor };
          });
          expect(focus).toMatchObject({ width: '2px', offset: '2px' });
          expect(contrast(focus.color, focus.surface)).toBeGreaterThanOrEqual(3);
          observations.push({ label, viewport, focus, externalImages });
        }
        if (label === 'baseline') expect(externalImages).toEqual([]);
        else {
          const manifest: SpriteManifest = await (await context.request.get('/sprite-manifest.json')).json();
          const allowed = new Set(manifest.entries.map(entry => spriteBase + entry.path));
          expect(externalImages.every(image => allowed.has(image))).toBe(true);
          expect(externalImages).toContain(spriteBase + 'sprites/pokemon/6.png');
        }
      } finally {
        await context.close();
      }
    }
    await data(run, 'menu-viewport-' + viewport.width, observations);
  });
}

test('P2-04-06 실제 Chrome 줌 복귀에서 긴 버튼, 입력, 선택과 초점을 유지한다', async ({}, run) => {
  const context = await chromium.launchPersistentContext('', { channel: 'chrome', viewport: { width: 1280, height: 800 } });
  try {
    const settings = await context.newPage();
    await settings.goto('chrome://settings/appearance');
    const select = settings.locator('select:has(option[value="1.25"])');
    const page = context.pages()[0];
    await page.goto(run.project.use.baseURL! + '/samples');
    await page.getByRole('button', { name: '새 샘플', exact: true }).click();
    const name = page.getByLabel('샘플 이름', { exact: true });
    const longName = '모바일과확대에서줄바꿈을확인하는긴합성샘플이름';
    await name.fill(longName);
    await page.getByLabel('포켓몬', { exact: true }).selectOption('charizard');
    await name.focus();
    const samples: object[] = [];
    for (const [index, factor] of [1, 1.25, 1.5, 1].entries()) {
      await select.selectOption(String(factor));
      await page.waitForFunction(value => Math.abs(devicePixelRatio - value) < .03, factor);
      await expect(name).toBeFocused();
      await expect(name).toHaveValue(longName);
      await expect(page.getByLabel('포켓몬', { exact: true })).toHaveValue('charizard');
      await expect(page.getByText('미저장 변경')).toBeVisible();
      const result = await page.evaluate(() => {
        const root = document.documentElement;
        const control = document.querySelector<HTMLButtonElement>('.saved-records button')!;
        const style = getComputedStyle(control);
        const input = document.activeElement as HTMLInputElement;
        const rect = input.getBoundingClientRect();
        const outlineWidth = parseFloat(getComputedStyle(input).outlineWidth);
        const outlineOffset = parseFloat(getComputedStyle(input).outlineOffset);
        const outlineEdge = outlineWidth + outlineOffset;
        return {
          viewport: innerWidth, dpr: devicePixelRatio, pinch: visualViewport?.scale,
          container: document.querySelector('main')!.clientWidth,
          columns: getComputedStyle(document.querySelector('.library-workspace')!).gridTemplateColumns.split(' ').length,
          contentWidth: control.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
          font: style.fontFamily,
          fits: control.scrollWidth <= control.clientWidth && root.scrollWidth <= root.clientWidth,
          outlineWidth, outlineOffset, inputLeft: rect.left, inputRight: rect.right, clientWidth: root.clientWidth,
          focusVisible: rect.left >= outlineEdge && rect.right + outlineEdge <= root.clientWidth
            && Math.abs(outlineWidth - 2) * devicePixelRatio < 1
            && Math.abs(outlineOffset - 2) * devicePixelRatio < 1,
        };
      });
      expect(result.pinch).toBe(1);
      expect(result.fits).toBe(true);
      expect(result.focusVisible, JSON.stringify(result)).toBe(true);
      samples.push({ index, factor, ...result });
      await screen(page, run, 'chrome-zoom-' + index);
    }
    expect(samples[0]).toMatchObject({ columns: 2 });
    expect(samples[2]).toMatchObject({ columns: 1 });
    expect(samples[3]).toMatchObject({ columns: 2 });
    await data(run, 'actual-chrome-zoom', samples);
  } finally {
    await context.close();
  }
});

if (process.env.P203_BASELINE_URL) {
  test('P2-04-05 합성 무승부 뒤 토너먼트 재경기의 실제 Worker 명령을 비교한다', async ({ browser }, run) => {
    test.setTimeout(60_000);
    const report = [];
    for (const baseURL of [process.env.P203_BASELINE_URL!, run.project.use.baseURL!]) {
      const context = await browser.newContext({ baseURL });
      try {
        const page = await context.newPage();
        await traceCommands(page);
        page.on('dialog', dialog => dialog.accept());
        await page.goto('/battle/setup?mode=tournament');
        await page.getByRole('button', { name: '새 토너먼트 시작', exact: true }).click();
        await beginBattle(page);
        const before = await storage(page);
        await page.evaluate(() => { window.menuSyntheticDraw = true; });
        await page.getByRole('button', { name: '기권', exact: true }).click();
        await expect(page.getByText('같은 상대와 재경기 · 저장 완료', { exact: true })).toBeVisible();
        const after = await storage(page);
        expect(after.progress[0]).toMatchObject({ runId: before.progress[0].runId, active: true, round: 1, attempt: 2,
          revision: before.progress[0].revision + 1, lastOutcome: 'draw' });
        expect(after.matches).toHaveLength(1);
        expect(after.matches[0]).toMatchObject({ attempt: 1, outcome: 'draw' });
        await page.getByRole('button', { name: '재경기', exact: true }).click();
        await expect(page.getByRole('group', { name: '선출 후보' })).toBeVisible();
        const prepare = await page.evaluate(() => window.menuCommands.filter(command => command.type === 'prepare'));
        expect(prepare).toHaveLength(2);
        expect(prepare[1].match).toMatchObject({ opponentId: (prepare[0].match as { opponentId: string }).opponentId, round: 1 });
        expect(prepare[1].match?.runSeed).not.toBe(prepare[0].match?.runSeed);
        report.push({ baseURL, before, after, prepare });
      } finally {
        await context.close();
      }
    }
    expect(report[1].prepare).toEqual(report[0].prepare);
    await data(run, 'tournament-rematch', { syntheticResult: 'draw', actualPrepare: report });
  });
}
