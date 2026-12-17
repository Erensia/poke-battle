import { chromium, expect, test, type Page, type TestInfo } from '@playwright/test';
import type { BattleView, FieldView } from '../src/engine/battle.ts';
import type { AnalysisResult } from '../src/engine/damage-preview.ts';
import type { EngineReply, EngineRequest } from '../src/engine/engine.worker.ts';
import { spriteBase, type SpriteManifest } from '../src/sprites.ts';

type Held = { worker: Worker; request: EngineRequest };
type Harness = {
  view?: BattleView;
  commands: EngineRequest['command'][];
  held: Held[];
  hold: EngineRequest['command']['type'][];
  forward: (entry: Held) => void;
  reply: (entry: Held, response: EngineReply['response']) => void;
};

declare global { interface Window { battleUiHarness: Harness } }

async function instrument(page: Page) {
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
    const harness: Harness = {
      commands: [], held: [], hold: [],
      forward: ({ worker, request }) => send.call(worker, request, []),
      reply: ({ worker, request }, response) =>
        worker.dispatchEvent(new MessageEvent('message', { data: { id: request.id, response } })),
    };
    window.battleUiHarness = harness;
    Worker.prototype.postMessage = function (request: EngineRequest, transfer?: Transferable[] | StructuredSerializeOptions) {
      harness.commands.push(request.command);
      const observe = (event: MessageEvent<EngineReply>) => {
        if (event.data.id !== request.id) return;
        this.removeEventListener('message', observe);
        if (event.data.response.type === 'battle') harness.view = event.data.response.view;
      };
      this.addEventListener('message', observe);
      if (harness.hold.includes(request.command.type)) harness.held.push({ worker: this, request });
      else send.call(this, request, transfer ?? []);
    };
  });
}

async function start(page: Page, format: 'singles' | 'doubles', base = '') {
  await instrument(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(base + '/battle/setup?mode=streak&format=' + format);
  const battle = page.getByRole('region', { name: format === 'doubles' ? '더블배틀' : '싱글배틀', exact: true });
  await battle.getByRole('button', { name: '새 도전 시작' }).click();
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of format === 'doubles' ? ['리자몽', '라이츄', '망나뇽', '팬텀'] : ['리자몽', '망나뇽', '팬텀']) {
    await roster.getByRole('button', { name: new RegExp('^' + name + ' ') }).click();
  }
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
  await expect(battle).toHaveAttribute('aria-busy', 'false');
  return battle;
}

async function chooseDouble(page: Page) {
  const a = page.getByRole('group', { name: '아군 A · 리자몽' });
  const b = page.getByRole('group', { name: '아군 B · 라이츄' });
  await a.getByRole('button', { name: '화염방사' }).click();
  await a.getByLabel('아군 A 기술 대상').selectOption('1');
  await b.getByRole('button', { name: /팬텀.*교체/ }).click();
  return { a, b };
}

function record(run: TestInfo, name: string, data: unknown) {
  return run.attach(name, { body: JSON.stringify(data, null, 2), contentType: 'application/json' });
}

