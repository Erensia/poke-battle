import { useId } from 'react';
import type { Option, RecordInfo } from './builds.ts';

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '처리 중 오류가 발생했습니다. 다시 시도해 주세요.';

export function StorageDataNotice() {
  const titleId = useId();
  return (
    <aside className="storage-data-notice" aria-labelledby={titleId}>
      <h2 id={titleId}>저장 데이터 안내</h2>
      <p>포켓몬 샘플, 파티 및 배틀 모드 기록은 현재 사용 중인 브라우저에 저장됩니다.</p>
      <p>브라우저 설정에서 이 사이트의 데이터를 삭제하면 저장된 샘플, 파티 및 배틀 모드 기록(연승·레이팅·토너먼트 진행)이 사라집니다.</p>
    </aside>
  );
}

export function RecordList<T extends RecordInfo>({ records, currentId, title, busy, onSelect, onNew, onReload }: {
  records: T[];
  currentId: string;
  title: string;
  busy: boolean;
  onSelect: (record: T) => void;
  onNew: () => void;
  onReload: () => void;
}) {
  return (
    <section className="saved-records" aria-label={`${title} 목록`}>
      <h2>저장한 {title}</h2>
      <div className="actions">
        <button type="button" disabled={busy} onClick={onNew}>새 {title}</button>
        <button className="secondary" type="button" disabled={busy} onClick={onReload}>목록 새로고침</button>
      </div>
      {records.length === 0 ? <p>저장한 {title}이 없습니다.</p> : (
        <ul className="record-list">
          {records.map(record => (
            <li key={record.id}>
              <button className="secondary" type="button" disabled={busy} aria-pressed={record.id === currentId} onClick={() => onSelect(record)}>
                {record.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ChoiceField({ title, value, options, empty, oldLabel, onChange }: {
  title: string;
  value: string;
  options: Option[];
  empty: string;
  oldLabel?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="choice-field">
      <label htmlFor={id}>{title}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{empty}</option>
        {value && !options.some(option => option.id === value) && (
          <option value={value} disabled>{oldLabel || value} · 사용 불가</option>
        )}
        {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div>
  );
}
