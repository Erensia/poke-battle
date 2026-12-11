import { expect, test, type Locator } from '@playwright/test';
import { battleFormats, type BattleFormat } from '../src/engine/formats.ts';

const modes = {
  streak: { label: '연승 챌린지', start: '새 도전 시작' },
  rank: { label: '랭크 연습', start: '랭크 선출 준비' },
  tournament: { label: '토너먼트', start: '새 토너먼트 시작' },
} as const;
type Mode = keyof typeof modes;
type Finish = '승리' | '패배';
type Round = { picks: string[]; result: Finish; saved: string; useMega?: boolean };
type Scenario = { mode: Mode; format: BattleFormat; rounds: Round[]; restored: string };

const singles = ['리자몽', '망나뇽', '팬텀'];
const doubles = ['리자몽', '라이츄', '망나뇽', '팬텀'];
const streakLoss = '0연승 · 최고 0연승 · 저장 완료';
const scenarios: Scenario[] = [
  { mode: 'streak', format: 'singles', rounds: [
    { picks: singles, result: '승리', saved: '1연승 · 최고 1연승 · 저장 완료', useMega: true },
    { picks: ['라이츄', '리자몽', '피카츄'], result: '패배', saved: '1연승 · 최고 1연승 · 저장 완료' },
  ], restored: '지난 도전 · 1연승 · 패배' },
  { mode: 'streak', format: 'doubles', rounds: [{ picks: doubles, result: '패배', saved: streakLoss }], restored: '지난 도전 · 0연승 · 패배' },
  { mode: 'rank', format: 'singles', rounds: [{ picks: singles, result: '승리', saved: '레이팅 1000 → 1016 (+16) · 저장 완료', useMega: true }], restored: '현재 레이팅 1016' },
  { mode: 'rank', format: 'doubles', rounds: [{ picks: doubles, result: '패배', saved: '레이팅 1000 → 984 (-16) · 저장 완료' }], restored: '현재 레이팅 984' },
  { mode: 'tournament', format: 'singles', rounds: [
    { picks: ['라이츄', '리자몽', '팬텀'], result: '승리', saved: '준결승 진출 · 저장 완료', useMega: true },
    { picks: ['망나뇽', '리자몽', '팬텀'], result: '승리', saved: '결승 진출 · 저장 완료', useMega: true },
    { picks: singles, result: '승리', saved: '토너먼트 우승 · 저장 완료', useMega: true },
  ], restored: '지난 토너먼트 · 우승' },
  { mode: 'tournament', format: 'doubles', rounds: [{ picks: doubles, result: '패배', saved: '8강 탈락 · 저장 완료' }], restored: '지난 토너먼트 · 8강 탈락' },
];

const doubleSlots = (battle: Locator) => battle.getByRole('group', { name: /^아군 [AB] ·/ });
const moves = (group: Locator) => group.getByRole('button', { name: /PP \d+|발버둥/, disabled: false });
const substitutes = (group: Locator) => group.getByRole('button', { name: /로 교체$/, disabled: false });

async function chooseDoubleMove(slot: Locator) {
  await moves(slot).first().click();
  const target = slot.getByLabel(/기술 대상/);
  if (!await target.isVisible()) return;
  const foe = target.getByRole('option', { name: /^상대/ }).first();
  const first = await foe.count() ? foe : target.locator('option[value]:not([value=""])').first();
  await target.selectOption((await first.getAttribute('value'))!);
}

async function openRound(battle: Locator, format: BattleFormat, picks: string[]) {
  const roster = battle.getByRole('group', { name: '선출 후보' });
  for (const name of picks) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  await battle.getByRole('button', { name: `배틀 시작 (${picks.length}/${picks.length})` }).click();
  await expect(battle.getByRole('heading', { name: '1턴', exact: true })).toBeVisible();

  const substitute = picks[battleFormats[format].active];
  if (format === 'doubles') {
    const slots = doubleSlots(battle);
    await slots.nth(0).getByRole('button', { name: `${substitute}(으)로 교체`, exact: true }).click();
    await chooseDoubleMove(slots.nth(1));
    await battle.getByRole('button', { name: '턴 확정', exact: true }).click();
  } else {
    const choices = battle.getByRole('group', { name: '교체', exact: true });
    await choices.getByRole('button', { name: new RegExp(`^${substitute} · HP`) }).click();
  }
  await expect(battle.getByRole('listitem').filter({ hasText: new RegExp(`^${substitute} 출전$`) })).toBeVisible();
}

