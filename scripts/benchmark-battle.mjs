import { arch, cpus, platform, release } from 'node:os';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';

const sampleCount = 30;
const controls = { start: '배틀 시작', prepare: '선출 준비', repeat: '다시 선출', submit: '기술 확정' };

function observeIntake(submitLabel) {
  let clickedAt;
  const samples = [];
  window.battleIntakeSamples = samples;
  document.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button?.textContent.trim() === submitLabel) clickedAt = event.timeStamp;
  }, true);
  const postMessage = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (request, ...options) {
    if (clickedAt !== undefined && request?.command?.type === 'submit') {
      samples.push(performance.now() - clickedAt);
      clickedAt = undefined;
    }
    return postMessage.call(this, request, ...options);
  };
}

async function measureIntake(page, url) {
  await page.addInitScript(observeIntake, controls.submit);
  page.on('dialog', dialog => dialog.accept());
  await page.goto(url);
  const worker = page.waitForEvent('worker');
  const battle = page.getByRole('region', { name: '싱글배틀', exact: true });
  await battle.getByRole('button', { name: controls.prepare, exact: true }).click();
  const workerUrl = (await worker).url();

  for (let trial = 0; trial <= sampleCount; trial += 1) {
    const roster = battle.getByRole('group', { name: '선출 후보' });
    for (const name of ['리자몽', '라이츄', '망나뇽']) await roster.getByRole('button', { name: new RegExp(`^${name} `) }).click();
    await battle.getByRole('button', { name: controls.start }).click();
    const moves = battle.getByRole('group', { name: '기술', exact: true });
    await moves.getByRole('button', { name: /^화염방사/ }).click();
    await moves.getByRole('button', { name: controls.submit, exact: true }).click();
    await battle.getByRole('button', { name: '기권', exact: true }).click();
    await expect(battle.getByRole('heading', { name: '경기 종료 · 패배', exact: true })).toBeVisible();
    if (trial < sampleCount) await battle.getByRole('button', { name: controls.repeat, exact: true }).click();
  }

  const { samples, appUrl } = await page.evaluate(() => ({
    samples: window.battleIntakeSamples.slice(1), appUrl: document.querySelector('script[type="module"][src]')?.src,
  }));
  if (samples.length !== sampleCount) throw new Error(`Expected ${sampleCount} intake samples, received ${samples.length}.`);
  return { samples, workerUrl, appUrl };
}

async function measureWorker({ workerUrl, count }) {
  const worker = new Worker(workerUrl, { type: 'module' });
  let id = 0;

  async function request(command) {
    const requestId = ++id;
    const start = performance.now();
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Worker timed out on ${command.type}`)), 15_000);
      worker.onmessage = ({ data }) => {
        const ms = performance.now() - start;
        clearTimeout(timer);
        if (data.id !== requestId || data.response.type === 'error') reject(new Error(data.response.error ?? 'Unexpected Worker response'));
        else resolve({ ...data.response, ms });
      };
      worker.onerror = event => {
        clearTimeout(timer);
        reject(new Error(event.message));
      };
      worker.postMessage({ id: requestId, command });
    });
  }

  const presets = {
    singles: [[0, 1, 2], [1, 0, 3], [3, 0, 5]],
    doubles: [[0, 1, 2, 3], [1, 0, 3, 5], [3, 0, 1, 5]],
  };
  const opponents = [{ mode: 'rank', opponentId: 'defense' }, { mode: 'streak' }, { mode: 'tournament', opponentId: 'coverage' }];
  const timings = {};
  try {
    for (const [format, parties] of Object.entries(presets)) {
      const turns = [];
      const analyses = [];
      for (let trial = 0; trial <= count; trial += 1) {
        const { view: selection } = await request({ type: 'prepare', party: null, format,
          match: { ...opponents[trial % opponents.length], runSeed: 17 + trial, round: 1 } });
        const picks = parties[Math.floor(trial / opponents.length) % parties.length];
        const { view } = await request({ type: 'start', revision: selection.revision, picks });
        if (view.phase !== 'actions') throw new Error(`${format} case ${trial} did not reach its first turn.`);
        const actions = view.player.map((slot, position) => {
          const move = slot.moves[(trial + position) % slot.moves.length];
          const foes = move.targets.filter(target => target.location > 0);
          const target = foes.length ? foes[trial % foes.length] : move.targets[0];
          return { type: 'move', slot: move.slot, target: target?.location, position, mega: position === 0 && slot.canMega && trial % 2 === 0 };
        });

        const ally = 0;
        const opponent = Math.max(0, (actions[ally].target ?? 1) - 1);
        const pair = { battleId: view.battleId, revision: view.revision, ally, opponent };
        const { options } = await request({ type: 'analysis-options', ...pair });
        const analysis = await request({ type: 'damage-analysis', ...pair, outgoingMove: actions[ally].slot, incomingMove: '',
          ability: options.knownAbility?.id ?? options.abilities[0].id, item: '', nature: 'hardy', mega: actions[ally].mega,
          points: { hp: trial % 33, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 } });
        if (analysis.result.outgoing.state !== 'assumed') throw new Error(`${format} case ${trial}: ${analysis.result.outgoing.message}`);
        const turn = await request({ type: 'submit', revision: view.revision, actions });
        if (turn.view.phase === 'selection' || turn.view.revision <= view.revision) throw new Error(`${format} case ${trial} did not process the action.`);
        if (trial > 0) {
          analyses.push(analysis.ms);
          turns.push(turn.ms);
        }
      }
      timings[format] = { turns, analyses };
    }
    return timings;
  } finally {
    worker.terminate();
  }
}

function summary(samples, limit, useMax = false) {
  if (samples.length !== sampleCount) throw new Error(`Expected ${sampleCount} samples, received ${samples.length}.`);
  const sorted = [...samples].sort((left, right) => left - right);
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  const max = sorted.at(-1);
  return { samples: sorted.length, p95Ms: Number(p95.toFixed(1)), maxMs: Number(max.toFixed(1)), limitMs: limit,
    basis: useMax ? 'max' : 'p95', passed: (useMax ? max : p95) <= limit };
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  const page = await browser.newPage();
  const { port } = server.httpServer.address();
  const { samples, workerUrl, appUrl } = await measureIntake(page, `http://127.0.0.1:${port}/battle/setup`);
  const timings = await page.evaluate(measureWorker, { workerUrl, count: sampleCount });
  const results = { commandIntake: summary(samples, 100, true) };
  for (const [format, { turns, analyses }] of Object.entries(timings)) {
    results[`${format}Turn`] = summary(turns, 1000);
    results[`${format}Analysis`] = summary(analyses, 500);
  }
  console.log(JSON.stringify({
    build: { app: new URL(appUrl).pathname, worker: new URL(workerUrl).pathname },
    environment: { os: `${platform()} ${release()} ${arch()}`, cpu: cpus()[0]?.model, node: process.version,
      browser: `${process.env.PLAYWRIGHT_CHANNEL ?? 'chromium'} ${browser.version()}` },
    results,
  }, null, 2));
  if (Object.values(results).some(result => !result.passed)) process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
