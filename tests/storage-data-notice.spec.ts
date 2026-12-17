import { expect, test, type Page } from '@playwright/test';
import { newRank } from '../src/rank.ts';
import { newStreak } from '../src/streak.ts';
import { advanceTournament, newTournament } from '../src/tournament.ts';

const noticeTitle = '저장 데이터 안내';
const noticeText = [
  '포켓몬 샘플, 파티 및 배틀 모드 기록은 현재 사용 중인 브라우저에 저장됩니다.',
  '브라우저 설정에서 이 사이트의 데이터를 삭제하면 저장된 샘플, 파티 및 배틀 모드 기록(연승·레이팅·토너먼트 진행)이 사라집니다.',
];
const storageError = '브라우저 저장소를 사용할 수 없습니다. 입력을 유지한 채 다시 시도해 주세요.';
const sampleName = 'N04 테스트 샘플';
const partyName = 'N04 테스트 파티';
const testOrigin = 'http://127.0.0.1:4173';
const databaseName = 'poke-battle';
const storeNames = ['samples', 'parties', 'modeProgress', 'appliedMatches'] as const;

const samples = {
  path: '/samples', menu: '포켓몬 샘플', title: '샘플', name: sampleName, store: 'samples',
  intro: 'M-D에 참가할 포켓몬의 샘플을 구성합니다.',
} as const;
const parties = {
  path: '/parties', menu: '파티 편성', title: '파티', name: partyName, store: 'parties',
  intro: '저장한 샘플을 추가하면 파티에 그 시점의 구성이 복사됩니다.',
} as const;
const screens = [samples, parties];
type StorageScreen = typeof screens[number];

function list(page: Page, screen: StorageScreen) {
  return page.getByRole('region', { name: screen.title + ' 목록' });
}

function refreshList(page: Page, screen: StorageScreen) {
  return list(page, screen).getByRole('button', { name: '목록 새로고침', exact: true });
}

async function openMenu(page: Page, screen: StorageScreen) {
  await page.getByRole('navigation', { name: '주 메뉴' }).getByRole('link', { name: screen.menu }).click();
  await expect(page).toHaveURL(new RegExp(screen.path + '$'));
}

async function assertNotice(page: Page) {
  const notice = page.getByRole('complementary', { name: noticeTitle, exact: true });
  await expect(notice).toHaveCount(1);
  await expect(notice.getByRole('heading', { name: noticeTitle, level: 2 })).toBeVisible();
  await expect(notice.locator('p')).toHaveText(noticeText);
  await expect(notice).not.toHaveAttribute('aria-live', /.+/);
  await expect(notice.locator('a[href], button, input, select, textarea, [tabindex]')).toHaveCount(0);
  return notice;
}

