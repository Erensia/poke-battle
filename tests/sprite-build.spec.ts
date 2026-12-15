import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { build, type Plugin } from 'vite';
import { spriteBase } from '../src/sprites.ts';

test('IR-03 실제 Vite 게이트에서 정적 파일·번들 우회·출력 유입을 거부한다', async ({}, run) => {
  test.setTimeout(90_000);
  const rejected: { case: string; reason: string; adopted: boolean }[] = [];
  const staticInput = run.outputPath('public-input');
  await mkdir(staticInput, { recursive: true });
  await writeFile(join(staticInput, 'unapproved.png'), 'synthetic');
  const url = spriteBase + 'sprites/pokemon/991.png';
  const attempts = [
    { name: 'public-input', publicDir: staticInput, error: '승인되지 않은 정적 파일' },
    { name: 'css', file: 'fixture.css', content: '.slot{background-image:url(' + url + ')}' },
    { name: 'srcset', file: 'fixture.html', content: '<img srcset="' + url + ' 2x">' },
    { name: 'preload', file: 'fixture.html', content: '<link rel="preload" as="image" href="' + url + '">' },
    { name: 'preconnect', file: 'fixture.html', content: '<link rel="preconnect" href="https://raw.githubusercontent.com">' },
    { name: 'worker', file: 'fixture.worker.js', content: 'fetch(' + JSON.stringify(url) + ')' },
    { name: 'dist-injection', error: '승인되지 않은 빌드 파일' },
  ];
  for (const probe of attempts) {
    const outDir = run.outputPath(probe.name + '-out');
    const plugin: Plugin = {
      name: 'isolated-sprite-build-input',
      generateBundle: {
        order: 'pre',
        handler() {
          if (probe.file) this.emitFile({ type: 'asset', fileName: probe.file, source: probe.content! });
        },
      },
      writeBundle: {
        order: 'pre',
        async handler() {
          if (probe.name === 'dist-injection') await writeFile(join(outDir, 'unapproved.png'), 'synthetic');
        },
      },
    };
    let adopted = false;
    const result = build({
      publicDir: probe.publicDir ?? false,
      logLevel: 'silent',
      plugins: [plugin],
      build: { outDir, emptyOutDir: false },
    }).then(() => { adopted = true; });
    const reason = probe.error ?? '승인되지 않은 외부 이미지 경로';
    await expect(result).rejects.toThrow(reason);
    expect(adopted).toBe(false);
    await expect(access(join(outDir, 'sprite-manifest.json'))).rejects.toThrow();
    rejected.push({ case: probe.name, reason, adopted });
  }
  await run.attach('rejected-vite-builds', { body: JSON.stringify(rejected, null, 2), contentType: 'application/json' });
});

test('IR-03 프로덕션 UI와 Worker 번들의 라이선스 고지를 대조한다', async ({}, run) => {
  const modules = { ui: new Set<string>(), worker: new Set<string>() };
  function noticeProbe(target: keyof typeof modules): Plugin {
    return {
      name: 'distribution-notice-probe-' + target,
      generateBundle(_options, bundle) {
        for (const file of Object.values(bundle)) {
          if (file.type !== 'chunk') continue;
          for (const [id, rendered] of Object.entries(file.modules)) {
            if (!rendered.renderedLength) continue;
            const normalized = id.replaceAll('\\', '/');
            const dependency = normalized.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
            if (dependency) modules[target].add(dependency);
          }
        }
      },
    };
  }
  await build({
    logLevel: 'silent',
    plugins: [noticeProbe('ui')],
    worker: { plugins: () => [noticeProbe('worker')] },
    build: { write: false, outDir: run.outputPath('notice-audit') },
  });
  const notice = await readFile('public/licenses/battle-libraries.txt', 'utf8');
  expect(modules.ui).toContain('react');
  expect(modules.worker).toContain('@pkmn/sim');
  expect(modules.worker).toContain('@pkmn/mods');
  expect(modules.worker).toContain('@smogon/calc');
  const verified = await Promise.all([...new Set([...modules.ui, ...modules.worker])].sort().map(async pkg => {
    const metadata = JSON.parse(await readFile(join('node_modules', pkg, 'package.json'), 'utf8'));
    expect(notice).toContain(pkg + ' ' + metadata.version);
    return { package: pkg, version: metadata.version, license: metadata.license };
  }));
  await run.attach('shipped-library-notices', { body: JSON.stringify({
    ui: [...modules.ui].sort(), worker: [...modules.worker].sort(), verified,
  }, null, 2), contentType: 'application/json' });
});
