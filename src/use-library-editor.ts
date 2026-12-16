import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import type { RecordInfo } from './builds.ts';
import { createEditorOperations, editorCopies } from './library-editor.ts';
import { errorMessage } from './library-ui.tsx';

type Operation = 'loading' | 'saving' | 'deleting';
type Feedback = { message: string; type: 'saved' | 'error' | 'deleted' };

export function useLibraryEditor<T extends RecordInfo>(empty: () => T, sameInput: (a: T, b: T) => boolean) {
  const [entry, setEntry] = useState(() => editorCopies(empty()));
  const { draft, baseline } = entry;
  const [operation, setOperation] = useState<Operation>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [lastSaved, setLastSaved] = useState<string>();
  const [operations] = useState(createEditorOperations);
  const heading = useRef<HTMLHeadingElement>(null);
  const focus = useRef<{ element: HTMLElement | null; explicit?: boolean } | null>(null);
  const dirty = !sameInput(draft, baseline);

  useLayoutEffect(() => () => operations.openContext(), [operations]);
  useLayoutEffect(() => {
    if (operation || !focus.current) return;
    const { element, explicit } = focus.current;
    focus.current = null;
    if (!explicit && document.activeElement !== document.body && document.activeElement !== element) return;
    const target = element?.isConnected && !element.matches(':disabled') && element.getClientRects().length
      ? element : heading.current;
    target?.focus();
  }, [entry, operation]);

  useEffect(() => {
    if (dirty && feedback?.type === 'saved') setFeedback(undefined);
  }, [dirty, feedback]);

  function setDraft(change: SetStateAction<T>) {
    setEntry(previous => ({
      ...previous, draft: typeof change === 'function' ? (change as (value: T) => T)(previous.draft) : change,
    }));
  }

  function open(record: T, moveFocus = true) {
    operations.openContext();
    if (moveFocus) focus.current = { element: heading.current, explicit: true };
    setEntry(editorCopies(record));
    setOperation(undefined);
    setFeedback(undefined);
    setLastSaved(undefined);
  }

  async function run<R>(kind: Operation, work: () => Promise<R>, apply: (value: R) => void) {
    const request = operations.begin();
    if (!request) return;
    const active = document.activeElement;
    focus.current = active instanceof HTMLElement && active !== document.body ? { element: active } : null;
    setOperation(kind);
    setFeedback(undefined);
    try {
      const result = await work();
      if (request.isCurrent()) apply(result);
    } catch (failure) {
      if (request.isCurrent()) fail(errorMessage(failure));
    } finally {
      if (request.finish()) setOperation(undefined);
    }
  }

  function saved(record: T, message: string) {
    setEntry(editorCopies(record));
    setLastSaved(record.name);
    setFeedback({ message, type: 'saved' });
  }

  function fail(message: string) {
    setFeedback({ message, type: 'error' });
  }

  function deleted(message: string) {
    open(empty(), false);
    setFeedback({ message, type: 'deleted' });
  }

  return {
    draft, setDraft, targetName: baseline.name, dirty, lastSaved, operation, busy: operation !== undefined, heading,
    feedback: dirty && feedback?.type === 'saved' ? undefined : feedback,
    open, run, saved, fail, deleted,
  };
}
