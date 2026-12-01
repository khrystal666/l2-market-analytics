import type { AppData, Category, Item, Listing, MarketEvent, Observation, Settings, Trade } from '../domain/types';

/**
 * Абстракция хранилища. Сейчас реализована на IndexedDB; в будущем можно подключить
 * серверную реализацию (REST/Supabase и т.п.), не меняя UI и аналитику.
 */
export type CollectionName = 'categories' | 'items' | 'observations' | 'trades' | 'listings' | 'events';

export interface CollectionTypes {
  categories: Category;
  items: Item;
  observations: Observation;
  trades: Trade;
  listings: Listing;
  events: MarketEvent;
}

export interface DataRepository {
  loadAll(): Promise<AppData>;
  put<K extends CollectionName>(col: K, records: CollectionTypes[K][]): Promise<void>;
  remove(col: CollectionName, ids: string[]): Promise<void>;
  saveSettings(s: Settings): Promise<void>;
  /** Полная замена всех данных (импорт резервной копии). */
  replaceAll(data: AppData): Promise<void>;
  clearAll(): Promise<void>;
}
