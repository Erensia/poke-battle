import { expect, test, type Locator, type Page } from '@playwright/test';
import type { EngineReply, EngineRequest } from '../src/engine/engine.worker.ts';
import type { AnalysisResult } from '../src/engine/damage-preview.ts';
import type { FieldView } from '../src/engine/battle.ts';

const damageMoves: Record<string, string> = {
  이상해꽃: 'sludgebomb', 거북왕: 'surf', 갸라도스: 'waterfall', 괴력몬: 'stoneedge', 잠만보: 'bodyslam', 루카리오: 'aurasphere',
};

async function setOpponentAssumptions(panel: Locator, opponent: string) {
  const move = panel.getByLabel('상대가 사용할 기술');
  await expect(move).toBeVisible();
  const ability = panel.getByLabel('상대 특성 가정');
  if (await ability.isVisible()) await ability.selectOption({ index: 1 });
  const id = damageMoves[opponent];
  expect(id).toBeTruthy();
  await move.selectOption(id);
  return id;
}

async function startBattle(page: Page, doubles = false) {
  await page.goto('/battle/setup');
  if (doubles) await page.getByRole('button', { name: '더블배틀', exact: true }).click();
  const battle = page.getByRole('region', { name: doubles ? '더블배틀' : '싱글배틀' });
  await battle.getByRole('button', { name: '선출 준비' }).click();
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of doubles ? ['리자몽', '라이츄', '피카츄', '망나뇽'] : ['리자몽', '라이츄', '피카츄']) {
    await roster.getByRole('button', { name }).click();
  }
  await battle.getByRole('button', { name: '배틀 시작' }).click();
  return battle;
}

test('싱글에서 주는 피해와 받는 피해를 보고 기술 선택을 유지한다', async ({ page }) => {
  const battle = await startBattle(page);
  const move = battle.getByRole('button', { name: '화염방사' });
  await move.click();
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const analysis = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const defender = await battle.getByRole('group', { name: '상대', exact: true }).locator('strong').innerText();
  const incomingMove = await setOpponentAssumptions(analysis, defender);
  const outgoing = analysis.getByRole('group', { name: '주는 피해' });
  const incoming = analysis.getByRole('group', { name: '받는 피해' });
  await expect(outgoing).toContainText('예상 데미지');
  await expect(incoming).toContainText('예상 데미지');
  const before = await outgoing.innerText();

  await analysis.getByRole('checkbox', { name: '아군 메가진화 후 분석' }).check();
  await expect(outgoing).not.toHaveText(before);
  await expect(outgoing).toContainText('예상 데미지');
  await expect(battle.getByRole('checkbox', { name: '메가진화 후 공격', exact: true })).not.toBeChecked();
  await analysis.getByRole('button', { name: '분석 닫기', exact: true }).click();
  await expect(analysis).toBeHidden();
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();

  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue(incomingMove);
});

test('더블에서 실제로 고른 상대의 가정과 피해로 갱신한다', async ({ page }) => {
  const battle = await startBattle(page, true);
  const slotA = battle.getByRole('group', { name: '아군 A · 리자몽' });
  await slotA.getByRole('button', { name: '화염방사' }).click();
  await slotA.getByLabel('아군 A 기술 대상').selectOption('2');
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const analysis = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const foeA = await battle.getByRole('group', { name: '상대 A', exact: true }).locator('strong').innerText();
  const foeB = await battle.getByRole('group', { name: '상대 B', exact: true }).locator('strong').innerText();
  await expect(analysis.getByText(`선택한 공격 대상 · ${foeB}`)).toBeVisible();
  await setOpponentAssumptions(analysis, foeB);
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('예상 데미지');
  await expect(analysis.getByRole('group', { name: '받는 피해' })).toContainText('예상 데미지');

  await slotA.getByLabel('아군 A 기술 대상').selectOption('1');
  await expect(analysis.getByText(`선택한 공격 대상 · ${foeA}`)).toBeVisible();
  await expect(analysis.getByLabel('상대가 사용할 기술')).toHaveValue('');
  await setOpponentAssumptions(analysis, foeA);
  await expect(analysis.getByRole('group', { name: '주는 피해' })).toContainText('예상 데미지');
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();
});

