import { defineConfig } from 'vite';
import vercel from './vercel.json' with { type: 'json' };
import { assertPublicFiles, auditSpriteBundle, auditSpriteOutput, loadSpriteManifest, spriteCsp } from './scripts/sprite-gate.mjs';

export default defineConfig(async ({ command }) => {
  const manifest = await loadSpriteManifest(process.cwd());
  const policy = spriteCsp(manifest);
  if (vercel.headers[0].headers[0].value !== policy) {
    throw new Error('스프라이트 공개 목록과 Vercel CSP가 일치하지 않습니다.');
  }
  if (command === 'build') await assertPublicFiles('public');
  return {
    define: { __SPRITE_MANIFEST__: JSON.stringify(manifest) },
    preview: { headers: { 'Content-Security-Policy': policy } },
    plugins: [{
      name: 'sprite-publication-audit',
      apply: 'build',
      generateBundle(_options, bundle) {
        auditSpriteBundle(bundle, manifest);
        this.emitFile({ type: 'asset', fileName: 'sprite-manifest.json', source: JSON.stringify(manifest) + '\n' });
      },
      async writeBundle(options, bundle) {
        await auditSpriteOutput(options.dir ?? 'dist', Object.keys(bundle), manifest);
      },
    }],
    worker: {
      // Showdown's state serializer restores engine references from constructor names.
      rolldownOptions: { output: { keepNames: true } },
    },
    optimizeDeps: {
      // Worker imports are discovered after the first click unless pre-bundled at startup.
      include: ['@pkmn/sim', '@pkmn/mods/champions', '@smogon/calc'],
    },
  };
});
