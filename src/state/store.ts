import { create } from 'zustand';
import {
  DEFAULT_SETTINGS,
  type AppData,
  type Category,
  type Item,
  type Listing,
  type MarketEvent,
  type Observation,
  type Settings,
  type Trade,
} from '../domain/types';
import { newId } from '../lib/id';
import { generateDemo } from '../storage/demo';
import { IndexedDbRepository, mergeSettings, requestPersistentStorage } from '../storage/indexedDb';
import { MemoryRepository } from '../storage/memory';
import type { CollectionName, CollectionTypes, DataRepository } from '../storage/repository';

export interface Toast {
  id: string;
  kind: 'ok' | 'err' | 'info';
  text: string;
}

interface State extends AppData {
  ready: boolean;
  loadError: string | null;
  persisted: boolean | null;
  /** 'memory' — IndexedDB недоступна, данные не сохраняются после закрытия страницы. */
  storageMode: 'indexeddb' | 'memory';
  toasts: Toast[];
  init(): Promise<void>;
  toast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: string): void;

  upsert<K extends CollectionName>(col: K, records: CollectionTypes[K][]): Promise<void>;
  remove(col: CollectionName, ids: string[]): Promise<void>;

  addItem(p: Partial<Item> & { name: string; categoryId: string }): Promise<Item>;
  deleteItems(ids: string[], withData: boolean): Promise<void>;
  addCategory(name: string): Promise<Category>;
  deleteCategory(id: string): Promise<void>;
  addObservations(list: Omit<Observation, 'id' | 'createdAt'>[]): Promise<Observation[]>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  replaceAll(data: AppData): Promise<void>;
  mergeData(data: AppData): Promise<{ added: number }>;
  setDemoMode(on: boolean): Promise<void>;
  removeDemoData(): Promise<void>;
  resetAll(): Promise<void>;
}

// Создаётся лениво: в изолированных окнах даже обращение к indexedDB может бросить исключение.
let repo: DataRepository | null = null;
/** Для тестов/будущей серверной реализации. */
export function setRepository(r: DataRepository) {
  repo = r;
}

const empty: AppData = { categories: [], items: [], observations: [], trades: [], listings: [], events: [], settings: DEFAULT_SETTINGS };

