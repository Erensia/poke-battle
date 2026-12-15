import { toID } from '@pkmn/sim';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { newBuild, newRecord, type Party } from '../src/builds.ts';
import { fixtureTeams } from '../src/engine/fixtures.ts';
import { battleFormats } from '../src/engine/formats.ts';
import { displayName } from '../src/engine/names.ts';

async function fixRunSeed(page: Page) {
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
}

async function tabTo(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  for (let tabs = 0; tabs < 40; tabs += 1) {
    if (await control.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
}

async function activate(page: Page, control: Locator) {
  await expect(control).toBeEnabled();
  await tabTo(page, control);
  await page.keyboard.press('Enter');
}

const moves = (group: Locator) => group.getByRole('button', { name: /PP \d+|발버둥/ });
const slots = (battle: Locator) => battle.getByRole('group', { name: /^아군 [AB] ·/ });
const replacements = (group: Locator) => group.getByRole('button', { name: /로 교체$/, disabled: false });

async function chooseDoubleMove(page: Page, slot: Locator) {
  await activate(page, moves(slot).first());
  const target = slot.getByRole('combobox', { name: /기술 대상/ });
  if (!await target.isVisible()) return;
  await tabTo(page, target);
  if (!await target.inputValue()) await page.keyboard.press('ArrowDown');
  await expect(target).not.toHaveValue('');
}

async function keyboardTurn(page: Page, battle: Locator, doubles: boolean) {
  if (!doubles) {
    const replacement = battle.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' });
    if (await replacement.isVisible()) {
      const substitute = replacement.getByRole('button').first();
      await expect(substitute).toBeFocused();
      await activate(page, substitute);
      return;
    }
    const skill = moves(battle).first();
    await expect(skill).toBeFocused();
    await activate(page, skill);
    await activate(page, battle.getByRole('button', { name: '기술 확정', exact: true }));
    return;
  }

  const confirmReplacement = battle.getByRole('button', { name: '교체 확정', exact: true });
  const replacing = await confirmReplacement.isVisible();
  await expect(replacing ? replacements(battle).first() : moves(battle).first()).toBeFocused();
  for (const slot of await slots(battle).all()) {
    if (replacing) {
      const candidate = replacements(slot).first();
      await activate(page, await candidate.isVisible() ? candidate : slot.getByRole('button', { name: '빈 자리로 두기' }));
    } else {
      await chooseDoubleMove(page, slot);
    }
  }
  await activate(page, replacing ? confirmReplacement : battle.getByRole('button', { name: '턴 확정', exact: true }));
}

test.describe.configure({ mode: 'parallel' });

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  for (const format of ['singles', 'doubles'] as const) {
    test(`${viewport.width}px ${battleFormats[format].label}을 키보드로 완주한다`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await fixRunSeed(page);
      await page.goto(`/battle/setup?mode=streak&format=${format}`);
      const battle = page.getByRole('region', { name: battleFormats[format].label, exact: true });
      await activate(page, battle.getByRole('button', { name: '새 도전 시작' }));

      const roster = battle.getByRole('group', { name: '선출 후보' });
      await expect(roster.getByRole('button').first()).toBeFocused();
      const doubles = format === 'doubles';
      const picks = doubles ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀'];
      for (const name of picks) await activate(page, roster.getByRole('button', { name: new RegExp(`^${name} `) }));
      const start = battle.getByRole('button', { name: '배틀 시작' });
      await tabTo(page, start);
      const clearance = await start.evaluate(button => {
        const adjacent = button.nextElementSibling?.getBoundingClientRect();
        if (!adjacent) return 0;
        const current = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        const spacing = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
        return Math.max(adjacent.left - current.right, adjacent.top - current.bottom) - spacing;
      });
      expect(clearance).toBeGreaterThanOrEqual(4);
      await activate(page, start);
      const field = battle.getByRole('group', { name: '배틀 필드' });
      await expect(field.locator('.form-emblem[aria-hidden=true]')).toHaveCount(doubles ? 4 : 2);
      await expect(field.getByRole('img')).toHaveCount(0);
      await expect(field.getByRole('progressbar')).toHaveCount(doubles ? 4 : 2);
      await expect(moves(battle).first()).toBeFocused();

      if (viewport.width === 360 && !doubles) {
        const trigger = battle.getByRole('button', { name: /데미지 분석 (열기|닫기)/ });
        await activate(page, trigger);
        await activate(page, battle.getByRole('button', { name: '분석 닫기', exact: true }));
        await expect(trigger).toBeFocused();
      }

      if (doubles) {
        await activate(page, slots(battle).first().getByRole('button', { name: '망나뇽(으)로 교체', exact: true }));
        await expect(slots(battle).nth(1).getByRole('button', { name: '망나뇽(으)로 교체', exact: true })).toBeDisabled();
        await chooseDoubleMove(page, slots(battle).nth(1));
        await activate(page, battle.getByRole('button', { name: '턴 확정', exact: true }));
      } else {
        await activate(page, battle.getByRole('group', { name: '교체', exact: true }).getByRole('button', { name: /^망나뇽 · HP/ }));
      }
      await expect(battle.getByText('망나뇽 출전', { exact: true })).toBeVisible();

      const finished = battle.getByRole('heading', { name: '경기 종료 · 패배' });
      for (let turn = 0; turn < 30; turn += 1) {
        await expect(battle).toHaveAttribute('aria-busy', 'false');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        if (await finished.isVisible()) break;
        await keyboardTurn(page, battle, doubles);
      }
      await expect(finished).toBeFocused();
      await activate(page, battle.getByRole('button', { name: '배틀 준비로' }));
      await expect(battle.getByRole('heading', { name: battleFormats[format].label, exact: true })).toBeFocused();
    });
  }
}

