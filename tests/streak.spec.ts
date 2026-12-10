import { expect, test, type Page } from '@playwright/test';
import { toID } from '@pkmn/sim';
import { dataVersion, type Party, type Sample } from '../src/builds.ts';
import { validateBattleTeam } from '../src/engine/catalog.ts';
import { fixtureTeams, streakOpponent } from '../src/engine/fixtures.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

async function startBattle(page: Page, doubles = false) {
  const roster = page.getByRole('group', { name: '선출 후보' });
  const picks = doubles ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀'];
  for (const name of picks) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  await page.getByRole('button', { name: '배틀 시작' }).click();
  await expect(page.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
}

test('상대 팀을 시드로 재현하고 연속 라운드의 중복을 피하며 양쪽 형식에서 사용할 수 있다', () => {
  registerChampions();
  const rounds = [1, 2, 3, 4].map(round => streakOpponent({ runSeed: 42, round }));
  expect(rounds[0]).toEqual(streakOpponent({ runSeed: 42, round: 1 }));
  expect(rounds[3]).toEqual(rounds[0]);
  expect(new Set(rounds.slice(0, 3).map(opponent => opponent.name)).size).toBe(3);
  for (const { team } of rounds.slice(0, 3)) {
    validateBattleTeam(team, 'singles');
    validateBattleTeam(team, 'doubles');
  }
});

test('싱글 연승 도전에서 실제 승리 후 다음 경기로 진출하고 기권하면 최고 기록을 유지한다', async ({ page }) => {
  await page.addInitScript(() => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = 42;
        return array;
      }
      return getRandomValues(array);
    };
  });
  page.on('dialog', dialog => dialog.accept());

  await page.goto('/battle/setup');
  await page.getByRole('button', { name: '연승 챌린지', exact: true }).click();
  await page.getByRole('button', { name: '새 도전 시작', exact: true }).click();
  await expect(page.getByText('연승 챌린지 · 1라운드 · 상대 수비 팀')).toBeVisible();
  await startBattle(page);

  // 고정 시드와 기본 파티의 실제 경기에서 확인한 승리 경로다.
  const moves = ['에어슬래시', '에어슬래시', '교체 망나뇽', '드래곤클로', '드래곤클로', '드래곤클로', '교체 메가리자몽Y',
    '화염방사', '에어슬래시', '화염방사', '화염방사', '에어슬래시', '에어슬래시', '화염방사'];
  const battle = page.getByRole('region', { name: '싱글배틀', exact: true });
  await battle.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
  for (const action of moves) {
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    const swapping = action.startsWith('교체 ');
    const name = swapping ? `${action.slice(3)} · HP` : action;
    await battle.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    if (!swapping) await battle.getByRole('button', { name: '기술 확정', exact: true }).click();
  }

  await expect(battle.getByRole('heading', { name: '경기 종료 · 승리' })).toBeVisible();
  await expect(battle.getByText('1연승 · 최고 1연승 · 저장 완료')).toBeVisible();
  await battle.getByRole('button', { name: '다음 경기' }).click();
  await expect(battle.getByText('연승 챌린지 · 2라운드 · 상대 교체 팀')).toBeVisible();
  await startBattle(page);
  await battle.getByRole('button', { name: '기권', exact: true }).click();
  await expect(battle.getByRole('heading', { name: '경기 종료 · 기권' })).toBeVisible();
  await expect(battle.getByText('1연승 · 최고 1연승 · 저장 완료')).toBeVisible();
  await expect(battle.getByRole('button', { name: '다음 경기' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('지난 도전 · 1연승 · 기권')).toBeVisible();
  await expect(page.getByText('최고 1연승', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '더블배틀', exact: true }).click();
  await expect(page.getByText('최고 0연승', { exact: true })).toBeVisible();
});

function legacyRecords() {
  const info = { revision: 1, createdAt: '2026-12-09', updatedAt: '2026-12-09', schemaVersion: 1, dataVersion } as const;
  const samples: Sample[] = fixtureTeams().player.map(set => ({
    ...info, id: toID(set.species), name: set.species,
    build: { formId: toID(set.species), abilityId: toID(set.ability), natureId: toID(set.nature),
      itemId: set.item ? toID(set.item) : null, statPoints: set.evs, moveIds: set.moves.map(move => toID(move)) },
    labels: { form: set.species, ability: set.ability, nature: set.nature, item: set.item, moves: set.moves },
  }));
  const party: Party = { ...info, id: 'legacy-party', name: '기존 저장 파티', slots: samples.map(sample => ({
    id: sample.id, sourceSampleId: sample.id, sourceRevision: 1, sourceDataVersion: dataVersion,
    name: sample.name, build: sample.build, labels: sample.labels,
  })) };
  return { party, sample: samples[0] };
}