type Held = { worker: Worker; request: EngineRequest };
type PreviewHarness = { requests: Held[]; lastView?: FieldView; holdOptions: boolean; holdSubmit: boolean; forward: (entry: Held) => void };
declare global { interface Window { previewHarness: PreviewHarness } }

async function interceptPreview(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    const harness: PreviewHarness = { requests: [], holdOptions: false, holdSubmit: false,
      forward: ({ worker, request }) => post.call(worker, request, []) };
    window.previewHarness = harness;
    Worker.prototype.postMessage = function (request: EngineRequest, transfer?: Transferable[] | StructuredSerializeOptions) {
      const type = request.command?.type;
      if (type === 'start') {
        const observe = (event: MessageEvent<EngineReply>) => {
          const { id, response } = event.data;
          if (id !== request.id) return;
          this.removeEventListener('message', observe);
          if (response.type === 'battle' && response.view.phase !== 'selection') harness.lastView = response.view;
        };
        this.addEventListener('message', observe);
      }
      if (type === 'damage-analysis' || (type === 'analysis-options' && harness.holdOptions) || (type === 'submit' && harness.holdSubmit)) {
        harness.requests.push({ worker: this, request });
        return;
      }
      post.call(this, request, transfer ?? []);
    };
  });
}

async function waitRequest(page: Page, type: EngineRequest['command']['type'], from = 0) {
  await expect.poll(() => page.evaluate(({ type, from }) => window.previewHarness.requests.findIndex((item, index) =>
    index >= from && item.request.command.type === type), { type, from })).toBeGreaterThanOrEqual(from);
  return page.evaluate(({ type, from }) => window.previewHarness.requests.findIndex((item, index) =>
    index >= from && item.request.command.type === type), { type, from });
}

async function release(page: Page, index: number, mode: 'success' | 'error' | 'wrong-envelope' | 'wrong-battle', marker: string) {
  await page.evaluate(({ index, mode, marker }) => {
    const { worker, request } = window.previewHarness.requests[index];
    const { command } = request;
    let response: EngineReply['response'];
    if (mode === 'error') response = { type: 'error', error: marker };
    else {
      if (command.type !== 'damage-analysis') throw new Error('Expected a damage analysis');
      const result: AnalysisResult = {
        battleId: mode === 'wrong-battle' ? 'old-battle' : command.battleId, revision: command.revision, version: marker,
        weather: { status: 'indeterminate', candidate: 'sunnyday', source: 'field', omittedUnrevealedSlots: false },
        outgoing: { state: 'unavailable', reason: 'weather-unresolved', message: '날씨 적용 여부를 확인할 수 없어 이 방향의 데미지 계산을 보류했어요.' },
        incoming: { state: 'assumed', damage: [55, 60], percent: [22, 24], knockout: [0, 0], remaining: [40, 45], hp: [100, 100], maxHp: 100, accuracy: 100, targets: 1 },
      };
      response = { type: 'damage-analysis', result };
    }
    const envelope: EngineReply = { id: request.id + (mode === 'wrong-envelope' ? 100000 : 0), response };
    worker.dispatchEvent(new MessageEvent('message', { data: envelope }));
  }, { index, mode, marker });
}