test('더블에서 키보드로 단일·다수·아군 대상 기술을 구분해 선택한다', async ({ page }) => {
  await fixRunSeed(page);
  const record = newRecord();
  const party: Party = { ...record, id: 'keyboard-targets', name: '대상 선택 연습', slots: fixtureTeams().player.map((set, index) => {
    const moves = index === 0 ? ['Flamethrower', 'Heat Wave'] : index === 1 ? ['Helping Hand', 'Thunderbolt'] : set.moves;
    const name = displayName(set.species);
    return { id: set.species, sourceSampleId: set.species, sourceRevision: 1, sourceDataVersion: record.dataVersion, name,
      build: { ...newBuild(), formId: toID(set.species), abilityId: toID(set.ability), itemId: toID(set.item) || null, moveIds: moves.map(toID) },
      labels: { form: name, ability: displayName(set.ability), nature: '노력', item: displayName(set.item), moves: moves.map(displayName) },
    };
  }) };

  await page.goto(`/battle/setup?mode=streak&format=doubles&party=${party.id}`);
  const battle = page.getByRole('region', { name: '더블배틀', exact: true });
  const start = battle.getByRole('button', { name: '새 도전 시작' });
  await expect(start).toBeDisabled();
  await expect(battle.getByText('최고 0연승', { exact: true })).toBeVisible();
  await page.evaluate(party => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('poke-battle');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction('parties', 'readwrite');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
      transaction.objectStore('parties').add(party);
    };
  }), party);
  await page.reload();
  await activate(page, start);
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of ['리자몽', '라이츄', '망나뇽', '팬텀']) await activate(page, roster.getByRole('button', { name: new RegExp(`^${name} `) }));
  await activate(page, battle.getByRole('button', { name: '배틀 시작' }));

  const [charizard, raichu] = [slots(battle).nth(0), slots(battle).nth(1)];
  await activate(page, charizard.getByRole('button', { name: /^화염방사/ }));
  const target = charizard.getByRole('combobox', { name: '아군 A 기술 대상' });
  await tabTo(page, target);
  await expect(target.getByRole('option', { name: /^상대/ })).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(target).toHaveValue('1');

  await activate(page, charizard.getByRole('button', { name: /^열풍/ }));
  await expect(target).toHaveCount(0);
  await activate(page, raichu.getByRole('button', { name: /^도우미/ }));
  const allyTarget = raichu.getByRole('combobox', { name: '아군 B 기술 대상' });
  await tabTo(page, allyTarget);
  await expect(allyTarget.getByRole('option', { name: '아군 A · 리자몽' })).toHaveCount(1);
  await expect(allyTarget.getByRole('option', { name: /^상대/ })).toHaveCount(0);
  await expect(allyTarget).toHaveValue('-1');
  await activate(page, battle.getByRole('button', { name: '턴 확정', exact: true }));
  await expect(battle.getByText('라이츄의 도우미 → 리자몽', { exact: true })).toBeVisible();
  await expect(battle.getByText(/^리자몽의 열풍/)).toBeVisible();
});
