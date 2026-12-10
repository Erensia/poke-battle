import { defineConfig } from 'vite';

export default defineConfig({
  worker: {
    // Showdown's state serializer restores engine references from constructor names.
    rolldownOptions: { output: { keepNames: true } },
  },
  optimizeDeps: {
    // Worker imports are discovered after the first click unless pre-bundled at startup.
    include: ['@pkmn/sim', '@pkmn/mods/champions', '@smogon/calc'],
  },
});
