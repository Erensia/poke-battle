import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { statLabels, stats } from './builds.ts';
import { indexDex, searchForms, searchMoves, type DexCatalog, type DexForm, type DexMove } from './dex.ts';
import type { EngineClient } from './engine/client.ts';
import { errorMessage } from './library-ui.tsx';
import { SpriteImage } from './sprite-image.tsx';

type CatalogState = { catalog: DexCatalog; index: ReturnType<typeof indexDex> };
type SearchView = 'forms' | 'moves';

const formPath = (id: string) => `/dex/${encodeURIComponent(id)}`;
const movePath = (id: string) => `/moves/${encodeURIComponent(id)}`;
const dexNumber = (number: number) => `#${String(number).padStart(3, '0')}`;

function AlternateNames({ names }: { names: DexForm['names'] }) {
  return (
    <details className="dex-alternate-names">
      <summary>다른 언어 이름</summary>
      <span lang="en">{names.en}</span>{names.ja && <> · <span lang="ja">{names.ja}</span></>}
    </details>
  );
}

function FormLinks({ forms }: { forms: DexForm[] }) {
  return (
    <ul className="dex-links">
      {forms.map(form => (
        <li key={form.id}>
          <a href={formPath(form.id)}>
            <SpriteImage formId={form.id} name={form.names.ko} lazy />
            <span className="dex-number">{dexNumber(form.number)}</span>
            <strong>{form.names.ko}</strong>
            <span className="dex-link-detail">{form.types.join(' · ')}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function MoveLinks({ moves }: { moves: DexMove[] }) {
  return (
    <ul className="dex-links">
      {moves.map(move => (
        <li key={move.id}>
          <a href={movePath(move.id)}>
            <strong>{move.names.ko}</strong>
            <span className="dex-link-detail">{move.type} · {move.category}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Search({ catalog, heading }: { catalog: DexCatalog; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const [view, setView] = useState<SearchView>(() => new URLSearchParams(location.search).get('view') === 'moves' ? 'moves' : 'forms');
  const [text, setText] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
  const forms = view === 'forms' ? searchForms(catalog.forms, text) : [];
  const moves = view === 'moves' ? searchMoves(catalog.moves, text) : [];
  const resultCount = moves.length + forms.length;
  const searchInput = useRef<HTMLInputElement>(null);

  function changeSearch(nextView: SearchView, nextText: string) {
    setView(nextView);
    setText(nextText);
    const url = new URL(location.href);
    if (nextView === 'moves') url.searchParams.set('view', nextView);
    else url.searchParams.delete('view');
    if (nextText) url.searchParams.set('q', nextText);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>도감·기술</h1>
      <p>M-D 참가 목록의 {catalog.forms.length}개 폼과 습득 기술을 검색합니다.</p>
      <div className="dex-search-panel">
        <div className="actions" role="group" aria-label="검색 대상">
          <button className="secondary" type="button" aria-pressed={view === 'forms'} onClick={() => changeSearch('forms', text)}>
            포켓몬
          </button>
          <button className="secondary" type="button" aria-pressed={view === 'moves'} onClick={() => changeSearch('moves', text)}>
            기술
          </button>
        </div>
        <label className="dex-search">
          {view === 'moves' ? '기술 이름' : '포켓몬 이름 또는 도감 번호'}
          <input ref={searchInput} type="search" value={text} onChange={event => changeSearch(view, event.target.value)} />
        </label>
        <p role="status">검색 결과 {resultCount}건</p>
      </div>
      {resultCount === 0 ? (
        <div>
          <p>검색 조건에 맞는 항목이 없습니다.</p>
          <button className="secondary" type="button" onClick={() => {
            changeSearch(view, '');
            searchInput.current?.focus();
          }}>검색어 지우기</button>
        </div>
      ) : view === 'moves' ? (
        <MoveLinks moves={moves} />
      ) : (
        <FormLinks forms={forms} />
      )}
      <p className="dex-source">데이터 버전 {catalog.version}</p>
    </>
  );
}

function FormDetail({ form, moves, version, heading }: {
  form: DexForm; moves: DexMove[]; version: string; heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <>
      <a className="dex-back" href="/dex">도감 목록</a>
      <div className="dex-form-heading">
        <SpriteImage formId={form.id} name={form.names.ko} />
        <h1 ref={heading} tabIndex={-1}>{form.names.ko}</h1>
      </div>
      <p>{dexNumber(form.number)}</p>
      <AlternateNames names={form.names} />
      <dl className="dex-facts">
        <div><dt>M-D 참가</dt><dd>편성 가능</dd></div>
        <div><dt>타입</dt><dd>{form.types.join(' · ')}</dd></div>
        <div><dt>특성</dt><dd>{form.abilities.map(ability => ability.name).join(' · ')}</dd></div>
        <div>
          <dt>메가진화</dt>
          <dd>{form.megas.length ? form.megas.map(mega => (
            <span key={mega.form}>{mega.form} · {mega.item}</span>
          )) : '해당 없음'}</dd>
        </div>
      </dl>
      <section aria-labelledby="base-stats">
        <h2 id="base-stats">종족값</h2>
        <dl className="dex-stats">
          {stats.map(stat => (
            <div key={stat}>
              <dt>{statLabels[stat]}</dt>
              <dd>
                <span>{form.baseStats[stat]}</span>
                <meter aria-label={statLabels[stat]} value={form.baseStats[stat]} max={255} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="learnable-moves">
        <h2 id="learnable-moves">습득 기술 ({moves.length})</h2>
        <MoveLinks moves={moves} />
      </section>
      <p className="dex-source">데이터 버전 {version}</p>
    </>
  );
}

function MoveDetail({ move, forms, version, heading }: {
  move: DexMove; forms: DexForm[]; version: string; heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <>
      <a className="dex-back" href="/dex?view=moves">기술 목록</a>
      <h1 ref={heading} tabIndex={-1}>{move.names.ko}</h1>
      <AlternateNames names={move.names} />
      <dl className="dex-facts">
        <div><dt>타입</dt><dd>{move.type}</dd></div>
        <div><dt>분류</dt><dd>{move.category}</dd></div>
        <div><dt>위력</dt><dd>{move.power}</dd></div>
        <div><dt>명중률</dt><dd>{move.accuracy === true ? '명중 판정 없음' : `${move.accuracy}%`}</dd></div>
        <div><dt>기본 PP</dt><dd>{move.pp}</dd></div>
        <div><dt>대상</dt><dd>{move.target}</dd></div>
      </dl>
      <p className="dex-description"><strong>효과 설명</strong><span>{move.description}</span></p>
      <section aria-labelledby="learning-forms">
        <h2 id="learning-forms">이 기술을 배우는 포켓몬 ({forms.length})</h2>
        <FormLinks forms={forms} />
      </section>
      <p className="dex-source">데이터 버전 {version}</p>
    </>
  );
}

export function DexScreen({ engine }: { engine: EngineClient }) {
  const [loaded, setLoaded] = useState<CatalogState>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const retrying = useRef(false);

  useLayoutEffect(() => {
    if (!retrying.current || (!error && !loaded)) return;
    retrying.current = false;
    if (document.activeElement === document.body) (retryButton.current ?? heading.current)?.focus();
  }, [error, loaded]);

  useEffect(() => {
    let current = true;
    engine.request({ type: 'dex' }, 'dex').then(({ catalog }) => {
      if (current) setLoaded({ catalog, index: indexDex(catalog) });
    }).catch(failure => {
      if (current) setError(errorMessage(failure));
    });
    return () => { current = false; };
  }, [engine, attempt]);

  if (!loaded) {
    return (
      <>
        <h1 ref={heading} tabIndex={-1}>도감·기술</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button ref={retryButton} type="button" onClick={() => {
              retrying.current = true;
              setError(undefined);
              setAttempt(previous => previous + 1);
            }}>다시 불러오기</button>
          </>
        ) : <p role="status">도감 데이터를 불러오는 중입니다.</p>}
      </>
    );
  }

  const path = location.pathname.replace(/\/$/, '');
  if (path === '/dex') return <Search catalog={loaded.catalog} heading={heading} />;

  const route = path.match(/^\/(dex|moves)\/([a-z0-9]+)$/);
  const { catalog, index } = loaded;
  if (route?.[1] === 'dex') {
    const form = index.formById.get(route[2]);
    if (form) return <FormDetail form={form} moves={index.movesByFormId.get(form.id) ?? []} version={catalog.version} heading={heading} />;
  }
  if (route?.[1] === 'moves') {
    const move = index.moveById.get(route[2]);
    const forms = move ? index.formsByMoveId.get(move.id) : undefined;
    if (move) return <MoveDetail move={move} forms={searchForms(forms ?? [], '')} version={catalog.version} heading={heading} />;
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>등록된 항목을 찾을 수 없습니다</h1>
      <a href={path.startsWith('/moves') ? '/dex?view=moves' : '/dex'}>도감·기술 목록으로 돌아가기</a>
    </>
  );
}