test('기존 저장소를 이전하고 더블 재접속과 여러 탭의 경기 결과를 각각 한 번만 반영한다', async ({ page, context }) => {
  await page.route('**/streak-test-storage', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/streak-test-storage');
  await page.evaluate(({ party, sample }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('poke-battle', 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      for (const [name, record] of [['samples', sample], ['parties', party]] as const) {
        const store = request.result.createObjectStore(name, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
        store.add(record);
      }
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
  }), legacyRecords());

  page.on('dialog', dialog => dialog.accept());
  await page.goto('/battle/setup?party=legacy-party');
  await page.getByRole('button', { name: '연승 챌린지', exact: true }).click();
  await page.getByRole('button', { name: '더블배틀', exact: true }).click();
  await expect(page.getByLabel('배틀 파티')).toHaveValue('legacy-party');
  await page.getByRole('button', { name: '새 도전 시작' }).click();
  const round = page.getByText(/^연승 챌린지 · 1라운드 · 상대 /);
  const originalOpponent = await round.textContent();
  await startBattle(page, true);
  for (const slot of await page.getByRole('group', { name: /^아군 [AB] ·/ }).all()) {
    await slot.getByRole('button', { name: /PP/ }).first().click();
    const target = slot.getByLabel(/기술 대상/);
    const foe = await target.locator('option').filter({ hasText: /^상대/ }).first().getAttribute('value');
    await target.selectOption(foe!);
  }
  const battle = page.getByRole('region', { name: '더블배틀', exact: true });
  const log = battle.getByRole('list');
  const openingLog = await log.textContent();
  await battle.getByRole('button', { name: '턴 확정' }).click();
  await expect(battle).toHaveAttribute('aria-busy', 'false');
  await expect(log).not.toHaveText(openingLog!);

  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('poke-battle');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('parties', 'readwrite');
      transaction.objectStore('parties').delete('legacy-party');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));

  await page.reload();
  await expect(page.getByText('진행 중 · 0연승 · 1라운드 · 기존 저장 파티')).toBeVisible();
  await page.getByRole('button', { name: '도전 이어하기' }).click();
  await expect(page.getByRole('heading', { name: '기존 저장 파티' })).toBeVisible();
  await expect(round).toHaveText(originalOpponent!);
  await startBattle(page, true);

  const other = await context.newPage();
  other.on('dialog', dialog => dialog.accept());
  await other.goto('/battle/setup?mode=streak&format=doubles');
  await other.getByRole('button', { name: '도전 이어하기' }).click();
  await startBattle(other, true);
  await page.getByRole('button', { name: '기권', exact: true }).click();
  await expect(page.getByText('0연승 · 최고 0연승 · 저장 완료')).toBeVisible();
  await other.getByRole('button', { name: '기권', exact: true }).click();
  await expect(other.getByRole('alert')).toContainText('다른 탭에서 이 라운드를 먼저 처리했습니다.');
  await other.getByRole('button', { name: '배틀 준비로' }).click();
  await expect(other.getByText('지난 도전 · 0연승 · 기권')).toBeVisible();
});

test('결과 저장이 중간에 실패하면 라운드를 유지하고 같은 경기 결과를 다시 저장한다', async ({ page, context }) => {
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/battle/setup?mode=streak');
  await page.getByRole('button', { name: '새 도전 시작' }).click();
  await startBattle(page);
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
  await page.getByRole('button', { name: '기권', exact: true }).click();
  await expect(page.getByRole('heading', { name: '경기 종료 · 기권' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('브라우저 저장소를 사용할 수 없습니다.');
  await expect(page.getByRole('button', { name: '다음 경기' })).toHaveCount(0);

  const other = await context.newPage();
  await other.goto('/battle/setup?mode=streak');
  await expect(other.getByText('진행 중 · 0연승 · 1라운드 · 기본 연습 파티')).toBeVisible();
  await page.getByRole('button', { name: '결과 저장 다시 시도' }).click();
  await expect(page.getByText('0연승 · 최고 0연승 · 저장 완료')).toBeVisible();
  await other.reload();
  await expect(other.getByText('지난 도전 · 0연승 · 기권')).toBeVisible();
});