test('W-04-04 and W-04-05 discard stale target, A→B→A, turn, envelope and battle responses', async ({ page }) => {
  await interceptPreview(page);
  const battle = await startBattle(page, true);
  const ally = battle.getByRole('group', { name: '아군 A · 리자몽' });
  await ally.getByRole('button', { name: '화염방사' }).click();
  const target = ally.getByLabel('아군 A 기술 대상');
  await target.selectOption('1');
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const foeNames = async (position: string) => battle.getByRole('group', { name: `상대 ${position}`, exact: true }).locator('strong').innerText();
  await setOpponentAssumptions(panel, await foeNames('A'));
  const earlierTarget = await waitRequest(page, 'damage-analysis');
  const targetChangeStart = await page.evaluate(() => window.previewHarness.requests.length);
  await target.selectOption('2');
  await setOpponentAssumptions(panel, await foeNames('B'));
  const currentTarget = await waitRequest(page, 'damage-analysis', targetChangeStart);
  await release(page, earlierTarget, 'error', 'stale-target');
  await release(page, currentTarget, 'wrong-envelope', 'wrong-envelope');
  await expect(panel.getByText('wrong-envelope', { exact: false })).toHaveCount(0);
  await release(page, currentTarget, 'wrong-battle', 'wrong-battle');
  await expect(panel.getByText('wrong-battle', { exact: false })).toHaveCount(0);

  const incoming = panel.getByLabel('상대가 사용할 기술');
  const oldMove = await incoming.inputValue();
  const otherMoves = await incoming.locator('option').evaluateAll((nodes, selected) => nodes.map(node => (node as HTMLOptionElement).value)
    .filter(value => value && value !== selected), oldMove);
  expect(otherMoves.length).toBeGreaterThanOrEqual(2);
  const base = await page.evaluate(() => window.previewHarness.requests.length);
  await incoming.selectOption(otherMoves[0]);
  const oldA = await waitRequest(page, 'damage-analysis', base);
  await incoming.selectOption(otherMoves[1]);
  const oldB = await waitRequest(page, 'damage-analysis', oldA + 1);
  await incoming.selectOption(otherMoves[0]);
  const newA = await waitRequest(page, 'damage-analysis', oldB + 1);
  await release(page, oldA, 'success', 'stale-A');
  await release(page, oldB, 'error', 'stale-B');
  await expect(panel.getByText(/stale-(A|B|target)/)).toHaveCount(0);
  await release(page, newA, 'success', 'current-A');
  await expect(panel.getByText('데이터 버전 current-A')).toBeVisible();
  await expect(panel.getByRole('group', { name: '주는 피해' })).toContainText('계산을 보류했어요');
  await expect(panel.getByRole('group', { name: '받는 피해' })).toContainText('날씨 적용 여부와 관계없이 같아요');

  await incoming.selectOption(otherMoves[1]);
  const oldTurn = await waitRequest(page, 'damage-analysis', newA + 1);
  const allyB = battle.getByRole('group', { name: '아군 B · 라이츄' });
  await allyB.getByRole('button', { name: '10만볼트' }).click();
  await allyB.getByLabel('아군 B 기술 대상').selectOption('1');
  await page.evaluate(() => { window.previewHarness.holdSubmit = true; });
  await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
  await expect(panel.getByText('턴을 처리하고 있습니다.')).toBeVisible();
  const heldSubmit = await waitRequest(page, 'submit', oldTurn + 1);
  await release(page, oldTurn, 'success', 'stale-turn');
  await expect(panel.getByText(/stale-turn|current-A/)).toHaveCount(0);
  await page.evaluate(index => window.previewHarness.forward(window.previewHarness.requests[index]), heldSubmit);
  await expect(battle.getByRole('heading', { name: '2턴', exact: true }).or(battle.getByRole('button', { name: '교체 확정', exact: true })).first()).toBeVisible();
  await expect(panel.getByText(/stale-turn/)).toHaveCount(0);
});

