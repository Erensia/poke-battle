import { useEffect, useState, type FormEvent } from 'react';
import { SpriteImage } from './sprite-image.tsx';
import { copySample, newRecord, partyIssues, partySize, validateName, type Catalog, type Party, type PartySlot, type Sample } from './builds.ts';
import type { EngineClient } from './engine/client.ts';
import { ChoiceField, errorMessage, RecordList, StorageDataNotice } from './library-ui.tsx';
import { deleteRecord, listRecords, saveRecord } from './storage.ts';

function emptyParty(): Party {
  return { ...newRecord(), slots: [] };
}

export function PartiesScreen({ engine }: { engine: EngineClient }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [samples, setSamples] = useState<Sample[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [draft, setDraft] = useState(emptyParty);
  const [sampleId, setSampleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

  async function reload() {
    setBusy(true);
    setFeedback(undefined);
    const [catalogReply, sampleRecords, partyRecords] = await Promise.allSettled([
      engine.request({ type: 'catalog' }, 'catalog'), listRecords('samples'), listRecords('parties'),
    ]);
    if (catalogReply.status === 'fulfilled') setCatalog(catalogReply.value.catalog);
    if (sampleRecords.status === 'fulfilled') setSamples(sampleRecords.value);
    if (partyRecords.status === 'fulfilled') setParties(partyRecords.value);
    const errors = [catalogReply, sampleRecords, partyRecords].flatMap(result => result.status === 'rejected' ? [errorMessage(result.reason)] : []);
    if (errors.length) setFeedback({ message: errors.join('\n'), error: true });
    setBusy(false);
  }

  useEffect(() => { void reload(); }, [engine]);

  const selectedSample = samples.find(sample => sample.id === sampleId);
  const issues = catalog ? partyIssues(draft.slots, catalog) : [];

  function edit(party: Party) {
    setDraft(structuredClone(party));
    setSampleId('');
    setFeedback(undefined);
  }

  function changeSlots(slots: PartySlot[]) {
    setDraft(previous => ({ ...previous, slots }));
    setFeedback(undefined);
  }

  function moveSlot(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= draft.slots.length) return;
    const slots = [...draft.slots];
    [slots[index], slots[target]] = [slots[target], slots[index]];
    changeSlots(slots);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problem = validateName(draft.name) || (draft.slots.length ? '' : '포켓몬 샘플을 한 마리 이상 추가해 주세요.');
    if (problem) {
      setFeedback({ message: problem, error: true });
      return;
    }

    setBusy(true);
    setFeedback(undefined);
    try {
      const saved = await saveRecord('parties', draft);
      setDraft(saved);
      setParties(previous => [saved, ...previous.filter(party => party.id !== saved.id)]);
      setFeedback({ message: `${saved.name} 파티를 저장했습니다.` });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy || !window.confirm(`${draft.name} 파티를 삭제할까요?`)) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await deleteRecord('parties', draft);
      setParties(previous => previous.filter(party => party.id !== draft.id));
      edit(emptyParty());
      setFeedback({ message: `${draft.name} 파티를 삭제했습니다.` });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>파티 편성</h1>
      <p>저장한 샘플을 추가하면 파티에 그 시점의 구성이 복사됩니다.</p>
      <StorageDataNotice />
      <RecordList records={parties} currentId={draft.id} title="파티" busy={busy} onSelect={edit}
        onNew={() => edit(emptyParty())} onReload={() => void reload()} />

      <section aria-labelledby="party-editor">
        <h2 id="party-editor">파티 편집</h2>
        <form onSubmit={save} noValidate>
          <fieldset disabled={busy}>
            <legend>기본 정보</legend>
            <label>파티 이름<input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>편성 슬롯 ({draft.slots.length}/{partySize})</legend>
            {samples.length === 0 ? <p><a href="/samples">포켓몬 샘플 만들기</a></p> : (
              <div className="add-slot">
                <ChoiceField title="추가할 샘플" value={sampleId} empty="샘플 선택" onChange={setSampleId}
                  options={samples.map(sample => ({ id: sample.id, name: `${sample.name} · ${sample.labels.form}` }))} />
                <button type="button" disabled={!selectedSample || draft.slots.length >= partySize} onClick={() => {
                  if (!selectedSample || draft.slots.length >= partySize) return;
                  changeSlots([...draft.slots, copySample(selectedSample)]);
                  setSampleId('');
                }}>슬롯에 추가</button>
              </div>
            )}
            <ol className="party-slots">
              {draft.slots.map((slot, index) => {
                const source = samples.find(sample => sample.id === slot.sourceSampleId);
                const changed = source && source.revision !== slot.sourceRevision;
                return (
                  <li key={slot.id}>
                    <div className="party-slot-name">
                      <SpriteImage formId={slot.build.formId} name={slot.labels.form} />
                      <strong>{slot.name} · {slot.labels.form}</strong>
                    </div>
                    <span>{slot.labels.moves.join(' · ')}</span>
                    <span>지닌물건 {slot.labels.item}</span>
                    {!source && <span>저장된 복사본 · 원본 샘플을 찾을 수 없습니다.</span>}
                    <div className="actions">
                      <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 위로`} disabled={index === 0}
                        onClick={() => moveSlot(index, -1)}>위로</button>
                      <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 아래로`} disabled={index === draft.slots.length - 1}
                        onClick={() => moveSlot(index, 1)}>아래로</button>
                      <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 빼기`}
                        onClick={() => changeSlots(draft.slots.filter(entry => entry.id !== slot.id))}>빼기</button>
                      {changed && <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 원본에서 갱신`}
                        onClick={() => changeSlots(draft.slots.map(entry => entry.id === slot.id ? copySample(source, slot.id) : entry))}>원본에서 갱신</button>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </fieldset>
          {catalog && (
            <div className="party-check" aria-live="polite">
              {issues.length > 0 ? (
                <><p>M-D 싱글 참가 조건</p><ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></>
              ) : <p>6슬롯의 종·지닌물건 중복 검사를 통과했습니다. 배틀 준비에서 전체 구성을 검증합니다.</p>}
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy}>파티 저장</button>
            {draft.revision > 0 && (
              <>
                <button className="secondary" type="button" disabled={busy} onClick={() => void remove()}>파티 삭제</button>
                <a className="action-link" href={`/battle/setup?party=${encodeURIComponent(draft.id)}`}>저장한 파티로 배틀 준비</a>
              </>
            )}
          </div>
        </form>
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className="feedback">{feedback.message}</p>}
      </section>
    </>
  );
}
