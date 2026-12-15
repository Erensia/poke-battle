import { useEffect, useState, type FormEvent } from 'react';
import { SpriteImage } from './sprite-image.tsx';
import {
  getBuildIssues, newBuild, newRecord, pointsTotal, statLabels, statPointCap, stats, totalStatPointCap, validateName,
  type Build, type Catalog, type Sample,
} from './builds.ts';
import { searchForms } from './dex.ts';
import type { EngineClient } from './engine/client.ts';
import { ChoiceField, errorMessage, RecordList, StorageDataNotice } from './library-ui.tsx';
import { deleteRecord, listRecords, saveRecord } from './storage.ts';

function emptySample(): Sample {
  return { ...newRecord(), build: newBuild(), labels: { form: '', ability: '', nature: '', item: '', moves: [] } };
}

export function SamplesScreen({ engine }: { engine: EngineClient }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [samples, setSamples] = useState<Sample[]>([]);
  const [draft, setDraft] = useState(emptySample);
  const [formQuery, setFormQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

  async function reload() {
    setBusy(true);
    setFeedback(undefined);
    const [catalogReply, records] = await Promise.allSettled([
      engine.request({ type: 'catalog' }, 'catalog'),
      listRecords('samples'),
    ]);
    if (catalogReply.status === 'fulfilled') setCatalog(catalogReply.value.catalog);
    if (records.status === 'fulfilled') setSamples(records.value);
    const errors = [catalogReply, records].flatMap(result => result.status === 'rejected' ? [errorMessage(result.reason)] : []);
    if (errors.length) setFeedback({ message: errors.join('\n'), error: true });
    setBusy(false);
  }

  useEffect(() => { void reload(); }, [engine]);

  const form = catalog?.forms.find(entry => entry.id === draft.build.formId);
  const formMatches = catalog ? searchForms(catalog.forms, formQuery) : [];
  const formOptions = form && !formMatches.includes(form) ? [form, ...formMatches] : formMatches;
  function updateBuild(change: Partial<Build>) {
    setDraft(previous => ({ ...previous, build: { ...previous.build, ...change } }));
  }

  function edit(sample: Sample) {
    setDraft(structuredClone(sample));
    setFormQuery('');
    setFeedback(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || busy) return;
    const build = { ...draft.build, moveIds: draft.build.moveIds.filter(Boolean) };
    const problems = [validateName(draft.name), ...getBuildIssues(build, catalog)].filter(Boolean);
    if (problems.length) {
      setFeedback({ message: problems.join('\n'), error: true });
      return;
    }

    setBusy(true);
    setFeedback(undefined);
    try {
      const { labels } = await engine.request({ type: 'validate-build', build }, 'build');
      const saved = await saveRecord('samples', { ...draft, build, labels });
      setDraft(saved);
      setSamples(previous => [saved, ...previous.filter(sample => sample.id !== saved.id)]);
      setFeedback({ message: `${saved.name} 샘플을 저장했습니다.` });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy || !window.confirm(`${draft.name} 샘플을 삭제할까요?`)) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await deleteRecord('samples', draft);
      setSamples(previous => previous.filter(sample => sample.id !== draft.id));
      setDraft(emptySample());
      setFeedback({ message: `${draft.name} 샘플을 삭제했습니다.` });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>포켓몬 샘플</h1>
      <p>M-D에 참가할 포켓몬의 샘플을 구성합니다.</p>
      <StorageDataNotice />
      <RecordList records={samples} currentId={draft.id} title="샘플" busy={busy} onSelect={edit}
        onNew={() => edit(emptySample())} onReload={() => void reload()} />
      <section aria-labelledby="sample-editor">
        <h2 id="sample-editor">샘플 편집</h2>
        {catalog && (
          <form onSubmit={save} noValidate>
            <fieldset disabled={busy}>
              <legend>포켓몬 설정</legend>
              <div className="form-grid">
                <label>샘플 이름<input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
                <label>포켓몬 검색<input type="search" placeholder="이름 또는 도감 번호" value={formQuery} onChange={event => setFormQuery(event.target.value)} /></label>
                <div className="sample-form-choice">
                  <ChoiceField title="포켓몬" empty={formMatches.length ? '포켓몬 선택' : '검색 결과 없음'} value={draft.build.formId}
                  options={formOptions} oldLabel={draft.labels.form} onChange={id => {
                    const next = catalog.forms.find(entry => entry.id === id);
                    updateBuild({ formId: id, abilityId: draft.build.abilityId || next?.abilities[0]?.id || '' });
                  }} />
                  {draft.build.formId && <SpriteImage formId={form?.id ?? null} name={form?.name ?? draft.labels.form} />}
                </div>
                <ChoiceField title="특성" empty="특성 선택" value={draft.build.abilityId} options={form?.abilities ?? []} oldLabel={draft.labels.ability}
                  onChange={abilityId => updateBuild({ abilityId })} />
                <ChoiceField title="성격" empty="성격 선택" value={draft.build.natureId} options={catalog.natures} oldLabel={draft.labels.nature}
                  onChange={natureId => updateBuild({ natureId })} />
                <ChoiceField title="지닌물건" empty="없음" value={draft.build.itemId ?? ''} options={form?.items ?? []} oldLabel={draft.labels.item}
                  onChange={itemId => updateBuild({ itemId: itemId || null })} />
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>능력치 포인트</legend>
              <p>항목당 최대 {statPointCap} · 배분 합계 {pointsTotal(draft.build.statPoints)}/{totalStatPointCap}</p>
              <div className="form-grid stat-grid">
                {stats.map(stat => (
                  <label key={stat}>
                    {statLabels[stat]}
                    <input type="number" min={0} max={statPointCap} step={1} value={draft.build.statPoints[stat]}
                      onChange={event => updateBuild({ statPoints: { ...draft.build.statPoints, [stat]: Number(event.target.value) } })} />
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>기술</legend>
              <div className="form-grid">
                {[0, 1, 2, 3].map(index => (
                  <ChoiceField key={index} title={`기술 ${index + 1}`} empty="없음" options={form?.moves ?? []}
                    value={draft.build.moveIds[index] ?? ''} oldLabel={draft.labels.moves[index]}
                    onChange={id => updateBuild({ moveIds: Array.from({ length: 4 }, (_, slot) => slot === index ? id : draft.build.moveIds[slot] ?? '') })} />
                ))}
              </div>
            </fieldset>
            <div className="actions">
              <button type="submit" disabled={busy}>샘플 저장</button>
              {draft.revision > 0 && (
                <>
                  <button className="secondary" type="button" disabled={busy} onClick={() => edit({
                    ...draft, ...newRecord(), name: `${[...draft.name].slice(0, 37).join('')} 복사`,
                  })}>샘플 복제</button>
                  <button className="secondary" type="button" disabled={busy} onClick={() => void remove()}>샘플 삭제</button>
                </>
              )}
            </div>
          </form>
        )}
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className="feedback">{feedback.message}</p>}
      </section>
    </>
  );
}
