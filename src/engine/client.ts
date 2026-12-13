import type { EngineCommand, EngineReply, EngineRequest, EngineResponse } from './engine.worker.ts';

type Reply = Exclude<EngineResponse, { type: 'error' }>;

export class EngineConnectionError extends Error {}

export class EngineClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();

  async request<T extends Reply['type']>(command: EngineCommand, expected: T): Promise<Extract<Reply, { type: T }>> {
    const id = ++this.sequence;
    const reply = await new Promise<Reply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.getWorker().postMessage({ id, command } satisfies EngineRequest);
      } catch {
        this.disconnect();
      }
    });
    if (reply.type !== expected) throw new EngineConnectionError('배틀 엔진 응답을 읽을 수 없습니다. 다시 시도해 주세요.');
    return reply as Extract<Reply, { type: T }>;
  }

  disconnect() {
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.pending.values()) {
      reject(new EngineConnectionError('배틀 엔진 연결이 끊겼습니다. 다시 시도해 주세요.'));
    }
    this.pending.clear();
  }

  private getWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<EngineReply>) => {
      if (this.worker !== worker) return;
      const { id, response } = event.data;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (response.type === 'error') pending.reject(new Error(response.error));
      else pending.resolve(response);
    };
    const disconnectCurrent = () => { if (this.worker === worker) this.disconnect(); };
    worker.onerror = disconnectCurrent;
    worker.onmessageerror = disconnectCurrent;
    return worker;
  }
}