function contrast(first: string, second: string) {
  const luminance = (color: string) => {
    const channels = color.match(/\d+/g)!.slice(0, 3).map(part => {
      const value = Number(part) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function capture(page: Page, run: TestInfo, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: run.outputPath(name + '.png'), fullPage: true, animations: 'disabled' });
}

if (process.env.P203_BASELINE_URL) {
  test('P2-03 기준과 후보의 네 화면 및 실제 Worker 명령을 비교한다', async ({ browser }, run) => {
    test.setTimeout(120_000);
    const records = [];
    for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
      for (const format of ['singles', 'doubles'] as const) {
        const results = [];
        for (const [variant, url] of [['baseline', process.env.P203_BASELINE_URL!], ['candidate', run.project.use.baseURL!]]) {
          const page = await browser.newPage({ viewport });
          const manifest: SpriteManifest = await (await page.request.get(url + '/sprite-manifest.json')).json();
          const externalImages: string[] = [];
          page.on('request', request => {
            if (request.resourceType() === 'image' && new URL(request.url()).origin !== url) externalImages.push(request.url());
          });
          const battle = await start(page, format, url);
          if (format === 'doubles') {
            const { a, b } = await chooseDouble(page);
            await expect(a.getByRole('button', { name: /팬텀.*교체/ })).toBeDisabled();
            await a.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
            await expect(b.getByRole('button', { name: /팬텀.*교체/ })).toHaveAttribute('aria-pressed', 'true');
          } else {
            await battle.getByRole('button', { name: '화염방사' }).click();
            await battle.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
          }
          if (format === 'doubles') await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
          await capture(page, run, [variant, format, viewport.width].join('-'));
          await battle.getByRole('button', { name: format === 'doubles' ? '턴 확정' : '기술 확정', exact: true }).click();
          await expect(battle).toHaveAttribute('aria-busy', 'false');
          const commands = await page.evaluate(() => window.battleUiHarness.commands.filter(command =>
            command.type === 'start' || command.type === 'submit'));
          expect(commands.filter(command => command.type === 'submit')).toHaveLength(1);
          if (variant === 'baseline') expect(externalImages).toEqual([]);
          else {
            const allowed = new Set(manifest.entries.map(entry => spriteBase + entry.path));
            expect(externalImages.every(image => allowed.has(image))).toBe(true);
            expect(externalImages).toContain(spriteBase + 'sprites/pokemon/back/6.png');
          }
          results.push({ variant, commands, externalImages });
          await page.close();
        }
        expect(results[1].commands).toEqual(results[0].commands);
        records.push({ viewport, format, results });
      }
    }
    await record(run, 'worker-command-parity', records);
  });

  test('P2-03 같은 오리진의 기준 저장 데이터를 후보에서 이어서 처리한다', async ({ page }, run) => {
    const base = run.project.use.baseURL!;
    const baseline = process.env.P203_BASELINE_URL!;
    const baselineRoute = base + '/**';
    await page.route(baselineRoute, async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: baseline + url.pathname + url.search });
      await route.fulfill({ response });
    });
    page.on('dialog', dialog => dialog.accept());
    await start(page, 'singles', base);
    const initial = await storageSummary(page);
    expect(initial.progress).toHaveLength(1);
    expect(initial.matches).toHaveLength(0);
    await page.unroute(baselineRoute);
    await page.goto(base + '/battle/setup?mode=streak');
    await page.locator('.battle-ui').getByRole('button', { name: '도전 이어하기' }).click();
    const roster = page.getByRole('group', { name: '선출 후보' });
    for (const name of ['리자몽', '망나뇽', '팬텀']) {
      await roster.getByRole('button', { name: new RegExp('^' + name + ' ') }).click();
    }
    await page.getByRole('button', { name: '배틀 시작' }).click();
    await page.getByRole('button', { name: '기권', exact: true }).click();
    await expect(page.getByRole('heading', { name: '경기 종료 · 기권' })).toBeVisible();
    await expect(page.getByText('0연승 · 최고 0연승 · 저장 완료')).toBeVisible();
    await page.reload();
    await expect(page.getByText('지난 도전 · 0연승 · 기권')).toBeVisible();
    const final = await storageSummary(page);
    expect(final.version).toBe(initial.version);
    expect(final.stores).toEqual(initial.stores);
    expect(final.progress).toEqual(initial.progress);
    expect(final.matches).toHaveLength(1);
    await record(run, 'same-origin-save-compatibility', { origin: base, initial, final });
  });

  test('P2-03 허용된 빈 대상·대상 입력 없는 기술·강제 교체의 전송 계약을 기준과 비교한다', async ({ browser }, run) => {
    test.setTimeout(75_000);
    const results = [];
    for (const [variant, url] of [['baseline', process.env.P203_BASELINE_URL!], ['candidate', run.project.use.baseURL!]]) {
      const page = await browser.newPage();
      const battle = await start(page, 'doubles', url);
      const { a, b } = await chooseDouble(page);
      const confirm = battle.getByRole('button', { name: '턴 확정', exact: true });
      await a.getByRole('checkbox', { name: '메가진화 후 공격' }).check();
      await a.getByRole('button', { name: /망나뇽.*교체/ }).click();
      await expect(b.getByRole('button', { name: /망나뇽.*교체/ })).toBeDisabled();
      await a.getByRole('button', { name: '화염방사' }).click();
      await expect(a.getByRole('checkbox', { name: '메가진화 후 공격' })).not.toBeChecked();
      await expect(confirm).toBeDisabled();
      await a.getByLabel('아군 A 기술 대상').selectOption('1');
      await page.evaluate(() => { window.battleUiHarness.hold = ['submit']; });
      await confirm.click();
      await injectNextView(page, 'targets');
      await a.getByRole('button', { name: '화염방사' }).click();
      await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
      await expect(a.getByRole('option', { name: '상대 A · 빈 자리' })).toHaveCount(1);
      await b.getByRole('button', { name: '10만볼트' }).click();
      await expect(b.getByLabel('아군 B 기술 대상')).toHaveCount(0);
      await confirm.click();
      await injectNextView(page, 'replacement');
      const replace = battle.getByRole('button', { name: '교체 확정', exact: true });
      await a.getByRole('button', { name: /망나뇽.*교체/ }).click();
      await expect(replace).toBeDisabled();
      await b.getByRole('button', { name: '빈 자리로 두기' }).click();
      await replace.click();
      const held = await page.evaluate(() => window.battleUiHarness.held.map(entry => entry.request.command));
      expect(held).toHaveLength(3);
      expect(held[1]).toMatchObject({ actions: [{ type: 'move', position: 0, target: 1 }, { type: 'move', position: 1 }] });
      expect(held[2]).toMatchObject({ actions: [{ type: 'switch', position: 0 }, { type: 'pass', position: 1 }] });
      results.push({ variant, held });
      await page.close();
    }
    expect(results[1].held).toEqual(results[0].held);
    await record(run, 'controlled-worker-boundary-parity', results);
  });
}

