import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { SpriteImage } from './sprite-image.tsx';
import { copySample, newRecord, partyIssues, partySize, validateName, type Catalog, type Party, type PartySlot, type Sample } from './builds.ts';
import type { EngineClient } from './engine/client.ts';
import { ChoiceField, EditorStatus, errorMessage, RecordList, StorageDataNotice } from './library-ui.tsx';
import { deleteRecord, listRecords, saveRecord } from './storage.ts';
import { samePartyInput } from './library-editor.ts';
import { useLibraryEditor } from './use-library-editor.ts';

function emptyParty(): Party {
  return { ...newRecord(), slots: [] };
}

export function PartiesScreen({ engine }: { engine: EngineClient }) {

  const [catalog, setCatalog] = useState<Catalog>();
  const [samples, setSamples] = useState<Sample[]>();
  const [parties, setParties] = useState<Party[]>();
  const [sampleId, setSampleId] = useState('');
  const editor = useLibraryEditor(emptyParty, samePartyInput);
  const { draft, setDraft, busy, feedback } = editor;
  const slotList = useRef<HTMLOListElement>(null);
  const addSlot = useRef<HTMLDivElement>(null);
  const slotFocus = useRef<{ button: HTMLButtonElement; id?: string }>(null);

  function reload() {
    return editor.run('loading', () => Promise.allSettled([
      engine.request({ type: 'catalog' }, 'catalog'), listRecords('samples'), listRecords('parties'),
    ]), ([catalogReply, sampleRecords, partyRecords]) => {
      if (catalogReply.status === 'fulfilled') setCatalog(catalogReply.value.catalog);
      if (sampleRecords.status === 'fulfilled') setSamples(sampleRecords.value);
      if (partyRecords.status === 'fulfilled') setParties(partyRecords.value);
      const errors = [catalogReply, sampleRecords, partyRecords].flatMap(result => result.status === 'rejected' ? [errorMessage(result.reason)] : []);
      if (errors.length) editor.fail(errors.join('\n'));
    });
  }

  useEffect(() => { void reload(); }, [engine]);
  useLayoutEffect(() => {
    const pending = slotFocus.current;
    slotFocus.current = null;
    if (!pending || (document.activeElement !== document.body && document.activeElement !== pending.button)) return;
    if (pending.button.isConnected && !pending.button.disabled) {
      pending.button.focus();
      return;
    }
    const heading = [...(slotList.current?.querySelectorAll<HTMLElement>('[data-slot-heading]') ?? [])]
      .find(element => element.dataset.slotHeading === pending.id);
    (heading ?? addSlot.current?.querySelector<HTMLElement>('select, a') ?? editor.heading.current)?.focus();
  }, [draft.slots, editor.heading]);

  const selectedSample = samples?.find(sample => sample.id === sampleId);
  const issues = catalog ? partyIssues(draft.slots, catalog) : [];

  function edit(party: Party) {
    if (busy) return;
    editor.open(party);
    setSampleId('');
  }

  function changeSlots(slots: PartySlot[]) {
    setDraft(previous => ({ ...previous, slots }));
  }

  function moveSlot(index: number, offset: -1 | 1, button: HTMLButtonElement) {
    const target = index + offset;
    if (target < 0 || target >= draft.slots.length) return;
    const slots = [...draft.slots];
    const moving = slots[index];
    slotFocus.current = { button, id: moving.id };
    [slots[index], slots[target]] = [slots[target], moving];
    changeSlots(slots);
  }

  function removeSlot(index: number, button: HTMLButtonElement) {
    slotFocus.current = { button, id: (draft.slots[index + 1] ?? draft.slots[index - 1])?.id };
    changeSlots(draft.slots.filter((_, position) => position !== index));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = structuredClone(draft);
    const problem = validateName(input.name) || (input.slots.length ? '' : '포켓몬 샘플을 한 마리 이상 추가해 주세요.');
    if (problem) {
      editor.fail(problem);
      return;
    }

    void editor.run('saving', () => saveRecord('parties', input), saved => {
      setParties(previous => [saved, ...(previous ?? []).filter(party => party.id !== saved.id)]);
      editor.saved(saved, `${saved.name} 파티를 저장했습니다.`);
    });
  }

  function remove() {
    if (busy || !window.confirm(`${draft.name} 파티를 삭제할까요?`)) return;
    const input = structuredClone(draft);
    void editor.run('deleting', () => deleteRecord('parties', input), () => {
      setParties(previous => previous?.filter(party => party.id !== input.id));
      setSampleId('');
      editor.deleted(`${input.name} 파티를 삭제했습니다.`);
    });
  }

  return (
    <>
      <h1>파티 편성</h1>
      <div className="library-workspace">
        <p className="library-intro">저장한 샘플을 추가하면 파티에 그 시점의 구성이 복사됩니다.</p>
        <StorageDataNotice />
        <RecordList records={parties} currentId={draft.id} title="파티" busy={busy} onSelect={edit}
          onNew={() => edit(emptyParty())} onReload={() => void reload()} />

        <section className="library-editor" aria-labelledby="party-editor">
          <h2 id="party-editor" ref={editor.heading} tabIndex={-1}>파티 편집</h2>
          <EditorStatus name={editor.targetName} revision={draft.revision} dirty={editor.dirty} lastSaved={editor.lastSaved} />
          <form onSubmit={save} noValidate aria-busy={busy} aria-describedby={feedback?.type === 'error' ? 'party-feedback' : undefined}>
            <fieldset disabled={busy}>
              <legend>기본 정보</legend>
              <label>파티 이름<input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>편성 슬롯 ({draft.slots.length}/{partySize})</legend>
              <div ref={addSlot}>
                {samples === undefined ? null : samples.length === 0 ? <p><a href="/samples">포켓몬 샘플 만들기</a></p> : (
                  <div className="add-slot">
                    <ChoiceField title="추가할 샘플" value={sampleId} empty="샘플 선택" onChange={setSampleId}
                      options={samples.map(sample => ({ id: sample.id, name: `${sample.name} · ${sample.labels.form}` }))} />
                    <button type="button" disabled={!selectedSample || draft.slots.length >= partySize} onClick={event => {
                      if (!selectedSample || draft.slots.length >= partySize) return;
                      const added = copySample(selectedSample);
                      slotFocus.current = { button: event.currentTarget, id: added.id };
                      changeSlots([...draft.slots, added]);
                      setSampleId('');
                    }}>슬롯에 추가</button>
                  </div>
                )}
              </div>
              <ol className="party-slots" ref={slotList}>
                {draft.slots.map((slot, index) => {
                  const source = samples?.find(sample => sample.id === slot.sourceSampleId);
                  const changed = source && source.revision !== slot.sourceRevision;
                  return (
                    <li key={slot.id}>
                      <div className="party-slot-name">
                        <SpriteImage formId={slot.build.formId} name={slot.labels.form} />
                        <strong tabIndex={-1} data-slot-heading={slot.id}>{index + 1}번 · {slot.name} · {slot.labels.form}</strong>
                      </div>
                      <span>{slot.labels.moves.join(' · ')}</span>
                      <span>지닌물건 {slot.labels.item}</span>
                      {samples !== undefined && !source && <span>저장된 복사본 · 원본 샘플을 찾을 수 없습니다.</span>}
                      {changed && <span>원본 변경 · 저장된 복사본</span>}
                      <div className="actions">
                        <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 위로`} disabled={index === 0}
                          onClick={event => moveSlot(index, -1, event.currentTarget)}>위로</button>
                        <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 아래로`} disabled={index === draft.slots.length - 1}
                          onClick={event => moveSlot(index, 1, event.currentTarget)}>아래로</button>
                        <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 빼기`}
                          onClick={event => removeSlot(index, event.currentTarget)}>빼기</button>
                        {changed && <button className="secondary" type="button" aria-label={`${index + 1}번 슬롯 원본에서 갱신`}
                          onClick={event => {
                            slotFocus.current = { button: event.currentTarget, id: slot.id };
                            changeSlots(draft.slots.map(entry => entry.id === slot.id ? copySample(source, slot.id) : entry));
                          }}>원본에서 갱신</button>}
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
          {editor.operation && <p role="status" className="editor-progress">{{
            loading: '목록을 불러오는 중…', saving: '저장 중…', deleting: '삭제 중…',
          }[editor.operation]}</p>}
          {feedback && <p id="party-feedback" role={feedback.type === 'error' ? 'alert' : 'status'} className="feedback">{feedback.message}</p>}
        </section>
      </div>
    </>
  );
}
