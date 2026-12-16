import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { dataVersion, newBuild, newRecord, type Party } from '../src/builds.ts';
import type { BattleView, FieldView } from '../src/engine/battle.ts';
import type { EngineReply, EngineRequest } from '../src/engine/engine.worker.ts';

const party: Party = {
  ...newRecord(),
  id: 'p201-layout',
  name: '배치 검증 파티',
  slots: [
    { formId: 'charizard', abilityId: 'blaze', itemId: 'charizarditey', moveIds: ['flamethrower', 'willowisp', 'protect'] },
    { formId: 'raichu', abilityId: 'static', itemId: null, moveIds: ['nuzzle', 'thunderbolt', 'protect'] },
    { formId: 'gengar', abilityId: 'cursedbody', itemId: null, moveIds: ['selfdestruct', 'willowisp', 'protect'] },
    { formId: 'forretress', abilityId: 'sturdy', itemId: null, moveIds: ['explosion', 'protect', 'thunderwave'] },
    { formId: 'snorlax', abilityId: 'thickfat', itemId: null, moveIds: ['selfdestruct', 'rest'] },
    { formId: 'dragonite', abilityId: 'innerfocus', itemId: null, moveIds: ['dragonclaw', 'protect'] },
  ].map(build => ({
    id: build.formId,
    name: build.formId,
    sourceSampleId: build.formId,
    sourceRevision: 1,
    sourceDataVersion: dataVersion,
    build: { ...newBuild(), ...build },
    labels: { form: build.formId, ability: '', nature: '노력', item: '', moves: [] },
  })),
};

declare global {
  interface Window {
    layoutBattleView?: BattleView;
    renderEmptyLayoutSlot?: boolean;
  }
}

async function prepare(page: Page, format: 'singles' | 'doubles') {
  await page.addInitScript(() => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint32Array && array.length === 1) {
        array[0] = 42;
        return array;
      }
      return random(array);
    };
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (request: EngineRequest, transfer?: Transferable[] | StructuredSerializeOptions) {
      if (request.command?.type === 'submit' && window.renderEmptyLayoutSlot) {
        delete window.renderEmptyLayoutSlot;
        const prior = window.layoutBattleView;
        if (!prior || prior.phase !== 'actions') throw new Error('Expected an active double battle');
        const view = {
          ...prior,
          revision: prior.revision + 1,
          player: prior.player.map((slot, position) => position === 1 ? { ...slot, fighter: null } : slot),
          opponent: prior.opponent.map((slot, position) => position === 1 && slot ? { ...slot, hpPercent: null } : slot),
        };
        window.layoutBattleView = view;
        this.dispatchEvent(new MessageEvent<EngineReply>('message', { data: { id: request.id, response: { type: 'battle', view } } }));
        return;
      }
      if (request.command?.type === 'start' || request.command?.type === 'submit') {
        const observe = (event: MessageEvent<EngineReply>) => {
          if (event.data.id !== request.id) return;
          this.removeEventListener('message', observe);
          if (event.data.response.type === 'battle') window.layoutBattleView = event.data.response.view;
        };
        this.addEventListener('message', observe);
      }
      send.call(this, request, transfer ?? []);
    };
  });
  await page.goto('/battle/setup?mode=streak&format=' + format + '&party=' + party.id);
  const battle = page.getByRole('region', { name: format === 'singles' ? '싱글배틀' : '더블배틀', exact: true });
  const start = battle.getByRole('button', { name: '새 도전 시작' });
  await expect(start).toBeDisabled();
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
  await start.click();
  const roster = battle.getByRole('group', { name: '선출 후보' });
  const picks = format === 'singles' ? ['리자몽', '팬텀', '쏘콘'] : ['리자몽', '라이츄', '팬텀', '쏘콘'];
  for (const name of picks) await roster.getByRole('button', { name: new RegExp('^' + name + ' ') }).click();
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  await expect(battle.getByRole('heading', { name: '1턴' })).toBeVisible();
  await expect(battle).toHaveAttribute('aria-busy', 'false');
  return battle;
}

async function workerView(page: Page): Promise<FieldView> {
  return page.evaluate(() => {
    const view = window.layoutBattleView;
    if (!view || view.phase === 'selection') throw new Error('No field view recorded');
    return view;
  });
}

