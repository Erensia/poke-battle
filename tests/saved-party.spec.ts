import { expect, test, type Page } from '@playwright/test';

const samples = [
  ['선발 리자몽', 'charizard', 'flamethrower', 'airslash'],
  ['라이츄 샘플', 'raichu', 'thunderbolt'],
  ['피카츄 샘플', 'pikachu', 'thunderbolt'],
  ['망나뇽 샘플', 'dragonite', 'dragonclaw'],
  ['핫삼 샘플', 'scizor', 'bulletpunch'],
  ['팬텀 샘플', 'gengar', 'shadowball'],
] as const;

async function addSample(page: Page, [name, form, move, second]: readonly string[]) {
  await page.getByRole('button', { name: '새 샘플', exact: true }).click();
  await page.getByLabel('샘플 이름').fill(name);
  await page.getByLabel('포켓몬', { exact: true }).selectOption(form);
  await page.getByLabel('기술 1', { exact: true }).selectOption(move);
  if (second) await page.getByLabel('기술 2', { exact: true }).selectOption(second);
}

async function saveSample(page: Page, name: string) {
  await page.getByRole('button', { name: '샘플 저장' }).click();
  await expect(page.getByRole('status')).toHaveText(`${name} 샘플을 저장했습니다.`);
}

async function addSlot(page: Page, name: string, form: string) {
  await page.getByLabel('추가할 샘플').selectOption({ label: `${name} · ${form}` });
  await page.getByRole('button', { name: '슬롯에 추가' }).click();
}

test('샘플과 파티를 다시 불러오고 저장한 파티로 싱글을 완주한다', async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto('/samples');
  for (const sample of samples) {
    await addSample(page, sample);
    if (sample[1] === 'charizard') {
      await page.getByLabel('특성', { exact: true }).selectOption('solarpower');
      await page.getByLabel('성격', { exact: true }).selectOption('modest');
      await page.getByLabel('지닌물건', { exact: true }).selectOption('charizarditey');
      await page.getByLabel('HP', { exact: true }).fill('20');
      await page.getByLabel('특수공격', { exact: true }).fill('32');
    }
    if (sample[1] === 'raichu') {
      await page.getByLabel('지닌물건', { exact: true }).selectOption({ label: '풍선' });
    }
    await saveSample(page, sample[0]);
  }

  await page.reload();
  await page.getByRole('button', { name: samples[0][0], exact: true }).click();
  await expect(page.getByLabel('특성', { exact: true })).toHaveValue('solarpower');
  await expect(page.getByLabel('성격', { exact: true })).toHaveValue('modest');
  await expect(page.getByLabel('지닌물건', { exact: true })).toHaveValue('charizarditey');
  await expect(page.getByLabel('HP', { exact: true })).toHaveValue('20');
  await expect(page.getByLabel('특수공격', { exact: true })).toHaveValue('32');
  await expect(page.getByLabel('기술 1', { exact: true })).toHaveValue('flamethrower');
  await expect(page.getByLabel('기술 2', { exact: true })).toHaveValue('airslash');

  await page.getByRole('navigation').getByRole('link', { name: '파티 편성' }).click();
  await page.getByLabel('파티 이름').fill('내 연습 파티');
  const names = ['리자몽', '라이츄', '피카츄', '망나뇽', '핫삼', '팬텀'];
  for (const [index, sample] of samples.entries()) await addSlot(page, sample[0], names[index]);
  await page.getByRole('button', { name: '2번 슬롯 아래로' }).click();
  await page.getByRole('button', { name: '파티 저장' }).click();
  await expect(page.getByRole('status')).toHaveText('내 연습 파티 파티를 저장했습니다.');

  // 이전 버전에서 저장한 영어 표시명으로 복원해 기존 데이터도 한국어로 보이는지 확인한다.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('poke-battle');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('parties', 'readwrite');
      const store = transaction.objectStore('parties');
      const lookup = store.getAll();
      lookup.onsuccess = () => {
        const party = lookup.result[0];
        party.slots[2].labels.item = 'Air Balloon';
        store.put(party);
      };
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  }));

  await page.getByRole('navigation').getByRole('link', { name: '포켓몬 샘플' }).click();
  await page.getByRole('button', { name: samples[0][0], exact: true }).click();
  await page.getByLabel('기술 1', { exact: true }).selectOption('');
  await saveSample(page, samples[0][0]);

  await page.getByRole('navigation').getByRole('link', { name: '파티 편성' }).click();
  await page.getByRole('button', { name: '내 연습 파티', exact: true }).click();
  const slots = page.getByRole('group', { name: '편성 슬롯 (6/6)' }).getByRole('listitem');
  await expect(slots).toHaveCount(6);
  await expect(slots.nth(1)).toContainText('피카츄 샘플');
  await expect(slots.nth(2)).toContainText('라이츄 샘플');
  await expect(slots.nth(2)).toContainText('지닌물건 풍선');
  await expect(slots.first()).toContainText('화염방사 · 에어슬래시');
  await page.getByRole('button', { name: '1번 슬롯 원본에서 갱신' }).click();
  await expect(slots.first()).not.toContainText('화염방사');
  await page.getByRole('navigation').getByRole('link', { name: '포켓몬 샘플' }).click();
  await page.getByRole('button', { name: samples[0][0], exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '샘플 삭제' }).click();
  await expect(page.getByRole('status')).toHaveText(`${samples[0][0]} 샘플을 삭제했습니다.`);
  await page.getByRole('navigation').getByRole('link', { name: '파티 편성' }).click();
  await page.getByRole('button', { name: '내 연습 파티', exact: true }).click();
  await expect(slots.first()).toContainText('원본 샘플을 찾을 수 없습니다.');
  await expect(slots.first()).toContainText('화염방사 · 에어슬래시');
  await page.getByRole('link', { name: '저장한 파티로 배틀 준비' }).click();

  const singles = page.getByRole('region', { name: '싱글배틀' });
  await expect(page.getByLabel('배틀 파티').locator('option:checked')).toHaveText('내 연습 파티 (6/6)');
  await singles.getByRole('button', { name: '선출 준비' }).click();
  const roster = singles.getByRole('group', { name: '선출 후보' });
  for (const name of ['선발 리자몽', '라이츄 샘플', '피카츄 샘플']) await roster.getByRole('button', { name }).click();
  await singles.getByRole('button', { name: '배틀 시작' }).click();
  await expect(singles.getByText('HP 173/173')).toBeVisible();
  await singles.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
  const moves = singles.getByRole('group', { name: '기술' });
  await moves.getByRole('button', { name: '화염방사' }).click();
  await moves.getByRole('button', { name: '기술 확정' }).click();
  await expect(singles.getByText('메가리자몽Y', { exact: true })).toBeVisible();

  const done = singles.getByRole('heading', { name: /경기 종료 · (승리|패배|무승부)/ });
  for (let actions = 0; actions < 25 && !await done.isVisible(); actions += 1) {
    await expect(singles).toHaveAttribute('aria-busy', 'false');
    const replacement = singles.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' });
    if (await replacement.isVisible()) await replacement.getByRole('button').first().click();
    else if (!await done.isVisible()) {
      await moves.getByRole('button').first().click();
      await moves.getByRole('button', { name: '기술 확정' }).click();
    }
  }
  await expect(done).toBeVisible();
  await singles.getByRole('button', { name: '파티·형식 변경' }).click();
  await page.getByRole('group', { name: '배틀 형식' }).getByRole('button', { name: '더블배틀' }).click();
  const doubles = page.getByRole('region', { name: '더블배틀' });
  await doubles.getByRole('button', { name: '선출 준비' }).click();
  const doubleRoster = doubles.getByRole('group', { name: '선출 후보' });
  for (const name of ['선발 리자몽', '라이츄 샘플', '피카츄 샘플', '망나뇽 샘플']) {
    await doubleRoster.getByRole('button', { name }).click();
  }
  await doubles.getByRole('button', { name: '배틀 시작 (4/4)' }).click();
  await expect(doubles.getByRole('group', { name: '아군 A · 리자몽' }).getByRole('button', { name: '화염방사' })).toBeVisible();
  await expect(doubles.getByRole('group', { name: '아군 B · 라이츄' })).toBeVisible();
});