async function submitSingles(battle: Locator, useMega: boolean) {
  const replace = battle.getByRole('group', { name: '교체할 포켓몬을 선택해 주세요' });
  if (await replace.isVisible()) {
    await replace.getByRole('button').first().click();
    return false;
  }
  const moveset = battle.getByRole('group', { name: '기술', exact: true });
  await moves(moveset).first().click();
  const mega = moveset.getByRole('checkbox', { name: '메가진화 후 공격' });
  if (useMega && await mega.isVisible()) await mega.check();
  await moveset.getByRole('button', { name: '기술 확정', exact: true }).click();
  return true;
}

async function submitDoubles(battle: Locator) {
  const replace = battle.getByRole('button', { name: '교체 확정', exact: true });
  const replacing = await replace.isVisible();
  for (const slot of await doubleSlots(battle).all()) {
    if (!replacing) {
      await chooseDoubleMove(slot);
      continue;
    }
    const candidate = substitutes(slot).first();
    if (await candidate.isVisible()) await candidate.click();
    else await slot.getByRole('button', { name: '빈 자리로 두기' }).click();
  }
  const confirm = replacing ? replace : battle.getByRole('button', { name: '턴 확정', exact: true });
  await confirm.click();
  return !replacing;
}

async function playToResult(battle: Locator, format: BattleFormat, round: Round) {
  await openRound(battle, format, round.picks);
  const finished = battle.getByRole('heading', { name: /^경기 종료 ·/ });
  let attacks = 0;
  for (let step = 0; step < 30; step += 1) {
    await expect(battle).toHaveAttribute('aria-busy', 'false');
    if (await finished.isVisible()) break;
    const attacking = format === 'singles' ? await submitSingles(battle, Boolean(round.useMega)) : await submitDoubles(battle);
    if (attacking) attacks += 1;
  }
  expect(attacks).toBeGreaterThan(0);
  await expect(finished).toHaveText(`경기 종료 · ${round.result}`);
  await expect(battle.getByRole('status').filter({ hasText: round.saved })).toBeVisible();
}

test.describe.configure({ mode: 'parallel' });

for (const { mode, format, rounds, restored } of scenarios) {
  test(`${modes[mode].label} ${battleFormats[format].label}에서 기술과 교체로 완주하고 결과를 보존한다`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      // Only the app's run seed is fixed. The browser Worker plays and records the actual matches.
      const getRandomValues = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = array => {
        if (array instanceof Uint32Array && array.length === 1) {
          array[0] = 42;
          return array;
        }
        return getRandomValues(array);
      };
    });

    await page.goto('/battle/setup');
    await page.getByRole('group', { name: '배틀 모드' }).getByRole('button', { name: modes[mode].label, exact: true }).click();
    await page.getByRole('group', { name: '배틀 형식' }).getByRole('button', { name: battleFormats[format].label, exact: true }).click();
    const battle = page.getByRole('region', { name: battleFormats[format].label, exact: true });
    await battle.getByRole('button', { name: modes[mode].start, exact: true }).click();
    for (const [index, round] of rounds.entries()) {
      if (index > 0) await battle.getByRole('button', { name: '다음 경기', exact: true }).click();
      await test.step(`${index + 1}경기 완주 및 결과 저장`, () => playToResult(battle, format, round));
    }

    await page.reload();
    await expect(battle.getByText(restored, { exact: true })).toBeVisible();
    if (mode === 'tournament' && format === 'singles') await expect(battle.getByText('우승 · 나', { exact: true })).toBeVisible();
  });
}