async function assertList(page: Page, screen: StorageScreen, populated: boolean) {
  await expect(refreshList(page, screen)).toBeEnabled();
  const records = list(page, screen);
  if (populated) {
    await expect(records.getByRole('button', { name: screen.name, exact: true })).toBeVisible();
  } else {
    await expect(records.getByText('저장한 ' + screen.title + '이 없습니다.', { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(screen.intro, { exact: true })).toBeVisible();
  if (screen === samples) {
    await expect(page.getByText('저장한 샘플은 이 브라우저에 보관됩니다.')).toHaveCount(0);
  }
  await assertNotice(page);
}

async function saveLibrary(page: Page) {
  await page.goto(samples.path);
  await list(page, samples).getByRole('button', { name: '새 샘플', exact: true }).click();
  await page.getByLabel('샘플 이름', { exact: true }).fill(sampleName);
  await page.getByLabel('포켓몬', { exact: true }).selectOption('charizard');
  await page.getByLabel('기술 1', { exact: true }).selectOption('flamethrower');
  await page.getByRole('button', { name: '샘플 저장', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(sampleName + ' 샘플을 저장했습니다.');
  await expect(list(page, samples).getByRole('button', { name: sampleName, exact: true })).toBeVisible();

  await openMenu(page, parties);
  await list(page, parties).getByRole('button', { name: '새 파티', exact: true }).click();
  await page.getByLabel('파티 이름', { exact: true }).fill(partyName);
  await page.getByLabel('추가할 샘플').selectOption({ label: sampleName + ' · 리자몽' });
  await page.getByRole('button', { name: '슬롯에 추가', exact: true }).click();
  await page.getByRole('button', { name: '파티 저장', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(partyName + ' 파티를 저장했습니다.');
  await expect(list(page, parties).getByRole('button', { name: partyName, exact: true })).toBeVisible();
}

function luminance(rgb: string) {
  const channels = rgb.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(value => {
    const channel = Number(value) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test('N-04-01·02 저장 화면의 안내, 대비, 조작 ' + viewport.width + 'px', async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    for (const screen of screens) {
      await page.goto(screen.path);
      await assertList(page, screen, false);
      const other = screen === samples ? parties : samples;
      await openMenu(page, other);
      await assertList(page, other, false);
    }

    await saveLibrary(page);
    for (const screen of screens) {
      await page.goto(screen.path);
      await assertList(page, screen, true);
      await openMenu(page, screen === samples ? parties : samples);
      await openMenu(page, screen);
      await assertList(page, screen, true);

      const notice = await assertNotice(page);
      const layout = await notice.evaluate(element => {
        const box = element.getBoundingClientRect();
        const introduction = element.previousElementSibling!;
        const records = element.nextElementSibling!;
        const paragraphs = [...element.querySelectorAll('p')];
        const lines = paragraphs.map(paragraph => {
          const range = document.createRange();
          range.selectNodeContents(paragraph);
          return [...range.getClientRects()];
        });
        return {
          inOrder: introduction.tagName === 'P' && records.classList.contains('saved-records'),
          overlaps: introduction.getBoundingClientRect().bottom > box.top || box.bottom > records.getBoundingClientRect().top,
          pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          textOverflow: lines.flat().some(line => line.left < box.left || line.right > box.right || line.bottom > box.bottom)
            || element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
          lineCounts: lines.map(rects => rects.length),
          background: getComputedStyle(element).backgroundColor,
          foregrounds: [...element.querySelectorAll('h2, p')].map(child => getComputedStyle(child).color),
        };
      });
      expect(layout.inOrder).toBe(true);
      expect(layout.overlaps || layout.pageOverflow || layout.textOverflow).toBe(false);
      if (viewport.width === 360) {
        expect(layout.lineCounts.every(lines => lines > 1)).toBe(true);
      }
      const background = luminance(layout.background);
      const ratios = layout.foregrounds.map(color => {
        const foreground = luminance(color);
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      });
      expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
      console.log(screen.path, viewport.width, 'lines', layout.lineCounts.join('/'), 'contrast', Math.min(...ratios).toFixed(2) + ':1',
        layout.foregrounds[0], layout.background);

      const lastMenuLink = page.getByRole('navigation').getByRole('link', { name: '도감·기술' });
      await lastMenuLink.focus();
      await page.keyboard.press('Tab');
      await expect(list(page, screen).getByRole('button', { name: '새 ' + screen.title, exact: true })).toBeFocused();
      await refreshList(page, screen).click();
      await assertList(page, screen, true);
      const screenshot = screen.store + '-' + viewport.width + '.png';
      const path = testInfo.outputPath(screenshot);
      await page.screenshot({ path, animations: 'disabled' });
      await testInfo.attach(screenshot, { path, contentType: 'image/png' });
    }
  });
}

function readStorage(page: Page) {
  return page.evaluate(({ databaseName, storeNames }) => new Promise<Record<string, unknown[]>>((resolve, reject) => {
    const open = indexedDB.open(databaseName);
    open.onupgradeneeded = () => open.transaction!.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction([...storeNames], 'readonly');
      const reads = storeNames.map(store => [store, transaction.objectStore(store).getAll()] as const);
      transaction.oncomplete = () => {
        db.close();
        resolve(Object.fromEntries(reads.map(([store, read]) => [store, read.result])));
      };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }), { databaseName, storeNames });
}

function seedProgress(page: Page) {
  const streak = { ...newStreak('singles', null), streak: 2, bestStreak: 2, round: 3, lastOutcome: 'win' };
  const singles = { ...newRank('singles', null), rating: 1032 };
  const doubles = { ...newRank('doubles', null), rating: 968 };
  const tournament = advanceTournament(newTournament('doubles', null, undefined, 42), 'win');

  return page.evaluate(({ databaseName, modes, match }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(databaseName);
    open.onupgradeneeded = () => open.transaction!.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(['modeProgress', 'appliedMatches'], 'readwrite');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
      for (const mode of modes) transaction.objectStore('modeProgress').add(mode);
      transaction.objectStore('appliedMatches').add(match);
    };
  }), {
    databaseName, modes: [streak, singles, doubles, tournament],
    match: { id: 'n04-streak-round-2', runId: streak.runId, round: 2, outcome: 'win', streak: 2, bestStreak: 2 },
  });
}

test('N-04-03 저장 기록은 새로고침 뒤 유지되고 사이트 데이터 삭제 뒤 초기화된다', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ baseURL: testOrigin });
  try {
    const page = await context.newPage();
    await saveLibrary(page);
    await seedProgress(page);
    const saved = await readStorage(page);
    expect(Object.fromEntries(storeNames.map(store => [store, saved[store].length]))).toEqual({
      samples: 1, parties: 1, modeProgress: 4, appliedMatches: 1,
    });

    const checks = [
      { path: samples.path, check: async (view: Page, populated: boolean) => {
        await assertList(view, samples, populated);
        if (populated) {
          await list(view, samples).getByRole('button', { name: sampleName, exact: true }).click();
          await expect(view.getByLabel('샘플 이름', { exact: true })).toHaveValue(sampleName);
          await expect(view.getByLabel('포켓몬', { exact: true })).toHaveValue('charizard');
          await expect(view.getByLabel('기술 1', { exact: true })).toHaveValue('flamethrower');
        }
      } },
      { path: parties.path, check: async (view: Page, populated: boolean) => {
        await assertList(view, parties, populated);
        if (populated) {
          await list(view, parties).getByRole('button', { name: partyName, exact: true }).click();
          await expect(view.getByLabel('파티 이름', { exact: true })).toHaveValue(partyName);
          await expect(view.getByRole('group', { name: '편성 슬롯 (1/6)' })).toContainText(sampleName);
        }
      } },
      { path: '/battle/setup?mode=streak', check: async (view: Page, populated: boolean) => {
        await expect(view.getByText(populated ? '최고 2연승' : '최고 0연승', { exact: true })).toBeVisible();
        await expect(view.getByText(/진행 중 · 2연승 · 3라운드/)).toHaveCount(populated ? 1 : 0);
        await expect(view.getByRole('button', { name: '도전 이어하기' })).toHaveCount(populated ? 1 : 0);
      } },
      ...[{ format: 'singles', rating: 1032 }, { format: 'doubles', rating: 968 }].map(({ format, rating }) => ({
        path: '/battle/setup?mode=rank&format=' + format,
        check: async (view: Page, populated: boolean) => {
          await expect(view.getByText('현재 레이팅 ' + (populated ? rating : 1000), { exact: true })).toBeVisible();
          await expect(view.getByRole('button', { name: '랭크 경기 이어하기' })).toHaveCount(populated ? 1 : 0);
          await expect(view.getByRole('button', { name: '랭크 선출 준비' })).toHaveCount(populated ? 0 : 1);
        },
      })),
      { path: '/battle/setup?mode=tournament&format=doubles', check: async (view: Page, populated: boolean) => {
        await expect(view.getByRole('button', { name: '새 토너먼트 시작' })).toBeEnabled();
        await expect(view.getByText('토너먼트 대진표', { exact: true })).toHaveCount(populated ? 1 : 0);
        await expect(view.getByText(/준결승 진행 중/)).toHaveCount(populated ? 1 : 0);
        await expect(view.getByRole('button', { name: '토너먼트 이어하기' })).toHaveCount(populated ? 1 : 0);
        if (populated) {
          await expect(view.getByRole('list', { name: '8강 대진' })).toContainText('나승리');
        }
      } },
    ];

    for (const { path, check } of checks) {
      await page.goto(path);
      await check(page, true);
      await page.reload();
      await check(page, true);
      await expect(page.getByRole('alert')).toHaveCount(0);
    }
    const afterReload = await readStorage(page);
    expect(afterReload).toEqual(saved);

    for (const appPage of context.pages()) await appPage.close();
    const control = await context.newPage();
    const blank = testOrigin + '/__storage-test__/blank';
    await control.route(blank, route => route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>N04 테스트 제어</title>' }));
    await control.goto(blank);
    expect(context.pages()).toEqual([control]);
    expect(new URL(control.url()).origin).toBe(testOrigin);
    const databaseNames = () => control.evaluate(async () => (await indexedDB.databases()).map(database => database.name));
    expect(await databaseNames()).toContain(databaseName);
    const cdp = await context.newCDPSession(control);
    await cdp.send('Storage.clearDataForOrigin', { origin: testOrigin, storageTypes: 'all' });
    await expect.poll(databaseNames).not.toContain(databaseName);
    const databasesAfterClear = await databaseNames();
    await cdp.detach();
    await control.close();

    const reopened = await context.newPage();
    for (const { path, check } of checks) {
      await reopened.goto(path);
      await check(reopened, false);
      await expect(reopened.getByRole('alert')).toHaveCount(0);
    }
    const reopenedStorage = await readStorage(reopened);
    expect(reopenedStorage).toEqual({ samples: [], parties: [], modeProgress: [], appliedMatches: [] });
    await testInfo.attach('site-data-clear', {
      contentType: 'application/json',
      body: JSON.stringify({
        origin: testOrigin, sameContext: true, closedAppTabs: true, afterReloadMatchesSaved: true,
        savedCounts: Object.fromEntries(storeNames.map(store => [store, saved[store].length])),
        databasesAfterClear, reopenedStorage, initialRoutes: checks.map(({ path }) => path),
      }, null, 2),
    });
  } finally {
    await context.close();
  }
});

for (const screen of screens) {
  test('m-02·S-01 ' + screen.title + ' 조회 대기·실패 및 저장 실패에도 안내가 표시된다', async ({ page }) => {
    await saveLibrary(page);
    await page.goto(screen.path);
    await assertList(page, screen, true);

    const readGate = await page.evaluateHandle(dbName => {
      const originalOpen = IDBFactory.prototype.open;
      const pending: { onerror?: () => void }[] = [];
      IDBFactory.prototype.open = function (name, version) {
        if (name !== dbName) return originalOpen.call(this, name, version);
        const request = {};
        pending.push(request);
        return request as IDBOpenDBRequest;
      };
      return {
        count: () => pending.length,
        fail: () => {
          IDBFactory.prototype.open = originalOpen;
          for (const request of pending.splice(0)) request.onerror?.();
        },
      };
    }, databaseName);
    try {
      await refreshList(page, screen).click();
      await expect.poll(() => readGate.evaluate(gate => gate.count())).toBe(screen === samples ? 1 : 2);
      await expect(refreshList(page, screen)).toBeDisabled();
      await assertNotice(page);
      await readGate.evaluate(gate => gate.fail());
      await expect(page.getByRole('alert')).toContainText(storageError);
      await assertNotice(page);
    } finally {
      await readGate.evaluate(gate => gate.fail());
      await readGate.dispose();
    }
    await refreshList(page, screen).click();
    await assertList(page, screen, true);

    const saved = await readStorage(page);
    await list(page, screen).getByRole('button', { name: screen.name, exact: true }).click();
    const nameInput = page.getByLabel(screen.title + ' 이름', { exact: true });
    const editedName = '저장 실패 후 편집 중';
    await nameInput.fill(editedName);

    const failedWrite = await page.evaluateHandle(storeName => {
      const originalPut = IDBObjectStore.prototype.put;
      const restore = () => { IDBObjectStore.prototype.put = originalPut; };
      IDBObjectStore.prototype.put = function (value, key) {
        const result = originalPut.call(this, value, key);
        if (this.name === storeName) {
          restore();
          this.transaction.abort();
        }
        return result;
      };
      return { restored: () => IDBObjectStore.prototype.put === originalPut, restore };
    }, screen.store);
    try {
      await page.getByRole('button', { name: screen.title + ' 저장', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText(storageError);
      await expect(nameInput).toHaveValue(editedName);
      expect(await failedWrite.evaluate(hook => hook.restored())).toBe(true);
      await assertNotice(page);
    } finally {
      await failedWrite.evaluate(hook => hook.restore());
      await failedWrite.dispose();
    }
    expect(await readStorage(page)).toEqual(saved);

    await page.reload();
    await assertList(page, screen, true);
    await list(page, screen).getByRole('button', { name: screen.name, exact: true }).click();
    await expect(nameInput).toHaveValue(screen.name);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: screen.title + ' 삭제', exact: true }).click();
    const deleted = screen === samples ? '샘플을' : '파티를';
    await expect(page.getByRole('status')).toHaveText(screen.name + ' ' + deleted + ' 삭제했습니다.');
    await assertList(page, screen, false);
    const other = screen === samples ? parties : samples;
    expect((await readStorage(page))[other.store]).toEqual(saved[other.store]);
  });
}
