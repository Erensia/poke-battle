import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { VerifyResponse } from './engine/verify.worker.ts';
import './style.css';

function App() {
  const workerRef = useRef<Worker | null>(null);
  const [running, setRunning] = useState(false);
  const [response, setResponse] = useState<VerifyResponse>();

  useEffect(() => () => workerRef.current?.terminate(), []);

  function runChecks() {
    if (workerRef.current) return;
    setResponse(undefined);

    try {
      const worker = new Worker(new URL('./engine/verify.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      setRunning(true);

      const finish = (result: VerifyResponse) => {
        worker.terminate();
        workerRef.current = null;
        setRunning(false);
        setResponse(result);
      };

      worker.onmessage = (event: MessageEvent<VerifyResponse>) => finish(event.data);
      worker.onerror = () => finish({ error: '브라우저에서 배틀 엔진을 실행할 수 없습니다.' });
      worker.onmessageerror = () => finish({ error: '배틀 엔진의 검증 결과를 읽을 수 없습니다.' });
      worker.postMessage('verify');
    } catch {
      workerRef.current?.terminate();
      workerRef.current = null;
      setRunning(false);
      setResponse({ error: '브라우저에서 배틀 엔진을 시작할 수 없습니다.' });
    }
  }

  return (
    <main>
      <h1>배틀 엔진 검증</h1>
      <p>브라우저에서 9세대 테스트 경기를 진행하고, 데미지 값과 같은 시드의 경기 기록을 대조합니다.</p>
      <button type="button" disabled={running} onClick={runChecks}>
        {running ? '검증 중…' : '검증 실행'}
      </button>
      <div role="status">
        {running && <p>싱글·더블 테스트 경기를 실행하고 있습니다.</p>}
        {response && 'error' in response && <p>검증 실패 · {response.error}</p>}
        {response && 'result' in response && (
          <>
            <h2>검증 결과</h2>
            <p>같은 시드로 다시 실행한 두 경기의 기록이 형식별로 일치했습니다.</p>
            <p>브라우저 패키지의 M-D 규칙 · {response.result.hasChampions ? '포함' : '미포함'}</p>
            <ul>
              {response.result.matches.map(match => (
                <li key={match.formatId}>
                  <strong>{match.doubles ? '더블' : '싱글'}배틀</strong>
                  <span>{match.turns}턴 종료 · {match.winner === '무승부' ? match.winner : `${match.winner} 승리`}</span>
                  <span>엔진 데미지 {match.engineDamage} HP · 계산기 {match.range.join('–')} HP</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