const statuses: Record<string, string> = { brn: '화상', par: '마비', slp: '잠듦', frz: '얼음', psn: '독', tox: '맹독' };

async function measureField(page: Page, run: TestInfo, stage: string, view: FieldView, screenshot = false) {
  const field = page.getByRole('group', { name: '배틀 필드' });
  const measure = await field.evaluate(element => {
    const box = (el: Element) => {
      const { left, right, top, bottom, width } = el.getBoundingClientRect();
      return { left, right, top, bottom, width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
    };
    const fieldBox = box(element);
    const style = getComputedStyle(element);
    const left = fieldBox.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const right = fieldBox.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const rows = Array.from(element.querySelectorAll(':scope > .field-side'), row => ({
      ...box(row),
      side: row.classList.contains('field-player') ? 'player' : 'opponent',
      gap: parseFloat(getComputedStyle(row).columnGap),
      cards: Array.from(row.children, card => {
        const progress = card.querySelector('progress');
        const name = card.querySelector('.field-name');
        const hpText = card.querySelector('.field-health');
        const content = [name, hpText].flatMap(child => {
          if (!child) return [];
          const range = document.createRange();
          range.selectNodeContents(child);
          return Array.from(range.getClientRects()).filter(rect => rect.width > 0)
            .map(rect => ({ left: rect.left, right: rect.right }));
        });
        return {
          ...box(card),
          label: card.getAttribute('aria-label'),
          name: name?.textContent ?? null,
          hpText: hpText?.textContent?.trim() ?? null,
          progress: progress?.getAttribute('value') ?? null,
          empty: card.textContent?.includes('빈 자리') ?? false,
          stats: !!card.querySelector('.field-stats'),
          content,
        };
      }),
    }));
    return { field: fieldBox, left, right, rootSize: parseFloat(getComputedStyle(document.documentElement).fontSize), rows };
  });
  const { left, right, rows, rootSize } = measure;
  const [opponent, ally] = rows;
  const doubles = view.format === 'doubles';
  const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
  expect(rows.map(row => row.side)).toEqual(['opponent', 'player']);
  near(ally.left, left);
  near(opponent.right, right);
  expect(ally.left).toBeLessThan(opponent.left);
  expect(opponent.top).toBeLessThan(ally.top);
  expect(opponent.bottom).toBeLessThanOrEqual(ally.top);
  expect(ally.top).toBeGreaterThan(opponent.bottom);
  expect(measure.field.scrollWidth).toBeLessThanOrEqual(measure.field.clientWidth);

  for (const row of rows) {
    const rowView = row.side === 'player' ? view.player.map(slot => slot.fighter) : view.opponent;
    const label = row.side === 'player' ? '아군' : '상대';
    near(row.width, Math.min((doubles ? 36.5 : 18) * rootSize, (right - left) * .94));
    expect(row.left).toBeGreaterThanOrEqual(left - 1);
    expect(row.right).toBeLessThanOrEqual(right + 1);
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    expect(row.cards).toHaveLength(doubles ? 2 : 1);
    expect(row.cards).toHaveLength(rowView.length);
    near(row.cards[0].left, row.left);
    near(row.cards.at(-1)!.right, row.right);
    if (doubles) {
      const [a, b] = row.cards;
      expect(a.left).toBeLessThan(b.left);
      expect(a.right).toBeLessThanOrEqual(b.left);
      near(a.top, b.top);
      near(a.width, b.width);
      for (const card of [a, b]) near(card.width, (row.width - row.gap) / 2);
    }
    for (const [index, card] of row.cards.entries()) {
      const expected = rowView[index];
      expect(card.label).toBe(doubles ? label + (index === 0 ? ' A' : ' B') : label);
      expect(card.left).toBeGreaterThanOrEqual(row.left - 1);
      expect(card.right).toBeLessThanOrEqual(row.right + 1);
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      for (const fragment of card.content) {
        expect(fragment.left).toBeGreaterThanOrEqual(card.left - 1);
        expect(fragment.right).toBeLessThanOrEqual(card.right + 1);
      }
      if (!expected) {
        expect(card.empty).toBe(true);
        expect(card.name).toBeNull();
        expect(card.progress).toBeNull();
        continue;
      }
      expect(card.name).toBe(expected.name);
      const hpPercent = 'hpPercent' in expected ? expected.hpPercent : Math.ceil(100 * expected.hp / expected.maxHp);
      const hp = 'hpPercent' in expected ? (expected.hpPercent === null ? 'HP 미확인' : 'HP ' + expected.hpPercent + '%')
        : 'HP ' + expected.hp + '/' + expected.maxHp;
      const status = hpPercent === 0 ? '기절' : statuses[expected.status ?? ''];
      expect(card.hpText).toBe(status ? hp + ' ' + status : hp);
      expect(card.progress).toBe(hpPercent === null ? null : String(hpPercent));
      expect(card.stats).toBe(row.side === 'player');
      if ('hpPercent' in expected) {
        for (const property of ['hp', 'maxHp', 'stats', 'ability', 'item', 'moves', 'actualFormId']) {
          expect(expected).not.toHaveProperty(property);
        }
      }
    }
  }

  await run.attach(stage, {
    body: JSON.stringify({ viewport: page.viewportSize(), stage, format: view.format, turn: view.turn, revision: view.revision,
      phase: view.phase, replacements: view.replacements, log: view.log, measure }, null, 2),
    contentType: 'application/json',
  });
  if (screenshot) await run.attach(stage + '-screen', { body: await field.screenshot(), contentType: 'image/png' });
}

for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
  test('P2-01 싱글 상태와 필드 배치 ' + viewport.width, async ({ page }, run) => {
    await page.setViewportSize(viewport);
    const battle = await prepare(page, 'singles');
    const ally = battle.getByRole('group', { name: '아군', exact: true });
    const verify = (stage: string, view: FieldView, screenshot = false) => measureField(page, run, stage, view, screenshot);

    const selected = await workerView(page);
    await verify('selection', selected);
    await battle.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
    await battle.getByRole('button', { name: /^화염방사/ }).click();
    await battle.getByRole('button', { name: '기술 확정' }).click();
    const skip = battle.getByRole('button', { name: '연출 건너뛰기' });
    await expect(skip).toBeVisible();
    await expect(ally.locator('[data-reveal=true]')).toHaveAttribute('data-form', 'charizardmegay');
    await verify('mega-stage', selected);
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    const mega = await workerView(page);
    expect(mega.player[0].fighter?.formId).toBe('charizardmegay');
    expect(mega.opponent[0]?.status).toBe('brn');
    expect(mega.opponent[0]!.hpPercent).toBeLessThan(100);
    await expect(battle.getByText('리자몽의 화염방사 → 괴력몬', { exact: true })).toBeVisible();
    await verify('mega-complete', mega, true);
    await verify('switch-before', mega);
    await battle.getByRole('group', { name: '교체', exact: true }).getByRole('button', { name: /^팬텀 · HP/ }).click();
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    const switched = await workerView(page);
    expect(switched.player[0].fighter?.formId).toBe('gengar');
    await verify('switch-after', switched);
    await battle.getByRole('button', { name: /^자폭/ }).click();
    await battle.getByRole('button', { name: '기술 확정' }).click();
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    const fainted = await workerView(page);
    expect(fainted.player[0].fighter?.hp).toBe(0);
    expect(fainted.phase).toBe('replacement');
    await verify('fainted-and-replacement-before', fainted);
    await battle.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' }).getByRole('button', { name: /^쏘콘 · HP/ }).click();
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    const replaced = await workerView(page);
    expect(replaced.player[0].fighter?.formId).toBe('forretress');
    expect(replaced.phase).toBe('actions');
    await verify('replacement-after', replaced);
  });

  test('P2-01 더블 상태와 필드 배치 ' + viewport.width, async ({ page }, run) => {
    await page.setViewportSize(viewport);
    const battle = await prepare(page, 'doubles');
    const commands = (slot: 'A' | 'B') => battle.getByRole('group', { name: new RegExp('^아군 ' + slot + ' ·') });
    const confirm = (name = '턴 확정') => battle.getByRole('button', { name, exact: true }).click();
    const settled = () => expect(battle).toHaveAttribute('aria-busy', 'false');
    const verify = (stage: string, view: FieldView, screenshot = false) => measureField(page, run, stage, view, screenshot);
    const selected = await workerView(page);
    await verify('selection', selected);
    await commands('A').getByRole('checkbox', { name: '메가진화 후 공격' }).check();
    await commands('A').getByRole('button', { name: /^방어/ }).click();
    await commands('B').getByRole('button', { name: /^볼부비부비/ }).click();
    await commands('B').getByLabel('아군 B 기술 대상').selectOption('1');
    await confirm();
    await expect(battle.getByRole('button', { name: '연출 건너뛰기' })).toBeVisible();
    const allyA = battle.getByRole('group', { name: '아군 A', exact: true });
    await expect(allyA.locator('[data-reveal=true]')).toHaveAttribute('data-form', 'charizardmegay');
    await verify('mega-stage', selected);
    await settled();

    const mega = await workerView(page);
    expect(mega.player.map(slot => slot.fighter?.formId)).toEqual(['charizardmegay', 'raichu']);
    expect(mega.player[1].fighter?.hp).toBe(0);
    expect(mega.opponent[0]?.status).toBe('par');
    expect(mega.opponent[0]!.hpPercent).toBeLessThan(100);
    expect(mega.phase).toBe('replacement');
    await expect(battle.getByText('라이츄의 볼부비부비 → 갸라도스', { exact: true })).toBeVisible();
    await verify('mega-complete-and-fainted', mega, true);
    await verify('replacement-before', mega);
    await commands('B').getByRole('button', { name: /^팬텀.*교체/ }).click();
    await confirm('교체 확정');
    await settled();
    const replaced = await workerView(page);
    expect(replaced.player.map(slot => slot.fighter?.formId)).toEqual(['charizardmegay', 'gengar']);
    await verify('replacement-after', replaced);
    await verify('switch-before', replaced);
    await commands('A').getByRole('button', { name: /^쏘콘.*교체/ }).click();
    await commands('B').getByRole('button', { name: /^방어/ }).click();
    await confirm();
    await settled();
    const switched = await workerView(page);
    expect(switched.player.map(slot => slot.fighter?.formId)).toEqual(['forretress', 'gengar']);
    await verify('switch-after', switched);

    await commands('A').getByRole('button', { name: /^대폭발/ }).click();
    await commands('B').getByRole('button', { name: /^자폭/ }).click();
    await confirm();
    await settled();
    const doubleFaint = await workerView(page);
    expect(doubleFaint.player.map(slot => slot.fighter?.hp)).toEqual([0, 0]);
    expect(doubleFaint.replacements).toBe(1);
    await verify('double-faint', doubleFaint);
    await commands('A').getByRole('button', { name: /^메가리자몽Y.*교체/ }).click();
    await expect(commands('B').getByRole('button', { name: /^메가리자몽Y.*교체/ })).toBeDisabled();
    await commands('B').getByRole('button', { name: '빈 자리로 두기' }).click();
    await confirm('교체 확정');
    await settled();
    const vacant = await workerView(page);
    expect(vacant.player[0].fighter?.formId).toBe('charizardmegay');
    expect(vacant.player[1].fighter?.hp).toBe(0);
    expect(vacant.player[1].required).toBe(false);
    await verify('pass-keeps-slot', vacant);
    await commands('A').getByRole('button', { name: /^화염방사/ }).click();
    await commands('A').getByLabel('아군 A 기술 대상').selectOption('2');
    await confirm();
    await settled();
    const afterPass = await workerView(page);
    await expect(battle.getByText('리자몽의 화염방사 → 루카리오', { exact: true })).toBeVisible();
    await verify('opponent-B-target-after-pass', afterPass);

    // The live engine retains the fainted fighter on pass. Test an empty slot and unknown public HP separately.
    await page.evaluate(() => { window.renderEmptyLayoutSlot = true; });
    await commands('A').getByRole('button', { name: /^화염방사/ }).click();
    await commands('A').getByLabel('아군 A 기술 대상').selectOption('2');
    await confirm();
    await settled();
    const empty = await workerView(page);
    expect(empty.player[1].fighter).toBeNull();
    expect(empty.opponent[1]?.hpPercent).toBeNull();
    await verify('null-slot-renderer-fixture', empty, true);
  });
}
