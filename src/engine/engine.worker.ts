import { Battle, Dex, TeamValidator } from '@pkmn/sim';
import { registerChampions } from './register-champions.ts';
import { SinglesSession, type SinglesCommand, type SinglesView } from './singles.ts';
import { verifyEngine } from './verify.ts';

export type EngineCommand = { type: 'verify' } | SinglesCommand;
export type EngineResponse =
  | { type: 'verification'; matches: ReturnType<typeof verifyEngine> }
  | { type: 'singles'; view: SinglesView }
  | { type: 'error'; error: string };

const worker = self as unknown as DedicatedWorkerGlobalScope;
const singles = new SinglesSession();

worker.onmessage = (event: MessageEvent<EngineCommand>) => {
  try {
    registerChampions();
    const command = event.data;
    const response: EngineResponse = command.type === 'verify'
      ? { type: 'verification', matches: verifyEngine({ Battle, Dex, TeamValidator }) }
      : { type: 'singles', view: singles.respond(command) };
    worker.postMessage(response);
  } catch (error) {
    worker.postMessage({ type: 'error', error: error instanceof Error ? error.message : '알 수 없는 오류' } satisfies EngineResponse);
  }
};
