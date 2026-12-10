import { dataVersion, type BuildLabels, type Party, type Sample } from './builds.ts';
import { displayName } from './engine/names.ts';

type StoreRecords = { samples: Sample; parties: Party };
type Store = keyof StoreRecords;

const databaseName = 'poke-battle';
const storageError = '브라우저 저장소를 사용할 수 없습니다. 입력을 유지한 채 다시 시도해 주세요.';

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error(storageError));
      return;
    }

    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      for (const store of ['samples', 'parties']) {
        request.result.createObjectStore(store, { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('다른 탭에서 저장소를 사용 중입니다. 해당 탭을 닫고 다시 시도해 주세요.'));
    };
    request.onerror = () => reject(new Error(storageError));
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

async function runTransaction<T>(name: Store, mode: IDBTransactionMode, work: (
  store: IDBObjectStore,
  completeWith: (value: T) => void,
  abortWith: (message: string) => void,
) => void) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      let result: T;
      let reason = storageError;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(new Error(reason));
      work(transaction.objectStore(name), value => { result = value; }, message => {
        reason = message;
        transaction.abort();
      });
    });
  } finally {
    db.close();
  }
}

function localizeLabels(labels: BuildLabels): BuildLabels {
  return {
    form: displayName(labels.form),
    ability: displayName(labels.ability),
    nature: displayName(labels.nature),
    item: displayName(labels.item),
    moves: labels.moves.map(displayName),
  };
}

function localizeRecord<T extends Sample | Party>(record: T): T {
  if ('slots' in record) {
    return { ...record, slots: record.slots.map(slot => ({ ...slot, labels: localizeLabels(slot.labels) })) };
  }
  return { ...record, labels: localizeLabels(record.labels) };
}

export function listRecords<K extends Store>(store: K) {
  return runTransaction<StoreRecords[K][]>(store, 'readonly', (records, completeWith) => {
    const request = records.index('updatedAt').getAll();
    request.onsuccess = () => completeWith(request.result.reverse().map(localizeRecord));
  });
}

function changeRecord<K extends Store>(store: K, draft: StoreRecords[K], remove: boolean) {
  return runTransaction<StoreRecords[K]>(store, 'readwrite', (records, completeWith, abortWith) => {
    const lookup = records.get(draft.id);
    lookup.onsuccess = () => {
      const existing: StoreRecords[K] | undefined = lookup.result;
      if ((existing?.revision ?? 0) !== draft.revision || (remove && !existing)) {
        abortWith('다른 탭에서 이 항목을 수정하거나 삭제했습니다. 목록을 다시 불러온 뒤 확인해 주세요.');
        return;
      }

      if (remove) {
        records.delete(draft.id);
        completeWith(draft);
      } else {
        const now = new Date().toISOString();
        const saved = {
          ...draft,
          name: draft.name.trim(),
          dataVersion,
          revision: draft.revision + 1,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        records.put(saved);
        completeWith(saved);
      }
    };
  });
}

export function saveRecord<K extends Store>(store: K, draft: StoreRecords[K]) {
  return changeRecord(store, draft, false);
}

export function deleteRecord<K extends Store>(store: K, draft: StoreRecords[K]) {
  return changeRecord(store, draft, true);
}