test('호환되지 않는 기술과 포인트 배분, 참가할 수 없는 파티를 거부한다', async ({ page }) => {
  await page.goto('/samples');
  await addSample(page, samples[0]);
  await page.getByLabel('HP', { exact: true }).fill('33');
  await page.getByLabel('포켓몬', { exact: true }).selectOption('raichu');
  await page.getByRole('button', { name: '샘플 저장' }).click();
  await expect(page.getByRole('alert')).toContainText('배울 수 없는 기술');
  await expect(page.getByRole('alert')).toContainText('0~32');
  await expect(page.getByLabel('HP', { exact: true })).toHaveValue('33');
  await addSample(page, samples[0]);
  await page.getByLabel('지닌물건', { exact: true }).selectOption('charizarditey');
  await saveSample(page, samples[0][0]);

  await page.goto('/parties');
  await page.getByLabel('파티 이름').fill('중복 파티');
  for (let slot = 0; slot < 5; slot += 1) await addSlot(page, samples[0][0], '리자몽');
  await page.getByRole('button', { name: '파티 저장' }).click();
  await page.getByRole('link', { name: '저장한 파티로 배틀 준비' }).click();
  await expect(page.getByLabel('배틀 파티').locator('option:checked')).toHaveText('중복 파티 (5/6)');
  await page.getByRole('button', { name: '선출 준비' }).click();
  await expect(page.getByRole('alert')).toContainText('포켓몬 6마리');
  await expect(page.getByRole('alert')).toContainText('같은 종이 이미 편성');
  await expect(page.getByRole('alert')).toContainText('지닌물건 중복 · 리자몽나이트Y');
  await expect(page.getByRole('group', { name: '선출 후보' })).toHaveCount(0);
});

test('다른 탭의 수정과 충돌하면 기존 데이터와 작성 중인 내용을 유지한다', async ({ page, context }) => {
  await page.goto('/samples');
  await addSample(page, samples[0]);
  await saveSample(page, samples[0][0]);

  const other = await context.newPage();
  await other.goto('/samples');
  await other.getByRole('button', { name: samples[0][0], exact: true }).click();
  await page.getByLabel('샘플 이름').fill('먼저 저장한 이름');
  await saveSample(page, '먼저 저장한 이름');

  await other.getByLabel('샘플 이름').fill('편집 중인 이름');
  await other.getByRole('button', { name: '샘플 저장' }).click();
  await expect(other.getByRole('alert')).toContainText('다른 탭에서 이 항목을 수정하거나 삭제했습니다.');
  await expect(other.getByLabel('샘플 이름')).toHaveValue('편집 중인 이름');
  await other.getByRole('button', { name: '목록 새로고침' }).click();
  await expect(other.getByRole('button', { name: '먼저 저장한 이름', exact: true })).toBeVisible();
  await expect(other.getByLabel('샘플 이름')).toHaveValue('편집 중인 이름');
});
