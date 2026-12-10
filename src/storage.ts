import { dataVersion, type BuildLabels, type Party, type Sample } from './builds.ts';
import { displayName } from './engine/names.ts';
import type { BattleFormat } from './engine/formats.ts';
import { streakId, type MatchOutcome, type StreakMatch, type StreakProgress } from './streak.ts';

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

    const request = indexedDB.open(databaseName, 2);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) {
        for (const store of ['samples', 'parties']) {
          request.result.createObjectStore(store, { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
        }
      }
      if (oldVersion < 2) {
        request.result.createObjectStore('modeProgress', { keyPath: 'id' });
        request.result.createObjectStore('appliedMatches', { keyPath: 'id' });
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('다른 탭에서 저장소를 사용 중입니다. 해당 탭을 닫고 다시 시도해 주세요.'));
    };
    request.onerror = () => reject(new Error(storageError));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

async function runTransaction<T>(names: string | string[], mode: IDBTransactionMode, work: (
  transaction: IDBTransaction,
  completeWith: (value: T) => void,
  abortWith: (message: string) => void,
) => void) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(names, mode);
      let result: T;
      let reason = storageError;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(new Error(reason));
      work(transaction, value => { result = value; }, message => {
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
  return runTransaction<StoreRecords[K][]>(store, 'readonly', (transaction, completeWith) => {
    const request = transaction.objectStore(store).index('updatedAt').getAll();
    request.onsuccess = () => completeWith(request.result.reverse().map(localizeRecord));
  });
}

function changeRecord<K extends Store>(store: K, draft: StoreRecords[K], remove: boolean) {
  return runTransaction<StoreRecords[K]>(store, 'readwrite', (transaction, completeWith, abortWith) => {
    const records = transaction.objectStore(store);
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

export function readStreak(format: BattleFormat) {
  return runTransaction<StreakProgress | undefined>('modeProgress', 'readonly', (transaction, completeWith) => {
    const request = transaction.objectStore('modeProgress').get(streakId(format));
    request.onsuccess = () => completeWith(request.result);
  });
}

export function startStreak(draft: StreakProgress) {
  return runTransaction<boolean>('modeProgress', 'readwrite', (transaction, completeWith) => {
    const records = transaction.objectStore('modeProgress');
    const lookup = records.get(draft.id);
    lookup.onsuccess = () => {
      const current: StreakProgress | undefined = lookup.result;
      if ((current?.revision ?? 0) !== draft.revision - 1) {
        completeWith(false);
        return;
      }
      records.put(draft);
      completeWith(true);
    };
  });
}

type StreakSettlement = { latest?: StreakProgress; match?: StreakMatch };

export function recordStreakMatch(round: StreakProgress, id: string, outcome: MatchOutcome) {
  return runTransaction<StreakSettlement>(['modeProgress', 'appliedMatches'], 'readwrite', (transaction, completeWith) => {
    const progress = transaction.objectStore('modeProgress');
    const matches = transaction.objectStore('appliedMatches');
    const existing = matches.get(id);
    const current = progress.get(round.id);

    // IndexedDB delivers requests in transaction order, so the match lookup has also finished here.
    current.onsuccess = () => {
      const latest: StreakProgress | undefined = current.result;
      const applied: StreakMatch | undefined = existing.result;
      if (applied || !latest?.active || latest.runId !== round.runId || latest.round !== round.round || latest.revision !== round.revision) {
        completeWith({ latest, match: applied });
        return;
      }

      const won = outcome === 'win';
      const streak = latest.streak + Number(won);
      const bestStreak = Math.max(latest.bestStreak, streak);
      const updated = {
        ...latest, revision: latest.revision + 1, round: latest.round + Number(won), active: won,
        streak, bestStreak, lastOutcome: outcome,
      };
      const match = { id, runId: round.runId, round: round.round, outcome, streak, bestStreak };
      progress.put(updated);
      matches.add(match);
      completeWith({ latest: updated, match });
    };
  });
}
