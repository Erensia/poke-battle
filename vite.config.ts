import { defineConfig } from 'vite';
import vercel from './vercel.json' with { type: 'json' };
import { assertPublicFiles, auditSpriteBundle, auditSpriteOutput, loadSpriteManifest, spriteCsp } from './scripts/sprite-gate.mjs';

export default defineConfig(async () => {
  const manifest = await loadSpriteManifest(process.cwd());
  const policy = spriteCsp(manifest);
  if (vercel.headers[0].headers[0].value !== policy) {
    throw new Error('스프라이트 공개 목록과 Vercel CSP가 일치하지 않습니다.');
  }
  const headers = { 'Content-Security-Policy': policy };
  return {
    define: { __SPRITE_MANIFEST__: JSON.stringify(manifest.entries.length ? manifest : null) },
    server: { headers },
    preview: { headers },
    plugins: [{
      name: 'sprite-publication-audit',
      apply: 'build',
      async configResolved(config) {
        if (config.publicDir) await assertPublicFiles(config.publicDir);
      },
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          auditSpriteBundle(bundle, manifest);
        },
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
