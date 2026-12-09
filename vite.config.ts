import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    // Worker imports are discovered after the first click unless pre-bundled at startup.
    include: ['@pkmn/sim', '@pkmn/mods/champions', '@smogon/calc'],
  },
});
