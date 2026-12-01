import { BUILTIN_CATEGORIES, buildDefaultItems } from '../domain/catalog';
import { DEFAULT_SETTINGS, type AppData, type Settings } from '../domain/types';
import { mergeSettings } from './indexedDb';
import type { CollectionName, CollectionTypes, DataRepository } from './repository';

/**
 * Хранилище в памяти — запасной вариант, когда IndexedDB недоступна
 * (окно предпросмотра, изолированный iframe, приватный режим).
 * Данные живут только до закрытия страницы.
 */
export class MemoryRepository implements DataRepository {
  private data: AppData | null = null;

  async loadAll(): Promise<AppData> {
    if (!this.data) {
      this.data = { categories: [...BUILTIN_CATEGORIES], items: buildDefaultItems(), observations: [], trades: [], listings: [], events: [], settings: DEFAULT_SETTINGS };
    }
    return structuredClone(this.data);
  }

  async put<K extends CollectionName>(col: K, records: CollectionTypes[K][]): Promise<void> {
    const d = (await this.ensure())[col] as { id: string }[];
    const map = new Map(d.map((r) => [r.id, r]));
    for (const r of records) map.set((r as { id: string }).id, structuredClone(r));
    (this.data![col] as unknown) = [...map.values()];
  }

  async remove(col: CollectionName, ids: string[]): Promise<void> {
    const s = new Set(ids);
    const d = (await this.ensure())[col] as { id: string }[];
    (this.data![col] as unknown) = d.filter((r) => !s.has(r.id));
  }

  async saveSettings(s: Settings): Promise<void> {
    (await this.ensure()).settings = structuredClone(s);
  }

  async replaceAll(data: AppData): Promise<void> {
    this.data = structuredClone({ ...data, settings: mergeSettings(data.settings) });
  }

  async clearAll(): Promise<void> {
    this.data = null;
  }

  private async ensure(): Promise<AppData> {
    if (!this.data) await this.loadAll();
    return this.data!;
  }
}