export const useStore = create<State>((set, get) => ({
  ...empty,
  ready: false,
  loadError: null,
  persisted: null,
  storageMode: 'indexeddb',
  toasts: [],

  async init() {
    let data: AppData;
    let mode: 'indexeddb' | 'memory' = 'indexeddb';
    try {
      if (!repo) repo = new IndexedDbRepository();
      const r = repo;
      // защита от «зависшего» открытия базы в песочнице
      data = await Promise.race([r.loadAll(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('IndexedDB timeout')), 4000))]);
    } catch (e) {
      console.warn('IndexedDB недоступна, используется временное хранилище в памяти:', e);
      repo = new MemoryRepository();
      data = await repo!.loadAll();
      mode = 'memory';
    }
    set({ ...data, ready: true, storageMode: mode });
    applyTheme(data.settings.theme);
    if (mode === 'indexeddb') requestPersistentStorage().then((p) => set({ persisted: p }));
  },

  toast(text, kind = 'ok') {
    const id = newId();
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => get().dismissToast(id), kind === 'err' ? 6000 : 3000);
  },
  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },

  async upsert(col, records) {
    if (!records.length) return;
    const map = new Map((get()[col] as { id: string }[]).map((r) => [r.id, r]));
    for (const r of records) map.set((r as { id: string }).id, r);
    set({ [col]: [...map.values()] } as Partial<State>);
    try {
      await repo!.put(col, records);
    } catch (e) {
      get().toast('Ошибка сохранения: ' + String(e), 'err');
      throw e;
    }
  },

  async remove(col, ids) {
    const s = new Set(ids);
    set({ [col]: (get()[col] as { id: string }[]).filter((r) => !s.has(r.id)) } as Partial<State>);
    try {
      await repo!.remove(col, ids);
    } catch (e) {
      get().toast('Ошибка удаления: ' + String(e), 'err');
    }
  },

  async addItem(p) {
    const item: Item = {
      id: newId('itm-'),
      active: true,
      favorite: false,
      archived: false,
      sortOrder: get().items.length,
      createdAt: Date.now(),
      icon: null,
      grade: null,
      level: null,
      variant: null,
      ...p,
    };
    await get().upsert('items', [item]);
    return item;
  },

  async deleteItems(ids, withData) {
    const s = new Set(ids);
    if (withData) {
      await get().remove('observations', get().observations.filter((o) => s.has(o.itemId)).map((o) => o.id));
      await get().remove('trades', get().trades.filter((o) => s.has(o.itemId)).map((o) => o.id));
      await get().remove('listings', get().listings.filter((o) => s.has(o.itemId)).map((o) => o.id));
    }
    await get().remove('items', ids);
  },

  async addCategory(name) {
    const c: Category = { id: newId('cat-'), name: name.trim(), builtin: false, order: get().categories.length };
    await get().upsert('categories', [c]);
    return c;
  },

  async deleteCategory(id) {
    const moved = get()
      .items.filter((i) => i.categoryId === id)
      .map((i) => ({ ...i, categoryId: 'cat-other' }));
    await get().upsert('items', moved);
    await get().remove('categories', [id]);
  },

  async addObservations(list) {
    const now = Date.now();
    const recs: Observation[] = list.map((o) => ({ ...o, id: newId('o'), createdAt: now }));
    await get().upsert('observations', recs);
    return recs;
  },

  async updateSettings(patch) {
    const s = mergeSettings({ ...get().settings, ...patch });
    set({ settings: s });
    if (patch.theme) applyTheme(patch.theme);
    await repo!.saveSettings(s);
  },

  async replaceAll(data) {
    await repo!.replaceAll(data);
    set({ ...data, settings: mergeSettings(data.settings) });
    applyTheme(data.settings.theme);
  },

  async mergeData(data) {
    let added = 0;
    const cols: CollectionName[] = ['categories', 'items', 'observations', 'trades', 'listings', 'events'];
    for (const c of cols) {
      const have = new Set((get()[c] as { id: string }[]).map((r) => r.id));
      const fresh = (data[c] as { id: string }[]).filter((r) => !have.has(r.id));
      added += fresh.length;
      await get().upsert(c, fresh as never);
    }
    return { added };
  },

  async setDemoMode(on) {
    const st = get();
    if (on) {
      const hasDemo = st.observations.some((o) => o.demo);
      let activated: string[] = st.settings.demoActivatedItems;
      if (!hasDemo) {
        const d = generateDemo(Date.now());
        await st.upsert('observations', d.observations);
        await st.upsert('trades', d.trades);
        await st.upsert('listings', d.listings);
        await st.upsert('events', d.events);
        activated = d.itemIds.filter((id) => st.items.find((i) => i.id === id && !i.active));
        await st.upsert(
          'items',
          st.items.filter((i) => activated.includes(i.id)).map((i) => ({ ...i, active: true })),
        );
      }
      await st.updateSettings({ demoMode: true, demoActivatedItems: activated });
    } else {
      await st.updateSettings({ demoMode: false });
    }
  },

  async removeDemoData() {
    const st = get();
    await st.remove('observations', st.observations.filter((o) => o.demo).map((o) => o.id));
    await st.remove('trades', st.trades.filter((o) => o.demo).map((o) => o.id));
    await st.remove('listings', st.listings.filter((o) => o.demo).map((o) => o.id));
    await st.remove('events', st.events.filter((o) => o.demo).map((o) => o.id));
    const act = new Set(st.settings.demoActivatedItems);
    const realObsItems = new Set(get().observations.map((o) => o.itemId));
    await st.upsert(
      'items',
      get()
        .items.filter((i) => act.has(i.id) && !realObsItems.has(i.id))
        .map((i) => ({ ...i, active: false })),
    );
    await st.updateSettings({ demoMode: false, demoActivatedItems: [] });
  },

  async resetAll() {
    await repo!.clearAll();
    const data = await repo!.loadAll();
    set({ ...data });
    applyTheme(data.settings.theme);
  },
}));

export function applyTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('l2ma.theme', theme);
  } catch {
    /* хранилище может быть недоступно */
  }
}

export function visibleData(s: AppData): AppData {
  const demo = s.settings.demoMode;
  if (demo) return s;
  return {
    ...s,
    observations: s.observations.filter((o) => !o.demo),
    trades: s.trades.filter((o) => !o.demo),
    listings: s.listings.filter((o) => !o.demo),
    events: s.events.filter((o) => !o.demo),
  };
}

export type { Trade, Listing, MarketEvent };
