import type { Item, Observation } from '../domain/types';
import { obsKey } from './backup';

/**
 * «Входящие» наблюдения: партии цен, распознанные со скриншотов рынка и опубликованные
 * вместе с сайтом в файле inbox.json. Приложение подхватывает новые партии само.
 * В файле только рыночные цены — никаких сделок, запасов или настроек пользователя.
 */

export interface InboxObservation {
  id: string;
  itemId: string;
  /** Название — на случай, если товара с таким id нет в локальном каталоге. */
  itemName: string;
  ts: number;
  sellMin: number | null;
  buyMax: number | null;
  sellQty?: number | null;
  buyQty?: number | null;
  offers?: number | null;
  comment?: string;
}

export interface InboxBatch {
  id: string;
  createdAt: number;
  note?: string;
  observations: InboxObservation[];
}

export interface InboxFile {
  version: 1;
  batches: InboxBatch[];
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const numOrNull = (x: unknown) => (isNum(x) ? (x as number) : null);

/** Проверка структуры файла; некорректные записи отбрасываются. */
export function parseInbox(raw: unknown): InboxFile | null {
  const f = raw as Partial<InboxFile>;
  if (!f || typeof f !== 'object' || f.version !== 1 || !Array.isArray(f.batches)) return null;
  const batches: InboxBatch[] = [];
  for (const b of f.batches) {
    if (!b || typeof b.id !== 'string' || !Array.isArray(b.observations)) continue;
    const observations = b.observations
      .filter((o) => o && typeof o.id === 'string' && typeof o.itemId === 'string' && isNum(o.ts))
      .map((o) => ({
        id: o.id,
        itemId: o.itemId,
        itemName: typeof o.itemName === 'string' ? o.itemName : o.itemId,
        ts: o.ts,
        sellMin: numOrNull(o.sellMin),
        buyMax: numOrNull(o.buyMax),
        sellQty: numOrNull(o.sellQty),
        buyQty: numOrNull(o.buyQty),
        offers: numOrNull(o.offers),
        comment: typeof o.comment === 'string' ? o.comment : undefined,
      }))
      .filter((o) => o.sellMin != null || o.buyMax != null);
    batches.push({ id: b.id, createdAt: isNum(b.createdAt) ? b.createdAt : 0, note: typeof b.note === 'string' ? b.note : undefined, observations });
  }
  return { version: 1, batches };
}

export interface InboxMergeResult {
  /** Новые наблюдения для сохранения. */
  observations: Observation[];
  /** Товары, которые нужно создать (нет в каталоге) или включить (были выключены). */
  items: Item[];
  /** Партии, отмеченные как обработанные (включая полностью дублирующие). */
  processedBatchIds: string[];
  duplicates: number;
  activatedNames: string[];
  createdNames: string[];
}

/**
 * Слияние новых партий с локальной базой. Чистая функция:
 * — партия обрабатывается один раз (её id запоминается), поэтому удалённые
 *   пользователем записи не возвращаются;
 * — наблюдение с тем же товаром и минутой, что уже есть, считается дублем;
 * — товар ищется по id, затем по названию; если его нет — создаётся,
 *   если выключен — включается (раз пользователь прислал его цену, он его отслеживает).
 */
export function mergeInbox(file: InboxFile, items: Item[], existing: Observation[], processed: string[], now: number): InboxMergeResult {
  const done = new Set(processed);
  const byId = new Map(items.map((i) => [i.id, i]));
  const byName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i]));
  const keys = new Set(existing.map(obsKey));
  const ids = new Set(existing.map((o) => o.id));
  const itemChanges = new Map<string, Item>();
  const res: InboxMergeResult = { observations: [], items: [], processedBatchIds: [], duplicates: 0, activatedNames: [], createdNames: [] };

  const resolveItem = (o: InboxObservation): Item => {
    const known = itemChanges.get(o.itemId) ?? byId.get(o.itemId) ?? byName.get(o.itemName.trim().toLowerCase());
    if (known) {
      if (!known.active || known.archived) {
        const upd = itemChanges.get(known.id) ?? { ...known, active: true, archived: false };
        if (!itemChanges.has(known.id)) res.activatedNames.push(known.name);
        itemChanges.set(known.id, upd);
        return upd;
      }
      return known;
    }
    const created: Item = {
      id: o.itemId,
      name: o.itemName,
      categoryId: 'cat-other',
      active: true,
      favorite: false,
      archived: false,
      sortOrder: items.length + itemChanges.size,
      createdAt: now,
      icon: null,
      grade: null,
      level: null,
      variant: null,
    };
    itemChanges.set(created.id, created);
    byId.set(created.id, created);
    res.createdNames.push(created.name);
    return created;
  };

  for (const b of [...file.batches].sort((x, y) => x.createdAt - y.createdAt)) {
    if (done.has(b.id)) continue;
    for (const o of b.observations) {
      const item = resolveItem(o);
      const obs: Observation = {
        id: o.id,
        itemId: item.id,
        ts: o.ts,
        sellMin: o.sellMin,
        buyMax: o.buyMax,
        sellQty: o.sellQty ?? null,
        buyQty: o.buyQty ?? null,
        offers: o.offers ?? null,
        comment: o.comment,
        source: 'screenshot',
        createdAt: now,
      };
      const k = obsKey(obs);
      if (ids.has(obs.id) || keys.has(k)) {
        res.duplicates++;
        continue;
      }
      ids.add(obs.id);
      keys.add(k);
      res.observations.push(obs);
    }
    res.processedBatchIds.push(b.id);
  }
  res.items = [...itemChanges.values()];
  return res;
}

/** Загрузка файла входящих с того же сайта (без кэша). */
export async function fetchInbox(url = './inbox.json'): Promise<InboxFile | null> {
  const r = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return null;
  return parseInbox(await r.json());
}
