import { openDB, type IDBPDatabase } from 'idb';
import { BUILTIN_CATEGORIES, buildDefaultItems } from '../domain/catalog';
import { DEFAULT_SETTINGS, type AppData, type Settings } from '../domain/types';
import type { CollectionName, CollectionTypes, DataRepository } from './repository';

const DB_NAME = 'l2-market-analytics';
const DB_VERSION = 1;
const COLLECTIONS: CollectionName[] = ['categories', 'items', 'observations', 'trades', 'listings', 'events'];

export function mergeSettings(s: Partial<Settings> | undefined | null): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...(s ?? {}),
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(s?.thresholds ?? {}) },
    primeTimes: { ...DEFAULT_SETTINGS.primeTimes, ...(s?.primeTimes ?? {}) },
    hypothesis: { ...DEFAULT_SETTINGS.hypothesis, ...(s?.hypothesis ?? {}) },
  };
}

export class IndexedDbRepository implements DataRepository {
  private dbp: Promise<IDBPDatabase>;

  constructor(name = DB_NAME) {
    this.dbp = openDB(name, DB_VERSION, {
      upgrade(db) {
        for (const c of COLLECTIONS) {
          if (!db.objectStoreNames.contains(c)) {
            const st = db.createObjectStore(c, { keyPath: 'id' });
            if (c === 'observations' || c === 'trades' || c === 'listings') {
              st.createIndex('itemId', 'itemId');
            }
          }
        }
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      },
    });
  }

  async loadAll(): Promise<AppData> {
    const db = await this.dbp;
    const initialized = await db.get('meta', 'initialized');
    if (!initialized) {
      // первый запуск: стартовый каталог (все товары неактивны)
      const tx = db.transaction(['categories', 'items', 'meta'], 'readwrite');
      for (const c of BUILTIN_CATEGORIES) await tx.objectStore('categories').put(c);
      for (const i of buildDefaultItems()) await tx.objectStore('items').put(i);
      await tx.objectStore('meta').put(true, 'initialized');
      await tx.objectStore('meta').put(DEFAULT_SETTINGS, 'settings');
      await tx.done;
    }
    const [categories, items, observations, trades, listings, events, settings] = await Promise.all([
      db.getAll('categories'),
      db.getAll('items'),
      db.getAll('observations'),
      db.getAll('trades'),
      db.getAll('listings'),
      db.getAll('events'),
      db.get('meta', 'settings'),
    ]);
    return { categories, items, observations, trades, listings, events, settings: mergeSettings(settings) };
  }

  async put<K extends CollectionName>(col: K, records: CollectionTypes[K][]): Promise<void> {
    if (!records.length) return;
    const db = await this.dbp;
    const tx = db.transaction(col, 'readwrite');
    await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
  }

  async remove(col: CollectionName, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const db = await this.dbp;
    const tx = db.transaction(col, 'readwrite');
    await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
  }

  async saveSettings(s: Settings): Promise<void> {
    const db = await this.dbp;
    await db.put('meta', s, 'settings');
  }

  async replaceAll(data: AppData): Promise<void> {
    const db = await this.dbp;
    const tx = db.transaction([...COLLECTIONS, 'meta'], 'readwrite');
    for (const c of COLLECTIONS) {
      const st = tx.objectStore(c);
      await st.clear();
      for (const r of data[c] as { id: string }[]) await st.put(r);
    }
    await tx.objectStore('meta').put(true, 'initialized');
    await tx.objectStore('meta').put(mergeSettings(data.settings), 'settings');
    await tx.done;
  }

  async clearAll(): Promise<void> {
    const db = await this.dbp;
    const tx = db.transaction([...COLLECTIONS, 'meta'], 'readwrite');
    for (const c of COLLECTIONS) await tx.objectStore(c).clear();
    await tx.objectStore('meta').clear();
    await tx.done;
  }
}

/** Просим браузер не очищать хранилище автоматически. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number; persisted: boolean | null } | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
    return { usage: e.usage ?? 0, quota: e.quota ?? 0, persisted };
  } catch {
    return null;
  }
}
