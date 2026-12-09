import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { verifyEngine } from '../src/engine/verify.ts';

const simulator = process.argv[2];
if (!simulator) {
  console.error('사용법: npm run verify:champions -- <Showdown/dist/sim/index.js 경로>');
  process.exit(1);
}

const require = createRequire(import.meta.url);
console.log(JSON.stringify(verifyEngine(require(resolve(simulator)), true), null, 2));