test('W-06-02 closing, reopening and latest errors preserve target, switch and real mega drafts', async ({ page }) => {
  await interceptPreview(page);
  const battle = await startBattle(page, true);
  const ally = battle.getByRole('group', { name: '아군 A · 리자몽' });
  const other = battle.getByRole('group', { name: '아군 B · 라이츄' });
  const move = ally.getByRole('button', { name: '화염방사' });
  const target = ally.getByLabel('아군 A 기술 대상');
  const mega = battle.getByRole('checkbox', { name: '메가진화 후 공격', exact: true });
  const replacement = other.getByRole('button', { name: '망나뇽(으)로 교체', exact: true });
  await move.click();
  await target.selectOption('2');
  await mega.check();
  await replacement.click();
  const openButton = battle.getByRole('button', { name: '데미지 분석 열기' });
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const closeButton = panel.getByRole('button', { name: '분석 닫기', exact: true });
  await openButton.click();
  const foe = await battle.getByRole('group', { name: '상대 B', exact: true }).locator('strong').innerText();
  await setOpponentAssumptions(panel, foe);
  const first = await waitRequest(page, 'damage-analysis');
  const beforeToggle = await page.evaluate(() => window.previewHarness.requests.length);
  await panel.getByRole('checkbox', { name: '아군 메가진화 후 분석' }).uncheck();
  const current = await waitRequest(page, 'damage-analysis', beforeToggle);
  await release(page, current, 'error', 'latest calculation error');
  await expect(panel.getByRole('alert')).toHaveText('latest calculation error');
  await release(page, first, 'success', 'old-open');
  await expect(panel.getByText(/old-open/)).toHaveCount(0);
  await expect(mega).toBeChecked();
  await closeButton.click();
  await expect(openButton).toBeFocused();

  await page.evaluate(() => { window.previewHarness.holdOptions = true; });
  await openButton.click();
  const oldOptions = await waitRequest(page, 'analysis-options', current + 1);
  await expect(panel.getByText('분석 조건을 불러오고 있습니다.')).toBeVisible();
  await closeButton.click();
  await openButton.click();
  const newOptions = await waitRequest(page, 'analysis-options', oldOptions + 1);
  await release(page, oldOptions, 'error', 'old option error');
  await expect(panel.getByText('old option error')).toHaveCount(0);
  await release(page, newOptions, 'error', 'latest option error');
  await expect(panel.getByRole('alert')).toHaveText('latest option error');
  await closeButton.click();
  await expect(openButton).toBeFocused();
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await expect(target).toHaveValue('2');
  await expect(mega).toBeChecked();
  await expect(replacement).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { window.previewHarness.holdSubmit = true; });
  await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
  const submit = await waitRequest(page, 'submit', newOptions + 1);
  expect(await page.evaluate(index => window.previewHarness.requests[index].request.command, submit)).toMatchObject({
    actions: [{ type: 'move', position: 0, slot: 1, target: 2, mega: true }, { type: 'switch', position: 1, slot: 4 }],
  });
});

test('W-02-05 the form update invalidates the previous panel response and assumptions', async ({ page }) => {
  await interceptPreview(page);
  const battle = await startBattle(page);
  await battle.getByRole('button', { name: '화염방사' }).click();
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const opponent = await battle.getByRole('group', { name: '상대', exact: true }).locator('strong').innerText();
  await setOpponentAssumptions(panel, opponent);
  const previous = await waitRequest(page, 'damage-analysis');
  await page.evaluate(() => { window.previewHarness.holdSubmit = true; window.previewHarness.holdOptions = true; });
  await battle.getByRole('button', { name: '기술 확정', exact: true }).click();
  const submission = await waitRequest(page, 'submit', previous + 1);
  await page.evaluate(index => {
    const harness = window.previewHarness;
    const { request, worker } = harness.requests[index];
    const view = harness.lastView!;
    const response: EngineReply = { id: request.id, response: { type: 'battle', view: {
      ...view, turn: view.turn + 1, revision: view.revision + 1,
      opponent: [{ ...view.opponent[0]!, name: '조로아크', formId: 'zoroark', types: ['Dark'] }],
    } } };
    worker.dispatchEvent(new MessageEvent('message', { data: response }));
  }, submission);
  const next = await waitRequest(page, 'analysis-options', submission + 1);
  await release(page, previous, 'success', 'stale-before-replace');
  await expect(battle.getByRole('group', { name: '상대', exact: true }).locator('strong')).toHaveText('조로아크');
  await page.evaluate(index => {
    const { request, worker } = window.previewHarness.requests[index];
    const query = request.command;
    if (query.type !== 'analysis-options') throw new Error('Invalid test request');
    const response: EngineReply = { id: request.id, response: {
      type: 'analysis-options', battleId: query.battleId, revision: query.revision,
      options: { opponent: '조로아크', abilities: [{ id: 'illusion', name: '일루전' }],
        moves: [{ id: 'darkpulse', name: '악의파동', revealed: false }], items: [], natures: [{ id: 'hardy', name: '노력' }],
        knownAbility: null, knownItem: null },
    } };
    worker.dispatchEvent(new MessageEvent('message', { data: response }));
  }, next);
  await expect(panel.getByLabel('상대 특성 가정')).toHaveValue('illusion');
  await expect(panel.getByLabel('상대가 사용할 기술')).toHaveValue('');
  await panel.getByLabel('상대가 사용할 기술').selectOption('darkpulse');
  const current = await waitRequest(page, 'damage-analysis', next + 1);
  await release(page, current, 'success', 'current-replace');
  await expect(panel.getByText('데이터 버전 current-replace')).toBeVisible();
  await expect(panel.getByText(/stale-before-replace/)).toHaveCount(0);
});


