import { Battle, Dex, TeamValidator } from '@pkmn/sim';
import { verifyEngine } from './verify.ts';

export type VerifyResponse =
  | { result: ReturnType<typeof verifyEngine> }
  | { error: string };

const worker = self as unknown as DedicatedWorkerGlobalScope;

worker.onmessage = () => {
  try {
    worker.postMessage({ result: verifyEngine({ Battle, Dex, TeamValidator }, false) } satisfies VerifyResponse);
  } catch (error) {
    worker.postMessage({ error: error instanceof Error ? error.message : '알 수 없는 오류' } satisfies VerifyResponse);
  }
};
