import { Battle, Dex, TeamValidator } from '@pkmn/sim';
import type { Build, BuildLabels, Catalog } from '../builds.ts';
import type { DexCatalog } from '../dex.ts';
import { getCatalog, validateBuild } from './catalog.ts';
import { getDexCatalog } from './dex-catalog.ts';
import { registerChampions } from './register-champions.ts';
import { SinglesSession, type SinglesCommand, type SinglesView } from './singles.ts';
import { verifyEngine } from './verify.ts';

export type EngineCommand = { type: 'verify' } | { type: 'catalog' } | { type: 'dex' } | { type: 'validate-build'; build: Build } | SinglesCommand;
export type EngineResponse =
  | { type: 'verification'; matches: ReturnType<typeof verifyEngine> }
  | { type: 'catalog'; catalog: Catalog }
  | { type: 'dex'; catalog: DexCatalog }
  | { type: 'build'; labels: BuildLabels }
  | { type: 'singles'; view: SinglesView }
  | { type: 'error'; error: string };
export type EngineRequest = { id: number; command: EngineCommand };
export type EngineReply = { id: number; response: EngineResponse };

const worker = self as unknown as DedicatedWorkerGlobalScope;
const singles = new SinglesSession();

function run(command: EngineCommand): EngineResponse {
  switch (command.type) {
    case 'verify': return { type: 'verification', matches: verifyEngine({ Battle, Dex, TeamValidator }) };
    case 'catalog': return { type: 'catalog', catalog: getCatalog() };
    case 'dex': return { type: 'dex', catalog: getDexCatalog() };
    case 'validate-build': return { type: 'build', labels: validateBuild(command.build) };
    default: return { type: 'singles', view: singles.respond(command) };
  }
}

worker.onmessage = (event: MessageEvent<EngineRequest>) => {
  const { id, command } = event.data;
  try {
    registerChampions();
    worker.postMessage({ id, response: run(command) } satisfies EngineReply);
  } catch (error) {
    const response: EngineResponse = { type: 'error', error: error instanceof Error ? error.message : '알 수 없는 오류' };
    worker.postMessage({ id, response } satisfies EngineReply);
  }
};