async function injectNextView(page: Page, stage: 'targets' | 'replacement') {
  await page.evaluate(stage => {
    const harness = window.battleUiHarness;
    const prior = harness.view as FieldView;
    const submission = harness.held.at(-1)!;
    const view: FieldView = {
      ...prior,
      revision: prior.revision + 1,
      phase: stage === 'replacement' ? 'replacement' : 'actions',
      replacements: stage === 'replacement' ? 1 : 0,
      player: prior.player.map((slot, position) => ({
        ...slot, required: true,
        moves: stage === 'replacement' ? [] : slot.moves.map(move => ({
          ...move, targets: position === 0 ? [{ location: 1, label: '상대 A · 빈 자리' }] : [],
        })),
        canMega: stage === 'targets' && slot.canMega,
        canSwitch: true,
      })),
      opponent: stage === 'targets' ? prior.opponent.map((slot, position) => position ? slot : null) : prior.opponent,
    };
    harness.reply(submission, { type: 'battle', view });
  }, stage);
  await expect(page.getByRole('region', { name: '더블배틀', exact: true })).toHaveAttribute('aria-busy', 'false');
}

async function storageSummary(page: Page) {
  return page.evaluate(() => new Promise<{
    version: number; stores: string[]; progress: IDBValidKey[]; matches: IDBValidKey[];
  }>((resolve, reject) => {
    const open = indexedDB.open('poke-battle');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['modeProgress', 'appliedMatches'], 'readonly');
      const progress = tx.objectStore('modeProgress').getAllKeys();
      const matches = tx.objectStore('appliedMatches').getAllKeys();
      tx.oncomplete = () => {
        resolve({ version: db.version, stores: Array.from(db.objectStoreNames), progress: progress.result, matches: matches.result });
        db.close();
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
}

test('P2-03 9개 반응형 경계에서 열린 분석과 선택·포커스를 보존한다', async ({ page }, run) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const battle = await start(page, 'doubles');
  const { a, b } = await chooseDouble(page);
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  await panel.getByRole('button', { name: '분석 닫기', exact: true }).focus();
  const container = page.locator('.battle-turn');
  const samples = [];
  for (const width of [959, 960, 961]) {
    await page.setViewportSize({ width, height: 800 });
    for (const available of [607, 608, 609]) {
      await container.evaluate((element, available) => { element.style.width = available + 'px'; }, available);
      const layout = await container.evaluate(element => {
        const grid = element.querySelector('.battle-turn-layout')!;
        const [actions, support] = [...grid.children].map(child => child.getBoundingClientRect().toJSON());
        return {
          root: getComputedStyle(document.documentElement).fontSize,
          viewport: innerWidth, available: element.clientWidth,
          columns: getComputedStyle(grid).gridTemplateColumns,
          actions, support,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          active: document.activeElement?.textContent,
        };
      });
      const two = width >= 960 && available >= 608;
      expect(layout.root).toBe('16px');
      expect(layout.available).toBe(available);
      expect(layout.columns.split(' ')).toHaveLength(two ? 2 : 1);
      expect(layout.overflow).toBeLessThanOrEqual(0);
      if (two) {
        expect(layout.actions.right).toBeLessThan(layout.support.left);
        expect(Math.abs(layout.actions.width / layout.support.width - 1.5)).toBeLessThan(0.01);
      } else expect(layout.actions.bottom).toBeLessThan(layout.support.top);
      await expect(panel).toBeVisible();
      await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
      await expect(b.getByRole('button', { name: /팬텀.*교체/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(panel.getByRole('button', { name: '분석 닫기', exact: true })).toBeFocused();
      await expect(battle.getByRole('button', { name: '턴 확정', exact: true })).toBeEnabled();
      samples.push(layout);
    }
  }
  await record(run, 'responsive-boundaries', samples);
  await panel.getByRole('button', { name: '분석 닫기', exact: true }).click();
  const trigger = battle.getByRole('button', { name: '배틀 기록 보기' });
  await trigger.click();
  await expect(battle.getByRole('heading', { name: '최근 배틀 기록' })).toBeFocused();
  await battle.getByRole('button', { name: '행동으로 돌아가기' }).click();
  await expect(trigger).toBeFocused();
  await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
  await expect(battle.getByRole('button', { name: '턴 확정', exact: true })).toBeEnabled();
});

test('P2-03 동일 리비전 제출 오류와 사용자 포커스를 보존하고 새 단계에서 복구한다', async ({ page }, run) => {
  const battle = await start(page, 'doubles');
  const { a, b } = await chooseDouble(page);
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  await expect(panel.getByText(/선택한 공격 대상/)).toBeVisible();
  await page.evaluate(() => { window.battleUiHarness.hold = ['submit', 'damage-analysis']; });
  const confirm = battle.getByRole('button', { name: '턴 확정', exact: true });
  const recordTrigger = battle.getByRole('button', { name: '배틀 기록 보기' });
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await confirm.evaluate((button: HTMLButtonElement) => button.click());
  await recordTrigger.focus();
  await page.evaluate(() => {
    const harness = window.battleUiHarness;
    const submission = harness.held.find(entry => entry.request.command.type === 'submit')!;
    harness.reply(submission, { type: 'error', error: '동일 리비전 시험 오류' });
  });
  await expect(battle.getByRole('alert')).toContainText('동일 리비전 시험 오류');
  await expect(recordTrigger).toBeFocused();
  await expect(panel).toBeVisible();
  await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
  await expect(b.getByRole('button', { name: /팬텀.*교체/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(confirm).toBeEnabled();
  const before = await page.evaluate(() => window.battleUiHarness.commands.filter(command => command.type === 'submit'));
  expect(before).toHaveLength(1);

  await confirm.click();
  await panel.getByRole('button', { name: '분석 닫기', exact: true }).focus();
  const stage = await page.evaluate(() => {
    const harness = window.battleUiHarness;
    const prior = harness.view as FieldView;
    const submission = harness.held.filter(entry => entry.request.command.type === 'submit').at(-1)!;
    const replacement: FieldView = {
      ...prior, revision: prior.revision + 1, phase: 'replacement', replacements: 1,
      player: prior.player.map((slot, index) => ({ ...slot, required: index === 0, moves: [], canMega: false, canSwitch: index === 0 })),
    };
    harness.reply(submission, { type: 'battle', view: replacement });
    return { previous: prior.revision, next: replacement.revision };
  });
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: /망나뇽.*교체/ })).toBeFocused();
  await expect(battle.getByRole('button', { name: '교체 확정' })).toBeDisabled();
  await record(run, 'revision-rejection-focus', { before, stage, focused: await page.evaluate(() => document.activeElement?.textContent) });
});

test('P2-03 이전 경기와 리비전의 분석 응답은 현재 초안·포커스를 바꾸지 않는다', async ({ page }, run) => {
  const battle = await start(page, 'doubles');
  await chooseDouble(page);
  await page.evaluate(() => { window.battleUiHarness.hold = ['damage-analysis', 'submit']; });
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const ability = panel.getByLabel('상대 특성 가정');
  await expect(ability.locator('option').nth(1)).toBeAttached();
  await ability.selectOption({ index: 1 });
  await expect.poll(() => page.evaluate(() => window.battleUiHarness.held.filter(entry => entry.request.command.type === 'damage-analysis').length))
    .toBeGreaterThan(0);
  await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
  const requestKeys = await page.evaluate(() => {
    const harness = window.battleUiHarness;
    const old = harness.held.find(entry => entry.request.command.type === 'damage-analysis')!;
    const command = old.request.command;
    if (command.type !== 'damage-analysis') throw new Error('Missing analysis request');
    const prior = harness.view as FieldView;
    const next = { ...prior, turn: prior.turn + 1, revision: prior.revision + 1, battleId: 'p203-other-match' };
    const submit = harness.held.find(entry => entry.request.command.type === 'submit')!;
    harness.reply(submit, { type: 'battle', view: next });
    return { old: { battleId: command.battleId, revision: command.revision }, current: { battleId: next.battleId, revision: next.revision } };
  });
  await expect(battle.getByRole('heading', { name: '2턴', exact: true })).toBeVisible();
  await expect(battle.getByRole('button', { name: '턴 확정', exact: true })).toBeDisabled();
  const focus = await page.evaluate(() => document.activeElement?.textContent);
  await page.evaluate(() => {
    const harness = window.battleUiHarness;
    const old = harness.held.find(entry => entry.request.command.type === 'damage-analysis')!;
    const command = old.request.command;
    if (command.type !== 'damage-analysis') throw new Error('Missing held analysis');
    const result: AnalysisResult = {
      battleId: command.battleId, revision: command.revision, version: '폐기할 이전 경기 결과',
      weather: { status: 'indeterminate', candidate: 'sunnyday', source: 'field', omittedUnrevealedSlots: false },
      outgoing: { state: 'unavailable', reason: 'weather-unresolved', message: '폐기할 이전 피해' },
      incoming: { state: 'unavailable', reason: 'weather-unresolved', message: '폐기할 이전 피해' },
    };
    harness.reply(old, { type: 'damage-analysis', result });
  });
  await expect(battle.getByText(/폐기할 이전/)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(focus);
  await record(run, 'stale-analysis-identities', requestKeys);
});

test('P2-03 포커스·선택 대비와 HP 미확인·기절·빈 슬롯의 DOM을 대조한다', async ({ page }, run) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const battle = await start(page, 'doubles');
  const firstMove = battle.getByRole('group', { name: '아군 A · 리자몽' }).getByRole('button', { name: '화염방사' });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(firstMove).toBeFocused();
  const sampleStyles = () => firstMove.evaluate(element => {
    const style = getComputedStyle(element);
    const surface = getComputedStyle(element.closest('fieldset')!).backgroundColor;
    return { color: style.color, surface, background: style.backgroundColor, shadow: style.boxShadow,
      outline: style.outlineColor, outlineWidth: style.outlineWidth, offset: style.outlineOffset };
  });
  const focus = await sampleStyles();
  expect(focus.outline).toBe('rgb(248, 212, 119)');
  expect(focus.outlineWidth).toBe('2px');
  expect(focus.offset).toBe('2px');
  const outlineContrast = contrast(focus.outline, focus.surface);
  expect(outlineContrast).toBeGreaterThanOrEqual(3);
  await firstMove.hover();
  const hover = await sampleStyles();
  expect(hover.shadow).not.toBe('none');
  await page.mouse.down();
  const active = await sampleStyles();
  await page.mouse.up();
  const selected = await sampleStyles();
  expect(selected.background).toBe('rgb(41, 66, 53)');
  const selectedContrast = contrast(selected.color, selected.background);
  expect(selectedContrast).toBeGreaterThanOrEqual(4.5);
  await battle.getByRole('group', { name: '아군 A · 리자몽' }).getByLabel('아군 A 기술 대상').selectOption('1');
  await battle.getByRole('group', { name: '아군 B · 라이츄' }).getByRole('button', { name: /팬텀.*교체/ }).click();
  await page.evaluate(() => { window.battleUiHarness.hold = ['submit']; });
  await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
  await page.evaluate(() => {
    const harness = window.battleUiHarness;
    const prior = harness.view as FieldView;
    const view: FieldView = {
      ...prior, revision: prior.revision + 1,
      player: prior.player.map((slot, position) => position ? { ...slot, fighter: null, required: false } : slot),
      opponent: prior.opponent.map((slot, position) => slot && (position
        ? { ...slot, occupancy: 'fainted', hpPercent: 0 } : { ...slot, hpPercent: null })),
    };
    const submission = harness.held.find(entry => entry.request.command.type === 'submit')!;
    harness.reply(submission, { type: 'battle', view });
  });
  const field = battle.getByRole('group', { name: '배틀 필드' });
  const unknown = field.getByRole('group', { name: '상대 A', exact: true });
  await expect(unknown.getByText('HP 미확인', { exact: true })).toBeVisible();
  await expect(unknown.getByRole('progressbar')).toHaveCount(0);
  await expect(field.getByRole('group', { name: '상대 B', exact: true }).getByText('HP 0% 기절')).toBeVisible();
  await expect(field.getByRole('group', { name: '아군 B', exact: true }).getByText('빈 자리')).toBeVisible();
  await capture(page, run, 'hp-and-focus');
  await expect(field).not.toHaveAttribute('aria-live');
  const accessibilityTree = await field.ariaSnapshot();
  expect(accessibilityTree).toContain('HP 미확인');
  expect(accessibilityTree).toContain('HP 0% 기절');
  await record(run, 'computed-control-states', { focus, hover, active, selected, outlineContrast, selectedContrast, accessibilityTree });
});

test('P2-03 실제 Chrome 페이지 줌과 긴 정보를 두 열·한 열에서 확인한다', async ({}, run) => {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chrome', viewport: { width: 1280, height: 800 },
  });
  try {
    const page = context.pages()[0];
    const battle = await start(page, 'doubles', run.project.use.baseURL!);
    const { a } = await chooseDouble(page);
    await page.evaluate(() => { window.battleUiHarness.hold = ['submit']; });
    await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
    await page.evaluate(() => {
      const harness = window.battleUiHarness;
      const prior = harness.view as FieldView;
      const submission = harness.held.find(entry => entry.request.command.type === 'submit')!;
      const view: FieldView = {
        ...prior,
        player: prior.player.map((slot, position) => position ? slot : {
          ...slot,
          moves: slot.moves.map((move, index) => index ? move : {
            ...move, name: move.name + '아주긴기술이름내부줄바꿈검증',
            targets: move.targets.map(target => ({ ...target, label: target.label + '아주긴대상표시이름줄바꿈검증' })),
          }),
        }),
        opponent: prior.opponent.map(slot => slot && { ...slot, name: slot.name + '아주긴포켓몬이름내부줄바꿈검증' }),
        effects: [
          { id: 'sunnyday', scope: 'field', name: '쾌청', turns: 4 },
          { id: 'lightscreen', scope: 'player', name: '빛의장막', turns: 3 },
          { id: 'spikes', scope: 'opponent', name: '압정뿌리기', layers: 2 },
        ],
      };
      harness.reply(submission, { type: 'battle', view });
    });
    await expect(a.getByRole('button', { name: /아주긴기술이름/ })).toBeVisible();
    await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
    await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
    const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
    await expect(panel.getByText(/선택한 공격 대상/)).toBeVisible();
    const settings = await context.newPage();
    await settings.goto('chrome://settings/appearance');
    const zoom = settings.locator('select:has(option[value="1.25"])');
    const samples = [];
    for (const factor of [1, 1.25, 1.5, 1]) {
      await zoom.selectOption(String(factor));
      await page.waitForFunction(value => Math.abs(devicePixelRatio - value) < 0.03, factor);
      await expect(panel).toBeVisible();
      await expect(a.getByLabel('아군 A 기술 대상')).toHaveValue('1');
      const measured = await page.evaluate(() => {
        const columns = document.querySelector('.battle-turn-layout')!;
        const textFits = [...document.querySelectorAll('.field-identity, .battle-slot-summary, .field-effect-row, .move-options button span')]
          .every(element => element.scrollWidth <= element.clientWidth);
        return { viewport: innerWidth, dpr: devicePixelRatio, pinch: visualViewport?.scale,
          available: columns.clientWidth, columns: getComputedStyle(columns).gridTemplateColumns,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, textFits };
      });
      expect(measured.pinch).toBe(1);
      expect(measured.overflow).toBeLessThanOrEqual(0);
      expect(measured.textFits).toBe(true);
      expect(measured.columns.split(' ')).toHaveLength(factor === 1.5 ? 1 : 2);
      samples.push(measured);
      if (samples.length < 4) await capture(page, run, 'chrome-zoom-' + factor);
    }
    await record(run, 'chrome-browser-zoom', samples);
  } finally {
    await context.close();
  }
});
