import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EngineCommand, EngineResponse } from './engine/engine.worker.ts';
import { SinglesPanel } from './singles-panel.tsx';
import './style.css';

type Verification = Extract<EngineResponse, { type: 'verification' }>;
type Singles = Extract<EngineResponse, { type: 'singles' }>;

function App() {
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(false);
  const [pending, setPending] = useState<EngineCommand['type'] | null>(null);
  const [error, setError] = useState<string>();
  const [verification, setVerification] = useState<Verification>();
  const [singles, setSingles] = useState<Singles>();

  useEffect(() => () => workerRef.current?.terminate(), []);

  function finish(response: EngineResponse) {
    pendingRef.current = false;
    setPending(null);
    if (response.type === 'error') setError(response.error);
    if (response.type === 'verification') setVerification(response);
    if (response.type === 'singles') setSingles(response);
  }

  function disconnect() {
    workerRef.current?.terminate();
    workerRef.current = null;
    setSingles(undefined);
    finish({ type: 'error', error: '배틀 엔진 연결이 끊겼습니다. 다시 시작해 주세요.' });
  }

  function send(command: EngineCommand) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(command.type);
    setError(undefined);
    if (command.type === 'verify') setVerification(undefined);

    try {
      if (!workerRef.current) {
        const worker = new Worker(new URL('./engine/engine.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<EngineResponse>) => finish(event.data);
        worker.onerror = disconnect;
        worker.onmessageerror = disconnect;
        workerRef.current = worker;
      }
      workerRef.current.postMessage(command);
    } catch {
      disconnect();
    }
  }

  return (
    <main>
      <h1>M-D 배틀 연습</h1>
      <section aria-labelledby="singles-heading" aria-busy={pending !== null && pending !== 'verify'}>
        <h2 id="singles-heading">싱글배틀</h2>
        <p>준비된 6마리 중 3마리를 골라 연습 상대와 대전합니다. 100턴까지 승부가 나지 않으면 무승부로 끝납니다.</p>
        {singles
          ? <SinglesPanel view={singles.view} busy={pending !== null} send={send} />
          : <button type="button" disabled={pending !== null} onClick={() => send({ type: 'prepare' })}>
            {pending === 'prepare' ? '편성 불러오는 중…' : '선출 준비'}
          </button>}
        {error && <p role="alert">{error}</p>}
      </section>

      <section aria-labelledby="verify-heading">
        <h2 id="verify-heading">배틀 엔진 검증</h2>
        <button type="button" disabled={pending !== null} onClick={() => send({ type: 'verify' })}>
          {pending === 'verify' ? '검증 중…' : '검증 실행'}
        </button>
        <div role="status">
          {pending === 'verify' && <p>브라우저에서 M-D 싱글·더블 경기를 실행하고 있습니다.</p>}
          {verification && (
            <>
              <h3>검증 결과</h3>
              <p>M-D를 적용한 싱글·더블에서 같은 시드로 경기 기록을 재현했습니다.</p>
              <p>참가 금지 포켓몬, 지닌물건 중복, 5마리 편성을 거부하는 것을 확인했습니다.</p>
              <ul>
                {verification.matches.map(match => (
                  <li key={match.formatId}>
                    <strong>M-D {match.doubles ? '더블' : '싱글'}배틀</strong>
                    <span>{match.turns}턴 종료 · {match.winner === '무승부' ? match.winner : `${match.winner} 승리`}</span>
                    <span>엔진 데미지 {match.engineDamage} HP · 계산기 {match.range.join('–')} HP</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