test('P2-01 상대 슬롯 A1 → B1 → A2의 지연 응답을 폐기한다', async ({ page }, testInfo) => {
  await interceptPreview(page);
  const battle = await startBattle(page, true);
  const ally = battle.getByRole('group', { name: '아군 A · 리자몽' });
  const target = ally.getByLabel('아군 A 기술 대상');
  const panel = battle.getByRole('region', { name: '데미지 분석', exact: true });
  const foe = (slot: string) => battle.getByRole('group', { name: '상대 ' + slot, exact: true }).locator('strong').innerText();
  const requestAt = (index: number) => page.evaluate(index => window.previewHarness.requests[index].request, index);
  const nextIndex = () => page.evaluate(() => window.previewHarness.requests.length);
  const chooseAbility = async () => {
    const ability = panel.getByLabel('상대 특성 가정');
    await expect(ability).toBeVisible();
    await ability.selectOption({ index: 1 });
  };

  await ally.getByRole('button', { name: '화염방사' }).click();
  await target.selectOption('1');
  await battle.getByRole('button', { name: '데미지 분석 열기' }).click();
  await expect(panel.getByText('선택한 공격 대상 · ' + await foe('A'))).toBeVisible();
  await chooseAbility();
  const a1 = await waitRequest(page, 'damage-analysis');

  const startB = await nextIndex();
  await target.selectOption('2');
  await expect(panel.getByText('선택한 공격 대상 · ' + await foe('B'))).toBeVisible();
  await chooseAbility();
  const b1 = await waitRequest(page, 'damage-analysis', startB);

  const startA = await nextIndex();
  await target.selectOption('1');
  const selection = panel.getByText('선택한 공격 대상 · ' + await foe('A'));
  await expect(selection).toBeVisible();
  const a2 = await waitRequest(page, 'damage-analysis', startA);
  const requests = await Promise.all([a1, b1, a2].map(requestAt));
  expect(requests.map(item => item.command)).toMatchObject([{ opponent: 0 }, { opponent: 1 }, { opponent: 0 }]);
  expect(new Set(requests.map(item => item.id)).size).toBe(3);
  expect(requests[0].command).toEqual(requests[2].command);

  await release(page, a2, 'success', 'current-slot-A2');
  const result = panel.getByText('데이터 버전 current-slot-A2', { exact: true });
  await expect(result).toBeVisible();
  await release(page, a1, 'success', 'stale-slot-A1');
  await release(page, b1, 'error', 'stale-slot-B1');
  await expect(result).toBeVisible();
  await expect(selection).toBeVisible();
  await expect(panel.getByText(/stale-slot-/)).toHaveCount(0);
  await testInfo.attach('preview-slot-order', {
    body: JSON.stringify({ requests, delivered: ['A2', 'A1', 'B1'], visibleResult: await result.innerText() }, null, 2),
    contentType: 'application/json',
  });
});
